# MyRepository v3 文档总览

MyRepository 是一个本地、单用户的资料库。它用一棵泛用的 `Item` 树组织收藏与文档，用平坦的 `Tag` 做横切分类，用内容寻址 `blob` 保存原始文件与派生图像；元数据与全文索引保存在 SQLite 中，筛选、排序、分页和批量转换预览全部下推到 SQL。

本页是**文档总览和导航**。想了解为什么这样设计，先看 [设计理念与架构](./design.md)；想查表结构、角色约束与领域 `attributes` 约定，看 [数据模型](./data-model.md)；要改服务端或前端，分别看 [后端](./backend.md) 和 [前端](./frontend.md)；涉及 `.repo.tar` 归档格式或旧版本升级，看 [归档与数据迁移](./migration-and-archive.md)。

## 三分钟总览

```text
┌────────────────────────────────── 浏览器 ──────────────────────────────────┐
│ React SPA + 多栏工作区（最多四栏，最左栏同步 URL，分栏布局存 sessionStorage）│
│ 共享层：item-store（实体缓存/补丁变基）+ RepositoryGate（持锁门控/串行写） │
│               │ requestAction()                      │ <img> / fetch       │
└───────────────┼──────────────────────────────────────┼─────────────────────┘
                ▼ PUBLIC HTTP                          ▼
        POST /action                           POST /blobs
        (200 / 400 / 409 / 423 / 500)          GET|HEAD /blobs/:id (200/206/416)
                │                                      │
                ▼                                      ▼
┌────────────────────── 单端口 Hono（src/server/main.ts）────────────────────┐
│ /action → createApi → Zod 输入校验 → V3Repository → SQLite (DatabaseSync) │
│ /blobs  → 上传探测/Range 读取 → BlobService → Pack 或按 purpose 定位旧文件 │
│ 生产：build/ 静态文件与 SPA fallback；开发：同端口挂载 Vite middleware     │
└───────────────────────────────────────┬────────────────────────────────────┘
                                        │
        ┌───────────────────────────────┴───────────────────────────────┐
        ▼                                                               ▼
<storage_path>/myrepository.db                         Blob 物理存储（无位置表）
  ├─ items / item_tags / blobs / item_thumbnails         ├─ <blob_storage_path>/source/… 与 .packs/
  ├─ item_texts（文档正文+乐观锁） / item_fts（FTS5）     ├─ <blob_storage_path>/<purpose>/… 与 .packs/
  ├─ blob_packs / blob_pack_* / preferences / GC 视图     └─ blob_storage_locations[purpose]/… 与 .packs/
  ├─ blob_integrity_incidents（静默损坏记录）
  （version.json = 4，PRAGMA user_version = 8）

离线管线：legacy v2 存储 / 前端导出 ──▶ archive v2 (.repo.tar) ──▶ staging 校验 ──▶ 原子切换 v3 storage
```

- **一个 Item 模型覆盖所有对象**。`items.role` 支持 `entity`、`image`、`file`、`dir`、`doc` 和 `tag` 六种角色。文档树通过保留标签 `sys/document/root` 定位唯一顶层隐藏目录，正文存放在 `item_texts`，跨标题与正文的全文检索使用 SQLite FTS5 `trigram`。
- **数据库是唯一事实源，读写模型分离**。`ItemView` 里的 `children`、`blob`、`cover` 均在读取时派生，不另存冗余列；前端所有结构化读写都经 `/action` 完成，不在客户端复刻领域不变量。
- **SQL 是唯一的查询执行器**。没有内存池过滤回退；`filterList`、`listingItemAdvanced`、`listingItemAdvancedIds` 全部编译为参数化 SQL，分页采用基于排序值元组的 keyset 游标（`after_id`）。
- **三层写边界各司其职**。HTTP 与归档入口用 Zod 做严格结构校验，`V3Repository` 在 `BEGIN IMMEDIATE` 事务内执行树无环、角色与删除顺序等领域规则，SQLite `STRICT` 表、`CHECK`、部分唯一索引和触发器守住最终不变量。
- **Tag 是平坦词汇表**。`role='tag'` 的 Item 没有 `tags`、`children`、`kind`、`blob_id`；`attributes.reference_count` 只统计真实的 `item_tags` 关联行数，由数据库触发器自动维护。
- **Blob 身份与物理位置解耦，支持可选 Pack 容器**。`blobs` 表只记录 SHA-256 内容元数据；新副本落点由 `purpose`、`myrepository.local.yaml` 与偏好阈值决定，可以是旧独立文件或固定 512 MiB 的 Pack 文件（`<purpose 根>/.packs/<uuid>.pack`）。已有任意可读副本（旧独立文件或 Pack）时全局复用；`GET /blobs/:id` 经统一读取句柄按“Pack 条目 → 旧独立文件（非 `source` 位置优先，最后 `source`）”查找，URL 恒定不变并支持单段 `Range` 断点续传。
- **Pack 以数据库布局为唯一事实源**。Pack 固定 512 MiB，删除后的空间进入可重用段并原地复用；读取按记录获取租约，清理只归还可重用空间（Pack 文件不缩小、空 Pack 不自动删除），删除旧独立文件才直接释放磁盘。深度校验是独立、手动、只读的任务；Pack 与 SQLite 必须成组备份/恢复，单靠 Pack 无法重建活跃索引。详见 [operations.md](./operations.md)。

