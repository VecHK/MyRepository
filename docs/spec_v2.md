# myrepo v2 — 规格说明书

## 1. 设计理念

myrepo 是一个 **network-native 的通用数据基座**。它的定位类似"网络版 localStorage"——任何应用程序通过 HTTP API 读写结构化数据，无需自建存储层。

### 核心原则

| 原则 | 说明 |
|------|------|
| **类型自由** | Entity 的 `type` 字段是自由字符串，不由系统预定义。新类型通过 Handler manifest 声明。 |
| **模式自由** | `properties` 为 JSONB，字段不固定。后端只做通用结构校验，字段级校验由 Handler 的前端实现。 |
| **关系即 Tag** | 不使用专门的关联表。实体间的任意有向关系通过 tag 命名约定表达。 |
| **层级即 parent** | 父子层级通过 `parent` 列实现，不维护双向引用数组。 |
| **NAS 原生** | 面向个人/小团队部署，单实例、无外部依赖、数据完全可控。 |
| **多用户预留** | Schema 包含 `users` 表与 `created_by`/`updated_by` 字段，架构上为多用户/权限预留插槽，当前不启用。 |

### 使用场景

```
┌─────────────────────────────────────────────┐
│               myrepo (核心数据层)              │
│         POST /action 统一端点                 │
│                                             │
│  ┌──────┐  ┌──────┐  ┌──────┐  ┌────────┐  │
│  │ 博客  │  │ 图库  │  │ 漫画  │  │  记账  │  │ ← 消费者应用
│  │type: │  │type: │  │type: │  │ type:  │  │
│  │article│ │image │  │manga │  │ ledger │  │
│  └──────┘  └──────┘  └──────┘  └────────┘  │
│                    ▲                        │
│  ┌──────────────────────────────────────┐   │
│  │  文档系统 (核心应用，type: page 等)    │   │
│  └──────────────────────────────────────┘   │
└─────────────────────────────────────────────┘
```

---

## 2. 技术栈

| 层 | 技术 |
|----|------|
| 运行时 | Node.js + TypeScript (ESM) |
| HTTP 框架 | Koa 2 + @koa/router |
| 数据库 | PostgreSQL |
| ORM | Drizzle ORM |
| 测试 | pg-mem |
| 文件存储 | 本地文件系统 (FilePool，目录分裂) |
| 图片处理 | sharp |

---

## 3. 数据模型

### 3.1 核心概念

```
Entity  — 一切数据的原子单位。每个 Entity 属于一个 type。
Tag     — 分类标签 + 关联关系的统一机制。
User    — 用户标识（多用户预留，当前使用 system 用户）。
```

### 3.2 Entity

```typescript
Entity {
  id:           EntityID              // 自增主键
  type:         string                // 类型名，对应 Handler manifest 的 type
  title:        string                // 显示名称
  parent:       EntityID | null       // 父实体 ID（树状层级）
  sort_order:   number                // 同 parent 下的排序权重（浮点数）
  properties:   Record<string, any>   // 类型专有字段（JSONB）
  created_by:   UserID | null         // 创建者
  updated_by:   UserID | null         // 最近修改者
  created_at:   Date                  // 创建时间
  updated_at:   Date                  // 最近更新时间
}
```

#### 3.2.1 parent 层级

`parent` 列实现严格的树状结构。一个 Entity 属于至多一个父 Entity。

```
mangacollection (parent=null)
  ├── mangabook (parent=collection_id)
  │     ├── image (parent=book_id)
  │     └── image (parent=book_id)
  └── mangabook (parent=collection_id)
```

子实体查询：

```sql
SELECT * FROM entities WHERE parent = ? ORDER BY sort_order, id
```

不维护"children"数组字段——由 `parent` 列的反向查询获得。

#### 3.2.2 sort_order

浮点数排序，支持在任意位置插入而无需批量更新：

