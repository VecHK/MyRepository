# 设计理念与架构

[返回文档总览](./README.md)

这篇文档讲“为什么系统长成现在这样”，不是字段参考。字段、SQL 约束和类型定义分别见 [data-model.md](./data-model.md) 和 [backend.md](./backend.md)。

## 1. 问题与边界

MyRepository 要管的是**一个人自己的资料库**：标题、笔记、图片、附件、章节子项，以及把这些东西横向串起来的 Tag。数据可能有数万行，主要负载是浏览、筛选、批量改 Tag 和导入旧数据，而不是并发公网服务。

由此确定了几条背景约束：

- 本地运行、单用户、**没有账号、权限、多租户**。服务默认只监听本机开发端口，安全边界来自“用户自己的机器”，不是登录系统。
- 持久化要简单、可检查：SQLite 单文件保存元数据，磁盘目录保存 blob；不需要另起数据库服务。
- 运行时只用 Node 26 自带的 `node:sqlite`，服务端数据库调用目前是同步的 `DatabaseSync`。
- 页面只有一个 SPA，统计、编辑、阅读都通过同一个 HTTP API；没有第二套后台。
- 数据交换仍是旧版就有的 `.repo.tar` archive v2，内部表结构不直接暴露给用户。

“当前实现范围”在本篇最后列出；未来方向不是必须遵守的设计约束。

## 2. 整体架构

```text
                  ┌─────────────────────────────────────┐
                  │ src/web：React SPA                  │
                  │ 路由、选择、过滤、阅读、编辑界面       │
                  └──────────────┬──────────────────────┘
                                 │ requestAction / blob URL
                                 ▼
                  ┌─────────────────────────────────────┐
                  │ src/server：单端口 Hono 应用          │
                  │  /action   /blobs   / 静态或 Vite     │
                  └───────┬──────────────────┬────────────┘
                          │                  │
                          ▼                  ▼
              V3Repository / V3 SQL     blob 文件系统
                  │                         │
                  ▼                         ▼
    <storage_path>/myrepository.db      <blob_storage_path>/<purpose>/<hash 分片>
    （items、item_tags、blobs、          + blob_storage_locations 自定义根
      item_thumbnails）                    （原始文件、附件、缩略图可按 purpose 分盘）

离线：legacy v2 storage ──export-legacy-v2──▶ archive v2 ──import-repo──▶ staging ──▶ v3 storage
```

架构上只有两个运行面：

1. **Web 应用**。前端通过 `/action` 读写结构化数据，通过 `/blobs` 上传和读取字节。生产模式下静态文件也由同一个端口提供；开发模式下 Vite middleware 接在同一个 HTTP server 上做 HMR。
2. **离线数据命令**。旧 v2 存储的导出器和 v3 的归档导入器是独立 CLI，不参与在线服务；导入会先在目标同级目录的 staging 里建好 metadata（必要时重定位 storage 内的 blob 根），校验通过后原子替换。

代码上，`src/server` 是 v3 运行时本体；`src/server/legacy` 是保留的旧 v2 代码，只用于旧导出和少数 filter oracle 测试，`main.ts` 不引用它。

### 分层职责

| 层 | 负责 | 不负责 |
|---|---|---|
| 前端页面 | 让用户看见/操作状态、组织查询条件和编辑表单，保存少量 UI 偏好 | 不直接读数据库，不复制业务不变量 |
| HTTP action (Hono) | 在 Hono app / Node adapter 上把 JSON 输入通过 Zod，调用仓库，把返回值或错误变成 HTTP 响应 | 不做持久化细节；不解释 UI 状态 |
| `V3Repository` / `filter-sql` | 事务边界、查询、领域规则、派生 ItemView、Tag 语义 | 不信任客户端“服务器字段”；不渲染页面 |
| SQLite schema | 行列类型、角色 CHECK、外键、唯一索引、引用计数 trigger | 不能表达所有“好数据”的语义（如树的路径约束），这些仍靠仓库 |
| blob 仓库 | 内容寻址、MIME/尺寸、缩略图、文件路径 | 不做引用计数、不决定 Item 生命周期 |