## 核心词汇

| 词 | 在这里的意思 |
|---|---|
| **Item** | `items` 表中的一行。内容 Item 包含 `entity`、`image`、`file`、`dir`、`doc` 五种 `role`；标签为 `role='tag'`。 |
| **role / kind** | `role` 决定行的存储形状与约束；`kind` 仅对 `entity` 非空，是开放的小写语义标识（如 `manga`、`repository-options`、`import-option`）。 |
| **ItemView** | 服务端返回、前端消费的联合读取模型（`ContentItemView \| TagItemView`），附带派生的 `children`、`blob`、`cover`。 |
| **Tag Item** | `role='tag'` 的 Item。显示名在 `title`，大小写折叠键在 `name_key`，引用计数在 `attributes.reference_count`。 |
| **item_tags** | 内容 Item 与 Tag Item 的有序多对多关系表，是 `reference_count` 的唯一事实来源。 |
| **文档库（`dir` / `doc`）** | 挂在唯一顶层隐藏根 `dir`（带 `sys/document/root` 标签）下的目录与纯文本文档；`doc` 正文与乐观锁版本号存放在 `item_texts`。 |
| **仓库选项（`repository-options`）** | 带 `sys/repository_options` 标签的单例 `entity`，集中持久化一般查询列表（`queries`）、侧栏折叠/展开与内容策略（`sidebar`）及文档字号（`document_editor`）；旧 `saved-query` 条目在加载时惰性合并至此。 |
| **上传选项（`import-option`）** | 带 `sys/repository_import_options` 标签的 `entity`，保存导入白板中的预设处理步骤（标签与 Item 字段，`steps`）与节点坐标。 |
| **blob / purpose** | `blob` 是以 64 位小写 SHA-256 命名的不可变内容；`purpose`（默认 `source`，另有 `thumbnail`、`derived` 等）决定旧独立文件与 Pack 所属的物理根目录，且只在完全无副本时决定新副本落点。 |
| **Pack** | 固定 512 MiB 的 Blob 容器，位于 `<purpose 根>/.packs/<uuid>.pack`；布局与存活状态仅由 `blob_packs`、`blob_pack_entries`、可重用段/待回收段等数据库表决定，没有 Pack 内索引或记录级存活标记。第一版只为新的、尚无副本的内容创建物理记录，不迁入旧文件、不自动删除空 Pack，无副本/自动修复。 |
| **archive v2** | 后缀为 `.repo.tar` 的外部交换归档格式，包含 `structure.json` 与 `file_pool/`，与内部 SQLite 表结构相互独立。 |
| **storage / schema 版本** | 存储目录的 `version.json` 当前为 **4**（多位置 Blob 布局）；SQLite 的 `PRAGMA user_version` 当前为 **8**（含反向引用索引、清理记录、Blob 统计汇总、`items_kind` 索引、Pack 表/偏好/深度校验状态/GC 视图，以及静默损坏记录表 `blob_integrity_incidents`），二者独立演进。 |

## 几条必须知道的约束

