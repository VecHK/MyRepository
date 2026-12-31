# 数据模型

[返回文档总览](./README.md)

这篇文档描述 v3 的**规范数据模型**：SQLite 里有哪些表、每种 `role` 允许什么形状、写入如何改变关系、读取时如何派生为 `ItemView`，以及系统保留标签和标准 `attributes` 的结构约定。架构取舍见 [design.md](./design.md)，HTTP 接口与查询执行见 [backend.md](./backend.md)，归档格式与旧版本升级见 [migration-and-archive.md](./migration-and-archive.md)。

权威 DDL 在 [src/server/schema.ts](../src/server/schema.ts)（Pack 与偏好 DDL 位于 [src/server/pack/schema.ts](../src/server/pack/schema.ts)，静默损坏记录表位于 [src/server/blob-integrity-schema.ts](../src/server/blob-integrity-schema.ts)，并入 `V3_SCHEMA_SQL`），共享类型在 [src/shared/item.ts](../src/shared/item.ts)、[src/shared/tag.ts](../src/shared/tag.ts)、[src/shared/book-texture.ts](../src/shared/book-texture.ts)、[src/shared/blob-pack.ts](../src/shared/blob-pack.ts) 和 [src/shared/blob-health.ts](../src/shared/blob-health.ts)。

## 1. 模型总览

```text
items (STRICT)
  id, role, kind, title, name_key, attributes,
  parent_id / order_index, blob_id, release_date / create_date / update_date
    │
    ├─ parent_id → items.id          两类树：entity 内容树 / dir+doc 文档树
    ├─ blob_id   → blobs.id          image / file 的原始文件元数据
    ├─ item_tags.item_id → items.id  被标注的内容 Item（非 tag）
    ├─ item_tags.tag_id  → items.id  目标 Tag Item（role='tag'）
    │               └─ 触发器同步维护 tag.attributes.reference_count
    ├─ item_texts.item_id → items.id 文档正文与乐观锁版本号（ON DELETE CASCADE）
    └─ item_fts(rowid)    → items.id FTS5 trigram 虚表（索引非 tag 行的 title + content）

blobs (STRICT)
  id (SHA-256), size, mime, width, height, create_date
    └─ 物理字节由 BlobService 按 purpose 定位（不在 blobs 中记录路径）：
       ├─ 旧独立文件：<purpose 根>/<id[0:2]>/<id[2:4]>/<id>
       └─ Pack 条目 blob_pack_entries → blob_packs：<purpose 根>/.packs/<uuid>.pack

blob_packs / blob_pack_entries / blob_pack_available_segments / blob_pack_retired_segments
  固定 512 MiB 的 Pack 元数据、存活记录、可重用段与待回收段（数据库布局是活跃记录真相）
preferences (key, value)                 服务端运行时偏好（含 Pack 单个 Blob 大小上限）
blob_pack_check_state                    单行深度校验状态与问题报告
blob_integrity_incidents                 校验发现的头/记录 CRC、payload 与 loose 哈希不符记录
blob_pack_gc_files / blob_pack_gc_entries → 视图 blob_gc_locations
  最近一次轻量扫描的 Pack 文件/条目快照与统一物理位置视图

item_thumbnails (STRICT)
  (image_id, size) → items.id (role='image', ON DELETE CASCADE) + blobs.id
```

核心事实：

- **没有独立的 `tags` 表**。Tag 是 `items` 中 `role='tag'` 的行，与内容共用同一个 `ItemID` 主键空间（`TagID` 即 `ItemID` 的类型别名）。
- **Tag 不进入任何树**，也不能再被贴标签：`parent_id`、`order_index` 恒为 `NULL`，不能出现在 `item_tags.item_id` 中。
- **`reference_count` 是冗余缓存**，真实事实来源始终是 `item_tags` 的关联行数。
- **正文与列表元数据分离**：`doc` 的正文存放在 `item_texts`，列表与目录树只读 `items` 元数据，全文搜索通过触发器同步的 `item_fts` 执行。
- **Blob 物理位置不止一种**：同一 Blob 的内容身份仍是 SHA-256；物理副本可以是旧独立文件，也可以是 Pack 中的记录。正常写入在内容已有任意可读副本时复用、不再新增副本；`purpose` 决定无副本时新副本的落点。Pack 的活跃记录与空间状态由数据库表管理，不能仅凭 Pack 文件头推断。

## 2. 表定义

除 FTS5 虚表 `item_fts` 外，所有业务表均为 SQLite `STRICT` 表。

### 2.1 `items`

