import { gt, valid } from 'semver';
import type { SettingsRepository } from '../db/repositories/settings';
import type { Settings } from '../../shared/types';

export type UpdateStatus =
  | 'latest'
  | 'update'
  | 'error'
  | 'no_release'
  | 'rate_limited'
  | 'skipped';

export interface UpdateState {
  status: UpdateStatus;
  availableVersion?: string;
  releaseUrl?: string;
  notes?: string;
  checkedAt?: string;
  error?: string;
}

export interface UpdateServiceDeps {
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>;
  settingsRepo: SettingsRepository;
  currentVersion: string;
  /** Injected clock; defaults to the system time. */
  now?: () => Date;
  /** GitHub API root; defaults to https://api.github.com. */
  apiBase?: string;
  /** Electron `shell.openExternal` seam; wiring adapts Electron onto it. */
  openExternal?: (url: string) => Promise<void> | void;
}

export interface UpdateService {
  check(mode: 'auto' | 'manual'): Promise<UpdateState>;
  getState(): UpdateState;
  dismiss(version: string): Promise<void>;
  openReleasePage(url: string): Promise<boolean>;
}

const DEFAULT_API_BASE = 'https://api.github.com';
const LATEST_RELEASE_PATH = '/repos/lessiskou/amazon-go/releases/latest';
const REQUEST_TIMEOUT_MS = 10_000;
const MS_PER_HOUR = 3_600_000;
const MS_PER_MINUTE = 60_000;
const SAFE_RELEASE_HOST = 'github.com';
const SAFE_RELEASE_PATH = '/lessiskou/amazon-go/releases';

interface ReleasePayload {
  tag_name?: unknown;
  html_url?: unknown;
  body?: unknown;
}

/**
 * Only links to this project's own GitHub release pages may ever be handed to
 * the opener. Anything unparseable, non-HTTPS or off-host is rejected.
 */
export function isSafeReleaseUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== SAFE_RELEASE_HOST) return false;
  return (
    parsed.pathname === SAFE_RELEASE_PATH || parsed.pathname.startsWith(`${SAFE_RELEASE_PATH}/`)
  );
}

function parseTimestamp(value: string | null): number {
  return value ? Date.parse(value) : Number.NaN;
}

/** GitHub tags carry an optional leading `v` before the SemVer version. */
function stripVersionPrefix(tag: string): string {
  return tag.replace(/^v/i, '');
}

function messageOf(error: unknown): string {
  return error instanceof Error && error.message ? error.message : '';
}

function rateLimitMessage(resetHeader: string | null): string {
  const base = 'GitHub 接口请求次数已达上限';
  const resetSeconds = resetHeader ? Number(resetHeader) : Number.NaN;
  if (!Number.isFinite(resetSeconds)) return `${base}，请稍后再试`;
  return `${base}，请于 ${new Date(resetSeconds * 1000).toISOString()} 后再试`;
}

export function createUpdateService(deps: UpdateServiceDeps): UpdateService {
  let lastState: UpdateState = { status: 'skipped' };

  function nowDate(): Date {
    return deps.now ? deps.now() : new Date();
  }

  function withinInterval(lastCheckMs: number, nowMs: number, intervalHours: number): boolean {
    return nowMs - lastCheckMs < intervalHours * MS_PER_HOUR;
  }

  function sameClockMinute(firstMs: number, secondMs: number): boolean {
    return Math.floor(firstMs / MS_PER_MINUTE) === Math.floor(secondMs / MS_PER_MINUTE);
  }

  async function requestLatestRelease(etag: string | null): Promise<Response> {
    const headers: Record<string, string> = {
      'User-Agent': `AmazonInventoryManager/${deps.currentVersion}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (etag) headers['If-None-Match'] = etag;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      return await deps.fetchImpl(`${deps.apiBase ?? DEFAULT_API_BASE}${LATEST_RELEASE_PATH}`, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      if (name === 'AbortError' || name === 'TimeoutError') {
        throw new Error('检查更新超时，请稍后重试');
      }
      const detail = messageOf(error);
      throw new Error(detail ? `检查更新请求失败：${detail}` : '检查更新请求失败');
    } finally {
      clearTimeout(timer);
    }
  }

  async function readRelease(response: Response): Promise<ReleasePayload> {
    try {
      return (await response.json()) as ReleasePayload;
    } catch {
      throw new Error('更新检查返回了无效的数据');
    }
  }

  async function check(mode: 'auto' | 'manual'): Promise<UpdateState> {
    const settings = deps.settingsRepo.get();
    const checkedAtDate = nowDate();
    const nowMs = checkedAtDate.getTime();
    const lastCheckMs = parseTimestamp(settings.lastUpdateCheckAt);
    const hasLastCheck = !Number.isNaN(lastCheckMs);

    if (mode === 'auto') {
      if (
        !settings.autoCheckUpdates ||
        (hasLastCheck && withinInterval(lastCheckMs, nowMs, settings.updateCheckIntervalHours))
      ) {
        lastState = { status: 'skipped' };
        return lastState;
      }
    } else if (hasLastCheck && sameClockMinute(lastCheckMs, nowMs)) {
      lastState = { status: 'skipped' };
      return lastState;
    }

    const checkedAt = checkedAtDate.toISOString();
    let status: UpdateStatus = 'error';
    let state: UpdateState;
    let etag: string | null = null;
    try {
      const response = await requestLatestRelease(settings.lastUpdateETag);
      if (response.status === 304) {
        status = 'latest';
        state = { status, checkedAt };
      } else if (response.status === 404) {
        status = 'no_release';
        state = { status, checkedAt };
      } else if (response.status === 403) {
        status = 'rate_limited';
        state = {
          status,
          checkedAt,
          error: rateLimitMessage(response.headers.get('x-ratelimit-reset')),
        };
      } else if (!response.ok) {
        status = 'error';
        state = { status, checkedAt, error: `检查更新失败（HTTP ${response.status}）` };
      } else {
        const headerEtag = response.headers.get('etag');
        if (headerEtag) etag = headerEtag;

        const release = await readRelease(response);
        const tag = typeof release.tag_name === 'string' ? release.tag_name : '';
        const version = valid(stripVersionPrefix(tag));
        if (!version) {
          status = 'error';
          state = {
            status,
            checkedAt,
            error: tag
              ? `更新检查返回了无法识别的版本号（${tag}）`
              : '更新检查返回了无法识别的版本号',
          };
        } else if (gt(version, deps.currentVersion)) {
          status = 'update';
          state = {
            status,
            checkedAt,
            availableVersion: version,
            releaseUrl: typeof release.html_url === 'string' ? release.html_url : undefined,
            notes: typeof release.body === 'string' && release.body ? release.body : undefined,
          };
        } else {
          status = 'latest';
          state = { status, checkedAt };
        }
      }
    } catch (error) {
      status = 'error';
      state = {
        status,
        checkedAt,
        error: messageOf(error) || '检查更新失败',
      };
    }

    const patch: Partial<Settings> = {
      lastUpdateCheckAt: checkedAt,
      lastUpdateCheckResult: status,
    };
    if (etag) patch.lastUpdateETag = etag;
    deps.settingsRepo.update(patch);

    lastState = state;
    return state;
  }

  return {
    check,
    getState: () => lastState,
    async dismiss(version: string): Promise<void> {
      deps.settingsRepo.update({ dismissedUpdateVersion: version });
    },
    async openReleasePage(url: string): Promise<boolean> {
      if (!isSafeReleaseUrl(url) || !deps.openExternal) return false;
      await deps.openExternal(url);
      return true;
    },
  };
}