1. **两类树职责分明**。普通收藏树仅允许 `entity` 拥有 `children`（子项可为 `entity` / `image` / `file`），通过完整替换 `children` 数组维护顺序；文档树由 `dir` 包含 `dir` / `doc`，通过 `moveDocumentNode` 原子移动。Tag 不进入任何树。
2. **隐藏文档根受保护且默认不可见**。唯一顶层 `dir`（`parent_id IS NULL`）及系统标签 `sys/document/root` 禁止通过常规接口重命名或删除；`listingItemAdvanced`、`listingItemAdvancedIds` 与 `filterList` 均通过 `VISIBLE_ITEM_SQL` 将其排除。
3. **`TagID` 与 `ItemID` 共用同一主键空间**。新建行取 `MAX(id) + 1`；归档导入与旧库升级时，`Item` 的原数字 ID 保持不变，冲突的旧 `TagID` 会重编号并结构化重写 `attributes` 中的查询与步骤引用。
4. **`reference_count` 由服务端与触发器独占维护**。新增 Tag 固定从 `0` 开始，客户端 payload 中出现 `reference_count` 一律返回 400；Tag 的用户属性只允许 `quick_tag_order`（非负安全整数）和 `tag_color`（7 种颜色之一），`updateTag` 按字段补丁更新，未出现的键保持不变，`null` 表示删除。保存查询或导入步骤里的 TagID 快照不计入引用计数。
5. **普通列表不返回 Tag Item**。`listingItemAdvanced` / `listingItemAdvancedIds` 排除 `role='tag'`；`getItem` / `getItems` 可按 ID 读取任意角色。
6. **删除必须显式清理 `item_tags`**。由于 SQLite 外键 `ON DELETE CASCADE` 不会触发子表 `DELETE` 触发器，仓库在删除 Item 或 Tag 前必须先显式 `DELETE FROM item_tags`，以保证 `reference_count` 准确递减。
7. **日期在线协议为 ISO 字符串，落库为毫秒整数**。SQLite 存储 epoch 毫秒，`POST /action` JSON 传输 ISO 字符串，客户端在 `requestAction()` 响应边界统一还原为 `Date` 实例（不触碰用户 `attributes` 内的普通字符串）。普通 `addItem` 由服务端写入当前时间；需要保留源数据的迁移使用 `addItemWithDates` 显式传入三个日期，服务端按原值保存。
8. **Pack 与 SQLite 成组**。Pack 文件不能单独恢复 Blob 活跃索引或 Item 归属；冷备份/恢复必须同时包含 `myrepository.db`、所有 Blob 根及其 `.packs/` 与配置文件。第一版 Pack 文件损坏会影响其中全部 Blob，只做检测，无副本、纠删码或自动修复；旧独立文件不会自动迁入 Pack。

## 按角色阅读

| 我想…… | 从这里开始 |
|---|---|
| 理解整体架构、分层边界与为什么这样取舍 | [设计理念与架构](./design.md) |
| 查表字段、CHECK/触发器、系统保留标签与标准 `attributes` 结构 | [数据模型](./data-model.md) |
| 加 HTTP action、改 SQL/FTS5 过滤规则、看事务与锁行为 | [后端](./backend.md) |
| 了解页面路由、多栏工作区、客户端缓存队列与各视图交互 | [前端](./frontend.md) |
| 把握界面交互调性、判断何时瞬时切换或破例使用动效与音效 | [UI / UX 设计原则](./ui-ux.md) |
| 配置 `myrepository.local.yaml`、规划多盘 Blob 目录、执行日常备份与排障 | [运行与数据操作](./operations.md) |
| 查 `.repo.tar` 字段规范、导入导出归档或升级旧版存储 | [归档与数据迁移](./migration-and-archive.md) |
| 浏览代码地图、跑测试、按检查清单改代码或维护文档 | [开发与测试](./development.md) |

## 文档地图