```
初始:  A(sort=1.0)  B(sort=2.0)  C(sort=3.0)
将 C 移到 A、B 之间: C.sort_order = 1.5   ← 只改一行
```

拖拽公式：`(prev.sort_order + next.sort_order) / 2`

精度退化时，前端可触发该父节点下所有子实体的重编号（1.0, 2.0, 3.0...）。

#### 3.2.3 properties

JSONB 列，承载 Handler 定义的所有类型专有字段。后端只校验以下通用约束：

1. `title`：非空字符串
2. `type`：已注册的有效类型名
3. `parent`：null 或正整数（循环引用由 DB 层检测）
4. `tags`：数组且去重
5. `properties`：plain object（非数组、非 null）

**后端不校验 properties 内具体字段的类型、必填性**——由 Handler 的 schema 定义指导前端进行校验。

### 3.3 Tag

```typescript
Tag {
  id:           TagID       // 自增主键
  name:         string      // 标签名
  name_lower:   string      // 小写形式，UNIQUE 约束保证全局唯一
  properties:   JSONB       // 可扩展属性
}
```

`name_lower` 列通过数据库 UNIQUE 约束保证大小写不敏感的全局唯一性。

### 3.4 Entity-Tag 关联

```sql
entity_tags (
  entity_id → entities(id) ON DELETE CASCADE,
  tag_id    → tags(id) ON DELETE CASCADE,
  UNIQUE(entity_id, tag_id)
)
```

删除 Entity 或 Tag 时，关联自动清理。

---

## 4. 关系系统（Tag-Based Relations）

实体间的任意关系通过 **tag 命名约定** 表达。不使用专用关联表。

### 4.1 命名规范

一条有向关系生成两个 tag：

```
sys/rel/[uuid]               ← 关联组标识（参与该关系的所有实体共享）
sys/rel/[uuid]/name/[role]   ← 该实体在此关系中的角色名
```

### 4.2 示例

"海贼王卷1"（id=42）是"海贼王卷2"（id=99）的**前传**：

```
实体 42 打 tag: sys/rel/abc-123,  sys/rel/abc-123/name/prequel
实体 99 打 tag: sys/rel/abc-123,  sys/rel/abc-123/name/sequel
```

### 4.3 查询

找到与实体 A 关联的所有实体：

```sql
SELECT e.* FROM entities e
JOIN entity_tags et ON e.id = et.entity_id
WHERE et.tag_id IN (
  SELECT et2.tag_id FROM entity_tags et2
  JOIN tags t ON et2.tag_id = t.id
  WHERE et2.entity_id = ? AND t.name_lower LIKE 'sys/rel/%'
)
AND e.id != ?
```

找到关联中扮演特定角色的实体：

```sql
SELECT e.* FROM entities e
JOIN entity_tags et ON e.id = et.entity_id
WHERE et.tag_id IN (
  SELECT tag_id FROM entity_tags WHERE entity_id = ?
  AND tag_id IN (SELECT id FROM tags WHERE name_lower LIKE 'sys/rel/%')
)
AND e.id != ?
AND EXISTS (
  SELECT 1 FROM entity_tags et2
  JOIN tags t2 ON et2.tag_id = t2.id
  WHERE et2.entity_id = e.id
  AND t2.name_lower = 'sys/rel/[uuid]/name/[role]'
)
```

### 4.4 设计理由

- **零额外 Schema**：不需要 `entity_relations` 表，不需要 `source_type`、`target_type` 等列
- **无限扩展**：任意关系类型、任意方向、任意参与者数量，全部由 tag 命名约定承载
- **反向查询**：通过 tag 的 `name_lower` LIKE 查询即可找到同一关系的所有参与者
- **关系元数据**：tag 的 `properties` 列可存储关系的附加信息

---

## 5. Handler 系统

Handler 是**前端消费者**的概念。它定义一种数据类型的结构、校验规则和展示方式。后端只负责注册类型和透传 schema，不做展示逻辑。

### 5.1 目录结构

