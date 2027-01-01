# 后端

[返回文档总览](./README.md)

这篇文档说明 `src/server/` 的运行形态、HTTP 接口契约、SQL/FTS5 查询编译与写入事务。表结构与领域 `attributes` 见 [data-model.md](./data-model.md)，架构取舍见 [design.md](./design.md)，前端调用与缓存编排见 [frontend.md](./frontend.md)，归档导入导出与版本迁移细节见 [migration-and-archive.md](./migration-and-archive.md)。

## 1. 运行形态与模块地图

服务端是单端口的 Hono 应用（基于 `@hono/node-server` 的 `getRequestListener` 挂载在原生 Node `http.Server` 上）。开发模式下 `/action` 与 `/blobs` 由 Hono 处理，其余请求交给同一 HTTP server 上的 Vite middleware（共享 HMR 连接）；生产模式下静态资源与 SPA fallback 也由 Hono 托管。当前数据库通过 Node 内置 `node:sqlite` 的 `DatabaseSync` 在主线程同步执行；`V3Repository` 方法保持 `async` 签名以备后续演进。`src/server/legacy/` 仅保留给离线旧存储导出器与过滤对照测试，不进入在线运行路径。

| 模块路径 | 职责 |
|---|---|
| [main.ts](../src/server/main.ts) | 创建 Node HTTP server；分流 API/Blob 与页面请求；挂载 Vite（开发）或静态中间件（生产）；处理 `SIGINT`/`SIGTERM` 优雅关闭。 |
| [program-start.ts](../src/server/program-start.ts) / [diagnosis.ts](../src/server/diagnosis.ts) | 加载 YAML、执行 Blob 目录冲突自检、打开 `V3Repository` 并打印启动摘要。 |
| [config.ts](../src/server/config.ts) | 解析并严格校验 `myrepository.local.yaml`（含可选 `blob_pack.purposes`），将相对路径规范化为绝对路径。 |
| [blob-store.ts](../src/server/blob-store.ts) | 管理 `purpose` 到物理目录的写入路由、旧独立文件的哈希分片写入、跨候选目录读取遍历及启动冲突检查；Pack 容器由 `BlobService`/`pack/` 处理。 |
| [blob-service.ts](../src/server/blob-service.ts) | `BlobService`：统一 Blob 读写入口；写入前全局去重与同 Blob ID single-flight，按条件选择 Pack 或旧独立文件并登记 `blobs`；统一读取句柄与 Pack 读取租约；为图片服务返回路径或 Buffer。 |
| [pack/](../src/server/pack) | `store.ts` 与 `layout.ts` 管理布局、写入和租约；`move*.ts` 负责延迟搬迁及恢复，`bulk.ts` 负责批量迁入，`reclaim.ts` 回收空包，`scan.ts` / `verify.ts` 分别盘点与深度校验。 |
| [storage-lock.ts](../src/server/storage-lock.ts) / [backup.ts](../src/server/backup.ts) | 存储路径及 Blob 根跨进程独占；在线备份请求门控。 |
| [item-identity.ts](../src/server/item-identity.ts) / [repository-integrity.ts](../src/server/repository-integrity.ts) | UUID 转换、别名和选项单例绑定；数据库只读完整性检查。 |
| [api.ts](../src/server/api.ts) | Hono 应用入口、CORS、`POST /action` 分发、Zod 输入校验、仓库锁/Blob 封锁门控、`getStatus` 与错误状态码映射。 |
| [api-blob-routes.ts](../src/server/api-blob-routes.ts) / [blob-range.ts](../src/server/blob-range.ts) | `POST /blobs` 上传、`GET/HEAD /blobs/:id` 下载（经统一 Blob 读取句柄）、单段 `Range` 解析（`206`/`416`）与强 `ETag`。 |
| [client-static.ts](../src/server/client-static.ts) | 生产模式静态资源托管、路径穿越防护、缓存头与 `build/index.html` SPA 回退。 |
| [db.ts](../src/server/db.ts) / [storage.ts](../src/server/storage.ts) / [schema.ts](../src/server/schema.ts) | 打开 `DatabaseSync`、配置 PRAGMA、注册 `mr_uuid_v4()`、检查 Storage v4、初始化或升级 SQLite Schema v9。 |
| [migrations/](../src/server/migrations) | 逐级升级旧库；v8→v9 重建 `items`、保留数字 ID、补齐 UUID 与系统别名，并增加 Pack 搬迁和整包删除日志。 |
| [blob-health.ts](../src/server/blob-health.ts) / [blob-integrity-schema.ts](../src/server/blob-integrity-schema.ts) | Blob/Pack 故障守卫、持久封锁标记、`getStatus` 状态与静默损坏事件落库。 |
| [tag-id-rewrite.ts](../src/server/tag-id-rewrite.ts) | 收集并结构化重写 `listing`、`queries[*].listing` 与 `steps` 中内嵌的 TagID 及快照字段。 |
| [repo/repository.ts](../src/server/repo/repository.ts) | `V3Repository`：组装 `ItemView`、事务写入与删除、标签接口、进程内锁与缩略图触发。 |
| [repo/documents.ts](../src/server/repo/documents.ts) | 文档树延迟建根（`sys/document/root`）、`VISIBLE_ITEM_SQL`、目录移动与正文乐观锁读写。 |
| [repo/filter-sql.ts](../src/server/repo/filter-sql.ts) | `FilterGroup` / `FilterRule` 参数化 SQL 编译器、FTS5 全文检索与递归 CTE 批量转换谓词。 |
| [blobs.ts](../src/server/blobs.ts) / [thumbnails.ts](../src/server/thumbnails.ts) | SHA-256 与图片探测；按数据库、图片 ID、源 Blob 和尺寸合并缩略图任务，管理失败重试与 AVIF 落库。 |
| [image-processing/](../src/server/image-processing) | 主进程图片队列、Conveyor 重试、Sharp 并发控制、独立 Node worker 子进程、IPC 协议与本地/显式注入实现；转换源可为路径或 Buffer。 |
| [utils/generate-image.ts](../src/server/utils/generate-image.ts) / [utils/generate-book-texture.ts](../src/server/utils/generate-book-texture.ts) | 图像缩放与图书封面/书脊贴图裁切生成工具；由图片 worker（测试中由显式本地实现）复用，在线 server 不直接调用。 |
| [archive/](../src/server/archive) / [storage-migration.ts](../src/server/storage-migration.ts) / [commands/](../src/server/commands) | `.repo.tar` 解析校验与原子导入（新增 `source` 副本遵循 `blob_pack` 配置）、旧 v2 导出、Storage `v3 → v4` Blob 布局迁移及对应 CLI。 |

