# SQLite 数据层设计备忘（v3）

> 状态：设计备忘，尚未实施；当前运行时仍使用 v2 的 JSON 文件存储与内存 `ItemPool`。
>
> 本文借用 [Laibrary](../../laibrary) 的数据建模与文件处理思路。v3 是全新的初始格式，不是 v2 的增量补丁。

## 1. 已确定的方向

- **泛用 Item 数据基座**：`items` 的公共列只表达通用实体、树、attributes、blob 引用和日期；role/kind 专属的东西不进入公共列。
- **role / kind**：`role` 表示存储形态；`kind` 只用于 entity 的开放语义类型，例如漫画是 `role='entity', kind='manga'`，不是 `role='manga'`。
- Node 要求提高到 `>=26.13.1`，与 Laibrary 对齐。
- 使用 Node 内置的 `node:sqlite`，不引入 ORM；写一个很小的 repository / query 层。
- `node:sqlite` 的查询 API 是同步的（`DatabaseSync`）。在线服务最终要用 dedicated DB Worker；**实施顺序是先完成 `.repo.tar` 的完整导入，再考虑并发 Worker**。导入是离线命令，可以先用 `DatabaseSync`。
- 查询全部 SQL 化：filter、sort、keyset 分页全部编译成 SQL，不保留 JS 全表过滤 fallback。
- v3 没有 v2 → v3 updater。v3 不读 v2 的 JSON/文件池；旧数据只通过已经做好的 `.repo.tar` 导出/导入进入 v3。
- Zod 只用于输入/导入边界校验；通过后进入数据库的数据视为可信、确定性的规范化数据。

## 2. v3 存储布局

v3 是全新的初始格式，初始版本就是 3，不接入现有 `update-storage` / `update()` 的升级链。

```text
storage/
  version.json      # 3
  myrepository.db
  blobs/
    <hash[0:2]>/<hash[2:4]>/<hash>
  myrepository.db-wal   # 运行时可能有
  myrepository.db-shm   # 运行时可能有
```

- v3 运行时只依赖 `version.json` + `myrepository.db` + `blobs/`，不再读取 `files/`、`item-pool/`、`tag-pool/`。
- `version.json` 继续负责存储格式版本（v3 下初始值就是 3）；SQLite schema 版本可另外用 `PRAGMA user_version`。
- WAL 模式下的 `-wal` / `-shm` 是 SQLite 的正常配套文件，不算额外数据源。
- v3 runtime 不再需要 `FILEPOOL_PATH`；文件根目录从 `storage_path/blobs` 派生。
- 新安装可以直接建空 v3 库；要带入旧 MyRepository 的 Item 树，先用现有的“导出”生成 `*.repo.tar`，再由 v3 导入。v3 不读旧 v2 的 `item-pool` / `tag-pool` / `files`。
- 现有的 v1 → v2 update 链保持原样，不为 v3 改版本链。
- 后续若 v3 之后还要升级格式，再在那个基础上设计 updater。
- `.repo.tar` 就是 v3 的数据来源（见 [repo-export.md](./repo-export.md)）：归档的 `structure.json` + `file_pool/` 由导入器转换成 v3 数据库和 blobs。一个归档只包含一个顶层祖先的 Item 树；多个顶层树需分别导出、导入。
- 当前 v1 归档到完整导入之间还有缺口（没有 role/kind、Tag 只有名称），见 §8.4。

## 3. 泛用 Item 模型：role / kind / attributes

### 3.1 意义

- 每行 `items` 都是同一种通用实体；不因图片、文本、音频、视频而换表。
- `role` 是**存储形态**，由核心 schema 限定（封闭集合）：
  - `entity`：带开放语义类型的复合/插件内容，必须有 `kind`。例如 `kind='manga'`。
  - `image`：图片 Item，必须有 image blob。
  - `file`：任意 MIME 的文件 Item，必须有 blob。
  - 后续可按需要引入 Laibrary 的 `page` / `text-block` / `text-heading-*` / `text-list` / `text-todo` / `itemlink` / `database` / `tag` 等 role；不要因为当前 MyRepository 主要是图片，就新增 image-specific role。
  - v3 初期最终允许的 role 白名单随迁移映射确定；本备忘不把 Laibrary 的全部 role 无条件抄进来。