## 3. 核心设计原则

### 3.1 SQLite 是唯一事实源；blob 是不可变字节

结构性数据都在 `<storage_path>/myrepository.db`；blob 字节在 YAML 配置的 `blob_storage_path` 和 `blob_storage_locations` 里，**不要求**和 metadata 放在同一个目录。`items` 里的 `attributes` 是用户开放字段；`children`、`blob`、`cover` 这类读取字段由库中关系在读取时拼出来，不另存冗余列或快照。这样不会出现“父项 children 和 child.parent_id 不一致”的双写状态。

blob 的 id 由文件内容 SHA-256 决定，所以同一内容重复上传会自然复用。blob 本身不可变，没有修改文件接口；Item 引用 blob，但删除 Item 不立即删除 blob。当前没有 GC，这避免了共享引用下的误删风险，也意味着磁盘回收是后续工作。

**blob 的“内容身份”和“物理位置”分开**：`blobs` 表仍是一行一个内容 id，不记录位置；位置由写入时的 `purpose` 和 YAML 配置推导。`source` 是内置用途，永远写 `<blob_storage_path>/source/`；其他 purpose 有自定义 location 就写该 location，否则写 `<blob_storage_path>/<purpose>/`。读取把全部 purpose 位置看成一个整体：先其他 purpose，最后 source；所以 URL 始终是 `/blobs/:id`，不带 location。blob 是不可变内容，下载支持 HTTP 单段 Range：客户端可带 `Range: bytes=...` 拿 206 切片，越界返回 416；`HEAD` 可在下载前探测大小。

不记录每个 blob 的位置意味着能扫描的位置集合就是“配置的自定义 location + `<blob_storage_path>` 下实际存在的默认 purpose 目录 + source”。因此已使用的 location 路径视为不可变（运维约束）：改路径必须迁移文件，否则旧文件会从候选集合中消失。启动时还会硬性检查“配置了自定义 location 的 purpose 不能同时在默认目录存在”，避免同一个 purpose 出现两个写入目的地。

### 3.2 泛用 Item，而不是为每种东西建表

所有对象共享 `items(id, role, kind, title, attributes, ...)`。`role` 决定行的形状，`kind` 是 entity 的语义标签（`manga`、`saved-query`、`import-option` 等）。优点是新业务类型通常只需要新 `kind` 和一个 `attributes` 约定，不需要改表、改主键关系或维护多套 Tag 表；代价是数据库只能约束通用字段，具体的 attribute 结构靠应用和约定。

一个直接结果：**Tag 也被提升为 Item**（`role='tag'`）。它和内容共用同一套 ID、读取模型、事务、审计日期和 API 习惯，不再有 `tags` 和 `items` 两个互相竞争的身份空间。

### 3.3 写入模型与读取模型分开

写入语句面向规范化的关系：`items.parent_id/order_index`、`item_tags`、`item_thumbnails`。读取返回 `ItemView`：

- `children` 是把 `parent_id` 的子项按 `order_index, id` 排好后的派生数组。
- `blob` 是 `blob_id` 与 `blobs` 的连接结果。
- `cover` 是“第一张图片后代”的 384 缩略图视图，没有独立的 `cover_*` 列。

读取模型是**协议的一部分**，不是数据库 schema。前端不能写入派生字段；写入通过 `children` 的完整有序列表间接重排父子关系。这样写入口只有一个，派生值不会漂移。

### 3.4 校验分三层，各做各的事

1. **外部输入边界**：HTTP `/action` 的 payload、archive 的 `structure.json`、blob 上传文件名等用 Zod 做严格对象校验；Zod 只在这些入口跑。
2. **领域规则**：`V3Repository` 在事务里检查角色、名称唯一性、子项是否存在/成环、Tag 关系是否合法、子项顺序、删除条件等；blob 的 purpose、location 冲突和目录可用性也在这里/启动校验中处理。
3. **数据库不变量**：CHECK、外键、唯一索引、触发器。它们是最后防线，不是“用户错误提示”的替代品；例如 Tag 引用计数由 trigger 维护，即使将来有另一条写路径也不能忘掉它。

