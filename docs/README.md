# MyRepository v3 文档

MyRepository 是一个本地单用户资料库。v3 用 SQLite 保存泛用 Item 树，用内容寻址 blob 保存文件，查询、过滤和分页全部在 SQL 中完成。

这份文档描述**当前实现**。旧的 v2 JSON/Pool 数据层已不在运行路径中；v2 数据通过 `.repo.tar` 导出/导入进入 v3。归档格式的详细字段见 [repo-export.md](./repo-export.md)。

## 快速开始

要求 Node **>= 26.13.1**（直接使用内置 `node:sqlite`）。

```bash
npm install
npm run dev-server       # 开发：Koa + Vite middleware
npm run start            # build-front + 生产 server
npm run typecheck
npm test
```

`.env` 中的运行时配置：

- `HTTP_PORT`：HTTP 端口，默认开发地址 `http://localhost:44998`。
- `STORAGE_PATH`：v3 存储根目录，例如 `./storage`。
- 不再使用 `FILEPOOL_PATH`；文件池是 `<STORAGE_PATH>/blobs`。

首次启动一个不存在的存储目录时会建空 v3 database；不会自动读取 `storage_old`。

## 从旧 v2 存储导入

v3 没有 `v2 → v3` updater，也不直接读旧的 `item-pool` / `tag-pool` / `files`。旧数据走“导出为 archive v2 → 导入 v3”。

```bash
# 1. 旧 v2 storage -> 每个顶层 Root 一个 archive v2 .repo.tar
npm run v3:export-legacy -- storage_old backups/archives --filepool storage_old/files

# 2. 一次导入全部归档到新 /storage（多归档必须用 --storage）
npm run v3:import -- backups/archives/*.repo.tar --storage storage

# 输出机器可读报告
npm run v3:import -- backups/archives/*.repo.tar --storage storage --json
```

- 导出器只读旧存储；不修改 `storage_old`。
- 可以只导出某棵树：`--root <ItemID>`（会沿旧 parent 链找到顶层祖先）。
- 导入器接受一个或多个 archive。目标必须是空目录/不存在的 v3 storage，或者是已有 v3 storage（追加合并）。
- 导入在 sibling staging 中完成；校验全部通过后才原子切换。失败时原目标不变。
- v1 归档会被明确拒绝，必须用新版导出器重新生成。旧的 v2 UI 导出器已经是 v2；v3 UI 的“导出”也生成 v2。
- `storage_old` 从不被 v3 运行时读取；导出是单独的离线命令。

最近一次本地迁移验证（2026-12-21 快照）：`storage_old` 的 71 个顶层 Root → 71 个 archive → 一个 v3 storage：484 个内容 Item、36 个 Tag Item（schema v1 时为独立 Tag 行）、3071 条 item_tags、913 个文件去重为 911 个 blob。换算完成后的 TagID 经过自动重映射；ItemID、parent/order、item_tags 顺序和 attributes 都经过对照校验。

## 存储

```text
<STORAGE_PATH>/
  version.json              # 3
  myrepository.db
  blobs/
    <hash[0:2]>/<hash[2:4]>/<hash>
  myrepository.db-wal        # 运行时可能存在
  myrepository.db-shm        # 运行时可能存在
```

- `version.json` 表示存储格式版本，当前值 3。v3 是全新初始格式，没有从 v2 升级的 updater。
- `blobs` 是原始文件、附件和缩略图共用的内容寻址池；文件名是文件内容的 64 位小写 SHA-256 hex，不保留扩展名。
- SQLite 内是结构化元数据：`PRAGMA user_version = 2` 是当前 schema 版本（和存储版本 3 无关）。每次打开连接设置 `foreign_keys=ON`、WAL 和 busy timeout。
- 当前在线服务直接在主线程调用 `DatabaseSync`；DB Worker 异步查询层是后续阶段，接口约定见下文。

### SQLite schema

所有表使用 `STRICT`，数据库为唯一事实源。完整 DDL 在 `src/server/schema.ts`。

