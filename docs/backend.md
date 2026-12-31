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
| [pack/](../src/server/pack) | Pack 第一版：`config.ts`（启用配置类型）、`schema.ts`（表与视图 DDL）、`format.ts`（4096 字节 Pack 头、64 字节记录头与 CRC32C）、`store.ts`（`PackStore`：创建/分配/写入、可重用段、待回收段与读取租约、逐 Pack 锁）、`preferences.ts`（阈值偏好）、`scan.ts`（轻量 Pack 盘点）、`verify.ts`（独立深度校验）、`actions.ts`（偏好与校验 Action）、`files.ts`、`lock.ts`。 |
| [api.ts](../src/server/api.ts) | Hono 应用入口、CORS、`POST /action` 分发、Zod 输入校验、仓库锁/Blob 封锁门控、`getStatus` 与错误状态码映射。 |
| [api-blob-routes.ts](../src/server/api-blob-routes.ts) / [blob-range.ts](../src/server/blob-range.ts) | `POST /blobs` 上传、`GET/HEAD /blobs/:id` 下载（经统一 Blob 读取句柄）、单段 `Range` 解析（`206`/`416`）与强 `ETag`。 |
| [client-static.ts](../src/server/client-static.ts) | 生产模式静态资源托管、路径穿越防护、缓存头与 `build/index.html` SPA 回退。 |
| [db.ts](../src/server/db.ts) / [storage.ts](../src/server/storage.ts) / [schema.ts](../src/server/schema.ts) | 打开 `DatabaseSync`、配置 PRAGMA、校验 `version.json`、初始化或升级 Schema、封装事务与完整性检查；`V3_SCHEMA_VERSION = 8`。 |
| [migrations/](../src/server/migrations) | 打开旧库时按 `user_version` 逐级原地迁移至当前 Schema 版本（含 v1/v2 旧结构重建、GC 引用、Blob 汇总、`items_kind` 索引、v6→v7 Pack 表/偏好/GC 视图与 v7→v8 静默损坏记录表）。 |
| [blob-health.ts](../src/server/blob-health.ts) / [blob-integrity-schema.ts](../src/server/blob-integrity-schema.ts) | Blob/Pack 故障守卫、持久封锁标记、`getStatus` 状态与静默损坏事件落库。 |
| [tag-id-rewrite.ts](../src/server/tag-id-rewrite.ts) | 收集并结构化重写 `listing`、`queries[*].listing` 与 `steps` 中内嵌的 TagID 及快照字段。 |
| [repo/repository.ts](../src/server/repo/repository.ts) | `V3Repository`：组装 `ItemView`、事务写入与删除、标签接口、进程内锁与缩略图触发。 |
| [repo/documents.ts](../src/server/repo/documents.ts) | 文档树延迟建根（`sys/document/root`）、`VISIBLE_ITEM_SQL`、目录移动与正文乐观锁读写。 |
| [repo/filter-sql.ts](../src/server/repo/filter-sql.ts) | `FilterGroup` / `FilterRule` 参数化 SQL 编译器、FTS5 全文检索与递归 CTE 批量转换谓词。 |
| [blobs.ts](../src/server/blobs.ts) / [thumbnails.ts](../src/server/thumbnails.ts) | SHA-256 计算、MIME/EXIF 尺寸探测；主进程按 `(image_id, size)` 去重缩略图请求，经 `BlobService` 读取源（旧独立文件路径或 Pack payload 的 Buffer），并把 worker 返回的 AVIF 写入 Blob 与 `item_thumbnails`。 |
| [image-processing/](../src/server/image-processing) | 主进程图片队列、Conveyor 重试、Sharp 并发控制、独立 Node worker 子进程、IPC 协议与本地/显式注入实现；转换源可为路径或 Buffer。 |
| [utils/generate-image.ts](../src/server/utils/generate-image.ts) / [utils/generate-book-texture.ts](../src/server/utils/generate-book-texture.ts) | 图像缩放与图书封面/书脊贴图裁切生成工具；由图片 worker（测试中由显式本地实现）复用，在线 server 不直接调用。 |
| [archive/](../src/server/archive) / [storage-migration.ts](../src/server/storage-migration.ts) / [commands/](../src/server/commands) | `.repo.tar` 解析校验与原子导入（新增 `source` 副本遵循 `blob_pack` 配置）、旧 v2 导出、Storage `v3 → v4` Blob 布局迁移及对应 CLI。 |

