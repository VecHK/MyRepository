# 开发与测试

[返回文档总览](./README.md)

这篇文档面向修改代码与维护文档的开发者：提供全栈代码地图、有效脚本与测试分层、常见改动的逐项检查清单，以及文档单点归口规则。数据模型见 [data-model.md](./data-model.md)，后端与前端契约分别见 [backend.md](./backend.md) 与 [frontend.md](./frontend.md)。

## 1. 全栈代码地图

```text
src/shared/                 前后端共享的纯类型与确定性领域逻辑（零 Node/DOM 依赖）
  item.ts                   ItemID/TagID、ItemView 联合、Add/Patch、DocumentTree/ItemText
  tag.ts                    Tag = TagItemView、TagSnapshot、to_tag_snapshot
  attributes.ts             Attributes / TagAttributes
  filter.ts                 FilterGroup / FilterRule 输入类型
  bulk-transform-steps.ts   批量步骤类型/校验/执行计划、标签步骤与 would-change 辅助
  book-texture.ts           v1/v2 四种图书贴图模式解析、书脊图层类型与文件 ID 收集
  quick-tags.ts             快捷标签过滤与排序规则
  repo-export.ts            归档 v3 的共享常量与线格式类型
  blob-id.ts                Blob ID 规范化、GC 保守引用与归档显式引用收集
  blob-pack.ts              Pack 固定大小/头长度常量、偏好阈值候选与默认值

src/server/                 服务端运行时与离线数据命令
  main.ts                   单端口 Hono + Node HTTP server、开发 Vite / 生产静态分流
  program-start.ts          加载 YAML、Blob 目录自检、打开存储并打印诊断摘要
  diagnosis.ts              输出存储路径与 Item/Tag 计数
  config.ts                 myrepository.local.yaml 解析与严格 Zod 校验（含 blob_pack）
  blob-store.ts             BlobStore：purpose 写入路由、旧独立文件分片写入、候选目录读取遍历、冲突检测
  blob-service.ts           BlobService：全局去重、同 Blob ID single-flight、Pack/旧文件落点、统一读取句柄、读取租约、图片源解析
  blob-health.ts            Blob/Pack 故障守卫、持久封锁标记与 getStatus 状态；静默损坏记录落入 blob_integrity_incidents
  loose-file.ts             独立文件校验、签名缓存与同内容原子修复
  pack/                     布局、租约、盘点和校验；move*.ts 延迟搬迁、bulk.ts 批量迁移、reclaim.ts 空包回收
  storage-lock.ts           fs-native-extensions 跨进程路径与根目录独占锁
  backup*.ts                在线备份门控、快照、清单、校验与离线恢复
  item-identity.ts          UUIDv4 编解码与注册、别名校验、仓库选项绑定
  repository-integrity.ts   数据库只读一致性检查
  api.ts                    Hono 路由、POST /action、Zod 校验、423 锁门控、400/409/429/500/503 映射
  api-blob-routes.ts        POST /blobs 上传、GET/HEAD /blobs/:id 与 Range 流式响应
  blob-range.ts             单段 Range 解析与强 ETag 生成
  client-static.ts          生产模式静态资源服务与 SPA fallback
  db.ts / storage.ts        DatabaseSync 连接配置、version.json 检查、Schema 初始化、事务封装
  schema.ts                 数据表、虚表、约束、索引与触发器定义
  gc/                       Blob 增量引用索引、旧独立文件与 Pack 盘点、策略、按位置清理和恢复
  migrations/               显式升级至 Schema v9，含 Item 身份、Pack 搬迁与回收状态
  storage-migration.ts      Storage v3 → v4 Blob 目录迁移实现
  tag-id-rewrite.ts         listing / queries[*].listing / steps 的结构化 TagID 重写与收集
  repo/repository.ts        V3Repository：ItemView 拼装、写入/删除、Tag 接口、锁与缩略图触发
  repo/documents.ts         文档树延迟建根、VISIBLE_ITEM_SQL、节点移动与正文乐观锁更新
  repo/filter-sql.ts        筛选器、FTS5 全文检索与批量转换递归 CTE 编译器
  blobs.ts / thumbnails.ts  SHA-256、图像尺寸探测与并发去重的缩略图任务、经 BlobService 读源与落库
  image-processing/         主进程 Conveyor/并发控制、独立图片 worker、IPC 与本地实现（源可为路径或 Buffer）
  archive/                  归档 v3/v2 读取、图与身份校验、staging 导入、旧文件池导出
  commands/                 import-repo.ts、export-legacy-v2.ts、migrate-blob-layout.ts、migrate-schema.ts、backup.ts
  utils/                    generate-image.ts 与 generate-book-texture.ts（由图片 worker 复用）
  legacy/                   仅供旧 v2 导出器、过滤 oracle 测试及旧单测复用的历史代码（不进在线运行时）

src/web/                    React SPA 前端
  app-routes.ts             URL 路由解析与构造纯函数
  App.tsx / Frame.tsx       应用外壳、多栏路由桥接与全局对话框层挂载
  content-policy.ts         nsfw / sfw / off 内容策略过滤组构造
  api/                      action.ts、action-response.ts、item-store.ts、repository-actions.ts
  workspace/                最多四栏的布局状态、拖拽调宽换位、分栏右键菜单与 sessionStorage 持久化
  views/                    Home、Viewed、RankQuery、QueryViews、Documents、Library、
                            Bookshelf、ListingBar、TagManager、BulkTransform、Import、
                            BlobClean、Preferences、RepositoryIntegrity 及侧栏
  components/               WindowDialog、LayoutDialog、OperationWindow、Menu（含 MenuSelect）、Detail、MangaViewer、
                            TagSearchPicker、Spinner、SegmentLCDProgress、TicksSlider 等
  hooks/ & utils/           通用测量/手势 hooks、框选几何、菜单定位、日期与图片加载队列

test/server/                服务端测试（test/server/v3/ 为当前核心测试集，外层含少量 legacy 对照测试）
test/web/                   前端与 shared 纯逻辑单元测试
docs/                       架构、数据模型、前后端、运维、归档迁移与开发文档
```

