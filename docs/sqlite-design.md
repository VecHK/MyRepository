# SQLite 数据层设计备忘

> 状态：设计备忘，尚未实施；当前运行时仍使用 JSON 文件存储与内存 `ItemPool`。
>
> 本文记录下一阶段数据层的方向。它借用 [Laibrary](../../laibrary) 的数据建模与文件处理思路，但不意味着一次完成全部迁移。

## 1. 方向与前提

- 长期方向向 Laibrary 的 **“一切皆 Item”** 靠拢：用户数据、系统配置、Tag、file/image 等最终都可以是 Item。
- Node 要求提高到 `>=26.13.1`，与 Laibrary 对齐。
- 使用 Node 内置的 `node:sqlite`，**不强行上 ORM**；写一个很小的 repository / query 层即可。
- SQLite 只保存结构化元数据；图片、附件等字节仍放文件系统，不入 SQLite BLOB。
- **异步**：SQLite 操作放到 dedicated DB worker thread，主线程不直接调用同步 SQLite API。
- **查询全部 SQL 化**：不保留 JS 全表过滤/排序 fallback；filter、sort、keyset 分页都编译成 SQL。

## 2. v3 是全新初始存储

v3 是全新的初始格式，**没有 v2 → v3 updater**，也不塞进现有 `update-storage` / `update()` 的升级链，v3 初始就是 3。

```text
storage/
  version.json      # 3
  myrepository.db
  blobs/
    <hash[0:2]>/<hash[2:4]>/<hash>
  myrepository.db-wal   # 运行时可能有
  myrepository.db-shm   # 运行时可能有
```

- v3 运行时只依赖 `version.json` + `myrepository.db` + `blobs/`，**不再读取** `files/`、`item-pool/`、`tag-pool/`。
- `version.json` 继续负责存储格式版本（v3 下初始值就是 3）；SQLite 自己的 schema 版本可另外用 `PRAGMA user_version`。
- WAL 模式下的 `-wal` / `-shm` 是 SQLite 正常配套文件，不是额外数据源。
- v3 runtime 不再需要 `FILEPOOL_PATH`；文件根目录从 `storage_path/blobs` 派生。
- 旧 v2 数据不走 updater，也不用 v3 读取旧池：通过 `.repo.tar` 导出，再由将来的 v3 导入器写入新库（格式见 [repo-export.md](./repo-export.md)）。现有 v1 → v2 的 update 机制只服务旧存储，不为 v3 改版本链。
- 后续若 v3 之后还有格式升级，再在那个基础上设计 updater。

## 3. 从当前模型要改掉的几个点

### 3.1 `original` 的联合类型

现在 `Item.original` 同时是：

- `null`
- 单个 `FileID`（原始文件）
- `ItemID[]`（子 Item 列表）

v3 把这些语义拆开：

- 子项关系只由子项的 `parent_id` 和 `order_index` 表示。
- 文件引用用单独的 `original_blob_id`（或通用的 `blob_id`）。
- “父项的 children 数组”和“`parent` 字段”不再同时维护。
- `Item.original` 只保留为 API 兼容层，不再是数据库事实源。

### 3.2 不再以内存 Pool 为事实源

当前是 `ItemPool` 内存状态 → diff → 异步 `StorageQueue` 按 JSON 文件写入，多个相关对象的写入没有统一事务。

v3 方案：

- SQLite 是事实源；repo 直接读写数据库，不再先改内存再 diff 落盘。
- 不再需要 `PoolOperation` / `poolStorage` / per-file diff 队列。
- 写操作由 action 边界组织成一个 worker 事务任务，事务只包短小的元数据读写。
- 事务里不 `await`、不做 `sharp`、不读写大文件；文件 I/O 仍在事务外。

### 3.3 items 目标模型

向“一切皆 Item”靠拢时，核心是一张 `items` 表，Tag、file、image 也是其中的 Item：