## 2. 启动链路与请求分发

1. `main.ts` 先创建 `ImageConversionQueue`，再调用 `programStart(config_path, image_service)`：解析 `myrepository.local.yaml`（含 `blob_pack`）→ 校验 Blob 位置冲突 → 打开 `<storage_path>`（校验 `version.json == 4`，初始化或迁移 `myrepository.db` 至 `user_version == 8`）→ 准备默认存储目录、恢复清理日志并刷新 Blob 扫描汇总；不会自动启动扫描。打开仓库时按配置构造 `BlobHealth`、`BlobService` 与 `PackStore`，重启时 `PackStore.recover()` 把上次残留的待回收段恢复为可重用段。仓库通过构造参数显式接收图片服务。持久封锁标记存在时仍会启动 HTTP 以提供 `getStatus` 和静态页面，但跳过 GC 启动/恢复并打印终端故障提示。
2. 启动图片 worker（完成配置握手），随后启动 GC，再由 `diagnosis()` 打印存储路径、存储版本及当前 Item / Tag 统计数。首次 worker 启动失败会中止服务启动，不回退到主进程 Sharp。
3. 构建 Hono 实例：挂载全局 `onError`、CORS、`createBlobRouter(repo)` 与 `POST /action`。监听 `http_port` 后，收到 `SIGINT` / `SIGTERM` 时依次关闭 Vite（若有）、HTTP server、GC 与图片服务，最后关闭 SQLite 连接。

## 3. HTTP 协议

### 3.1 `POST /action` 与错误码

请求体固定为 JSON 对象 `{ "action": "<ActionName>", "payload": ... }`：

- **`200 OK`**：直接返回对应 Action 的 JSON 结果（不额外包裹 `{ data }` 信封）。Item 上的日期字段序列化为 ISO 字符串，前端在 `requestAction()` 边界还原为 `Date`。
- **`400 Bad Request`**：请求体非合法 JSON 对象、缺失或未知 `action`、Zod 校验失败（格式化首条问题为 `<path>: <message>`）以及常规仓库领域校验错误，返回 `{ "message": "…" }`。
- **`409 Conflict`**：携带 `status = 409` 的并发冲突错误（例如 `updateItemText` 的 `revision` 与数据库当前版本不一致且正文不同），返回 `{ "message": "文档已在其他窗口修改" }`。
- **`423 Locked`**：当 `repo.is_locked()` 为真且请求不在白名单（仅放行 `updateInLock`、`unlock`、`getItems`、`getStatus`）时，直接返回 `{ "message": "repository is locked" }`。
- **`429 Too Many Requests`**：读取型图片 Action（如会懒生成缩略图的 `getItem` / 列表）或尚无数据库写入的 `generateBookTexture` 遇到图片队列 waiting 已满（`IMAGE_QUEUE_MAX_WAITING = 1024`）时，返回 `{ "message": "…" }` 与 `Retry-After: 1`。等待上限不随 Sharp 并发或 `capacity` 改变。
- **`503 Service Unavailable`**：上述读取型图片 Action 或 `generateBookTexture` 在 worker 一次处理中退出、自动重启后同一任务再次因 worker 退出而失败，或图片服务不可用时返回 `{ "message": "…" }`。普通 Sharp 解码/编码错误与输入校验错误保持既有错误语义，不转为 503。另一类 503 是 **Blob 存储封锁**：检测到已登记 Pack 缺失、截断、不可读、头/记录头 CRC 或内容异常后，除 `getStatus` 外的所有 `/action` 与全部 `/blobs` 请求返回 `{ code: 'blob_storage_blocked', message, fault }`；`getStatus` 自身仍返回 200 供前端显示详情。
- **写操作提交后的缩略图降级**：`addItem`、`addItemWithDates`、`setItemViewed` 等写操作会先提交事务再组装返回视图。若此时缩略图因 `429`/`503` 无法生成，Action 仍返回 `200`，但对应 `cover` 为 `null`；后续读取会重新懒生成。这样可重试的图片服务错误只会出现在无数据库副作用的请求上，避免客户端重试造成重复写入。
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
- 封锁期间 `getServerStatus` 与其他非 `getStatus` Action 一并返回 503；`getStatus` 不读取 Pack，并始终可查询。

