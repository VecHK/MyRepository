# MyRepository

MyRepository 是一个面向本地单用户的泛用资料库：用一棵统一的 `Item` 树组织漫画、画集、文件与文档，用平坦的 `Tag` 词汇表做横切分类，用内容寻址（SHA-256）管理不可变原始文件与派生缩略图。元数据和全文索引保存在单文件 SQLite 中，筛选、排序与分页全部下推到 SQL 执行。

完整技术文档从 [docs/README.md](docs/README.md) 开始。

## 核心特性

- **统一 Item 与 Tag 模型**：单一 `items` 表覆盖容器（`entity`）、图片（`image`）、附件（`file`）、目录/文档（`dir` / `doc`）与标签（`tag`），关联计数与约束由仓库事务和 SQLite 触发器共同守卫。
- **独立文档库与全文搜索**：支持层级目录树、多窗口共享实时草稿、500ms 防抖保存与 `409` 版本冲突保护；基于 SQLite FTS5 `trigram` 跨标题与正文执行多关键词检索。
- **多栏桌面工作区**：同一浏览器标签页最多并排开启四栏，共享底层 `Item` 缓存、串行写入队列与文档草稿，各自独立保留浏览、框选与滚动锚点。
- **书架与漫画阅读器**：提供网格、列表、CoverFlow 与 3D 书架视图，支持四种图书贴图模式（含自定义书脊图层设计 `custom-spine`，配图可裁剪、重新选图、旋转与四边缩放，可独立隐藏 MR 标志和 ItemID 以释放图层区域，可从其他书复制书脊）、飞书展开动效、书页卷曲翻页、阅读色彩滤镜与 HDR 原图查看。
- **批量转换与白板导入**：通过递归 CTE 精确预览标签批量变更影响范围并分批持锁写入；支持文件/文件夹拖入白板节点并套用可复用的上传选项模板。
- **按用途分盘的 Blob 存储**：原始文件（`source`）、缩略图（`thumbnail`）与贴图资产（`derived`）可通过 YAML 映射到不同磁盘根目录（如 HDD 存原图、SSD 存缩略图），对外保持统一的 `/blobs/:id` 地址与 HTTP `Range` 断点续传。
- **可选 Pack 容器与全局内容去重**：可按用途（YAML `blob_pack.purposes`）把不超过偏好阈值的小 Blob 写入固定 512 MiB 的 Pack 文件（`<purpose 根>/.packs/<uuid>.pack`）；已有任意可读副本（旧独立文件或 Pack）会全局复用，`purpose` 只在无副本时决定新写入落点。侧边栏主导航的「偏好设置」（`/preferences`，位于「导入/组件展台」下方；生产构建没有「组件展台」，位于「导入」下方）可查看启用用途并修改单个 Blob 大小上限，保存后立即影响后续写入；Blob 管理页另提供独立的只读深度校验。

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