## 2. 脚本与测试体系

```bash
npm test                  # 单次运行全部 Vitest 测试（vitest run）
npm run test-watch        # 监听模式运行 Vitest
npm run typecheck         # 运行 tsc --noEmit 检查应用源码类型
npm run build-front       # 验证 Vite 生产前端打包
```

注意事项：

- 完整脚本见 [package.json](../package.json)。服务启动和热重载不升级旧库；用隔离副本测试 `v3:migrate-schema`，默认只查版本，`--apply` 才执行。备份流程见 [backup.md](./backup.md)。
- Vitest 配置在 [vitest.config.ts](../vitest.config.ts)（`environment: 'node'`，`pool: 'forks'`），覆盖 `test/server/**/*.test.ts` 与 `test/web/**/*.test.ts`。
- [tsconfig.json](../tsconfig.json) 的 `include` 覆盖 `src/**/*`、`vite.config.ts`、`vitest.config.ts` 及少量历史 `.js` 测试，**不覆盖 `test/**/*.test.ts`**。因此在新增或修改 `.test.ts` 时，请留心断言与参数类型准确，不要假设 `npm run typecheck` 会替测试文件报错。
- 自动化测试全部在系统临时目录中建立隔离的 SQLite 与 Blob 目录并在结束时清理，绝不读写仓库根目录下的 `./storage`。

### 测试分层速查

