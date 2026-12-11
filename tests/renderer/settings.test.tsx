// tests/renderer/settings.test.tsx
// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SettingsPage from '../../src/renderer/src/pages/SettingsPage';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';

// RTL's auto-cleanup needs global afterEach, which vitest does not provide
// with `globals: false`; without this, every test in the file shares one DOM.
afterEach(cleanup);

describe('SettingsPage', () => {
  it('validates urgent/warning days and saves valid settings', async () => {
    window.api = {
      settings: {
        get: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
        update: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
        reset: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
        getInfo: vi.fn().mockResolvedValue({ version: '0.1.0', schemaVersion: 1, dbPath: 'C:\\data.db', backupDir: 'C:\\backups' }),
      },
      backup: { export: vi.fn(), previewImport: vi.fn(), commitImport: vi.fn(), openFolder: vi.fn() },
      updates: { check: vi.fn().mockResolvedValue({ status: 'latest' }), getState: vi.fn().mockReturnValue({ status: 'latest' }), dismiss: vi.fn(), openRelease: vi.fn() },
    } as any;
    render(<SettingsPage />);
    await userEvent.clear(screen.getByLabelText('紧急天数'));
    await userEvent.type(screen.getByLabelText('紧急天数'), '30');
    await userEvent.click(screen.getByText('保存设置'));
    expect(screen.getByText('紧急天数必须小于预警天数')).toBeTruthy();
    expect(window.api.settings.update).not.toHaveBeenCalled();
    await userEvent.clear(screen.getByLabelText('紧急天数'));
    await userEvent.type(screen.getByLabelText('紧急天数'), '20');
    await userEvent.click(screen.getByText('保存设置'));
    expect(window.api.settings.update).toHaveBeenCalledWith(expect.objectContaining({ urgentDays: 20 }));
  });

  it('saves every editable field in one settings.update call', async () => {
    window.api = {
      settings: {
        get: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
        update: vi.fn().mockResolvedValue({ ...DEFAULT_SETTINGS, targetCoverageDays: 45 }),
        reset: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
        getInfo: vi.fn().mockResolvedValue({ version: '0.1.0', schemaVersion: 1, dbPath: 'C:\\data.db', backupDir: 'C:\\backups' }),
      },
      backup: { export: vi.fn(), previewImport: vi.fn(), commitImport: vi.fn(), openFolder: vi.fn() },
      updates: { check: vi.fn().mockResolvedValue({ status: 'latest' }), getState: vi.fn().mockReturnValue({ status: 'latest' }), dismiss: vi.fn(), openRelease: vi.fn() },
    } as any;
    render(<SettingsPage />);
    await userEvent.clear(screen.getByLabelText('目标覆盖天数'));
    await userEvent.type(screen.getByLabelText('目标覆盖天数'), '45');
    await userEvent.click(screen.getByText('保存设置'));
    expect(window.api.settings.update).toHaveBeenCalledWith({
      warningWindowDays: 7,
      urgentDays: 15,
      warningDays: 30,
      targetCoverageDays: 45,
      salesRankingWindowDays: 7,
      slowRankingWindowDays: 30,
      staleAfterDays: 7,
      suggestedQtyEnabled: true,
      autoBackupRetention: 10,
      autoCheckUpdates: true,
      updateCheckIntervalHours: 24,
    });
    expect(await screen.findByText('设置已保存')).toBeTruthy();
  });

  it('restores defaults and repopulates the form from the reset result', async () => {
    window.api = {
      settings: {
        get: vi.fn().mockResolvedValue({ ...DEFAULT_SETTINGS, urgentDays: 5, warningDays: 40 }),
        update: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
        reset: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
        getInfo: vi.fn().mockResolvedValue({ version: '0.1.0', schemaVersion: 1, dbPath: 'C:\\data.db', backupDir: 'C:\\backups' }),
      },
      backup: { export: vi.fn(), previewImport: vi.fn(), commitImport: vi.fn(), openFolder: vi.fn() },
      updates: { check: vi.fn().mockResolvedValue({ status: 'latest' }), getState: vi.fn().mockReturnValue({ status: 'latest' }), dismiss: vi.fn(), openRelease: vi.fn() },
    } as any;
    render(<SettingsPage />);
    const urgent = screen.getByLabelText('紧急天数');
    await waitFor(() => expect(urgent).toHaveValue(5));
    await userEvent.click(screen.getByText('恢复默认'));
    expect(window.api.settings.reset).toHaveBeenCalled();
    await waitFor(() => expect(urgent).toHaveValue(15));
    expect(await screen.findByText('已恢复默认设置')).toBeTruthy();
  });

  it('exports a backup and reports the saved path', async () => {
    window.api = {
      settings: {
        get: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
        update: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
        reset: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
        getInfo: vi.fn().mockResolvedValue({ version: '0.1.0', schemaVersion: 1, dbPath: 'C:\\data.db', backupDir: 'C:\\backups' }),
      },
      backup: {
        export: vi.fn().mockResolvedValue('C:\\backups\\amazon-inventory-backup-20261211-101500.zip'),
        previewImport: vi.fn(),
        commitImport: vi.fn(),
        openFolder: vi.fn(),
      },
      updates: { check: vi.fn().mockResolvedValue({ status: 'latest' }), getState: vi.fn().mockReturnValue({ status: 'latest' }), dismiss: vi.fn(), openRelease: vi.fn() },
    } as any;
    render(<SettingsPage />);
    await userEvent.click(await screen.findByText('导出备份'));
    expect(await screen.findByText('备份已导出：C:\\backups\\amazon-inventory-backup-20261211-101500.zip')).toBeTruthy();
    expect(window.api.backup.export).toHaveBeenCalled();
  });

  it('imports a backup only after confirming the overwrite warning', async () => {
    window.api = {
      settings: {
        get: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
        update: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
        reset: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
        getInfo: vi.fn().mockResolvedValue({ version: '0.1.0', schemaVersion: 1, dbPath: 'C:\\data.db', backupDir: 'C:\\backups' }),
      },
      backup: {
        export: vi.fn(),
        previewImport: vi.fn().mockResolvedValue({
          token: 'tok-1',
          summary: { exportedAt: '2026-12-10T08:00:00.000Z', skus: 3, snapshots: 30, shipments: 2, settings: 8 },
          warnings: ['备份由不同版本的应用导出：0.0.9（当前 0.1.0）'],
        }),
        commitImport: vi.fn().mockResolvedValue({ skus: 3, snapshots: 30, shipments: 2 }),
        openFolder: vi.fn(),
      },
      updates: { check: vi.fn().mockResolvedValue({ status: 'latest' }), getState: vi.fn().mockReturnValue({ status: 'latest' }), dismiss: vi.fn(), openRelease: vi.fn() },
    } as any;
    render(<SettingsPage />);
    await userEvent.click(await screen.findByText('导入备份'));
    expect(await screen.findByText('将完全覆盖当前所有数据，且不可撤销')).toBeTruthy();
    expect(screen.getByText(/快照 30 条/)).toBeTruthy();
    expect(screen.getByText('备份由不同版本的应用导出：0.0.9（当前 0.1.0）')).toBeTruthy();
    await userEvent.click(screen.getByText('确认导入'));
    expect(window.api.backup.commitImport).toHaveBeenCalledWith('tok-1');
    expect(await screen.findByText(/已恢复备份/)).toBeTruthy();
    // The commit refreshes the page state, so getInfo runs again.
    expect(window.api.settings.getInfo).toHaveBeenCalledTimes(2);
  });

  it('resyncs the page when an import commit fails after the restore', async () => {
    window.api = {
      settings: {
        get: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
        update: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
        reset: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
        getInfo: vi.fn().mockResolvedValue({ version: '0.1.0', schemaVersion: 1, dbPath: 'C:\\data.db', backupDir: 'C:\\backups' }),
      },
      backup: {
        export: vi.fn(),
        previewImport: vi.fn().mockResolvedValue({
          token: 'tok-2',
          summary: { exportedAt: '2026-12-10T08:00:00.000Z', skus: 1, snapshots: 5, shipments: 1, settings: 8 },
          warnings: [],
        }),
        commitImport: vi.fn().mockRejectedValue(new Error('恢复备份失败，已保留原数据：UNIQUE constraint failed')),
        openFolder: vi.fn(),
      },
      updates: { check: vi.fn().mockResolvedValue({ status: 'latest' }), getState: vi.fn().mockReturnValue({ status: 'latest' }), dismiss: vi.fn(), openRelease: vi.fn() },
    } as any;
    render(<SettingsPage />);
    await userEvent.click(await screen.findByText('导入备份'));
    await screen.findByText('将完全覆盖当前所有数据，且不可撤销');
    await userEvent.click(screen.getByText('确认导入'));
    // The restore may already have applied before the commit threw, so the
    // error must not claim the data is untouched and the page must resync.
    expect(await screen.findByText(/导入失败：恢复备份失败.*数据可能已被替换/)).toBeTruthy();
    expect(window.api.settings.getInfo).toHaveBeenCalledTimes(2);
  });

  it('shows a manual update check result and opens the release page', async () => {
    window.api = {
      settings: {
        get: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
        update: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
        reset: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
        getInfo: vi.fn().mockResolvedValue({ version: '0.1.0', schemaVersion: 1, dbPath: 'C:\\data.db', backupDir: 'C:\\backups' }),
      },
      backup: { export: vi.fn(), previewImport: vi.fn(), commitImport: vi.fn(), openFolder: vi.fn() },
      updates: {
        check: vi.fn()
          .mockResolvedValueOnce({ status: 'skipped' })
          .mockResolvedValue({
            status: 'update',
            availableVersion: '0.2.0',
            releaseUrl: 'https://github.com/lessiskou/amazon-go/releases/tag/v0.2.0',
            notes: '修复与改进',
          }),
        getState: vi.fn().mockReturnValue({ status: 'skipped' }),
        dismiss: vi.fn(),
        openRelease: vi.fn().mockResolvedValue(true),
      },
    } as any;
    render(<SettingsPage />);
    await screen.findByText('自动检查更新：已开启');
    await userEvent.click(screen.getByText('检查更新'));
    expect(await screen.findByText(/发现新版本 0\.2\.0/)).toBeTruthy();
    expect(screen.getByText('修复与改进')).toBeTruthy();
    expect(window.api.updates.check).toHaveBeenCalledWith('manual');
    await userEvent.click(screen.getByText('打开发布页'));
    expect(window.api.updates.openRelease).toHaveBeenCalledWith('https://github.com/lessiskou/amazon-go/releases/tag/v0.2.0');
  });

  it('persists the auto check updates toggle through save', async () => {
    window.api = {
      settings: {
        get: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
        update: vi.fn().mockResolvedValue({ ...DEFAULT_SETTINGS, autoCheckUpdates: false }),
        reset: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
        getInfo: vi.fn().mockResolvedValue({ version: '0.1.0', schemaVersion: 1, dbPath: 'C:\\data.db', backupDir: 'C:\\backups' }),
      },
      backup: { export: vi.fn(), previewImport: vi.fn(), commitImport: vi.fn(), openFolder: vi.fn() },
      updates: { check: vi.fn().mockResolvedValue({ status: 'latest' }), getState: vi.fn().mockReturnValue({ status: 'latest' }), dismiss: vi.fn(), openRelease: vi.fn() },
    } as any;
    render(<SettingsPage />);
    await screen.findByText('自动检查更新：已开启');
    await userEvent.click(screen.getByLabelText('自动检查更新'));
    await userEvent.click(screen.getByText('保存设置'));
    expect(window.api.settings.update).toHaveBeenCalledWith(expect.objectContaining({ autoCheckUpdates: false }));
    expect(await screen.findByText('设置已保存')).toBeTruthy();
  });

  it('suppresses the auto banner for a dismissed version but still shows manual results', async () => {
    window.api = {
      settings: {
        get: vi.fn().mockResolvedValue({ ...DEFAULT_SETTINGS, dismissedUpdateVersion: '0.2.0' }),
        update: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
        reset: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
        getInfo: vi.fn().mockResolvedValue({ version: '0.1.0', schemaVersion: 1, dbPath: 'C:\\data.db', backupDir: 'C:\\backups' }),
      },
      backup: { export: vi.fn(), previewImport: vi.fn(), commitImport: vi.fn(), openFolder: vi.fn() },
      updates: {
        check: vi.fn().mockResolvedValue({
          status: 'update',
          availableVersion: '0.2.0',
          releaseUrl: 'https://github.com/lessiskou/amazon-go/releases/tag/v0.2.0',
        }),
        getState: vi.fn().mockReturnValue({ status: 'skipped' }),
        dismiss: vi.fn(),
        openRelease: vi.fn(),
      },
    } as any;
    render(<SettingsPage />);
    await screen.findByText('自动检查更新：已开启');
    // The dismissed version must not resurface through the auto path.
    expect(screen.queryByText(/发现新版本 0\.2\.0/)).toBeNull();
    await userEvent.click(screen.getByText('检查更新'));
    // A manual check still displays the available version.
    expect(await screen.findByText(/发现新版本 0\.2\.0/)).toBeTruthy();
  });

  it('auto-shows the update banner once per version and dismisses it on request', async () => {
    window.api = {
      settings: {
        get: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
        update: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
        reset: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
        getInfo: vi.fn().mockResolvedValue({ version: '0.1.0', schemaVersion: 1, dbPath: 'C:\\data.db', backupDir: 'C:\\backups' }),
      },
      backup: { export: vi.fn(), previewImport: vi.fn(), commitImport: vi.fn(), openFolder: vi.fn() },
      updates: {
        check: vi.fn()
          .mockResolvedValueOnce({
            status: 'update',
            availableVersion: '0.2.0',
            releaseUrl: 'https://github.com/lessiskou/amazon-go/releases/tag/v0.2.0',
          })
          .mockResolvedValue({ status: 'skipped' }),
        getState: vi.fn().mockReturnValue({
          status: 'update',
          availableVersion: '0.2.0',
          releaseUrl: 'https://github.com/lessiskou/amazon-go/releases/tag/v0.2.0',
        }),
        dismiss: vi.fn().mockResolvedValue(undefined),
        openRelease: vi.fn(),
      },
    } as any;
    render(<SettingsPage />);
    expect(await screen.findByText(/发现新版本 0\.2\.0/)).toBeTruthy();
    await userEvent.click(screen.getByText('忽略此版本'));
    expect(window.api.updates.dismiss).toHaveBeenCalledWith('0.2.0');
    await waitFor(() => expect(screen.queryByText(/可前往发布页查看/)).toBeNull());
    // After the banner the panel reloaded, and the sync getState double fed it.
    expect(window.api.updates.getState).toHaveBeenCalled();
  });
});
