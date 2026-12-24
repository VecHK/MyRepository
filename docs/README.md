# MyRepository v3 文档总览

MyRepository 是一个本地、单用户的资料库。它用一棵泛用的 Item 树组织收藏，用 Tag 做横切分类，用内容寻址 blob 保存原始文件；v3 的元数据在 SQLite，过滤、排序和分页都下推到 SQL。

本页是**文档总览和导航**，不试图在一个文件里讲完所有实现。想了解为什么这样设计，先看 [设计理念与架构](./design.md)；想知道字段和约束，看 [数据模型](./data-model.md)；要改服务端或前端，分别看 [后端](./backend.md) 和 [前端](./frontend.md)。

## 三分钟总览

```text
┌──────────────────────────── 浏览器 ────────────────────────────┐
│ React SPA                                                      │
│ 页面状态在 URL；列表/过滤/选择等界面偏好少量存 localStorage     │
│          │ requestAction()                 │ <img>/fetch       │
└──────────┼─────────────────────────────────┼───────────────────┘
           ▼ PUBLIC HTTP                      ▼
   POST /action                          POST /blobs
   GET  /blobs/:id                      GET  /blobs/:id
           │                                 │
           ▼                                 ▼
┌────────────────────── 单端口 Hono（src/server/main.ts）────────┐
│ /action → createApi → Zod input → V3Repository → SQLite       │
│ /blobs  → blob 上传/读取      blob 字节 → blob_storage_path/…   │
│ 生产：build/ 静态文件；开发：Vite middleware                   │
└───────────────────────────────────────────────────────────────┘
           │
           ├─ <storage_path>/myrepository.db  元数据（items/item_tags/blobs/item_thumbnails）
           ├─ <blob_storage_path>/<purpose>/… 默认 purpose 位置（source、未配置的 purpose）
           └─ 自定义 location/…               blob_storage_locations 映射（如 SSD 上的 thumbnail）

离线命令：legacy v2 storage → archive v2 (.repo.tar) → staging → 原子导入 v3 storage
```

- **一个 Item 模型覆盖所有东西**。`items.role` 支持 `entity`、`image`、`file`、`dir`、`doc` 和 `tag`。文档树用 `sys/document/root` 定位，正文按需从 `item_texts` 读取，全文搜索使用 SQLite FTS5。
- **数据库是唯一事实源**。`ItemView` 里的 `children`、`blob`、`cover` 是读取时派生的，不另存一份；前端写操作都要经过服务器。
- **SQL 是查询执行器**。没有内存 ItemPool 过滤；`filterList`、`listingItemAdvanced`、`listingItemAdvancedIds` 都会编译成带绑定参数的 SQL。排序和翻页使用 keyset cursor。
- **写边界有层次**。HTTP 输入由 Zod 校验，仓库层做领域规则，SQLite 的 CHECK、外键和触发器守住最终不变量。
- **Tag 是平坦的词汇表**。Tag Item 没有 `tags`、`children`、`kind`、`blob`；`attributes.reference_count` 只统计真实的 `item_tags` 关系，由数据库触发器维护。
- **blob 位置由 purpose 决定，接口不暴露位置**。`GET /blobs/:id` 在“其他 purpose 位置 → source”之间查找，URL 不变；支持 `Range` 的单段断点续传（206/416）。

## 核心词汇

| 词 | 在这里的意思 |
|---|---|
| **Item** | 一行 `items`。内容 Item 有 `entity` / `image` / `file` / `dir` / `doc` 五种 role。 |
| **role / kind** | `role` 决定行的存储形状；`kind` 只对 `entity` 非空，是开放的语义类型，例如 `manga`、`saved-query`。 |
| **ItemView** | 服务端返回、前端消费的读取模型。`ItemView = ContentItemView \| TagItemView`，带派生的 `children`、`blob`、`cover`。 |
| **Tag Item** | `role='tag'` 的 Item。名称放在 `title`，另外维护 `name_key` 和 `attributes.reference_count`。 |
| **item_tags** | 内容 Item 与 Tag Item 的有序多对多关系；每一行是一个真实引用，也是 `reference_count` 的来源。 |
| **saved-query** | `kind='saved-query'` 的 entity，`attributes.listing` 里保存筛选、排序等列表设置；其中出现的 TagID 是查询配置，不是 `item_tags` 引用。 |
| **上传选项** | `kind='import-option'` 的 entity，描述拖入文件时使用的标题、Tag、导入步骤和粘贴位置。 |
| **blob** | 内容寻址的不可变文件对象。`id` 是文件内容的 64 位小写 SHA-256 hex；文件可按 purpose 放在不同根目录。 |
| **purpose** | 上传 blob 时的用途名（小写字母/数字/`_`/`-`）；默认是内置的 `source`，用来决定写入哪个位置。 |
| **blob_storage_path** | 必填的 blob 基础目录；没有自定义 location 时写入 `<blob_storage_path>/<purpose>/`。 |
| **blob_storage_locations** | YAML 中的 purpose → blob 根目录映射；`source` 不可配置。 |
| **archive v2** | 用于导出/导入和旧数据迁移的 `.repo.tar`。它有自己的线格式，和内部 SQLite schema 不是同一套模型。 |
| **schema version** | SQLite 的 `PRAGMA user_version` 当前为 **3**。storage format 的 `version.json` 当前为 **4**，两者独立。 |