| 测试层 | 代表测试文件 | 主要守卫的契约 |
|---|---|---|
| Schema、身份与完整性 | `test/server/v3/schema-migration.test.ts`、`item-identity-schema.test.ts`、`item-identity.test.ts`、`repository-integrity.test.ts` | 迁移至 v9、自增编号、UUID、别名与系统对象保护、只读检查。 |
| 存储独占与备份 | `storage-lock.test.ts`、`backup.test.ts`、`backup-online.test.ts` | 路径与 Blob 根互斥、快照校验、恢复和在线写入门控。 |
| Pack 搬迁与回收 | `pack-layout.test.ts`、`pack-move.test.ts`、`bulk-pack.test.ts`、`pack-reclaim.test.ts` | 区间覆盖、搬迁预算、批量范围、租约和整包删除日志恢复。 |
| 文档库与全文检索 | `test/server/v3/documents.test.ts`、`test/web/documents.test.ts` | 隐藏文档根保护、节点移动防环、`409` 正文乐观锁、FTS5 `trigram` 索引与前端草稿协调。 |
| Blob 多位置、Pack 与偏好 | `test/server/v3/blob-storage.test.ts`、`pack-config.test.ts`、`blob-pack.test.ts`、`test/web/preferences.test.ts`、`test/web/blob-pack-ui.test.ts`、`storage-migration.test.ts`、`program-start.test.ts` | YAML 严格校验（含 `blob_pack`）、`purpose` 路由、全局去重与阈值、512 MiB Pack 写入/Range/读取租约/待回收、轻量盘点与深度校验、偏好页与深度校验 UI、启动冲突硬失败、Storage `v3 → v4`。 |
| Blob 故障与降级 | `blob-blockade.test.ts`、`loose-recovery.test.ts`、`thumbnail-recovery.test.ts`、`blob-gc.test.ts`、`test/web/blob-blocked-view.test.ts` | Pack 全局封锁和校验解锁、独立文件隔离和修复、缩略图失败重试与已提交写入保护。 |
| Blob Range 与静态服务 | `test/server/v3/blob-range*.test.ts`、`client-static.test.ts` | 单段 `Range` `206`/`416`、`If-Range`、`HEAD`、静态资源防护与 SPA 回退。 |
| API、排序与过滤编译器 | `test/server/v3/server-api.test.ts`、`add-item-with-dates-batching.test.ts`、`item-batching.test.ts`、`file-id2blob.test.ts`、`listing-sort.test.ts`、`filter-sql.test.ts` | Action 输入校验、批量创建与本地直读的并发上限和逐项结果、`423` 锁门控、keyset 日期/NULL 游标、SQL 过滤与旧 oracle 一致性。 |
| 批量步骤、表达式与导入并发 | `test/web/bulk-transform.test.ts`、`bulk-transform-steps.test.ts`、`bulk-step-editor.test.ts`、`bulk-transform-scan.test.ts`、`import-option-data.test.ts`、`import-upload.test.ts` | 有序字段/标签步骤、`$item` 克隆、同步与返回值校验、表达式错误定位、客户端计划、导入选项格式与上传并发/失败清理。 |
| 图片 worker、队列与并发 | `test/server/image-processing/*.test.ts`、`test/server/v3/image-worker.integration.test.ts`、`image-errors-api.test.ts` | 独立子进程握手与崩溃重启、Conveyor 溢出与单次重试、`C` 升降冷却策略、每管线 Sharp 计数、`429`/`503` 映射与落库一致性。 |
| 归档与贴图引用 | `test/server/v3/archive-import.test.ts`、`export-legacy-v2.test.ts`、`test/web/repo-export-roundtrip.test.ts` | 归档 v3 往返、v2 兼容、身份冲突、staging 回滚与引用重写。 |
| 前端数据层与多栏工作区 | `test/web/item-store.test.ts`、`workspace.test.ts`、`query-views.test.ts`、`app-routes.test.ts` | `ItemCache` 读写竞态与 `rebasePatch`、分栏布局增删换位、`repository-options` 读写与懒迁移。 |
| 前端交互、阅读器与书架 | `test/web/marquee-selection.test.ts`、`spine-design.test.ts`、`spine-library.test.ts`、`rack-book-binding.test.ts`、`page-turn*.test.ts`、`window-dialog.test.ts`、`layout-dialog.test.ts`、`layout-dialog-position.test.ts`、`operation-window.test.ts` | 网格/白板框选几何、自定义书脊复制与装订判定、卷曲翻页布局、模态对话框队列、浮层显示规则与操作栏、操作窗口内容与菜单交互。 |
| 自动化测试外的手工验证 | 真实副本演练 / 浏览器实测 | 完整服务启停、备份副本上的 CLI 迁移检查（`--help` / `--json`）、视觉动效与触控手势核验。 |

## 3. 分场景改动检查清单

### 3.1 修改 SQLite Schema 或数据模型