- `kind` 是**开放语义类型**，只有 `entity` 才非空：
  - 例如 `manga`、`novel`、`saved-query` 等。
  - 服务端不理解具体 kind 的 UI 行为；客户端按 kind registry 决定外观/opener。
  - DB 可以约束格式（小写 slug）；不要维护一个封闭的 kind 枚举。
- `attributes` 是开放 JSON，按 role/kind 约定其结构：
  - image 的 `display_width` / `align` / `caption` / `filename` 等展示信息在 attributes。
  - manga 的 `book_texture`、`page_direction`、阅读位置等在 attributes。
  - 通用 `items` 不增加这些字段的列。

### 3.2 公共列

```sql
CREATE TABLE items (
  id INTEGER PRIMARY KEY,
  role TEXT NOT NULL,
  kind TEXT,
  title TEXT NOT NULL,
  attributes TEXT NOT NULL
    CHECK (json_valid(attributes) AND json_type(attributes) = 'object'),

  parent_id INTEGER REFERENCES items(id),
  order_index INTEGER,

  blob_id TEXT REFERENCES blobs(id),

  release_date INTEGER,
  create_date INTEGER NOT NULL,
  update_date INTEGER NOT NULL,

  CHECK ((role = 'entity') = (kind IS NOT NULL)),
  CHECK ((role IN ('image', 'file')) = (blob_id IS NOT NULL)),
  CHECK (kind IS NULL OR kind GLOB '[a-z]*')
);

CREATE INDEX items_parent_order
  ON items(parent_id, order_index, id);

CREATE UNIQUE INDEX items_sibling_order
  ON items(parent_id, order_index)
  WHERE parent_id IS NOT NULL;
```

- `blob_id` 是通用引用；MIME、大小、尺寸从 blob 读，不在 items 上放 `mime` / `width` / `height`。
- `role` 的完整 CHECK 白名单和 `kind` 的格式在真正建表时补齐；上面的检查只示意结构关系。
- `target_id`（itemlink 目标）、`unity_name` 等 Laibrary 字段是后续对齐议题，暂不在本轮引入。
- 顶层 Item：`parent_id = NULL`、`order_index = NULL`；子项按父项的 `order_index` 排序，`id` 决胜。
- 不再同时在父项里存 children 数组和子项里存 parent 字段；关系只有 `parent_id + order_index` 一份。
- 不再有 `original` 的“文件 / 子项数组 / null”三态联合列：文件引用走 `blob_id`，子项关系走 parent/order。
- 旧 `Item.original` / `Item.parent` 最多保留为 API 兼容层，不是数据库事实源。

### 3.3 当前数据结构的关系

- `items` 是上层通用实体；`Tag` 目前仍先用独立的 `tags` 表 + `item_tags` 关系（见 §5），因为旧 `attributes.listing` / `attributes.steps` 里也嵌着旧 TagID，直接并入 items 需要全量重映射。长期“一切皆 Item”、Tag 成为 `role='tag'` 是后续独立迁移。
- file/image 是 Item；原始字节是 blob；缩略图是 image 的派生表，不是 Item。
- `items`、`blobs`、`tags`、`item_tags`、`item_thumbnails` 之外不需要另一个“文件表”或“封面表”。

## 4. Blob、文件与缩略图

### 4.1 Blob 与 MIME

```sql
CREATE TABLE blobs (
  id TEXT PRIMARY KEY,           -- SHA-256 hex
  size INTEGER NOT NULL,
  mime TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  create_date INTEGER NOT NULL
);
```

- blob 是**不可变字节**；身份是内容 SHA-256；磁盘路径按 hash 扇出。
- 原图、附件、缩略图共用一个 blob 池；内容相同即去重。
- `width` / `height` 是 **blob 的可选固有几何元数据**，不是 Item 的字段。图片（以及以后的视频等有像素尺寸的媒体）有值，文本/音频/PDF 等通常为 NULL。它不要求所有 MIME 都有尺寸；以后 duration/codec 等 MIME-specific 元数据也不能成为 `items` 的公共列。
- `image` Item 要求 blob.mime 以 `image/` 开头且 width/height 非空；`file` Item 可装任意 MIME。
- 文件先落盘、后写行；删除 Item 不立即删文件。GC 按 `items.blob_id` + `item_thumbnails.blob_id` 的引用和宽限期清理。
- 读取走稳定 URL，支持不可变缓存、ETag 和 Range。