这种分层是有意的：只靠 DB 约束表达不了“移到另一个父项需要完整替换 children”这类语义；只靠 JS 又挡不住并发和漏改路径。因此两边都保留不全等的规则，而不是重复同一套校验。

### 3.5 显式顺序与“后果”

SQLite 的 `item_tags` 外键没有 `ON DELETE CASCADE`。原因是 SQLite 的 FK 级联删除子行时**不会触发子表上的 DELETE trigger**，那样 `reference_count` 就不会减少。因此：

- 删除内容 Item 或 Tag 之前，仓库必须先 `DELETE FROM item_tags`；
- 删除后会触发计数更新，再删除主行；
- `item_thumbnails` 只作为图片派生的缓存，保留级联删除是安全的；
- `reference_count` 冗余存一份是为了 Tag 列表显示和 attributes 过滤，但**真正事实仍是 `item_tags` 的行数**，触发器只负责让缓存跟上。

### 3.6 查询交给 SQL，排序用 keyset

v3 没有内存 ItemPool 索引，也没有 JS filter fallback。`FilterGroup` 和 `FilterRule` 被编译成参数化 SQL；属性查询走 JSON1，Tag 名称走 `name_key`，排序使用 `ORDER BY ... , id`，翻页用 `after_id` 游标，不用 OFFSET。

这点带来的代价是复杂的 attributes 查询是 SQLite JSON 扫描；收益是过滤语义只有一份、可分页、和数据库索引/查询计划一致。Tag 名称另建 `name_key` + 部分唯一索引，是为了在把 Tag 变成 Item 后仍保留旧的 JS 大小写折叠和 O(log T) 的等值查询。

### 3.7 边界比“方便”重要

- 前端使用一个 `requestAction()`，所有结构化数据经 `/action`，没有直接数据库调用，也没有隐藏的 REST CRUD 层。
- 工作区在同一个 React 树中渲染各栏。每栏用稳定 ID 维护页面、选择与滚动位置；所有栏共享文档树、仓库选项和全屏查看器。只有第一栏与 BrowserRouter 同步。
- [前端数据层](../src/web/api/repository-actions.ts) 合并相同的在途查询，按 ItemID 串行提交修改，将服务端返回的对象写入 [共享缓存](../src/web/api/item-store.ts)。查询、图库和关联项目按有序 ID 订阅。列表命中与排序由 SQL 重新计算，短时间内的失效通知合并处理。文档正文由按 ID 共享的草稿单独管理。批量转换的持锁阶段会延迟普通请求，解锁后再更新各栏。
- 日期在 HTTP JSON 里是 ISO 字符串；客户端在 action 响应边界还原为 `Date`，避免在业务代码里到处解析。
- archive v2 是**线格式**，不是内部 schema 的 dump。它有 `source_id`、按名称的 `tags`、单独的 `file_pool`；导入时才映射到内部 ID 和 `item_tags`。
- schema version 和 storage format 版本独立：`version.json` 为 4，SQLite `user_version` 为 3。打开旧库时原地迁移 schema。
- 文档正文保存在独立的 `item_texts` 表，列表只读元数据，频繁编辑可在数据库事务中直接更新正文和 FTS5 索引。纯文本编辑器与正文接口独立，全文查询还可检索其他 Item 的关联文本。
- legacy v2 代码被隔离在 `src/server/legacy`，不进入运行时；它的 filter oracle 仍用来检测 SQL 过滤器与旧语义的偏差。

### 3.8 “稳定 ID”是兼容性的核心

`ItemID` 会被存进 `attributes.last_read_position`、`attributes.listing`、`attributes.steps` 等用户 JSON 中，因此不能随便把 Item 重新编号。导入时 Item 的 `source_id` 会装回 `items.id`；冲突则拒绝整个导入。Tag 在旧格式里是独立数字空间，和 ItemID 冲突，所以旧 schema 迁移和 archive 导入都需要重新分配 Tag ID，并**同步重写** Item 关系以及 `listing`/`steps` 内的 TagID。

