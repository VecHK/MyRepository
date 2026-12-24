# 后端

[返回文档总览](./README.md)

这篇文档说明 `src/server` 的运行时、HTTP 接口、查询编译和写入流程。字段含义与不变量先看 [data-model.md](./data-model.md)；架构取舍看 [design.md](./design.md)。前端如何调用这些接口见 [frontend.md](./frontend.md)。

## 1. 运行形态与模块地图

v3 是一个单端口的 Hono 应用（`@hono/node-server` 的 Node adapter）。开发时同一个 Node HTTP server 上挂 Hono 的 `/action`、`/blobs` 和 Vite middleware；生产时 Hono 也提供 `build/` 静态文件。没有单独的 worker 或独立后台进程；当前 `node:sqlite` 的 `DatabaseSync` 在主线程同步执行，repository 的 `async` 方法主要是为以后搬到 DB Worker 保留接口形状。`src/server/legacy` 为了旧测试仍使用 Koa，但不在 v3 运行时路径。

| 路径 | 职责 |
|---|---|
| [main.ts](../src/server/main.ts) | 创建 HTTP server；区分 `/action`、`/blobs` 与页面请求；dev 接 Vite，prod 接静态文件；优雅关闭。 |
| [program-start.ts](../src/server/program-start.ts) | 读取 YAML 配置、准备 blob 存储、打开 repository，打印启动信息。 |
| [config.ts](../src/server/config.ts) | `myrepository.yaml` 的 YAML 解析、严格 schema 校验和路径解析。 |
| [blob-store.ts](../src/server/blob-store.ts) | purpose → 写入根目录、跨位置读取、source 固定规则和启动冲突检查。 |
| [storage-migration.ts](../src/server/storage-migration.ts) | 显式 storage v3→v4 blob 布局迁移。 |
| [api.ts](../src/server/api.ts) | Hono app、`POST /action` 路由、action 表、Zod 输入校验、lock gate、CORS/错误响应。 |
| [api-blob-routes.ts](../src/server/api-blob-routes.ts) | `POST /blobs`、`GET/HEAD /blobs/:id`、Range 响应。 |
| [blob-range.ts](../src/server/blob-range.ts) | 单段 `Range` header 解析、206/416 判定和 blob 强 ETag。 |
| [repo/repository.ts](../src/server/repo/repository.ts) | `V3Repository`：读取 ItemView、写入/删除、Tag、锁、blob、完整性检查。 |
| [repo/filter-sql.ts](../src/server/repo/filter-sql.ts) | FilterGroup/FilterRule → 参数化 SQL；排序 cursor；bulk-transform predicate。 |
| [db.ts](../src/server/db.ts) | `DatabaseSync` 打开、PRAGMA、初始化、事务、完整性检查。 |
| [storage.ts](../src/server/storage.ts) | `version.json`、目录布局、新建/打开 storage。 |
| [schema.ts](../src/server/schema.ts) | 当前 v3 DDL、约束、trigger、版本常量。 |
| [repo/documents.ts](../src/server/repo/documents.ts) | 文档根、目录移动、正文读取与版本校验。 |
| [migrations/v1-to-v2.ts](../src/server/migrations/v1-to-v2.ts) + [tag-id-rewrite.ts](../src/server/tag-id-rewrite.ts) | 旧 `tags` 表 → Tag Item 的原地迁移，以及 structured TagID/`name` 重写。 |
| [blobs.ts](../src/server/blobs.ts), [thumbnails.ts](../src/server/thumbnails.ts) | SHA-256、MIME/尺寸探测、缩略图懒生成（文件定位由 BlobStore 做）。 |
| [client-static.ts](../src/server/client-static.ts) | 生产模式下 Hono 静态文件中间件：缓存头、路径防护、SPA fallback。 |
| [archive/](../src/server/archive) | archive v2 schema、tar 读取、图校验、导入计划、旧导出器。 |
| [commands/](../src/server/commands) | `v3:import` / `v3:export-legacy` / `v3:migrate-blob-layout` CLI 入口。 |
| [utils/generate-image.ts](../src/server/utils/generate-image.ts), [utils/generate-book-texture.ts](../src/server/utils/generate-book-texture.ts) | 图片、书封纹理的领域工具；被 API/缩略图复用。 |
| `src/server/legacy/` | 旧 v2 代码，保留给 legacy 导出和 filter oracle 测试，不进入 v3 运行时。 |