## 几条必须知道的约束

1. **一棵 Item 树**。`children` 是完整有序子项列表；没有父项时 `parent_id` 和 `order_index` 都是 NULL。树的无环、无重复、不共享子项由仓库层和导入校验保证。
2. **Tag 不进入 Item 树，也不能有子项或标签**。它不是另一种 Item 字段，而是一种 role。
3. **`TagID` 现在就是 `ItemID`**。从 schema v1 打开时会在原数据库内自动迁移到当前版本，旧 TagID 会重新分配并重写相关引用。schema v2 升级会保留所有 ID 并回填标题索引。
4. **`reference_count` 是服务器维护字段，不是输入要求**。新增 Tag 从 0 开始；客户端传入的值会被忽略/覆盖；`updateTag` 替换用户 attributes 时保留当前计数。
5. **普通列表不返回 Tag Item**。`listingItemAdvanced` / `listingItemAdvancedIds` 只查内容 Item；`getItem` / `getItems` 可以取 Tag Item；`getServerStatus.item_count` 不计 Tag。
6. **删除不总是依赖 SQLite 级联**。`item_tags` 故意没有 `ON DELETE CASCADE`，因为 FK 级联不会触发子表的 DELETE trigger；仓库删除前必须显式删关系，才能让 `reference_count` 正确下降。
7. **API 的日期是 ISO 字符串**。客户端在 action 响应边界还原成 `Date`；本地 attributes 里的同名日期字符串不会被误认成 Item 日期。

## 按角色阅读

| 我想…… | 从这里开始 |
|---|---|
| 先理解系统，不急着看字段 | [设计理念与架构](./design.md) |
| 看 `items` 一行到底长什么样、Tag 和引用计数怎么定义 | [数据模型](./data-model.md) |
| 加 action、改 SQL 过滤、看写入/删除流程 | [后端](./backend.md) |
| 认路页面、知道每个屏幕为什么存在 | [前端](./frontend.md) |
| 启动服务、配置 blob 位置、迁数据、导入 archive | [运行与数据操作](./operations.md) |
| 跑测试、加字段/加 action、修改文档 | [开发与测试](./development.md) |
| 写/读 archive 的字段级格式 | [archive v2 线格式](./repo-export.md) |

## 文档地图

- [design.md](./design.md) — 问题边界、设计原则、整体架构、四条主要数据流、关键取舍和当前限制。
- [data-model.md](./data-model.md) — 实体、表结构、role 矩阵、关系、`ItemView`、写入模型、不变量、Tag 和 `reference_count`、ID 与 v1→v2 迁移。
- [backend.md](./backend.md) — 服务启动、模块地图、HTTP 协议、action 目录、过滤/排序/批量转换 SQL、写入流程、blob/缩略图、archive 导入、错误处理。
- [frontend.md](./frontend.md) — 路由与页面地图、页面用途、操作流、URL/localStorage、客户端数据边界；只讲用途，不讲 hooks/props/CSS。
- [operations.md](./operations.md) — YAML 配置、启动与构建、storage/blob 布局、schema 初始化与 blob 布局迁移、旧数据导出/导入、常见维护边界。
- [development.md](./development.md) — 代码地图、测试分层、改 schema/action/filter/UI 的检查清单、文档维护规则。
- [repo-export.md](./repo-export.md) — archive v2 的布局、`structure.json` 字段、blob 文件名和版本规则。

## 事实源

文档解释代码，**代码是最终事实源**。字段和约束的权威来源是 [schema.ts](../src/server/schema.ts)；读取/写入类型在 [item.ts](../src/shared/item.ts) 和 [tag.ts](../src/shared/tag.ts)；HTTP 输入校验在 [api.ts](../src/server/api.ts)；前端路由在 [app-routes.ts](../src/web/app-routes.ts)；archive 线类型在 [schema.ts](../src/server/archive/schema.ts)。若文档与代码不一致，以代码为准并更新对应文档。

## 当前边界（摘要）

当前实现包含 v3 SQLite 存储、泛用 Item/Tag 模型、SQL-only 查询、单端口 web 服务、purpose 多位置 blob 存储、缩略图/书封派生、archive v2 导入导出和 v1→v2 schema 迁移。当前**不包含**账号/权限、多用户、DB Worker 异步查询层、blob GC、完整 v3 备份恢复工具、通用 migration 框架、Tag 层级。完整说明和取舍见 [design.md](./design.md) 与 [operations.md](./operations.md)。
