# 数据模型

[返回文档总览](./README.md)

这篇文档描述 v3 的**规范数据模型**：数据库里存什么、允许什么形状、写入如何改变它、读取时又怎样变成 `ItemView`。设计原因见 [design.md](./design.md)；查询与 action 的执行见 [backend.md](./backend.md)。

权威 DDL 在 [src/server/schema.ts](../src/server/schema.ts)，共享类型在 [src/shared/item.ts](../src/shared/item.ts) 和 [src/shared/tag.ts](../src/shared/tag.ts)。

## 1. 模型总览

```text
items
  id, role, kind, title, name_key, attributes,
  parent_id/order_index, blob_id, dates
    │
    ├─ parent_id → items.id          内容 Item 的树
    ├─ blob_id → blobs.id            file / image
    ├─ item_tags.item_id → items.id  一个内容 Item 的 Tag 列表
    └─ item_tags.tag_id  → items.id  必须指向 role='tag' 的 Item
                  │
                  └─ items(role='tag').attributes.reference_count

blobs
  id, size, mime, width, height, create_date
    └─ blob bytes 由 BlobStore 按 purpose 定位（默认 <blob_storage_path>/<purpose>/<id[0:2]>/<id[2:4]>/<id>）

item_thumbnails
  image_id → items.id (role='image'), size, blob_id, width, height, create_date
```

四条关键事实：

- **没有独立的 `tags` 表**。Tag 就是 `items` 中的一行，`id` 参与同一个 `ItemID` 空间。`TagID` 是 `ItemID` 的别名。
- **Tag 不进入 Item 树**：`parent_id`、`order_index` 为 NULL，且不能成为其他 Item 的父项。
- **`item_tags` 只有内容 Item 指向 Tag Item 一种方向**；Tag 不能引用 Tag。
- **`reference_count` 是冗余计数**，事实来源仍是 `item_tags` 的行数。

## 2. 表定义

所有表都是 `STRICT`。下面给字段的语义；精确 CHECK 以 [schema.ts](../src/server/schema.ts) 为准。

### 2.1 `items`

所有 Item 共用这一张表。

| 列 | 语义 |
|---|---|
| `id` | `INTEGER PRIMARY KEY`。`ItemID` / `TagID` 都是这个数字的品牌类型。 |
| `role` | `entity`、`image`、`file`、`dir`、`doc`、`tag` 之一。 |
| `kind` | 开放的语义标签，只有 `entity` 非空。 |
| `title` | 显示标题；Tag 的 `title` 就是它的名称。 |
| `name_key` | 只有 Tag 非空；`title.toLowerCase()`（JS 大小写折叠），用于大小写不敏感的等值查询和唯一性。 |
| `attributes` | JSON object。开放的用户/领域字段；Tag 额外带服务器维护的 `reference_count`。 |
| `parent_id` | 直接父项的 `ItemID`，顶层为 NULL。 |
| `order_index` | 同一个父项下的顺序，顶层为 NULL。 |
| `blob_id` | image/file 的 blob id，其它 role 为 NULL。 |
| `release_date` | 可空的发布日期（epoch 毫秒 INTEGER）。 |
| `create_date` / `update_date` | epoch 毫秒 INTEGER，非空。 |

`role` 决定行的形状：

| 字段 | entity | image | file | dir / doc | tag |
|---|---:|---:|---:|---:|---:|
| `kind` | 非空 | NULL | NULL | NULL | NULL |
| `name_key` | NULL | NULL | NULL | NULL | 非空 |
| `blob_id` | NULL | image blob | 任意文件 blob | NULL | NULL |
| `parent_id` / `order_index` | 可空成对 | 可空成对 | 可空成对 | 仅隐藏根为空 | 都为 NULL |
| `attributes.reference_count` | 不要求 | 不要求 | 不要求 | 不要求 | 非负 integer |
| 可作为 `item_tags.item_id` | 是 | 是 | 是 | 是 | **否** |
| 可作为 `item_tags.tag_id` | 否 | 否 | 否 | 否 | **是** |

`kind` 非空时要求长度 1..64，以小写字母开头，只含小写字母、数字和 `. _ -`。`kind` 是开放集合，服务端不硬编码所有值的业务含义。常见值有 `manga`、`saved-query`、`import-option`。**Tag 不是 kind**：Tag 的 `role='tag'`，`kind` 必为 NULL。