## 2. 启动与请求入口

启动链路：

1. `main.ts` 调 `programStart()`：加载 `myrepository.yaml`，执行 blob location 的启动自检并创建基础目录，打开 `storage_path` 的 v3 storage，必要时创建或迁移 schema。
2. `diagnosis()` 打印 storage 路径和 `getServerStatus()` 的 Item/Tag 数量。
3. 创建 Hono app。`/action`、`/blobs` 由 Hono 处理；开发时其他路径交给 Vite middleware，生产时交给 Hono 的 `createClientStatic()`（静态文件或 `build/index.html` SPA fallback）。`main.ts` 用 `getRequestListener(app.fetch)` 把 Hono fetch 接进现有 Node `http.Server`，以便开发模式共享 Vite 的 HMR server。
4. 服务监听配置的 `http_port`，SIGINT/SIGTERM 时关闭 Vite、HTTP server 和 repository。

`createApi()` 的总体处理顺序：

- 用 Hono `app.onError` 把未捕获异常变成 JSON `{ message }`；未知的 5xx 会记录日志。
- 先挂 CORS 和 `createBlobRouter()`，再挂 `POST /action` 路由。
- `/action` 用 Hono 的 `await c.req.json()` 读取 JSON；请求体不是 object、JSON 非法、缺失 action，都返回 400。如果 repository locked 且 action 不在允许集合，返回 423。
- 找到 action 后调用；Zod 错误和仓库异常在 action 的 try/catch 中变成 400（保留 `message`）。成功响应就是返回值本身，没有统一信封。

## 3. HTTP 协议

### 3.1 `POST /action`

请求：

```json
{ "action": "listingItemAdvanced", "payload": { "limit": 50, "filter_groups": [] } }
```

- 成功：`200` + 直接 JSON 返回值（对象、数组、数字等）。
- 输入/领域错误：`400` + `{ "message": "…" }`。Zod 错误会格式化成 `path: message`。
- 未知 action：`400`，`unknown ACTION: <name>`。
- repository 锁定：不允许的 action 得到 `423`，`{ "message": "repository is locked" }`。
- 对 Item 的日期：HTTP 里是 ISO 字符串；前端 `requestAction()` 在响应边界把它还原成 `Date`。原始 `Item_raw` / `parseRawItem` 也接受字符串形态。

当前 lock 只允许三类 action：`updateInLock`、`unlock`、`getItems`。`updateInLock` 不更新 `update_date`；`unlock` 在不锁定时会报错；lock 是 repository 实例的内存状态，重启即清空，不跨进程共享。

### 3.2 Action 目录

权威输入类型和 Zod schema 都在 [api.ts](../src/server/api.ts)；下面是按用途的速查。`ItemID`/`TagID` 在 JSON 中就是数字；`ItemView` 见 [data-model.md](./data-model.md)。

**Item 查询与修改**