```
handlers/
├── types.ts                   ← 共享类型定义
├── image/
│   └── manifest.ts
├── mangabook/
│   └── manifest.ts
└── mangacollection/
    └── manifest.ts
```

### 5.2 Manifest 格式

```typescript
// handlers/types.ts

export interface PropertyDef {
  label:      string
  valueType:  'string' | 'number' | 'boolean' | 'datetime' | 'file' | 'ref' | 'markdown' | 'richtext'
  required?:  boolean
  default?:   any
  multiple?:  boolean
}

export interface HandlerManifest {
  type:        string
  label:       string
  description?: string
  icon?:       string
  filePolicy:  'none' | 'single' | 'multiple'
  schema: {
    properties: Record<string, PropertyDef>
  }
}

export function defineHandler(m: HandlerManifest): HandlerManifest { return m }
```

### 5.3 filePolicy 语义

| 值 | 含义 | 示例 |
|----|------|------|
| `none` | 不直接持有文件，数据通过 children 承载 | mangabook, mangacollection |
| `single` | 一个 Entity 对应一个文件 | image |
| `multiple` | 一个 Entity 对应多个文件 | 预留 |

### 5.4 后端行为

启动时：

1. 扫描 `handlers_path` 目录
2. 对每个子目录，`import()` 其 `manifest.ts`
3. 校验 `type` 全局唯一，构建 `Map<TypeName, HandlerManifest>`
4. 通过 HTTP API `listHandlers` 暴露给所有消费者

---

## 6. 内置 Handler

### 6.1 image

```typescript
defineHandler({
  type: 'image',
  label: '图片',
  icon: '🖼️',
  filePolicy: 'single',
  schema: {
    properties: {
      file:       { label: '文件', valueType: 'file', required: true },
      width:      { label: '宽度', valueType: 'number' },
      height:     { label: '高度', valueType: 'number' },
      thumbnail:  { label: '缩略图', valueType: 'file' },
    },
  },
})
```

### 6.2 mangabook

```typescript
defineHandler({
  type: 'mangabook',
  label: '漫画本',
  icon: '📖',
  filePolicy: 'none',
  schema: {
    properties: {
      author:           { label: '作者', valueType: 'string' },
      publicationDate:  { label: '出版日期', valueType: 'datetime' },
      isbn:             { label: 'ISBN', valueType: 'string' },
      publisher:        { label: '出版社', valueType: 'string' },
      cover:            { label: '封面', valueType: 'file' },
      volume:           { label: '卷号', valueType: 'number' },
      summary:          { label: '简介', valueType: 'markdown' },
    },
  },
})
```

### 6.3 mangacollection

```typescript
defineHandler({
  type: 'mangacollection',
  label: '漫画合集',
  icon: '📚',
  filePolicy: 'none',
  schema: {
    properties: {
      author:      { label: '作者', valueType: 'string' },
      publisher:   { label: '出版社', valueType: 'string' },
      cover:       { label: '封面', valueType: 'file' },
      description: { label: '描述', valueType: 'markdown' },
      startDate:   { label: '开始日期', valueType: 'datetime' },
      endDate:     { label: '结束日期', valueType: 'datetime' },
      status:      { label: '连载状态', valueType: 'string' },
    },
  },
})
```

### 层级示例

```
mangacollection "海贼王"
  ├── mangabook "卷1"
  │     ├── image "第1页"
  │     ├── image "第2页"
  │     └── image ...
  ├── mangabook "卷2"
  │     └── image ...
  └── mangabook "卷3"
        └── image ...
```

---

## 7. 数据库 Schema

### 7.1 users

```sql
CREATE TABLE users (
  id         serial PRIMARY KEY,
  name       text UNIQUE NOT NULL
);
```

初始数据：`INSERT INTO users (name) VALUES ('system')`

### 7.2 entities