- `id INTEGER PRIMARY KEY`
- `role` / `kind`（如果采用 Laibrary 的 role/kind 体系）
- `title`
- `attributes`：JSON object（SQLite 存 TEXT，使用 JSON1；写入时保证 `json_valid` 且是 object）
- `parent_id`：单父树，自引用
- `order_index`：兄弟顺序；读取时按 `(parent_id, order_index, id)` 排序
- `blob_id`（file/image 类 Item）
- 日期字段；是否另设 `unity_name`、`target_id` 属于后续 Laibrary 对齐议题，不在本轮强行决定

SQLite 没有 PostgreSQL 的 `bigint[]` / GIN。Tag 关系不要照抄数组列，建议：

- `item_tags(item_id, tag_id, position)` 关系表，正反方向都建索引；
- Tag 本身若有 `role='tag'`，其名称大小写不敏感唯一（实现上可用表达式唯一索引）。

## 4. DB worker：异步的边界

`DatabaseSync` 是 Node 内置 `node:sqlite` 的**同步 SQLite 连接类**：`prepare/get/all/run/exec` 会阻塞当前线程直至 SQLite 返回，不返回 Promise。直接在主线程用它会阻塞 HTTP 服务，因此：

```text
HTTP / Koa / action 主线程
        │ await repo.listItems(...)
        ▼
Dedicated DB Worker Thread
        │ 持有 DatabaseSync
        ▼
myrepository.db / blobs
```

- Worker 内创建并持有 `DatabaseSync`，所有 SQLite 操作都在 worker 中跑。
- 主线程通过 `Worker` + message（或 `MessageChannel`）发出请求，repo 方法全部返回 Promise；主线程不调用同步 SQLite API。
- 一个连接不能跨线程共享，每个 worker 自己打开自己的连接。
- 写事务必须作为**一条 worker 请求**完整执行 `BEGIN IMMEDIATE` → 多条 SQL → `COMMIT/ROLLBACK`，不能被其他请求穿插。
- 第一版一个 DB worker 即可：SQLite 在其内部串行执行，但主线程事件循环不被阻塞。未来可用 WAL + 多个只读 worker 提高并发。
- Worker 请求/响应通过结构化克隆传普通数据；分页结果控制体积，不能一次把整个 Item 表回传主线程。
- 写入完成后才向调用方返回成功。文件 I/O、sharp、blob 写入在 worker 事务之外异步处理。

建议连接设置：

- `PRAGMA journal_mode = WAL`
- `PRAGMA foreign_keys = ON`
- `PRAGMA busy_timeout = ...`
- 写事务用 `BEGIN IMMEDIATE`
- `node:sqlite` 构造选项里的 timeout 等按实际 API 配置。

## 5. 查询：全部 SQL 过滤、排序、分页

v3 **不保留** `ItemFilterCond` / `hasRequiredMultiOriginal` / `ItemPool.index` 这套内存过滤排序路径。`listingItemAdvanced` 以及 `listingItemAdvancedIds` 的 `extra_condition`（bulk transform 的 `bulk_transform_would_change`）都要编译成 SQL；不能隐藏 JS 全表扫描。

### 5.1 filter 规则的翻译

- `title`：当前是大小写敏感的 `includes`，用 `instr(title, ?) > 0` 之类保持语义，不要直接套 `LIKE`。
- `parent` / `is_child_item` / `has_multi_original` / `child_count`：转成 `parent_id` 条件或 `EXISTS` / 子查询计数。
- `has_tag` / `empty_tag`：`item_tags` 的 `EXISTS` / `NOT EXISTS`。
- `tag_match_count`：对 `item_tags` 聚合后按 `all / any / none / exactly_one` 转成 `COUNT` 条件。
- `__tagname_contains` / `__tagname_equal`：不能再交给 `compileFilterGroups` 生成 JS predicate；要么先在 SQL 中解析 tag 名称对应的 tag id，要么 join `items`/Tag 项。
- `attribute_exists`：JSON1 `json_type(attributes, ?) IS NOT NULL`。
- `attribute_equal`：JSON1 按类型比较；数组比较完整内容，不能只比较 `json_extract` 的文本。
- `date_range` / `empty_release_date`：日期存成可比较的整数 epoch ms 或统一 ISO；NULL 日期在升序/降序中的位置要显式定义。
- `attribute_object_match`：JSON1 递归编译，详见 5.2。
- `__custom_predicate`：query 层编译完成后不应再存在运行时 JS predicate；它是当前 `compileFilterGroups` 的临时产物，应被 SQL 编译器取代。
- filter 的逐规则 `logic` / `invert` 和 group 的 `logic` / `invert` 组合要逐字复现，不能简单把所有 rules 套一个普通 AND/OR。