| 列 | 类型与约束 | 语义 |
|---|---|---|
| `id` | `INTEGER PRIMARY KEY` | `ItemID` / `TagID` 的数字身份，新增取 `MAX(id) + 1`。 |
| `role` | `TEXT NOT NULL` | `'entity'`、`'image'`、`'file'`、`'dir'`、`'doc'`、`'tag'` 之一。 |
| `kind` | `TEXT` | 仅 `role='entity'` 非空；开放的小写 slug（`[a-z][a-z0-9._-]{0,63}`）。 |
| `title` | `TEXT NOT NULL` | 显示标题；`tag` 要求非空，`dir`/`doc` 要求 `trim(title)` 非空。 |
| `name_key` | `TEXT` | 仅 `role='tag'` 非空；存 JS `title.toLowerCase()`，支撑唯一索引与等值查找。 |
| `attributes` | `TEXT NOT NULL` | 合法的 JSON object（`json_type = 'object'`）；`tag` 额外含非负整数 `reference_count`。 |
| `parent_id` | `INTEGER REFERENCES items(id)` | 直接父项 ID；顶层为 `NULL`，禁止自指（`parent_id <> id`）。 |
| `order_index` | `INTEGER` | 同父下的非负顺序号；与 `parent_id` 同时为 `NULL` 或同时非 `NULL`。 |
| `blob_id` | `TEXT REFERENCES blobs(id)` | 仅 `image` / `file` 非空。 |
| `release_date` | `INTEGER` | 可空的发布时间（epoch 毫秒）。 |
| `create_date` / `update_date` | `INTEGER NOT NULL` | 创建与最后修改时间（epoch 毫秒）。 |

`role` 决定每一行的合法形状：

| 字段 / 关系 | `entity` | `image` | `file` | `dir` | `doc` | `tag` |
|---|---:|---:|---:|---:|---:|---:|
| `kind` | 必填 | `NULL` | `NULL` | `NULL` | `NULL` | `NULL` |
| `name_key` | `NULL` | `NULL` | `NULL` | `NULL` | `NULL` | 必填 |
| `blob_id` | `NULL` | 图片 blob | 任意 blob | `NULL` | `NULL` | `NULL` |
| `parent_id` / `order_index` | 可空成对 | 可空成对 | 可空成对 | 仅隐藏根为 `NULL` | 必填（指向 `dir`） | 恒为 `NULL` |
| `title` 约束 | 任意字符串 | 任意字符串 | 任意字符串 | `trim` 后非空 | `trim` 后非空 | 非空 |
| `attributes.reference_count` | 不要求 | 不要求 | 不要求 | 不要求 | 不要求 | 非负整数 |
| 可作为 `item_tags.item_id` | 是 | 是 | 是 | 是 | 是 | **否** |
| 可作为 `item_tags.tag_id` | 否 | 否 | 否 | 否 | 否 | **是** |

### 2.2 `blobs` 与物理位置规则

| 列 | 类型与约束 | 语义 |
|---|---|---|
| `id` | `TEXT PRIMARY KEY` | 64 位小写十六进制 SHA-256，同时作为旧独立文件的磁盘分片文件名与 Pack 记录头中的 Blob ID。 |
| `size` | `INTEGER NOT NULL` | 字节大小（`>= 0`；上传接口拒绝 0 字节空文件）。 |
| `mime` | `TEXT NOT NULL` | 非空 MIME 类型。 |
| `width` / `height` | `INTEGER` | 图片像素宽高（经 EXIF 方向归一）；必须同时为 `NULL` 或同时 `> 0`。 |
| `create_date` | `INTEGER NOT NULL` | 首次写入数据库的时间（epoch 毫秒）。 |

`blobs` 表**不记录物理文件路径**。文件落点由写入时的 `purpose`（匹配 `^[a-z0-9_-]+$`，默认 `source`）、`myrepository.local.yaml` 与 `/preferences` 中的 Pack 阈值共同决定：

- `source` 为内置用途，不可在 `blob_storage_locations` 中覆盖，固定写入 `<blob_storage_path>/source/<id[0:2]>/<id[2:4]>/<id>`。
- 其他 `purpose`（如缩略图 `thumbnail`、书封派生图 `derived`）：若配置了 `blob_storage_locations[purpose]` 则直接写入该根目录下的两级分片，否则写入 `<blob_storage_path>/<purpose>/` 下。
- **Pack 落点**：若 `purpose` 在 YAML `blob_pack.purposes` 中，且该内容尚无任何可读副本、大小不超过阈值（`blob.size <= 阈值`，默认 256 MiB）、单条记录能装入 Pack，则新增物理副本写入所属 purpose 根目录下的 `.packs/<uuid>.pack`；否则仍写旧独立文件。已有任意可读副本（旧独立文件或任一 Pack 条目）时直接复用既有元数据，不新增副本；`purpose` 只在完全无副本时决定落点。Pack 文件与表结构见 2.7。
- 读取 `GET /blobs/:id` 时，`BlobService` 先检查该 Blob 的 Pack 条目；若注册 Pack 缺失、截断、不可读、头/记录头异常等，立即触发全局封锁，不再回退旧文件或其它 Pack。只有没有 Pack 条目（或条目已被并发 GC 正常删除）时才遍历旧文件位置（配置的自定义根目录 + `<blob_storage_path>` 下已存在的子目录），最后是 `<blob_storage_path>/source/`。详细运维约束见 [operations.md](./operations.md)。

`blobs` 行与物理副本并非总是 1:1：历史数据或旧独立文件可能让同一 Blob 同时有多个物理副本；Pack 文件固定为 512 MiB，通常包含多个 Blob，扫描按文件整体大小计一次；清理 Pack 条目只回收 Pack 内空间，不直接释放磁盘，只有删除旧独立文件才会直接释放磁盘。`blob_stats` 的统计口径见 2.4 节末尾。

### 2.3 `item_tags`

