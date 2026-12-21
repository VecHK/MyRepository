# SQLite 数据层设计（v3）

> 状态：第一阶段已实现；runtime 与前端已切到 v3 SQLite，旧的 `ItemPool`/JSON 存储只留给旧测试。尚未实现 DB Worker 等后续项。
>
> 本文借用 [Laibrary](../../laibrary) 的数据建模与文件处理思路。v3 是全新的初始格式，不是 v2 的增量补丁。

## 1. 已确定的方向

- **泛用 Item 数据基座**：`items` 的公共列只表达通用实体、树、attributes、blob 引用和日期；role/kind 专属的东西不进入公共列。
- **role / kind**：`role` 表示存储形态；`kind` 只用于 entity 的开放语义类型，例如漫画是 `role='entity', kind='manga'`，不是 `role='manga'`。
- Node 要求提高到 `>=26.13.1`，与 Laibrary 对齐。
- 使用 Node 内置的 `node:sqlite`，不引入 ORM；写一个很小的 repository / query 层。
- `node:sqlite` 的查询 API 是同步的（`DatabaseSync`）。在线服务最终要用 dedicated DB Worker；**第一阶段已完成 `.repo.tar` 导入和 SQL-only 运行时，Worker 留到后续**。当前在线查询仍是在主线程同步调用 `DatabaseSync`。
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
- v2 归档的 role/kind、Tag source_id 等字段已实现；v1 归档会被明确拒绝。

## 3. 泛用 Item 模型：role / kind / attributes

### 3.1 意义

- 每行 `items` 都是同一种通用实体；不因图片、文本、音频、视频而换表。
- `role` 是**存储形态**，由核心 schema 限定（封闭集合）：
  - `entity`：带开放语义类型的复合/插件内容，必须有 `kind`。例如 `kind='manga'`。
  - `image`：图片 Item，必须有 image blob。
  - `file`：任意 MIME 的文件 Item，必须有 blob。
  - 后续可按需要引入 Laibrary 的 `page` / `text-block` / `text-heading-*` / `text-list` / `text-todo` / `itemlink` / `database` / `tag` 等 role；不要因为当前 MyRepository 主要是图片，就新增 image-specific role。
  - 当前 v3.0 的 role 白名单是 `entity` / `image` / `file`；更多 Laibrary role 留给以后。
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

## 8. 第一阶段：数据迁移与导入（已实现）

v3 是全新库。**没有 `v2 → v3` updater，v3 运行时也没有读取旧 `item-pool` / `tag-pool` / `files` 的代码。** 旧数据路径只有：

```text
storage_old (v2 JSON)
  → 旧存储导出器（export-legacy-v2）
  → 每棵顶层树一个 *.repo.tar（archive v2）
  → v3 导入器（import_repo_archives）
storage/ (v3 SQLite + blobs)
```

- **旧存储导出 CLI**：
  `npm run v3:export-legacy -- <legacy_storage> <out_dir> --filepool <legacy_files> [--root <ItemID>] [--json]`
  - 默认给每个 `parent === null` 的顶层 Root 生成一个归档（当前 `storage_old` 为 71 个），`--root` 可只导出某个 Root 的树。
  - 输出文件名 `<根标题>.repo.tar`（冲突时自动加编号）。
  - 它只是“把旧格式导出成归档”，不会写 v3 DB；`storage_old` 保持不变。
  - legacy 分类（只在导出端做，导入端不猜）：文件叶子 → `image`（图片扩展名）或 `file`；有子项的容器 → `entity/manga`；有 `attributes.listing` 的 → `entity/saved-query`；`attributes.steps`/`import_whiteboard` → `entity/import-option`；其他形状报错。
  - 每个归档带全部 Tag（不止当前树用到的），Tag `source_id` 为旧 TagID，Item `source_id` 为旧 ItemID。
- **v3 导入 CLI**（`npm run v3:import`）：
  - 多归档一次性导入：`npm run v3:import -- a.repo.tar b.repo.tar ... --storage <storage>`。
  - 也支持向已有 v3 storage 追加归档；目标不存在/空时新建。导入先在 sibling staging 完成，校验后原子切换；失败不改目标。`--json` 输出机器可读报告。
  - 多个归档合并时：Item `source_id` 必须全局唯一；重复的 all-tags 在 id/name/name_key/attributes 完全相同时接受并跳过，冲突则拒绝；blob 按内容 hash 去重。
  - 旧单归档用法保留：`npm run v3:import -- <archive> [storage_path]`。
  - 归档 v1（旧导出器生成）会报 `unsupported_version`；必须用这个新版导出器重新生成 v2。

### 8.1 实际导入结果（验证）

对当前 `storage_old` 做真实导出并一次性导入临时 v3 storage（随后清理）：