## 2. 启动链路与请求分发

1. `main.ts` 创建图片队列，`programStart` 解析 YAML 并检查路径。打开仓库前用 `fs-native-extensions` 独占存储路径和已有根，创建新根后补锁。新库初始化为 Storage v4、SQLite Schema v9；旧 Schema 拒绝启动，须停服后显式升级。关闭仓库或打开失败时释放文件锁。它与 `/action` 的批量锁不同。
2. 启动图片 worker（完成配置握手），随后启动 GC，再由 `diagnosis()` 打印存储路径、存储版本及当前 Item / Tag 统计数。首次 worker 启动失败会中止服务启动，不回退到主进程 Sharp。
3. 挂载 Hono 的 `/action`、`/blobs` 和本机 CLI 专用 `POST /backup`。正常启动时恢复空包删除日志、待回收段、迁移与独立文件清理，后台只续办延迟打包，不自动扫描。持久封锁期间仍提供状态与静态页面。关闭时等候备份结束再释放仓库。

## 3. HTTP 协议

### 3.1 `POST /action` 与错误码

请求体固定为 JSON 对象 `{ "action": "<ActionName>", "payload": ... }`：

- **`200 OK`**：直接返回对应 Action 的 JSON 结果（不额外包裹 `{ data }` 信封）。Item 上的日期字段序列化为 ISO 字符串，前端在 `requestAction()` 边界还原为 `Date`。
- **`400 Bad Request`**：请求体非合法 JSON 对象、缺失或未知 `action`、Zod 校验失败（格式化首条问题为 `<path>: <message>`）以及常规仓库领域校验错误，返回 `{ "message": "…" }`。
- **`409 Conflict`**：携带 `status = 409` 的并发冲突错误（例如 `updateItemText` 的 `revision` 与数据库当前版本不一致且正文不同），返回 `{ "message": "文档已在其他窗口修改" }`。
- **`423 Locked`**：批量锁期间仅放行 `updateInLock`、`migrateBulkPackInLock`、`unlock`、`getItems`、`getStatus`。在线备份有独立白名单，拒绝新写入、上传和可能修改仓库的查询，允许部分只读请求并暂停生成新缩略图。
- **`429 Too Many Requests`**：读取型图片 Action（如会懒生成缩略图的 `getItem` / 列表）或尚无数据库写入的 `generateBookTexture` 遇到图片队列 waiting 已满（`IMAGE_QUEUE_MAX_WAITING = 1024`）时，返回 `{ "message": "…" }` 与 `Retry-After: 1`。等待上限不随 Sharp 并发或 `capacity` 改变。
- **`503 Service Unavailable`**：图片服务不可用或重试后仍退出；另一类是已登记 Pack 故障触发的持久封锁，返回 `{ code: 'blob_storage_blocked', message, fault }`。封锁期间 `/blobs` 全部拒绝，`/action` 仅放行 `getStatus` 和用于收尾的 `unlock`。
- **缩略图降级**：普通读源、转换或派生写入失败记录警告，返回 `cover: null`，同一源和规格 30 秒后可重试。队列满、worker 不可用和 Pack 封锁仍向读取请求传播。`addItem`、`addItemWithDates`、`setItemViewed` 等已提交写入不因封面失败变为可重试错误：仍返回 `200` 及 Item 身份；若触发封锁，后续请求照常受限。
- **`500 Internal Server Error`**：路由外未捕获的服务端异常由 `app.onError` 记录错误日志并返回 `{ "message": "…" }`。

**Blob 存储封锁与 `getStatus`**

- 故障守卫由 `BlobHealth` 在仓库进程内共享；首次检测到 Pack 故障时同步写入 `<storage_path>/.myrepository-blob-block.json`（原子 rename + fsync），并在终端打印详细故障。封锁不依赖 SQLite 事务，不能随业务事务回滚；服务进程不退出，HTTP 仍提供静态页面与 `getStatus`。
- 封锁期间由 `/action` 与 `/blobs` 路由在入口拒绝其他请求，`getItems`、`getServerStatus` 等也不会执行。`getStatus` 接受可选 `{ skip_blocked: true }`：清除当前封锁标记、保留静默损坏记录并返回最新状态；删除标记失败则保持封锁并返回错误。跳过不会清除已知损坏 Pack 的隔离身份，再访问仍会立即重新封锁。
- 结构故障（缺失、截断、不可读、Pack 头/记录头/布局异常）只进入封锁状态与终端/`fault`；内容不符（Pack 头 CRC、记录头 CRC、payload SHA-256、旧独立文件 SHA-256）另写入 `blob_integrity_incidents`。成功深度校验将对应未解决记录标为已解决；已知损坏 Pack 被跳过后只有完整深度校验通过才能重新正常访问。
- `getStatus` 返回 `{ blocked, fault, active_pack_incidents, recent_integrity_incidents, persistence_error }`。`fault` 含时间、操作、类别、Pack/Blob ID、purpose、路径、消息与底层原因；前端封锁页据此展示详情并提供“跳过本次封锁并进入”。

### 3.2 Action 目录与可见性规则

权威输入 Schema 见 [src/server/api.ts](../src/server/api.ts)。在查阅各读取接口前，先注意**系统对象的可见性边界**：

