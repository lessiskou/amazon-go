import { useCallback, useEffect, useRef, useState } from 'react';
import type { UpdateState } from '../../../shared/ipc';
import type { Settings, UpdateCheckResult } from '../../../shared/types';

type Notice = { kind: 'success' | 'error'; text: string } | null;

/** Non-blocking banner shown once per version for an auto-discovered update. */
interface UpdateBanner {
  version: string;
  url: string | undefined;
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString('zh-CN', { hour12: false });
}

/** Chinese label for the persisted (settings) check result. */
function checkResultLabel(result: UpdateCheckResult): string {
  switch (result) {
    case 'latest':
      return '已是最新版本';
    case 'update':
      return '发现新版本';
    case 'error':
      return '检查更新失败';
    case 'no_release':
      return '暂无发布版本';
    case 'rate_limited':
      return '检查请求被限流';
    case 'skipped':
      return '尚未检查更新';
    default:
      return '从未检查';
  }
}

const BUTTON_SECONDARY =
  'rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50';
const BANNER_BUTTON =
  'shrink-0 rounded-md border border-amber-300 bg-white px-2 py-1 text-xs text-amber-800 hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50';

interface UpdatePanelProps {
  /** App version from settings.getInfo; shown as — until it loads. */
  version: string;
  /** Bumped by the parent after a backup import; re-syncs panel data. */
  refreshSignal: number;
}

/**
 * 关于与更新面板：当前版本、检查更新（挂载时先走一次 auto 检查，受间隔
 * 门控）、结果展示与“忽略此版本”。发现新版本通过一次性非阻塞横幅提示，
 * 已忽略的版本只压制自动横幅，手动检查结果始终显示。
 */