| 表 | 用途 | 关键字段/约束 |
|---|---|---|
| `items` | 所有 Item（含 Tag） | `id` 主键；`role IN ('entity','image','file','tag')`；`kind` 只有 entity 非空；`title`；`name_key`（只有 tag 非空）；`attributes` JSON object（Tag 含 `reference_count`）；`parent_id` + `order_index`；`blob_id`；`release_date`；`create_date` / `update_date` |
| `blobs` | 不可变字节元数据 | `id` 64 位 hex SHA-256 主键；`size`、`mime`、可选 `width/height`（同空或同为正数）；`create_date` |
| `item_tags` | 内容 Item↔Tag Item 有序关系 | 主键 `(item_id, tag_id)`；`position` 唯一且 >=0；`tag_id` 引用 `items(id)` |
| `item_thumbnails` | 图片派生缩略图 | 主键 `(image_id, size)`；size ∈ `96 / 384 / 800 / 1440`；blob_id、width、height、create_date |

约束与触发器：

- Item 父子顺序：`(parent_id IS NULL) = (order_index IS NULL)`；`order_index >= 0`；`parent_id <> id`；同一父项的 order 唯一。
- `entity` 必须有 `kind`，非 entity 的 `kind` 为空；`image` / `file` 必须有 `blob_id`，其他 role 的 `blob_id` 为空。
- `role='tag'` 的 `kind/blob_id` 为 NULL，`parent_id/order_index` 为 NULL，`children` 为空；它是平坦的 Tag 词汇表，不进入 Item 树。
- `role='image'` 要求指向的 blob MIME 为 `image/*` 且宽高非空。
- `item_thumbnails.image_id` 必须指向 `role='image'` 的 Item；删除 image 级联删缩略图行。
- `item_tags.tag_id` 必须指向 role tag 的 Item；`item_tags.item_id` 不能是 role tag 的 Item（Tag 不能引用任何 Tag）。这两条由 insert/update trigger 强制。
- `item_tags` 不再有 `ON DELETE CASCADE`：删除 Item/标签前必须显式删关联，才能保证 reference_count trigger 执行。
- `attributes` 必须通过 `json_valid` 且为 JSON object。`role='tag'` 还要求 `attributes.reference_count` 是 >=0 的整数。
- Tag 名称唯一性用 `CREATE UNIQUE INDEX items_tag_name_key ON items(name_key) WHERE role='tag'`；`name_key` 保存 JS `title.toLowerCase()` 的结果。内容 Item 可以和 Tag 同名。
- 顶层 Item 没有 parent，`parent_id` 和 `order_index` 都是 NULL。没有单独存 children 数组。

## 泛用 Item 模型

Item 是通用数据基座，不按媒体类型分表。row 的 role 决定存储形态，kind 是开放的语义类型。

### role 与 kind

- `entity`：复合/容器 Item，必须有 `kind`。例如 `kind='manga'`、`saved-query`、`import-option`。
- `image`：图片 Item，必须有 image blob。
- `file`：任意其他 MIME 的文件 Item，必须有 blob。
- `tag`：Tag 也已经是 Item。`title` 就是 Tag 名称，`attributes` 是 Tag 属性（其中 `reference_count` 由服务器维护）。它没有 `kind`/`blob_id`/`parent_id`/`children`/`blob`/`cover`，也**不能有 `tags`**。
- `kind` 是开放的低 slug（数据库 CHECK 格式），服务端不硬编码各种 kind 的 UI 行为；不要用 `role='manga'`，要用 `role='entity', kind='manga'`。

`attributes` 是开放 JSON：image 的展示属性、entity 的 book_texture/page_direction 等领域数据都放在这里。通用 `items` 列不会增加 width/height/cover 等图片专用字段。`book_texture` 内的 `file_id` / `*_file_id` / `source_file_ids` 字段名保留，但值是 v3 blob id。

### Item 读取模型（ItemView）

`src/shared/item.ts` 中的 `Item`（别名 `ItemView`）是 discriminated union：

```ts
type ContentItemView = {
  id: ItemID; role: 'entity' | 'image' | 'file'; kind: string | null
  title: string; attributes: Attributes; tags: TagID[]
  parent_id: ItemID | null; order_index: number | null; blob_id: string | null
  release_date: Date | null; create_date: Date; update_date: Date
  children: ItemID[]; blob: BlobMeta | null; cover: ItemCover | null
}
type TagItemView = {
  id: ItemID; role: 'tag'; kind: null; title: string
  attributes: TagAttributes           // { ...Attributes, reference_count: number }
  parent_id: null; order_index: null; blob_id: null
  release_date: Date | null; create_date: Date; update_date: Date
  children: []; blob: null; cover: null
  // 刻意没有 tags 字段
}
type ItemView = ContentItemView | TagItemView
```