- 71 个归档 → 484 Items（60 entity/manga + 8 saved-query + 2 import-option + 414 image；另有 1 个 image 顶层 root）、36 Tags、3071 条 item_tags、911 个去重 blobs（913 个文件、2 个内容重复）。
- 与旧 JSON 对比：全部 ItemID、parent_id/order_index、Tag 与 attributes、item_tags 顺序、非 book_texture 的 attributes 均一致；`book_texture` 的文件引用已是 64 hex blob id。
- FK / integrity check 干净；向已有 v3 storage 追加剩余归档的结果与一次性导入一致（blob create_date 时间除外）。

### 8.2 ID 策略

- 导入时 `items.id = archive.source_id`，`tags.id = tag.source_id`。
- 原因：旧 `attributes.last_read_position` 存的是 page ItemID；`attributes.listing` / `attributes.steps` 字符串里嵌着数字 TagID。保留数字 ID 后这些**不需要做脆弱的 JSON 深改写**，浏览器 localStorage 里的 TagID 也仍然有效。
- 多归档/追加时 source id 必须与已有记录不冲突；冲突时整个导入失败，不静默编号。
- 后续新建 Item/Tag 使用 `max(id)+1`。

### 8.3 导入处理细节

- 归档 v2：`structure.json` + `file_pool/`，字段见 [repo-export.md](./repo-export.md)。
- `file_pool` 文件名不信任、不按路径落盘；内容经 SHA-256 重新判断地址，写到 `blobs/<hash[0:2]>/<hash[2:4]>/<hash>`。图片元数据由 sharp 读取（EXIF 归一），不信任旧 attributes.
- `book_texture` 的 v1/v2 所有 file_id 取值都改成 blob id，但**字段名仍是 `file_id`**（共享 parser 和 UI 的领域结构保持简单）。
- `children` 写成 `parent_id + order_index`；只接受单父、无共享子项、无环、全量可达。`cover` / cover_width/height 只作为归档派生信息校验，不写 Item 列。
- 导入前 Zod strict parse；随后图校验（key、root、children、tag、file、book_texture 引用、role/kind 一致性）。Zod 不在读取/查询路径上运行。

## 9. Zod：输入边界（已实现）

- `zod` 已是直接依赖（v4），只用于外部输入边界：
  - `repo_archive_structure_schema` / 归档导入的 strict schema 与关系校验；
  - `/action` 的 ItemAddInput、ItemPatch、FilterGroup、Tag 等 payload 的 Zod 校验；
  - `/blobs` 上传的校验。
- 这些边界校验通过后，写入 SQLite 的数据视为可信；查询读回时不反复 parse / validate。
- SQLite 的 CHECK / FK / trigger，导入后的 `PRAGMA foreign_key_check`、`PRAGMA integrity_check` 是 schema 不变量，不是“输入校验”的替代。

## 10. 第一阶段现状 / 下一步

已实现并接入 runtime：

- `src/server/v3/schema.ts`、`db.ts`、`storage.ts`、`blobs.ts`、`thumbnails.ts`：SQLite schema、pragmas、v3 storage、内容寻址 blob、384 缩略图懒生成（in-flight 去重）。
- `src/server/v3/repository.ts`：ItemView 读取、CRUD、children 重排、tag CRUD/search、blob 上传、SQL listing/filter。
- `src/server/v3/filter-sql.ts`：15 种 filter rule + 旧 group/rule 逻辑语义 + `bulk_transform_would_change` 的 SQL 编译（无 JS fallback）；旧 `ItemPool` 只作测试 oracle。
- `src/server/v3/api.ts` + `api-blob-routes.ts`：新 v3 API（ItemAddInput/ItemPatch/ItemView）；`POST /blobs`、`GET /blobs/:id`；移除了 `imageDimession` / `generateThumb` / `listing` / `save`。
- `src/server/main.ts` 走 v3 启动（只读 `HTTP_PORT` + `STORAGE_PATH`；不再需要 FILEPOOL_PATH）。`/storage` 首次启动会建空 v3 库。
- 前端统一使用 `src/shared/item.ts` 的 `ItemView`：`role` / `kind` / `blob_id` / `parent_id` / `order_index`、派生的 `children` / `blob` / `cover`；不再有旧 `original` / cover 列。上传走 `/blobs`，封面由 view 派生，`has_multi_original` 已改 `has_children`。
- 旧的 `src/server/core` / `src/server/api` / v2 init 代码仍留在仓库作为旧测试/oracle，不再由新 main 使用。

下一步（不在第一阶段）：

- DB Worker 异步查询层、WAL reader worker 池。
- v3 的 GC、备份/还原、schema 升级机制。
- 继续把更多 Laibrary role/kind 能力（page/text-block/database/itemlink 等）按需引入。
- 旧 v2-only CLI（update-storage/clean/backup/restore/migrate-book-texture）不再属于 v3 runtime。

保留的取舍：

- `has_multi_original` → `has_children`，旧 `original: []` 统一按无子项处理。
- 第一阶段不加 Worker，在线 SQLite 仍在主线程同步执行；API 合约已是 async/Promise。
- 不引入 Tag-as-Item、unity_name、itemlink；这些属于后续。
- 按名字的 Tag 搜索/排序仍用 JS 的 locale 语义（小数据集）而不是 SQL 的简单排序。
