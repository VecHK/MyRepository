# 设计理念与架构

[返回文档总览](./README.md)

这篇文档解释系统“为什么长成现在这样”以及各层的职责边界。具体的表字段与领域 JSON 结构见 [data-model.md](./data-model.md)，HTTP 协议与查询编译见 [backend.md](./backend.md)，前端多栏与缓存细节见 [frontend.md](./frontend.md)，归档与版本迁移见 [migration-and-archive.md](./migration-and-archive.md)。

## 1. 问题与边界

MyRepository 面向**个人本地资料库**：统一管理数万条漫画、插画集、附件、层级笔记文档以及横向串联它们的标签。核心负载是高频浏览、多条件组合筛选、全文检索、阅读看图、批量整理标签以及归档导入导出，而非多租户并发公网服务。

这一前提决定了系统的基本约束：

- **本地单用户、零账号体系**：服务默认监听本机端口，信任边界是用户自己的设备与局域网环境，不引入登录、权限或多租户隔离。
- **单文件元数据 + 目录化不可变文件**：结构化关系与全文索引全部收敛在单个 SQLite 文件中，原始字节按内容哈希存放在普通磁盘目录，无需额外部署数据库中间件。
- **原生运行时依赖最小化**：直接使用 Node `>= 26.13.1` 内置的 `node:sqlite`（`DatabaseSync`），单端口 Hono 同时承载 API、Blob 流与前端资源。
- **交换格式与内部存储解耦**：对外导出与旧数据迁入使用自包含的 `.repo.tar`（archive v2），内部表结构演进不破坏已有归档包。

## 2. 整体架构

```text
                  ┌──────────────────────────────────────────────┐
                  │ src/web：React SPA + 多栏工作区              │
                  │ 各栏独立浏览状态 + 全局共享 ItemCache / 草稿 │
                  └──────────────────────┬───────────────────────┘
                                         │ requestAction / /blobs URL
                                         ▼
                  ┌──────────────────────────────────────────────┐
                  │ src/server：单端口 Hono 应用                 │
                  │  POST /action   POST|GET|HEAD /blobs   静态  │
                  └───────────┬──────────────────────┬───────────┘
                              │                      │
                              ▼                      ▼
                  V3Repository / filter-sql      BlobService / PackStore / BlobStore
                              │                      │
                              ▼                      ▼
        <storage_path>/myrepository.db     <blob_storage_path>/<purpose>/…
        （items / item_tags / blobs /      + blob_storage_locations 自定义根
          item_thumbnails / item_texts /   （按 purpose 将原图与缩略图分盘；
          item_fts / blob_packs / ...）     启用 Pack 的 purpose 根下含 .packs/）

离线命令：legacy v2 存储 ──v3:export-legacy──▶ .repo.tar ──v3:import──▶ staging ──▶ v3 storage
```

系统只有两个运行面：

1. **在线单端口 Web 服务**：前端经 `/action` 读写结构化数据与文档正文，经 `/blobs` 上传文件并按 `Range` 流式读取图像或附件；开发模式在同端口挂载 Vite HMR 中间件，生产模式由 Hono 直接托管 `build/` 静态产物。
2. **离线数据 CLI**：归档导入（`v3:import`）、旧存储导出（`v3:export-legacy`）与 Blob 目录迁移（`v3:migrate-blob-layout`）作为独立命令运行，采用 staging 目录校验加原子替换保证数据安全。`src/server/legacy/` 仅保留给旧导出器与过滤语义对照测试（oracle），不进入在线服务路径。

### 分层职责

| 层 | 负责 | 不负责 |
|---|---|---|
| 前端视图与工作区 | 组织多栏布局、筛选表单、阅读器与编辑器交互；在共享缓存中合并在途读请求并串行化同 ID 写入 | 不直接操作 SQLite；不在浏览器端复刻标签唯一性、引用计数或树无环规则 |
| HTTP 接口层（Hono） | 用严格 Zod schema 校验请求体，执行仓库锁门控（`423`），将领域错误或冲突映射为 `400`/`409`/`500` | 不拼装 SQL，不管理事务细节，不感知前端分栏状态 |
| 仓库与查询层（`V3Repository`） | 管理 `BEGIN IMMEDIATE` 事务、编译参数化过滤/排序/FTS5 SQL、执行树与角色规则、懒生成封面缩略图 | 不信任客户端传入的服务端维护字段（如 `reference_count`） |
| SQLite Schema 层 | 用 `STRICT` 表、`CHECK`、部分唯一索引与触发器保证单表/跨表底层不变量和全文索引同步 | 无法单独表达任意深度树无环或“先删关系再删主行”的过程顺序 |
| Blob 存储层（`BlobStore` / `BlobService` / `PackStore`） | 计算 SHA-256、探测图片宽高与 MIME；全局去重与同 Blob ID single-flight；按 `purpose` 选择 Pack 或旧独立文件落点、按记录租约读取 Pack 内容并归还空间；跨候选目录解析旧文件读取流 | 不维护 Item 引用计数与树约束，不感知 Item 生命周期；Pack 活跃记录以数据库布局为准 |