# 可选：按用途启用 Blob Pack（第一版）；仅影响之后“尚无已有副本”的新写入，
# 修改后需重启服务生效，未列出/空列表的用途仍写旧独立文件
# blob_pack:
#   purposes: [source, thumbnail]
```

单个 Blob 是否进入 Pack 还受 `/preferences` 中的大小上限控制（默认 256 MiB，`size <= 上限` 才满足），该值存于服务端 SQLite，修改后无需重启且不迁移已有数据。Pack 文件位于对应 purpose 根目录的 `.packs/` 下，备份与恢复必须包含 `.packs` 并与 SQLite 成组处理。`.env` 仅保留前端 Vite 构建变量（`VITE_BASE_PATH`、`VITE_API_PREFIX`、`VITE_BUILD_DESCRIPTION`），服务端运行时不再读取环境变量中的端口或存储路径。详细目录布局、Pack 规则与运维约束见 [docs/operations.md](docs/operations.md)。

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
| `npm run v3:import -- ...` | 将一个或多个 `.repo.tar`（archive v2）原子导入 v3 存储 |
| `npm run v3:export-legacy -- ...` | 从旧版 v2 存储只读导出 `.repo.tar` 归档 |
| `npm run v3:migrate-blob-layout -- ...` | 将旧 storage v3 的 Blob 目录显式升级到 v4 布局 |

## 归档与数据迁移

- **打开旧 SQLite 库**：SQLite schema `v1`–`v7` 在打开时自动升级至 `user_version = 8`，并建立 Blob 引用索引、统计汇总、`items_kind` 索引、Pack 表/偏好/GC 视图与静默损坏记录表；旧独立 Blob 文件与数据不迁移、不改写。Storage `version.json` 仍为 `4`；升级前请做好冷备份，旧版本程序不要打开新库。
- **Blob 管理**：首页显示已登记 Blob 数量与登记容量（服务端即时汇总，页面状态轮询刷新）；物理文件合计大小（每个 Pack 文件按一个文件、以文件大小计）和无引用数量来自最近一次成功扫描。可查 `$blob_<hash>` 的引用、手动扫描存储并勾选无引用位置清理；清理 Pack 条目只把空间还给 Pack 内可重用段，不会缩小 Pack 文件或自动删除空 Pack，只有清理旧独立文件才直接释放磁盘。服务不会自动或定时扫描；另外提供不自动执行、只读的「深度校验」（`verifyBlobPacks`），会整文件读取含存活记录的 Pack 与现有旧独立文件，并报告 Pack、旧独立文件缺失及内容异常等问题，不修复也不触发清理。读取、写入或诊断发现已登记 Pack 损坏、截断、缺失后，服务会持久封锁并在 Web 显示故障页；封锁期间只有 `getStatus` 可用，封锁页可显式“跳过”当前封锁。深度校验发现的 Pack 头/记录头 CRC、payload 或旧独立文件哈希不符另记入 `blob_integrity_incidents` 表。用户可配置 7、30、365 天自动清理，到期项会在手动扫描完成后处理。详见[运维说明](docs/operations.md)。
- **升级旧 Blob 布局**：若已有库的 `storage/version.json` 为 `3`，需先配置好 `myrepository.local.yaml` 中的 `blob_storage_path`，再执行 `npm run v3:migrate-blob-layout`。
- **导入导出 `.repo.tar` 与迁移旧 v2 数据**：旧版 v2 存储需先通过 `v3:export-legacy` 导出为 archive v2，再通过 `v3:import` 经 staging 校验后原子导入。导入时新增的 `source` 物理副本同样遵循 YAML `blob_pack`，并以导入时间写入新增 Blob 行的 `create_date`。完整线格式与迁移细节见 [docs/migration-and-archive.md](docs/migration-and-archive.md)。

## 文档导航

- [文档总览](docs/README.md) — 三分钟架构图、核心词汇、全局不变量与角色阅读指引
- [设计理念与架构](docs/design.md) — 问题边界、分层职责、核心设计原则、关键数据流与取舍
- [数据模型](docs/data-model.md) — 核心表与 Pack/偏好表结构、角色矩阵、触发器、读写模型、系统标签与 `attributes` 约定
- [后端](docs/backend.md) — Hono 运行形态、`/action` 与 `/blobs` 协议、Action 目录、SQL/FTS5 查询引擎
- [前端](docs/frontend.md) — 路由与多栏工作区、客户端缓存与门控队列、各功能域视图与本地存储边界
- [UI / UX 设计原则](docs/ui-ux.md) — 「精确 / 有趣 / 克制」交互准则、瞬时反馈规范与叙事动效边界
- [运行与数据操作](docs/operations.md) — YAML 配置、Storage v4 与多位置 Blob 布局、Pack 存储与偏好、日常备份与故障排查
- [归档与数据迁移](docs/migration-and-archive.md) — `.repo.tar` v2 线格式、导入导出管线、TagID 重写与各版本迁移矩阵
- [开发与测试](docs/development.md) — 全栈代码地图、测试分层、改动检查清单与文档维护规范
