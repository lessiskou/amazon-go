# 亚马逊库存管家 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 Windows 上交付一款单机运行的亚马逊美国站库存管理工具：按实际日期录入近 7/30/90 天销量和 FBA 库存，计算可售天数并预警，提供销量/滞销排行、多 SKU 发货单、Excel 导入导出、本地备份恢复，以及 GitHub Releases 更新检测和自动发布流程。

**Architecture:** Electron 主进程负责 SQLite、Excel 文件读写、备份包、更新检查和 IPC；React renderer 只负责界面，通过 preload 暴露的类型化 API 调用主进程。业务计算放在 `src/shared` 的纯函数里，由主进程组装 DTO，renderer 和单元测试共用同一套计算逻辑。

**Tech Stack:** Electron + electron-vite + React + TypeScript + Tailwind CSS + better-sqlite3 + SheetJS (`xlsx`) + Recharts + dayjs + semver + fflate + Vitest + React Testing Library + electron-builder + GitHub Actions。

**Spec:** `docs/superpowers/specs/2026-12-02-amazon-inventory-design.md`

## Global Constraints

- 平台：Windows 10/11 x64；中文界面；单用户、单美国站、约 100 个 SKU。
- 应用标识：界面名“亚马逊库存管家”；构建产物名 `AmazonInventoryManager`；应用 ID `com.lessiskou.amazoninventory`；仓库 `lessiskou/amazon-go`（public）。
- 数据记录按**实际数据日期**，不做周/月汇总、不做周批次；每条快照包含 `snapshot_date`、`sales_7d`、`sales_30d`、`sales_90d`、`fba_stock`。
- 近 7 天销量和 FBA 库存必填；近 30/90 天销量选填，空值存 NULL，绝不按 0 处理。
- 默认参数：预警窗口 7 天；紧急 15 天；预警 30 天；目标覆盖 60 天；销量榜默认 7 天；滞销榜默认 30 天；数据过期 7 天；自动备份保留 10 份；自动检查更新开启、间隔 24 小时。
- 所有判断天数（紧急/预警/数据过期/目标覆盖/更新间隔）可在设置中修改；销量窗口只能是 7/30/90。`urgentDays < warningDays` 必须成立。
- 数据路径：`%APPDATA%\AmazonInventoryManager\data.db`，自动备份目录 `backups\`。启动时调用 `app.setName('AmazonInventoryManager')`。
- 网络：除更新检查外不联网；无遥测；更新检查只在主进程、匿名访问 GitHub Releases，不自动下载/执行文件，链接必须匹配 `github.com/lessiskou/amazon-go/releases`。
- 发布凭据：GitHub token 只出现在环境变量/GitHub Actions secrets；不写入仓库、应用或设置。
- 原生模块：`better-sqlite3` 的 Node ABI 与 Electron ABI 不同。npm scripts 使用 `dev: electron-vite dev`、`build: electron-vite build`、`test: vitest run`、`pretest: npm rebuild better-sqlite3`、`predev: electron-builder install-app-deps`、`prebuild:win: electron-builder install-app-deps`。
- 测试：Vitest；单元测试不联网；数据库测试用 `:memory:`；renderer 测试用 jsdom；计算函数必须显式传入 `today: YYYY-MM-DD` 或 `now`，不能依赖系统时钟。
- 每个任务结束时提交一次；仓库当前没有初始提交，Task 1 的提交可以同时包含设计文档和计划文档。所有提交信息末尾追加 `Co-Authored-By: Claude Code <noreply@anthropic.com>`。

## Review Focus

这些是规范隐含、但容易被实现者漏掉的输入/失败模式；对应测试必须落在指定任务里：

1. **日期边界与新鲜度**：`data_age` 恰好等于过期天数 vs 多一天；跨年/闰日；未来数据日期拒绝；不同 SKU 不同日期。测试在 Task 1、Task 5、Task 7。
2. **Excel 残缺输入**：缺表头、空白行、部分必填缺失、重复 `(SKU, 日期)`、30/90 留空、未知 SKU、多日期文件。测试在 Task 7、Task 8。
3. **数值/零/在途边界**：非整数日均、可售天数为 0 或 `—`、7 天销量为 0 但 30 天有销量、多票发货累加、建议发货量向上取整。测试在 Task 5、Task 6。
4. **备份/恢复**：损坏 zip、schema 版本不符、导入覆盖的原子性、自动备份轮转。测试在 Task 9。
5. **更新检查**：断网/超时、304、404 无 Release、403 限流、非 SemVer tag、不安全 URL、已忽略版本。测试在 Task 10。

---

## File Structure

```
.
├── package.json
├── electron.vite.config.ts
├── electron-builder.yml
├── tsconfig.json / tsconfig.node.json
├── vitest.config.ts
├── tailwind.config.js / postcss.config.js
├── .gitignore
├── README.md
├── scripts/check-version.mjs
├── .github/workflows/release.yml
├── src/
│   ├── shared/
│   │   ├── types.ts                 # 领域类型、DTO
│   │   ├── settings.ts              # DEFAULT_SETTINGS + validateSettings
│   │   ├── dates.ts                 # YYYY-MM-DD 工具
│   │   ├── calc.ts                  # 日均、可售天数、预警、清货天数
│   │   ├── rankings.ts              # 销量榜/滞销榜
│   │   ├── dashboard.ts             # 工作台聚合
│   │   ├── excel.ts                 # Excel 行校验与模板行
│   │   └── ipc.ts                   # IPC 通道常量与 AppApi 接口
│   ├── main/
│   │   ├── index.ts                 # app 生命周期、窗口、启动检查/备份
│   │   ├── config.ts                # 应用标识、GitHub 仓库、模板文件名
│   │   ├── db/
│   │   │   ├── connection.ts        # 打开 DB、迁移
│   │   │   ├── migrations.ts        # 建表 SQL
│   │   │   └── repositories/
│   │   │       ├── skus.ts
│   │   │       ├── snapshots.ts
│   │   │       ├── shipments.ts
│   │   │       └── settings.ts
│   │   ├── services/
│   │   │   ├── pendingImports.ts    # 预览 token → 待提交数据
│   │   │   ├── excel.ts             # xlsx 读写、文件对话框、导入提交
│   │   │   ├── backup.ts            # zip 备份/恢复/轮转
│   │   │   └── updates.ts           # GitHub Releases 检查
│   │   └── ipc/
│   │       └── index.ts             # createAppApi + registerIpc
│   ├── preload/
│   │   ├── index.ts                 # contextBridge.exposeInMainWorld('api')
│   │   └── index.d.ts               # Window.api 类型声明
│   └── renderer/
│       ├── index.html
│       └── src/
│           ├── main.tsx
│           ├── App.tsx              # HashRouter
│           ├── styles.css
│           ├── components/          # AppShell、Toast、ConfirmDialog、Table 等
│           ├── hooks/useAsync.ts
│           ├── lib/format.ts
│           └── pages/
│               ├── DashboardPage.tsx
│               ├── DataEntryPage.tsx
│               ├── ShipmentsPage.tsx
│               ├── RankingsPage.tsx
│               ├── SkusPage.tsx
│               ├── SkuDetailPage.tsx
│               └── SettingsPage.tsx
└── tests/
    ├── unit/                        # 纯函数测试
    ├── integration/                 # 内存 SQLite 测试
    └── renderer/                    # RTL 页面测试 + setup
```

### Task 1: Project scaffold, shared types, settings, date helpers

**Files:**
- Create: `package.json`, `electron.vite.config.ts`, `tsconfig.json`, `tsconfig.node.json`, `vitest.config.ts`, `tailwind.config.js`, `postcss.config.js`, `.gitignore`
- Create: `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/index.html`, `src/renderer/src/main.tsx`, `src/renderer/src/App.tsx`, `src/renderer/src/styles.css`
- Create: `src/shared/types.ts`, `src/shared/settings.ts`, `src/shared/dates.ts`
- Test: `tests/unit/settings.test.ts`, `tests/unit/dates.test.ts`

**Interfaces:**
- Produces: `Settings`, `Sku`, `Snapshot`, `SnapshotInput`, `Shipment`, `ShipmentInput`, `SalesWindow`, `SkuStatus`, `ShipmentStatus`
- Produces: `DEFAULT_SETTINGS: Settings`；`validateSettings(patch: Partial<Settings>): Settings`
- Produces: `todayISO(now?: Date): string`；`daysBetween(fromISO: string, toISO: string): number`；`isValidISODate(value: string): boolean`

- [ ] **Step 1: Write the failing tests**

```ts
// tests/unit/settings.test.ts
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, validateSettings } from '../../src/shared/settings';

describe('settings', () => {
  it('uses the spec defaults', () => {
    expect(DEFAULT_SETTINGS).toMatchObject({
      warningWindowDays: 7,
      urgentDays: 15,
      warningDays: 30,
      targetCoverageDays: 60,
      salesRankingWindowDays: 7,
      slowRankingWindowDays: 30,
      staleAfterDays: 7,
      suggestedQtyEnabled: true,
      autoBackupRetention: 10,
      autoCheckUpdates: true,
      updateCheckIntervalHours: 24,
    });
  });

  it('rejects invalid judgment days', () => {
    expect(() => validateSettings({ urgentDays: 30, warningDays: 30 }))
      .toThrow(/紧急天数必须小于预警天数/);
    expect(() => validateSettings({ warningWindowDays: 14 as never })).toThrow();
    expect(() => validateSettings({ staleAfterDays: 0 })).toThrow();
    expect(() => validateSettings({ targetCoverageDays: 0 })).toThrow();
    expect(() => validateSettings({ autoBackupRetention: 2 })).toThrow();
  });

  it('merges a valid patch with defaults', () => {
    const settings = validateSettings({ warningWindowDays: 30, urgentDays: 20, warningDays: 45 });
    expect(settings.warningWindowDays).toBe(30);
    expect(settings.urgentDays).toBe(20);
    expect(settings.warningDays).toBe(45);
  });
});
```

```ts
// tests/unit/dates.test.ts
import { describe, expect, it } from 'vitest';
import { daysBetween, isValidISODate, todayISO } from '../../src/shared/dates';