- `children` 是 `parent_id` 的派生值；写入时统一通过 `children` 更新子项顺序，不直接写 `parent_id` 或 `order_index`。
- `blob` 是 `blobs` 的只读连接结果：`{id,size,mime,width,height}`。
- `cover` 是派生视图：`{image_id, blob_id, width, height}`。先按顺序找第一张图片后代（image Item 自己就是封面图），保证/懒生成其 384 缩略图后返回；没有图片则为 null。**没有 `cover_blob_id`/`cover_width`/`cover_height` 存储列。**
- `tags` 仅存在于内容 Item。TagItemView 没有 `tags` 属性；`item_tag_ids(item)` 是读 tags 的安全 helper（Tag 返回 `[]`）。
- 日期在线协议里是 ISO 字符串；`web/api/action-response.ts` 在客户端边界还原成 `Date`。`parseRawItem(s)` 接受这两种形态。

### 写入 payload

```ts
addItem(
  | { role: 'entity', kind: string, title: string,
      attributes?: Attributes, tags?: TagID[],
      release_date?: string | null, children?: ItemID[] }
  | { role: 'image' | 'file', blob_id: string, title: string,
      attributes?: Attributes, tags?: TagID[], release_date?: string | null }
  | { role: 'tag', title: string, attributes?: Attributes, release_date?: string | null }
)

updateItem({ id, data: { title?, attributes?, tags?, release_date?, children? } })
```

- `role`、`kind`、`blob_id` 创建后不可改；不能直接写 `parent_id`/`order_index`。
- `children` 是完整有序子项列表：会重设这些子项的 `parent_id/order_index`，移出列表的旧子项变回顶层；重复、不存在、自指、环都会被拒绝。只有 entity 可以有 children，Tag Item 不能作为 children。
- tags 写入会去重并保留数组顺序；tag_id 必须指向 role=tag 的 Item。
- Tag 分支是 strict input：不允许 `tags`、`children`、`kind`、`blob_id`；`TagAddInput` 类型本身也没有这些字段。`updateTag` 使用 `TagItemPatch`（只有 title/attributes/release_date）。
- 通用 `updateItem`/`updateInLock` 只带 id，TypeScript 无法从 id 判断 role；仓库会在写库前按实际 role 检查：Tag Item 带 `tags`/`children` 会报错。
- `updateItem` 更新 `update_date`；`updateInLock` 不更新 `update_date`。
- 删除：`deleteItem` 只删没有子项且不在另一个父项下的 Item；`deleteItemRecursive` 只能用于顶层树，返回删除的 ItemID 列表。Tag 也走同样的删除入口；关联关系先显式删掉以触发 reference_count 更新。
- `deleteTag` / `deleteItem`（tag id）会从所有 item_tags 中移除该 Tag，并更新受影响 Item 的 update_date。

### Tag 名称唯一性与按名称查询

- Tag 名称是 `items.title`；`items.name_key = title.toLowerCase()`（保持旧的 JS 大小写折叠语义）。
- `CREATE UNIQUE INDEX items_tag_name_key ON items(name_key) WHERE role='tag'` 只约束 Tag；entity/image/file 可以与 Tag 同名，互不冲突。
- `getTagByName`、`tagnameHasDuplicate`、`getTagOrCreate` 都使用 `WHERE role='tag' AND name_key = ?`。`EXPLAIN QUERY PLAN` 会走 `items_tag_name_key` 索引，仍是 O(log T) 查询。子串搜索（`searchTag` / `searchTagPage` / `__tagname_*`）仍按旧行为扫描，不使用 B-tree 索引。
- 违反名称唯一性统一转成 `duplicate tag name` 错误，数据库唯一索引防止并发/side-channel 绕过。

### 引用计数

