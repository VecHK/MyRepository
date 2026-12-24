# 开发与测试

[返回文档总览](./README.md)

这篇文档面向改代码的人：代码地图、测试怎么分层、改 schema/action/filter/UI 时还要检查什么、文档如何维护。接口与模型细节分别见 [backend.md](./backend.md) 和 [data-model.md](./data-model.md)。

## 1. 代码地图

```text
src/shared/                 前后端共享的类型与纯逻辑（没有数据库/HTTP 依赖）
  item.ts                   ItemID/TagID、ItemView 联合、Add/Patch 类型
  tag.ts                    Tag = TagItemView、TagSnapshot、to_tag_snapshot
  attributes.ts             Attributes / TagAttributes
  filter.ts                 FilterGroup / FilterRule
  bulk-transform-steps.ts   apply_bulk_tag_steps、bulk_transform_would_change
  quick-tags.ts             quick tag 排序/颜色 helper
  repo-export.ts            archive v2 的文档类型与版本
  book-texture.ts           book_texture 领域解析

src/server/                  v3 运行时与离线数据处理
  main.ts                   单端口 Hono + Node adapter、dev Vite / prod 静态路由
  program-start.ts          YAML 配置 + blob 准备 + storage 打开
  config.ts                 myrepository.yaml 解析与 Zod 校验
  blob-store.ts             BlobStore：purpose 写入位置/读取遍历/冲突检查
  api.ts                    Hono app、/action、Zod 输入、lock gate、action 表
  api-blob-routes.ts        /blobs 上传、GET/HEAD、Range 206/416
  blob-range.ts             Range header 解析/范围判定、blob ETag
  client-static.ts          生产静态文件与 SPA fallback（Hono middleware）
  db.ts / storage.ts        SQLite 打开、PRAGMA、schema 初始化、事务、version.json
  storage-migration.ts      storage v3→v4 blob 布局迁移
  schema.ts                 表、索引、CHECK、trigger
  migrations/               schema v1、v2 → 当前版本
  repo/documents.ts          文档树操作、正文和版本校验
  tag-id-rewrite.ts         listing/steps 的 TagID/快照重写和引用收集
  repo/repository.ts        V3Repository：读取模型、写入、Tag、锁、blob
  repo/filter-sql.ts        filter/sort/bulk-transform SQL
  blobs.ts / thumbnails.ts  SHA-256、MIME、缩略图生成
  archive/                  archive v2 读写、校验、import、legacy export
  commands/                 导入导出、blob 布局迁移 CLI
  utils/                    图片/书封纹理领域工具
  legacy/                   旧 v2 代码（导出器和 oracle 用，不在 v3 运行时路径；仍用 Koa）

src/web/                     React SPA（页面、组件、客户端 action 边界）
test/server/                 后端与 shared 的 Vitest 测试
test/web/                    前端/shared 的纯逻辑测试
docs/                        总览与主题文档
```

`src/server/legacy/` 不是给新功能扩展的地方：它保留旧 API/ItemPool 和 `filter-sql` 的旧 oracle。`src/server/main.ts` 不引用它。跨 v3 的新行为应该放在 `src/server` 本体的模块里。

## 2. 测试

```bash
npm test -- --run   # Vitest 单次运行
npm test            # package script 本身是 vitest run
npm run typecheck
npm run build-front
```

- 测试框架是 Vitest；配置在 [vitest.config.ts](../vitest.config.ts)，环境是 `node`，包含 `test/server/**/*.test.ts` 和 `test/web/**/*.test.ts`，使用 forks pool。
- 测试文件是 TypeScript，由 Vitest 转换；`npm run typecheck` 的 `include` 是应用的 `src`（以及少量 `.js` 测试），**不覆盖这些 `.ts` 测试**。不要让测试里的类型问题靠 typecheck 兜底。
- 测试大多用临时目录、临时 SQLite 和 fixture，在 afterAll/afterEach 清理；不写仓库的 `storage`。涉及真实 storage 的手工迁移要另做备份/副本验证。
- v3 API 测试通过 `test/server/v3/hono-test-client.ts` 的 `hono_request(app)` 把 Hono 的 fetch 经 Node adapter 接到 supertest；这样上传测试能拿到 `c.env.incoming`，不依赖 Koa callback。旧 legacy Koa 测试保持原样。

测试分层：