- `VISIBLE_ITEM_SQL` 定义为 `(items.role <> 'dir' OR items.parent_id IS NOT NULL)`，用于隐藏唯一的顶层文档根目录。
- `listingItemAdvanced` 与 `listingItemAdvancedIds` 同时排除 `role = 'tag'` 与顶层隐藏文档根 `dir`。
- `filterList` 按传入 `ids` 过滤时同样应用 `VISIBLE_ITEM_SQL`（保留传入顺序与重复项）。
- `getItem` 与 `getItems` 按主键直读，可读取任意角色（含 `tag` 及顶层文档根 `dir`）。
- `getServerStatus` 返回 `{ item_count, tag_count }`：其中 `item_count` 统计 `role <> 'tag'` 的全部行（文档树初始化后包含那 1 行顶层根 `dir`），`tag_count` 统计 `role = 'tag'` 的全部行（包含系统保留标签）。
- 封锁期间 `getServerStatus` 返回 503；`getStatus` 不读取 Pack。

**Item、列表与锁**

| Action | Payload → 返回值 | 关键语义 |
|---|---|---|
| `getItem` | `{ item_id }` → `ItemView` | 读取单个内容 Item 或 Tag Item；不存在抛 400。 |
| `getItemByAlias` / `getItemByGlobalId` | `{ alias }` / `{ global_id }` → `ItemView \| null` | 按唯一别名或 UUIDv4 精确读取任意角色，格式错误返回 400，未命中返回 `null`。 |
| `ensureRepositoryOptionsAlias` | `{ item_id }` → `ItemView` | 仅为已确认的仓库选项单例绑定 `sys/repository/options`，不允许任意指定系统别名。 |
| `getItems` | `ItemID[]` → `ItemView[]` | 按请求数组顺序（含重复 ID）返回；一次最多 1,000,000 个 ID，超过返回 400；内部以 16,384 个 ID 为一片分别查询并构造视图，再按请求顺序合并；持锁期间仍允许调用。 |
| `filterList` | `{ ids, filter_groups }` → `ItemView[]` | 用同一套 SQL 编译器过滤给定 `ids`，排除隐藏文档根，保留原顺序与重复项。 |
| `listingItemAdvanced` | `{ sort_by?, after_id?, desc?, limit, filter_groups }` → `ItemView[]` | 主列表查询；排除 `tag` 与隐藏文档根；keyset 分页，`limit = 0` 表示不限条数。 |
| `listingItemAdvancedIds` | 同上 + `steps?` → `ItemID[]` | 仅返回 ID；传入纯标签 `steps` 时额外筛选“执行批量标签步骤后实际会改变”的条目。含字段修改或 JS 表达式的步骤由浏览器计算，服务端会拒绝这类 `steps`。 |
| `addItem` | `ItemAddInput` → `ItemView` | 按 `role` 分支严格校验并在事务内创建（详见 [data-model.md](./data-model.md)）。 |
| `addItemWithDates` | `ItemAddWithDatesInput` → `ItemView` | 迁移专用创建：与 `addItem` 相同的 role 校验，但必填 `create_date`、`update_date` 和可空的 `release_date`（带时区的 ISO 8601）；三个时间按毫秒原值写入，不校正先后顺序。挂载子项或创建文档时不改写已有子项/父目录的 `update_date`；普通 `addItem` 仍自动写入当前时间。 |
| `addItemWithDatesBatching` | `ItemAddWithDatesInput[]` → `Array<{ ok: true, id } \| { ok: false, status, message }>` | 一次提交 1–64 条互相独立的 dated Item 创建；数组先整体做 Schema 校验，再以最多 `min(项数, availableParallelism)` 的并发调用与单条接口相同的创建流程。结果与输入下标一一对应，但执行顺序不保证；某项领域错误不影响其他项。 |
| `FileID2Blob` | `Array<{ file_id, path }>` → `Array<{ result: 'done', file_id, path, blob } \| { result: 'failure', cause }>` | 一次性本地迁移入口：读取 1–64 个调用方给出的本机绝对路径，流式计算 SHA-256、读取图片元数据并导入 Blob 池，结果与输入顺序一致，成功项的 `blob` 与 `/blobs` 响应结构一致。路径读取失败只影响对应结果槽；该接口会读取本机任意可读路径，只应在受信任的本地网络迁移期间启用并在迁移后关闭。 |
| `updateItem` | `{ id, data: ItemPatch }` → `{ message: 'done' }` | 更新允许字段（含 `kind`，但只能设置合法小写 slug 且仅限 `entity`）并刷新 `update_date`；禁止修改隐藏文档根或给 Tag 传 `tags`/`children`。Tag 的 `attributes` 不能经此接口修改，必须使用 `updateTag`。 |
| `setItemViewed` | `{ item_id, viewed: boolean, viewed_at?: number }` → `ItemView` | `true` 为任意 `entity` 写入 `attributes.viewed_at`：显式 `viewed_at` 必须是合法的毫秒整数，省略则使用服务器当前时间；`false` 移除该属性。不再要求 entity 有子项。事务内同时刷新 `update_date`；`false` 不接受 `viewed_at`。 |
| `updateInLock` | `{ id, data: ItemPatch }` → `{ message: 'done' }` | 仅在已 `lock` 时可用；语义同 `updateItem`（含 `kind` 限制）但**不刷新 `update_date`**。 |
| `removeItemTagsWithoutUpdateDate` | `{ id, tag_ids: TagID[] }` → `{ message: 'done' }` | 在一个事务内只删除指定 Tag 与 Item 的关联，不删除 Tag 自身，保留其余标签及其顺序；不修改任何 `update_date`。无需先 `lock`，但仍在普通锁门控下：仓库被锁定时返回 `423`。不存在的标签或已不存在的关联按无操作处理，可安全重试；标签 `reference_count` 由触发器维护。 |
| `deleteItem` | `ItemID` → `{ message: 'done' }` | 仅可删除无父且无子的内容 Item，或删除非保留 Tag。 |
| `deleteItemRecursive` | `ItemID` → `{ message: 'done', deleted_ids }` | 自底向上递归删除顶层内容树或任意非根文档子树；对 Tag 返回 `[id]`。 |
| `lock` / `unlock` | 无 → `{ message: 'done' }` | 进程内内存布尔锁；重复 `lock` 或未锁时 `unlock` 均返回 400。 |