`entity` 可包含 `entity`、`image` 和 `file`；`dir` 可包含 `dir` 和 `doc`。第一层文档和目录的父项是唯一的顶层 `dir`，由服务端用保留标签 `sys/document/root` 定位。根目录受保护，一般查询隐藏它。移动文档节点使用 `moveDocumentNode`，同级位置写入末尾，侧边栏按目录优先、标题、ID 的顺序显示同级节点。

**正文与索引**：`item_texts(item_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE, content TEXT, revision TEXT)` 的正文和版本号都必填。新建 `doc` 时初始化空正文和独立版本号。`ItemView` 与目录树只返回元数据。FTS5 虚表 `item_fts` 按 Item ID 索引标题及正文，使用 `trigram` 和 `contentless_delete`，由触发器维护。其他内容 Item 也可以关联文本，例如图片 OCR 结果。

### 2.2 `blobs`

| 列 | 语义 |
|---|---|
| `id` | 64 位小写 SHA-256 hex，也是 blob 的文件名与主键。 |
| `size` | 字节数，`>= 0`。 |
| `mime` | 非空 MIME 字符串。 |
| `width` / `height` | 可空；必须同时为空或同时为正整数。 |
| `create_date` | 首次写入数据库的时间。 |

`blob_id` 的 CHECK 还禁止任何非十六进制字符。blob 没有修改接口；相同内容再次上传保持同一 id。blob 行只记录内容元数据，**不记录文件位置**；位置由 `purpose` + `blob_storage_path` / `blob_storage_locations` 配置推导，读取时由 `BlobStore` 在候选位置中查找。

### Blob 文件位置（配置层，不在 schema 中）

YAML 运行配置（`myrepository.yaml`）有：

- `blob_storage_path`：必填的 blob 基础目录。
- `blob_storage_locations`：可选 map，`purpose → 该 purpose 的直接 blob 根目录`。
- `source` 是内置 purpose，不能出现在 map 中；它永远写 `<blob_storage_path>/source/`。
- `purpose`（上传参数和 map 的 key）只能是小写字母、数字、`_`、`-` 组成且非空的字符串。未传 `purpose` 才等于 `source`；显式空串/非法字符报错。

写路径：有 location → 该 location 根；否则 → `<blob_storage_path>/<purpose>/`。具体文件仍按 hash 分片：`<根>/<id[0:2]>/<id[2:4]>/<id>`。配置了 location 但目录不可用时写入失败，不回退默认。

读路径：`GET /blobs/:id` 没有 location 参数。先遍历所有 **非 source** purpose 的位置（配置的 location 与 `<blob_storage_path>` 下实际存在的默认 purpose 目录），最后才 `<blob_storage_path>/source/`；命中哪个都返回同一份按内容 hash 命名的字节。没有任何位置存在才是 404。

这些位置不是数据库表；不存在每个 blob 的 location 记录。由此产生一个运维约束：已使用的 location 路径不可随意改；改路径前必须搬迁 blob，否则旧文件不再出现在候选集合中。

### 2.3 `item_tags`

内容 Item 与 Tag Item 的有序关系。

| 列 | 语义 |
|---|---|
| `item_id` | 被标记的内容 Item；不能是 `role='tag'`。 |
| `tag_id` | 目标 Tag Item；必须是 `role='tag'`。 |
| `position` | 该 Item 的标签顺序，`>= 0`；同一 `item_id` 内唯一。 |

主键是 `(item_id, tag_id)`，所以一个 Item 不会重复拥有同一个 Tag；`UNIQUE(item_id, position)` 保证列表顺序可确定。索引 `item_tags_by_tag(tag_id, item_id)` 支撑按 Tag 反查和计数。外键**没有级联删除**，删除 Item/Tag 前必须由仓库显式删关系行。

### 2.4 `item_thumbnails`

图片 Item 的派生缩略图缓存。

| 列 | 语义 |
|---|---|
| `image_id` | 必须指向 `role='image'` 的 Item，`ON DELETE CASCADE`。 |
| `size` | `96`、`384`、`800`、`1440` 之一。当前读取封面默认用 384。 |
| `blob_id` | 缩略图 blob，仍在同一个 blob 池。 |
| `width` / `height` | 正整数。 |
| `create_date` | 生成时间。 |

主键 `(image_id, size)`；同一个图片同一尺寸最多一行。缩略图是派生数据，删除 image 时随 FK 级联删行（不依赖 trigger）；blob 文件本身不删。

## 3. 关系、约束与触发器

### 3.1 树关系