| 列 | 类型与约束 | 语义 |
|---|---|---|
| `item_id` | `INTEGER NOT NULL REFERENCES items(id)` | 被标记的内容 Item（触发器禁止 `role='tag'`）。 |
| `tag_id` | `INTEGER NOT NULL REFERENCES items(id)` | 目标标签 Item（触发器强制 `role='tag'`）。 |
| `position` | `INTEGER NOT NULL CHECK (position >= 0)` | 该 Item 上的标签排列序号，从 `0` 起。 |

主键为 `(item_id, tag_id)`，另设 `UNIQUE (item_id, position)` 与反向索引 `item_tags_by_tag(tag_id, item_id)`。外键**不设 `ON DELETE CASCADE`**，原因见 3.3 节。

### 2.4 `item_thumbnails`

| 列 | 类型与约束 | 语义 |
|---|---|---|
| `image_id` | `INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE` | 源图片 Item（触发器要求 `role='image'`）。 |
| `size` | `INTEGER NOT NULL CHECK (size IN (96, 384, 800, 1440))` | 缩略图规格；当前 `ItemView.cover` 默认生成并使用 `384`。 |
| `blob_id` | `TEXT NOT NULL REFERENCES blobs(id)` | 缩略图对应的 blob（按 `purpose='thumbnail'` 写入）。 |
| `width` / `height` | `INTEGER NOT NULL CHECK (> 0)` | 缩略图实际像素尺寸。 |
| `create_date` | `INTEGER NOT NULL` | 生成时间（epoch 毫秒）。 |

主键为 `(image_id, size)`。删除图片 Item 时缓存行随外键级联清理，底层文件进入 Blob 引用检查流程。

**Blob 反向索引、清理状态与汇总（Schema 5）**

- `blob_uses` 合并 `items.blob_id`、`item_thumbnails.blob_id` 和 `blob_references(blob_id, item_id, source)`。属性与文档引用按来源去重，允许跟踪目标已缺失的引用。`blob_dirty` 与 `blob_changed` 记录待处理的来源和哈希，写事务提交前增量更新。
- `blob_unreferenced.since` 记录失去最后一个引用的毫秒时间。`blob_gc_state` 保存扫描批次与目录身份；`blob_gc_files` 保存旧独立文件快照，Pack 文件/条目快照另存于 `blob_pack_gc_files` 与 `blob_pack_gc_entries`，并由视图 `blob_gc_locations` 合并为统一的物理位置集合（`kind = 'loose' | 'pack'`）。`blob_gc_history` 与 `blob_gc_pending` 保存清理任务结果及旧独立文件中断恢复所需的移动日志。
- `blob_stats` 是单行派生汇总：`registered_count` / `registered_bytes` 由 `blobs` 的 INSERT、DELETE、size UPDATE 触发器实时维护；`file_count` / `file_bytes` / `unused_count` / `unused_bytes` / `issue_count` 由扫描提交、清理结束和启动恢复时重算：物理文件数与字节含旧独立文件和每个 `present` 的 Pack 文件（按 Pack 文件大小计一次）；无引用/可回收字节为旧独立文件大小与 Pack 候选条目的 payload 长度之和；异常数含旧独立文件、Pack 文件（含未登记 Pack）与 Pack 条目的问题。旧独立文件与 Pack 条目候选被引用恢复清除时分别由 `gc_reset` / `gc_pack_reset` 及对应统计触发器即时扣减；清理结束与扫描提交时整体重算。`getBlobGcStatus` 只读该行，不聚合大表；深度校验结果另存于 `blob_pack_check_state`，不随扫描更新。

### 2.5 `item_texts`

| 列 | 类型与约束 | 语义 |
|---|---|---|
| `item_id` | `INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE` | 关联的内容 Item（新建 `doc` 时自动初始化一行）。 |
| `content` | `TEXT NOT NULL DEFAULT ''` | 纯文本正文（API 禁止包含空字符 `\0`）。 |
| `revision` | `TEXT NOT NULL` | 每次正文变更生成的 UUID 乐观锁令牌。 |

`ItemView` 与文档目录树均不内联 `content`；前端打开文档时按需调用 `getItemText` / `updateItemText`。虽然在线编辑器只针对 `role='doc'`，表结构本身也允许为其他非 `tag` 内容关联检索文本。

### 2.6 `item_fts`

```sql
CREATE VIRTUAL TABLE item_fts USING fts5(
  title, content, tokenize='trigram', content='', contentless_delete=1
);
```

- `rowid` 对应 `items.id`，仅索引 `role <> 'tag'` 的内容行。
- 采用 `trigram` 分词器，支持三字符及以上的中英文子串快速匹配（短于三字符的词由查询编译器回退 `instr(lower(...))`）。
- 开启 `content=''` 与 `contentless_delete=1` 以免在虚表内重复保存一份全量正文，因此更新时必须由触发器将 `title` 与 `content` 两列一并 `INSERT OR REPLACE`。

### 2.7 Pack 容器、偏好与深度校验状态（Schema 8）