```sql
CREATE TABLE entities (
  id           serial PRIMARY KEY,
  type         text NOT NULL,
  title        text NOT NULL,
  parent       int REFERENCES entities(id) ON DELETE SET NULL,
  sort_order   decimal DEFAULT 0,
  properties   jsonb DEFAULT '{}',
  created_by   int REFERENCES users(id),
  updated_by   int REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_entities_type ON entities(type);
CREATE INDEX idx_entities_parent_sort ON entities(parent, sort_order);
```

### 7.3 entity_tags

```sql
CREATE TABLE entity_tags (
  entity_id  int REFERENCES entities(id) ON DELETE CASCADE,
  tag_id     int REFERENCES tags(id) ON DELETE CASCADE,
  UNIQUE(entity_id, tag_id)
);
```

### 7.4 tags

```sql
CREATE TABLE tags (
  id           serial PRIMARY KEY,
  name         text NOT NULL,
  name_lower   text UNIQUE NOT NULL,
  properties   jsonb DEFAULT '{}'
);

CREATE INDEX idx_tags_name_lower ON tags(name_lower);
```

---

## 8. API

### 8.1 端点

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/action` | 统一操作端点 |
| POST | `/file` | 上传文件 |
| POST | `/file/:file_id` | 覆盖文件 |
| DELETE | `/file/:file_id` | 删除文件 |
| GET | `/readfile/:file_id` | 获取文件流 |
| GET | `/files/:file_id` | 静态文件代理 |

### 8.2 Action 清单（22 个）

#### Entity CRUD

| Action | Payload | 说明 |
|--------|---------|------|
| `createEntity` | `EntityForm` | 创建实体 |
| `getEntity` | `EntityID` | 查询单个 |
| `getEntities` | `EntityID[]` | 批量查询 |
| `updateEntity` | `{ id, data }` | 部分更新 |
| `deleteEntity` | `EntityID` | 删除（CASCADE 清理 tags，SET NULL children） |

#### Entity 查询

| Action | Payload | 说明 |
|--------|---------|------|
| `listEntities` | `ListOpts` | 分页/排序/过滤 |
| `getChildren` | `{ parentId, opts? }` | 查询子实体 |

#### Entity 排序

| Action | Payload | 说明 |
|--------|---------|------|
| `reorderEntity` | `{ id, sortOrder }` | 更新 sort_order |
| `reorderChildren` | `{ parentId, ids }` | 批量重排子实体 |

#### Tag CRUD

| Action | Payload | 说明 |
|--------|---------|------|
| `newTag` | `TagForm` | 创建标签 |
| `deleteTag` | `TagID` | 删除标签 |
| `getTag` | `TagID` | 查询标签 |
| `updateTag` | `{ id, data }` | 更新标签 |
| `searchTag` | `string` | 模糊搜索 |
| `checkTagDuplicates` | `string[]` | 批量查重 |

#### Entity-Tag 关联

| Action | Payload | 说明 |
|--------|---------|------|
| `addTag` | `{ entityId, tagId }` | 给实体打标签 |
| `removeTag` | `{ entityId, tagId }` | 移除标签 |
| `getEntityTags` | `EntityID` | 获取实体的所有标签 |
| `getTaggedEntities` | `TagID` | 获取标签下的所有实体 |

#### 工具

| Action | Payload | 说明 |
|--------|---------|------|
| `generateThumb` | `FileID` | 生成 AVIF 缩略图 |
| `listHandlers` | 无 | 返回所有已注册 Handler manifest |

### 8.3 通用类型

```typescript
// 创建/更新
type EntityForm = {
  type:        string
  title:       string
  parent?:     EntityID | null
  sort_order?: number
  properties?: Record<string, any>
}

type EntityPatch = Partial<EntityForm>

// 列表查询
type ListOpts = {
  type?:       string              // 按类型过滤
  parent?:     EntityID | null     // 按父实体过滤（null 查根节点）
  sort_by?:    'id' | 'title' | 'created_at' | 'updated_at' | 'sort_order'
  desc?:       boolean
  limit?:      number
  after_id?:   EntityID            // 游标分页
  filter_groups?: FilterGroup[]    // 过滤规则
}