**Item、列表与锁**

| Action | Payload → 返回值 | 关键语义 |
|---|---|---|
| `getItem` | `{ item_id }` → `ItemView` | 读取单个内容 Item 或 Tag Item；不存在抛 400。 |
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
| `getDocumentTree` | `{}`（可选）→ `{ root_id, nodes }` | 首次调用自动创建 `sys/document/root` 标签与顶层根 `dir`；递归返回所有子孙 `dir`/`doc` 元数据。 |
| `moveDocumentNode` | `{ item_id, parent_id }` → `ItemView` | 校验目标 `dir` 存在且不移动到自身或子孙目录，追加到目标末尾并更新新旧父目录时间戳。 |
| `getItemText` | `{ item_id }` → `{ content, revision }` | 读取 `role='doc'` 的纯文本正文与当前乐观锁版本号。 |
| `updateItemText` | `{ item_id, content, revision }` → `{ revision }` | 禁止包含 `\0`；相同正文重试幂等放行，版本不一致返回 `409`，成功则写入新 UUID 并刷新索引。 |

**Tag 与工具**

| Action | Payload → 返回值 | 关键语义 |
|---|---|---|
| `newTag` | `{ title, attributes? }` → `TagItemView` | 创建 `role='tag'`，强制 `reference_count: 0`；`attributes` 只接受 `quick_tag_order`（非负安全整数）和 `tag_color`（`red`/`orange`/`yellow`/`green`/`blue`/`purple`/`gray`），未知键、非法值或客户端传入的 `reference_count` 返回 400。 |
| `getTag` | `{ tag_id }` → `TagItemView` | 不存在或目标非 `tag` 时报错。 |
| `getTagByName` | `string` → `TagItemView \| null` | 按 `name_key`（`toLowerCase()`）走唯一索引等值查找。 |
| `getTagIfNoexistsWillCreateIt` | `string` → `TagItemView` | 按名称查找，不存在则创建。 |
| `tagnameHasDuplicate` | `string[]` → `boolean[]` | 批量判断每个名称（忽略大小写）是否已存在。 |
| `updateTag` | `{ id, data: { title?, attributes? } }` → `{ message: 'done' }` | 确认目标是 Tag（禁止触碰 `sys/document/root`）。`data.attributes` 是字段级补丁：只处理出现的键，未出现的键保持不变；允许的键为 `quick_tag_order` / `tag_color`，`null` 表示删除该键；未知键、非法值或出现 `reference_count` 返回 400。服务端始终保留当前引用计数。 |
| `deleteTag` | `{ tag_id }` → `{ message: 'done' }` | 刷新受影响内容 Item 的 `update_date`，显式删 `item_tags` 后删 Tag 行。 |
| `searchTag` | `string` → `TagItemView[]` | 按 `instr(name_key, ?)` 子串匹配，最多返回 30 条。 |
| `searchTagPage` | `{ query?, offset?, limit? }` → `{ tags, has_more }` | 大小写不敏感子串过滤，按 `zh-u-kn-true` 自然排序，`limit` 上限 100。 |
| `getQuickTags` | 无 → `TagItemView[]` | 返回按 `quick_tag_order` 排序的快捷标签列表。 |
| `getServerStatus` | 无 → `{ tag_count, item_count }` | 返回非 `tag` 行总数与 `tag` 行总数。 |
| `getStatus` | `{ skip_blocked?: boolean }` 可省略 → `BlobStorageStatus` | 返回当前 Blob/Pack 封锁状态、故障详情、已知损坏 Pack 数和最近静默损坏记录；`skip_blocked: true` 显式跳过当前封锁（不清除损坏记录与已知损坏 Pack 身份）。封锁期间唯一可用的 Action。 |
| `generateBookTexture` | `{ mode, direction, sources, crop? }` → 生成结果 | `mode` 支持 `'complete' \| 'spine-no-back' \| 'custom-spine' \| 'no-spine'`；校验源 `file_id`（即 `blob_id`），将裁切生成的贴图与缩略图按 `purpose='derived'` 经 `BlobService` 写入 Blob 池（`derived` 启用 Pack 且满足条件时新副本可进入 Pack）并回填新 `blob_id`，不创建 Item。 |