- `TagItemView.attributes.reference_count` = `COUNT(*) FROM item_tags WHERE tag_id = tag.id`，即直接持有该 Tag 的内容 Item 数（一个 Item 对同一 Tag 只计一次，顶层和子 Item 都计）。saved-query 等 attributes 中嵌入的 TagID 不算引用。
- 新 Tag 初始 0。该字段是系统维护的保留字段：客户端传入的 `reference_count` 会被忽略/覆盖；`updateTag` 替换用户 attributes 时保留当前计数。UI 写入 `TagSnapshot`（import-option steps 等）时不带 `reference_count`。
- SQLite 在 `item_tags` 的 AFTER INSERT/DELETE/UPDATE 上维护计数；只改 attributes，不改 Tag 的 update_date。
- 因为 SQLite 的 FK `ON DELETE CASCADE` 不触发子表 DELETE trigger，`item_tags` 不使用 cascade；删除 Item/Tag 前显式删除关系行，确保计数-1。
- `attribute_equal` 等现有 attributes 查询可直接查询 `reference_count`。

### ID 与日期

- `ItemID` 与 `TagID` 是同一 ID 空间（`TagID` 是 ItemID 的别名）。Tag 的 `id` 是 `items.id`，不再有独立 `tags` 表。
- 旧 v1 schema 的 TagID 会与 ItemID 冲突，schema v2 迁移按旧 Tag id 升序分配到 `旧 max(items.id)+1` 起的新 ID，并自动重写 `item_tags`、saved-query 的 `attributes.listing` 与 import-option 的 `attributes.steps` 内 TagID。旧 ItemID、`last_read_position` 等 ItemID 引用不变。
- archive 导入时 Item `source_id` 仍作为 ItemID（冲突报错）；Tag 如果 source_id 没和任何 Item id 冲突就沿用，否则分配到最大 Item id 之后；所有引用随之重写并校验。
- 分配新 Tag ID 时会跳过 listing/steps 中仍出现的旧 TagID（包括已删除 Tag 的悬空引用），避免这类引用意外指向一个新 Tag；无法解析的悬空引用保持原值。
- `LISTING_DATA_VERSION` 从 2 升到 3，浏览器 localStorage 里旧默认筛选 TagID 一次性失效（saved-query 在数据库里已迁移）。
- 新记录用当前 `max(id)+1`。数据库日期列是 epoch 毫秒 INTEGER；`release_date` 可以为 NULL。

## Blob 与缩略图

- 上传：`POST /blobs`（multipart 字段名 `file`）→ 流式计算 SHA-256，重复内容复用 → 返回 `BlobMeta`。临时文件放在系统临时目录，不占用 storage。
- 读取：`GET /blobs/:id` 返回 blob 字节、数据库中的 MIME、Content-Length 和 immutable 缓存头。`blob_id` 必须是 64 位小写 hex，否则 400；不存在返回 404。
- 图片宽高来自 sharp 元数据并做 EXIF 方向归一。`image` Item 要求 image MIME 和宽高非空。
- 384 封面缩略图在读取 ItemView 时按需生成，写入 `item_thumbnails` 和同一个 blob 池；同进程按 `(image_id,size)` 的 in-flight Promise 去重。其它尺寸（96/800/1440）可由缩略图服务按需生成。
- 删除 Item 不立即删 blob；缩略图行随 image 删除级联。blob GC 是后续功能。
- 旧的 300px `cover` 文件不迁移成 Item 数据；v3 的封面是派生的 384px 缩略图。

## 查询：SQL-only 过滤、排序与分页

没有 ItemPool 内存索引，也没有 JS filter fallback。`filterList`、`listingItemAdvanced`、`listingItemAdvancedIds` 都编译成参数化 SQL。

### FilterGroup / FilterRule

```ts
type FilterGroup = {
  logic: 'and' | 'or'
  invert: boolean
  rules: FilterRule[]
}
type FilterRule = {
  name: ...
  input: ...
  logic: 'and' | 'or'
  invert?: boolean
  use_regexp?: boolean
}
```

规则名与 input：