type TagForm = {
  name:        string
  properties?: Record<string, any>
}
```

### 8.4 FilterGroup 过滤规则

沿用 v1 的 FilterRule / FilterGroup 模型，但规则名适配新 Entity 模型：

| 规则名 | input | 说明 |
|--------|-------|------|
| `title` | `string` | 标题包含 |
| `type` | `string` | 类型匹配 |
| `has_tag` | `TagID` | 含有指定标签 |
| `empty_tag` | `null` | 无标签 |
| `is_child` | `null` | `parent IS NOT NULL` |
| `is_root` | `null` | `parent IS NULL` |
| `parent` | `EntityID \| null` | 父实体等于指定值 |
| `property_equal` | `{ key, value }` | properties 中某键精确匹配 |
| `property_exists` | `string` | properties 中存在某键 |

多组 FilterGroup 之间为 AND 关系，组内由 `logic` 字段决定。

---

## 9. 架构

### 9.1 目录结构

```
repository/
├── handlers/                       ← Handler manifest 定义
│   ├── types.ts
│   ├── image/manifest.ts
│   ├── mangabook/manifest.ts
│   └── mangacollection/manifest.ts
│
├── src/server/
│   ├── db/
│   │   ├── schema.ts              ← Drizzle ORM schema
│   │   ├── connection.ts          ← createDB()
│   │   └── migrate.ts             ← 迁移执行
│   │
│   ├── core/
│   │   ├── entity.ts              ← Entity 类型
│   │   ├── entity-validator.ts    ← 5 条通用校验
│   │   ├── tag.ts                 ← Tag 类型
│   │   ├── file.ts                ← FileID（保留）
│   │   ├── id.ts                  ← 品牌类型（保留）
│   │   └── handler-registry.ts    ← Handler 扫描/注册
│   │
│   ├── repo/
│   │   ├── entity-repo.ts         ← EntityRepository
│   │   ├── tag-repo.ts            ← TagRepository
│   │   ├── filter-builder.ts      ← FilterRule → SQL
│   │   └── file-pool.ts           ← 文件池（保留）
│   │
│   ├── api/
│   │   └── index.ts               ← Koa HTTP API
│   │
│   ├── config/
│   │   └── index.ts               ← Config 类型 + 校验
│   │
│   ├── init/
│   │   └── repository.ts          ← async initRepositoryInstance()
│   │
│   ├── commands/
│   │   └── clean.ts               ← 清理孤立文件
│   │
│   ├── utils/
│   │   ├── my-validator.ts        ← 通用校验器框架
│   │   ├── cli.ts                 ← CLI 工具
│   │   ├── directory.ts           ← 目录操作
│   │   ├── json.ts                ← JSON 读写
│   │   └── generate-image.ts      ← 图片处理
│   │
│   ├── main.ts
│   ├── diagnosis.ts
│   └── my-config.ts
│
└── test/                           ← pg-mem 全异步测试
```

### 9.2 依赖层级

```
api/ ──→ repo/ ──→ db/ ──→ PostgreSQL
  │         │
  └──→ core/ （实体类型、校验、Handler 注册）
```

### 9.3 RepositoryInstance

```typescript
type RepositoryInstance = {
  config:        Config
  db:            DrizzleClient
  filePool:      FilePool
  typeRegistry:  Map<string, HandlerManifest>
  entityRepo:    EntityRepository
  tagRepo:       TagRepository
}
```

### 9.4 Config

```typescript
type Config = {
  http_api_port:                  number
  internal_fileserver_http_port:  number
  database_url:                   string
  handlers_path:                  string
  filepool_path:                  string
}
```

---

## 10. 异步架构

v2 所有数据操作全面异步化。移除 v1 的同步 `PoolOperation` + `Memo` + 不可变 diff 模式。

```
HTTP Request (async)
  └→ API handler (async)
       └→ entityRepo.create(db, form) → Promise<Entity>
            └→ db.insert(entities).values(...) → await