第一版 Pack 是可选的小 Blob 容器：只有 YAML `blob_pack.purposes` 中列出的用途，在新增“尚无任何可读副本”的物理副本且大小不超过阈值时才可能写入 Pack。Pack 文件固定 512 MiB（536,870,912 字节），文件头 4096 字节，记录头 64 字节，payload 原样紧跟记录头；没有 Footer、记录级存活标记或 Pack 内索引。数据库布局是活跃记录的唯一真相：数据区 `[4096, 536,870,912)` 必须由 `blob_pack_entries`、`blob_pack_available_segments` 与 `blob_pack_retired_segments` 完整覆盖且不重叠，不得从文件头连续扫描来判断活跃记录。已登记 Pack 的结构异常会使服务进入持久全局封锁；DDL 见 [src/server/pack/schema.ts](../src/server/pack/schema.ts) 和 [src/server/blob-integrity-schema.ts](../src/server/blob-integrity-schema.ts)。

| 表 / 视图 | 关键列与约束 | 语义 |
|---|---|---|
| `preferences` | `key TEXT PRIMARY KEY`, `value TEXT NOT NULL` | 服务端运行时偏好。`blob_pack.threshold_mib` 保存 16、32、64、128、256 之一（MiB），缺省或值异常时按默认 256 MiB 处理。YAML 的启用用途不入库。 |
| `blob_packs` | `id`, `purpose`, `format_version`, `size CHECK (size = 536870912)`, `create_date`；索引 `(purpose, create_date, id)` | 每个 Pack 属于一个 `purpose`，路径为 `<purpose 根>/.packs/<id>.pack`。`purpose` 只存在于 Pack 上，不在可重用段上。 |
| `blob_pack_entries` | `id`, `pack_id`, `blob_id`, `record_offset`, `record_length`, `payload_offset`, `payload_length`, `create_date`；`UNIQUE(pack_id, record_offset)`；`payload_offset = record_offset + 64`、`record_length = payload_length + 64`、`record_offset >= 4096`、`record_offset + record_length <= 536870912` | 一条存活 Pack 记录：`record_offset` 起 64 字节记录头，紧跟 `payload_length` 字节 payload。`blob_id` 引用 `blobs`。结构上同一 Blob 可有多条记录或另有旧独立文件（正常写入经全局去重只新增一份物理副本）。 |
| `blob_pack_available_segments` | `id`, `pack_id`, `offset`, `length`；`UNIQUE(pack_id, offset)`；`offset >= 4096`、`offset + length <= 536870912` | 可重用段。创建 Pack 时立即把整个数据区登记为一条可重用段；写入时删除或切分；归还可与相邻空闲段合并。 |
| `blob_pack_retired_segments` | `location_id PRIMARY KEY`（对应已删除记录的原 id）, `pack_id`, `offset`, `length`；`UNIQUE(pack_id, offset)` | 待回收段：记录已从 `blob_pack_entries` 删除但仍有读取租约的区间。最后一个读取结束后回到可重用段；服务重启时清空旧租约并恢复为可重用段。 |
| `blob_pack_check_state` | 单行 `id = 1`：`checked_at`, `packs`, `files`, `bytes`, `issues`, `error`, `report` | 最近一次独立深度校验的汇总与问题报告；`report` 为 JSON 数组（最多保留前 200 条），`issues` 为问题总数。 |
| `blob_pack_gc_files` | `pack_id PRIMARY KEY`, `purpose`, `registered`, `present`, `size`, `signature`, `issue` | 最近一次成功轻量扫描的 Pack 文件快照（已登记与未登记 Pack）。已登记 Pack 的缺失/截断/头或布局异常会在扫描途中触发封锁并中止，不会发布带这些异常的新快照。 |
| `blob_pack_gc_entries` | `location_id PRIMARY KEY`, `pack_id`, `blob_id`, `purpose`, `record_length`, `payload_length`, `issue`, `candidate UNIQUE` | 最近一次轻量扫描的 Pack 条目行；`purpose` 取自所属 Pack；`issue` 记录 Blob 未登记、大小异常、所属 Pack 异常等；`candidate` 为无引用候选标识（32 位十六进制）。 |
| `blob_gc_locations`（视图） | `kind`（`loose` / `pack`）、`location_key`、`root`、`purpose`、`blob_id`、`size`、`signature`、`issue`、`candidate`、`pack_id`、`location_id`、`record_length` | 合并 `blob_gc_files` 与 `blob_pack_gc_entries` 的物理位置视图。旧独立文件行保留 `root`（缺失占位行的 `root` 为空串、`purpose='missing'`）；Pack 行的 `root` 为空串、`size` 为 payload 长度、`record_length` 为含 64 字节记录头的记录长度；旧独立文件行的 `pack_id` / `location_id` / `record_length` 为 `NULL`。 |
| `blob_integrity_incidents` | `id`, `detected_at`, `resolved_at`, `kind`（`pack-header` / `record-header` / `payload-hash` / `loose-hash`）, `source`, `pack_id`, `blob_id`, `purpose`, `path`, `message`, `detail` | 持久记录校验发现的静默内容不符：Pack 头/CRC、记录头内容/CRC、payload SHA-256、旧独立文件 SHA-256。缺失、截断、不可读、布局或元数据不一致只进入封锁/日志；成功深度校验把对应 `resolved_at` 置值。封锁状态由存储目录下的独立标记文件保存，不随事务回滚。 |