新 Tag ID 的分配会避开 attributes 中仍被引用的旧 TagID（包括指向已删除 Tag 的悬空引用），以免一个早已失效的筛选条件突然命中一个不相关的新 Tag。宁可变回“什么都不匹配”，也不能静默改变用户查询的含义。

## 4. 关键数据流

### 4.1 读取列表

```text
页面（URL/筛选器/sort） → listingItemAdvanced{filter_groups, sort_by, after_id, limit}
  → compile_filter_groups_sql → WHERE + ORDER BY + keyset 条件
  → 内容 items（排除 role='tag'）→ ItemView
  → 补齐 tags / children / blob / cover（封面缩略图可懒生成）
  → 前端渲染，按 after_id 继续取下一页
```

### 4.2 修改 Item 的 Tag

```text
updateItem(id, {tags}) → 仓库开始事务
  → 按实际 role 判断：Tag Item 不能带 tags，内容 Item 才继续
  → 删除旧 item_tags → 校验新 tag_id 都是 role='tag' → 按顺序插入
  → item_tags 的 INSERT/DELETE trigger 调整目标 Tag 的 reference_count
  → 更新 Item 的 update_date → 提交
```

保存查询里的 Tag 选项/导入步骤的快照是另一回事：它们是配置数据，不增加 `reference_count`。

### 4.3 添加图片并得到封面

```text
POST /blobs (可选 purpose；默认 source)
  → 临时字节 → SHA-256 → BlobStore 按 purpose 选择 location → 写 blob 文件和 blobs 元数据 → BlobMeta
addItem(role='image', blob_id) → items 行 + 可选 tags
读取 ItemView → 找第一张图片后代 → 缺 384 缩略图时生成
  → 源图经 resolver 读取 → 缩略图写 purpose='thumbnail' → item_thumbnails → cover
```

书封纹理 `generateBookTexture` 的生成资产使用 `purpose='derived'`；archive 导入的文件使用 `source`。同一内容 hash 可以存在于多个 purpose 位置（上传显式要求目标时仍补写）；`GET` 按其他 purpose → source 的顺序取第一个存在的文件。

### 4.4 导入归档

```text
archive v2 (.repo.tar)
  → 读取 structure.json / 校验字段 + 图 + 文件
  → 扫描所有归档，合并 Tag、检查同名同属性
  → 计算 Tag Item ID：空闲 source_id 可沿用；冲突才分配
  → 在目标旁的 staging 建 v3 storage（或复制已有 metadata）
  → 按内容 hash 写 blob（source purpose）、插入 items / item_tags / attributes（重写 TagID）
  → reference_count、foreign_key_check、integrity_check
  → 全部通过后原子切换 metadata；失败保留原目标
```

blob 根可能在 `storage_path` 内（默认 `./storage/blobs`）也可能在外部；导入 staging 会把内部的 blob 根重定位到 staging，外部根直接用最终位置。blob 是可复用且不可变的内容寻址文件，外部位置的新 blob 在任何 metadata 提交前写入也无害；失败最多留下孤儿文件。

## 5. 设计取舍与已知代价

