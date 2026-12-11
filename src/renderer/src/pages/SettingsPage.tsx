import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppInfo } from '../../../shared/ipc';
import { DEFAULT_SETTINGS, validateSettings } from '../../../shared/settings';
import type { SalesWindow, Settings } from '../../../shared/types';
import BackupPanel from '../components/BackupPanel';
import UpdatePanel from '../components/UpdatePanel';

type Notice = { kind: 'success' | 'error'; text: string } | null;

/** Input-friendly union of the draft's field values. */
type FormValue = string | boolean;
type FormRecord = Record<keyof SettingsFormState, FormValue>;

/** Draft of every editable setting, held as input strings for natural typing. */
interface SettingsFormState {
  warningWindowDays: string;
  urgentDays: string;
  warningDays: string;
  targetCoverageDays: string;
  salesRankingWindowDays: string;
  slowRankingWindowDays: string;
  staleAfterDays: string;
  suggestedQtyEnabled: boolean;
  autoBackupRetention: string;
  autoCheckUpdates: boolean;
  updateCheckIntervalHours: string;
}

const WINDOWS: readonly SalesWindow[] = [7, 30, 90];

const INPUT_CLASS =
  'w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm focus:border-slate-500 focus:outline-none';
const BUTTON_PRIMARY =
  'rounded-md bg-slate-900 px-3 py-1.5 text-sm text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50';
const BUTTON_SECONDARY =
  'rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50';

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function toForm(settings: Settings): SettingsFormState {
  return {
    warningWindowDays: String(settings.warningWindowDays),
    urgentDays: String(settings.urgentDays),
    warningDays: String(settings.warningDays),
    targetCoverageDays: String(settings.targetCoverageDays),
    salesRankingWindowDays: String(settings.salesRankingWindowDays),
    slowRankingWindowDays: String(settings.slowRankingWindowDays),
    staleAfterDays: String(settings.staleAfterDays),
    suggestedQtyEnabled: settings.suggestedQtyEnabled,
    autoBackupRetention: String(settings.autoBackupRetention),
    autoCheckUpdates: settings.autoCheckUpdates,
    updateCheckIntervalHours: String(settings.updateCheckIntervalHours),
  };
}

/** Only the editable fields; update bookkeeping stays owned by the main process. */
function buildPatch(form: SettingsFormState): Partial<Settings> {
  return {
    warningWindowDays: Number(form.warningWindowDays) as SalesWindow,
    urgentDays: Number(form.urgentDays),
    warningDays: Number(form.warningDays),
    targetCoverageDays: Number(form.targetCoverageDays),
    salesRankingWindowDays: Number(form.salesRankingWindowDays) as SalesWindow,
    slowRankingWindowDays: Number(form.slowRankingWindowDays) as SalesWindow,
    staleAfterDays: Number(form.staleAfterDays),
    suggestedQtyEnabled: form.suggestedQtyEnabled,
    autoBackupRetention: Number(form.autoBackupRetention),
    autoCheckUpdates: form.autoCheckUpdates,
    updateCheckIntervalHours: Number(form.updateCheckIntervalHours),
  };
}

/**
 * Fields edited while the initial load was in flight keep their user value;
 * everything else syncs to storage. The form skeleton renders before settings
 * arrive, so a fast user can be typing when `settings.get()` resolves.
 */
function mergeTouchedForm(
  loaded: SettingsFormState,
  prev: SettingsFormState,
  touched: ReadonlySet<keyof SettingsFormState>,
): SettingsFormState {
  const merged = loaded as FormRecord;
  const previous = prev as FormRecord;
  for (const key of touched) {
    merged[key] = previous[key];
  }
  return merged as unknown as SettingsFormState;
}

/** One window field (预警销量窗口 / 排行窗口), values limited to 7/30/90. */
function WindowSelect({
  id,
  label,
  value,
  onValueChange,
}: {
  id: string;
  label: string;
  value: string;
  onValueChange(value: string): void;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs text-slate-500">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        className={`mt-1 ${INPUT_CLASS}`}
      >
        {WINDOWS.map((days) => (
          <option key={days} value={String(days)}>
            {`近 ${days} 天`}
          </option>
        ))}
      </select>
    </div>
  );
}