### 4.2 缩略图表

```sql
CREATE TABLE item_thumbnails (
  image_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  size INTEGER NOT NULL,
  blob_id TEXT NOT NULL REFERENCES blobs(id),
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  create_date INTEGER NOT NULL,
  PRIMARY KEY (image_id, size),
  CHECK (size IN (96, 384, 800, 1440))
);
```

- 只有图片才有缩略图行；它是派生缓存，不是 Item。
- 访问时懒生成：查表 → 没有则 sharp 读原 blob → 旋转/白底/等比缩小（不放大）→ AVIF → 入 blob 池 → 写行。
- 同进程按 `(image_id, size)` 的 in-flight Promise 去重；唯一约束兜底。
- 删除 image 级联删缩略图行；缩略图 blob 由 GC 回收。

### 4.3 封面不再有专用列

- **v3 不保留 `cover_blob_id`、`cover_width`、`cover_height`。** 它们不是独立数据，而是第一张图片的缩略图缓存。
- Laibrary 也没有 cover 列：它用 `thumbnails` 表，由 UI 找第一张 image 子项，取 `size=384` 的缩略图。MyRepository 的话，因为存在嵌套容器，派生规则应为“按顺序的第一张图片后代”；找不到图片则显示占位，不生成封面行。
- 旧的 `cover` 文件是 300px 缩略图；源图都在，v3 可按需重新生成 384px 缩略图。旧 cover 不再作为 Item 正式数据；若为了字节不丢而导入，最多作为暂时无引用的 blob，由 GC 处理。
- API 可以在响应里计算并返回 `cover` / `cover_width` / `cover_height` 作为**视图字段**，兼容旧前端；它们不是 items 的列。
- 只有以后要支持用户手动选封面时，才引入 `cover_image_id`（指向一个 image Item），而不是重新引入 cover blob 字段。

## 5. tags 与 item_tags

```sql
CREATE TABLE tags (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE, -- JS toLowerCase 后
  attributes TEXT NOT NULL
    CHECK (json_valid(attributes) AND json_type(attributes) = 'object')
);

CREATE TABLE item_tags (
  item_id INTEGER NOT NULL REFERENCES items(id),
  tag_id INTEGER NOT NULL REFERENCES tags(id),
  position INTEGER NOT NULL,
  PRIMARY KEY (item_id, tag_id),
  UNIQUE (item_id, position)
);

CREATE INDEX item_tags_by_tag ON item_tags(tag_id, item_id);
```

- 旧 Item 的 `tags` 数组按原顺序转成 `item_tags.position`。
- `name_key` 由 JS 按当前的 `toLowerTagname()` 计算；SQLite 的 `lower()` 只覆盖 ASCII，不能直接替代。
- 第一阶段的完整迁移保留旧 TagID。旧 saved-query 的 `attributes.listing` 字符串和 `attributes.steps` 里有旧 TagID，直接“一切皆 Item”会迫使这些嵌套 JSON 和浏览器本地状态一起重映射，不应混入数据迁移。Tag 成为 `role='tag'` Item 留到以后单独迁移。

## 6. 查询：全部 SQL 过滤、排序、分页

v3 不保留 `ItemFilterCond` / `hasRequiredMultiOriginal` / `ItemPool.index` 这套内存过滤排序路径。`listingItemAdvanced` 以及 `listingItemAdvancedIds` 的 `extra_condition`（bulk transform 的 `bulk_transform_would_change`）都要编译成 SQL；不能隐藏 JS 全表扫描。实施顺序上，这部分在完整数据迁移之后。

### 6.1 filter 规则的翻译

