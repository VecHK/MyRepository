# MyRepository

MyRepository 是一个面向本地单用户的泛用资料库：用一棵统一的 `Item` 树组织漫画、画集、文件与文档，用平坦的 `Tag` 词汇表做横切分类，用内容寻址（SHA-256）管理不可变原始文件与派生缩略图。元数据和全文索引保存在单文件 SQLite 中，筛选、排序与分页全部下推到 SQL 执行。

完整技术文档从 [docs/README.md](docs/README.md) 开始。

## 核心特性

- **统一 Item 与 Tag 模型**：收藏、文档与标签共用 `items` 表。每项都有库内自增数字 ID、不可变的 UUIDv4 `global_id`，还可设置一个全库唯一的别名。
- **独立文档库与全文搜索**：支持层级目录树、多窗口共享实时草稿、500ms 防抖保存与 `409` 版本冲突保护；基于 SQLite FTS5 `trigram` 跨标题与正文执行多关键词检索。
- **多栏桌面工作区**：同一浏览器标签页最多并排开启四栏，共享底层 `Item` 缓存、串行写入队列与文档草稿，各自独立保留浏览、框选与滚动锚点。
- **书架与漫画阅读器**：提供网格、列表、CoverFlow 与 3D 书架视图，支持四种图书贴图模式（含自定义书脊图层设计 `custom-spine`，配图可裁剪、重新选图、旋转与四边缩放，可独立隐藏 MR 标志和 ItemID 以释放图层区域，可从其他书复制书脊）、飞书展开动效、书页卷曲翻页、阅读色彩滤镜与 HDR 原图查看。
- **批量转换与白板导入**：通过递归 CTE 精确预览标签批量变更影响范围并分批持锁写入；支持文件/文件夹拖入白板节点并套用可复用的上传选项模板。
- **按用途分盘的 Blob 存储**：原始文件（`source`）、缩略图（`thumbnail`）与贴图资产（`derived`）可通过 YAML 映射到不同磁盘根目录（如 HDD 存原图、SSD 存缩略图），对外保持统一的 `/blobs/:id` 地址与 HTTP `Range` 断点续传。
- **可选 Pack 容器与全局去重**：按用途将小 Blob 存入固定 512 MiB 的 Pack，普通写入优先复用已有可读副本。空间碎片化时可先以独立文件提供读取，再后台打包。已有文件可用「批量转换 → 将 Blob 迁入 Pack」迁移。

## 环境要求与快速启动

- **Node.js**：`>= 26.13.1`（直接使用内置 `node:sqlite`，需支持 FTS5 `trigram` 与 `contentless_delete`）
- **npm**：`>= 10.0.0`
- 服务端自动启动并托管一个独立的图片 worker 子进程，无需额外配置；缩略图与书封转换不占用主进程的 Sharp 执行。

```bash
# 安装依赖
npm install

# 开发模式（单端口挂载 Hono API + Vite HMR，默认 http://localhost:44998）
npm run dev-server

# 生产模式（构建前端到 build/ 并由同一端口提供静态文件、API 与 Blob）
npm run start
```

## 运行配置

服务端默认读取仓库根目录的 `myrepository.local.yaml`（本地文件，已在 `.gitignore` 中忽略）。首次使用先复制示例：

```bash
cp myrepository.sample.yaml myrepository.local.yaml
```

带注释的完整示例见 [myrepository.sample.yaml](myrepository.sample.yaml)：

```yaml
http_port: 44998
storage_path: ./storage
blob_storage_path: ./storage/blobs

# 可选：将派生文件分流到高速盘；内置用途 source 固定位于 <blob_storage_path>/source/
# blob_storage_locations:
#   thumbnail: /Volumes/SSD/myrepository-thumbnails
#   derived: /Volumes/SSD/myrepository-derived

# 可选：按用途启用 Pack；修改后重启服务，不自动迁移存量文件
# blob_pack:
#   purposes: [source, thumbnail]
```

`/preferences` 可设置单个 Blob 的 Pack 大小上限（默认 256 MiB，含边界），保存后立即生效，不主动搬迁存量文件。服务和离线写入命令对存储及 Blob 根加跨进程独占锁，遇到占用请先停止使用该库的进程，不要删除锁文件。`.env` 仅用于前端构建变量。详见[运维说明](docs/operations.md)。