/** One numeric field; the exact range hint stays outside the label element. */
function NumberField({
  id,
  label,
  hint,
  value,
  onValueChange,
}: {
  id: string;
  label: string;
  hint: string;
  value: string;
  onValueChange(value: string): void;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs text-slate-500">
        {label}
      </label>
      <input
        id={id}
        type="number"
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        className={`mt-1 ${INPUT_CLASS}`}
      />
      <p className="mt-1 text-xs text-slate-400">{hint}</p>
    </div>
  );
}

/** One checkbox field (建议发货量 / 自动检查更新). */
function BooleanField({
  id,
  label,
  hint,
  checked,
  onCheckedChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  onCheckedChange(checked: boolean): void;
}) {
  return (
    <div>
      <label htmlFor={id} className="flex items-center gap-2 text-sm text-slate-600">
        <input
          id={id}
          type="checkbox"
          checked={checked}
          onChange={(event) => onCheckedChange(event.target.checked)}
        />
        {label}
      </label>
      <p className="mt-1 text-xs text-slate-400">{hint}</p>
    </div>
  );
}

/** Path display row of the 数据路径 section. */
function PathRow({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-slate-400">{label}</dt>
      <dd className="mt-0.5 break-all font-mono text-xs tabular-nums">{value}</dd>
    </div>
  );
}

/**
 * 设置页面：计算参数表单、备份面板、更新面板与数据路径展示。表单骨架在
 * 设置加载完成前就渲染（先用默认值占位，加载完成后覆盖），保存前在本地
 * 复用 shared/settings 的校验规则，避免无效输入到达 IPC。
 */