| action | payload → 返回 | 关键语义 |
|---|---|---|
| `getItem` | `{item_id}` → `ItemView` | 可以取 content Item 或 Tag Item；不存在报错。 |
| `getItems` | `ItemID[]` → `ItemView[]` | 保持请求数组顺序（重复也跟随）；lock 期间仍允许。 |
| `filterList` | `{ids, filter_groups}` → `ItemView[]` | 按传入 ids 的顺序过滤，保留重复；使用同一套 SQL filter。 |
| `listingItemAdvanced` | `{sort_by?, after_id?, desc?, limit, filter_groups}` → `ItemView[]` | 普通列表；**排除 role=tag**；keyset 分页；`limit=0` 不限。 |
| `listingItemAdvancedIds` | listing payload + `steps?` → `ItemID[]` | 同上，只返 id；可按 bulk-transform steps 过滤“应用后确实会变”的 Item。 |
| `addItem` | `ItemAddInput` → `ItemView` | role 分支见数据模型；Tag 分支不带 tags/children/kind/blob_id。 |
| `updateItem` | `{id, data: ItemPatch}` → `{message:'done'}` | 更新 `update_date`；Tag 带 tags/children 被拒绝。 |
| `updateInLock` | 同 updateItem | 仓库已 lock 时才允许，不更新 `update_date`。 |
| `deleteItem` | `ItemID` → `{message:'done'}` | 只能删无子项、无父项的内容 Item，或一个 Tag。 |
| `deleteItemRecursive` | `ItemID` → `{message, deleted_ids}` | 支持普通顶层树及任意文档子树；根目录受保护。 |
| `getDocumentTree` | `{}` → `{root_id, nodes}` | 首次调用创建根与标签；递归查询返回每个后代的 id、title、role、parent_id。 |
| `moveDocumentNode` | `{item_id, parent_id}` → `ItemView` | 事务中验证目标目录及祖先链，移动节点并更新时间。 |
| `getItemText` | `{item_id}` → `{content, revision}` | 按需读取 doc 正文。 |
| `updateItemText` | `{item_id, content, revision}` → `{revision}` | doc 的写入使用版本校验，重复提交相同内容可安全重试；版本冲突返回 HTTP 409。 |
| `lock` / `unlock` | 无 payload → `{message:'done'}` | 进程内锁；重复 lock / 未锁 unlock 报错。 |

**Tag**

| action | payload → 返回 | 说明 |
|---|---|---|
| `newTag` | `{title, attributes?}` → `TagItemView` | 创建 role=tag Item；`reference_count` 初始 0。 |
| `getTag` | `{tag_id}` → `TagItemView` | 非 Tag / 不存在报 `tag(id=…) not found`。 |
| `getTagByName` | 字符串 → `TagItemView \| null` | 规范化 `name_key` 的等值查询；找不到返回 null。 |
| `getTagIfNoexistsWillCreateIt` | 字符串 → `TagItemView` | 有则返回，无则创建。 |
| `tagnameHasDuplicate` | `string[]` → `boolean[]` | 每个输入名称是否已有 Tag；大小写不敏感。 |
| `updateTag` | `{id, data:{title?,attributes?}}` → `{message}` | 先确认目标是 Tag，再更新 title/name_key/attributes；属性整体替换但保留 `reference_count`。 |
| `deleteTag` | `{tag_id}` → `{message}` | 显式删关系、更新受影响 Item 的 update_date，再删 Tag Item。 |
| `searchTag` | 字符串 → `TagItemView[]` | 旧式子串搜索，最多 30 个结果；随 `name_key` 子串。 |
| `searchTagPage` | `{query, offset, limit}` → `{tags, has_more}` | 按 title 做大小写不敏感搜索、locale 排序；`limit` 最多 100。 |
| `getQuickTags` | 无 → `TagItemView[]` | 读取 `quick_tag_order` 等属性后按共享 quick-tag 排序。 |
| `getServerStatus` | 无 → `{tag_count, item_count}` | `item_count` 只算内容 Item，`tag_count` 只算 Tag Item。 |

**工具**

| action | payload → 返回 | 说明 |
|---|---|---|
| `generateBookTexture` | `{mode, direction, sources:[{file_id, crop}], crop?}` → 生成结果 | `file_id` 是旧领域字段名，值实际为 blob id；输出 assets 里的 `file_id` 也同样是 blob id。它把生成文件写入 blob 池，不创建 Item。 |

被移除的旧 action/路由（例如 `listing`、`save`、`imageDimession`、`generateThumb`、`/file`、`/files`、`/readfile`）不属于 v3 合约。`ItemView` 中不再有旧的 `original` 字段，改由 children 关系表达。

### 3.3 `/blobs`