- `parent_id` 与 `order_index` 必须同时为 NULL 或同时非 NULL；`order_index >= 0`。
- `parent_id <> id`；同一个父项下 `order_index` 唯一。
- 顶层 Item 无父项；没有独立的“children 列”，`children` 是按 `(order_index, id)` 排序的 `parent_id` 子行。

应用层（`write_item_children`）还保证：父项必须是 `entity`，children 不重复、都存在、不包含 Tag Item、不会形成环；`children` 是**完整有序列表**，传空数组会清空该 parent 的原直接子项。除此之外的“孤儿/共享/环”直接 SQL 写入不由 CHECK 完整表达，正式写路径只能是 `V3Repository`。

### 3.2 行级 CHECK 和唯一索引

| 规则 | 数据库落点 |
|---|---|
| role 集合 | `role IN ('entity','image','file','tag','dir','doc')` |
| entity 的 kind 必填，非 entity 的 kind 必须 NULL | `CHECK ((role='entity') = (kind IS NOT NULL))` |
| 只有 Tag 有 `name_key` | `CHECK ((role='tag') = (name_key IS NOT NULL))` |
| image/file 必须有 blob，其它 role 必须 NULL | `CHECK ((role IN ('image','file')) = (blob_id IS NOT NULL))` |
| kind 的格式 | `CHECK kind IS NULL OR (length 1..64 AND 小写/数字/._- 格式)` |
| Tag 是平坦叶子；标题非空；引用计数非负整数 | role-tag CHECK：parent/order NULL、`length(title)>0`、`json_type(attributes,'$.reference_count')='integer'` 且 `>=0` |
| 同父顺序唯一 | `UNIQUE INDEX items_sibling_order(parent_id, order_index) WHERE parent_id IS NOT NULL` |
| Tag 名唯一（大小写不敏感） | `UNIQUE INDEX items_tag_name_key(name_key) WHERE role='tag'` |
| item_tags 的 tag_id 必须是 Tag | `item_tags_tag_role_insert` / `_update` trigger |
| item_tags 的 item_id 不能是 Tag | 同上 |
| image 必须有 image MIME + 宽高的 blob | `items_image_blob_insert` / `_update` trigger |
| 缩略图的 image 必须是 image role | `item_thumbnails_image_only` trigger |

名称唯一性不建立在 `lower(title)` 上，而是用 JS `toLowerCase()` 生成并存储 `name_key`：这样和旧 v3 的 Tag 语义一致（包括非 ASCII 大小写折叠），并让 `role='tag' AND name_key=?` 能走部分唯一索引。

### 3.3 `reference_count` 的维护

`items(role='tag').attributes.reference_count` 表示这个 Tag 被多少个**内容 Item 通过 `item_tags`** 引用；一个 Item 对同一 Tag 只计一次。顶层/子项都相同，不按子树累计。`attributes.listing` 或 `attributes.steps` 中出现的 TagID **不算**。

- 新 Tag 初始为 0；`addItem(role='tag')` 或 `newTag` 忽略客户端传入的计数。
- `item_tags` INSERT：目标 Tag 的 count +1。
- `DELETE`：目标 Tag 的 count −1（底限 0）。
- `UPDATE OF tag_id` 且 tag_id 改变：旧 Tag −1，新 Tag +1。
- 只更新 attributes 中的 `reference_count`，**不改变 Tag 的 `update_date`**。
- `updateTag` 替换 attributes 时保留当前计数；客户端给的 `reference_count` 不会成为新的权威值。
- 删除 Tag / 内容 Item 时，仓库先显式删 `item_tags`，触发计数下降，再删 `items`。

`item_tags` 没有 `ON DELETE CASCADE` 的原因就在这：SQLite 对级联删除的行不会执行该表上的 DELETE trigger。若依赖 cascade，计数就失去维护。

## 4. 读取模型：`ItemView`

[src/shared/item.ts](../src/shared/item.ts) 中的 `Item` 是 `ItemView` 的别名。它是 discriminated union：