export default function UpdatePanel({ version, refreshSignal }: UpdatePanelProps) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [autoState, setAutoState] = useState<UpdateState | null>(null);
  const [manualState, setManualState] = useState<UpdateState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const [banner, setBanner] = useState<UpdateBanner | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  // Versions this mount already auto-showed; closing the banner must not
  // re-open it for the same version while the page stays mounted.
  const autoShownVersionsRef = useRef<Set<string>>(new Set());
  const loadRunRef = useRef(0);

  const load = useCallback(async (): Promise<void> => {
    const run = ++loadRunRef.current;
    setLoading(true);
    setError(null);
    try {
      const [nextSettings, auto] = await Promise.all([
        window.api.settings.get(),
        // The service gates auto checks by interval, so remounts inside the
        // window return skipped and the persisted session state is used.
        window.api.updates.check('auto'),
      ]);
      let nextAuto = auto;
      if (auto.status === 'skipped') {
        // Awaiting reconciles the real Promise-returning IPC bridge with
        // synchronous getState doubles used in tests.
        const stored = await Promise.resolve(window.api.updates.getState());
        if (stored.status !== 'skipped') nextAuto = stored;
      }
      if (run !== loadRunRef.current) return;
      setSettings(nextSettings);
      setAutoState(nextAuto);
    } catch (cause) {
      if (run !== loadRunRef.current) return;
      setError(messageOf(cause));
    } finally {
      if (run === loadRunRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  // Auto banner: opens once per version per mount; a version the user
  // dismissed (persisted in settings.dismissedUpdateVersion) never reopens it.
  useEffect(() => {
    if (autoState === null || autoState.status !== 'update' || !autoState.availableVersion) return;
    if (settings === null || settings.dismissedUpdateVersion === autoState.availableVersion) return;
    if (autoShownVersionsRef.current.has(autoState.availableVersion)) return;
    autoShownVersionsRef.current.add(autoState.availableVersion);
    setBanner({ version: autoState.availableVersion, url: autoState.releaseUrl });
  }, [autoState, settings]);

  async function handleCheck(): Promise<void> {
    if (checking) return;
    setChecking(true);
    try {
      const next = await window.api.updates.check('manual');
      setManualState(next);
    } catch (cause) {
      setNotice({ kind: 'error', text: `检查更新失败：${messageOf(cause)}` });
    } finally {
      setChecking(false);
    }
  }

  async function handleOpenRelease(url: string | undefined): Promise<void> {
    if (url === undefined || url === '') return;
    try {
      const opened = await window.api.updates.openRelease(url);
      if (!opened) setNotice({ kind: 'error', text: '无法打开发布页：该链接不被允许' });
    } catch (cause) {
      setNotice({ kind: 'error', text: `打开发布页失败：${messageOf(cause)}` });
    }
  }

  async function handleDismiss(target: string | null | undefined): Promise<void> {
    if (dismissing || target === null || target === undefined || target === '') return;
    setDismissing(true);
    try {
      await window.api.updates.dismiss(target);
      setBanner(null);
      await load();
    } catch (cause) {
      setNotice({ kind: 'error', text: `忽略版本失败：${messageOf(cause)}` });
    } finally {
      setDismissing(false);
    }
  }

  if (settings === null && error !== null) {
    return (
      <section className="rounded-lg border border-red-200 bg-white p-6 text-center">
        <p className="text-sm text-red-600">更新信息加载失败：{error}</p>
        <button
          type="button"
          onClick={() => void load()}
          className="mt-3 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
        >
          重试
        </button>
      </section>
    );
  }

  if (settings === null && loading) {
    return (
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold">关于与更新</h2>
        </div>
        <p className="px-4 py-6 text-center text-sm text-slate-400">正在加载更新信息…</p>
      </section>
    );
  }

  if (settings === null) return null;

  const shownVersion = version === '' ? '—' : version;
  // Auto-discovered updates surface through the banner only (the banner is
  // the version's single display), so the inline result block is reserved for
  // manual check results — which always display, dismissed version or not.
  const shownState =
    manualState ??
    (autoState !== null && autoState.status !== 'skipped' && autoState.status !== 'update'
      ? autoState
      : null);
  const updateResult = shownState !== null && shownState.status === 'update' ? shownState : null;
  // The banner already shows this exact update; the inline block would only
  // duplicate its actions.
  const bannerCoversResult =
    banner !== null &&
    updateResult !== null &&
    updateResult.availableVersion === banner.version;

  return (
    <section className="rounded-lg border border-slate-200 bg-white">
      <div className="border-b border-slate-100 px-4 py-3">
        <h2 className="text-sm font-semibold">关于与更新</h2>
      </div>
      <div className="space-y-3 px-4 py-4 text-sm">
        {banner !== null && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-200 bg-amber-50 px-4 py-2 text-amber-800"
          >
            <p className="font-medium">{`发现新版本 ${banner.version}，可前往发布页查看更新内容。`}</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={dismissing}
                onClick={() => void handleOpenRelease(banner.url)}
                className={BANNER_BUTTON}
              >
                打开发布页
              </button>
              <button
                type="button"
                disabled={dismissing}
                onClick={() => void handleDismiss(banner.version)}
                className={BANNER_BUTTON}
              >
                忽略此版本
              </button>
              <button
                type="button"
                onClick={() => setBanner(null)}
                aria-label="关闭更新提醒"
                className={BANNER_BUTTON}
              >
                关闭
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
          <p>{`当前版本 ${shownVersion}`}</p>
          <p className="text-slate-500">{`自动检查更新：${settings.autoCheckUpdates ? '已开启' : '已关闭'}`}</p>
        </div>

        {shownState !== null && !bannerCoversResult && (
          <div className="rounded-md border border-slate-200 px-3 py-2">
            {shownState.status === 'update' && (
              <>
                <p className="font-medium text-slate-700">
                  {`发现新版本 ${shownState.availableVersion ?? '—'}（当前 ${shownVersion}）`}
                </p>
                {shownState.notes !== undefined && (
                  <p className="mt-1 whitespace-pre-wrap text-xs text-slate-500">
                    {shownState.notes}
                  </p>
                )}
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handleOpenRelease(shownState?.releaseUrl)}
                    className={BUTTON_SECONDARY}
                  >
                    打开发布页
                  </button>
                  <button
                    type="button"
                    disabled={dismissing}
                    onClick={() => void handleDismiss(shownState?.availableVersion)}
                    className={BUTTON_SECONDARY}
                  >
                    忽略此版本
                  </button>
                </div>
              </>
            )}
            {shownState.status === 'latest' && (
              <p className="text-slate-600">{`已是最新版本（当前 ${shownVersion}）`}</p>
            )}
            {(shownState.status === 'error' || shownState.status === 'rate_limited') && (
              <p className="text-red-600">{`检查更新失败：${shownState.error ?? '未知错误'}`}</p>
            )}
            {shownState.status === 'no_release' && (
              <p className="text-slate-600">仓库暂无发布版本</p>
            )}
          </div>
        )}

        {shownState === null && (
          <div className="rounded-md border border-slate-200 px-3 py-2 text-slate-500">
            <p>{`上次检查结果：${checkResultLabel(settings.lastUpdateCheckResult)}`}</p>
            <p className="mt-1 text-xs text-slate-400">
              {`上次检查时间：${settings.lastUpdateCheckAt === null ? '从未检查' : formatDateTime(settings.lastUpdateCheckAt)}`}
            </p>
          </div>
        )}

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => void handleCheck()}
            disabled={checking || loading}
            className={BUTTON_SECONDARY}
          >
            {checking ? '正在检查…' : '检查更新'}
          </button>
          <span className="text-xs text-slate-400">同一分钟内的重复检查会被跳过</span>
        </div>

        {notice !== null && (
          <div
            role="status"
            className={`rounded-md border px-4 py-2 ${
              notice.kind === 'success'
                ? 'border-green-200 bg-green-50 text-green-700'
                : 'border-red-200 bg-red-50 text-red-700'
            }`}
          >
            {notice.text}
          </div>
        )}
      </div>
    </section>
  );
}