export default function SettingsPage() {
  const [form, setForm] = useState<SettingsFormState>(() => toForm(DEFAULT_SETTINGS));
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const loadRunRef = useRef(0);
  const touchedKeysRef = useRef<Set<keyof SettingsFormState>>(new Set());

  /**
   * Settings + info loader with the shared stale-run semantics: superseded
   * runs (a refresh or an unmounted page) never write state.
   */
  const load = useCallback(async (): Promise<void> => {
    const run = ++loadRunRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const [nextSettings, nextInfo] = await Promise.all([
        window.api.settings.get(),
        window.api.settings.getInfo(),
      ]);
      if (run !== loadRunRef.current) return;
      setForm((prev) => mergeTouchedForm(toForm(nextSettings), prev, touchedKeysRef.current));
      setInfo(nextInfo);
    } catch (cause) {
      if (run !== loadRunRef.current) return;
      setLoadError(messageOf(cause));
    } finally {
      if (run === loadRunRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** After every import commit attempt the whole page resyncs from storage. */
  const handleImported = useCallback((): void => {
    touchedKeysRef.current.clear();
    void load();
    setRefreshSignal((value) => value + 1);
  }, [load]);

  function updateField<K extends keyof SettingsFormState>(key: K, value: SettingsFormState[K]): void {
    touchedKeysRef.current.add(key);
    setForm((prev) => ({ ...prev, [key]: value }));
    if (formError !== null) setFormError(null);
  }

  async function handleSave(): Promise<void> {
    if (loading || saving || resetting) return;
    setFormError(null);
    const patch = buildPatch(form);
    // Same rules (and exact Chinese messages) the main process enforces, so
    // invalid input never reaches IPC; the message renders inline first.
    try {
      validateSettings(patch);
    } catch (cause) {
      setFormError(messageOf(cause));
      return;
    }
    setSaving(true);
    try {
      const saved = await window.api.settings.update(patch);
      touchedKeysRef.current.clear();
      setForm(toForm(saved));
      setNotice({ kind: 'success', text: '设置已保存' });
    } catch (cause) {
      setFormError(messageOf(cause));
    } finally {
      setSaving(false);
    }
  }

  async function handleReset(): Promise<void> {
    if (loading || saving || resetting) return;
    setFormError(null);
    setResetting(true);
    try {
      const restored = await window.api.settings.reset();
      touchedKeysRef.current.clear();
      setForm(toForm(restored));
      setNotice({ kind: 'success', text: '已恢复默认设置' });
    } catch (cause) {
      setNotice({ kind: 'error', text: `恢复默认失败：${messageOf(cause)}` });
    } finally {
      setResetting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">设置</h1>
        <p className="mt-1 text-sm text-slate-500">计算参数、数据备份与应用更新</p>
      </div>

      {loadError !== null && (
        <div className="flex items-center justify-between gap-3 rounded-md border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          <p>加载失败：{loadError}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="shrink-0 rounded-md border border-red-300 bg-white px-3 py-1 text-sm text-red-700 hover:bg-red-50"
          >
            重试
          </button>
        </div>
      )}

      {notice !== null && (
        <div
          role="status"
          className={`rounded-md border px-4 py-2 text-sm ${
            notice.kind === 'success'
              ? 'border-green-200 bg-green-50 text-green-700'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {notice.text}
        </div>
      )}

      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold">计算参数</h2>
        </div>
        <div className="px-4 py-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <WindowSelect
              id="warning-window"
              label="预警销量窗口"
              value={form.warningWindowDays}
              onValueChange={(value) => updateField('warningWindowDays', value)}
            />
            <NumberField
              id="urgent-days"
              label="紧急天数"
              hint="1–365 的整数，且必须小于预警天数"
              value={form.urgentDays}
              onValueChange={(value) => updateField('urgentDays', value)}
            />
            <NumberField
              id="warning-days"
              label="预警天数"
              hint="1–365 的整数"
              value={form.warningDays}
              onValueChange={(value) => updateField('warningDays', value)}
            />
            <NumberField
              id="target-coverage-days"
              label="目标覆盖天数"
              hint="1–365 的整数"
              value={form.targetCoverageDays}
              onValueChange={(value) => updateField('targetCoverageDays', value)}
            />
            <NumberField
              id="stale-after-days"
              label="数据过期天数"
              hint="1–365 的整数"
              value={form.staleAfterDays}
              onValueChange={(value) => updateField('staleAfterDays', value)}
            />
            <WindowSelect
              id="sales-ranking-window"
              label="销量排行窗口"
              value={form.salesRankingWindowDays}
              onValueChange={(value) => updateField('salesRankingWindowDays', value)}
            />
            <WindowSelect
              id="slow-ranking-window"
              label="滞销排行窗口"
              value={form.slowRankingWindowDays}
              onValueChange={(value) => updateField('slowRankingWindowDays', value)}
            />
            <NumberField
              id="auto-backup-retention"
              label="自动备份保留数"
              hint="3–30 个备份文件"
              value={form.autoBackupRetention}
              onValueChange={(value) => updateField('autoBackupRetention', value)}
            />
            <NumberField
              id="update-interval-hours"
              label="检查更新间隔"
              hint="1–168 小时"
              value={form.updateCheckIntervalHours}
              onValueChange={(value) => updateField('updateCheckIntervalHours', value)}
            />
          </div>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <BooleanField
              id="suggested-qty"
              label="建议发货量"
              hint="在数据录入与榜单中显示建议发货量"
              checked={form.suggestedQtyEnabled}
              onCheckedChange={(checked) => updateField('suggestedQtyEnabled', checked)}
            />
            <BooleanField
              id="auto-check-updates"
              label="自动检查更新"
              hint="按检查间隔自动检查新版本"
              checked={form.autoCheckUpdates}
              onCheckedChange={(checked) => updateField('autoCheckUpdates', checked)}
            />
          </div>

          {formError !== null && (
            <div
              role="alert"
              className="mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
            >
              <p>{formError}</p>
            </div>
          )}

          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={loading || saving || resetting}
              className={BUTTON_PRIMARY}
            >
              {saving ? '正在保存…' : '保存设置'}
            </button>
            <button
              type="button"
              onClick={() => void handleReset()}
              disabled={loading || saving || resetting}
              className={BUTTON_SECONDARY}
            >
              {resetting ? '正在恢复…' : '恢复默认'}
            </button>
          </div>
        </div>
      </section>

      <BackupPanel onImported={handleImported} />

      <UpdatePanel version={info?.version ?? ''} refreshSignal={refreshSignal} />

      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold">数据路径</h2>
        </div>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 px-4 py-4 sm:grid-cols-2">
          <div>
            <dt className="text-xs text-slate-400">应用版本</dt>
            <dd className="mt-0.5 text-sm tabular-nums">{info?.version ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-400">数据库结构版本</dt>
            <dd className="mt-0.5 text-sm tabular-nums">{info ? `v${info.schemaVersion}` : '—'}</dd>
          </div>
          <PathRow label="数据库文件" value={info?.dbPath ?? '—'} />
          <PathRow label="备份目录" value={info?.backupDir ?? '—'} />
        </dl>
      </section>
    </div>
  );
}