- `POST /blobs`：multipart 字段 `file`，以及可选的 `purpose` 字段。不传 purpose → `source`；非法/空 purpose → 400。上传文件先落到 `os.tmpdir()`（不占 storage）；读取后按内容 SHA-256 经 BlobStore 写到该 purpose 的位置并 upsert `blobs` 元数据，返回 `BlobMeta`；临时文件 finally 清理。空文件会被拒绝。
- 写入位置：有 `blob_storage_locations[purpose]` → 该根目录；否则 → `<blob_storage_path>/<purpose>/`；`source` 永远 `<blob_storage_path>/source/`。配置了 location 但目录不存在/不可写 → 400，不回退默认。
- `GET/HEAD /blobs/:id`：id 必须是 64 位小写十六进制；通过 BlobStore 遍历所有候选根：其他 purpose 位置（配置的 location + 默认 purpose 目录）先查，最后 source。非法 id 400，全部位置都没有 404。URL 不带 location。
- blob 响应带 `Accept-Ranges: bytes`、强 `ETag: "<blob_id>"`、数据库中 MIME、Content-Length 和 `Cache-Control: public, max-age=31536000, immutable`。
- Range 只支持单段 `bytes`：`bytes=start-end`、`bytes=start-`、`bytes=-suffix`。有效范围返回 206 和 `Content-Range: bytes start-end/size`；越界/不可满足返回 416 和 `Content-Range: bytes */size`；非法语法或多段 Range 忽略 Range 后返回完整 200。`If-Range` 与 blob 的 ETag 不匹配时也退化为完整 200。
- Range/HEAD 的 body 都通过 `fs.createReadStream` 切片并转成 Web `ReadableStream`，不把文件整体读入内存；HEAD 返回同状态/同头部但没有 body。
- `blobs` 没有修改或覆盖接口；删除 Item 不删除 blob（无 GC）。页面通过 blob URL 显示图片，不需要经过 `/action`。

## 4. 查询引擎

### 4.1 `FilterGroup` / `FilterRule`

```ts
type FilterGroup = { logic: 'and' | 'or'; invert?: boolean; rules: FilterRule[] }
type FilterRule = {
  name: string
  input: unknown
  logic: 'and' | 'or'
  invert?: boolean
  use_regexp?: boolean
}
```

`FilterGroup[]` 和组内 rules 都不是简单的“全 AND 再 OR”：`compile_filter_groups_sql` 按原 UI 的短路折叠语义逐项组合，非 `and` 的 logic 按 OR 处理；group 和 rule 的 `invert` 分别应用。空 `filter_groups` 匹配所有内容 Item；空规则序列的行为由该折叠语义决定（编译结果有明确真值，不返回未定义）。编译器把整个顶层表达式再次加括号，保证后面拼 keyset 的 `AND` 不改变优先级。

规则：

| name | input | 语义 |
|---|---|---|
| `title` | string | `title` 中大小写敏感的子串匹配（`instr`），不是 LIKE。 |
| `full_text` | string | 按空白分词，所有词都需命中同一 Item 的标题或正文，英文忽略大小写。三字符起用 FTS5 trigram，较短词用 `instr(lower(...))`，多个词可跨两列匹配。UI 忽略空输入。 |
| `has_children` | null | 存在 `parent_id = item.id` 的内容子项（旧 `has_multi_original` 的替代）。 |
| `is_child_item` | null | `parent_id IS NOT NULL`。 |
| `parent` | `ItemID \| null` | 等于 parent_id；null 匹配顶层。 |
| `has_tag` | `TagID` | 存在该 tag_id 的 item_tags 关系。 |
| `empty_tag` | null | 没有任何 item_tags 关系。 |
| `tag_match_count` | `{tags: TagID[], mode: 'all'\|'none'\|'exactly_one'\|'any'}` | 对选中 Tag 的命中数模式；空选择、重复选择和未知 mode 的边界行为由编译器实现。 |
| `empty_release_date` | null | `release_date IS NULL`。 |
| `attribute_equal` | `{name,value}` | attributes[name] 严格等于 value；数组逐项比较，区分类型。 |
| `attribute_exists` | string | attributes 中有该 key，包括值为 null。 |
| `child_count` | `{operator:'<'\|'<='\|'>'\|'>='\|'=', value:number}` | 直接子项数量比较。 |
| `attribute_object_match` | `{attr_name, match}` | JSON 对象部分匹配，递归；空 match/数组匹配等边界有固定语义。 |
| `date_range` | `{field, start_date, end_date}` | 按 field 的日期范围，闭区间；空端点处理与旧 filter 一致。 |
| `__tagname_contains` | string | 任一关联 Tag 的 `name_key` 包含输入（JS 小写）。 |
| `__tagname_equal` | string | 关联了指定 `name_key` 的 Tag（大小写不敏感）。 |