空 Pack 合法且保留：创建 Pack 时整个数据区都已登记为可重用段；即使其中全部内容被清理，第一版也不自动删除空 Pack，文件保留到后续同 purpose 写入复用。Pack 与 SQLite 必须成组备份/恢复；单靠 `.packs` 文件无法重建活跃索引或 Blob 与 Item 的归属关系。Pack 的写入、读取租约、清理与深度校验运行规则见 [operations.md](./operations.md) 第 4 节与第 6.4 节。

## 3. 树、约束与触发器

### 3.1 两类树结构

1. **普通收藏树（`entity` 容器树）**：只有 `role='entity'` 可以拥有 `children`，子项允许是 `entity`、`image`、`file`（禁止 `tag`、`dir`、`doc`）。父子顺序通过向 `addItem` / `updateItem` 传入完整有序 `children: ItemID[]` 维护，仓库在事务内先释放原直接子项槽位，再逐项校验存在性、角色与无环后重排 `0..n-1`。
2. **文档树（`dir` / `doc` 树）**：全库仅允许唯一一个顶层 `dir`（`parent_id IS NULL`），由保留标签 `sys/document/root` 定位并在首次调用 `getDocumentTree` 时自动创建。用户创建的 `dir` 与 `doc` 必须挂在某个 `dir` 下；移动节点使用 `moveDocumentNode`，在事务内校验目标 `dir` 及祖先链无环，并将 `order_index` 追加到目标目录末尾（侧栏展示时按“目录优先 → 标题自然序 → ID”排序）。

### 3.2 数据库索引与触发器清单

| 约束 / 对象 | 数据库落点 | 作用 |
|---|---|---|
| 同父顺序与查询索引 | `items_parent_order` + 部分唯一索引 `items_sibling_order` | 加速子项按 `(parent_id, order_index, id)` 读取，禁止同父重号。 |
| kind 过滤 | 部分索引 `items_kind(kind) WHERE kind IS NOT NULL` | 支持 `kind_equal` 精确筛选；精选书架与 Rank 作者查询附带 `kind=author` 时走此索引。 |
| Tag 名称唯一 | 部分唯一索引 `items_tag_name_key(name_key) WHERE role = 'tag'` | 保证 Tag 名称在 JS `toLowerCase()` 语义下全局唯一。 |
| 唯一顶层文档根 | 部分唯一索引 `items_document_root(role) WHERE role = 'dir' AND parent_id IS NULL` | 数据库层保证顶层 `dir` 最多只有一个。 |
| 文档根标签排他保护 | `document_root_tag_only` BEFORE INSERT trigger | 禁止将 `sys/document/root` 标签贴到非顶层 `dir` 的任何 Item 上。 |
| 标签关联角色守卫 | `item_tags_tag_role_insert` / `_update` trigger | 强制 `tag_id` 指向 `tag`、`item_id` 指向非 `tag`。 |
| 标签引用计数同步 | `item_tags_reference_count_insert` / `_delete` / `_update` trigger | 随 `item_tags` 增删改自动加减目标 Tag 的 `$.reference_count`。 |
| 图片与缩略图角色守卫 | `items_image_blob_insert` / `_update`、`item_thumbnails_image_only` trigger | 强制 `image` Item 绑定带宽高的 `image/*` blob，缩略图仅关联 `image` Item。 |
| FTS5 全文索引同步 | `items_index_insert` / `_title` / `_delete` + `text_index_INSERT` / `_UPDATE` / `_DELETE` | 在非 `tag` Item 增删改标题或 `item_texts` 增删改正文时同步维护 `item_fts`。 |

### 3.3 `reference_count` 的维护规则

`items(role='tag').attributes.reference_count` 统计有多少个内容 Item 通过 `item_tags` 关联了该标签（同一 Item 不重复关联，不按父子树累加，也不统计 `attributes` JSON 内嵌的查询或步骤快照）：

- 创建 Tag 时由服务端固定写入 `reference_count: 0`；客户端 payload 中出现 `reference_count` 一律返回 400，不能设置或覆盖。Tag 的用户属性只允许 `quick_tag_order`（非负安全整数）和 `tag_color`（`red`/`orange`/`yellow`/`green`/`blue`/`purple`/`gray`）。`updateTag` 的 `attributes` 是字段级补丁，未出现的键保持不变，`null` 表示删除；更新时自动保留当前 `reference_count`。
- `item_tags` 增删改触发器只更新 `$.reference_count`，**不修改 Tag 自身的 `update_date`**。
- SQLite 外键 `ON DELETE CASCADE` 删除子表行时不会触发子表上的 `DELETE` 触发器；因此 `item_tags` 故意不设级联删除，所有删除入口必须先显式执行 `DELETE FROM item_tags` 再删除 `items` 行。

## 4. 读取模型：`ItemView` 与辅助视图

[src/shared/item.ts](../src/shared/item.ts) 中的 `Item`（即 `ItemView`）是按 `role` 区分的联合类型：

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
  children: ItemID[]        // 派生：直接子项 ID，按 order_index, id 升序
  blob: BlobMeta | null     // 派生：关联 blobs 行的 id/size/mime/width/height
  cover: ItemCover | null   // 派生：首张图片后代的 384px 缩略图 {image_id, blob_id, width, height}
}

type ContentItemView = ItemBase & {
  role: 'entity' | 'image' | 'file' | 'dir' | 'doc'
  kind: string | null
  tags: TagID[]             // 派生：按 item_tags.position 排序
}