| name | input | 说明 |
|---|---|---|
| `title` | `string` | 大小写敏感子串，SQL `instr` |
| `has_children` | `null` | 有至少一个 child row（旧 `has_multi_original` 的替代） |
| `is_child_item` | `null` | `parent_id IS NOT NULL` |
| `parent` | `ItemID \| null` | 等于 `parent_id`（null 匹配顶层） |
| `has_tag` | `TagID` | 有该 tag |
| `empty_tag` | `null` | 没有任何 tag |
| `tag_match_count` | `{tags: TagID[], mode: 'all'\|'none'\|'exactly_one'\|'any'}` | 选中 tag 的命中数模式 |
| `empty_release_date` | `null` | `release_date IS NULL` |
| `attribute_equal` | `{name,value}` | attributes[name] 严格等于 value；数组逐项比较 |
| `attribute_exists` | `string` | attributes 有该 key（含值为 null） |
| `child_count` | `{operator:'<'\|'<='\|'>'\|'>='\|'=', value:number}` | 子项数量比较 |
| `attribute_object_match` | `{attr_name,match}` | JSON 对象部分匹配，递归 |
| `date_range` | `{field,start_date,end_date}` | 日期范围，闭区间 |
| `__tagname_contains` | `string` | 任一 Tag Item 的 `name_key`（title 的 JS 小写）包含该串 |
| `__tagname_equal` | `string` | 有指定 `name_key` 的 Tag Item（大小写不敏感） |

- `FilterGroup[]` 的短路语义沿用旧 UI 约定：逐个 group 走 `logic`/`invert`；group 内逐 rule 走各自 `logic`/`invert`。不是简单的“所有 AND 再 OR”；SQL 编译器 `src/server/repo/filter-sql.ts` 精确实现了原来的短路折叠。非 `and` 的 `logic` 按 OR 处理。
- `attribute_object_match` 是部分对象匹配：match 中的 key 都必须存在且相等，实际对象可以有多余 key；空 match、数组 match、非普通对象返回 false。用 JSON1 `json_type`/`json_extract` 递归编译，并区分 null 与 missing、布尔与数字。路径和值都是绑定参数。
- `attribute_*` 没有专门索引时是 SQLite 内的 JSON 扫描；高频路径可加表达式索引。当前实现不使用 JS 过滤。
- `listingItemAdvancedIds` 支持 `steps: BulkTagStep[]`；SQL 用递归 CTE 复现 `apply_bulk_tag_steps` 后的 tag 是否变化（包括 remove/append/replace、`when_source_missing` 和顺序）。

### 排序与 keyset

- `sort_by`: `'id' | 'release_date' | 'create_date' | 'update_date'`，`desc` 可选，`limit` 可选（0 表示不限）。
- 升序日期：NULL 在前，再按日期、再按 id。降序：整体反向（NULL 在后）。相等日期总是用 id 定序。
- `after_id` 是 cursor：该 Item 必须在全量 items 中存在（否则 `missing after_id`），然后用它的排序值 + id 取下一页；不能使用 OFFSET。
- `filterList({ids,filter_groups})` 按传入 ids 的顺序返回匹配项，重复 id 也保留重复位置。

## HTTP API

服务器是单端口 Koa 应用：前端静态/ Vite + `/action` + `/blobs`。

### `/action`

```
POST /action
Content-Type: application/json

{ "action": "<action name>", "payload": <payload> }
```

成功响应是 JSON 的返回值；失败时是 `{ "message": "..." }`，通常 400；锁定状态返回 423；未知 action 400。客户端用 `src/web/api/action.ts` 的 `requestAction()`，会还原 Item 的日期字符串。

Action 清单（`src/server/api.ts`）：

- **Item**：`addItem`、`getItem`、`getItems`、`deleteItem`、`deleteItemRecursive`、`filterList`、`listingItemAdvanced`、`listingItemAdvancedIds`、`updateItem`、`lock`、`updateInLock`、`unlock`
- **Tag**：`newTag`、`deleteTag`、`getTag`、`tagnameHasDuplicate`、`getTagByName`、`getTagIfNoexistsWillCreateIt`、`updateTag`、`searchTag`、`searchTagPage`、`getQuickTags`、`getServerStatus`
- **工具**：`generateBookTexture`

常见 payload：