属性相关规则用 JSON1；`attribute_equal` 比较类型而不做数字/字符串强制转换。路径和值都通过绑定参数进入 SQL；用户字符串不拼进 SQL 文本。没有专门索引的属性过滤是 SQLite JSON 扫描。Tag 名称的子串搜索同样不是 B-tree 索引查询；只有 `role='tag'` + `name_key` 的等值查找有部分唯一索引 `items_tag_name_key`。

`filterList` 的特殊点：输入 ids 决定结果顺序，重复 id 按原重复位置重复返回；filter 只决定该 id 是否匹配。普通 listing 则由编译 SQL 加 `items.role <> 'tag'` 排除 Tag。

### 4.2 排序与 keyset

- `sort_by`：`id`、`release_date`、`create_date`、`update_date`；`desc` 可选，默认假。
- 升序日期：NULL 在前，再按日期、再按 id。降序整体反向（NULL 在后）。相等值用 id 定序。
- `after_id` 是游标：用该 Item 的排序值和 id 构成严格“之后”的条件，不依赖 OFFSET；它必须能在全量 Item 找到（否则会报 missing cursor）。
- `limit` 是 `number`；0 表示不限，listing 默认由调用页面传值。
- 排序和 keyset 的选择在 SQL 里完成，前端只需回传上一页最后一项的 id。

### 4.3 Bulk Transform predicate

`listingItemAdvancedIds` 的 `steps` 是 `BulkTagStep[]`：remove / append / replace，其中 replace 还带 `when_source_missing: 'append_target' | 'do_nothing'`。它用递归 CTE 把每个 Item 的有序 tag id 数组逐步重放，再和原数组比较，从而筛选“应用这些步骤后 tag 顺序/成员会变”的 id。

SQL 与 [src/shared/bulk-transform-steps.ts](../src/shared/bulk-transform-steps.ts) 的 JS `apply_bulk_tag_steps` / `bulk_transform_would_change` 保持同一语义（含 `from === to` 是 no-op、顺序敏感、missing source 的两种策略）。实际批量修改由前端分步调用 `lock` → `updateInLock` → `unlock`；后端只有这些基础行动，没有一个原子“批量转换”接口。

## 5. 写入流程与副作用

- **Add**：根据 role 插入 `items`；内容 Item 可选 tags，`entity` 可选 children，`doc` 与 `dir` 必须指定目录 `parent_id`；Tag 初始化 `reference_count: 0` 和 `name_key`。所有写入在 `BEGIN IMMEDIATE` 事务内完成。
- **Update**：在事务中按实际 role 校验 allowed 字段；更新 title 时（Tag）也更新 name_key；attributes 整体写入；Tag 的 attributes 若给到，再合并当前 reference_count；然后写 tags 和 children（如有）。`updateItem` / `updateInLock` 的差别是是否 touch `update_date`。
- **Children 顺序**：children 是整个直接子项列表。写入前先把旧子项从本 parent 下摘掉，再按数组顺序赋 `parent_id/order_index`；会检查重复、不存在、Tag 子项、自指、环。没有 `children` 列的镜像。
- **Tag 关系**：`replace_item_tags` 先校验源 Item 不是 Tag，再删旧关系并逐个校验 `tag_id` 的 role。关系插入/删除会通过 trigger 更新 reference_count。
- **Delete**：见 data-model 的删除小节。关键顺序是 `DELETE item_tags`（触发计数）→ `DELETE items`；递归按树自底向上。`item_thumbnails` 的 cascade 只影响派生行，不影响 blob 文件。
- **锁**：`lock` 只是 repository 实例布尔值；`updateInLock` 内部必须是锁定状态。批量转换前端负责 unlock/relock 与并发控制；后端没有请求级 session 校验。
- **update_date**：普通 `updateItem` 更新它；`updateInLock` 不更新。Tag 的 reference_count trigger 不碰 update_date；Tag 自己的 title/attributes 更新会由普通 update 更新 update_date。