type TagItemView = Omit<ItemBase, 'attributes' | 'parent_id' | 'order_index' | 'blob_id' | 'children' | 'blob' | 'cover'> & {
  role: 'tag'
  kind: null
  attributes: TagAttributes // Attributes & { reference_count: number }
  parent_id: null
  order_index: null
  blob_id: null
  children: []
  blob: null
  cover: null
  // 故意不包含 tags 字段
}
```

补充读取契约：

- **`cover` 派生规则**：`image` 以自身为源图，`entity` 沿 `entity` 子树深度优先找到第一张 `image` 后代，其余角色为 `null`；命中源图后由 `ensure_image_thumbnail` 查找或懒生成 `384` 规格缩略图。
- **安全读取标签**：联合类型上使用 `item_tag_ids(item)` 获取 `TagID[]`（对 `TagItemView` 返回 `[]`）。
- **文档专用读取类型**：`getDocumentTree` 返回 `DocumentTree`（`{ root_id: ItemID, nodes: Array<{ id, role: 'dir'|'doc', title, parent_id }> }`，不含隐藏根自身）；`getItemText` 返回 `ItemText`（`{ content: string, revision: string }`）。
- **标签轻量快照**：`TagSnapshot`（`{ id: TagID, title: string, attributes: Attributes }`，通过 `to_tag_snapshot` 剥离 `reference_count`）用于把标签信息嵌入 `import-option` 步骤等 JSON 配置中。

## 5. 写入、删除与保护规则

- **`addItem`**：按 `role` 分支校验（`entity` 必带 `kind`；`image`/`file` 必带已存在的 `blob_id`；`dir`/`doc` 必带有效目录 `parent_id` 且标题非空白，`doc` 同时初始化空 `item_texts` 行并刷新父目录 `update_date`；`tag` 禁止携带 `tags`/`children`/`kind`/`blob_id`，属性只允许 `quick_tag_order` / `tag_color`，出现 `reference_count` 返回 400）。服务端以当前时间写入 `create_date`/`update_date`；创建带 `children` 的 `entity` 时刷新子项 `update_date`。
- **`addItemWithDates`**：迁移专用的创建入口，role 形态与 `addItem` 相同，但必须提供 `create_date`、`update_date` 和 `release_date`（后者可为 `null`）。三个值使用带时区的 ISO 8601 字符串，按毫秒原值写入，不检查先后顺序也不截断；缺失、格式错误或未通过 role 校验时返回 400 且不创建 Item。创建带 `children` 的 `entity`、以及 `dir`/`doc` 时，不会改写任何已有子项或父目录的 `update_date`；原来的 `addItem` 联动语义不变。迁移可直接在创建请求的 `tags` 中写入 `v3_migrated` 和临时标记 `sys/migrating`，创建本身不改变任何 `update_date`。
- **`updateItem` / `updateInLock`**：`role`、`kind`、`blob_id` 创建后不可变；内容 Item 的 `attributes` 为**整体替换**，Tag 的 `attributes` 不能经这两个接口修改（返回 400，必须使用 `updateTag`）；`tags` 去重后全量重插；`children` 仅允许 `entity` 传入并全量重排直接子项。`updateItem` 刷新 `update_date`，`updateInLock` 仅在持锁期间可用且不改 `update_date`。
- **`removeItemTagsWithoutUpdateDate`**：按 `{ id, tag_ids }` 只删除指定标签关联，不删除标签 Item，也不像 `tags` 整体替换那样回写完整标签数组；保留其余标签及其顺序。事务内由触发器维护标签引用计数，不改任何 Item 的 `update_date`。该接口无需 `lock`，但未加入锁白名单；未知或不存在的关联是幂等无操作。
- **`updateTag`**：确认目标是 Tag 后，`title` 与 `attributes` 在同一事务内更新。`attributes` 是字段级补丁：只处理传入的键，未出现键保持不变，`null` 删除该键；仅接受 `quick_tag_order` / `tag_color`，未知键、非法值或 `reference_count` 返回 400。当前 `reference_count` 由服务端保留，触发器和 `item_tags` 维护不变。
- **`moveDocumentNode` 与 `updateItemText`**：文档树父子变更只走 `moveDocumentNode`（同时刷新新旧父目录及自身 `update_date`）。`updateItemText` 校验传入 `revision`：若 `content` 与当前库内完全一致则幂等返回当前 `revision`；否则若 `revision` 不匹配则抛出 HTTP `409` 冲突；写入成功生成新 UUID 并刷新文档 `update_date`。
- **Blob 写入与去重**：Blob 经 `BlobService` 写入；同一 Blob ID 的并发写由进程内 single-flight 串行，写入前先检查是否已有任意可读副本（旧独立文件或 Pack 条目），有则复用既有元数据、不产生新副本。无副本时按 purpose 是否启用 Pack、大小是否满足 `size <= 阈值` 决定写入 Pack 还是旧独立文件；Pack 数据先 `fsync`，再提交 Pack 条目与 `blobs` 元数据事务，同一内容只提交一份新物理副本。清理 Pack 记录只归还 Pack 内空间（仍有读取租约时进入待回收段），删除旧独立文件才直接释放磁盘。任何已登记 Pack 的结构故障会使服务进入持久封锁，只允许 `getStatus`；详见 [operations.md](./operations.md)。
- **删除与系统根保护**：
  - 隐藏文档根 `dir`（`role='dir' AND parent_id IS NULL`）禁止通过 `updateItem` 修改，也禁止通过 `deleteItem` / `deleteItemRecursive` 删除。
  - 系统标签 `sys/document/root` 禁止改名（也不能把其他标签改名为它），且禁止删除。
  - `deleteItem` 仅允许删除无父项且无子项的内容 Item，或删除一个普通 Tag（自动更新所有原关联 Item 的 `update_date` 并清理 `item_tags`）。
  - `deleteItemRecursive` 支持删除顶层收藏树或文档树中的任意非根 `dir`/`doc` 子树，按自底向上顺序先删 `item_tags` 再删 `items`（触发 `item_texts`、`item_thumbnails` 与 `item_fts` 联动清理），返回 `deleted_ids`。

## 6. 系统保留标签与标准 `attributes` 约定

数据库只约束 `attributes` 为合法 JSON 对象，跨前后端与归档迁移复用的领域结构约定集中定义如下：

### 6.1 系统与内置约定标签

| 标签名（`name_key`） | 用途与保护级别 |
|---|---|
| `sys/document/root` | **强保护系统标签**。唯一绑定顶层隐藏文档根 `dir`，数据库触发器与仓库层共同禁止误绑、改名和删除。 |
| `sys/repository_options` | 标记全局单例配置项（`role='entity', kind='repository-options'`）。旧版 `sys/repository_query` 标签在前端首次加载时会自动重命名合并至此。 |
| `sys/repository_import_options` | 标记导入页面的上传选项模板（`role='entity', kind='import-option'`）。 |
| `sys/imported_in_whiteboard` | 标记当前仍停留在导入白板画布上的已导入 Item。 |
| `tbr/*`、`nsfw` | 分别驱动待读队列以及全局内容策略（`nsfw` / `sfw` / `off`）过滤。 |

### 6.2 标准 `attributes` 载荷

1. **仓库选项单例（`kind='repository-options'`，代码见 [query-view-data.ts](../src/web/views/QueryViews/query-view-data.ts)）**
   - `version`: 当前固定为 `2`。
   - `queries`: 一般查询数组 `Array<{ id: number, name: string, index: number, listing: string, view_mode: string | null }>`，其中 `listing` 是序列化后的筛选与排序配置（内含 TagID 选项）。旧版独立的 `kind='saved-query'` Item 会在加载仓库选项时惰性迁移进 `queries` 数组并清理旧项。
   - `sidebar`: `{ query_views_collapsed: boolean, documents_collapsed: boolean, document_expanded_ids: number[], content_policy: 'nsfw' | 'sfw' | 'off' }`。
   - `document_editor`: `{ font_size: 10 | 12 | 16 | 20 | 24 }`（默认 `16`）。
   - `blob_gc`: `{ auto_cleanup_days: 7 | 30 | 365 | null, policy_changed_at: number | null }`，默认两个字段均为 `null`。服务端通过 `setBlobGcPolicy` 单独写入；常规查询和侧栏配置保存会保留当前策略。
   - Pack 单个 Blob 大小上限不在此单例中，而保存在 SQLite `preferences` 表（见 2.7 节），通过 `setBlobPackThreshold` 单独写入。
2. **上传选项与白板坐标（`kind='import-option'` 及白板节点，代码见 [import-option-data.ts](../src/web/views/Import/import-option-data.ts)）**
   - `version`: 当前上传选项结构版本为 `5`；旧结构（v2/v3/v4）会在前端加载时自动补默认值并写回（不会改 `steps` 和坐标）。
   - `steps`: JSON 字符串形式的 `BulkStep[]`，支持标签 `remove` / `append` / `replace`（内嵌 `TagSnapshot`），以及 `set_kind`、`set_attributes`、`set_release_date`（字面值或 JS 表达式），始终作用于根项目。
   - `child_mode`: `'none' | 'same' | 'different'`。`none` 不动子项；`same` 子项使用主 `steps`；`different` 子项使用独立 `child_steps`。
   - `child_depth`: 非负整数，默认 `0` 表示所有层级；`N` 表示包含第 1 层到第 N 层的子项（直接子项为第 1 层，根不计入）。
   - `child_steps`: JSON 字符串形式的子项 `BulkStep[]`，仅在 `child_mode='different'` 时生效。
   - `accept_mode`: `'any' | 'leaf_only' | 'max_depth'`，默认 `any`；`leaf_only` 只接受无子项 Item，`max_depth` 按 `accept_depth` 限制子树最大深度。
   - `accept_depth`: 默认 `1`；`max_depth` 时必须为正整数。根按第 0 层计，`1` 接受根和直接子项，`2` 再包含孙项；超过限制的拖拽/上传在写入前拒绝。
   - `import_whiteboard`: `{ x: number, y: number }`，记录上传选项卡片或已导入节点在白板上的画布坐标。
3. **图书贴图（`book_texture`，代码见 [src/shared/book-texture.ts](../src/shared/book-texture.ts)）**
   - 当前为 `version: 2`，按 `mode` 区分四种并列模式：`complete`（完整展开封皮：左封、书脊、右封）、`spine-no-back`（含正面与书脊、缺失背面）、`custom-spine`（1–2 张封面源图 + 必填 `spine_design` 自定义书脊厚度、底色与文字/图片图层）、`no-spine`（1–2 张平铺封面源图，无自定义书脊设计）。
   - `spine_design.layers` 的图片图层可带可选 `rotation`（`0 | 90 | 180 | 270`，顺时针角度，缺省按 `0`）；`source.crop` 的坐标始终基于原图方向，`rotation` 在裁剪之后作用于裁剪结果。旋转不修改原 Blob，裁剪预览、书脊排版和渲染按旋转后的裁剪结果宽高比计算。
   - `spine_design` 可带可选布尔字段 `hide_mr_logo`（隐藏顶部 MR 标志）和 `hide_item_id`（隐藏底部 ItemID），缺省均为 `false`，即旧设计与新设计默认显示。隐藏标志会把图层内容区的对应边界从 44 释放到 0，隐藏 ItemID 会把下边界从 444 释放到 480；书脊本身的边界和水平范围仍保留，图片/文字图层的拖动、缩放和自动适配都使用当前内容区。开关不会删除 `mark_color` 或图层，也不会自动改写已保存的 `x/y`；重新显示时仅通过显示限位夹取越界图层，交互后再写回坐标。
   - 历史 `{ version: 2, mode: 'no-spine', spine_design }` 数据以及 `version: 1` 贴图在 `parseBookTexture` 读取时自动兼容归一（带合法 `spine_design` 的旧 `no-spine` 归一为 `custom-spine`）。
   - 结构内的 `file_id` 字段沿用历史命名，接口输出 `$blob_<hash>`，读取兼容裸哈希。
4. **阅读器与标签展示属性**
   - `viewed_at`：最近一次手动设定的已读 Unix 毫秒整数，取值范围与 JavaScript `Date` 一致。`setItemViewed` 可显式指定该时间；旧接口仍支持省略时间，`viewed: false`（或设定已读浮层留空）会移除该键。阅读进度由 `last_read_position` 单独记录。
   - 历史 `status/Viewed` 标签可继续用于标签查询。旧书由用户自行补录 `viewed_at`，例如 `{"viewed_at":1735689600000}` 表示 `2025-01-01T00:00:00.000Z`。使用 `updateItem` 补录时需合并原有全部属性。
   - 内容 Item：`page_direction`（`'rtl' | 'ltr'`，翻页方向）、`last_read_position`（上次阅读到的子页 `ItemID`）。
   - Tag Item：`reference_count`（服务端只读维护，外部写入 400）、`tag_color`（标签配色，7 种颜色枚举）、`quick_tag_order`（非负安全整数；存在即启用为快捷标签，按数值升序排序，`0` 表示首位）。

## 7. ID、时间与版本摘要

- **ID 稳定性**：`ItemID` 会被 `last_read_position` 等属性直接引用，导入与升级时始终原样保留内容 Item 的 ID；旧 `TagID` 若发生冲突则分配新 ID，并由 [tag-id-rewrite.ts](../src/server/tag-id-rewrite.ts) 精确重写 `attributes.listing`、`attributes.queries[*].listing` 与 `attributes.steps` 中的标签 ID。
- **时间表示**：`create_date`、`update_date` 非空，`release_date` 可空；数据库存 epoch 毫秒整数，HTTP JSON 传 ISO 8601 字符串，客户端在响应边界还原为 `Date`。
- **版本号**：当前存储目录格式版本 `V3_STORAGE_VERSION = 4`（`version.json`），SQLite Schema 版本 `V3_SCHEMA_VERSION = 8`（`PRAGMA user_version`，含 Pack 表、偏好、深度校验状态、GC 视图与静默损坏记录表）。各版本的自动/显式迁移步骤与 `.repo.tar` 映射规则统一见 [migration-and-archive.md](./migration-and-archive.md)。

## 8. 规则执行落点

- [src/server/schema.ts](../src/server/schema.ts) 与 [src/server/pack/schema.ts](../src/server/pack/schema.ts)：表结构、`STRICT` / `CHECK`、部分唯一索引、引用计数与 FTS5 触发器，以及 Pack/偏好/GC 视图 DDL。
- [src/server/repo/repository.ts](../src/server/repo/repository.ts) 与 [src/server/repo/documents.ts](../src/server/repo/documents.ts)：事务写入、`ItemView` 派生、树无环校验、文档树移动与乐观锁正文更新。
- [src/server/blob-service.ts](../src/server/blob-service.ts) 与 [src/server/pack/](../src/server/pack)：Blob 全局去重、Pack 分配/租约/清理、阈值偏好与深度校验；共享常量在 [src/shared/blob-pack.ts](../src/shared/blob-pack.ts)。
- [src/shared/item.ts](../src/shared/item.ts)、[src/shared/tag.ts](../src/shared/tag.ts)、[src/shared/book-texture.ts](../src/shared/book-texture.ts)：前后端共享读写类型、安全辅助函数与贴图解析器。
- [src/server/tag-id-rewrite.ts](../src/server/tag-id-rewrite.ts)：`listing`、`queries[*].listing` 与 `steps` 内嵌 TagID 的收集与重写。