```text
getItem               { item_id: ItemID }
getItems              ItemID[]
getItem               返回 Item（ItemView，见上）
addItem               ItemAddInput（entity / image / file 分支）
updateItem            { id: ItemID, data: ItemPatch }
deleteItem            ItemID
deleteItemRecursive   ItemID
filterList            { ids: ItemID[], filter_groups: FilterGroup[] }
listingItemAdvanced   { sort_by?, after_id?, desc?, limit, filter_groups }
listingItemAdvancedIds { ...同上, steps?: BulkTagStep[] } → ItemID[]
lock / unlock         无 payload
updateInLock          { id, data: ItemPatch }
newTag                { title, attributes? }
deleteTag / getTag    { tag_id }
updateTag             { id, data: { title?, attributes? } }
addItem role=tag      { role: 'tag', title, attributes?, release_date? }（不允许 tags/children/kind/blob_id）
getTagByName          字符串
getTagIfNoexistsWillCreateIt  字符串
tagnameHasDuplicate   string[]
searchTag             字符串（最多 30 个结果）
searchTagPage         { query, offset, limit } → { tags, has_more }
getQuickTags          无 payload
getServerStatus       无 payload → { tag_count, item_count }
```

- 锁定期间 `/action` 只允许 `updateInLock`、`unlock`、`getItems`（其余 423）。`updateInLock` 不更新 `update_date`。
- `generateBookTexture` 的 sources 使用 `file_id` 字段，但值是 blob id；生成的 assets 中的 `file_id` 也是 blob id（`src/shared/book-texture.ts` 的领域字段名保留）。它是旧字段名在领域 JSON 中的例外，不属于通用 Item 字段。
- 已移除：`listing`（旧简单列表）、`save`、`imageDimession`、`generateThumb`，以及旧 `/file` / `/files` / `/readfile` 路由。
- 新文件 API：`POST /blobs`（multipart 字段 `file`）和 `GET /blobs/:id`。没有可覆盖、可共享删除的 FileID 接口；删除 Item 不删 blob。
- Tag 的动作都读写 role=tag 的 Item；返回完整 `TagItemView`，名称为 `title`，`attributes.reference_count` 是服务器维护的引用数。`getQuickTags` 用 `quick_tag_order` 排序；`searchTagPage` 用 `title` 大小写不敏感搜索并按 locale 排序。
- 普通 `listingItemAdvanced` / `listingItemAdvancedIds` 排除 role=tag；`getItem` / `getItems` 可以取 Tag Item。`getServerStatus.item_count` 只计内容 Item，`tag_count` 计 Tag Item。

## 归档 v2 与导入不变量

- `*.repo.tar`：`structure.json` + `file_pool/`；v2 归档字段见 [repo-export.md](./repo-export.md)。
- 每项有 `role`、`kind`；v3 导出器用 blob id 作为 file_pool 名，legacy 导出器用旧 FileID（两者都按内容重新 SHA-256 成 blob）。
- 顶层 `tags` 必须包含所有 Tag，每项 `{source_id, name, attributes}`；导入时 source_id 若没有被 Item 占用就用它作为 Tag Item 的 id，否则分配最大 Item id 后的新 id（并据此重写 item_tags、listing/steps 中 TagID）。item `tags` 是名字数组，按 `item_tags.position` 转为 TagID；archive tag 的 attributes 不含 reference_count（导入后重算）。
- 单父树：不允许 shared child、环、重复 child、孤立不可达 Item；共享子项时导出/导入都会报错。
- 导入时保留 Item source id；Tag 按上一条复用或重编号。存在同名 tag 但 attributes 不同、缺文件等会失败；多个归档合并时重复 all-tags 必须同名同 attributes 才跳过。
- 旧 v2 存储导出器的 role/kind 分类（只在导出端做）：旧文件叶子按扩展名分 `image`/`file`，有子项的容器 → `entity/manga`，`attributes.listing` → `entity/saved-query`，`attributes.steps`/`import_whiteboard` → `entity/import-option`，未知形状直接报错。
- 旧 v1 archive 会被导入器拒绝（`unsupported_version`），v3 只接受 version 2。
- 导入前 Zod 严格校验 `structure.json`（`repo_archive_structure_schema`），随后图校验和引用检查；Zod 只在输入边界运行。数据库 CHECK/FK/trigger 是第二道不变量；导入结束时跑 `PRAGMA foreign_key_check`、`PRAGMA integrity_check`。