- [design.md](./design.md) — 问题边界、整体架构、核心设计原则、四条关键数据流、设计取舍与演进边界。
- [data-model.md](./data-model.md) — 表结构、Blob 引用、Pack 表/偏好与深度校验状态、角色矩阵、树与触发器约束、`ItemView` 与写入模型、系统保留标签与领域 `attributes` 约定。
- [backend.md](./backend.md) — Hono 运行形态、`/action` 与 `/blobs` 协议、Action 速查表、SQL/FTS5 查询引擎、Blob 全局去重与 Pack 写入/校验、写入副作用与缩略图派生。
- [frontend.md](./frontend.md) — 路由地图、多栏工作区、客户端缓存与门控队列、各业务视图职责（含偏好设置与 Blob 管理）、服务器数据与本机偏好边界。
- [ui-ux.md](./ui-ux.md) — 「精确、有趣、克制」设计哲学、零延迟直接操作准则、叙事动效准入条件与前端自检清单。
- [operations.md](./operations.md) — YAML 运行配置、Storage v4 与多位置 Blob 布局、Pack 存储第一版与偏好设置、打开数据库的启动自检、备份策略与常见排障。
- [migration-and-archive.md](./migration-and-archive.md) — archive v2（`.repo.tar`）线格式、前后端导出导入管线、结构化 TagID 重写与全量版本迁移矩阵。
- [development.md](./development.md) — 全栈代码地图、有效脚本与测试分层、分场景改动检查表、文档单点归口规范。

## 事实源

文档用于解释设计与契约，**源码是最终事实源**：

- 数据库 DDL、约束与触发器：[src/server/schema.ts](../src/server/schema.ts)
- Pack 容器 DDL、格式、存储与校验：[src/server/pack/schema.ts](../src/server/pack/schema.ts)、[src/server/pack/format.ts](../src/server/pack/format.ts)、[src/server/pack/store.ts](../src/server/pack/store.ts)、[src/server/pack/verify.ts](../src/server/pack/verify.ts)、[src/shared/blob-pack.ts](../src/shared/blob-pack.ts)
- Blob 统一读写与全局去重：[src/server/blob-service.ts](../src/server/blob-service.ts)
- Schema 自动迁移：[src/server/migrations/v1-to-v2.ts](../src/server/migrations/v1-to-v2.ts)、[src/server/migrations/v2-to-v3.ts](../src/server/migrations/v2-to-v3.ts)、[src/server/migrations/v6-to-v7.ts](../src/server/migrations/v6-to-v7.ts)
- 共享读写模型与领域类型：[src/shared/item.ts](../src/shared/item.ts)、[src/shared/tag.ts](../src/shared/tag.ts)、[src/shared/book-texture.ts](../src/shared/book-texture.ts)
- HTTP 输入校验与 Action 路由表：[src/server/api.ts](../src/server/api.ts)、[src/server/api-blob-routes.ts](../src/server/api-blob-routes.ts)
- 文档树与正文乐观锁：[src/server/repo/documents.ts](../src/server/repo/documents.ts)
- 前端路由与数据编排层：[src/web/app-routes.ts](../src/web/app-routes.ts)、[src/web/api/repository-actions.ts](../src/web/api/repository-actions.ts)、[src/web/api/item-store.ts](../src/web/api/item-store.ts)
- 归档线格式校验：[src/shared/repo-export.ts](../src/shared/repo-export.ts)、[src/server/archive/schema.ts](../src/server/archive/schema.ts)

## 当前边界（摘要）

当前使用 Storage v4 + SQLite Schema v8，支持泛用 Item/Tag 模型、文档库与 FTS5 全文检索、SQL-only 筛选（含 kind 与空 attributes）、带 JS 表达式的批量步骤、多栏工作区、多位置 Blob 存储与 `Range` 下载、可选 Pack 容器与偏好设置、图书贴图、archive v2 导入导出及旧库升级。首页 Blob 摘要卡片主数字是实时登记容量，物理文件合计大小（每个 Pack 文件按一个文件、以文件大小计）与无引用数量来自最近一次成功扫描；点击进入 `/blobs-clean` 分栏页面，提供引用查询、手动清理和独立只读的深度校验。清理 Pack 条目只回收 Pack 内可重用空间，Pack 文件不缩小、空 Pack 不自动删除，只有旧独立文件清理直接释放磁盘。扫描只在手动触发或重建引用索引后执行，可选 7、30、365 天自动回收，到期项在扫描完成时处理。偏好设置（`/preferences`）可修改单个 Blob 大小上限，保存后立即影响后续写入；启用 Pack 的用途由 YAML 控制并需重启。已登记 Pack 异常会触发全局 Blob 存储封锁，Web 启动前与运行中均通过 `getStatus` 检查，只展示封锁页并允许显式跳过；静默损坏记录保存在 `blob_integrity_incidents`。详见 [operations.md](./operations.md)。