测试时可以先保留旧 `ItemPool` / `ItemFilterCond` 作为**测试 oracle**，对同一批 fixture 比较新旧结果；全部通过后再删除旧 JS 过滤代码，不长期保留两条运行时路径。

### 5.2 `attribute_object_match`

当前 `matchAttributeObject()` 是“部分对象匹配”：`match` 中出现的键必须存在且相等，实际对象可以有额外键；实际值或 match 值不是普通对象时返回 false；空 match、空嵌套对象、数组 match 也都返回 false。

v3 把它编译成 JSON1 布尔表达式，不把 attributes 取到 JS 匹配，也不用 `db.function()` 注册 JS 回调。例如：

```ts
{
  name: 'attribute_object_match',
  input: {
    attr_name: 'book_texture',
    match: { mode: 'no-spine' },
  },
}
```

编译成类似：

```sql
json_type(attributes, ?) = 'object'            -- $."book_texture"
AND json_type(attributes, ?) = 'text'         -- $."book_texture"."mode"
AND json_extract(attributes, ?) = ?            -- 'no-spine'
```

路径和值都参数绑定，不把字段名直接拼进 SQL。`attr_name` 是一个完整 key（比如 `a.b` 是名字里带点的单个属性，不是嵌套路径），path 由 helper 按 JSON1 的 quoted-label 规则生成并用测试覆盖。

按当前 JS 语义逐项编译：

| `match` 里的值 | SQL 条件 |
|---|---|
| 字符串 | `json_type(path) = 'text' AND json_extract(path) = ?` |
| 有限数字 | `json_type(path) IN ('integer', 'real') AND CAST(json_extract(path) AS REAL) = ?` |
| `true` / `false` | `json_type(path) = 'true'` / `'false'` |
| `null` | `json_type(path) = 'null'` |
| 非空对象 | `json_type(path) = 'object'`，再递归检查每个键 |
| 空对象、数组、其他非法 match | 直接编成 `0`（当前 JS 也返回 false） |

要点：

- `json_type(path)` 在字段不存在时返回 SQL NULL，在字段显式为 JSON null 时返回 `'null'`，所以可以区分“不存在”和“存在但为 null”。
- 布尔不能只拿 `json_extract` 的 `1/0` 比，必须同时检查 `json_type`，否则会和数字 `1/0` 混淆。
- 数字接受 `integer` 和 `real`，因为 JS 里两者都是 number；`NaN`/`Infinity` 不是 `Number.isFinite`，编译为不匹配。
- 实际对象多出额外的键没关系；只检查 `match` 中列出的键。
- path 作为参数绑定；需要支持名字里带 `.`、`"`、空格等字符的顶层 key。

这保证语义在 SQL，但不代表自动有索引：每次 `json_type` / `json_extract` 仍要解析该行 JSON；没有索引时 `attribute_object_match` 本质上仍是 SQLite 内的扫描。对经常筛的固定路径可加表达式索引，例如：

```sql
CREATE INDEX idx_items_book_texture_mode
ON items(json_extract(attributes, '$."book_texture"."mode"'));
```

但任意用户填的 `attr_name` 不可能全部预建索引。若以后属性筛选成为主要瓶颈，可以增加由写入方维护的扁平属性索引表（例如 `item_attribute_values(item_id, path, type, value_number, value_text)`），把 `{book_texture:{mode:'no-spine'}}` 编译成多个 `EXISTS` / join；第一版先使用 JSON1 表达式，保留上扁平索引的余地，不回退到 JS 过滤。

### 5.3 排序与 keyset 分页