`addItemWithDatesBatching` 只批量执行 `addItemWithDates`，不是任意 `requestAction` 的通用批量入口。每项仍是独立事务与独立缩略图任务，整批不原子；某项运行期失败会在对应结果槽返回错误，其余项继续提交。构造父项时引用的子项 ID 必须已经存在，因此父子层级必须分成不同批次。数组为空、超过 64 项或任意一项不满足输入 Schema 时整个请求返回 `400`，且不会创建任何 Item；仓库锁定状态沿用 `/action` 的统一门控返回 `423`。接口不保存幂等键，响应丢失时不能直接把整批自动重试当作无副作用操作。

`FileID2Blob` 是给一次性迁移使用的本地信任边界接口：不复制源文件所有权，v3 以只读方式流式计算源文件 SHA-256，确认读取前后文件未变化，再经与上传相同的 `BlobService.write_staged_file` 流程写入 Blob 池——已有任意可读副本时全局复用；满足 `blob_pack` 条件时新副本可进入 Pack，否则走硬链接/临时文件原子发布旧独立文件（若源与目标在同一文件系统优先硬链接，否则流式复制）。图片 MIME 与宽高由内容探测得到，不依赖数值型或无语义的 `file_id` 扩展名；Pack 分支在复制时再次校验源文件长度与 SHA-256，loose 分支在持有 Blob single-flight 锁后、发布前也重新校验长度、尾字节与 SHA-256，源文件在等待锁期间变化不会提交错误记录。源文件保留，迁移按源文件在导入期间及之后不再修改的前提设计；同一文件系统上的硬链接会让后续原地修改源文件直接影响 Blob 内容。输入数组为空、超过 64 项或结构不合法时返回 `400`；路径不存在、非普通文件、非绝对路径等作为逐项 `failure` 返回，不阻止同批其他文件（迁移端会因任一失败主动停机）。

### 3.3 `/blobs` 上传与断点续传