## 6. Blob 与缩略图

- `POST /blobs` 的字节先进入临时目录；`blobs.ts` 用字节计算 SHA-256；同一内容重复上传复用同一个 blob id；`blobs` 表用 `INSERT OR IGNORE`。上传响应是 `BlobMeta`（id、size、mime、width、height），不含物理位置。
- `BlobStore` 的写入位置由 purpose 决定：`source` 固定在 `<blob_storage_path>/source/`；`blob_storage_locations` 命中的 purpose 写其直接根目录；未配置 purpose 写 `<blob_storage_path>/<purpose>/`。文件按 `<根>/<id前两位>/<id下两位>/<id>` 分片。相同 hash 已在别的位置但目标位置没有副本时，仍会在目标位置补写一份。
- MIME/尺寸来自 `generate-image` 的探测；图片宽高会做 EXIF 方向归一。`image` Item 的 DB trigger 要求 blob 为 `image/*` 且宽高非空。
- 读取 `ItemView` 时，`ensure_image_thumbnail()` 为封面找第一张图片后代并确保 384 缩略图；同进程里按 `(image_id,size)` 的 in-flight Promise 去重，多请求不会重复生成。源图经 BlobStore 解析（可能在 SSD 的其他 purpose 上），缩略图按 `purpose='thumbnail'` 写入，行写入 `item_thumbnails`。
- `item_thumbnails` 支持 96/384/800/1440；当前默认 cover 用 384。旧 300px cover 文件不迁移为 Item 数据。
- 读取不依赖每个 blob 的位置记录：候选根 = 配置的 location 值 + `<blob_storage_path>` 下实际存在的其他 purpose 目录 + 最末的 `<blob_storage_path>/source`。没有候选位置存在才算缺失。不存在 `blobs` 的位置列/位置表。
- 启动时（`program-start`）硬失败的条件：`blob_storage_locations` 中某个 purpose 同时存在默认目录 `<blob_storage_path>/<purpose>`；没有 override flag。
- 当前内部 purpose 约定：普通上传/archive 导入 → `source`；`ensure_image_thumbnail` → `thumbnail`；`generateBookTexture` 的生成资产 → `derived`。

## 7. Archive 导入 / 导出的后端流程

线格式字段见 [repo-export.md](./repo-export.md)；这里是处理管线。

### 7.1 导入

`import_repo_archives()` / `import_repo_archive()`：

1. 解析 tar、读取 `structure.json`，用 archive schema/Zod，再做图校验（单父树、无环、共享子项检测）和文件引用校验。
2. 扫描全部归档，合并所有 top-level `tags`：相同的 Tag source_id/name_key/attributes 合并（比较 attributes 时去掉 `reference_count`）；冲突则整体失败。每个归档必须带完整 all-tags。
3. 检查 Item `source_id` 与目标已有 Item 不冲突、彼此不冲突；`assert_no_existing_item_collisions`。
4. 分配 Tag Item ID：已有同名 Tag 则复用映射（attributes 去掉 count 比较）；否则优先沿用归档 `source_id`（未被任何 Item id 占用时），否则取 `max(used item ids)+1` 并避开 `listing/steps` 中仍然被引用的旧 TagID。
5. 在目标同级的 staging 目录建立新 v4 storage，或复制现有 metadata 后追加。Blob 根在 `storage_path` 内时，staging 的根被重定向到 staging 路径；外部 blob 根留在最终位置。按内容 SHA-256 写入新 blob（purpose=`source`），生成 `archive_path → blob_id` 映射。
6. `build_archive_insert_plan` 插入内容 Item 和 `item_tags`，并把 item attributes 里的 `book_texture` blob 引用及 `listing/steps` TagID 改写；Tag 快照的 `name` 变 `title`；Tag 的 `reference_count` 初始 0 + triggers。
7. 验证 `reference_count` 一致性、`PRAGMA foreign_key_check`、`integrity_check`，然后原子切换 metadata path；失败保留原目标并清理 staging。外部 location 在失败时可能留下未被 DB 引用的内容寻址文件，不会造成 DB 指向缺失文件。