- 排序、在 worker 中 SQL 完成；不得先用 SQL 取候选再回 JS 过滤/排序。
- 用 `(排序值, id)` 作为唯一排序，排序字段本身可能为 NULL：`release_date` 等 NULL 的前后位置必须和旧 UI 逻辑一致并有测试固定。
- `after_id` 是游标：先取得该 id 记录对应的排序字段值和 id，再用 keyset 条件取下一页；不能用 `OFFSET`，也不能因为该 id 不在筛选结果中就当成不存在——当前逻辑是要求 `after_id` 在排序索引里存在。
- 升序/降序都要处理排序值和 id 的方向；相等值用 id 定序，避免翻页重复/漏项。
- 所有过滤都进入 SQL `WHERE`，`LIMIT` 在 SQL 中取；不在 JS 里先造一个全量 Item 数组再筛选。

## 6. 文件与缩略图

### 6.1 文件：blob 与 Item 分开

参考 Laibrary 的层次：

```text
Item → blob_id → blobs 表
                    └─ 磁盘上的内容寻址 blob
```

- `blobs(id TEXT PRIMARY KEY, size, mime, width, height, create_date)`
- `id` 是文件内容的 SHA-256；原图、附件、缩略图共用一个 blob 池；磁盘路径按 hash 扇出。
- 文件不可变；替换内容 = 新 blob + 新 Item/新引用。
- 上传流程：临时文件 → 流式 SHA-256 → sharp 读取图片宽高/方向 → fsync → 原子 rename → 写 blobs 行。文件先落盘、后写行，数据库失败最多留下孤儿文件。
- `file` / `image` Item 通过 `blob_id` 引用 blob；MIME、大小、宽高来自 blob。
- 读取走稳定的不可变 URL，支持长缓存、ETag 和 Range。
- 删除 Item 不立即删文件。GC 用 DB 的引用关系（items + thumbnails）找无引用 blob，并用宽限期避免删除正在使用的文件。

### 6.2 缩略图是派生数据，不是 Item

- `item_thumbnails(item_id, size, blob_id, width, height, create_date)`，主键 `(item_id, size)`。
- 尺寸例如 `96 / 384 / 800 / 1440`。
- 访问缩略图时按需生成：查表 → 没有则用 sharp 读取原始 blob → 旋转/白底 flatten → 等比缩小（不放大）→ AVIF → 放回 blob 池 → 写缩略图表。
- 同一进程用 `(item_id, size)` 的 in-flight Promise 去重；数据库唯一约束处理并发竞争。
- 删除 image 时级联删除缩略图行；缩略图 blob 由 GC 回收。
- 封面不再必须是每个 Item 上独立存放的 `cover` 文件；可从第一张 image 子项的缩略图派生，必要时再引入显式 `cover_image_id`。

## 7. 迁移与后续阶段

1. **当前阶段**：保持现有 JSON 存储与 v2 的 updater 不动；已存在 `.repo.tar` 导出（见 [repo-export.md](./repo-export.md)）作为旧数据的导出桥。
2. 建 v3 初始 schema、DB worker 和最小异步 repo；不需要 v3 updater。
3. 把 listing/filter/sort/keyset 全量编译为 SQL，用旧 `ItemPool` 为测试 oracle 对齐所有规则后删除旧 JS 过滤路径。
4. 把 Item 读写和树操作切成 SQLite，移除 In-Memory Pool + diff 写盘作为事实源。
5. 迁移文件池到内容寻址 blob 与派生缩略图，清掉旧 FileID 链路；处理 `.repo.tar` 的 v3 导入器。
6. 旧 v2 数据通过导出再导入，不通过 updater。

## 8. 暂不决定 / 需要以后专门处理的事

- Tag 从当前独立池合并为 `role='tag'` Item 时的 ID 重映射与所有引用（筛选器保存的 tag id 等）。
- 把“文件/图片也是 Item”纳入 UI、查询和权限语义的范围和时机。
- 旧 `book_texture`、封面等 FileID 引用如何映射到 blob/缩略图。
- `original: []` 这种旧数据：JS 的 `has_multi_original` 为 true，但实际可能没有 children；迁移时保留区别还是按“无子项”归一化需要定。
- SQLite 多进程/多写者与当前单进程单写者假设的边界。
- 哪些高频 attribute path 需要表达式索引，是否/何时引入通用扁平属性索引表。
- 异步 worker 初始一个，后续只读 worker 池与 WAL 的并发策略。