1. 更新 [src/server/schema.ts](../src/server/schema.ts)（Pack/偏好相关在 [src/server/pack/schema.ts](../src/server/pack/schema.ts)）的表、`CHECK`、索引或触发器，并递增 `V3_SCHEMA_VERSION`。
2. 在 `src/server/migrations/` 提供从旧 `user_version` 原地升级的事务函数并在 [db.ts](../src/server/db.ts) 的 `initialize_v3_database` 接入（迁移末尾必须执行 `foreign_key_check` 与 `integrity_check`，必要时执行 FTS `integrity-check`）；同时在 `ensure_schema_objects` 补齐必需表清单。
3. 同步 [src/shared/item.ts](../src/shared/item.ts) 等共享类型；在联合类型 `ItemView` 上读取标签一律使用 `item_tag_ids(item)`。
4. 检查 `V3Repository` 的增删改查、`VISIBLE_ITEM_SQL` 可见性、删除前显式清理 `item_tags` 以及系统保留对象保护。
5. 补齐 `test/server/v3/` 的新库与旧库升级测试，同步更新 [data-model.md](./data-model.md) 与 [migration-and-archive.md](./migration-and-archive.md)。

### 3.2 修改 Blob 配置或物理存储布局

1. 配置项与校验规则统一收敛在 [src/server/config.ts](../src/server/config.ts) 与 [src/shared/blob-pack.ts](../src/shared/blob-pack.ts)；保持 `source` 内置不可重配、`purpose` 满足 `^[a-z0-9_-]+$`、`blob_pack` 严格校验。
2. 所有 Blob 读写必须经过 `BlobService`（[src/server/blob-service.ts](../src/server/blob-service.ts)），旧独立文件物理写入由其调用 `BlobStore`（[src/server/blob-store.ts](../src/server/blob-store.ts)），Pack 写入/读取由 `pack/store.ts` 负责；切勿在业务代码中硬编码拼接 `<storage_path>/blobs` 或直接打开 Pack/旧文件。
3. 保持全局去重与同 Blob ID single-flight；有 Pack 条目时先做结构校验，已登记 Pack 故障立即持久封锁且不回退；只有没有 Pack 条目时才按旧文件位置 → `source` 解析。同时保持启动时“自定义 `location` 与默认子目录并存即硬失败”的保护。
4. Pack 以数据库布局为准：`[4096, 512 MiB)` 必须由存活记录、待回收段和可重用段无重叠地完整覆盖。保持逐包锁、读取租约、迁移预算和 `.pack.deleting` 删除日志的恢复语义。格式或表结构变化时更新对应版本及迁移。
5. 若目录分片规则变化，递增 `V3_STORAGE_VERSION` 并提供显式迁移命令，同步更新 [operations.md](./operations.md) 与 [migration-and-archive.md](./migration-and-archive.md)。Pack 与旧独立文件都位于各 purpose 根目录，备份/恢复文档必须包含 `.packs/` 且与 SQLite 成组。

### 3.3 新增或修改 HTTP Action

1. 在 [src/server/api.ts](../src/server/api.ts) 定义严格 Zod schema（`z.strictObject`），明确该 Action 在 `LOCK_ALLOWED_ACTIONS` 中的持锁放行策略与冲突状态码（`400` vs `409`）。
2. 在 `V3Repository` 的事务边界内实现领域校验与时间戳维护，不要依赖前端传参保证不变量。
3. 在 [src/web/api/repository-actions.ts](../src/web/api/repository-actions.ts) 检查该 Action 属于只读集合 `reads` 还是写操作，并配置正确的 `ItemCache` 更新与 `invalidate('items' | 'tags' | 'tree' | 'relations')` 失效域。
4. 在 `server-api.test.ts`（及必要时的 `item-store.test.ts`）补充正反向单测，更新 [backend.md](./backend.md) 的 Action 速查表。

### 3.4 新增或修改 SQL 筛选规则（`FilterRule`）

1. 在 [src/shared/filter.ts](../src/shared/filter.ts) 补充规则输入类型，在 [src/server/repo/filter-sql.ts](../src/server/repo/filter-sql.ts) 编写纯参数化 SQL（严禁拼接用户输入字符串）。
2. 注意 SQLite 三值逻辑：确保经过 `as_boolean(..., rule.invert)` 后对缺失字段或 `NULL` 值产出确定的 `0`/`1` 结果，保持组内短路折叠语义不变。
3. 在 `test/server/v3/filter-sql.test.ts` 补充正常、空值、`invert` 与组合逻辑测试，同步更新 [backend.md](./backend.md) 第 4 节规则表。

### 3.5 新增或修改前端页面、工作区与领域 `attributes`