- **`POST /blobs`**：接收 `multipart/form-data` 的 `file` 字段与可选 `purpose` 字段（省略时默认 `'source'`，非法字符或空串返回 `400`，0 字节空文件拒绝；`purpose` 在去重判断前校验，重复内容也不能绕过）。formidable 在接收文件数据流时按分片更新 SHA-256，并写入每次请求独立的 `os.tmpdir()` 临时目录（成功、解析失败或客户端中止都会整目录清理）；完整落盘后直接使用该哈希作为 Blob ID，并核对 formidable 累计的文件大小与实际落盘大小一致，随后优先按内容探测图片 MIME/宽高，失败才退回扩展名猜测。随后调用 `BlobService.write_staged_file`：先按 Blob ID 做进程内 single-flight，并检查该内容是否已有任意可读副本（完整可读的 Pack 条目或旧独立文件）——有则复用既有 `blobs` 元数据（若缺少登记则补登记；若旧行缺少图片尺寸而本次内容探测得到有效尺寸，会补全 MIME/宽高），不再产生新物理副本；无副本时，若当前 `purpose` 在 YAML `blob_pack.purposes` 中、大小不超过 `/preferences` 阈值且记录能装入 Pack，则通过 `PackStore.try_write` 写入 Pack（同一 purpose 的建包串行化；写入前校验整包结构；文件源写入限制在分配段内并在提交前复验尾字节与 SHA-256；写入 Pack 文件并 `fsync` 后再提交 Pack 条目与 `blobs` 元数据事务），否则走旧独立文件发布。旧文件发布先复验源长度/尾字节/SHA-256，再以硬链接尝试指向目标（临时目录与目标不在同一文件系统时退回 `copyFile` 到目标目录的临时文件），随后通过同目录临时文件原子发布；失败不会在内容寻址名称下留下半成品。HTTP 上传路径不会把整个文件读入 JS 内存（Pack 源文件按 1 MiB 块流式复制）。若某个自定义 `blob_storage_locations[purpose]` 目录不存在或不可写，直接报错而不静默回退默认目录。已登记 Pack 在读取/写入中被发现缺失、截断、不可读、结构或内容异常时不是普通 400，而是触发全局封锁；`/blobs` 请求返回 503。
- **`GET /blobs/:id` 与 `HEAD /blobs/:id`**：接受 `$blob_<64 位小写十六进制哈希>` 和历史裸哈希，兼容 URL 编码的 `$`。经 `BlobService.open` 获取统一读取句柄：先检查该 Blob ID 的 Pack 条目（按具体记录位置取得读取租约，并校验 Pack 文件、头/CRC、目标记录头/CRC 与范围）；**任何已登记 Pack 的这些检查失败都会立即封锁并返回 503，不再回退到其它副本**。没有 Pack 条目（或条目已被并发 GC 正常删除）时，按“所有非 `source` 候选目录、`source`”的顺序查找旧独立文件；旧文件不可读/缺失仍是普通的读取失败/404，不触发 Pack 封锁。响应包含 `Accept-Ranges: bytes`、对应请求 ID 的强 `ETag`、`Cache-Control: public, max-age=31536000, immutable` 和 `Content-Type`。上传、Item、封面、图书贴图接口返回带前缀的 ID。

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
| `cleanBlobGcCandidates` | `{ scan, filter, as_of, all, keys }`，`all=false` 时 `keys` 为选中项，`true` 时为全选的例外。服务端校验快照和候选标识，按位置逐项复查：旧独立文件清理前校验哈希并使用 `.myrepository-gc` 暂存/恢复；Pack 条目在目标 Pack 锁与事务内移除并转为可重用空间（仍有读取时进入待回收段），不重读 payload。清理 Pack 条目不会缩小 Pack 文件或自动删除空 Pack；`blob_gc_history.bytes` 为可回收字节（旧独立文件为文件大小，Pack 条目为 payload 大小）。 |
| `listBlobGcHistory` | `{ page }`，按时间倒序返回清理记录和总数；记录包含任务模式、处理项数、跳过/失败数与可回收字节。 |
| `getPreferences` | 无 payload / `{}` → `{ blob_pack_threshold_mib, blob_pack_threshold_options_mib, blob_pack_file_bytes, blob_pack_purposes }`。返回当前阈值（默认 256）、候选阈值 `[16, 32, 64, 128, 256]`、固定 Pack 文件大小 `536870912`，以及 YAML `blob_pack.purposes` 的只读列表。 |
| `setBlobPackThreshold` | `{ threshold_mib }` → `{ blob_pack_threshold_mib }`。严格对象校验，仅接受 `16` / `32` / `64` / `128` / `256`；写入 SQLite `preferences`，对之后新增的物理副本立即生效、无需重启，不迁移已有数据；非法值返回 400。 |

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
- **缩略图懒生成与并发去重**：`build_item_views` 为 `image` 或含图片后代的 `entity` 调用 `ensure_image_thumbnail(db, blobs, image_service, image_id, 384)`。同一进程内对相同 `(image_id, size)` 共享同一个进行中的 Promise，避免列表并发请求重复提交转换；主进程经 `BlobService` 读取源（旧独立文件路径或 Pack payload 的 Buffer）交给图片服务，再把返回的 AVIF 按 `purpose='thumbnail'` 经 `BlobService.write_bytes` 写入（`thumbnail` 启用 Pack 且满足条件时同样可进入 Pack）、登记 Blob 缓存至 `item_thumbnails`。worker 崩溃重试期间这个 in-flight Promise 保持不变。
- **离线归档与迁移入口**：[src/server/commands/](../src/server/commands) 提供 `import-repo.ts`（`v3:import`）、`export-legacy-v2.ts`（`v3:export-legacy`）与 `migrate-blob-layout.ts`（`v3:migrate-blob-layout`）三个 CLI。导入器在目标存储同级建立临时 staging 目录，通过 `BlobService` 写入源文件（新增 `source` 副本遵循 YAML `blob_pack`，新增 Blob 行的 `create_date` 取导入时间），完成去重落盘、TagID 结构化重写与 `foreign_key_check` / `integrity_check` 校验后才原子切换目录。完整归档规范与迁移步骤见 [migration-and-archive.md](./migration-and-archive.md)。

