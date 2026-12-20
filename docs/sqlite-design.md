# SQLite 数据层设计备忘

> 状态：设计备忘，尚未实施；当前运行时仍使用 JSON 文件存储与内存 `ItemPool`。
>
> 本文记录下一阶段数据层的方向。它借用 [Laibrary](../../laibrary) 的数据建模与文件处理思路，但不意味着一次完成全部迁移。

## 1. 方向与前提

- 长期方向向 Laibrary 的 **“一切皆 Item”** 靠拢：用户数据、系统配置、Tag、file/image 等最终都可以是 Item。
- Node 要求提高到 `>=26.13.1`，与 Laibrary 对齐。
- 使用 Node 内置的 `node:sqlite`，**不强行上 ORM**；写一个很小的 repository / query 层即可。
- SQLite 只保存结构化元数据；图片、附件等字节仍放文件系统，不入 SQLite BLOB。

## 2. 从当前模型要改掉的几个点

### 2.1 `original` 的联合类型

现在 `Item.original` 同时是：

- `null`
- 单个 `FileID`（原始文件）
- `ItemID[]`（子 Item 列表）

迁移后把这些语义拆开：

- 子项关系只由子项的 `parent_id` 和 `order_index` 表示。
- 文件引用用单独的 `original_blob_id`（或过渡期的 `original_file_id`）。
- “父项的 children 数组”和“`parent` 字段”不再同时维护。
- 旧的 `original` 数组/`parent` 字段最多作为 API 兼容派生值。

### 2.2 不再以内存 Pool 为事实源

当前是 `ItemPool` 内存状态 → diff → 异步 `StorageQueue` 按 JSON 文件写入，多个相关对象的写入没有统一事务。

SQLite 方案：

- SQLite 是事实源；repo 直接读写数据库，不再先改内存再 diff 落盘。
- 写操作由 API action 边界包短事务；repo 函数接受普通 DB 或事务。
- 不再需要 `PoolOperation` / `poolStorage` / per-file diff 队列。
- `node:sqlite` 的 `DatabaseSync` 是同步 API，事务回调内不能 `await`，也不能做 `sharp` 或大文件 I/O；文件操作放在事务外，事务只包元数据写。

建议的连接设置：

- 单连接、单写者。
- `PRAGMA journal_mode = WAL`
- `PRAGMA foreign_keys = ON`
- `PRAGMA busy_timeout = ...`
- 写事务用 `BEGIN IMMEDIATE`，回调保持短且同步。

## 3. 目标数据模型草案

### 3.1 items

向“一切皆 Item”靠拢时，核心是一张 `items` 表，Tag、file、image 也是其中的 Item：

- `id INTEGER PRIMARY KEY`
- `role` / `kind`（如果采用 Laibrary 的 role/kind 体系）
- `title`
- `attributes`：JSON object（SQLite 存 TEXT，使用 JSON1）
- `parent_id`：单父树，自引用
- `order_index`：兄弟顺序；读取时按 `(parent_id, order_index, id)` 排序
- `original_blob_id`（file/image 类 Item）或通用的 `blob_id`
- 日期字段；是否另设 `unity_name`、`target_id` 属于后续 Laibrary 对齐议题，不在本轮强行决定

SQLite 没有 PostgreSQL 的 `bigint[]` / GIN。Tag 关系不要照抄数组列，建议：

- `item_tags(item_id, tag_id, position)` 关系表；
- Tag 本身若有 `role='tag'`，其名称大小写不敏感唯一（实现上可用表达式唯一索引）。

`attributes` 继续可变 JSON。复杂过滤（嵌套对象匹配、tag 命中计数、自定义 predicate 等）在 SQLite 化初期仍可以保留 JS 过滤；优先把 ID / 日期 / parent / 简单 tag 等能走索引的查询 SQL 化。

### 3.2 文件：blob 与 Item 分开

参考 Laibrary 的层次：

```text
Item → blob_id → blobs 表
                    └─ 磁盘上的内容寻址 blob
```

- `blobs(id TEXT PRIMARY KEY, size, mime, width, height, create_date)`
- `id` 是文件内容的 SHA-256；原图、附件、缩略图共用一个 blob 池。
- 磁盘路径按 hash 扇出，例如 `<hash[0:2]>/<hash[2:4]>/<hash>`。
- 文件不可变；替换内容 = 新 blob + 新 Item/新引用。
- 上传流程：临时文件 → 流式 SHA-256 → sharp 读取图片宽高/方向 → fsync → 原子 rename → 写 blobs 行。文件先落盘、后写行，数据库失败最多留下孤儿文件。
- `file` / `image` Item 通过 `blob_id` 引用 blob；MIME、大小、宽高来自 blob。
- 读取走稳定的不可变 URL，支持长缓存、ETag 和 Range。
- 删除 Item 不立即删文件。GC 用 DB 的引用关系（items + thumbnails）找无引用 blob，并用宽限期避免删除正在使用的文件。

### 3.3 缩略图是派生数据，不是 Item

- `item_thumbnails(item_id, size, blob_id, width, height, create_date)`，主键 `(item_id, size)`。
- 尺寸例如 `96 / 384 / 800 / 1440`。
- 访问缩略图时按需生成：查表 → 没有则用 sharp 读取原始 blob → 旋转/白底 flatten → 等比缩小（不放大）→ AVIF → 放回 blob 池 → 写缩略图表。
- 同一进程用 `(item_id, size)` 的 in-flight Promise 去重；数据库唯一约束处理并发竞争。
- 删除 image 时级联删除缩略图行；缩略图 blob 由 GC 回收。
- 封面不再必须是每个 Item 上独立存放的 `cover` 文件；可从第一张 image 子项的缩略图派生，必要时再引入显式 `cover_image_id`。

## 4. 查询与事务约定

- 所有 SQL 使用参数绑定；排序列等动态部分用白名单。
- listing 用 keyset 分页：排序值为 `(排序字段, id)`；游标值用同一个 SQL 表达式读取，避免 JS/SQL 类型错位。
- 空日期、NULL 排序、日期范围等行为需要用测试固定，不能因为迁移悄悄改变前端可见顺序。
- 复杂 attributes 过滤在第一阶段不走全表 JSON 深扫；数据规模变大后只把命中率高的规则逐步 SQL 化。
- 写入完成后才向调用方返回成功。若保留异步 blob 处理，它必须在事务外。

## 5. 迁移阶段

1. **当前阶段**：保持 JSON 存储不动；先把导出做成自描述的 `*.repo.tar`，用 `structure.json` 保留完整 Item 树、tag 名、attributes 和文件引用，作为新结构的导入桥（格式见 [repo-export.md](./repo-export.md)）。
2. 建 SQLite schema、迁移脚本和最小 repo；导入旧 JSON 并做完整计数/引用校验。
3. 把 Item 读写和树操作切成 SQLite；移除 In-Memory Pool + diff 写盘作为事实源。
4. 迁移 listing/filter；迁移文件池到内容寻址 blob 与派生缩略图；最后清掉旧 `FileID` 链路。

## 6. 暂不决定 / 需要以后专门处理的事

- Tag 从当前独立池合并为 `role='tag'` Item 时的 ID 重映射与所有引用（筛选器保存的 tag id 等）。
- 把“文件/图片也是 Item”纳入 UI、查询和权限语义的范围和时机。
- 旧 `book_texture`、封面等 FileID 引用如何映射到 blob/缩略图。
- SQLite 多进程/多写者与当前单进程单写者假设的边界。
- 复杂 filter 群的 SQL 化范围与优先级。