**文档库与正文**

| Action | Payload → 返回值 | 关键语义 |
|---|---|---|
| `getDocumentTree` | `{}`（可选）→ `{ root_id, nodes }` | 按 `sys/document/root` 别名找根，兼容顶层 `dir`，按需创建并维护同名旧标签；返回子孙目录和文档元数据。 |
| `moveDocumentNode` | `{ item_id, parent_id }` → `ItemView` | 校验目标 `dir` 存在且不移动到自身或子孙目录，追加到目标末尾并更新新旧父目录时间戳。 |
| `getItemText` | `{ item_id }` → `{ content, revision }` | 读取 `role='doc'` 的纯文本正文与当前乐观锁版本号。 |
| `updateItemText` | `{ item_id, content, revision }` → `{ revision }` | 禁止包含 `\0`；相同正文重试幂等放行，版本不一致返回 `409`，成功则写入新 UUID 并刷新索引。 |

**Tag 与工具**

| Action | Payload → 返回值 | 关键语义 |
|---|---|---|
| `newTag` | `{ title, alias?, attributes? }` → `TagItemView` | 强制 `reference_count: 0`；`attributes` 只接受 `quick_tag_order` 和 `tag_color`。 |
| `getTag` | `{ tag_id }` → `TagItemView` | 不存在或目标非 `tag` 时报错。 |
| `getTagByName` | `string` → `TagItemView \| null` | 按 `name_key`（`toLowerCase()`）走唯一索引等值查找。 |
| `getTagIfNoexistsWillCreateIt` | `string` → `TagItemView` | 按名称查找，不存在则创建。 |
| `tagnameHasDuplicate` | `string[]` → `boolean[]` | 批量判断每个名称（忽略大小写）是否已存在。 |
| `updateTag` | `{ id, data: { title?, alias?, attributes? } }` → `{ message: 'done' }` | 保护 `sys/document/root`；属性按字段更新，仅允许 `quick_tag_order` / `tag_color`，`null` 删除，不能写 `reference_count`。 |
| `deleteTag` | `{ tag_id }` → `{ message: 'done' }` | 刷新受影响内容 Item 的 `update_date`，显式删 `item_tags` 后删 Tag 行。 |
| `searchTag` | `string` → `TagItemView[]` | 按 `instr(name_key, ?)` 子串匹配，最多返回 30 条。 |
| `searchTagPage` | `{ query?, offset?, limit? }` → `{ tags, has_more }` | 大小写不敏感子串过滤，按 `zh-u-kn-true` 自然排序，`limit` 上限 100。 |
| `getQuickTags` | 无 → `TagItemView[]` | 返回按 `quick_tag_order` 排序的快捷标签列表。 |
| `getServerStatus` | 无 → `{ tag_count, item_count }` | 返回非 `tag` 行总数与 `tag` 行总数。 |
| `getStatus` | `{ skip_blocked?: boolean }` 可省略 → `BlobStorageStatus` | 返回封锁状态、故障、已知损坏 Pack 数和最近损坏记录；可显式跳过当前封锁。 |
| `checkRepositoryIntegrity` | 无 / `{}` → `{ checked_items, issue_count, sections }` | 只读快照核查 SQLite 和外键、树、标签计数、系统别名、文档、FTS 成员、Blob 引用。每类最多返回 100 个样例，不扫描物理文件或修复。 |
| `generateBookTexture` | `{ mode, direction, sources, crop? }` → 生成结果 | `mode` 支持 `'complete' \| 'spine-no-back' \| 'custom-spine' \| 'no-spine'`；校验源 `file_id`（即 `blob_id`），将裁切生成的贴图与缩略图按 `purpose='derived'` 经 `BlobService` 写入 Blob 池（`derived` 启用 Pack 且满足条件时新副本可进入 Pack）并回填新 `blob_id`，不创建 Item。 |

`addItemWithDatesBatching` 只批量执行 `addItemWithDates`，不是任意 `requestAction` 的通用批量入口。每项仍是独立事务与独立缩略图任务，整批不原子；某项运行期失败会在对应结果槽返回错误，其余项继续提交。构造父项时引用的子项 ID 必须已经存在，因此父子层级必须分成不同批次。数组为空、超过 64 项或任意一项不满足输入 Schema 时整个请求返回 `400`，且不会创建任何 Item；仓库锁定状态沿用 `/action` 的统一门控返回 `423`。接口不保存幂等键，响应丢失时不能直接把整批自动重试当作无副作用操作。

`FileID2Blob` 是给一次性迁移使用的本地信任边界接口：不复制源文件所有权，v3 以只读方式流式计算源文件 SHA-256，确认读取前后文件未变化，再经与上传相同的 `BlobService.write_staged_file` 流程写入 Blob 池——已有任意可读副本时全局复用；满足 `blob_pack` 条件时新副本可进入 Pack，否则走硬链接/临时文件原子发布旧独立文件（若源与目标在同一文件系统优先硬链接，否则流式复制）。图片 MIME 与宽高由内容探测得到，不依赖数值型或无语义的 `file_id` 扩展名；Pack 分支在复制时再次校验源文件长度与 SHA-256，loose 分支在持有 Blob single-flight 锁后、发布前也重新校验长度、尾字节与 SHA-256，源文件在等待锁期间变化不会提交错误记录。源文件保留，迁移按源文件在导入期间及之后不再修改的前提设计；同一文件系统上的硬链接会让后续原地修改源文件直接影响 Blob 内容。输入数组为空、超过 64 项或结构不合法时返回 `400`；路径不存在、非普通文件、非绝对路径等作为逐项 `failure` 返回，不阻止同批其他文件（迁移端会因任一失败主动停机）。

所有角色的 `ItemView` 都含 `global_id` 和 `alias`。创建时不接受客户端指定数字 ID 或 UUID；创建和更新可传普通 `alias`，更新时省略保持原值，`null` 清除。格式与系统保护见[数据模型](./data-model.md)。

### 3.3 `/blobs` 上传与断点续传