- `title`：当前是大小写敏感的 `includes`，用 `instr(title, ?) > 0` 之类保持语义，不要直接套 `LIKE`。
- `parent` / `is_child_item` / `has_multi_original` / `child_count`：转成 `parent_id` 条件或 `EXISTS` / 子查询计数。
- `has_tag` / `empty_tag`：`item_tags` 的 `EXISTS` / `NOT EXISTS`。
- `tag_match_count`：对 `item_tags` 聚合后按 `all / any / none / exactly_one` 转成 `COUNT` 条件。
- `__tagname_contains` / `__tagname_equal`：不能再交给 `compileFilterGroups` 生成 JS predicate；要么先在 SQL 中解析 tag 名称对应的 tag id，要么 join `tags`/`items`。
- `attribute_exists`：JSON1 `json_type(attributes, ?) IS NOT NULL`。
- `attribute_equal`：JSON1 按类型比较；数组比较完整内容，不能只比较 `json_extract` 的文本。
- `date_range` / `empty_release_date`：日期存 epoch ms；NULL 日期在升序/降序中的位置要显式定义。
- `attribute_object_match`：JSON1 递归编译，详见 6.2。
- 如果后续加入 role / kind 过滤，直接编译为对 `items.role` / `items.kind` 的等值条件。
- 现有逐规则 `logic` / `invert` 和 group 的 `logic` / `invert` 组合要逐字复现，不能简单把所有 rules 套一个普通 AND/OR。

测试时先保留旧 `ItemPool` / `ItemFilterCond` 作为测试 oracle，对同一批 fixture 比较新旧结果；全部通过后再删除旧 JS 过滤代码，不长期保留两条运行时路径。

### 6.2 `attribute_object_match`

当前 `matchAttributeObject()` 是“部分对象匹配”：`match` 中出现的键必须存在且相等，实际对象可以有额外键；实际值或 match 值不是普通对象时返回 false；空 match、空嵌套对象、数组 match 也都返回 false。

v3 把它编译成 JSON1 布尔表达式，不把 attributes 取到 JS 匹配，也不用 `db.function()` 注册 JS 回调。例如：

```ts
{
  name: 'attribute_object_match',
  input: { attr_name: 'book_texture', match: { mode: 'no-spine' } },
}
```

编译成类似：

```sql
json_type(attributes, ?) = 'object'            -- $."book_texture"
AND json_type(attributes, ?) = 'text'         -- $."book_texture"."mode"
AND json_extract(attributes, ?) = ?            -- 'no-spine'
```

路径和值都参数绑定，不把字段名直接拼进 SQL。`attr_name` 是一个完整 key（`a.b` 是名字里带点的单个属性，不是嵌套路径）；path 由 helper 按 JSON1 的 quoted-label 规则生成并用测试覆盖。

| `match` 里的值 | SQL 条件 |
|---|---|
| 字符串 | `json_type(path) = 'text' AND json_extract(path) = ?` |
| 有限数字 | `json_type(path) IN ('integer', 'real') AND CAST(json_extract(path) AS REAL) = ?` |
| `true` / `false` | `json_type(path) = 'true'` / `'false'` |
| `null` | `json_type(path) = 'null'` |
| 非空对象 | `json_type(path) = 'object'`，再递归检查每个键 |
| 空对象、数组、其他非法 match | 直接编成 `0`（当前 JS 也返回 false） |

- `json_type(path)` 在字段不存在时返回 SQL NULL，在字段显式为 JSON null 时返回 `'null'`，可以区分两者。
- 布尔不能只拿 `json_extract` 的 `1/0` 比，必须同时检查 `json_type`，否则会和数字 `1/0` 混淆。
- 数字接受 `integer` 和 `real`；`NaN`/`Infinity` 不是 `Number.isFinite`，编译为不匹配。
- 实际对象多出额外的键没关系；只检查 `match` 中列出的键。
- path 作为参数绑定；需要支持名字里带 `.`、`"`、空格等字符的顶层 key。

这保证语义在 SQL，但不代表自动有索引：每次 `json_type` / `json_extract` 仍要解析该行 JSON。对经常筛的固定路径可加表达式索引，例如：

```sql
CREATE INDEX idx_items_book_texture_mode
ON items(json_extract(attributes, '$."book_texture"."mode"'));
```

任意用户填的 `attr_name` 不可能全部预建索引。若以后属性筛选成为主要瓶颈，可增加写入方维护的扁平属性索引表（例如 `item_attribute_values(item_id, path, type, value_number, value_text)`），把 `{book_texture:{mode:'no-spine'}}` 编译成多个 `EXISTS` / join。第一版先 JSON1 表达式，保留上扁平索引的余地，不回退到 JS 过滤。

