# 亚马逊库存管家

本地 Windows 桌面应用，用于管理亚马逊 FBA SKU 的库存快照、发货在途与滞销排行。数据完全保存在本机，不依赖任何在线服务即可使用全部核心功能。

技术栈：Electron + electron-vite + React + TypeScript + better-sqlite3，界面为中文。

## 环境要求

- Windows 10/11
- Node.js 22（以 `package.json` 的 `engines` 字段为准）
- npm（随 Node 22 附带）

## 快速开始

```bash
npm install        # 安装依赖（better-sqlite3 经 npm 包内置 N-API 预编译二进制，npm install 不涉及本地编译，无需 Python/VS 工具链）
npm run dev        # 开发模式启动
npm test           # 运行全部测试（vitest）
npm run build:win  # 构建 Windows 安装包与便携版
```

构建成功后，`dist/` 目录包含：

- `AmazonInventoryManager-Setup-<version>.exe` — NSIS 安装包（可选安装目录）
- `AmazonInventoryManager-<version>-portable.exe` — 免安装便携版
- `SHA256SUMS.txt` — 两个 exe 的 SHA256 校验和（`sha256sum -c SHA256SUMS.txt` 可直接校验）

## 数据位置

所有数据保存在 `%APPDATA%\AmazonInventoryManager`：

- `data.db` — SQLite 数据库（SKU、快照、发货单、设置）
- `backups/` — 自动备份与恢复前安全备份（`amazon-inventory-backup-*.zip`）

## 备份与恢复

- **自动备份**：每次启动时执行，每天最多一次，超出保留数量后自动轮转删除最旧的备份。保留数量可在设置页调整。
- **手动导出**：设置页可把完整数据（六个表）导出为 zip 备份包。
- **恢复**：设置页选择备份包，先预览（显示导出时间与各表条数、版本差异警告），确认后当前数据会先写一份安全备份，再整体替换。任何校验失败都会回滚并保留原数据。

## 更新检查

- 应用通过 GitHub Releases（`lessiskou/amazon-go`）检查新版本。
- 启动时按设置自动检查（可关闭，且受检查间隔约束）；设置页可手动检查。
- 发现新版本时显示版本号与发布说明链接；跳转仅允许本项目 GitHub 发布页。
- 无网络时核心功能完全可用，更新检查会给出友好的错误提示。

## 发布流程

1. 把 `package.json` 的 `version` 更新为发布版本，提交并打 tag：`git tag vX.Y.Z` 并推送 tag。
2. GitHub Actions（`.github/workflows/release.yml`）在 `windows-latest` 上自动执行：`npm ci` → `npm test` → `npm run check:version`（校验 tag 与 package.json 版本一致）→ `npm run build:win`。
3. 构建产物（两个 exe 与 `SHA256SUMS.txt`）以 **draft release** 附件上传，由维护者检查后手动发布。
4. `GITHUB_TOKEN` 仅存在于 Actions 运行环境中，仓库内不含任何凭据；发布工作流无代码签名（v1 范围外）。

## 手动验收清单

以下为 v1.0 发布前的手动验收项。标注【已机器验证】的项由构建/测试流程自动覆盖；其余需要在真实应用中人工执行（在开发模式 `npm run dev` 或安装包中操作）。

1. 【人工】创建 3 个 SKU；录入一份含 7/30/90 天销量与 FBA 库存的日期快照；核对预警级别计算。
2. 【人工】创建含 2 个 SKU 的发货单，标记到仓，核对在途数量变化。
3. 【人工】导入一份合法与一份含错误行的 Excel；错误行应阻断整个导入。
4. 【人工】查看 7/30/90 销量/滞销排行；核对零销量标签与数据过期区块。
5. 【人工】导出备份 → 清空数据 → 导回备份；核对全部记录恢复。
6. 【人工】修改紧急/预警/过期天数；核对重算；尝试非法的紧急 ≥ 预警设置（应被拒绝）。
7. 【人工】断网后验证核心功能可用，手动检查更新显示友好错误。
   - 部分【已机器验证】：更新服务的离线/错误分支有单元测试覆盖（`tests/unit/updates.test.ts`）；断网 GUI 行为仍需人工确认。
8. 【推迟到用户】`git tag v0.1.0` 并推送到测试远程，确认 draft release 工作流产出（本任务按约定不创建、不推送 tag）。

已机器验证的项：

- `npm test`：22 个测试文件 / 92 个测试全部通过（覆盖计算、排行、Excel、备份、更新、IPC 与页面）。
- `npm run build:win`：构建退出码 0，`dist/` 内两个 exe 与 `SHA256SUMS.txt` 生成，校验和内容与实际文件一致。
- `npm run check:version`：tag 匹配 → 退出 0；不匹配/缺失 `GITHUB_REF_NAME` → 退出非 0。
- 打包产物启动冒烟测试：已在 Windows 上完成冒烟验证——应用可启动、数据库与启动备份正常创建。