- **`POST /blobs`**：`multipart/form-data` 传 `file` 和可选 `purpose`（默认 `source`）。拒绝空文件和非法用途。formidable 流式计算 SHA-256、写独立临时目录并核对大小，图片优先按内容探测 MIME 与尺寸。`BlobService.write_staged_file` 按 Blob ID 串行去重，补登记或补齐尺寸。若命中损坏的独立副本，可用相同内容在原位置原子替换，发布前后校验，不改写旧 inode。新副本按用途、阈值和布局写 Pack 或独立文件；碎片化时可先同步独立文件，再持久登记延迟任务。Pack I/O 失败不会静默回退。
- **`GET /blobs/:id` 与 `HEAD /blobs/:id`**：接受 `$blob_<hash>` 和历史裸哈希，兼容 URL 编码的 `$`。先获取 Pack 记录租约并校验头、CRC 和范围；已登记 Pack 故障封锁并返回 `503`。无 Pack 条目时先查非 `source`，最后查 `source`。独立文件检查大小、可读性和文件身份，缓存签名变化时复核 SHA-256；跳过已知损坏路径并尝试其他副本。无健康副本且有损坏或不可读位置时返回 `500`，单纯缺失返回 `404`。响应含 `Accept-Ranges: bytes`、强 `ETag`、`Cache-Control: public, max-age=31536000, immutable` 和 `Content-Type`。对外 ID 带 `$blob_` 前缀。

- **单段 `Range` 支持**：支持 `bytes=start-end`、`bytes=start-`、`bytes=-suffix`。合法范围通过读取句柄的 `create_stream(start, end)` 切片流式返回 `206 Partial Content` 与 `Content-Range: bytes start-end/size`；旧独立文件直接按文件偏移切片，Pack 记录则映射到 `payload_offset + start..payload_offset + end`。范围越界返回 `416 Range Not Satisfiable` 与 `Content-Range: bytes */size`；多段或语法非法的 `Range` 以及不匹配的 `If-Range` 退化为完整 `200 OK`。读取句柄在流结束/出错或 `HEAD` 返回时释放，Pack 读取租约随之释放。

### 3.4 Blob 管理、偏好与 Pack 校验 Action

| Action | 输入和结果 |
|---|---|
| `getBlobGcStatus` | 返回策略、扫描批次 `scan`、统计、进度、异常、最近任务与 `pack_check`。`registered` / `registered_bytes` 是实时登记数量与登记容量（由触发器维护的单行汇总）；`files` / `bytes` / `unused` / `unused_bytes` / `issues` 是最近一次扫描的物理清单快照（`files`/`bytes` 包含每个 present 的 Pack 文件按文件大小计一次，未登记 Pack 文件也计入；`unused_bytes` 为可回收字节，旧独立文件按文件大小、Pack 条目按 payload 长度计）。`task` 可为 `scan` / `rebuild` / `clean` / `verify`，`verify` 的 `progress` 是已读取字节数，其余为处理项数。`pack_check` 为最近一次深度校验 `{ checked_at, packs, files, bytes, issues, error, report }`（见 `verifyBlobPacks`）。接口不再对 `blobs` 或清单表做全表聚合。 |
| `setBlobGcPolicy` | `{ auto_cleanup_days: 7 \| 30 \| 365 \| null }`，由服务器更新仓库选项及策略生效时间；自动清理同时适用于旧独立文件与 Pack 条目。 |
| `scanBlobGc` / `rebuildBlobReferences` | 手动启动后台扫描 / 重建并扫描；通过状态接口查看进度。扫描同时生成旧独立文件清单与 Pack 文件/条目快照（按 Pack ID 审计 `.packs/`；已登记 Pack 的结构/头/布局异常会触发全局封锁并中止本次扫描，保留上次成功快照；未登记 Pack 文件只报告，不读取已登记 Pack payload）。启动、失败和扫描完成都不会自动安排下一次扫描；已封锁时不启动。 |
| `verifyBlobPacks` | 无 payload / `{}` → `{ started: true }`。手动启动独立深度校验；结果通过 `getBlobGcStatus().pack_check` 查询。整文件顺序读取全部已登记 Pack（含空闲/待回收区；空 Pack 只读文件头）与全部现有旧独立文件，并报告未登记 Pack 文件、已登记旧独立文件缺失等；发现已登记 Pack 的结构/头/记录/内容故障时立即触发全局封锁并中止（静默损坏先写入 `blob_integrity_incidents`）；对成功校验且之前标记过静默损坏的 Pack 清除其已知损坏身份。不修改 Blob/Item 数据、不修复、不删除、不触发清理；会持久化封锁状态与静默损坏记录。与其它维护任务互斥，只暂停目标 Pack 的物理写入。 |
| `listBlobGcCandidates` | `{ filter, page, as_of }`，按用途、登记状态、时长筛选并按大小或时间排序。`page` 从 0 开始，每页 50 条；`as_of` 为毫秒时间。无引用页签每行表示一个物理位置（旧独立文件或 Pack 条目）；异常页签还额外包含 Pack 文件级异常行。除 `blob_id` / `purpose` / `size` / `issue` / `registered` / `since` / `key` 外，新增 `kind`（`'loose' \| 'pack' \| 'pack-file'`）、`pack_id`、`location_id`、`record_length`。Pack 条目行的 `size` 为 payload 长度，`record_length` 为含 64 字节记录头的 Pack 记录长度；旧独立文件行的 `pack_id` / `location_id` / `record_length` 为 `null`；Pack 文件级异常行没有 `blob_id` / `key` / `since` / `location_id` / `record_length`，`size` 为实际文件大小，`registered` 来自 `blob_pack_gc_files`。 |
| `getBlobReferences` | `{ blob_id, page }`，返回资源元数据、最近盘点位置（覆盖旧独立文件与 Pack 所在 purpose）及引用项目和来源。 |
| `cleanBlobGcCandidates` | `{ scan, filter, as_of, all, keys }`，`all=false` 时 `keys` 为选中项，否则为全选例外。复核快照、位置与引用；独立文件校验哈希后暂存，Pack 条目在锁和事务内归还空间，有租约则转入待回收段。扫描或清理结束后，健康且完全空闲、无租约的已登记 Pack 经 `.pack.deleting` 和持久日志回收。历史字节数按独立文件或 payload 计，不等于实际释放空间。 |
| `listBlobGcHistory` | `{ page }`，按时间倒序返回清理记录和总数；记录包含任务模式、处理项数、跳过/失败数与可回收字节。 |
| `getPreferences` | 无 payload / `{}` → `{ blob_pack_threshold_mib, blob_pack_threshold_options_mib, blob_pack_file_bytes, blob_pack_purposes }`。返回当前阈值（默认 256）、候选阈值 `[16, 32, 64, 128, 256]`、固定 Pack 文件大小 `536870912`，以及 YAML `blob_pack.purposes` 的只读列表。 |
| `setBlobPackThreshold` | `{ threshold_mib }` → `{ blob_pack_threshold_mib }`。仅接受 `16` / `32` / `64` / `128` / `256`；写入 SQLite `preferences`，后续写入和迁移立即使用新阈值，保存本身不触发迁移；非法值返回 400。 |