### 6.3 排序与 keyset 分页

- 排序、过滤和分页都在 SQL 完成；不得先用 SQL 取候选再回 JS 过滤/排序。
- 用 `(排序值, id)` 作为唯一排序；NULL 的前后位置必须和旧 UI 逻辑一致并有测试固定。
- `after_id` 是游标：先取得该 id 记录对应的排序字段值和 id，再用 keyset 条件取下一页；不能用 `OFFSET`，也不能因为该 id 不在筛选结果中就当成不存在——当前逻辑是要求 `after_id` 在排序索引里存在。
- 升序/降序都要处理排序值和 id 的方向；相等值用 id 定序，避免翻页重复/漏项。
- 所有过滤进入 SQL `WHERE`，`LIMIT` 在 SQL 取；不在 JS 里造全量 Item 数组再筛选。

## 7. DB Worker：异步边界（数据迁移之后）

`DatabaseSync` 是 Node 内置 `node:sqlite` 的同步 SQLite 连接类：`prepare/get/all/run/exec` 会阻塞当前线程直至 SQLite 返回，不返回 Promise。Node 26 的 node:sqlite 没有异步查询 API。主线程直接使用会阻塞 HTTP 服务，最终需要 DB Worker：

```text
HTTP / Koa / action 主线程
        │ await repo.listItems(...)
        ▼
Dedicated DB Worker Thread
        │ 持有 DatabaseSync
        ▼
myrepository.db / blobs
```

- 实施顺序：**先完成完整数据迁移**（离线命令可同步用 `DatabaseSync`），再设计/上线在线查询的 Worker 层；业务查询代码不要先直接同步调 DB。
- Worker 内创建并持有 `DatabaseSync`，所有 SQLite 操作在 worker 中跑；主线程通过 PostMessage/MessageChannel 的 Promise 接口访问 repository。
- 连接不能跨线程共享；每个 worker 自己打开连接。
- 写事务必须作为一条 worker 请求完整执行：`BEGIN IMMEDIATE` → SQL → `COMMIT/ROLLBACK`，不能被其他请求穿插。
- Worker 请求/响应通过结构化克隆传普通数据；使用分页结果，不一次把整个 Item 表传回主线程。
- Worker 启动/内存有固定开销（粗测常驻一个 worker 约 ~9MB RSS、启动 ~16ms，预热后一次普通消息往返约 ~10–15µs，依机器/负载变化）；worker 长期复用，不做“一查询一 worker”。
- 最终并发形态第一版可用一个 DB worker；以后利用 WAL 的读并发时，使用 1 个 writer worker + 多个只读 reader worker，各自独立连接。单连接内 SQLite 仍然串行；WAL 不是同连接异步。
- WAL 下读写连接可以互不阻塞，写者仍只有一个；读事务要短，避免长期阻塞 checkpoint。
- 建议连接设置：`PRAGMA journal_mode = WAL`、`PRAGMA foreign_keys = ON`、`PRAGMA busy_timeout = ...`，写事务 `BEGIN IMMEDIATE`。
- 文件 I/O、sharp、blob 写入在事务之外异步处理；事务只包短的元数据读写。
- 放弃 `sqlite3` npm (libuv) + Promise 路线：最终选原生 `node:sqlite`。sqlite3 的 libuv 池是共享的（默认 4 线程），慢查询可能拖累其他异步 I/O；且其同连接多语句默认 parallelize，需要自己维护事务/连接队列。Worker 方案的线程归属、事务顺序和内置依赖更可控。

## 8. 完整数据迁移：导入 `.repo.tar`

v3 是全新库，迁移 = 把旧 MyRepository 的 `.repo.tar` 导入 v3。**没有 `v2 → v3` updater，也没有直接读取旧 `item-pool` / `tag-pool` / `files` 的迁移器。** 旧数据的唯一入口是已经实现的“导出”归档。

### 8.1 归档内容

- `structure.json`：v1 文档，包含 `format` / `version` / `exported_at` / `root` / `items` / `tags`（字段见 [repo-export.md](./repo-export.md)）。
- 每个 item 节点：`key`（归档内 key）、`source_id`（旧 ItemID，仅追溯）、`title`、`attributes`、`tags`（Tag 名字）、`children`（key 序）、`file`（`file_pool/...`）、`cover`、`cover_width`、`cover_height`、日期。
- 顶层 `tags`：`{name, attributes}`。
- `file_pool/`：该导出树引用到的文件，包括 `book_texture` 引用的文件；导出根是点击项的顶层祖先，所以一个归档是一整棵顶层树。