1. 新路由先在 [src/web/app-routes.ts](../src/web/app-routes.ts) 定义解析与构造纯函数，再接入 [Frame.tsx](../src/web/Frame.tsx) 与多栏工作区（考虑分栏开启、单例限制与目标删除后的回退路由）。
2. 弹窗提示/确认/输入统一调用 `appAlert` / `appConfirm` / `appPrompt`（[WindowDialog](../src/web/components/WindowDialog)），删除确认、重命名确认等小浮层使用 [LayoutDialog](../src/web/components/LayoutDialog) 的 `showRule` 与 `actions` 表达位置和操作栏；下拉与右键菜单复用 [Menu](../src/web/components/Menu)，不使用原生 `window.alert/confirm/prompt`。
3. 若新增跨栏共享的界面偏好，评估放入 `repository-options` 单例还是带版本号的 `localStorage`/`sessionStorage`，并在 [data-model.md](./data-model.md) 第 6 节与 [frontend.md](./frontend.md) 第 4.2 节同步记录。
4. 涉及交互反馈、过渡样式或音效时，对照 [ui-ux.md](./ui-ux.md) 的「精确 / 有趣 / 克制」准则：常规状态一律瞬时切换，不引入第三方动画库，破例保留的叙事动效必须兼容 `prefers-reduced-motion: reduce`。

### 3.6 修改归档格式或 ID 重写规则

1. 若 `attributes` 新增了对 `BlobID` 或 `TagID` 的内嵌引用，必须同步更新前端导出文件收集、后端导入重写（如 [archive/book-texture.ts](../src/server/archive/book-texture.ts)）以及 [tag-id-rewrite.ts](../src/server/tag-id-rewrite.ts) 的收集与重写路径。
2. 保持归档导入的 staging 隔离、完整性检查与悬空旧 `TagID` 避让不退化，补充 `archive-import.test.ts` 单测并更新 [migration-and-archive.md](./migration-and-archive.md)。

## 4. 文档单点归口规则

为防止同一事实在多处复制后漂移，每类知识只在一个权威文档展开，其余文档用简短摘要加相对链接引用：

| 主题领域 | 唯一权威文档 |
|---|---|
| 三分钟全局架构图、核心词汇与导航 | [docs/README.md](./README.md) |
| 设计背景、分层职责、核心取舍与演进边界 | [docs/design.md](./design.md) |
| SQLite 表结构、Pack/偏好状态、约束/触发器、`ItemView`/写入契约、系统保留标签与标准 `attributes` | [docs/data-model.md](./data-model.md) |
| Hono 启动链路、`/action` 与 `/blobs` 协议、Action 目录、可见性规则与 SQL/FTS5 编译、Pack 读写与校验 | [docs/backend.md](./backend.md) |
| 路由与多栏工作区、各业务视图职责（含 `/preferences` 与 `/blobs-clean`）、客户端 `ItemCache`/`RepositoryGate` 与浏览器存储边界 | [docs/frontend.md](./frontend.md) |
| 「精确 / 有趣 / 克制」交互准则、瞬时反馈要求、叙事动效与声音边界 | [docs/ui-ux.md](./ui-ux.md) |
| YAML、Storage v4 多盘布局、存储锁、Pack 迁移与回收、故障排查 | [docs/operations.md](./operations.md) |
| 整库备份、校验和离线恢复 | [docs/backup.md](./backup.md) |
| `.repo.tar` v3/v2 线格式、staging 导入、身份映射与版本迁移 | [docs/migration-and-archive.md](./migration-and-archive.md) |
| 全栈代码地图、脚本与测试分层、改动检查清单与文档规范 | [docs/development.md](./development.md) |

书写约定：

- 仓库内部 Markdown 链接指向真实存在的相对文件路径，**不附带容易随代码编辑过期的源码行号**。
- 只把已落地的当前实现写入规范正文；未实现项统一收敛在 [design.md](./design.md) 第 6 节或 [operations.md](./operations.md) 的运维边界中。
- 架构与数据流示意图保持纯文本 ASCII 框线图，确保在终端、IDE 与网页预览下均清晰可读。

## 5. 提交前验证清单

```bash
npm run typecheck
npm test
npm run build-front
git diff --check
```

若改动涉及离线 CLI，额外执行 `--help` 冒烟验证（`npm run v3:import -- --help`、`npm run v3:export-legacy -- --help`、`npm run v3:migrate-blob-layout -- --help`），并核查所有新增或调整的文档相对链接有效可达。