## 校验

- Zod（v4，直接依赖）用于外部边界：`.repo.tar` 的 structure、HTTP `/action` 的 item/tag/filter/listing payload、blob 上传。
- 校验通过后数据库里的数据视为可信、确定的规范化数据；查询和 Item 读取不重复跑 Zod。
- SQLite 约束、触发器、外键不是“输入校验”；它们保护 schema 不变量，以及以后代码写坏数据的防线。
- JSON attributes 是开放对象；需要 JSON1 的过滤由 SQL 编译，不对 attributes 全量做运行时 Zod。

## 代码结构

```text
src/shared/
  attributes.ts          # Attributes / AttributeValueType / TagAttributes
  file-id.ts             # FileID 品牌类型（旧导出器仍用）
  tag.ts                 # Tag = TagItemView 别名、TagID、TagSnapshot
  item.ts                # ItemView、ItemAddInput、ItemPatch、BlobMeta、Cover 类型
  filter.ts              # FilterGroup / FilterRule / 字段类型
  repo-export.ts         # archive v2 的文档类型与版本
  book-texture.ts        # book_texture 领域解析
src/server/
  api.ts                 # createApi + action 表 + Zod 输入
  api-blob-routes.ts     # /blobs 路由
  blobs.ts               # SHA-256 路径、上传、MIME/尺寸
  client-static.ts       # 生产静态资源与 SPA fallback
  db.ts                  # DatabaseSync 打开、PRAGMA、事务/校验 helper
  diagnosis.ts           # 启动诊断
  main.ts                # 单端口 server 入口
  program-start.ts       # v3 启动配置
  schema.ts              # 4 张表、索引、CHECK、trigger、schema version
  migrations/v1-to-v2.ts # 旧 tags 表 → role=tag Item 的原地迁移
  storage.ts             # v3 目录布局、创建/打开（自动跑 schema 迁移）
  thumbnails.ts          # 384 缩略图懒生成、in-flight 去重
  tag-id-rewrite.ts      # listing/steps attributes 内 TagID 的结构化重写
  repo/
    repository.ts        # V3Repository：ItemView 读取、CRUD、tag、blob
    filter-sql.ts        # SQL-only filter/bulk-transform 编译器
  archive/               # archive v2 schema、tar、图校验、导入、legacy 导出
  commands/              # import-repo、export-legacy-v2 CLI
  utils/
    generate-image.ts    # 图片尺寸/缩略图 helper（仍被 v3 使用）
    generate-book-texture.ts
  legacy/                # 旧 v2 代码：api、core、repo、init、commands、config、utils、collect 等
src/web/                 # React UI；通过 requestAction 使用 v3 ItemView
```

v3 是 `src/server` 的本体；旧的 v2 代码全部在 `src/server/legacy/`，保留用于旧测试与 filter oracle，`src/server/main.ts` 不引用它们。v2-only 命令不属于 v3 运行时。

## 当前实现范围

已实现：

- v3 SQLite storage、role/kind Item 模型、ItemView 派生 children/blob/cover。
- v3 API + 前端迁移，上传 `/blobs`，384 缩略图懒生成。
- SQL-only 过滤、排序、keyset 和 bulk-transform 查询条件。
- archive v2 导入、多归档/追加、legacy v2 导出器。
- Tag 作为 `role='tag'` Item，Tag 名称唯一性、`reference_count` trigger 与 v1→v2 schema 迁移。
- 单用户 v3 的完整 484 内容 Item + 36 Tag Item 旧数据迁移验证。

尚未实现 / 后续：

- DB Worker 的异步查询层（当前 `DatabaseSync` 在主线程同步执行）；WAL reader 池。
- blob GC、v3 备份/还原、更通用的 schema migration 框架/升级器。
- Tag 层级/父子关系、Tag-as-Item 的额外 Laibrary 关系能力；page/text-block/database/itemlink/unity_name 等后续能力。
- 旧的 v2 update-storage / clean / backup / restore / migrate-book-texture 流程不适用于 v3。
- `has_multi_original` 已被 `has_children` 取代；旧 `original: []` 的语义不再保留（无子项）。