### 3.5 批量迁入 Pack

`prepareBulkPack({ filter_groups })` 把原始匹配 ID 固定在临时表，返回 `plan`、`matched_items` 与最多 100 个 `preview_ids`。`getBulkPreviewItems(ids)` 只读已有封面；`bulkPackItemIds` 按计划分页取元数据步骤的候选 ID。

`previewBulkPack({ plan, after? })` 分页统计匹配项及全部后代的 `blob_uses`。元数据步骤完成后，用 `lock → migrateBulkPackInLock({ plan, after? }) → unlock` 分批执行，第一页重新收集最终引用。结果含 `total`、`checked`、`locations`、`bytes`、`skipped` 和 `next`；以 `next` 续页，结束用 `releaseBulkPack({ plan })` 释放计划。迁移与 GC、校验、在线备份互斥，计划失效需重新预览。

## 4. SQL 查询引擎

### 4.1 `FilterGroup` / `FilterRule` 编译语义

`compile_filter_groups_sql`（见 [repo/filter-sql.ts](../src/server/repo/filter-sql.ts)）沿用原前端筛选器的**从左到右短路折叠状态机**：当前项 `logic === 'and'` 失败时立即判假，非 `'and'`（即 `'or'`）成功时立即判真，末尾根据路径上是否悬而未决决定默认真值；`rule.invert` 与 `group.invert` 均通过 `CASE WHEN (...) THEN 0/1 ELSE 1/0 END` 收敛为严格的二值谓词，避免 SQLite `NOT NULL` 三值逻辑污染结果。所有用户输入均作为 `?` 绑定参数传入。

| 规则 `name` | `input` 类型 | SQL 语义 |
|---|---|---|
| `title` | `string` | 字面子串。规则的可选字段 `ignore_case` 缺省或为 `true` 时使用 `instr(mr_fold_text(items.title), mr_fold_text(?)) > 0` 忽略字母大小写；显式为 `false` 时使用 `instr(items.title, ?) > 0` 区分大小写。折叠函数采用 Unicode NFC + `toLowerCase()`，在数据库连接初始化时注册；它不是完整 Unicode case folding，不忽略重音，也不把 `ß`/`SS` 等特殊语言规则视为等价。 |
| `full_text` | `string` | 空白分词后去重，所有词均须命中标题或 `item_texts.content`（空白输入自动跳过）：长度 `>= 3` 字符的词转义为双引号短语合并执行 `item_fts MATCH ?`（FTS5 `trigram`），`1–2` 字符短词回退标题与正文的 `instr(lower(...))`。 |
| `has_children` | `null` | 存在 `parent_id = items.id` 的直接子项。 |
| `is_child_item` | `null` | `items.parent_id IS NOT NULL`。 |
| `parent` | `ItemID \| null` | `null` 匹配 `parent_id IS NULL`；数字匹配 `parent_id = ?`。 |
| `has_tag` | `TagID` | `item_tags` 中存在 `(items.id, tag_id)`。 |
| `empty_tag` | `null` | 该 Item 没有任何 `item_tags` 行。 |
| `tag_match_count` | `{ tags: TagID[], mode }` | 对去重后的选中标签统计命中数，`mode` 支持 `'all'`、`'none'`、`'exactly_one'`、`'any'`。 |
| `empty_release_date` | `null` | `items.release_date IS NULL`。 |
| `kind_equal` | `string` | `items.kind = ?`，只接受合法的小写 slug；可走 `items_kind` 部分索引。 |
| `empty_attributes` | `null` | `json(items.attributes) = '{}'`，匹配没有记录任何字段的对象（忽略 JSON 空白差异）。 |
| `attribute_equal` | `{ name, value }` | 基于 JSON1 `json_type` + `json_extract` 做严格类型等值比较（支持标量与一维标量数组）。 |
| `attribute_exists` | `string` | `json_type(items.attributes, ?) IS NOT NULL`（值为 JSON `null` 也算存在）。 |
| `attribute_number_compare` | `{ name, operator, value }` | 仅比较 JSON 数字，支持 `=`、`<`、`<=`、`>`、`>=`；字符串和布尔值按各自类型处理。 |
| `attribute_date_range` | `{ name, start_date, end_date }` | 顶层属性存 Unix 毫秒整数。两端使用 ISO 日期时间字符串或 `null`，闭区间；两端都为 `null` 时匹配该属性为有效时间戳的项目。 |
| `attribute_object_match` | `{ attr_name, match }` | 递归部分匹配嵌套 JSON 对象（空 `match` 对象固定返回不匹配）。 |
| `child_count` | `{ operator, value }` | 直接子项数量满足 `<`、`<=`、`>`、`>=` 或 `=`。 |
| `date_range` | `{ field, start_date, end_date }` | `release_date` / `create_date` / `update_date` 闭区间过滤；两端均为 `null` 时恒真。 |
| `__tagname_contains` / `__tagname_equal` | `string` | 关联标签的 `name_key` 包含子串（空串不匹配）或精确相等（忽略大小写）。 |

### 4.2 排序与 Keyset 分页