## 常用命令

| 命令 | 说明 |
|---|---|
| `npm run dev` / `npm run dev-server` | 启动开发服务器（监听 `./src/server` 变更 + Vite 中间件） |
| `npm run build-front` | 使用 Vite 构建生产前端产物到 `build/` |
| `npm run start-server` | 以生产模式直接启动服务端（需已存在 `build/`） |
| `npm run start` | 依次执行 `build-front` 与 `start-server` |
| `npm test` | 单次运行全部服务端与前端 Vitest 测试（`vitest run`） |
| `npm run test-watch` | 以监听模式运行 Vitest |
| `npm run typecheck` | 运行 `tsc --noEmit` 类型检查 |
| `npm run v3:backup -- ...` | [整库备份与恢复](docs/backup.md)：`create`、`online`、`verify`、`restore` |
| `npm run v3:migrate-schema -- --config <yaml>` | 停服查看数据库版本；验证冷备可恢复后追加 `--apply`，显式升级至 v9 |
| `npm run v3:import -- ...` | 离线导入一个或多个 `.repo.tar`（归档 v3，兼容 v2） |
| `npm run v3:export-legacy -- ...` | 从旧版 v2 存储只读导出 `.repo.tar` 归档 |
| `npm run v3:migrate-blob-layout -- ...` | 将旧 storage v3 的 Blob 目录显式升级到 v4 布局 |

## 归档与数据迁移

- **打开旧库**：服务不会在启动或热重载时升级旧库。先停服，完成[冷备份与恢复演练](docs/backup.md)，再执行 `npm run v3:migrate-schema -- --config ./myrepository.local.yaml --apply`。SQLite Schema v1–v8 升级至 `user_version = 9`，Storage `version.json` 仍为 `4`。升级不搬迁 Blob，不支持自动降级。
- **仓库检查**：「偏好设置 → 仓库完整性检查」只读核对数据库关系、正文和索引；要检查物理文件，请从首页「Blob 存储」进入「深度校验」。损坏的独立文件按路径隔离，可重新上传相同内容修复；已登记 Pack 故障则触发全局封锁。
- **Blob 清理**：登记容量实时汇总，物理清单来自手动扫描。可按位置清理无引用内容，或设置 7、30、365 天期限，在扫描结束时处理到期项。删除 Pack 条目不缩小文件；扫描或清理后，符合条件且无读取租约的空 Pack 会整包回收。
- **升级旧 Blob 布局**：若已有库的 `storage/version.json` 为 `3`，需先配置好 `myrepository.local.yaml` 中的 `blob_storage_path`，再执行 `npm run v3:migrate-blob-layout`。
- **导入导出 `.repo.tar`**：浏览器导出归档 v3，旧文件池用 `v3:export-legacy` 导出归档 v2，两者均用 `v3:import` 导入。单树归档不替代整库备份。详见[归档与数据迁移](docs/migration-and-archive.md)。

## 文档导航

- [文档总览](docs/README.md) — 三分钟架构图、核心词汇、全局不变量与角色阅读指引
- [设计理念与架构](docs/design.md) — 问题边界、分层职责、核心设计原则、关键数据流与取舍
- [数据模型](docs/data-model.md) — 核心表与 Pack/偏好表结构、角色矩阵、触发器、读写模型、系统标签与 `attributes` 约定
- [后端](docs/backend.md) — Hono 运行形态、`/action` 与 `/blobs` 协议、Action 目录、SQL/FTS5 查询引擎
- [前端](docs/frontend.md) — 路由与多栏工作区、客户端缓存与门控队列、各功能域视图与本地存储边界
- [UI / UX 设计原则](docs/ui-ux.md) — 「精确 / 有趣 / 克制」交互准则、瞬时反馈规范与叙事动效边界
- [运行与数据操作](docs/operations.md) — YAML 配置、Storage v4 与多位置 Blob 布局、Pack 存储与偏好、日常备份与故障排查
- [归档与数据迁移](docs/migration-and-archive.md) — `.repo.tar` v3/v2 线格式、身份映射与各版本迁移矩阵
- [开发与测试](docs/development.md) — 全栈代码地图、测试分层、改动检查清单与文档维护规范