| 层 | 目录/例子 | 主要保护什么 |
|---|---|---|
| schema / 模型 | `test/server/v3/schema-migration.test.ts`、`tag-items.test.ts` | v1→v2 迁移、Tag Item、name_key、reference_count、触发器、角色约束、删除路径。 |
| blob 配置/位置 | `test/server/v3/blob-storage.test.ts`、`storage-migration.test.ts` | YAML schema/严格校验、purpose/location 写入、其他 purpose→source 读取、启动冲突、storage v3→v4、缩略图/derived 落点。 |
| blob 下载/Range | `blob-range.test.ts`、`blob-range-http.test.ts`、`client-static.test.ts` | 单段 Range/416、If-Range、HEAD、流式 206、Hono 静态文件与 SPA fallback。 |
| repository/API | `server-api.test.ts`、`listing-sort.test.ts`、`filter-sql.test.ts` | action 合约、锁、keyset、SQL filter 与旧语义 parity、listing 排除 Tag。 |
| archive | `archive-import.test.ts`、`archive-tar.test.ts`、`export-legacy-v2.test.ts` | archive 校验/导入、Tag ID 冲突重编号、多归档合并、blob 去重、回滚。 |
| shared / 纯逻辑 | `test/web/bulk-transform.test.ts`、`repo-export.test.ts`、`action-response.test.ts` | 步骤算法、archive 生成、时间字符串/Date 边界。 |
| 前端 helper/UI 逻辑 | `test/web/*-test.ts` | 路由解析、列表选择/滚动、日期筛选、Tag 选择、阅读器布局等纯逻辑；不启动浏览器。 |
| Python 文档外的手工验证 | — | 完整服务启动、真实迁移副本、build、CLI 帮助/一次性 smoke。 |

常用命令补充：`npm run build-front` 验证生产前端；`npm run v3:import -- --help` / `npm run v3:export-legacy -- --help` / `npm run v3:migrate-blob-layout -- --help` 确认 CLI 能加载。真实 blob 布局迁移前先备份 metadata 与所有 blob 根；测试不写仓库的 `storage`。

## 3. 改动检查清单

### 3.1 改 schema / 数据模型

1. 改 [schema.ts](../src/server/schema.ts) 的 DDL、索引、CHECK 或 trigger；同时更新 `V3_SCHEMA_VERSION`。
2. 如果已有 v1/v2 库，要提供旧版的原地迁移（参考 [migrations/v1-to-v2.ts](../src/server/migrations/v1-to-v2.ts)）；迁移要在一个事务内，校验完整性，处理旧数据里的 TagID/快照引用。不要假设用户可以从零重建。
3. 更新 [item.ts](../src/shared/item.ts)、[tag.ts](../src/shared/tag.ts) 等 shared 类型和 helper；读模型是联合类型时，更新所有用 `item.tags` 的地方为 `item_tag_ids(item)`，不要直接访问可能不存在的字段。
4. 更新 `V3Repository` 的读写、删除、更新日期与 lock 行为；触发器负责的字段（例如 `reference_count`、name_key）不能只靠客户端写。
5. 更新 `test/server/v3` 的 schema/迁移/repository/API 测试，特别覆盖：旧数据升级、重复/非法输入、删除后的副作用、Tag ID 映射。
6. 更新 [data-model.md](./data-model.md)（字段/约束/Schema version），必要时更新 [design.md](./design.md) 的取舍和 [operations.md](./operations.md) 的迁移说明。

`Items` 树的父子角色、无环、`entity` 的 children 完整替换及 `dir` 下的移动规则由 repository 校验，改动时需要覆盖对应写路径。

### 3.2 改 blob 配置 / 存储位置

1. 配置字段和默认值只在 [config.ts](../src/server/config.ts) 定义；`blob_storage_path` 必填、`source` 不可配置、purpose 必须匹配 `^[a-z0-9_-]+$`。改字段要更新 `myrepository.yaml` 的示例和 [operations.md](./operations.md)。
2. 所有 blob 路径读写走 `BlobStore`（`src/server/blob-store.ts`）；不要在别处拼 `<storage>/blobs`。写入口必须显式传 purpose（默认 `source` 仅在 API 边界/内部生成处决定）。
3. 改读取候选时保持“其他 purpose → source”的顺序；改配置校验时保留启动冲突硬失败，不添加 override。
4. 已有 storage 的布局变化要 bump `V3_STORAGE_VERSION` 并提供显式迁移；同步 `storage.ts` 的版本检查、archive import 的版本判断、迁移 CLI 和 v3→v4 测试。
5. 增加/调整测试：purpose path、default fallback、custom missing→fail、read fallback、startup conflict、HTTP `POST /blobs` 的 purpose、thumbnail/derived、旧 storage 迁移与失败重试。
6. 更新 [data-model.md](./data-model.md)、[design.md](./design.md)、[backend.md](./backend.md)、[operations.md](./operations.md) 的相关段落。

### 3.3 加 / 改 action