## 3. 核心设计原则

### 3.1 SQLite 是唯一事实源，Blob 内容身份与物理位置分离

所有结构化数据都以 `<storage_path>/myrepository.db` 为准；`children`、`blob`、`cover` 等展示字段均在读取时实时派生，避免双写失步。

Blob 以文件内容的 SHA-256 作为永久身份，上传重复内容自然去重，且没有覆盖修改接口。`blobs` 表只存内容元数据而不存磁盘路径：写入时按 `purpose`（`source`、`thumbnail`、`derived` 等）路由到对应根目录，读取时先尝试 Pack 条目，再按“非 `source` 位置 → `source`”顺序查找旧独立文件。这让用户无需改动任何 URL（始终为 `/blobs/:id`）即可把高频读取的缩略图放到 SSD、把大体量原图留在 HDD；代价是已投入使用的 `location` 路径属于运维契约，迁移目录时必须同步搬运文件，且启动时硬性拒绝“同一 `purpose` 同时存在自定义目录与默认子目录”的歧义状态。

在此之上，第一版提供可选的 Pack 容器：当 `purpose` 在 YAML `blob_pack.purposes` 中、内容尚无任意可读副本、大小不超过 `/preferences` 阈值且能装入记录时，把新小 Blob 写入所属根目录下的固定 512 MiB `<purpose 根>/.packs/<uuid>.pack`。Pack 的存活记录、可重用段与待回收段全部由数据库表描述（数据库布局是唯一真相，文件内无索引、Footer 或记录级存活标记）；读取按具体记录取得租约，清理只归还 Pack 内可重用空间（不缩小 Pack、不自动删除空 Pack）；深度校验独立手动且只读。已有任意可读副本（旧独立文件或 Pack）全局复用，`purpose` 只决定无副本时新副本的落点。这让系统能在不打乱旧文件布局的前提下为小文件引入更紧凑的容器，代价是 Pack 与 SQLite 必须成组备份/恢复，且 Pack 文件损坏会影响其中全部 Blob（第一版无副本或修复）。

### 3.2 泛用 Item 表承载多角色与领域配置

所有核心对象共享同一张 `items` 表，用 `role` 约束物理形状，用 `entity` 的开放 `kind` + `attributes` JSON 承载上层业务（如漫画 `manga`、全局配置单例 `repository-options`、导入模板 `import-option`）：

- **Tag 也是 Item（`role='tag'`）**：与内容共用同一套主键空间、读取模型、审计时间戳和客户端缓存，彻底消除了早期“Item ID 与 Tag ID 双空间分治”带来的缓存与事务割裂。
- **配置收敛为单例 Item**：一般查询列表、侧栏折叠与文档树展开状态、全局内容策略与编辑器字号统一存放在带 `sys/repository_options` 标签的单例 `entity` 中，使多栏与跨刷新状态天然获得服务端持久化。

### 3.3 读写模型分离，高频长文本独立分表

写入接口面向规范化关系（`children` 完整有序数组、`moveDocumentNode` 目录移动、`tags` 完整列表）；读取接口统一返回派生的 `ItemView`。

对于 `role='doc'` 的纯文本文档，列表与侧栏目录树只需要轻量元数据，而编辑器会以 500ms 防抖高频保存正文。将正文与 `revision` 乐观锁独立到 `item_texts` 表后，浏览列表无需扫描大段文本，正文并发编辑也能通过轻量级 UUID 比对精准拦截跨窗口覆盖（返回 HTTP `409`）。

### 3.4 三层校验互补而非简单重复

1. **入口结构层（Zod）**：拦截非法 JSON、未知多余字段、越界参数与非法路径字符。
2. **领域事务层（`V3Repository`）**：在写事务内校验父子角色兼容性、树无环、系统保留根与保留标签保护、乐观锁版本以及显式删除顺序。
3. **存储引擎层（SQLite）**：用 `CHECK`、部分唯一索引和触发器兜底字段组合合法性、Tag `name_key` 唯一性、`reference_count` 增减与 `item_fts` 全文索引同步。

### 3.5 显式关系清理优于隐式级联