### 8.2 从 `.repo.tar` 映射到 v3

| structure.json | v3 |
|---|---|
| `root` + `children` 的 key | 为每个 item 生成新的整数 `items.id`；root `parent_id = NULL` |
| item `key` | 仅用于本次导入的 key → 新 ItemID 映射，不写成 DB 主键 |
| `source_id` | 仅作导入报告/追溯，不当 v3 主键，也不依赖它跨归档唯一 |
| `title` | `items.title` |
| `attributes` | JSON TEXT；其中 `book_texture` 等文件引用改写为 blob id（见下） |
| `tags: string[]` | 按 `name_key` get-or-create `tags` 行 → `item_tags`，保持原顺序 position |
| `children` | 子项 `parent_id = 当前新 id`，`order_index = 数组下标` |
| `file: file_pool/...` | 对归档文件计算 SHA-256 → `blobs.id`，写 `items.blob_id` |
| `cover` / `cover_width` / `cover_height` | 不写入 Item；封面是派生视图，见 §4.3 |
| 日期字符串 | epoch ms INTEGER；`release_date` 可 NULL |
| 顶层 `tags[].name/attributes` | `tags` 表：`name_key` + JSON attributes |

- 导入期只建立一次 `archive_path → blob_id` 的临时 Map（例如 `file_pool/12.jpg → 68be…`），用来填 `file` 和改写 attributes（`cover` 字段不使用）；**没有持久化的 legacy FileID 表**。旧 `FileID` 只是 v2 文件池的文件名，不再进入 v3 的 ID 体系。
- `book_texture` 的 `sources`、`assets.faces`、`assets.thumbs` 等中的 `file_id` 按导出时放进 `file_pool` 的对应路径映射到 blob id；建议字段名一并改成 `blob_id`。它内部的 width/height 是 book_texture 自己的领域 JSON，可以保留。
- 旧 image attributes 中的 `width` / `height` 是 blob 的固有元数据，导入时归入 `blobs.width/height`（也以实际图片元数据为准），不要继续当作通用 Item 字段；`orientation` 等展示属性可以留在 image attributes。
- 归档里的 `cover` 文件是旧 300px 派生缓存，不是要导入的封面字段；可在完整字节迁移时留作未引用 blob，最终由 GC 处理。
- 归档只含该导出树可达的文件；旧文件池里不在导出树内的孤儿文件没有进入归档，这是导出/导入路径的预期边界。多个顶层树通过多次导出/导入合并；相同内容的文件按 blob hash 去重，Tag 按 name 复用。

### 8.3 导入流程

1. 打开 tar，读出 `structure.json` 和 `file_pool`；先用 Zod 校验文档格式和路径安全（见 §9）。
2. 对 `file_pool` 的文件计算 SHA-256，写入 staging `blobs/`，建立 `archive_path → blob_id`。相同内容只存一次。
3. 校验引用关系：root key 存在、item key 唯一、children 存在且不重复、无环、每个 item 最多一个父项、Tag 名字可解析、所有文件引用都在归档内。
4. 为新 Item 分配 v3 ID；把 children 写成 `parent_id + order_index`；生成 `item_tags`；转换日期。
5. 改写 attributes 内的文件引用为 blob id；不写 cover 列。
6. 在 staging 的 `myrepository.db` 里单事务写入；校验 count、FK、`PRAGMA foreign_key_check` / `integrity_check`。
7. 成功后写 `version.json = 3`，切换使用 v3 存储；失败清理 staging，不产生半成品。旧 v2 数据保持原样；它们不会由 v3 读取。
8. 这是导入命令，不是 `update-storage` updater；现有 v1 → v2 的 update 流程不变。

### 8.4 导入前还要补的归档字段

当前的 v1 `.repo.tar` 足够表达 Item 树、文件、attributes 和按名字的 Tag，但有两个和 v3 新设计相关的缺口：