## 7. 源码阅读入口

| 关注主题 | 推荐打开文件 |
|---|---|
| 启动自检、Schema 初始化与自动迁移 | [program-start.ts](../src/server/program-start.ts)、[db.ts](../src/server/db.ts)、[migrations/v1-to-v2.ts](../src/server/migrations/v1-to-v2.ts)、[migrations/v2-to-v3.ts](../src/server/migrations/v2-to-v3.ts)、[migrations/v6-to-v7.ts](../src/server/migrations/v6-to-v7.ts) |
| HTTP Action 契约与错误映射 | [api.ts](../src/server/api.ts) |
| 仓库读写模型、树校验与锁 | [repo/repository.ts](../src/server/repo/repository.ts)、[repo/documents.ts](../src/server/repo/documents.ts) |
| 过滤、FTS5 与递归 CTE 编译 | [repo/filter-sql.ts](../src/server/repo/filter-sql.ts) |
| 多位置 Blob、统一读取与 Range 流式响应 | [blob-store.ts](../src/server/blob-store.ts)、[blob-service.ts](../src/server/blob-service.ts)、[api-blob-routes.ts](../src/server/api-blob-routes.ts)、[blob-range.ts](../src/server/blob-range.ts)、[thumbnails.ts](../src/server/thumbnails.ts) |
| Pack 格式、偏好、GC 与深度校验 | [shared/blob-pack.ts](../src/shared/blob-pack.ts)、[pack/format.ts](../src/server/pack/format.ts)、[pack/store.ts](../src/server/pack/store.ts)、[pack/schema.ts](../src/server/pack/schema.ts)、[pack/scan.ts](../src/server/pack/scan.ts)、[pack/verify.ts](../src/server/pack/verify.ts)、[pack/preferences.ts](../src/server/pack/preferences.ts)、[pack/actions.ts](../src/server/pack/actions.ts) |
| 图片 worker、Conveyor 重试与 Sharp 并发控制 | [image-queue.ts](../src/server/image-processing/image-queue.ts)、[worker-client.ts](../src/server/image-processing/worker-client.ts)、[worker-entry.ts](../src/server/image-processing/worker-entry.ts)、[concurrency-controller.ts](../src/server/image-processing/concurrency-controller.ts) |
| 归档导入导出与布局迁移 | [archive/import-repo.ts](../src/server/archive/import-repo.ts)、[archive/export-legacy-v2.ts](../src/server/archive/export-legacy-v2.ts)、[storage-migration.ts](../src/server/storage-migration.ts) |