SQLite 在执行外键 `ON DELETE CASCADE` 时不会触发子表上的 `DELETE` 触发器。如果让 `item_tags` 级联删除，关联 Tag 的 `reference_count` 就会永久失真。因此 `item_tags` 故意不加级联删除，所有删除路径在事务内必须先显式删除 `item_tags` 行以触发计数递减，随后再删除 `items` 主行；而纯缓存性质的 `item_thumbnails` 与附属正文 `item_texts` 则安全使用 `ON DELETE CASCADE`。

### 3.6 查询全量下推 SQL，结合 FTS5 与 Keyset 游标

系统不维护内存全量索引：

- `FilterGroup` / `FilterRule` 按原 UI 短路折叠状态机精确编译为参数化 SQL，JSON 属性走 SQLite JSON1 严格类型比较。
- 全文检索（`full_text`）对三字符及以上词条走 `item_fts`（FTS5 `trigram`），短词回退 `instr(lower(...))`，多词跨标题与正文取交集。
- 列表排序统一以 `items.id` 收尾定序。日期列用空值分组，JSON 属性按类型分组；`ORDER BY` 与 `after_id` 翻页条件复用相同的排序表达式，反向加载时反转完整排序键。

### 3.7 严守前后端与多栏数据边界

前端只有唯一的 `requestAction()` 结构化通信入口。多栏工作区在同一个 React 树内并排渲染最多四栏：最左栏同步浏览器地址栏与历史栈，其余分栏独立维护路由与滚动锚点，但所有分栏共享底层的实体缓存、按 ItemID 串行化的写入队列、批量转换持锁门控以及文档内存草稿（机制详见 [frontend.md](./frontend.md)）。

### 3.8 稳定 ID 与结构化引用重写

内容 Item 的数字 ID 会被阅读进度等用户数据引用，因此跨版本升级和归档导入始终保持内容 `ItemID` 不变。对于旧数据中可能冲突的 `TagID`，系统通过受控的 ID 分配器避开悬空旧引用，并仅对 `attributes` 中已知的结构化路径（`listing`、`queries[*].listing`、`steps`）做精确重写，绝不做全局盲目数字替换（详见 [migration-and-archive.md](./migration-and-archive.md)）。

## 4. 关键数据流

### 4.1 列表筛选与分页读取

```text
视图筛选条件 + 排序 + after_id
  → POST /action (listingItemAdvanced)
  → compile_filter_groups_sql + 排除 role='tag' 与顶层隐藏文档根 dir
  → keyset 游标条件 + ORDER BY ... LIMIT → 命中 ItemID[]
  → 批量拼装 tags / children / blob + 懒生成缺失的 384 封面缩略图 → ItemView[]
  → 前端写入共享 ItemCache，分栏按有序 ID 窗口订阅渲染
```

### 4.2 修改标签与维护引用计数

```text
POST /action (updateItem: { id, data: { tags } })
  → BEGIN IMMEDIATE 事务，校验目标非 tag 且非隐藏文档根
  → DELETE FROM item_tags WHERE item_id = ?        （触发旧 Tag reference_count - 1）
  → 校验新 tag_id 均为 role='tag' 后按序 INSERT    （触发新 Tag reference_count + 1）
  → 更新目标 Item 的 update_date → COMMIT
```

### 4.3 上传图片与按用途派生资产

```text
POST /blobs (multipart file, 默认 purpose='source')
  → 暂存临时文件 → 计算 SHA-256 + 探测 MIME 与 EXIF 归一宽高
  → BlobService 检查已有任意可读副本（旧独立文件或 Pack），有则复用元数据
  → 无副本且满足条件：Pack 记录 fsync 后提交条目与 blobs 元数据事务
    否则：BlobStore 写入旧独立文件分片 + 登记 blobs
addItem(role='image', blob_id) → 触发器校验 image/* 且宽高非空
首次读取包含该图的 ItemView
  → ensure_image_thumbnail 进程内去重；经 BlobService 取源（旧文件路径或 Pack Buffer）
  → 生成 384 缩略图，按 purpose='thumbnail' 经 BlobService 落盘（可进 Pack）
  → 写入 item_thumbnails → 返回 cover
```

### 4.4 文档正文编辑与全文索引同步

```text
编辑器输入停顿 500ms 或按 Cmd/Ctrl+S
  → POST /action (updateItemText: { item_id, content, revision })
  → BEGIN IMMEDIATE：核对当前 item_texts.revision（不一致且内容不同则返回 HTTP 409）
  → 生成新 UUID 更新 item_texts → 触发器同步刷新 item_fts(rowid, title, content)
  → 更新 items.update_date → 返回新 revision
```

## 5. 设计取舍与已知代价