1. **role / kind 不在 structure.json 里。** v3 引入 role/kind 后，导入必须知道每个 Item 是 `entity`（以及 kind 是什么）、`image` 还是 `file`。`image` / `file` 可由 MIME 推断，但仅凭旧 `children` 无法可靠区分 manga 和其他 entity，saved-query 之类的无文件 Item 也需要明确归类。应在导出器中补写 `role` / `kind`，或为旧 v1 归档定一个显式映射表；不要靠猜测。
2. **顶层 tags 没有旧 TagID。** 旧 `attributes.listing`（8 个）和 `attributes.steps`（2 个）字符串里嵌着数字 TagID，而 `structure.json` 顶层 tags 只有 name/attributes。按名字新建 Tag 后，这些数字不再指向同一个 Tag。若需要保留 saved-query 的过滤条件，需要在顶层 tag 定义中补 `source_id`（旧 TagID），由导入器映射回旧 TagID，或明确改写这些嵌套值；否则只能接受 saved-query 的 Tag 引用失效这一损失。

这两项（以及 role 白名单的最终枚举）是真正实现 v3 导入前要先定下的归档格式变更。

## 9. Zod：只做输入校验

Zod 只用于外部输入边界，而不是每次查询的运行时层：

- 新增 `zod` 为**直接依赖**（node_modules 里现有的 zod 只是其他包的传递依赖旧版本）。
- `RepoArchiveSchema`：校验 `.repo.tar` 的 `structure.json`——`format` / `version` 字面量、`exported_at`、`root`、每个 item 的 key/title/attributes/tags/children/file/日期/cover、顶层 tags、路径格式。未知版本或未知字段直接报错，避免静默丢字段。
- `superRefine` 或单独的函数做全图检查：所有 key 唯一、root 存在、children key 存在且不重复、无环、每个 item 只有一个父项、tag 名字可解析、file 路径在 `file_pool` 内存在、日期合法。
- Zod 主要做单记录/文档结构；关系完整性、SQLite CHECK、FK、唯一索引和 `PRAGMA foreign_key_check` / `integrity_check` 是数据库级不变量，不能只靠 Zod。
- **校验通过并规范化后入库的数据不再用 Zod 反复 parse**；查询读回时也不做 Zod 校验。DB 约束不是“不信 Zod”，而是 schema 的最后防线。
- 不再需要读取 v2 `item-pool` 的 `V2ItemSchema` / `V2TagSchema`：v3 不解析旧存储文件，只解析 `.repo.tar` 的导入文档。

## 10. 实施顺序与暂定事项

1. v3 初始 schema + `.repo.tar` 导入器 + `RepoArchiveSchema` +（必要的）归档 role/kind 与 Tag source_id 扩展；先完成完整导入和校验报告，不做 Worker 并发。
2. 把 listing/filter/sort/keyset 全部编译为 SQL，用旧 `ItemPool` / `ItemFilterCond` 当测试 oracle，对齐后删除旧 JS 过滤路径。
3. 运行时切换为 SQLite repository，再上 DB Worker 的异步接口；随后考虑 reader worker 池和 WAL 读并发。
4. 迁移文件池到内容寻址 blob 与派生缩略图，清掉旧 FileID 链路（这项与导入器一起做）。
5. 旧 v2 数据先导出 `.repo.tar` 再导入 v3；不走 updater，也不在 v3 中直读 v2 文件。

暂不决定：

- v3 初始 role 白名单的最终清单；归档中没有 role/kind 的老 Item 该怎么办，以及哪些旧 entity 是 `kind='manga'`、哪些保存查询 Item 是何种 kind。
- Tag 从独立表合并为 `role='tag'` Item 时的 ID 重映射，以及嵌套 saved-query JSON / 浏览器状态的迁移。
- 是否引入 Laibrary 的 page/text-block/database/itemlink/unity_name 等扩展能力，以及何时引入。
- 哪些高频 attribute path 需要表达式索引，是否/何时引入通用扁平属性索引表。
- 旧 `original: []` 的语义：JS 的 `has_multi_original` 为 true，但实际没有 children；归档导入时是否统一按“无子项”处理。
- SQLite 多进程/多写者与当前单进程单写者假设的边界。
- Worker 初始一个，后续只读 worker 池与 WAL 的并发策略。