导入报告在 `RepoImportReport` / `RepoImportBatchReport`：`item_count` 只算内容 Item，`items_by_role` 只有 entity/image/file，`tag_count` 是归档中的 distinct tags；`new_tag_count` 是本次真正插入的新 Tag Item 数；`item_tag_count` 等按归档计算。`mode` 是 `fresh` 或 `append`；多处有 `archive_count`、`new_blob_count`、`deduped_file_count`、`storage_counts` 等字段。

### 7.2 旧 v2 导出

`v3:export-legacy` 是只读旧 storage 的离线命令：每个顶层 Root 一个 archive v2，`--root` 可指定并沿 parent 找顶层祖先，`--filepool` 指向旧文件池。它把旧 role/kind 分类为 entity/image/file、把旧 FileID 放进 file_pool；导入器只按内容 hash 认 blob。未知形状直接报错，不猜。

## 8. 校验、错误与边界

- **HTTP 边界**：action payload 用 strict Zod object 校验（未知字段被拒绝）；filter/listing 的 filter rule/group 用 loose object 以兼容扩展字段；blob 上传接受 `file` 单文件字段和可选的 `purpose` 字段，purpose 必满足小写 slug 规则。Zod 只在输入边界运行，读数据库时不再重复跑。
- **配置边界**：`myrepository.yaml` 由 Zod + YAML 解析校验；`source` location、非法 purpose、未知字段、重复 key 都是启动错误。blob location 冲突在打开 DB 前硬失败。
- **仓库**：角色、Tag 唯一名称、引用合法性、children、空标题（Tag）、锁状态等抛 `Error`；action 层把它们转成 400 + message。
- **数据库**：CHECK、FK、唯一索引、trigger 是第二道不变量。它们报出的错误同样会沿 action 层返回。Tag 名称唯一性违反还由 repository 提前给出 `duplicate tag name`。
- **archive**：`RepoArchiveError` 带 code / 阶段信息；校验失败不会建立目标 storage；staging 和提交后的完整性检查保护原子性。
- **诊断**：启动时打印 storage path、storage format、Items/Tags count；`V3Repository.check_integrity()` 可跑 `foreign_key_check` + `integrity_check`。目前没有 HTTP 健康检查端点或独立完整性 CLI。
- **未实现/兼容边界**：DB Worker、blob GC、v3 backup/restore、通用 schema migration 框架、账号/多用户权限；旧 v2 的 storage updater/clean 等命令不属于 v3 运行路径。

## 9. 读源码的入口

| 想看什么 | 打开 |
|---|---|
| 初始化/迁移 | [db.ts](../src/server/db.ts)、[migrations/v1-to-v2.ts](../src/server/migrations/v1-to-v2.ts) |
| Repository 的状态与事务 | [repo/repository.ts](../src/server/repo/repository.ts) |
| 查询与排序编译器 | [repo/filter-sql.ts](../src/server/repo/filter-sql.ts) |
| HTTP schema 与 action 表 | [api.ts](../src/server/api.ts) |
| Blob 上传/服务 | [api-blob-routes.ts](../src/server/api-blob-routes.ts)、[blobs.ts](../src/server/blobs.ts)、[blob-store.ts](../src/server/blob-store.ts)、[thumbnails.ts](../src/server/thumbnails.ts) |
| archive 处理 | [archive/import-repo.ts](../src/server/archive/import-repo.ts)、[archive/validate.ts](../src/server/archive/validate.ts)、[archive/export-legacy-v2.ts](../src/server/archive/export-legacy-v2.ts) |
| 归档字段规则 | [repo-export.md](./repo-export.md) |