```ts
type ItemBase = {
  id: ItemID
  title: string
  attributes: Attributes
  parent_id: ItemID | null
  order_index: number | null
  blob_id: string | null
  release_date: Date | null
  create_date: Date
  update_date: Date
  children: ItemID[]
  blob: BlobMeta | null
  cover: ItemCover | null
}

type ContentItemView = ItemBase & {
  role: 'entity' | 'image' | 'file' | 'dir' | 'doc'
  kind: string | null
  tags: TagID[]
}

type TagItemView = {
  id: ItemID
  role: 'tag'
  kind: null
  title: string
  attributes: TagAttributes        // Attributes & { reference_count: number }
  parent_id: null
  order_index: null
  blob_id: null
  release_date: Date | null
  create_date: Date
  update_date: Date
  children: []
  blob: null
  cover: null
  // 没有 tags 字段：Tag 不能再被 Tag 标注
}

type ItemView = ContentItemView | TagItemView
```

读取模型的规则：

- `children`：直接子项的 `ItemID[]`，按 `order_index, id` 排；与数据库 `parent_id` 一致，不是可写列。
- `blob`：`blob_id` 的 `BlobMeta`（id、size、mime、width、height）；没有 blob 时为 NULL。
- `cover`：先按顺序找“第一张图片后代”（image Item 自己就是封面图；只沿 entity 子树找）；确保/懒生成它的 384 缩略图，返回 `{image_id, blob_id, width, height}`；没有图片则 NULL。没有 `cover_blob_id` 列。
- `tags` 只存在于 `ContentItemView`。`item_tag_ids(item)` 是读标签的安全 helper：Tag Item 返回 `[]`，不会在 union 上读不存在的字段。
- 日期在线协议是 ISO 字符串；`Item_raw` 是日期为字符串的对应形状，`parseRawItem(s)` 可接受两种形态；客户端 action 响应边界负责把字符串还原为 `Date`。

一个内容 ItemView（线协议里日期是字符串）大致是：

```json
{
  "id": 123,
  "role": "entity",
  "kind": "manga",
  "title": "示例",
  "attributes": { "page_direction": "rtl" },
  "tags": [1466],
  "parent_id": null,
  "order_index": null,
  "blob_id": null,
  "release_date": null,
  "create_date": "2026-12-01T00:00:00.000Z",
  "update_date": "2026-12-02T00:00:00.000Z",
  "children": [124],
  "blob": null,
  "cover": { "image_id": 124, "blob_id": "…", "width": 523, "height": 384 }
}
```

一个 Tag ItemView：

```json
{
  "id": 1466,
  "role": "tag",
  "kind": null,
  "title": "type/manga",
  "attributes": { "tag_color": "red", "quick_tag_order": 1, "reference_count": 93 },
  "parent_id": null,
  "order_index": null,
  "blob_id": null,
  "release_date": null,
  "create_date": "2026-12-01T00:00:00.000Z",
  "update_date": "2026-12-02T00:00:00.000Z",
  "children": [],
  "blob": null,
  "cover": null
}
```

`TagSnapshot` 是另一个小类型：`{id: TagID, title: string, attributes: Attributes}`。它用于 import-option 的 `steps` 等“把标签信息存进 attributes”的场景，不是完整 Tag ItemView；写入这种快照时应去掉服务器字段（见 `to_tag_snapshot`）。旧 `name` 快照形态会在迁移/导入中被改写成 `title`。

## 5. 写入模型

[src/shared/item.ts](../src/shared/item.ts) 的类型和 HTTP Zod 是入口契约；最终约束由 `V3Repository` 和 SQLite 检查。

### 5.1 `addItem`

```ts
type EntityAddInput = {
  role: 'entity'; kind: string; title: string
  attributes?: Attributes; tags?: TagID[]
  release_date?: string | null
  children?: ItemID[]
}
type FileAddInput = {
  role: 'image' | 'file'; blob_id: string; title: string
  attributes?: Attributes; tags?: TagID[]
  release_date?: string | null
}
type DocumentAddInput = {
  role: 'dir' | 'doc'; title: string; parent_id: ItemID
  attributes?: Attributes; tags?: TagID[]; release_date?: string | null
}
type TagAddInput = {
  role: 'tag'; title: string; attributes?: Attributes
  release_date?: string | null
}
```

- `entity` 的 kind 必填；file/image 的 blob_id 必填；Tag 的 title 必填。
- Tag 分支**没有** `tags`、`children`、`kind`、`blob_id`；HTTP 用 strict object，仓库也会对绕过类型的调用做运行时拒绝。
- 新 Tag 的 `attributes` 会合并 `reference_count: 0`；`tags`（内容 Item）去重并保留数组顺序，每个 id 必须指向 role=tag 的 Item。
- 创建 entity 时 `children` 的语义与 update 一样：把它们设为本 parent 的直接子项。

### 5.2 `updateItem` / `updateInLock`