- `sort_by` 支持 `'id'`（默认）、`'release_date'`、`'create_date'`、`'update_date'` 或 `{ kind: 'attribute', name: 'score' }`；`desc` 默认 `false`。
- 属性名按顶层键原文匹配，点号属于键名。排序只保留布尔值、数字和文本，正序按此顺序分组，组内按值、再按 `id` 排列；倒序反转完整顺序。`viewed_at` 仅接受有效毫秒整数。锚点失去排序值时返回 `missing after_id`，客户端清除失效位置并加载第一页。
- 日期列排序将 `NULL` 归为最小组 `(CASE WHEN col IS NULL THEN 0 ELSE 1 END, COALESCE(col, 0), items.id)`：升序时 `NULL` 在最前，降序时 `NULL` 在最后，相同时间戳按 `id` 定序。
- 传入 `after_id` 时先查询该锚点行的排序元组（锚点不存在则抛 `missing after_id`），在 `WHERE` 中追加严格大于（升序）或小于（降序）条件，完全不依赖 `OFFSET`。

### 4.3 批量转换预览谓词（递归 CTE）

`listingItemAdvancedIds` 携带纯标签 `steps: BulkTagStep[]` 时，`compile_bulk_transform_would_change_sql` 生成一条关联递归 CTE：先把当前 Item 的有序标签数组聚合为 JSON 数组，再按步骤顺序逐步模拟 `remove`、`append` 与 `replace`（含 `when_source_missing: 'append_target' | 'do_nothing'` 及 `from === to` 无操作边界），最终仅筛出模拟结果与原数组不同的 Item ID，语义与共享纯函数 [src/shared/bulk-transform-steps.ts](../src/shared/bulk-transform-steps.ts) 完全一致。含 `set_kind`、`set_attributes`、`set_release_date` 或 JS 表达式的步骤不能进入该 SQL 路径：批量转换由浏览器求值后计算计划，服务端只接收计算后的 `ItemPatch`，不执行表达式。

## 5. 图片处理 worker、主进程队列与并发

### 5.1 进程边界与职责

- 在线 v3 服务使用一个长期存活的独立 Node 子进程执行缩略图转换与书封重建，不采用 `worker_threads`。父进程在启动子进程前读取 `os.availableParallelism()`，只把它写入子进程环境变量 `UV_THREADPOOL_SIZE`；主进程自己的线程池不改变，也没有额外 YAML 配置项。
- 主进程负责请求校验、源 Blob 解析与 pin/读取租约、缩略图去重、Conveyor 队列、失败重试、Sharp 并发 `C` 控制、worker 生命周期、Blob 写入和 SQLite 事务。worker 不持有队列、不访问数据库或 Blob、不监听网络；它接收源（旧独立文件路径或 Pack 读出的 Buffer）与小参数，执行现有 Sharp 管线，在内存中收集结果并返回压缩后的 AVIF 字节和宽高。
- 迁移范围只有缩略图与 `generateBookTexture` 的重型转换。上传/导入时的图片头信息探测（`image_blob_metadata`）、文件散列、SQLite、API 结构与图片质量参数不变；主进程处理元数据的 Sharp 保持 `sharp.cache(false)`。主进程不在运行时导入生成函数，测试与离线入口使用显式注入的本地实现或假实现，server 不静默回退到本地 Sharp。
- 传给 worker 的源既可以是旧独立文件路径，也可以是主进程从 Pack payload 读出的 Buffer（输入为 `source_path` / `source_bytes` 二选一）；松散源仍优先传路径，只有 Pack 源才读成 Buffer。返回的是压缩后产物，不返回解码像素。IPC 使用支持 Buffer 的高级序列化（`serialization: 'advanced'`）。父进程用 worker 返回的 MIME 宽高直接持久化生成物，不再用 Sharp 二次探测。源 Blob 的 pin（旧独立文件）从提交前保持到该次转换最终成功或失败；Pack 源在读取 payload 为 Buffer 期间持有读取租约，读完后 Worker 使用 Buffer、不再依赖 Pack。排队与重试期间不释放上述保护，转换成功后由主进程继续落库。worker 仍不直接访问或写 Blob。

### 5.2 主进程 Conveyor 与失败恢复

- 一个长期存活的 `Conveyor` 位于主进程，每个任务代表一次完整缩略图或书封转换。`capacity` 为启动时计算出的 `availableParallelism()`；waiting 上限固定为具名常量 `IMAGE_QUEUE_MAX_WAITING = 1024`，仅统计 waiting，不包含 processing。队列上限与并发 `C` 相互独立。
- 队列溢出由主进程直接映射为 `429`。worker 崩溃时，Conveyor 中尚未派发的 waiting 任务自然保留；Conveyor 不会自动把 processing 任务重新排入 waiting，因此 processor 捕获传输层的 worker 退出后，等待新 worker 就绪并在同一个 processing 槽位内重试该任务，最多一次。重试期间源 Blob 继续 pin，普通 Sharp/任务错误不重试。一次重试后仍因 worker 退出失败则转为 `503`。
- worker 侧监督器（`ImageWorkerClient`）先完成 `ready → configure → configured` 握手再派发任务；运行中退出会拒绝在途传输请求，按 `100/250/500/1000/2000/5000ms` 退避重启，并让后续请求等待新 worker 就绪。初始启动失败直接使启动失败，不自动重启。关闭时拒绝等待者与在途任务、取消重启计时器并终止子进程。旧进程的消息按子进程身份忽略。worker 没有数据库或 Blob 写副作用，所以整任务重试是安全的。
- 服务关闭时先停止接受 HTTP 请求并关闭图片服务（退役队列、拒绝在途/等待任务并终止 worker），再等待已有响应结束，避免大量积压图片拖住进程退出。

### 5.3 Sharp 并发 `C` 控制