| 选择 | 为什么 | 代价 / 现状 |
|---|---|---|
| 单一 `items` + JSON attributes | 新类型不用改 schema；Tag 和内容统一 | attributes 结构不由表约束；JSON1 过滤是全表/表达式扫描 |
| Tag 作为 Item | 统一 ID/API/Transaction/审计日期；Tag 名称唯一性由一个索引管 | 旧 TagID 与 ItemID 冲突，需要迁移/导入重映射；Tag 必须被排除出普通列表 |
| `reference_count` 冗余计数器 | Tag 的引用数可以像普通 attributes 一样读取和过滤 | 必须靠 trigger 同步；删除必须显式处理，不能依赖 FK cascade |
| `name_key` 单独一列 | 保留 JS `toLowerCase()` 的大小写折叠，支持部分唯一索引 | 写 title 时必须同步写 name_key；数据库不能自动推导 JS 折叠 |
| 读取派生 `children/blob/cover` | 不制造第二个可失真的真相 | 每次读取需要额外查询/覆盖缩略图生成 |
| SQL-only filter | 一套语义、可分页、可解释 | FTS5 占用索引空间；短关键词和复杂属性过滤可能扫描多行 |
| keyset cursor | 翻页稳定，不随插入/删除跳项 | 必须提供 `after_id`；不能随机跳页 |
| 保留 archive v2 | 旧导出文件仍可读；旧数据可搬 | archive 内 Tag 是名称/独立 ID，需要重写；不是内部 schema 直接快照 |
| 单端口、主线程 `DatabaseSync` | 运行简单，无 RPC/worker 状态 | 查询会阻塞事件循环；DB Worker 是后续计划 |
| 内容寻址但不做 GC | 重复内容省空间，删除引用不会误删共享 blob | 孤儿 blob 会累积；没有 GC/备份 CLI |
| blob 多位置 + purpose | 缩略图/派生图可上 SSD，原图可留 HDD；读取仍是统一 `/blobs/:id` | 需要 YAML 配置、purpose 校验、启动冲突自检；location 路径变更必须搬运数据 |
| 不记录每个 blob 的 location | 配置与目录已是放置事实；不为位置加表 | 不能自动发现被删掉的 location 路径；改路径是运维约束 |
| 无鉴权 | 本地单人使用；部署自己的端口即可 | 不能暴露到公网；没有多租户隔离 |

`V3Repository` 在事务中检查树的无环及父子角色约束。`entity` 使用 children 完整替换，文档树使用指定目标目录的原子移动操作。

## 6. 当前范围与演进方向

已经实现：

- v3 SQLite storage、泛用 role/kind Item、`ItemView` 派生模型。
- Tag 作为 `role='tag'` Item；`name_key` 唯一索引、`reference_count` 触发器、v1→v2 schema 迁移。
- YAML 运行时配置、blob purpose/location、storage v3→v4 blob 布局迁移。
- SQL-only filter、排序、keyset、bulk-transform predicate。
- 单端口 server、blob 上传/读取、384 缩略图懒生成、purpose 多位置写入与全局读取。
- archive v2 导入、多归档追加、legacy v2 导出器。

尚未实现 / 有意未做：

- 账号、鉴权、多用户、远程共享。
- DB Worker 异步查询层（当前 `DatabaseSync` 在主线程同步执行）；WAL reader 池。
- blob GC、v3 备份/恢复、通用 schema migration 框架。
- Tag 层级/父子关系，以及 page/text-block/database/itemlink/unity_name 等更多 Laibrary 语义。
- 旧 v2 的 update-storage / clean / backup / restore / migrate-book-texture 不适用于 v3。
- `has_multi_original` 被 `has_children` 取代；旧 `original: []` 语义不再保留。

## 7. 改设计前的检查表

1. **实体放在哪里？** 它是 Item 的 role/kind，还是 Item 之间的关系？不要因为方便就新加一张旁支表，除非它像 `item_tags` 一样有独立的不变量。
2. **读写模型是什么？** 需要落列/落关系，还是只是在 `ItemView` 上派生？派生值不要让客户端写。
3. **谁保证不变量？** 输入边界、仓库领域规则、DB 约束各自负责什么？是否有绕过仓库的写路径？
4. **删除/更新的“后果”是什么？** 触发器、引用计数、更新时间、子项顺序、缩略图是否都要变？
5. **ID 和 attributes 里还有引用吗？** 迁移和 archive 导入是否需要映射/重写旧 ID？
6. **查询能停留在 SQL 吗？** 新 filter 怎么编译、有没有索引、游标是否稳定？
7. **改动哪些契约？** shared 类型、HTTP payload、前端 `requestAction`、archive schema、文档是不是同步更新？
