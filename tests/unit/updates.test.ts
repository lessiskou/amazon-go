// tests/unit/updates.test.ts
import { describe, expect, it, vi } from 'vitest';
import { createUpdateService, isSafeReleaseUrl } from '../../src/main/services/updates';
import { makeSettingsRepo } from '../helpers';

const repo = (initial: Partial<ReturnType<typeof makeSettingsRepo>['get']> = {}) => {
  const base = makeSettingsRepo({ autoCheckUpdates: true, ...initial });
  return { ...base, update: vi.fn(base.update) };
};
const now = () => new Date('2026-12-02T00:00:00Z');

it('detects a newer release and validates the URL', async () => {
  const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
    tag_name: 'v1.1.0', html_url: 'https://github.com/lessiskou/amazon-go/releases/tag/v1.1.0', body: '修复若干问题',
  }), { status: 200, headers: { etag: '"abc"' } }));
  const settings = repo();
  const service = createUpdateService({ fetchImpl, settingsRepo: settings, currentVersion: '1.0.0', now });
  const state = await service.check('manual');
  expect(state.status).toBe('update');
  expect(state.availableVersion).toBe('1.1.0');
  expect(isSafeReleaseUrl(state.releaseUrl!)).toBe(true);
  expect(isSafeReleaseUrl('https://evil.example/releases')).toBe(false);
  expect(settings.get().lastUpdateETag).toBe('"abc"');
});

it('handles 304, 404 and rate-limit responses', async () => {
  const notModified = createUpdateService({ fetchImpl: vi.fn(async () => new Response(null, { status: 304 })), settingsRepo: repo(), currentVersion: '1.0.0', now });
  expect((await notModified.check('manual')).status).toBe('latest');

  const missing = createUpdateService({ fetchImpl: vi.fn(async () => new Response('{}', { status: 404 })), settingsRepo: repo(), currentVersion: '1.0.0', now });
  expect((await missing.check('manual')).status).toBe('no_release');

  const limited = createUpdateService({ fetchImpl: vi.fn(async () => new Response('{}', { status: 403, headers: { 'x-ratelimit-reset': '1764547200' } })), settingsRepo: repo(), currentVersion: '1.0.0', now });
  expect((await limited.check('manual')).status).toBe('rate_limited');
});

it('skips automatic checks inside the interval but allows a manual check', async () => {
  const settings = repo({ lastUpdateCheckAt: '2026-12-01T23:30:00.000Z' });
  const fetchImpl = vi.fn(async () => new Response('{}', { status: 404 }));
  const service = createUpdateService({ fetchImpl, settingsRepo: settings, currentVersion: '1.0.0', now });
  expect((await service.check('auto')).status).toBe('skipped');
  await service.check('manual');
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});

it('does not repeat a manual check within the same minute', async () => {
  const settings = repo({ lastUpdateCheckAt: '2026-12-02T00:00:05.000Z' });
  const fetchImpl = vi.fn(async () => new Response('{}', { status: 404 }));
  const service = createUpdateService({ fetchImpl, settingsRepo: settings, currentVersion: '1.0.0', now });
  expect((await service.check('manual')).status).toBe('skipped');
  expect(fetchImpl).not.toHaveBeenCalled();
});

it('turns network failures and non-SemVer tags into errors', async () => {
  const offline = createUpdateService({ fetchImpl: vi.fn(async () => { throw new Error('offline'); }), settingsRepo: repo(), currentVersion: '1.0.0', now });
  expect((await offline.check('manual')).status).toBe('error');

  const badTag = createUpdateService({
    fetchImpl: vi.fn(async () => new Response(JSON.stringify({ tag_name: 'latest-build', html_url: 'https://github.com/lessiskou/amazon-go/releases/tag/latest-build' }), { status: 200 })),
    settingsRepo: repo(), currentVersion: '1.0.0', now,
  });
  expect((await badTag.check('manual')).status).toBe('error');
});

it('dismisses an available version', async () => {
  const settings = repo();
  const service = createUpdateService({ fetchImpl: vi.fn(), settingsRepo: settings, currentVersion: '1.0.0', now });
  await service.dismiss('1.1.0');
  expect(settings.get().dismissedUpdateVersion).toBe('1.1.0');
});

it('keeps the stored ETag on 304 and sends it as If-None-Match', async () => {
  const settings = repo({ lastUpdateETag: '"old"' });
  const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => new Response(null, { status: 304 }));
  const service = createUpdateService({ fetchImpl, settingsRepo: settings, currentVersion: '1.0.0', now });
  expect((await service.check('manual')).status).toBe('latest');
  const headers = fetchImpl.mock.calls[0]?.[1]?.headers as Record<string, string>;
  expect(headers['If-None-Match']).toBe('"old"');
  expect(settings.get().lastUpdateETag).toBe('"old"');
});

it('skips the automatic check when disabled but still allows a manual check', async () => {
  const settings = repo({ autoCheckUpdates: false });
  const fetchImpl = vi.fn(async () => new Response('{}', { status: 404 }));
  const service = createUpdateService({ fetchImpl, settingsRepo: settings, currentVersion: '1.0.0', now });
  expect((await service.check('auto')).status).toBe('skipped');
  expect(fetchImpl).not.toHaveBeenCalled();
  expect((await service.check('manual')).status).toBe('no_release');
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});

it('reports latest when the local version is not older', async () => {
  const sameVersion = createUpdateService({
    fetchImpl: vi.fn(async () => new Response(JSON.stringify({ tag_name: 'v1.0.0', html_url: 'https://github.com/lessiskou/amazon-go/releases/tag/v1.0.0' }), { status: 200 })),
    settingsRepo: repo(), currentVersion: '1.0.0', now,
  });
  expect((await sameVersion.check('manual')).status).toBe('latest');

  const olderRemote = createUpdateService({
    fetchImpl: vi.fn(async () => new Response(JSON.stringify({ tag_name: 'v0.9.0', html_url: 'https://github.com/lessiskou/amazon-go/releases/tag/v0.9.0' }), { status: 200 })),
    settingsRepo: repo(), currentVersion: '1.0.0', now,
  });
  expect((await olderRemote.check('manual')).status).toBe('latest');
});

it('opens only safe release URLs and only with an opener', async () => {
  const openExternal = vi.fn(async () => {});
  const service = createUpdateService({ fetchImpl: vi.fn(), settingsRepo: repo(), currentVersion: '1.0.0', now, openExternal });
  const safeUrl = 'https://github.com/lessiskou/amazon-go/releases/tag/v1.1.0';
  expect(await service.openReleasePage(safeUrl)).toBe(true);
  expect(openExternal).toHaveBeenCalledWith(safeUrl);
  expect(await service.openReleasePage('https://evil.example/releases')).toBe(false);
  expect(openExternal).toHaveBeenCalledTimes(1);

  const openerless = createUpdateService({ fetchImpl: vi.fn(), settingsRepo: repo(), currentVersion: '1.0.0', now });
  expect(await openerless.openReleasePage(safeUrl)).toBe(false);
});

it('reports an error when the 200 body is not valid JSON', async () => {
  const service = createUpdateService({
    fetchImpl: vi.fn(async () => new Response('不是 JSON', { status: 200 })),
    settingsRepo: repo(), currentVersion: '1.0.0', now,
  });
  expect((await service.check('manual')).status).toBe('error');
});