- 控制状态、计时器、当前 `C` 与冷却时间都在主进程；worker 只执行主进程下发的 `configure` 并调用 `sharp.concurrency(C)`。初始 `C = 4`，范围 `1..4`。每个底层 Sharp 管线调用分别计数：开始前加一，成功或异常都在 `finally` 中减一，并上报当前活跃操作数 `Q`；一个书封任务内并发的多个管线会分别形成活跃数变化。
- **快路径**：`Q` 从 `<= 1` 上升到 `>= 2`，且距上次实际 `C` 调整已满 10 秒、当前 `C > 1` 时，立即执行 `C - 1` 并通知 worker。尚无调整记录时允许首次调整。冷却期内的上升沿直接忽略、不排队；持续高并发不重复触发，必须先回落到 `<= 1` 再上升才形成新的边沿。只有数值实际改变才刷新“上次调整”并重设下一次检查。
- **周期路径**：从控制器启动起每 10 秒检查一次；每次实际调整 `C` 后，下一次检查重设为调整后的 10 秒。使用 Conveyor 快照：有 processing 且有 waiting 时 `C - 1`；没有 waiting 时 `C + 1`（即使仍有 processing，空闲时也逐步恢复到 4）；有 waiting 但没有 processing 时保持不变。结果限制在 `1..4`；到达边界等无变化情况不刷新冷却，但仍安排下一次检查。
- worker 退出只重置 `Q = 0`，保留 `C`、冷却与计时器；控制器在 worker 离线期间仍按 Conveyor 状态运行，新 worker 在握手时先同步当前 `C`。旧 worker 的活跃数事件会被忽略。`C` 只影响每个 libvips 操作的并发，不改变 Conveyor 的 `capacity` 与 waiting 上限。

### 5.4 边界

- 当前不提供单任务硬超时、任务取消优先级，也不把图片队列持久化到磁盘以支持主进程重启后的恢复；这些故障下客户端可依据 `429`/`503` 重试请求。离线 CLI 与 v2 旧服务不迁移到该 worker。
- 主进程仍保留上传/导入所需的 Sharp 元数据读取；只有重型图片转换迁出。worker 使用与现有运行命令相同的 TypeScript 加载方式，随 server 自动启停。

## 6. 写入事务、缩略图与离线入口

- **事务隔离**：所有写操作均包裹在 `with_v3_transaction`（`BEGIN IMMEDIATE`）内，失败自动 `ROLLBACK`。
- **Blob 写入与 Pack 提交**：所有 Blob 写入经 `BlobService` 的全局去重与同 Blob ID single-flight；Pack 记录先写入 Pack 文件并 `fsync`，再在 `BEGIN IMMEDIATE` 事务内切分可重用段、插入 `blob_pack_entries` 并写 `blobs` 元数据；旧独立文件以硬链接/临时文件原子发布并 `INSERT OR IGNORE` 登记。
- **子项重排防冲突**：由于 `items_sibling_order(parent_id, order_index)` 唯一索引按单条语句即时检查，`write_item_children` 会先把该父项下原有直接子项全部置为 `parent_id = NULL, order_index = NULL`，校验无环后再按新数组顺序赋 `0..n-1`。
- **缩略图懒生成**：同一数据库内按 `(image_id, 源 Blob ID, size)` 共享进行中的 Promise。主进程将 worker 返回的 AVIF 按 `thumbnail` 写入 Blob 池，写入前及登记 `item_thumbnails` 的事务内复核图片仍指向同一源，防止异步结果挂错 Item。
- **归档与备份**：[commands/](../src/server/commands) 提供 `v3:import`、`v3:export-legacy`、`v3:migrate-blob-layout`、`v3:migrate-schema` 和 `v3:backup`。浏览器导出归档 v3，导入兼容 v2。整库备份请用 [v3:backup](./backup.md)，本机 CLI 通过专用 `POST /backup` 请求在线快照，不接受自定义输出路径或在线恢复。

## 7. 源码阅读入口

| 关注主题 | 推荐打开文件 |
|---|---|
| 启动自检、Schema 初始化与离线升级 | [program-start.ts](../src/server/program-start.ts)、[storage.ts](../src/server/storage.ts)、[commands/migrate-schema.ts](../src/server/commands/migrate-schema.ts)、[db.ts](../src/server/db.ts)、[migrations/v8-to-v9.ts](../src/server/migrations/v8-to-v9.ts) |
| HTTP Action 契约与错误映射 | [api.ts](../src/server/api.ts) |
| 仓库读写模型、树校验与锁 | [repo/repository.ts](../src/server/repo/repository.ts)、[repo/documents.ts](../src/server/repo/documents.ts) |
| 过滤、FTS5 与递归 CTE 编译 | [repo/filter-sql.ts](../src/server/repo/filter-sql.ts) |
| 多位置 Blob、统一读取与 Range 流式响应 | [blob-store.ts](../src/server/blob-store.ts)、[blob-service.ts](../src/server/blob-service.ts)、[api-blob-routes.ts](../src/server/api-blob-routes.ts)、[blob-range.ts](../src/server/blob-range.ts)、[thumbnails.ts](../src/server/thumbnails.ts) |
| Pack 格式、偏好、GC 与深度校验 | [shared/blob-pack.ts](../src/shared/blob-pack.ts)、[pack/format.ts](../src/server/pack/format.ts)、[pack/store.ts](../src/server/pack/store.ts)、[pack/schema.ts](../src/server/pack/schema.ts)、[pack/scan.ts](../src/server/pack/scan.ts)、[pack/verify.ts](../src/server/pack/verify.ts)、[pack/preferences.ts](../src/server/pack/preferences.ts)、[pack/actions.ts](../src/server/pack/actions.ts) |
| 图片 worker、Conveyor 重试与 Sharp 并发控制 | [image-queue.ts](../src/server/image-processing/image-queue.ts)、[worker-client.ts](../src/server/image-processing/worker-client.ts)、[worker-entry.ts](../src/server/image-processing/worker-entry.ts)、[concurrency-controller.ts](../src/server/image-processing/concurrency-controller.ts) |
| 归档导入导出与布局迁移 | [archive/import-repo.ts](../src/server/archive/import-repo.ts)、[archive/export-legacy-v2.ts](../src/server/archive/export-legacy-v2.ts)、[storage-migration.ts](../src/server/storage-migration.ts) |