describe('dates', () => {
  it('counts calendar days across boundaries', () => {
    expect(daysBetween('2026-11-30', '2026-12-02')).toBe(2);
    expect(daysBetween('2025-12-31', '2026-01-01')).toBe(1);
    expect(daysBetween('2024-02-28', '2024-03-01')).toBe(2);
    expect(daysBetween('2026-12-02', '2026-12-02')).toBe(0);
  });

  it('validates strict ISO dates', () => {
    expect(isValidISODate('2026-12-02')).toBe(true);
    expect(isValidISODate('2026-02-30')).toBe(false);
    expect(isValidISODate('2026-1-2')).toBe(false);
  });

  it('formats a local date without timezone shift', () => {
    expect(todayISO(new Date(2026, 11, 2, 12, 0, 0))).toBe('2026-12-02');
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/unit/settings.test.ts tests/unit/dates.test.ts`
Expected: FAIL because the modules do not exist.

- [ ] **Step 3: Implement the scaffold and shared modules**

`package.json` dependencies: `react`, `react-dom`, `react-router-dom`, `recharts`, `dayjs`, `semver`, `better-sqlite3`, `xlsx`, `fflate`. Dev dependencies: `electron`, `electron-vite`, `electron-builder`, `typescript`, `vite`, `@vitejs/plugin-react`, `@types/node`, `@types/react`, `@types/react-dom`, `@types/better-sqlite3`, `@types/semver`, `tailwindcss`, `postcss`, `autoprefixer`, `vitest`, `jsdom`, `@testing-library/react`, `@testing-library/jest-dom`, `@testing-library/user-event`. Add `engines.node: ">=22"` and the scripts in Global Constraints.

Implement `src/shared/types.ts` with the camelCase domain types from the spec. `Snapshot.snapshotDate` is `YYYY-MM-DD`; `sales30d`/`sales90d` are `number | null`. `Settings` also includes `autoCheckUpdates`, `updateCheckIntervalHours`, `lastUpdateCheckAt`, `lastUpdateETag`, `lastUpdateCheckResult` (`'latest' | 'update' | 'error' | 'no_release' | 'rate_limited' | 'skipped' | null`), and `dismissedUpdateVersion`.

Implement `DEFAULT_SETTINGS` with the exact defaults from Global Constraints plus `updateCheckIntervalHours: 24`, `lastUpdateCheckAt: null`, `lastUpdateETag: null`, `lastUpdateCheckResult: null`, `dismissedUpdateVersion: null`.

Implement `validateSettings(patch)` by merging `{...DEFAULT_SETTINGS, ...patch}`, then enforcing: windows ∈ `{7,30,90}`; urgent/warning/target/stale integers 1–365; urgent < warning; retention 3–30; update interval 1–168; booleans are booleans. Throw `Error` with Chinese messages for invalid values.

Implement `dates.ts` using dayjs with strict `YYYY-MM-DD` parsing and UTC midnight for `daysBetween`. `todayISO(now)` formats the local year/month/day.

Create a minimal Electron main window (1200×800, `contextIsolation: true`, `nodeIntegration: false`, title “亚马逊库存管家”), a placeholder preload, and a renderer that renders the title. Tailwind should be wired into `styles.css`.

- [ ] **Step 4: Run tests and build**

Run: `npx vitest run tests/unit/settings.test.ts tests/unit/dates.test.ts`
Expected: PASS.
Run: `npm run build`
Expected: electron-vite build completes; `out/main/index.js` and `out/renderer/index.html` exist.

- [ ] **Step 5: Commit**

```bash
git add package.json package-lock.json electron.vite.config.ts tsconfig.json tsconfig.node.json vitest.config.ts tailwind.config.js postcss.config.js .gitignore src tests docs/superpowers
git commit -m "chore: scaffold electron app with shared types and defaults"
```

---

### Task 2: SQLite bootstrap, migrations, SKU repository

**Files:**
- Create: `src/main/db/connection.ts`, `src/main/db/migrations.ts`, `src/main/db/repositories/skus.ts`
- Test: `tests/integration/db.test.ts`, `tests/integration/skus.test.ts`

**Interfaces:**
- Produces: `openDatabase(path: string): BetterSqlite3.Database`
- Produces: `runMigrations(db: BetterSqlite3.Database): void`
- Produces: `createSkuRepository(db): SkuRepository`
- `SkuRepository`: `list(): Sku[]`, `getById(id: number): Sku | null`, `getByCode(code: string): Sku | null`, `create(input: SkuInput): Sku`, `update(id: number, input: SkuInput): Sku`
- `SkuInput`: `{ code: string; name: string; status: SkuStatus; note: string }`

- [ ] **Step 1: Write the failing tests**

```ts
// tests/integration/db.test.ts
import { describe, expect, it } from 'vitest';
import { openDatabase, runMigrations } from '../../src/main/db/connection';

describe('database bootstrap', () => {
  it('creates all tables and records schema version 1', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    expect(db.prepare("SELECT value FROM schema_meta WHERE key='schema_version'").get())
      .toEqual({ value: '1' });
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()
      .map((row: any) => row.name);
    expect(tables).toEqual(expect.arrayContaining([
      'skus', 'sku_snapshots', 'shipments', 'shipment_items', 'settings', 'schema_meta',
    ]));
    db.close();
  });

  it('is idempotent', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    runMigrations(db);
    expect(db.prepare("SELECT value FROM schema_meta WHERE key='schema_version'").get())
      .toEqual({ value: '1' });
    db.close();
  });
});
```

```ts
// tests/integration/skus.test.ts
import { describe, expect, it } from 'vitest';
import { openDatabase, runMigrations } from '../../src/main/db/connection';
import { createSkuRepository } from '../../src/main/db/repositories/skus';

function makeRepo() {
  const db = openDatabase(':memory:');
  runMigrations(db);
  return { db, repo: createSkuRepository(db) };
}

describe('sku repository', () => {
  it('creates, lists and finds SKUs case-insensitively', () => {
    const { repo } = makeRepo();
    const sku = repo.create({ code: 'ABC-01', name: '测试产品', status: 'active', note: '' });
    expect(repo.getByCode('abc-01')?.id).toBe(sku.id);
    expect(repo.list()).toHaveLength(1);
  });

  it('rejects duplicate codes and persists status changes', () => {
    const { db, repo } = makeRepo();
    const sku = repo.create({ code: 'ABC-01', name: '测试产品', status: 'active', note: '' });
    expect(() => repo.create({ code: 'abc-01', name: '重复', status: 'active', note: '' }))
      .toThrow();
    const updated = repo.update(sku.id, { code: 'ABC-01', name: '改名', status: 'paused', note: 'n' });
    expect(updated.status).toBe('paused');
    expect(updated.name).toBe('改名');
    db.close();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/integration/db.test.ts tests/integration/skus.test.ts`
Expected: FAIL because the modules do not exist.

- [ ] **Step 3: Implement the database layer**

Install `better-sqlite3` if Task 1 did not. Add the npm pre-scripts from Global Constraints.

`connection.ts` opens the database, runs `PRAGMA foreign_keys = ON` and, for file paths, `PRAGMA journal_mode = WAL`; `:memory:` skips WAL. `runMigrations` executes the schema SQL once and writes `schema_version=1` into `schema_meta`.

`migrations.ts` creates the six tables exactly as in the spec, with:
- `skus.code TEXT NOT NULL COLLATE NOCASE UNIQUE`, status CHECK.
- `sku_snapshots` unique `(sku_id, snapshot_date)`, `sales_7d`/`fba_stock` NOT NULL, `sales_30d`/`sales_90d` nullable, all integer checks ≥ 0.
- `shipments.shipment_no TEXT NOT NULL COLLATE NOCASE UNIQUE`, status CHECK.
- `shipment_items` unique `(shipment_id, sku_id)`, qty CHECK > 0.
- Indexes on `sku_snapshots(snapshot_date)` and `shipments(status)`.

`skus.ts` maps snake_case rows to camelCase `Sku`; normalize codes with `trim()` and use `COLLATE NOCASE` lookups. `update` throws if the id is missing.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/integration/db.test.ts tests/integration/skus.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add package.json package-lock.json src/main/db tests/integration
git commit -m "feat: add sqlite schema and sku repository"
```

---

### Task 3: Snapshot and settings repositories

**Files:**
- Create: `src/main/db/repositories/snapshots.ts`, `src/main/db/repositories/settings.ts`
- Test: `tests/integration/snapshots.test.ts`, `tests/integration/settings-repo.test.ts`

**Interfaces:**
- Produces: `createSnapshotRepository(db): SnapshotRepository`
  - `upsertMany(rows: SnapshotInput[]): number`
  - `listForDate(date: string): SnapshotWithSku[]`
  - `listBySku(skuId: number): Snapshot[]`
  - `listAll(): SnapshotWithSku[]`
  - `latestForAll(): SnapshotWithSku[]`
- Produces: `createSettingsRepository(db): SettingsRepository`
  - `get(): Settings`
  - `update(patch: Partial<Settings>): Settings`
  - `reset(): Settings`

- [ ] **Step 1: Write the failing tests**

```ts
// tests/integration/snapshots.test.ts
import { describe, expect, it } from 'vitest';
import { openDatabase, runMigrations } from '../../src/main/db/connection';
import { createSkuRepository } from '../../src/main/db/repositories/skus';
import { createSnapshotRepository } from '../../src/main/db/repositories/snapshots';

describe('snapshot repository', () => {
  it('upserts by sku and date and preserves null 30/90 values', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const sku = createSkuRepository(db).create({ code: 'A', name: '', status: 'active', note: '' });
    const repo = createSnapshotRepository(db);
    const base = { skuId: sku.id, snapshotDate: '2026-12-02', sales7d: 70, sales30d: null, sales90d: null, fbaStock: 100 };
    repo.upsertMany([base]);
    repo.upsertMany([{ ...base, sales7d: 140 }]);
    expect(repo.listBySku(sku.id)).toHaveLength(1);
    expect(repo.listBySku(sku.id)[0].sales7d).toBe(140);
    expect(repo.listBySku(sku.id)[0].sales30d).toBeNull();
    db.close();
  });

  it('returns latest per SKU across different dates', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const sku = createSkuRepository(db).create({ code: 'A', name: '', status: 'active', note: '' });
    const repo = createSnapshotRepository(db);
    repo.upsertMany([
      { skuId: sku.id, snapshotDate: '2026-11-25', sales7d: 70, sales30d: 300, sales90d: 900, fbaStock: 100 },
      { skuId: sku.id, snapshotDate: '2026-12-02', sales7d: 140, sales30d: 600, sales90d: 1800, fbaStock: 120 },
    ]);
    expect(repo.latestForAll()[0].sales7d).toBe(140);
    expect(repo.listAll()).toHaveLength(2);
    db.close();
  });
});
```

```ts
// tests/integration/settings-repo.test.ts
import { describe, expect, it } from 'vitest';
import { openDatabase, runMigrations } from '../../src/main/db/connection';
import { createSettingsRepository } from '../../src/main/db/repositories/settings';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';

describe('settings repository', () => {
  it('returns defaults, persists patches and validates them', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const repo = createSettingsRepository(db);
    expect(repo.get()).toEqual(DEFAULT_SETTINGS);
    const updated = repo.update({ urgentDays: 20, warningDays: 45 });
    expect(updated.urgentDays).toBe(20);
    expect(repo.get().warningDays).toBe(45);
    expect(() => repo.update({ urgentDays: 50, warningDays: 50 })).toThrow(/紧急天数/);
    repo.reset();
    expect(repo.get()).toEqual(DEFAULT_SETTINGS);
    db.close();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/integration/snapshots.test.ts tests/integration/settings-repo.test.ts`
Expected: FAIL because the modules do not exist.

- [ ] **Step 3: Implement the repositories**

Snapshots: use a single `db.transaction` for `upsertMany`, `INSERT ... ON CONFLICT(sku_id, snapshot_date) DO UPDATE`. Store `sales_30d`/`sales_90d` as NULL when null. `latestForAll` uses a query that selects each SKU's row with max `snapshot_date`, joined to `skus`. `listAll` returns all snapshots ordered by `snapshot_date ASC, sku_id ASC`.

Settings: store each key as `key` + JSON `value`. `get` starts from `DEFAULT_SETTINGS`, overlays stored values, then calls `validateSettings`. `update` merges the patch with `get()`, validates, writes only the resulting known keys in one transaction. `reset` deletes all settings rows and returns defaults.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/integration/snapshots.test.ts tests/integration/settings-repo.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/db/repositories/snapshots.ts src/main/db/repositories/settings.ts tests/integration/snapshots.test.ts tests/integration/settings-repo.test.ts
git commit -m "feat: add snapshot and settings repositories"
```

---

### Task 4: Shipment repository and in-transit totals

**Files:**
- Create: `src/main/db/repositories/shipments.ts`
- Test: `tests/integration/shipments.test.ts`

**Interfaces:**
- Produces: `createShipmentRepository(db): ShipmentRepository`
  - `list(): Shipment[]`
  - `getById(id: number): Shipment | null`
  - `create(input: ShipmentInput): Shipment`
  - `importMany(inputs: ShipmentInput[]): number` (one transaction; replaces existing `in_transit` by shipment number, rejects `received`)
  - `update(id: number, input: ShipmentInput): Shipment`
  - `setStatus(id: number, status: ShipmentStatus, receivedDate: string | null): Shipment`
  - `delete(id: number): void`
  - `inTransitBySku(): Map<number, number>`

- [ ] **Step 1: Write the failing test**

```ts
// tests/integration/shipments.test.ts
import { describe, expect, it } from 'vitest';
import { openDatabase, runMigrations } from '../../src/main/db/connection';
import { createSkuRepository } from '../../src/main/db/repositories/skus';
import { createShipmentRepository } from '../../src/main/db/repositories/shipments';

describe('shipment repository', () => {
  it('creates a multi-SKU shipment, sums in-transit and excludes received ones', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const skus = createSkuRepository(db);
    const a = skus.create({ code: 'A', name: '', status: 'active', note: '' });
    const b = skus.create({ code: 'B', name: '', status: 'active', note: '' });
    const repo = createShipmentRepository(db);
    const shipment = repo.create({
      shipmentNo: 'SHP-001', shipDate: '2026-11-20', note: '',
      items: [{ skuId: a.id, qty: 100 }, { skuId: b.id, qty: 50 }],
    });
    expect(shipment.items).toHaveLength(2);
    expect(repo.inTransitBySku().get(a.id)).toBe(100);
    repo.setStatus(shipment.id, 'received', '2026-12-02');
    expect(repo.inTransitBySku().size).toBe(0);
    expect(repo.getById(shipment.id)?.status).toBe('received');
    repo.delete(shipment.id);
    expect(repo.list()).toHaveLength(0);
    db.close();
  });

  it('rejects duplicate shipment numbers and duplicate SKUs in one shipment', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const skus = createSkuRepository(db);
    const a = skus.create({ code: 'A', name: '', status: 'active', note: '' });
    const repo = createShipmentRepository(db);
    repo.create({ shipmentNo: 'SHP-001', shipDate: '2026-11-20', note: '', items: [{ skuId: a.id, qty: 10 }] });
    expect(() => repo.create({ shipmentNo: 'shp-001', shipDate: '2026-11-20', note: '', items: [{ skuId: a.id, qty: 10 }] })).toThrow();
    expect(() => repo.create({ shipmentNo: 'SHP-002', shipDate: '2026-11-20', note: '', items: [{ skuId: a.id, qty: 10 }, { skuId: a.id, qty: 5 }] })).toThrow();
    repo.importMany([{ shipmentNo: 'SHP-001', shipDate: '2026-12-01', note: '导入更新', items: [{ skuId: a.id, qty: 20 }] }]);
    expect(repo.getById(repo.list().find((item) => item.shipmentNo === 'SHP-001')!.id)?.items[0].qty).toBe(20);
    const received = repo.create({ shipmentNo: 'SHP-R', shipDate: '2026-11-20', note: '', items: [{ skuId: a.id, qty: 10 }] });
    repo.setStatus(received.id, 'received', '2026-12-02');
    expect(() => repo.importMany([{ shipmentNo: 'SHP-R', shipDate: '2026-12-01', note: '', items: [{ skuId: a.id, qty: 1 }] }])).toThrow();
    db.close();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/integration/shipments.test.ts`
Expected: FAIL because the module does not exist.

- [ ] **Step 3: Implement the repository**

All multi-row writes use `db.transaction`. `create` verifies the shipment number and items (qty > 0, no duplicate SKU) before inserting. `importMany` wraps every group in one transaction: new number inserts; existing `in_transit` replaces its date/note/items; existing `received` throws. `update` replaces items atomically. `setStatus('received')` sets `received_date`; `setStatus('in_transit')` clears it. `delete` relies on `ON DELETE CASCADE`. `inTransitBySku` queries `shipment_items` joined to `shipments WHERE status='in_transit'` and groups by `sku_id`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/integration/shipments.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/db/repositories/shipments.ts tests/integration/shipments.test.ts
git commit -m "feat: add shipment repository with in-transit totals"
```

---

### Task 5: Calculation engine — metrics, warnings, sale buckets

**Files:**
- Create: `src/shared/calc.ts`
- Test: `tests/unit/calc.test.ts`

**Interfaces:**
- Produces: `SkuMetrics`, `WarningGroups`, `WarningRow`, `DataState`, `AlertLevel`, `LastSaleBucket`, `RankingSource`
- `RankingSource`: `{ sku: Sku; latest: Snapshot | null; previous: Snapshot | null; inTransit: number }`
- `SkuMetrics`: `{ dataState: DataState; dataAgeDays: number | null; daily: Record<SalesWindow, number | null>; coverCurrent: Record<SalesWindow, number | null>; coverInbound: Record<SalesWindow, number | null>; alertLevel: AlertLevel; suggestedQty: number | null }`
- `WarningRow`: `{ sku: Sku; snapshot: Snapshot; alertLevel: AlertLevel; daily: number; coverCurrent: number; coverInbound: number; inTransit: number; dataAgeDays: number }`
- `WarningGroups`: `{ main: WarningRow[]; stale: WarningRow[]; missing: Sku[] }`
- Produces: `buildSkuMetrics(sku: Sku, latest: Snapshot | null, inTransit: number, today: string, settings: Settings): SkuMetrics`
- Produces: `buildWarningRows(sources: RankingSource[], today: string, settings: Settings): WarningGroups`
- Produces: `lastSaleBucket(snapshot: Snapshot): LastSaleBucket`

- [ ] **Step 1: Write the failing tests**

```ts
// tests/unit/calc.test.ts
import { describe, expect, it } from 'vitest';
import { buildSkuMetrics, buildWarningRows, lastSaleBucket } from '../../src/shared/calc';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import { makeSku, makeSnapshot } from '../helpers';

describe('sku metrics', () => {
  it('computes daily rates, cover days and warning levels', () => {
    const sku = makeSku();
    const snapshot = makeSnapshot({ sales7d: 140, sales30d: 600, sales90d: 1800, fbaStock: 100 });
    const metrics = buildSkuMetrics(sku, snapshot, 200, '2026-12-02', DEFAULT_SETTINGS);
    expect(metrics.daily[7]).toBe(20);
    expect(metrics.daily[30]).toBe(20);
    expect(metrics.coverCurrent[7]).toBe(5);
    expect(metrics.coverInbound[7]).toBe(15);
    expect(metrics.alertLevel).toBe('warning');
    expect(metrics.suggestedQty).toBe(900); // ceil(20*60) - 100 - 200
  });

  it('marks exactly staleAfterDays as fresh and one more day as stale', () => {
    const sku = makeSku();
    expect(buildSkuMetrics(sku, makeSnapshot({ snapshotDate: '2026-11-25' }), 0, '2026-12-02', DEFAULT_SETTINGS).dataState).toBe('fresh');
    expect(buildSkuMetrics(sku, makeSnapshot({ snapshotDate: '2026-11-24' }), 0, '2026-12-02', DEFAULT_SETTINGS).dataState).toBe('stale');
  });

  it('handles zero sales, missing windows and stockout levels', () => {
    const sku = makeSku();
    const zero = buildSkuMetrics(sku, makeSnapshot({ sales7d: 0 }), 0, '2026-12-02', DEFAULT_SETTINGS);
    expect(zero.alertLevel).toBe('no_sales');
    expect(zero.coverInbound[7]).toBeNull();
    const missing30 = buildSkuMetrics(sku, makeSnapshot({ sales30d: null }), 0, '2026-12-02', DEFAULT_SETTINGS);
    expect(missing30.daily[30]).toBeNull();
    const urgent = buildSkuMetrics(sku, makeSnapshot({ fbaStock: 10, sales7d: 70 }), 0, '2026-12-02', DEFAULT_SETTINGS);
    expect(urgent.alertLevel).toBe('urgent');
  });
});

describe('warning rows and last-sale buckets', () => {
  it('splits fresh, stale and missing rows', () => {
    const fresh = { sku: makeSku({ id: 1 }), latest: makeSnapshot({ skuId: 1 }), previous: null, inTransit: 0 };
    const stale = { sku: makeSku({ id: 2 }), latest: makeSnapshot({ skuId: 2, snapshotDate: '2026-11-20' }), previous: null, inTransit: 0 };
    const missing = { sku: makeSku({ id: 3 }), latest: null, previous: null, inTransit: 0 };
    const groups = buildWarningRows([fresh, stale, missing], '2026-12-02', DEFAULT_SETTINGS);
    expect(groups.main.map((row) => row.sku.id)).toEqual([1]);
    expect(groups.stale.map((row) => row.sku.id)).toEqual([2]);
    expect(groups.missing.map((sku) => sku.id)).toEqual([3]);
  });

  it('derives last-sale buckets from 7/30/90 values', () => {
    expect(lastSaleBucket(makeSnapshot({ sales7d: 1, sales30d: 1, sales90d: 1 }))).toBe('within7');
    expect(lastSaleBucket(makeSnapshot({ sales7d: 0, sales30d: 5, sales90d: 5 }))).toBe('8to30');
    expect(lastSaleBucket(makeSnapshot({ sales7d: 0, sales30d: 0, sales90d: 5 }))).toBe('31to90');
    expect(lastSaleBucket(makeSnapshot({ sales7d: 0, sales30d: 0, sales90d: 0 }))).toBe('over90');
    expect(lastSaleBucket(makeSnapshot({ sales7d: 0, sales30d: null, sales90d: 5 }))).toBe('unknown');
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/unit/calc.test.ts`
Expected: FAIL because `src/shared/calc.ts` and `tests/helpers.ts` do not exist.

- [ ] **Step 3: Implement the calculation engine**

Create `tests/helpers.ts` with `makeSku(overrides?: Partial<Sku>)`, `makeSnapshot(overrides?: Partial<Snapshot>)`, `makeSettings(overrides?: Partial<Settings>)`, and `makeSettingsRepo(initial?: Partial<Settings>)` (a fake in-memory settings repo with `get`/`update` used by unit tests); default dates `2026-12-02`, sku code `TEST-01`, etc.

In `calc.ts`:
- `daily_w = sales_w / w` when value is non-null, else null.
- `coverCurrent[w] = fbaStock / daily_w`; `coverInbound[w] = (fbaStock + inTransit) / daily_w`; null when daily is null or 0.
- `dataAgeDays` via `daysBetween(snapshot.snapshotDate, today)`; dataState `missing` when no snapshot, `stale` when age > `staleAfterDays`, otherwise `fresh`.
- `alertLevel`: missing snapshot/warning window null → `missing`; `daily === 0` → `no_sales`; otherwise urgent/warning/normal from `coverInbound[warningWindowDays]` vs `urgentDays`/`warningDays`.
- `suggestedQty`: null if disabled, daily null or ≤ 0; otherwise `max(0, Math.ceil(daily * targetCoverageDays) - fbaStock - inTransit)`.
- `buildWarningRows`: main = fresh, snapshot present, warning-window daily > 0, sorted by `coverInbound[warningWindowDays]` ascending; stale = dataState stale; missing = no snapshot or warning-window value missing. Main includes normal rows; the UI colors them.
- `lastSaleBucket` follows the spec branches and returns `unknown` when a needed 30/90 value is missing.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/unit/calc.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared/calc.ts tests/unit/calc.test.ts tests/helpers.ts
git commit -m "feat: add daily rates, cover days and warning calculations"
```

---

### Task 6: Rankings and dashboard aggregation

**Files:**
- Create: `src/shared/rankings.ts`, `src/shared/dashboard.ts`
- Test: `tests/unit/rankings.test.ts`, `tests/unit/dashboard.test.ts`

**Interfaces:**
- Produces: `buildSalesRanking(sources: RankingSource[], window: SalesWindow, today: string, settings: Settings, options?: RankingOptions): RankingGroups<SalesRankingRow>`
- Produces: `buildSlowRanking(sources: RankingSource[], window: SalesWindow, today: string, settings: Settings, options?: RankingOptions): RankingGroups<SlowRankingRow>`
- Produces: `buildDashboardData(sources: RankingSource[], inTransitQty: number, today: string, settings: Settings): DashboardData`
- `RankingGroups<T>`: `{ main: T[]; stale: T[]; missing: T[] }`
- `RankingOptions`: `{ includePaused?: boolean; includeDiscontinued?: boolean }` (sales defaults false/false; slow defaults true/false)
- `SalesRankingRow`: `{ sku: Sku; snapshot: Snapshot; sales: number; daily: number; fbaStock: number; coverInbound: number | null; dataAgeDays: number; trendPct: number | null }`
- `SlowRankingRow`: `{ sku: Sku; snapshot: Snapshot; sales: number; daily: number; fbaStock: number; coverInbound: number | null; clearDays: number | null; lastSaleBucket: LastSaleBucket; tags: SlowTag[]; dataAgeDays: number }`
- `SlowTag`: `'window_zero' | 'stock_no_sales' | 'zero_30d' | 'zero_90d'`
- `StaleSku`: `{ id: number; code: string; name: string; lastSnapshotDate: string | null; dataAgeDays: number | null }`
- `DashboardData`: `{ cards: { sales7d: number; warningCount: number; inTransitQty: number; staleCount: number; activeSkuCount: number }; warnings: WarningRow[]; salesTop: SalesRankingRow[]; slowTop: SlowRankingRow[]; staleSkus: StaleSku[] }`

- [ ] **Step 1: Write the failing tests**

```ts
// tests/unit/rankings.test.ts
import { describe, expect, it } from 'vitest';
import { buildSalesRanking, buildSlowRanking } from '../../src/shared/rankings';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import { makeSku, makeSnapshot } from '../helpers';

describe('sales ranking', () => {
  it('sorts fresh rows by the selected window and separates stale/missing', () => {
    const sources = [
      { sku: makeSku({ id: 1 }), latest: makeSnapshot({ skuId: 1, sales7d: 100 }), previous: null, inTransit: 0 },
      { sku: makeSku({ id: 2 }), latest: makeSnapshot({ skuId: 2, sales7d: 200 }), previous: null, inTransit: 0 },
      { sku: makeSku({ id: 3 }), latest: makeSnapshot({ skuId: 3, snapshotDate: '2026-11-20', sales7d: 300 }), previous: null, inTransit: 0 },
      { sku: makeSku({ id: 4 }), latest: null, previous: null, inTransit: 0 },
    ];
    const result = buildSalesRanking(sources, 7, '2026-12-02', DEFAULT_SETTINGS);
    expect(result.main.map((row) => row.sku.id)).toEqual([2, 1]);
    expect(result.stale.map((row) => row.sku.id)).toEqual([3]);
    expect(result.missing.map((row) => row.sku.id)).toEqual([4]);
  });

  it('computes trend only when the previous snapshot has the same window', () => {
    const source = {
      sku: makeSku({ id: 1 }),
      latest: makeSnapshot({ skuId: 1, sales7d: 140 }),
      previous: makeSnapshot({ skuId: 1, snapshotDate: '2026-11-25', sales7d: 70 }),
      inTransit: 0,
    };
    expect(buildSalesRanking([source], 7, '2026-12-02', DEFAULT_SETTINGS).main[0].trendPct).toBe(100);
  });
});

describe('slow ranking', () => {
  it('sorts ascending and adds zero/stock tags', () => {
    const sources = [
      { sku: makeSku({ id: 1 }), latest: makeSnapshot({ skuId: 1, sales30d: 0, fbaStock: 50 }), previous: null, inTransit: 0 },
      { sku: makeSku({ id: 2 }), latest: makeSnapshot({ skuId: 2, sales30d: 30 }), previous: null, inTransit: 0 },
    ];
    const result = buildSlowRanking(sources, 30, '2026-12-02', DEFAULT_SETTINGS);
    expect(result.main[0].sku.id).toBe(1);
    expect(result.main[0].tags).toEqual(expect.arrayContaining(['window_zero', 'stock_no_sales']));
    expect(result.main[0].tags).not.toContain('zero_30d'); // merged into the selected-window tag
    expect(result.main[0].clearDays).toBeNull();
  });
});
```

```ts
// tests/unit/dashboard.test.ts
import { describe, expect, it } from 'vitest';
import { buildDashboardData } from '../../src/shared/dashboard';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import { makeSku, makeSnapshot } from '../helpers';

describe('dashboard', () => {
  it('aggregates cards and top lists', () => {
    const sources = [
      { sku: makeSku({ id: 1 }), latest: makeSnapshot({ skuId: 1, sales7d: 100, sales30d: 300, fbaStock: 50 }), previous: null, inTransit: 100 },
      { sku: makeSku({ id: 2, status: 'active' }), latest: makeSnapshot({ skuId: 2, sales7d: 50, sales30d: 20, fbaStock: 200 }), previous: null, inTransit: 0 },
      { sku: makeSku({ id: 3 }), latest: makeSnapshot({ skuId: 3, snapshotDate: '2026-11-20', sales7d: 40 }), previous: null, inTransit: 0 },
    ];
    const dashboard = buildDashboardData(sources, 100, '2026-12-02', DEFAULT_SETTINGS);
    expect(dashboard.cards.sales7d).toBe(150);
    expect(dashboard.cards.activeSkuCount).toBe(2);
    expect(dashboard.cards.warningCount).toBeGreaterThanOrEqual(1);
    expect(dashboard.cards.inTransitQty).toBe(100);
    expect(dashboard.cards.staleCount).toBe(1);
    expect(dashboard.salesTop.length).toBeGreaterThan(0);
    expect(dashboard.warnings.length).toBeGreaterThan(0);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/unit/rankings.test.ts tests/unit/dashboard.test.ts`
Expected: FAIL because the modules do not exist.

- [ ] **Step 3: Implement rankings and dashboard**

Ranking classification uses `buildSkuMetrics` for data state, daily rates and cover days. Sales ranking main: fresh SKUs with the selected `sales_w` non-null and status included; sort by `sales_w` desc. Stale group: stale SKUs with last values. Missing group: no snapshot or missing selected window. Trend = `(latest.sales_w - previous.sales_w) / previous.sales_w * 100` when previous exists and > 0; otherwise null.

Slow ranking main: fresh SKUs with selected `sales_w` non-null, status active/paused by default; sort by `sales_w` asc, then stock desc. `tags` are enum values: `window_zero` when selected window is 0; `stock_no_sales` when stock > 0 and selected window is 0; `zero_30d` only when the selected window is not 30 and `sales30d === 0`; `zero_90d` only when the selected window is not 90 and `sales90d === 0`. `clearDays = fbaStock / daily_w` when daily_w > 0, else null. `lastSaleBucket` from Task 5.

Dashboard: cards `sales7d` = sum of `latest.sales7d` for fresh active SKUs; `activeSkuCount` = count of those SKUs; `warningCount` = count of main warning rows with alert urgent/warning; `inTransitQty` passed in; `staleCount` = count of active sources with stale or missing data. `warnings` = first 10 main warning rows. `salesTop`/`slowTop` = first 5 from builders using `settings.salesRankingWindowDays` / `settings.slowRankingWindowDays`. `staleSkus` = active sources with no snapshot or stale.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/unit/rankings.test.ts tests/unit/dashboard.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared/rankings.ts src/shared/dashboard.ts tests/unit/rankings.test.ts tests/unit/dashboard.test.ts
git commit -m "feat: add sales/slow rankings and dashboard aggregation"
```

---

### Task 7: Excel row validation and template rows

**Files:**
- Create: `src/shared/excel.ts`
- Test: `tests/unit/excel.test.ts`

**Interfaces:**
- Produces: `DATA_HEADERS`, `SHIPMENT_HEADERS` (exact Chinese headers)
- Produces: `validateDataRows(rawRows: Record<string, unknown>[], skus: Sku[], today: string): DataValidationResult`
- Produces: `validateShipmentRows(rawRows: Record<string, unknown>[], skus: Sku[], existingStatus: Map<string, ShipmentStatus>, today: string): ShipmentValidationResult`
- Produces: `buildDataTemplateRows(skus: Sku[], date: string): (string | number | null)[][]`
- Produces: `buildShipmentTemplateRows(): (string | number | null)[][]`
- `DataImportRow`: `{ row: number; skuId: number; snapshotDate: string; sales7d: number; sales30d: number | null; sales90d: number | null; fbaStock: number }`
- `RowError`: `{ row: number; message: string }`
- `DataValidationResult`: `{ rows: DataImportRow[]; errors: RowError[]; warnings: RowError[] }`
- `ShipmentImportGroup`: `{ shipmentNo: string; shipDate: string; note: string; items: { row: number; skuId: number; qty: number }[] }`
- `ShipmentValidationResult`: `{ groups: ShipmentImportGroup[]; errors: RowError[]; warnings: RowError[] }`

- [ ] **Step 1: Write the failing tests**

```ts
// tests/unit/excel.test.ts
import { describe, expect, it } from 'vitest';
import { DATA_HEADERS, SHIPMENT_HEADERS, buildDataTemplateRows, validateDataRows, validateShipmentRows } from '../../src/shared/excel';
import { makeSku } from '../helpers';

describe('data import validation', () => {
  const skus = [makeSku({ id: 1, code: 'A' }), makeSku({ id: 2, code: 'B' })];

  it('requires date, sku, 7-day sales and stock; allows blank 30/90', () => {
    const result = validateDataRows([
      { 数据日期: '2026-12-02', SKU: 'A', '近7天销量': 70, '近30天销量': '', '近90天销量': null, FBA库存: 10 },
    ], skus, '2026-12-02');
    expect(result.errors).toEqual([]);
    expect(result.rows[0]).toMatchObject({ skuId: 1, sales7d: 70, sales30d: null, sales90d: null, fbaStock: 10 });
  });

  it('reports unknown SKU, future date, missing required field and duplicates', () => {
    const result = validateDataRows([
      { 数据日期: '2026-12-03', SKU: 'A', '近7天销量': 1, FBA库存: 1 },
      { 数据日期: '2026-12-02', SKU: 'ZZZ', '近7天销量': 1, FBA库存: 1 },
      { 数据日期: '2026-12-02', SKU: 'A', '近7天销量': '', FBA库存: 1 },
      { 数据日期: '2026-12-02', SKU: 'B', '近7天销量': 1, FBA库存: 1 },
      { 数据日期: '2026-12-02', SKU: 'B', '近7天销量': 2, FBA库存: 1 },
    ], skus, '2026-12-02');
    expect(result.errors.map((error) => error.row)).toEqual([2, 3, 4, 6]);
    expect(result.errors.map((error) => error.message)).toEqual(expect.arrayContaining([
      expect.stringContaining('未来'), expect.stringContaining('SKU'), expect.stringContaining('近7天销量'), expect.stringContaining('重复'),
    ]));
  });

  it('warns when 30-day sales are below 7-day sales', () => {
    const result = validateDataRows([
      { 数据日期: '2026-12-02', SKU: 'A', '近7天销量': 70, '近30天销量': 60, FBA库存: 10 },
    ], skus, '2026-12-02');
    expect(result.errors).toEqual([]);
    expect(result.warnings[0].message).toContain('30 天销量小于 7 天销量');
  });
});

describe('shipment import validation', () => {
  const skus = [makeSku({ id: 1, code: 'A' }), makeSku({ id: 2, code: 'B' })];

  it('groups rows by shipment number and requires a shared date', () => {
    const result = validateShipmentRows([
      { 发货单号: 'S1', 发货日期: '2026-12-01', SKU: 'A', 数量: 10 },
      { 发货单号: 'S1', 发货日期: '2026-12-02', SKU: 'B', 数量: 20 },
    ], skus, new Map(), '2026-12-02');
    expect(result.errors[0].message).toContain('发货日期');
  });

  it('rejects duplicate SKU lines, bad quantities and received shipments', () => {
    const result = validateShipmentRows([
      { 发货单号: 'S1', 发货日期: '2026-12-01', SKU: 'A', 数量: 10 },
      { 发货单号: 'S1', 发货日期: '2026-12-01', SKU: 'A', 数量: 5 },
      { 发货单号: 'S2', 发货日期: '2026-12-01', SKU: 'A', 数量: 0 },
      { 发货单号: 'S3', 发货日期: '2026-12-01', SKU: 'A', 数量: 1 },
    ], skus, new Map([['S3', 'received']]), '2026-12-02');
    expect(result.errors).toHaveLength(3);
  });
});

it('builds template headers and prefilled SKU rows', () => {
  expect(buildDataTemplateRows([makeSku({ code: 'A' })], '2026-12-02')[0]).toEqual(DATA_HEADERS);
  expect(buildDataTemplateRows([makeSku({ code: 'A' })], '2026-12-02')[1]).toEqual(['2026-12-02', 'A', null, null, null, null]);
  expect(buildShipmentTemplateRows()[0]).toEqual(SHIPMENT_HEADERS);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/unit/excel.test.ts`
Expected: FAIL because `src/shared/excel.ts` does not exist.

- [ ] **Step 3: Implement validators and template row builders**

Headers:
- `DATA_HEADERS = ['数据日期', 'SKU', '近7天销量', '近30天销量', '近90天销量', 'FBA库存']`
- `SHIPMENT_HEADERS = ['发货单号', '发货日期', 'SKU', '数量', '备注']`

Validation rules from the spec:
- Data: 7-day and stock required non-negative integers; 30/90 optional blank/null or non-negative integers; date strict ISO, not future; SKU exact case-insensitive lookup; duplicates by `(skuId, date)`; row numbers include the header (data starts at row 2); warnings for `sales30d < sales7d` and `sales90d < sales30d`.
- Shipments: group by trimmed shipment number; require number/date/SKU/qty; qty integer > 0; same group date; duplicate SKU in group; unknown SKU; existing status `received` is an error; existing `in_transit` is allowed (service replaces lines); group note = first non-empty `备注` in the group.

Return `rows`/`groups` only for valid rows; errors carry `{ row, message }`. The UI/service blocks commit when `errors.length > 0` (all-or-nothing).

Template rows: header row + one row per active SKU with the date and code; metric cells null. Shipment template is header-only (example rows live in the `说明` sheet if added later).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/unit/excel.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared/excel.ts tests/unit/excel.test.ts
git commit -m "feat: add Excel import validation and template rows"
```

---

### Task 8: Excel service, pending imports, templates and exports

**Files:**
- Create: `src/main/services/pendingImports.ts`, `src/main/services/excel.ts`
- Test: `tests/integration/excel-service.test.ts`

**Interfaces:**
- Produces: `createPendingStore<T>(ttlMs?: number): { set(value: T): string; take(token: string): T | null }`
- Produces: `createExcelService(deps): ExcelService`
  - `saveDataTemplate(): Promise<string | null>`
  - `saveShipmentTemplate(): Promise<string | null>`
  - `previewDataImport(): Promise<DataImportPreview | null>`
  - `commitDataImport(token: string): Promise<{ saved: number }>`
  - `previewShipmentImport(): Promise<ShipmentImportPreview | null>`
  - `commitShipmentImport(token: string): Promise<{ saved: number }>`
  - `exportSalesRanking(rows: SalesRankingRow[], window: SalesWindow): Promise<string | null>`
  - `exportSlowRanking(rows: SlowRankingRow[], window: SalesWindow): Promise<string | null>`
- `deps`: `{ snapshots, shipments, skus, pending, dialogs: { showSaveDialog(options): Promise<string | null>; showOpenDialog(options): Promise<string | null> }, now?: () => string }`
- `DataImportPreview`: `{ token: string; kind: 'data'; rows: DataImportRow[]; errors: RowError[]; warnings: RowError[]; summary: { insert: number; update: number } }`
- `ShipmentImportPreview`: `{ token: string; kind: 'shipments'; groups: ShipmentImportGroup[]; errors: RowError[]; warnings: RowError[] }`

- [ ] **Step 1: Write the failing test**

```ts
// tests/integration/excel-service.test.ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { openDatabase, runMigrations } from '../../src/main/db/connection';
import { createSkuRepository } from '../../src/main/db/repositories/skus';
import { createSnapshotRepository } from '../../src/main/db/repositories/snapshots';
import { createShipmentRepository } from '../../src/main/db/repositories/shipments';
import { createExcelService } from '../../src/main/services/excel';
import { createPendingStore } from '../../src/main/services/pendingImports';

function writeDataFile(file: string, rows: unknown[][]) {
  const ws = XLSX.utils.aoa_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '数据录入');
  XLSX.writeFile(wb, file);
}

it('writes a template, rejects an invalid file and commits a valid file atomically', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'amz-excel-'));
  const db = openDatabase(':memory:');
  runMigrations(db);
  const skus = createSkuRepository(db);
  skus.create({ code: 'A', name: '产品 A', status: 'active', note: '' });
  const snapshots = createSnapshotRepository(db);
  const shipments = createShipmentRepository(db);
  const pathOut = path.join(tmp, 'template.xlsx');
  const validPath = path.join(tmp, 'valid.xlsx');
  const badPath = path.join(tmp, 'bad.xlsx');
  writeDataFile(validPath, [
    ['数据日期', 'SKU', '近7天销量', '近30天销量', '近90天销量', 'FBA库存'],
    ['2026-12-02', 'A', 70, 300, 900, 100],
  ]);
  writeDataFile(badPath, [
    ['数据日期', 'SKU', '近7天销量', '近30天销量', '近90天销量', 'FBA库存'],
    ['2026-12-02', 'UNKNOWN', 70, 300, 900, 100],
  ]);
  let openPath = validPath;
  const service = createExcelService({
    skus, snapshots, shipments,
    pending: createPendingStore(),
    dialogs: { showSaveDialog: async () => pathOut, showOpenDialog: async () => openPath },
    now: () => '2026-12-02',
  });
  expect(await service.saveDataTemplate()).toBe(pathOut);
  expect(fs.existsSync(pathOut)).toBe(true);

  openPath = badPath;
  const invalid = await service.previewDataImport();
  expect(invalid?.errors[0].message).toContain('SKU');
  await expect(service.commitDataImport(invalid!.token)).rejects.toThrow();

  openPath = validPath;
  const preview = await service.previewDataImport();
  expect(preview?.errors).toEqual([]);
  expect(await service.commitDataImport(preview!.token)).toEqual({ saved: 1 });
  expect(snapshots.listAll()).toHaveLength(1);
  db.close();
});
```

Add a second integration test for the shipment template/import path (two SKU lines, same number) and a third test that an existing `received` shipment blocks import; both use the same `writeDataFile` helper with sheet name `发货明细` and headers `发货单号`, `发货日期`, `SKU`, `数量`, `备注`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/integration/excel-service.test.ts`
Expected: FAIL because the modules do not exist.

- [ ] **Step 3: Implement the services**

`pendingImports.ts`: store `{ value, expiresAt }`; `set` returns `crypto.randomUUID()`; `take` returns and deletes only when unexpired.

`excel.ts`:
- Use SheetJS to build a workbook with a `数据录入` sheet (data template) or `发货明细` sheet (shipment template), plus `说明` (rules) and `示例` (2–3 fake rows) sheets.
- Save via `dialog.showSaveDialog`; default names `数据录入模板.xlsx` / `发货导入模板.xlsx`.
- Preview: open file, read first sheet with `sheet_to_json(ws, { defval: null })`, call the validators from Task 7, count insert vs update for data rows, and **always** store the parsed rows/groups plus errors/warnings in the pending store keyed by a generated token. Return the token with errors/warnings; return `null` on cancel.
- Commit: take the token; if missing/expired throw; if the stored preview has `errors.length > 0`, throw `导入失败：存在错误行，未写入任何数据`. Otherwise data commits via `snapshots.upsertMany(rows.map(({ row, ...input }) => input))`; shipments convert `ShipmentImportGroup` to `ShipmentInput` (drop the per-line `row`) and commit the whole batch via `shipments.importMany` in one transaction (create new; replace `in_transit` existing; reject received).
- Export rankings: build an AOA with the columns required by the spec, save via dialog.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/integration/excel-service.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/services/pendingImports.ts src/main/services/excel.ts tests/integration/excel-service.test.ts
git commit -m "feat: add Excel service with preview and all-or-nothing commit"
```

---

### Task 9: Backup package, restore and rotation

**Files:**
- Create: `src/main/services/backup.ts`
- Test: `tests/unit/backup-package.test.ts`, `tests/integration/backup-service.test.ts`

**Interfaces:**
- Produces: `createBackupPackage(data: BackupData, meta: BackupMeta): Uint8Array`
- Produces: `parseBackupPackage(bytes: Uint8Array): { data: BackupData; meta: BackupMeta }`
- Produces: `collectBackupData(db): BackupData`
- Produces: `replaceAllData(db, data: BackupData): void`
- Produces: `rotateBackups(dir: string, retention: number): void`
- Produces: `createBackupService(deps): BackupService`
  - `exportBackup(): Promise<string | null>`
  - `previewImport(): Promise<BackupPreview | null>`
  - `commitImport(token: string): Promise<{ skus: number; snapshots: number; shipments: number }>`
  - `autoBackup(): Promise<string | null>`
  - `openBackupsFolder(): Promise<void>`
- `deps`: `{ db, settingsRepo, backupDir, appVersion, pending, dialogs, now? }`
- `BackupData` uses the spec's table keys: `{ skus, sku_snapshots, shipments, shipment_items, settings, schema_meta }`, each an array of raw snake_case rows.
- `BackupMeta`: `{ appVersion, schemaVersion, exportedAt, counts: Record<string, number> }`
- `BackupPreview`: `{ token: string; summary: { exportedAt: string; skus: number; snapshots: number; shipments: number; settings: number }; warnings: string[] }`

- [ ] **Step 1: Write the failing tests**

```ts
// tests/unit/backup-package.test.ts
import { describe, expect, it } from 'vitest';
import { createBackupPackage, parseBackupPackage } from '../../src/main/services/backup';

const empty = {
  skus: [],
  sku_snapshots: [],
  shipments: [],
  shipment_items: [],
  settings: [],
  schema_meta: [{ key: 'schema_version', value: '1' }],
};

it('round-trips a backup package', () => {
  const data = { ...empty, skus: [{ id: 1, code: 'A', name: '', status: 'active', note: '', created_at: 'x', updated_at: 'x' }] };
  const bytes = createBackupPackage(data, { appVersion: '1.0.0', schemaVersion: 1, exportedAt: '2026-12-02T00:00:00Z', counts: { skus: 1 } });
  const parsed = parseBackupPackage(bytes);
  expect(parsed.meta.schemaVersion).toBe(1);
  expect(parsed.data.skus).toHaveLength(1);
  expect(parsed.data.schema_meta[0].value).toBe('1');
});

it('rejects corrupt or wrong-schema packages', () => {
  expect(() => parseBackupPackage(new Uint8Array([1, 2, 3]))).toThrow();
  const wrong = createBackupPackage({ ...empty, schema_meta: [{ key: 'schema_version', value: '2' }] }, { appVersion: '1', schemaVersion: 2, exportedAt: 'x', counts: {} });
  expect(() => parseBackupPackage(wrong)).toThrow(/schema/i);
});
```

```ts
// tests/integration/backup-service.test.ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDatabase, runMigrations } from '../../src/main/db/connection';
import { createSkuRepository } from '../../src/main/db/repositories/skus';
import { createSnapshotRepository } from '../../src/main/db/repositories/snapshots';
import { createSettingsRepository } from '../../src/main/db/repositories/settings';
import { createPendingStore } from '../../src/main/services/pendingImports';
import { collectBackupData, createBackupService, replaceAllData, rotateBackups } from '../../src/main/services/backup';

it('restores all rows atomically and rotates backups', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amz-backup-'));
  const db = openDatabase(':memory:');
  runMigrations(db);
  const skus = createSkuRepository(db);
  const snapshots = createSnapshotRepository(db);
  const settings = createSettingsRepository(db);
  const original = skus.create({ code: 'A', name: '产品 A', status: 'active', note: '' });
  snapshots.upsertMany([{ skuId: original.id, snapshotDate: '2026-12-02', sales7d: 70, sales30d: 300, sales90d: 900, fbaStock: 100 }]);
  settings.update({ autoBackupRetention: 3 });
  const backup = collectBackupData(db);
  skus.update(original.id, { code: 'CHANGED', name: '', status: 'active', note: '' });
  replaceAllData(db, backup);
  expect(skus.list()[0].code).toBe('A');
  expect(snapshots.listAll()).toHaveLength(1);
  expect(settings.get().autoBackupRetention).toBe(3);

  for (let i = 0; i < 6; i++) {
    fs.writeFileSync(path.join(dir, `amazon-inventory-backup-2026-12-0${i}-120000.zip`), 'x');
  }
  rotateBackups(dir, 3);
  expect(fs.readdirSync(dir).filter((name) => name.startsWith('amazon-inventory-backup-'))).toHaveLength(3);

  const exportPath = path.join(dir, 'export.zip');
  const service = createBackupService({
    db, settingsRepo: settings, backupDir: dir, appVersion: '1.0.0', pending: createPendingStore(),
    dialogs: { showSaveDialog: async () => exportPath, showOpenDialog: async () => exportPath },
    now: () => new Date('2026-12-02T12:00:00Z'),
  });
  expect(await service.exportBackup()).toBe(exportPath);
  expect(fs.existsSync(exportPath)).toBe(true);
  db.close();
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/unit/backup-package.test.ts`
Expected: FAIL because the module does not exist.

- [ ] **Step 3: Implement the backup service**

Use `fflate` `zipSync`/`unzipSync`. Package contains `manifest.json` and `data.json`. `parseBackupPackage` validates schema version 1, the six table arrays, and the presence of `schema_meta.schema_version=1`; it also checks required columns and non-negative numeric ranges. Throw Chinese errors. `collectBackupData` selects all rows from each table with raw snake_case fields.

`replaceAllData` runs one transaction:
`DELETE FROM shipment_items; DELETE FROM shipments; DELETE FROM sku_snapshots; DELETE FROM skus; DELETE FROM settings; DELETE FROM schema_meta;` then inserts all six tables including `schema_meta`, and re-enables foreign keys. Any constraint failure rolls back and leaves the old data intact.

`previewImport` returns `{ token, summary: { exportedAt, skus, snapshots, shipments, settings }, warnings }`. Commit calls `replaceAllData` after writing an automatic pre-import backup. `autoBackup` writes `amazon-inventory-backup-<YYYYMMDD-HHMMSS>.zip` into `backupDir`; if a backup with today's date already exists, return null. `rotateBackups` deletes files matching `amazon-inventory-backup-*` beyond `settings.autoBackupRetention` (oldest first). `openBackupsFolder` uses `shell.openPath`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/unit/backup-package.test.ts tests/integration/backup-service.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/services/backup.ts tests/unit/backup-package.test.ts tests/integration/backup-service.test.ts
git commit -m "feat: add backup package, restore and rotation"
```

---

### Task 10: GitHub Releases update check

**Files:**
- Create: `src/main/services/updates.ts`
- Test: `tests/unit/updates.test.ts`

**Interfaces:**
- Produces: `createUpdateService(deps): UpdateService`
  - `check(mode: 'auto' | 'manual'): Promise<UpdateState>`
  - `getState(): UpdateState`
  - `dismiss(version: string): Promise<void>`
  - `openReleasePage(url: string): Promise<boolean>`
- `deps`: `{ fetchImpl, settingsRepo, currentVersion, now?: () => Date, apiBase?: string, openExternal? }`
- `UpdateState`: `{ status: 'latest'|'update'|'error'|'no_release'|'rate_limited'|'skipped'; availableVersion?: string; releaseUrl?: string; notes?: string; checkedAt?: string; error?: string }`

- [ ] **Step 1: Write the failing tests**

```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/updates.test.ts`
Expected: FAIL because the module does not exist.

- [ ] **Step 3: Implement the update service**

Use `semver` with `v` stripped. Request `GET ${apiBase}/repos/lessiskou/amazon-go/releases/latest`; headers `User-Agent: AmazonInventoryManager/<version>`, `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28`, and `If-None-Match` from the stored ETag. Timeout 10 s via `AbortController`. Handle 304 (latest), 404 (no_release), 403 (rate_limited with reset time), other non-2xx (error), invalid JSON/tag (error). Auto mode: return `skipped` when `autoCheckUpdates` is false or the last check is younger than `updateCheckIntervalHours`; manual bypasses the interval but returns `skipped` when the last check was within the same clock minute. Persist `lastUpdateCheckAt`, `lastUpdateETag` (from the 200 response, keep the previous value on 304), and `lastUpdateCheckResult` via the settings repo. `openReleasePage` validates `isSafeReleaseUrl` before calling `shell.openExternal`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/unit/updates.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/services/updates.ts tests/unit/updates.test.ts
git commit -m "feat: add GitHub release update check"
```

---

### Task 11: IPC contract, handlers and preload bridge

**Files:**
- Create: `src/shared/ipc.ts`, `src/main/ipc/index.ts`, `src/main/config.ts`
- Modify: `src/preload/index.ts`, `src/preload/index.d.ts`, `src/main/index.ts`
- Test: `tests/unit/ipc.test.ts`

**Interfaces:**
- Produces: `IPC` channel constants and `AppApi` interface.
- Produces: `createAppApi(deps: AppApiDeps): AppApi` and `registerIpc(ipcMain, api): void`.
- `AppApiDeps`: `{ repos: { skus; snapshots; shipments; settings }; services: { excel; backup; updates }; appInfo: AppInfo; today?: () => string }`
- `AppInfo`: `{ version: string; schemaVersion: number; dbPath: string; backupDir: string }`
- `EntryRow`: `{ sku: Sku; snapshot: Snapshot | null; lastSnapshot: Snapshot | null; dataAgeDays: number | null }`
- `SkuListRow`: `{ sku: Sku; latest: Snapshot | null; metrics: SkuMetrics }`
- `SkuDetail`: `{ sku: Sku; snapshots: Snapshot[]; metrics: SkuMetrics | null; shipments: Shipment[] }`
- `AppApi` groups: `skus` (`list`, `get`, `listWithMetrics`, `getDetail`, `create`, `update`), `snapshots` (`entryRows`, `saveBatch`, `listBySku`), `shipments`, `dashboard`, `rankings`, `settings` (`get`, `update`, `reset`, `getInfo`), `excel`, `backup`, `updates` (`check`, `getState`, `dismiss`, `openRelease`).

- [ ] **Step 1: Write the failing test**

```ts
// tests/unit/ipc.test.ts
import { describe, expect, it, vi } from 'vitest';
import { IPC } from '../../src/shared/ipc';
import { createAppApi, registerIpc } from '../../src/main/ipc';
import { makeSettings, makeSku } from '../helpers';

const api = createAppApi({
  repos: {
    skus: { list: () => [makeSku()] } as any,
    snapshots: { listAll: () => [], latestForAll: () => [] } as any,
    shipments: { list: () => [], inTransitBySku: () => new Map() } as any,
    settings: { get: () => makeSettings(), update: vi.fn(), reset: vi.fn() } as any,
  },
  services: { excel: {} as any, backup: {} as any, updates: {} as any },
  appInfo: { version: '0.1.0', schemaVersion: 1, dbPath: ':memory:', backupDir: 'backups' },
  today: () => '2026-12-02',
});

it('exposes domain methods and registers the expected channels', async () => {
  expect(await api.skus.list()).toHaveLength(1);
  const handlers = new Map<string, Function>();
  registerIpc({ handle: vi.fn((channel, fn) => handlers.set(channel, fn)) } as any, api);
  expect(handlers.has(IPC.skus.list)).toBe(true);
  expect(handlers.has(IPC.skus.getDetail)).toBe(true);
  expect(handlers.has(IPC.snapshots.saveBatch)).toBe(true);
  expect(handlers.has(IPC.settings.getInfo)).toBe(true);
  expect(handlers.has(IPC.updates.check)).toBe(true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/ipc.test.ts`
Expected: FAIL because the modules do not exist.

- [ ] **Step 3: Implement the contract and bridge**

Define channel strings:
`skus:list`, `skus:get`, `skus:listWithMetrics`, `skus:getDetail`, `skus:create`, `skus:update`,
`snapshots:entryRows`, `snapshots:saveBatch`, `snapshots:listBySku`,
`shipments:list`, `shipments:create`, `shipments:update`, `shipments:setStatus`, `shipments:delete`,
`dashboard:get`, `rankings:sales`, `rankings:slow`,
`settings:get`, `settings:update`, `settings:reset`, `settings:getInfo`,
`excel:saveDataTemplate`, `excel:saveShipmentTemplate`, `excel:previewDataImport`, `excel:commitDataImport`, `excel:previewShipmentImport`, `excel:commitShipmentImport`, `excel:exportSales`, `excel:exportSlow`,
`backup:export`, `backup:previewImport`, `backup:commitImport`, `backup:openFolder`,
`updates:check`, `updates:getState`, `updates:dismiss`, `updates:openRelease`.

`createAppApi` builds service sources: gather `skuRepo.list()` + `snapshotRepo.listAll()` + `shipmentRepo.inTransitBySku()` and derive `RankingSource[]` via `buildRankingSources` in `src/main/ipc/sources.ts` (create this file). `buildRankingSources` groups snapshots by SKU, sorts by date ascending, and uses the last row as `latest` and the second-to-last as `previous` (null if absent). Dashboard/rankings use `todayISO()`.

Additional handlers:
- `snapshots.entryRows(date)`: join each active/paused SKU with its snapshot for that date and its latest snapshot; compute `dataAgeDays`; return `EntryRow[]`.
- `skus.listWithMetrics()`: for every SKU, return `{ sku, latest, metrics }` using `buildSkuMetrics`.
- `skus.getDetail(id)`: return `{ sku, snapshots: listBySku(id), metrics, shipments: shipmentRepo.list().filter(item => item.items.some(line => line.skuId === id)) }`.
- `settings.getInfo()`: return `{ ...appInfo }`.
- `rankings.sales(window, options)` / `rankings.slow(window, options)`: call the Task 6 builders with the current sources.
- `excel` methods delegate to the Task 8 service; `backup` methods delegate to Task 9; `updates` methods delegate to Task 10.

`registerIpc` maps each channel to a handler and validates no handler is missing. `preload/index.ts` exposes `window.api` with `ipcRenderer.invoke` wrappers and an `onUpdateStateChanged(callback)` event. `preload/index.d.ts` declares `Window.api: AppApi`.

Main `index.ts` opens the database at `app.getPath('userData')`, runs migrations, constructs repositories/services, registers IPC, and creates the window. Startup auto-check/auto-backup wiring is added in Task 18.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/ipc.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared/ipc.ts src/main/ipc src/main/config.ts src/preload src/main/index.ts tests/unit/ipc.test.ts
git commit -m "feat: add typed IPC and preload bridge"
```

---

### Task 12: App shell and dashboard page

**Files:**
- Create: `src/renderer/src/components/AppShell.tsx`, `src/renderer/src/components/StatusBadge.tsx`, `src/renderer/src/hooks/useAsync.ts`, `src/renderer/src/lib/format.ts`, `src/renderer/src/pages/DashboardPage.tsx`
- Modify: `src/renderer/src/App.tsx`, `src/renderer/src/styles.css`
- Test: `tests/renderer/setup.ts`, `tests/renderer/dashboard.test.tsx`

**Interfaces:**
- Produces: `AppShell` with nav links; `useAsync<T>(loader, deps)`; `DashboardPage`; `StatusBadge`.
- Consumes: `window.api.dashboard.get(): Promise<DashboardData>` (added in Task 11).

- [ ] **Step 1: Write the failing test**

```tsx
// tests/renderer/dashboard.test.tsx
// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import DashboardPage from '../../src/renderer/src/pages/DashboardPage';

it('renders cards, warnings and stale section', async () => {
  window.api = { dashboard: { get: vi.fn().mockResolvedValue({
    cards: { sales7d: 1234, warningCount: 6, inTransitQty: 2400, staleCount: 8, activeSkuCount: 12 },
    warnings: [{
      sku: { id: 1, code: 'ABC-01', name: 'X', status: 'active' },
      snapshot: { id: 1, skuId: 1, snapshotDate: '2026-12-01', sales7d: 42, sales30d: 180, sales90d: 540, fbaStock: 120 },
      alertLevel: 'urgent', daily: 6, coverCurrent: 6.7, coverInbound: 6.7, inTransit: 0, dataAgeDays: 1,
    }],
    salesTop: [], slowTop: [], staleSkus: [{ id: 9, code: 'OLD-9', name: '旧品', lastSnapshotDate: '2026-11-20', dataAgeDays: 12 }],
  }) } } as any;
  render(<DashboardPage />);
  expect(await screen.findByText('1,234')).toBeTruthy();
  expect(screen.getByText('紧急')).toBeTruthy();
  expect(screen.getByText(/数据待更新/)).toBeTruthy();
});
```

Add `tests/renderer/setup.ts` importing `@testing-library/jest-dom/vitest`; add `setupFiles` in `vitest.config.ts`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/renderer/dashboard.test.tsx`
Expected: FAIL because the page does not exist.

- [ ] **Step 3: Implement the shell and dashboard**

`App.tsx` uses `HashRouter` with routes `/`, `/entry`, `/shipments`, `/rankings`, `/skus`, `/skus/:id`, `/settings`. `AppShell` renders the Chinese nav and the page outlet. Page-level cross-links use plain `<a href="#/...">` anchors (they work under HashRouter and keep page component tests router-free); `AppShell` may use React Router `NavLink`. `useAsync` returns `{ data, loading, error, refresh }`, handles stale results.

`DashboardPage`:
- Load `api.dashboard.get()`.
- Cards: 近7天销量, 断货预警, 在途件数, 待更新; each card links to the matching page/list. The 近7天销量 card notes “基于 X 个 SKU”.
- Warning table: SKU, 名称, 现货可售天数, 含在途可售天数, 近7天日均, 状态 badge; urgent red, warning amber, normal gray/green; sorted ascending by inbound cover, max 10 rows.
- Top 5 sales and slow lists; stale SKU section with last data date.
- Quick links to `/entry` and `/shipments`.
- Format numbers with `Intl.NumberFormat('zh-CN')`; days with one decimal and “—”.

Use Tailwind classes; no brand styling. Add an `EmptyState` for no data.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/renderer/dashboard.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer tests/renderer
git commit -m "feat: add app shell and dashboard UI"
```

---

### Task 13: Data entry page

**Files:**
- Create: `src/renderer/src/pages/DataEntryPage.tsx`, `src/renderer/src/components/ImportPreviewDialog.tsx`
- Test: `tests/renderer/data-entry.test.tsx`

**Interfaces:**
- Produces: `DataEntryPage({ initialDate?: string })`; manual entry grid, date selector, save, template/download/import actions.
- Consumes: `window.api.snapshots.entryRows(date)`, `window.api.snapshots.saveBatch(rows)`, `window.api.excel.saveDataTemplate()`, `window.api.excel.previewDataImport()`, `window.api.excel.commitDataImport(token)`.

- [ ] **Step 1: Write the failing test**

```tsx
// tests/renderer/data-entry.test.tsx
// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import DataEntryPage from '../../src/renderer/src/pages/DataEntryPage';

it('blocks a partially filled row and saves complete rows with the chosen date', async () => {
  window.api = {
    snapshots: {
      entryRows: vi.fn().mockResolvedValue([
        { sku: { id: 1, code: 'A', name: '产品 A', status: 'active' }, snapshot: null, lastSnapshot: null, dataAgeDays: null },
      ]),
      saveBatch: vi.fn().mockResolvedValue({ saved: 1 }),
    },
    excel: { previewDataImport: vi.fn(), commitDataImport: vi.fn() },
  } as any;
  render(<DataEntryPage initialDate="2026-12-02" />);
  await userEvent.type(await screen.findByLabelText('A 近7天销量'), '70');
  await userEvent.click(screen.getByText('保存全部'));
  expect(screen.getByText('第 1 行：FBA库存必填')).toBeTruthy();
  expect(window.api.snapshots.saveBatch).not.toHaveBeenCalled();
  await userEvent.type(screen.getByLabelText('A FBA库存'), '100');
  await userEvent.click(screen.getByText('保存全部'));
  expect(window.api.snapshots.saveBatch).toHaveBeenCalledWith([
    expect.objectContaining({ skuId: 1, snapshotDate: '2026-12-02', sales7d: 70, fbaStock: 100 }),
  ]);
});
```

The blank 30/90 behavior is covered by the Task 7 validator; this page passes `null` through unchanged. Date-change reload and import-preview confirmation are exercised in the Task 18 manual acceptance pass.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/renderer/data-entry.test.tsx`
Expected: FAIL because the page does not exist.

- [ ] **Step 3: Implement the page**

- Top bar: date input (default `initialDate ?? todayISO()`, but reject future dates), buttons 下载模板, 导入 Excel, 保存全部; status filter 在售 / 在售+暂停.
- Load `entryRows(date)`; render all rows with SKU, name, last data date + age, inputs for 7d/30d/90d/stock.
- Row state: fully empty rows are skipped; if any field is filled but 7d or stock is missing, mark the row error (`第 N 行：FBA库存必填` or `第 N 行：近7天销量必填`) and block save.
- Save all complete rows via `saveBatch`; show toast “已保存 N 条”; refresh.
- Import: call preview, show `ImportPreviewDialog` with errors/warnings and row numbers; confirm disabled when errors exist; on confirm call commit and refresh.
- Search filter; `Tab/Enter` navigation; unsaved-change guard on date change/navigation.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/renderer/data-entry.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/pages/DataEntryPage.tsx src/renderer/src/components/ImportPreviewDialog.tsx tests/renderer/data-entry.test.tsx
git commit -m "feat: add data entry page with validation and Excel import"
```

---

### Task 14: Shipments page

**Files:**
- Create: `src/renderer/src/pages/ShipmentsPage.tsx`, `src/renderer/src/components/ShipmentDialog.tsx`
- Test: `tests/renderer/shipments.test.tsx`

**Interfaces:**
- Consumes: `window.api.shipments.list/create/update/setStatus/delete`, `window.api.skus.list`, `window.api.excel.saveShipmentTemplate/previewShipmentImport/commitShipmentImport`.
- Produces: ticket list, create/edit dialog with multi-SKU lines, mark received/undo, delete, import.

- [ ] **Step 1: Write the failing test**

```tsx
// tests/renderer/shipments.test.tsx
// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import ShipmentsPage from '../../src/renderer/src/pages/ShipmentsPage';

it('creates a shipment with multiple SKU lines and marks it received', async () => {
  const created = { id: 1, shipmentNo: 'S1', shipDate: '2026-12-02', status: 'in_transit', items: [] };
  window.api = {
    shipments: {
      list: vi.fn().mockResolvedValueOnce([]).mockResolvedValue([created]),
      create: vi.fn().mockResolvedValue(created),
      setStatus: vi.fn().mockResolvedValue({ ...created, status: 'received' }),
      update: vi.fn(),
      delete: vi.fn(),
    },
    skus: { list: vi.fn().mockResolvedValue([{ id: 1, code: 'A' }, { id: 2, code: 'B' }]) },
    excel: { previewShipmentImport: vi.fn(), commitShipmentImport: vi.fn() },
  } as any;
  render(<ShipmentsPage />);
  await screen.findByText('新建发货单');
  await userEvent.click(screen.getByText('新建发货单'));
  await userEvent.type(screen.getByLabelText('发货单号'), 'S1');
  await userEvent.type(screen.getByLabelText('发货日期'), '2026-12-02');
  await userEvent.selectOptions(screen.getByLabelText('SKU'), '1');
  await userEvent.type(screen.getByLabelText('数量'), '10');
  await userEvent.click(screen.getByText('添加一行'));
  await userEvent.selectOptions(screen.getAllByLabelText('SKU')[1], '2');
  await userEvent.type(screen.getAllByLabelText('数量')[1], '20');
  await userEvent.click(screen.getByText('保存发货单'));
  expect(window.api.shipments.create).toHaveBeenCalledWith({
    shipmentNo: 'S1', shipDate: '2026-12-02', note: '', items: [{ skuId: 1, qty: 10 }, { skuId: 2, qty: 20 }],
  });
  await userEvent.click(screen.getByText('标记已到仓'));
  await userEvent.click(screen.getByText('确认'));
  expect(window.api.shipments.setStatus).toHaveBeenCalledWith(1, 'received');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/renderer/shipments.test.tsx`
Expected: FAIL because the page does not exist.

- [ ] **Step 3: Implement the page**

List columns: 发货单号, 发货日期, SKU 数, 总件数, 状态, 备注, 操作. Filter tabs 全部/在途/已到仓. Top summary: “在途发货单 X 票 / 在途件数 Y”. Buttons: `新建发货单`, `导入发货 Excel`, `下载发货模板`; dialog fields labeled `发货单号`, `发货日期`, `备注`, line fields `SKU`, `数量`, and buttons `添加一行`, `保存发货单`. Duplicate SKU blocked. Status actions `标记已到仓` / `撤销到仓` with confirmation button `确认`; mark received shows the “FBA库存请在下一次数据录入中更新” hint. Delete confirmation. Import preview dialog reused.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/renderer/shipments.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/pages/ShipmentsPage.tsx src/renderer/src/components/ShipmentDialog.tsx tests/renderer/shipments.test.tsx
git commit -m "feat: add shipment management UI"
```

---

### Task 15: Rankings page

**Files:**
- Create: `src/renderer/src/pages/RankingsPage.tsx`
- Test: `tests/renderer/rankings.test.tsx`

**Interfaces:**
- Consumes: `window.api.rankings.sales(window, options?)`, `window.api.rankings.slow(window, options?)`, `window.api.excel.exportSales/exportSlow`.
- `RankingOptions`: `{ includePaused?: boolean; includeDiscontinued?: boolean }` (passed through from Task 6).
- Produces: tabbed rankings with window selector, stale/missing sections, include-status toggle, export.

- [ ] **Step 1: Write the failing test**

```tsx
// tests/renderer/rankings.test.tsx
// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import RankingsPage from '../../src/renderer/src/pages/RankingsPage';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';

it('switches ranking windows and renders zero-sales tags', async () => {
  window.api = {
    settings: { get: vi.fn().mockResolvedValue(DEFAULT_SETTINGS) },
    rankings: {
    sales: vi.fn().mockResolvedValue({ main: [], stale: [], missing: [] }),
    slow: vi.fn().mockResolvedValue({ main: [{
      sku: { id: 1, code: 'OLD-9', name: '旧品', status: 'active' },
      snapshot: { id: 1, skuId: 1, snapshotDate: '2026-12-02', sales7d: 0, sales30d: 0, sales90d: 0, fbaStock: 50 },
      sales: 0, daily: 0, fbaStock: 50, coverInbound: null, clearDays: null, lastSaleBucket: 'over90', tags: ['window_zero'], dataAgeDays: 0,
    }], stale: [], missing: [] }),
  }, excel: { exportSales: vi.fn(), exportSlow: vi.fn() } } as any;
  render(<RankingsPage />);
  await userEvent.click(screen.getByText('滞销排行'));
  expect(await screen.findByText('OLD-9')).toBeTruthy();
  expect(screen.getByText(/近30天零销量/)).toBeTruthy();
  await userEvent.click(screen.getByText('近90天'));
  expect(window.api.rankings.slow).toHaveBeenCalledWith(90, expect.objectContaining({ includePaused: true }));
  await userEvent.click(screen.getByText('包含暂停/停售'));
  expect(window.api.rankings.slow).toHaveBeenLastCalledWith(90, { includePaused: true, includeDiscontinued: true });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/renderer/rankings.test.tsx`
Expected: FAIL because the page does not exist.

- [ ] **Step 3: Implement the page**

Tabs 销量排行 / 滞销排行. Window buttons 近7天/近30天/近90天; defaults from settings (`salesRankingWindowDays` / `slowRankingWindowDays`). Toggle `包含暂停/停售` maps to `RankingOptions`; sales defaults to active only, slow defaults to active+paused. Sales table: rank, SKU, name, window sales, daily, stock, cover days, data date/age, trend. Slow table: rank, SKU, name, window sales, daily, stock, clear days, last-sale bucket, tags. Both show “数据待更新” and “未提供近 N 天销量” sections below; export button calls the matching API and toasts the saved path.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/renderer/rankings.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/pages/RankingsPage.tsx tests/renderer/rankings.test.tsx
git commit -m "feat: add sales and slow-moving rankings UI"
```

---

### Task 16: SKU management and detail

**Files:**
- Create: `src/renderer/src/pages/SkusPage.tsx`, `src/renderer/src/pages/SkuDetailPage.tsx`, `src/renderer/src/components/SkuDialog.tsx`
- Test: `tests/renderer/skus.test.tsx`

**Interfaces:**
- Produces: `SkusPage`; `SkuDetailPage({ skuId: number })`; create/edit modal.
- Consumes: `window.api.skus.listWithMetrics()`, `getDetail(id)`, `create(input)`, `update(id, input)`.
- `App.tsx` route wrapper reads `useParams().id` and renders `SkuDetailPage` with `Number(id)`.

- [ ] **Step 1: Write the failing test**

```tsx
// tests/renderer/skus.test.tsx
// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import SkusPage from '../../src/renderer/src/pages/SkusPage';
import SkuDetailPage from '../../src/renderer/src/pages/SkuDetailPage';

it('creates a SKU and renders its detail metrics', async () => {
  const created = { id: 1, code: 'A', name: '产品 A', status: 'active', note: '' };
  window.api = { skus: {
    listWithMetrics: vi.fn().mockResolvedValue([]),
    create: vi.fn().mockResolvedValue(created),
    getDetail: vi.fn().mockResolvedValue({
      sku: created, snapshots: [], shipments: [],
      metrics: { dataState: 'fresh', dataAgeDays: 0, daily: { 7: 10, 30: null, 90: null }, coverCurrent: { 7: 5, 30: null, 90: null }, coverInbound: { 7: 6, 30: null, 90: null }, alertLevel: 'normal', suggestedQty: 500 },
    }),
    update: vi.fn(),
  } } as any;
  render(<SkusPage />);
  await userEvent.click(screen.getAllByText('新建 SKU')[0]);
  await userEvent.type(screen.getByLabelText('SKU 编码'), 'A');
  await userEvent.type(screen.getByLabelText('名称'), '产品 A');
  await userEvent.click(screen.getByText('保存'));
  expect(window.api.skus.create).toHaveBeenCalledWith({ code: 'A', name: '产品 A', status: 'active', note: '' });

  render(<SkuDetailPage skuId={1} />);
  expect(await screen.findByText('近7天日均')).toBeTruthy();
  expect(screen.getByText('10.0')).toBeTruthy();
  expect(screen.getAllByText(/—（未提供近 30 天销量）/).length).toBeGreaterThan(0);
  expect(screen.getByTestId('sku-chart')).toBeTruthy();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/renderer/skus.test.tsx`
Expected: FAIL because the pages do not exist.

- [ ] **Step 3: Implement the pages**

SKU list: search, status filter, rows with latest stock, 7-day daily, cover days, data date/age, note. “新建 SKU” modal with fields `SKU 编码`, `名称`, `状态`, `备注`; edit existing. Code is editable per the spec; when changed, show the warning toast “导入模板需改用新 SKU” and rely on the unique validation. Detail page: fetch detail, show latest metrics for 7/30/90, suggested qty, data age, Recharts line chart of last 12 snapshots (sales windows and stock, test id `sku-chart`), snapshot table, related shipments. Missing window values render exactly `—（未提供近 30 天销量）` / `—（未提供近 90 天销量）`; daily values use one decimal. Add a back link and status toggle.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/renderer/skus.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/pages/SkusPage.tsx src/renderer/src/pages/SkuDetailPage.tsx src/renderer/src/components/SkuDialog.tsx tests/renderer/skus.test.tsx
git commit -m "feat: add SKU management and detail UI"
```

---

### Task 17: Settings page with backup and update UI

**Files:**
- Create: `src/renderer/src/pages/SettingsPage.tsx`, `src/renderer/src/components/BackupPanel.tsx`, `src/renderer/src/components/UpdatePanel.tsx`
- Test: `tests/renderer/settings.test.tsx`

**Interfaces:**
- Consumes: `window.api.settings.get/update/reset/getInfo`, `backup.export/previewImport/commitImport/openFolder`, `updates.check/getState/dismiss/openRelease`.
- Produces: editable judgment days with validation, reset defaults, backup controls, update controls, data-path display.

- [ ] **Step 1: Write the failing test**

```tsx
// tests/renderer/settings.test.tsx
// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import SettingsPage from '../../src/renderer/src/pages/SettingsPage';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';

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
```

Add tests: valid update call; reset; backup export success; manual update check displays new version and opens URL; auto check toggle persists.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/renderer/settings.test.tsx`
Expected: FAIL because the page does not exist.

- [ ] **Step 3: Implement the page**

Sections: 计算参数, 备份, 关于与更新, 数据路径.
- Inputs for warning window (7/30/90), urgent days, warning days, target days, ranking default windows, stale days, suggested qty toggle, auto backup retention, auto check updates, update interval. Validate client-side; call `settings.update`; toast; reset to defaults.
- Backup: export button, import preview/confirm, open backups folder. The import preview shows backup date and SKU/snapshot/shipment counts with the exact warning “将完全覆盖当前所有数据，且不可撤销”; confirm calls commit and refreshes the page.
- Update: current version, last check result, check button, auto toggle, available version/notes/link; call APIs; show status. An available update surfaces as a non-blocking banner/dialog that is auto-shown once per version; “忽略此版本” calls `dismiss`.
- Data path: call `window.api.settings.getInfo()` and display version, schema version, database path, and backup directory (from the Task 11 `AppInfo`).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/renderer/settings.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/pages/SettingsPage.tsx src/renderer/src/components/BackupPanel.tsx src/renderer/src/components/UpdatePanel.tsx tests/renderer/settings.test.tsx
git commit -m "feat: add settings, backup and update UI"
```

---

### Task 18: Packaging, GitHub Actions release, final acceptance

**Files:**
- Create: `electron-builder.yml`, `.github/workflows/release.yml`, `scripts/check-version.mjs`, `scripts/checksums.mjs`, `README.md`
- Modify: `package.json`, `src/main/index.ts` (startup auto-backup/update), `vitest.config.ts` if needed
- Test: build verification + manual acceptance checklist

**Interfaces:**
- Produces: `npm run build:win` → `dist/AmazonInventoryManager-Setup-<version>.exe`, `dist/AmazonInventoryManager-<version>-portable.exe`, `dist/SHA256SUMS.txt`.
- Produces: tag `v*` workflow creating a draft GitHub Release.

- [ ] **Step 1: Add packaging configuration**

`electron-builder.yml`:
```yaml
appId: com.lessiskou.amazoninventory
productName: AmazonInventoryManager
directories:
  output: dist
files:
  - out/**/*
  - package.json
asarUnpack:
  - node_modules/better-sqlite3/**
win:
  target:
    - target: nsis
      arch: [x64]
    - target: portable
      arch: [x64]
  artifactName: ${productName}-${version}-${arch}.${ext}
nsis:
  artifactName: ${productName}-Setup-${version}.${ext}
  oneClick: false
  allowToChangeInstallationDirectory: true
portable:
  artifactName: ${productName}-${version}-portable.${ext}
```
No code signing in v1. Ensure `package.json` has `"main": "./out/main/index.js"` and `"productName": "AmazonInventoryManager"`.

Add `scripts/check-version.mjs` that reads `GITHUB_REF_NAME` (tag), strips `v`, compares to `package.json.version`, and exits non-zero on mismatch. Add npm script `"check:version": "node scripts/check-version.mjs"`.

Add `scripts/checksums.mjs` that finds both `.exe` files in `dist/`, writes `dist/SHA256SUMS.txt` with `sha256  filename` lines, and exits non-zero if either artifact is missing. Add npm scripts `"checksums": "node scripts/checksums.mjs"` and make `"build:win": "electron-vite build && electron-builder --win && node scripts/checksums.mjs"`.

- [ ] **Step 2: Add the GitHub Actions workflow**

`.github/workflows/release.yml`:
- `on.push.tags: ['v*']`, `permissions.contents: write`.
- `windows-latest`, Node 22 with npm cache.
- `npm ci`, `npm test`, `npm run check:version`, `npm run build:win` (the build script generates `dist/SHA256SUMS.txt`).
- `softprops/action-gh-release@v2` with `draft: true`, files `dist/*.exe` and `dist/SHA256SUMS.txt`, `GITHUB_TOKEN`.
- No token in repo.

- [ ] **Step 3: Wire startup behavior in main**

After window creation: if `autoCheckUpdates`, call `updates.check('auto')` asynchronously and send `updates:stateChanged` to the renderer; call `backup.autoBackup()` once at startup (it internally respects daily frequency/rotation). Do not block window creation. If startup backup fails, log and continue.

- [ ] **Step 4: Write README**

README sections: 项目简介, 环境要求 (Node 22, Windows), `npm install`, `npm run dev`, `npm test`, `npm run build:win`, data location, backup/restore, update check behavior, release process (tag `vX.Y.Z`, draft release, token in Actions only), and the manual acceptance checklist.

- [ ] **Step 5: Build and verify**

Run: `npm test`
Expected: all tests PASS.
Run: `npm run build:win`
Expected: exits 0; `dist/` contains the NSIS installer, portable exe, and `SHA256SUMS.txt`; the exe launches on Windows 11, shows the Chinese shell, and the app data folder is created at `%APPDATA%\AmazonInventoryManager`.

Manual acceptance (record in README or a short note):
1. Create 3 SKUs; enter a date snapshot with 7/30/90 sales and stock; verify warning levels.
2. Create a shipment with 2 SKUs, mark received, verify in-transit changes.
3. Import a valid and an invalid Excel file; invalid rows block the whole import.
4. Check sales/slow rankings for 7/30/90, zero-sales tags, stale section.
5. Export a backup, reset data, import it back; verify all records restored.
6. Change urgent/warning/stale days; verify recalculations; try invalid urgent ≥ warning.
7. Disable network; verify core flows still work and manual update check shows a friendly error.
8. `git tag v0.1.0` and push to a test remote (if available) to confirm the draft release workflow.

- [ ] **Step 6: Commit**

```bash
git add electron-builder.yml .github/workflows/release.yml scripts/check-version.mjs scripts/checksums.mjs README.md package.json src/main/index.ts vitest.config.ts
git commit -m "chore: add Windows packaging and GitHub release workflow"
```

---

## Self-Review

- **Spec coverage:** 设计文档的 2.1 目标 1–8 分别由 Task 3/5/6/7/8/9/10/13/14/17/18 覆盖；数据模型 Task 2–4；计算规则 Task 5–6；页面 Task 12–17；Excel Task 7–8；备份 Task 9；更新/发布 Task 10、17、18；边界 Task 5–10 的测试。
- **Placeholder scan:** 每个任务的测试都有明确断言；没有 `TBD` 或“自行处理边界情况”这类步骤；UI 任务只给关键交互测试，细节样式由实现者按 Tailwind/中文界面决定。
- **Type consistency:** 所有任务使用 `Sku`/`Snapshot`/`Settings`/`RankingSource`/`SnapshotInput` 等 Task 1 定义的类型；`sales7d/sales30d/sales90d/fbaStock` 命名统一；IPC 通道名在 Task 11 定稿，后续页面只消费 `window.api`。
- **Review Focus:** 日期边界在 Task 1/5/7 有测试；Excel 残缺在 Task 7/8；数值/零/在途在 Task 5/6；备份在 Task 9；更新检查在 Task 10；数据录入部分填写在 Task 13；设置校验在 Task 17。
- **Proportion:** 计划按任务给出接口、关键测试和验收命令，不逐行翻译实现代码；UI 样式和重复表单细节留给实现者，但文件名、签名、默认值、通道名、测试断言均固定。