```ts
type ContentItemPatch = {
  title?: string; attributes?: Attributes; tags?: TagID[]
  release_date?: string | null; children?: ItemID[]
}
type TagItemPatch = { title?: string; attributes?: Attributes; release_date?: string | null }
```

- `role`、`kind`、`blob_id` 创建后不可改；`entity` 的子项关系通过 children 列表维护，文档树使用 `moveDocumentNode` 修改父项。
- `attributes` 是**整体替换**，不是深合并；传什么对象就存什么对象（Tag 会另外保留服务器 `reference_count`）。
- `children` 是完整有序列表；移出列表的旧子项变回顶层。重复、不存在、自指、成环、Tag 子项都会被拒绝，父项必须是 entity。
- 写入 `tags` 会先删该 Item 的全部旧关系再按数组顺序插入；重复输入先去重。
- 通用 `updateItem`/`updateInLock` 的 patch 类型是 union，但 payload 没有 role，TypeScript 不能按行判断；仓库会读该 id 的真实 role，所以 **Tag Item 带 tags/children 会被拒绝**，而不是被忽略。
- `updateItem` 更新 `update_date`；`updateInLock` 是锁定期间的不改 `update_date` 更新入口。`updateInLock` 要求当前 repository 处于 lock 状态。
- Tag 专属的 `updateTag` 只接受 `{title?, attributes?}`；它先确认目标是 Tag，再走同一更新逻辑（也会更新 `name_key`）。

### 5.3 删除

- `deleteItem(id)`：不能删有子项的 Item，也不能删仍在父项下的 Item；内容 Item 先删其 `item_tags` 再删行。对 Tag id 等价于删 Tag，会从所有内容 Item 上解除关联并更新受影响 Item 的 `update_date`。
- `deleteItemRecursive(id)`：支持普通顶层树及隐藏根下的任意文档节点。按子树自底向上显式删除 `item_tags` 和 Item，正文与全文索引同步清理，返回删除的 `ItemID[]`。Tag id 返回 `[id]`。
- `deleteTag(id)`：删 Tag Item，解除所有关系并更新受影响 Item 的 `update_date`。
- 删除 Item 不删 blob / 缩略图 blob 文件；image 删除时 `item_thumbnails` 行随 FK cascade 删。
- 删除逻辑不能省掉显式删 `item_tags`：外键无 cascade，且计数 trigger 必须看到 DELETE。

### 5.4 锁定

`lock()` / `unlock()` 是 repository 实例内的布尔状态，不持久化、不跨进程。锁定期间 HTTP action 只允许 `updateInLock`、`unlock`、`getItems`；`updateInLock` 不更新 `update_date`。批量转换用它对一批 Item 做“一个锁下的多次更新”，并在批次间 unlock/relock 让别的读写能插入。

## 6. ID、时间与名称

- `ItemID` 和 `TagID` 都是数字品牌类型；`TagID` 现在直接是 `ItemID` 的别名。新增行用当前 `max(id)+1`，不是 `AUTOINCREMENT` 序列。
- `ItemID` 会嵌在 `attributes.last_read_position` 等数据里，导入时 Item `source_id` 原样保留；冲突会拒绝整个操作。Tag 旧 ID 会冲突，所以迁移/导入会分配新 ID 并重写引用（见下节）。
- `create_date`、`update_date` 非空；`release_date` 可空。它们在线协议中是 ISO 字符串，在 SQLite 是 epoch 毫秒。
- Tag 名称唯一性与查询用 `name_key`，不是直接 `lower(title)`；`title` 保留用户输入的大小写。非 Tag 的 Item 可以拥有和 Tag 相同的 title。
- Tag `attributes.reference_count` 是服务器保留字段；普通 attributes 查询仍可直接读取它。

## 7. 版本与迁移