```

全部 Repository 方法返回 `Promise`，API 层通过 `await` 消费。

---

## 11. 启动流程

```
1. createConfig() → Config
2. createDB(config.database_url) → DrizzleClient
3. runMigrations(db) → 创建表
4. registerHandlers(config.handlers_path) → Map<TypeName, HandlerManifest>
5. initFilePool(config.filepool_path) → FilePool
6. createEntityRepo(db) + createTagRepo(db) → Repositories
7. Object.freeze(RepositoryInstance)
8. createServerApi(config, repo) → Koa app
9. listen()
```

---

## 12. 相对于 v1 的变更概要

### 移除

- `core/ItemPool.ts` — 内存池 → PostgreSQL
- `core/TagPool.ts` — 同上
- `core/Pool.ts` — PoolOperation/diff 算法
- `core/Attributes.ts` — 被 `properties` JSONB 替代
- `repo/storage/` — JSON 文件存储引擎
- `utils/bisection.ts` — 二分插入 → `sort_order` 列
- `utils/linked-list.ts` — 未使用
- `config.storage_path` — JSON 存储路径废弃
- 旧 API 兼容层（`projectToItem` 等）

### 新增

- `db/` — Drizzle ORM schema + 连接
- `repo/entity-repo.ts` — Entity 仓储
- `repo/tag-repo.ts` — Tag 仓储
- `repo/filter-builder.ts` — FilterRule → SQL
- `core/entity-validator.ts` — 通用校验
- `core/handler-registry.ts` — Handler 加载
- `handlers/` — 类型定义
- `config.database_url` — 数据库连接
- `config.handlers_path` — Handler 目录

### 保留

- `core/id.ts` — 品牌类型 ID
- `core/file.ts` — FileID 构造/解析
- `repo/file-pool.ts` — 文件池（磁盘管理）
- `utils/my-validator.ts` — 校验器框架
- `utils/generate-image.ts` — sharp 缩略图
- `utils/cli.ts` — CLI 辅助
- `utils/directory.ts` — 目录操作
- `utils/json.ts` — JSON 读写（工具函数保留）
- 文件 API（`POST /file`, `GET /files/:id` 等）

---

## 13. 实施计划

| # | 阶段 | 产出 |
|---|------|------|
| 1 | DB Schema + 连接 | `db/schema.ts`, `db/connection.ts`, `db/migrate.ts`, `drizzle.config.ts` |
| 2 | Handler 基础设施 | `handlers/types.ts`, `defineHandler()`, `core/handler-registry.ts` |
| 3 | Handler Manifest | image, mangabook, mangacollection |
| 4 | 通用校验器 | `core/entity-validator.ts` |
| 5 | FilterRule → SQL | `repo/filter-builder.ts` |
| 6 | EntityRepository | `repo/entity-repo.ts` |
| 7 | TagRepository | `repo/tag-repo.ts` |
| 8 | Config + Init 重构 | `config/index.ts`, `init/repository.ts`, `my-config.ts` |
| 9 | API 层 | `api/index.ts` (22 action) |
| 10 | Commands + Diagnosis | `commands/clean.ts`, `diagnosis.ts`, `main.ts` |
| 11 | 清理废弃代码 | 移除 v1 残余 |
| 12 | 测试重写 | pg-mem 全异步 |

---

## 14. 多用户/权限预留

当前阶段不实现认证与权限，但 Schema 与 API 架构已预留扩展点：

```
users 表                  → 用户标识
entities.created_by       → 实体所有权
entities.updated_by       → 最近编辑者
API RequestContext.user   → 未来中间件注入（当前为 system 用户）
```

后续实现权限时：在 Repository 层增加 `user` 参数的权限检查，无需修改 Schema。