1. 在 [api.ts](../src/server/api.ts) 定义 payload 类型和 Zod schema，补 ActionRoute 方法；新增输入一律 strict object 校验，Tag 专属分支与通用 Item 的边界要清楚。
2. 在 `V3Repository` 落实现有事务/校验模式；需要锁、计数、update_date 变化时明确写；不要让 Layer 2 规则泄漏到客户端。
3. 更新客户端调用点（`requestAction` 是统一边界）。如果需要新 `ItemView` 字段，先改 shared 类型再改 UI。
4. 在 `server-api.test.ts` 加成功/失败/锁/边界测试；Tag 类 action 还要测试与普通 Item 的交叉（例如 Tag id 不带 tags）。
5. 更新 [backend.md](./backend.md) 的 action 目录；新的用户可见行为补进 [frontend.md](./frontend.md)；模型变化补进 [data-model.md](./data-model.md)。

### 3.4 加 / 改 filter rule

1. 在 [shared/filter.ts](../src/shared/filter.ts) 补规则名和输入类型（如果规则是新概念）。
2. 在 [repo/filter-sql.ts](../src/server/repo/filter-sql.ts) 写参数化 SQL；确认 operator/input 的非法输入返回 false 或明确报错；不要拼用户字符串。
3. 比较旧 `ItemFilterCond` oracle 的行为（`test/server/v3/filter-sql.test.ts` 有 parity 组）；保留 invert、group 短路、NULL 与缺失、数组类型等边界。
4. 补 `listing-sort` / `filter-sql` 测试；如果新字段希望有索引，要配迁移、查询计划和性能说明。
5. 更新 [backend.md](./backend.md) 的规则表；如果 UI 增加新编辑器，更新 [frontend.md](./frontend.md) 的 ListingBar 用途。

### 3.5 加 / 改前端页面

1. 先把路由放 [app-routes.ts](../src/web/app-routes.ts)，在 [Frame.tsx](../src/web/Frame.tsx) 接页面；无效/旧链接要有回退。
2. 页面只消费 `/action` 的 `ItemView` 和 `requestAction` 错误；不要在 UI 复刻 `reference_count`、Tag 唯一性、树约束。
3. 新本地偏好要版本化（参考 `listing-data.ts`），版本不匹配回退默认；不要把它们当服务器数据。
4. 若改 Tag 过滤、排序、批量转换：先确认后端/SQL 语义；前端只组合 filter/steps 并显示结果。
5. 在 `test/web` 加纯逻辑测试（路由、查询参数、列表/选择/日期等）；最终至少 `npm run build-front`。
6. 更新 [frontend.md](./frontend.md) 的页面用途；字段或 action 变化则链接/更新对应 detail doc。

### 3.6 改 archive / 迁移

1. archive 线格式以 [repo-export.md](./repo-export.md) 和 [archive/schema.ts](../src/server/archive/schema.ts) 为准；改字段必须考虑 v1 拒收、v2 兼容、旧导出器的语义。
2. 导入/导出后要校验 Item `source_id`、Tag `source_id`、Tags 名称/属性、`listing`/`steps` 的 TagID 重写、blob 内容和 `reference_count`，并跑完整性检查。
3. 迁移/导入的 ID 分配要避开仍然被引用的旧 TagID；不要用全局字符串替换数字，要用 `tag-id-rewrite.ts` 的结构化路径。
4. 增加冲突、重复归档、空目标、append、失败回滚的测试；更新 archive 文档及 operations/data-model 的迁移段落。

## 4. 文档维护规则

- **一个概念一个 canonical 位置**：字段/约束/Tag 行为只在 [data-model.md](./data-model.md) 写完整；API/查询流程在 [backend.md](./backend.md)；页面用途在 [frontend.md](./frontend.md)；设计理由在 [design.md](./design.md)。其他文档用链接，避免复制后漂移。
- 文档从 [总览](./README.md) 一步可达；每篇详情顶部有返回总览链接。新增文档要加入总览的“文档地图”。
- 相对链接要指向真实文件；文件名、action、route 用源码里的名字。不要写容易过期的行号；链接到文件即可。
- 文档用当前实现事实，不写“未来计划”混进规范；未实现内容放到 design 的“当前范围/演进方向”或 operations 的边界里。
- 每次改 schema、action、filter、route、archive 或迁移时，把对应 detail doc 视作同一个变更的一部分；最后一次验证至少 `git diff --check`，并扫一遍内部链接。
- `docs/repo-export.md` 是 archive 线格式的权威页，不要把它与内部 `items` 表混为一谈；外部 `file_id` 字段名与 v3 blob id 的差异要在文档里保留说明。

## 5. 提交前的常用验证

- `npm run typecheck`
- `npm test -- --run`
- `npm run build-front`
- `npm run v3:import -- --help`、`npm run v3:export-legacy -- --help`（涉及 CLI 时）
- 真实 storage 迁移/导入只对**备份副本**或已确认备份后做，并检查 `PRAGMA user_version`、`foreign_key_check`、`integrity_check`、内容/Tag 计数与归档 source_id 映射。

相关架构背景见 [design.md](./design.md)；运维操作见 [operations.md](./operations.md)。