- storage format：`version.json = 4`；SQLite schema：`PRAGMA user_version = 3`。v4 的 blob 由 YAML 的 `blob_storage_path` 和位置配置定位。
- storage v3（旧 blob 布局）需要显式运行 `npm run v3:migrate-blob-layout`：把 `<storage_path>/blobs/<id 分片>` 复制并验证到 `<blob_storage_path>/source/`，之后才把 `version.json` 改为 4，最后清理旧 hash 分片；失败时原 v3 storage 保留可读。新代码拒绝直接打开未迁移的 v3。
- 启动时对每个配置了 location 的 purpose 检查 `<blob_storage_path>/<purpose>` 是否存在；若存在则打印自定义与默认两个路径并硬失败（无 bypass，必须由用户处理）。
- 初次打开空目录会按完整 DDL 建 schema；打开任一 v1 库会自动执行一次 `migrate_v3_schema_v1_to_v2`；打开 user_version 0 且有未知表会拒绝；未知版本也会拒绝。
- v1 由旧 Tag 迁移逻辑直接重建到当前 schema。v2 通过 [v2-to-v3.ts](../src/server/migrations/v2-to-v3.ts) 重建 `items`、保留关联表、建立正文表并回填标题索引。两条路径均在完整性校验通过后提交，失败回滚。
- v1 的独立 `tags` 行变成 `role='tag'` 的 Item：`name → title`、保留 `name_key`，attributes 增加 `reference_count`；旧 tag id 与 item id 冲突，所以按旧 tag id 升序重新分配到 `旧 max(items.id)+1` 起的新 ID。
- 同时重写所有已保存引用：`item_tags.tag_id`；`attributes.listing` 的 `value_table[*].input[*].value` 与 `client_filter_rules[*].init_value.input[*].value`；`attributes.steps` 的 `tag/from/to.id`，并把旧快照的 `name` 改成 `title`。不是全局替换数字。
- 分配新 Tag ID 时会跳过 `listing` / `steps` 中仍引用的旧 TagID。这样早已删除的 Tag 留下的悬空引用不会恰好命中一个新 Tag；悬空值保持不变。
- 迁移会重算/验证 `reference_count`（新 Tag 以 0 插入，`item_tags` INSERT trigger 累加；另跑一致性查询）、`PRAGMA foreign_key_check` 和 `integrity_check`。
- storage v3→v4 的 blob 布局迁移不改 DB 的 tables/columns；只是文件布局和 `version.json` 的版本变化（见上）。
- 浏览器 `localStorage` 的 `LISTING_DATA_VERSION` 从 2 升到 3：旧列表偏好里的 TagID 不再直接信，下一次读取回到默认设置；数据库里的 saved-query `attributes.listing` 已随迁移改好。

## 8. 与 archive v2 的对应

archive v2 是外部线格式，不是内部表的 dump，详见 [repo-export.md](./repo-export.md)。要点：

- 归档的 `items` 只含 `entity/image/file`；顶层 `tags` 每项 `{source_id, name, attributes}`，导入后成为 Tag Item。
- 归档 Item 的 `source_id` 原样成为 `items.id`，冲突就拒绝整个导入；归档 Tag 的 `source_id` 若未被任何 Item 占用可沿用，否则分配到最大 Item id 之后。
- item 的 `tags` 是名称数组，导入时按名称映射到 Tag id，再变成 `item_tags.position`。
- 导入还按同样的结构化规则重写 `attributes.listing` / `attributes.steps`；旧快照的 `name` 变 `title`。archive 中 Tag attributes 的 `reference_count` 不信任、不保留，导入后按实际关系重算。
- 导入的 file_pool 原始文件按 `purpose='source'` 写到 blob storage（配置的 location 也可以）；archive 本身不记录 location，导出时按全局 blob 身份读取。
- Tag ID 分配同样会跳过归档或目标存储的 `listing/steps` 里仍引用的旧 TagID，防止悬空引用被新 Tag 意外接管。

## 9. 这些规则由谁执行

- `src/shared/item.ts`：`ItemRole`、`ContentItemView` / `TagItemView`、`ItemAddInput` / `ItemPatch`、`item_tag_ids`、`with_item_tags`。
- `src/shared/tag.ts`：`Tag = TagItemView`、`TagID`、`TagSnapshot`、`to_tag_snapshot`。
- `src/shared/attributes.ts`：`Attributes`、`TagAttributes`。
- `src/server/schema.ts`：表、CHECK、索引、trigger、schema version。
- `src/server/repo/repository.ts`：事务写入、关系顺序、删除、计数维护后的读取、Tag API。
- `src/server/migrations/v1-to-v2.ts`：schema v1 → v2；`src/server/tag-id-rewrite.ts`：listing/steps 的结构化 TagID 重写与引用收集。
- `src/server/blob-store.ts`：purpose 路径规则、多位置读写/遍历与冲突校验；`src/server/config.ts`：YAML 配置加载；`src/server/storage-migration.ts`：storage v3→v4 blob 布局迁移。
- `src/server/archive/import-repo.ts`：archive → 内部模型、Tag ID 映射、blob/attribute 重写。