| 选择 | 收益 | 代价与约束 |
|---|---|---|
| 单一 `items` 表 + JSON `attributes` | 新增领域类型（如 `repository-options`）无需改表或拆外键 | 具体 JSON 字段结构靠共享解析器保证；复杂属性过滤需做 JSON1 扫描 |
| Tag 作为 `role='tag'` Item | 统一主键、事务、审计日期与前端缓存模型 | 普通列表必须显式排除 `tag`；导入旧数据时需重映射冲突的旧 TagID |
| `reference_count` 触发器冗余 | 读取和筛选标签无需每次聚合 `item_tags` | 不能使用外键级联删 `item_tags`，必须由仓库显式先删关系 |
| `item_texts` 拆表 + FTS5 `trigram` | 列表查询轻量，支持中英文任意三字以上子串高速检索，支持正文乐观锁 | FTS5 索引占用额外磁盘；1–2 字超短词需回退子串扫描 |
| 读取时派生 `children` / `cover` | 消除父子双写与封面字段漂移 | 首次读取未缓存图片时会在请求链路上触发缩略图生成 |
| 主线程 `DatabaseSync` | 零 IPC 开销、实现直观、事务边界清晰 | 超大查询或密集同步写入期间会短暂占用事件循环 |
| 内容寻址 Blob、全局去重与增量引用索引 | 同哈希共享内容，正常写入不产生重复副本，清理时按物理位置复查全部引用 | 手动扫描与待清理旧文件的内容校验会产生 I/O；Pack 条目清理不重读 payload |
| 可选 512 MiB Pack 容器 | 小 Blob 集中存放、减少独立文件数量；按用途渐进启用，旧文件不迁移即可共存 | Pack 文件固定大小（稀疏文件仍有逻辑占用）；空 Pack 不自动删除，清理只回收内部空间；损坏影响包内全部 Blob，需与 SQLite 成组备份 |
| 多位置 `purpose` 且不建位置表 | 原图与缩略图灵活分盘，HTTP 读取路径恒定 | 已用自定义 `location` 路径不可随意更改，改配置前必须手工迁文件 |

## 6. 当前范围与演进边界

**已实现能力**：

- Storage v4 多位置 Blob 存储、SQLite Schema v8、增量 Blob 引用索引、实时登记容量汇总、可配置的手动与自动回收、全局内容去重与可选 512 MiB Pack 容器、偏好设置与独立只读深度校验。已登记 Pack 的结构/内容故障会持久封锁 Blob API 与 Web（仅 `getStatus`/封锁页可用），静默内容损坏另记入 `blob_integrity_incidents`。
- 泛用 `Item` 六种角色（`entity` / `image` / `file` / `dir` / `doc` / `tag`）、独立文档库与 FTS5 全文搜索。
- SQL-only 筛选器、keyset 游标分页、递归 CTE 批量转换预览、进程内仓库锁。
- 单端口 Hono 服务、Blob 单段 `Range` 断点续传、384 封面缩略图懒生成、四种图书贴图模式（含 `custom-spine` 自定义书脊）。
- 多栏桌面工作区、共享 `ItemCache` 与串行写队列、框选多选、漫画卷曲翻页阅读器、archive v2 导入导出与旧 v2 导出器。

**当前未纳入 / 有意不做**：

- 账号认证、权限控制、多用户协作与公网直接暴露支持。
- 独立 DB Worker 线程与只读连接池。
- v3 在线全量备份/恢复 CLI、通用升降级 migration 框架。
- 嵌套层级 Tag，以及文档节点（`dir` / `doc`）打包进 `.repo.tar` 归档。
- Pack 第一版之外的容器能力：旧独立文件迁入 Pack、碎片整理/搬迁存活记录、自动删除空 Pack、副本与自动修复、自动扫描/校验、多实例、压缩/加密与安全擦除（详见 [operations.md](./operations.md) 4.5 与 6.4）。

## 7. 改动设计前的自检表

1. **新概念属于哪一层？** 是现有 `entity` 的新 `kind` + `attributes` 约定，还是必须新增 `role` 或独立关联表？
2. **字段是持久事实还是读取派生？** 能从现有关系派生的视图字段放进 `ItemView`，不要落冗余可写列。
3. **三层防线如何分工？** Zod 输入、仓库事务检查与 SQLite `CHECK`/触发器各自守住什么边界？
4. **更新与删除的连锁影响是什么？** `item_tags` 计数、`item_fts` 索引、`update_date`、父目录时间戳、前端缓存失效域（`items`/`tags`/`tree`/`relations`）是否完整同步？
5. **`attributes` 中是否嵌入了 ID？** 若嵌入 `BlobID` 或 `TagID`，归档导出收集、导入重映射与 `tag-id-rewrite` 是否已覆盖？
