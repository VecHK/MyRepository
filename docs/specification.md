# MyRepository 项目规格说明书

## 1. 项目概述

MyRepository 是一个**自托管的媒体资源仓库系统**，用于管理图片、漫画、文档等多媒体资源及其元数据。

**核心功能：**
- 条目（Item）的增删改查，支持多字段索引排序、多级过滤
- 标签（Tag）管理，支持名称搜索、去重保证
- 文件上传/存储，支持缩略图生成
- 父子条目层级（如漫画与其章节/页面）
- 自定义属性（Attributes）扩展元数据

**定位：**个人/小团队使用的本地优先资源管理后端。无外部依赖、无认证体系，数据完全可控。

---

## 2. 技术栈

| 层 | 技术 | 用途 |
|----|------|------|
| 运行时 | Node.js + TypeScript | ESM 模块 |
| HTTP 框架 | Koa 2 + @koa/router | API 路由 |
| 数据不可变 | immutable v4 | 所有集合结构不可变 |
| 函数式工具 | ramda v0.30 | curry, partial, pipe, sort 等 |
| 异步工具 | vait | Memo, Wait, Sequence, Queue, concurrentMap, QueuePool |
| 前端 | React 18 + Vite 6 + axios | Web 管理界面 |
| 测试 | Vitest 3 | 单元测试 |
| 持久化 | 本地 JSON 文件 + 文件系统 | 版本化目录存储 |

---

## 3. 系统架构

```
┌──────────────────────────────────────────────────────┐
│                    MyRepository                       │
├──────────────────────────────────────────────────────┤
│                                                       │
│  ┌─────────────┐  HTTP POST/GET/DELETE                │
│  │  前端 (React)│──→ ┌──────────────────────────┐     │
│  │  axios      │←──  │   Server (Koa)            │     │
│  └─────────────┘     │                           │     │
│                      │  POST /action ──────────┐ │     │
│  ┌──────────────┐    │  POST /file              │ │     │
│  │ 外部脚本      │──→ │  GET  /files/:id ──┐    │ │     │
│  │ (collect.ts) │    │  DELETE /file/:id   │    │ │     │
│  └──────────────┘    └─────────────────────┼────┼─────┘     │
│                                             │    │          │
│                          ┌──────────────────┘    │          │
│                          ▼                       ▼          │
│              ┌─────────────────────┐  ┌──────────────────┐  │
│              │   ActionRoute       │  │  File API        │  │
│              │   (action dispatch) │  │  upload/delete/   │  │
│              │                     │  │  read             │  │
│              └────────┬────────────┘  └────────┬─────────┘  │
│                       │                        │            │
│              ┌────────▼────────────┐  ┌────────▼─────────┐  │
│              │  RepositoryInstance │  │   File Pool       │  │
│              │  ┌──────────────┐   │  │   磁盘文件管理     │  │
│              │  │  ItemPool    │   │  │   目录分裂存储     │  │
│              │  │  TagPool     │   │  └──────────────────┘  │
│              │  │  Storage     │   │                        │
│              │  └──────────────┘   │                        │
│              └─────────────────────┘                        │
│                       │                                    │
│              ┌────────▼────────────┐                       │
│              │   存储层             │                       │
│              │   (异步队列写入)      │                       │
│              │   (v2 JSON 文件)     │                       │
│              └─────────────────────┘                       │
└──────────────────────────────────────────────────────────┘
```

### 模块对照

| 模块 | 文件路径 | 职责 |
|------|---------|------|
| API 路由 | `src/server/api/index.ts` | 所有 HTTP 端点定义、action 分发 |
| 条目池 | `src/server/core/ItemPool.ts` | Item 的不可变集合、索引、过滤、CRUD |
| 标签池 | `src/server/core/TagPool.ts` | Tag 的不可变集合、名称索引、搜索 |
| 通用池操作 | `src/server/core/Pool.ts` | PoolOperation wrapper、diff 算法、标签删除级联 |
| Item 实体 | `src/server/core/Item.ts` | 条目类型定义、构建、序列化/反序列化 |
| Tag 实体 | `src/server/core/Tag.ts` | 标签类型定义、构建 |
| FileID | `src/server/core/File.ts` | 文件 ID 构造与解析 |
| ID 系统 | `src/server/core/ID.ts` | 品牌类型 ID 定义 |
| 自定义属性 | `src/server/core/Attributes.ts` | 属性类型定义与校验器 |
| 文件池 | `src/server/repo/file-pool.ts` | 磁盘文件管理：目录分裂、编号、清理 |
| 存储引擎 | `src/server/repo/storage/` | 持久化：Driver、StorageQueue、版本管理 |
| 运行时校验 | `src/server/utils/my-validator.ts` | 内置校验器组合框架 |
| 二分查找 | `src/server/utils/bisection.ts` | 排序插入算法 |
| CLI 指令 | `src/server/commands/` | 命令行工具（clean, backup-items-tags, restore-items-tags, update-storage） |

---

## 4. 核心数据模型

### 4.1 ID 系统 — 品牌类型 (Branded Types)

`src/server/core/ID.ts`

```typescript
type ID<T, DistinctName> = T & { __TYPE__: DistinctName }

// 使用示例：
ItemID = ID<number, 'ItemID'>
TagID  = ID<number, 'TagID'>
FileID = ID<string, 'FileID'>
```

**目的：**在类型层面区分不同种类的 ID，防止将 TagID 错误传递给期望 ItemID 的函数。运行时这些类型退化为底层类型（`number` 或 `string`），无额外开销。

`Id<T, DistinctName>()` 是一个 identity 函数，将值上溯为品牌类型。`maxId(items)` 遍历数组找到最大 ID 值，用于构建 Pool 时的 `latest_id` 计算。

### 4.2 条目 (Item)

`src/server/core/Item.ts`

**运行时类型 (Item):**

```typescript
Item {
  id:              ItemID                       // 唯一数字 ID
  title:           string                       // 标题
  tags:            TagID[]                      // 关联标签 ID 列表
  cover:           FileID | null                // 封面文件 ID
  cover_width:     number                       // 封面宽度(px)
  cover_height:    number                       // 封面高度(px)
  original:        FileID | ItemID[] | null     // 源文件 或 子条目 ID 列表
  parent:          ItemID | null                // 父条目 ID
  attributes:      Attributes                   // 自定义键值属性
  release_date:    Date | null                  // 发布日期
  create_date:     Date                         // 创建日期
  update_date:     Date                         // 最近更新日期
}
```

**API 输入类型 (ItemJSONForm):** 与 Item 基本一致，但日期字段为 ISO 字符串格式：
- 省略 `id`, `create_date`, `update_date`（由系统生成）
- `release_date` 为 `string | null`（ISO 字符串）

**序列化类型 (Item_raw):** 与 Item 一致，但所有 Date 字段为 ISO 字符串。`toRawItem()` / `parseRawItem()` 负责 Date ↔ string 互转。

**父子关系模型：**

条目的层级通过两个字段组合实现：

1. **从子条目视角：**`parent` 字段指向父条目 ID，为 `null` 表示是根条目
2. **从父条目视角：**`original` 字段为 `ItemID[]` 时，该数组即为子条目 ID 列表

这是一种**双向引用**设计：
- 当 `original` 为 `ItemID[]` 且 `parent` 为 `null` 时，条目是聚合体（如一本漫画），聚合了若干子条目
- 当 `parent` 为非空且 `original` 为 `FileID | null` 时，条目是一个叶子节点（如漫画的一页）

```
┌───────────┐
│ Item A    │  parent=null, original=[B,C]
│ (父条目)   │
└─────┬─────┘
      │
  ┌───┴────┐
  ▼        ▼
┌──────┐  ┌──────┐
│Item B│  │Item C│  parent=A, original=FileID
└──────┘  └──────┘
```

**文件引用与清理追踪：**

系统通过 `collectReferencedFileIds()` (`src/server/core/ItemPool.ts:562`) 收集所有被引用的 FileID：
- 遍历所有 Item 的 `cover` 字段（非 null 时）
- 遍历所有 Item 的 `original` 字段（为 FileID 时，即非数组非 null 时）

这些引用用于文件池的孤文件清理功能。

### 4.3 标签 (Tag)

`src/server/core/Tag.ts`

```typescript
Tag {
  id:          TagID        // 唯一数字 ID
  name:        string       // 标签名称（在全局大小写不敏感唯一）
  attributes:  Attributes   // 自定义键值属性
}

TagForm = Omit<Tag, 'id'>   // 创建标签的输入类型
```

**名称唯一性保证：**
- `TagPool` 维护一个 `name_table: Immutable.Map<LowercaseTagName, TagID>`
- 所有名称查找/比较都经过 `toLower()` 转为小写（大小写不敏感）
- 创建标签前通过 `tagnameHasDuplicate()` 检查重复
- 更新名称时先检查新名称是否与已有标签冲突

**名称索引 (name_table)：**
- 类型是 `Immutable.Map<LowercaseTagName, TagID>`，即小写名称 → TagID 的映射
- 使得通过名称查找标签是 O(1) 操作
- 同时是名称唯一性的约束保证

### 4.4 FileID

`src/server/core/File.ts`

```
FileID = ID<string, 'FileID'>
// 结构: "[数字编号].[格式扩展名]"
// 示例: "0.jpg", "42.png", "100.avif"
// 无扩展名时: "0", "42"
```

**构造 (constructFileID):**
```typescript
constructFileID(num: number, format: string = ''): FileID
// 验证: num 必须是正整数，format 必须只含 [a-zA-Z0-9]
// 输出: format 非空时 → "${num}.${format}"
//       format 为空时 → "${num}"
```

**解析 (parseFileID):**
```typescript
parseFileID(fid: FileID) → [number, string | null]
// 返回 [文件编号, 格式扩展名 | null]
```

**文件编号管理：**

文件编号是单调递增的全局正整数序列。编号状态持久化在 `filepool_path/latest.json` 中，通过 `Sequence()` 保证写入的原子性（避免并发请求得到相同编号）。

### 4.5 自定义属性 (Attributes)

`src/server/core/Attributes.ts`

```typescript
type Attributes = Record<string, AttributeValueType>

type AttributeValueType =
  | string | number | boolean                          // 基本类型
  | Array<string | number | boolean>                   // 基本类型数组
```

**约束：**
- 键必须是字符串
- 值必须是上述类型，或上述类型的数组
- 数组内不允许嵌套数组
- 每个值通过 `isAttributeValue()` 函数递归校验

**用途：**为 Item 和 Tag 提供灵活的元数据扩展，如 `{ "author": "张三", "year": 2024, "tags": ["a", "b"] }`。

---

## 5. ItemPool — 条目集合引擎

`src/server/core/ItemPool.ts`

### 5.1 数据结构

```typescript
ItemPool {
  latest_id:  ItemID                          // 当前最大 ID，用于分配新 ID
  map:        Immutable.Map<ItemID, Item>     // ID → Item 的映射
  index: {
    id:            ItemID[]                   // 按 ID 升序排列
    create_date:   ItemID[]                   // 按创建日期升序排列
    update_date:   ItemID[]                   // 按更新日期升序排列
    release_date:  ItemID[]                   // 按发布日期升序排列
  }
}
```

### 5.2 索引构造 (constructItemIndex)

1. 收集所有 ID 生成 `id` 索引：按数字大小升序排列
2. 生成 `create_date`、`update_date`、`release_date` 索引：按日期升序排列（null 值排最前）
3. 日期索引的排序规则：
   - 取两个 ID 对应的 Item 的日期字段值
   - 如果某值为 `null`，它排在前（视为「最早」）
   - 否则按 `Date.valueOf()` 数值比较

**关键设计：**`index` 中的所有字段都是 `ItemID[]`——它们不存储 Item 本身，只存储 ID 的排序顺序。实际数据始终从 `map` 中按 ID 取。这避免了数据冗余，保持了不可变更新的局部性。

### 5.3 索引字段 (ItemIndexedField)

可供排序的字段：
```
'id' | 'release_date' | 'create_date' | 'update_date'
```

所有 listing/filtering 操作都在这四个索引字段上执行，不可按 `title` 等非索引字段排序。

### 5.4 分页选择器 (select)

```typescript
select<T>(list: T[], direct: -1|1, start: number, limit: number,
          filterCond: (item: T) => boolean): T[]
```

- `direct`: 前进方向，`1` 为升序、`-1` 为降序
- `start`: 起始索引位置
- `limit`: 最大返回数量，`0` 表示不限制
- `filterCond`: 应用于每个元素的过滤谓词，仅符合条件的计入结果
- 遍历方向：升序从 `start` 向后，降序从 `start` 向前

### 5.5 listing 流程 (listingItemAdvanced)

```typescript
listingItemAdvanced(item_pool, sort_by, after_id?, limit, desc, filter_groups) → ItemID[]
```

1. 选择对应排序字段的 `index[sort_by]`
2. 确定起始位置：
   - `after_id` 未提供 → 从列表首（升序）或尾（降序）开始
   - `after_id` 已提供 → 在索引中查找该 ID 的偏移位置，从其相邻位置开始
3. 传入 `FilterCond`（由 `ItemFilterCond(filter_groups)` 构建）调用 `select()`
4. 返回符合条件的 ID 列表

`listingItemSimple()` 是简单包装，将 `FilterRule[]` 包装为单组 `FilterGroup`。

### 5.6 过滤系统 (FilterRule / FilterGroup)

**FilterRule:

```typescript
FilterRule {
  name:    FilterRuleName       // 规则名称
  input:   any                  // 规则参数（类型取决于 name）
  logic:   "and" | "or"         // 与同组其他规则的逻辑关系
  invert?: boolean              // 是否取反判定结果（默认 false）
  use_regexp?: boolean          // 预留字段
}
```

**FilterGroup:**

```typescript
FilterGroup {
  logic:   "and" | "or"         // 组内规则的逻辑关系
  invert:  boolean              // 是否取反整个组的结果
  rules:   FilterRule[]         // 组内规则列表
}
```

**多组之间的逻辑关系：**外层为 AND 关系。多个 FilterGroup 之间是 AND，组内由 `logic` 字段决定。

**FilterRuleName 全量：**

| 规则名 | input 类型 | 语义 |
|--------|-----------|------|
| `title` | `string` | 标题包含指定子串 |
| `has_tag` | `TagID` | 含有指定标签 |
| `empty_tag` | `null` | 无任何标签 |
| `empty_release_date` | `null` | 发布日期为空 |
| `has_multi_original` | `null` | `original` 为数组（即聚合多个子条目） |
| `is_child_item` | `null` | `parent` 非空（即为子条目） |
| `parent` | `ItemID \| null` | 父条目等于指定值 |
| `attribute_equal` | `{ name, value }` | 自定义属性精确匹配 |
| `__tagname_contains` | `string` | 所含某个标签名包含关键词 |
| `__tagname_equal` | `string` | 所含某个标签名精确等于 |
| `__custom_predicate` | `(item) → boolean` | 自定义谓词函数（仅供内部使用） |

**判定流程：**

1. 单个规则判定：`rulePredicate(rule, item)` 根据 `name` 执行对应逻辑
2. 组扣判定：`groupPredicate(group, item)` 遍历组内所有 `rules`，根据 `logic` 合取：
   - `and`: 所有规则通过才通过，任一条不通过直接返回 `false`
   - `or`: 任一条通过即通过，都不通过则返回 `false`
   - 每个规则的结果还会受 `invert` 反转
3. 多组判定：`ItemFilterCond(filter_groups)` 遍历所有 `groups`，各组之间为 AND 关系

**`attribute_equal` 规则的特殊比较逻辑 (`compareAttribute`):**
- 检查 `attributes` 对象中是否存在该属性名
- 如果期望值是数组：比较时要求实际值也是数组、且长度相同、且每个元素对应相等
- 如果期望值是基本类型：直接 `===` 比较

**`__tagname_contains` 和 `__tagname_equal` 的预处理：**
这两个规则名在 API 层被接收后，由服务端在 `listingItemAdvanced` 处理中转换为 `__custom_predicate`：
- `__tagname_contains`: 调用 `searchTag()` 搜索标签名，将搜索结果 ID 列表内联到谓词中
- `__tagname_equal`: 通过 `name_table` 精确查找 TagID，直接内联

这样的设计避免了客户端需要先查询 TagID 再发过滤请求的两次往返。

### 5.7 条目 CRUD 细节

**addItem:** 分配新 ID（`latest_id + 1`），构造好新 Item 后插入 `map`，同时在四个索引的末尾追加新 ID。对于 `release_date` 索引，使用 `insertReleaseDateToIndex()` 通过二分查找确定精确插入位置。

**deleteItem:** 前置检查——不能删除有子条目的父条目，也不能删除有子条目的条目（`original` 为数组且非空）→ 移除 `map` 中的条目，同时从四个索引中各移除该 ID。

**updateItem:** 接收 `Partial<ItemJSONForm>`。关键约束：
- **禁止直接修改 `parent` 字段**——父子关系的变更必须通过修改父条目的 `original` 字段来间接管理
- 如果 `original` 字段被更新，先递归处理子条目关系后，再从 `updateForm` 中删除该字段进行后续更新
- `tags` 会通过 `unique()` 去重
- `release_date` 变更会导致该条目的 ID 在 `release_date` 索引中重新定位（先从旧位置移除，通过二分法插入新位置）
- `update_date` 字段每次更新时自动设为「当前时间」，并在 `update_date` 索引中移动到末尾（表示最近更新）

**updateItemOriginal:** 处理 `original` 字段的级联逻辑：
1. 如果旧 `original` 是数组，先解除旧子条目的 `parent` 指向（设为 null）
2. 如果新 `original` 是数组，将新子条目的 `parent` 设置为该条目 ID
3. 禁止子条目列表中含有条目自身

### 5.7.1 批量更新锁

`lock` 保存当前 `ItemPool` 快照。锁定期间仅允许 `updateInLock` 和 `unlock` action：

- `updateInLock` 使用与 `updateItem` 相同的更新逻辑，但不刷新 `update_date`、不移动 `update_date` 索引，也跳过单次 `ApplyItemStorage` 的同步写入；
- `unlock` 用 `diffItemPoolMap` 对锁定快照与当前 item pool 做一次全量 diff，将 adds/dels/changes 统一提交给 item storage 写入队列，再清除快照并解除锁定；
- 锁定状态只保存在 `RepositoryInstance` 的内存中，重启后自动解除。

### 5.8 release_date 索引的二分插入 (insertReleaseDateToIndex)

`src/server/utils/bisection.ts`

```typescript
insertReleaseDateToIndex(prop, map, id_list, insert_id, insert_date) → ItemID[]
```

算法：
1. 将 `insert_date`（可能为 null）转换为数值（null → 0，否则为 `.valueOf()`）
2. 调用 `bisectionCallback()` 在现有 ID 列表中查找插入位置
3. `bisectionCallback` 是一个泛型的二分查找函数：
   - 终止条件：区间长度 ≤ 2
   - 在终止区间内遍历每个位置，找到最后一个「小于等于输入值」的位置
   - 处理等值情况：通过 `sameValueRangeCallback()` 找到等值区间的边界
4. 返回 `[-1, id_list.length - 1]` 范围的索引，表示插入位置的前一个元素的索引
   - 返回 `-1` 说明输入值最小，应该插入到数组开头
   - 返回 `len - 1` 说明输入值最大，应该插入到数组末尾
5. 在找到的位置后插入新 ID

```typescript
// bisectionCallback 核心伪代码：
function bisectionCallback(list, getInputValue, getValue, start, end):
  if list.length == 0:  return -1
  if list.length == 1:  return (val >= getValue(list[0])) ? 0 : -1
  if end - start <= 2:
    // 处理等值边界，然后逐个比较
    for i = e down to s:
      if val >= getValue(list[i]): return i
      if i == 0: return -1
  else:
    mid = start + floor((end - start) / 2)
    if getValue(list[mid]) < val:         // 输入值更大，向右半区搜索
      recurse(mid, end)
    else:                                 // 输入值更小，向左半区搜索
      recurse(start, start + ceil((end-start)/2))
```

---

## 6. TagPool — 标签集合引擎

`src/server/core/TagPool.ts`

### 6.1 数据结构

```typescript
TagPool {
  latest_id:   TagID
  map:         Immutable.Map<TagID, Tag>           // ID → Tag
  name_table:  Immutable.Map<LowercaseTagName, TagID>  // 小写名 →  TagID
  index: {
    name:       TagID[]    // 按拼音排序的标签名索引（zh-u-kn-true 排序规则）
  }
}
```

### 6.2 名称唯一性

所有标签名在 `name_table` 中以**小写形式**存储。这意味着：
- 标签名是大小写不敏感唯一的
- `tagnameHasDuplicate()` 通过 `name_table.get(toLower(name))` 的 O(1) 查找判断
- 创建/更新时都会进行重复检查

### 6.3 名称检索

- **`getTagByName(name)`**: O(1) 通过 `name_table` 查找
- **`searchTag(name, limit=30)`**: 遍历 `name_table` 的所有键，对每个小写标签名做 `indexOf` 子串匹配
- **名称排序**: `index.name` 使用 `localeCompare('zh-u-kn-true')`，支持中文拼音排序

### 6.4 updateTag 名称变更流程

当更新 Tag 的名称时：
1. 校验新名称非空
2. 校验新名称不与已有标签重复
3. 从 `name_table` 中删除旧名称条目
4. 向 `name_table` 添加新名称条目
5. 重建名称索引（`constructTagIndex`）

---

## 7. PoolOperation — 通用池操作封装

`src/server/core/Pool.ts`

### 7.1 为什么需要 PoolOperation

`ItemPool` 和 `TagPool` 均使用**不可变数据结构**（`Immutable.Map`），每次增删改操作都会返回一个新的 Pool 实例。系统需要在每次操作后：
1. 更新内存中的 Pool（让后续读取看到最新数据）
2. 计算新旧 Pool 之间的差异（adds/dels/changes）
3. 将差异写入持久化存储

`PoolOperation` 将这三步封装在一起，提供了类型安全的泛型接口。

### 7.2 类型签名

```typescript
PoolOperation<Pool, PoolItem>(pool, updatedCallback)
  → [getPool, opFn, setPool]
```

**泛型参数：**
- `Pool`: 集合类型（如 `ItemPool` 或 `TagPool`）
- `PoolItem`: 集合中的条目类型（如 `Item` 或 `Tag`）

**返回值：**
- `getPool()`: 闭包内保存的当前 Pool 引用
- `opFn(op, ...args)`: 执行操作并触发了更新的回调
- `setPool()`: 直接覆盖 Pool 引用（主要用于标签删除级联场景）

### 7.3 内部机制

`opFn` 的执行逻辑（以 ItemPool 为例）：

```
step 1: res = opFn(getPool(), ...args)   // 执行不可变操作，获得结果
step 2: prev = getPool()                  // 捕获操作前的 Pool（用于 diff）
step 3: 判断 res 的类型：
  - 如果是数组 [item, newPool]：setPool(newPool)，return item
  - 如果不是数组 (newPool)：setPool(newPool)，return undefined
step 4: 调用 updatedCallback(opFn, prev)  // 通知外部 diff 已就绪
```

**updatedCallback** 是 `PoolOperation` 创建时外部注入的回调。在 `ApplyItemStorage` / `ApplyTagStorage` 中，这个回调会计算 diff 并将变化写入存储队列。

### 7.4 Memo 的作用

`getPool` / `setPool` 使用 vait 库的 `Memo` 实现。Memo 是一个简单的闭包式可变引用：

```typescript
const [get, set] = Memo(initialValue)
// get() 读取当前值，set(newValue) 更新当前值
```

这让 Pool 的引用可以在模块间共享而不需要传递 wrapper 对象。

---

## 8. diff 算法详解 (diffItemPoolMapFast)

`src/server/core/Pool.ts`

这是系统的关键算法之一，负责在每次 Pool 变更后高效地计算差异。分为三个独立子算法：`collectAdds`、`collectDels`、`collectChanges`。

### 8.1 diffItemPoolMapFast 入口

```typescript
diffItemPoolMapFast(current_pool, prev_pool):
  dels    = collectDels(current_pool, prev_pool)
  adds    = collectAdds(current_pool.map, prev_pool.latest_id + 1, current_pool.latest_id)
  changes = collectChanges(prev_pool, current_pool)
  return { dels, adds, changes }
```

### 8.2 collectAdds — 新增 ID 收集

```typescript
collectAdds(map_new, from_id, to_id):
  for id = from_id to to_id:
    if map_new.has(id): adds.push(id)
  return adds
```

**前置条件：**由于 ID 是单调递增分配的，新条目一定是在大于旧 `latest_id` 的 ID 范围内。

**流程：**
1. 范围 `[prev.latest_id + 1, current.latest_id]` 内的所有 ID 都是候选新增
2. 遍历该范围的每个 ID，检查是否存在于新 pool 的 `map` 中
3. 如果存在，记录到 `adds` 列表

**时间复杂度：**O(新增数量)，略去 `latest_id` 范围内的 gap（某些 ID 可能因为删除而不连续，但删除是最新的 ID 被删除的极端情况很少见，且 ID 不回收使用）。

**为什么不能简单地做 set difference：**如果使用 map 的 keySet 差集（`map_new.keySet - map_prev.keySet`），虽然能覆盖一般情况，但它无法区分被删除后又重新创建的 ID。通过 `latest_id` 范围来约束 `adds` 的判定，可以排除 ID 回收带来的歧义。

### 8.3 collectDels — 删除 ID 收集

```typescript
collectDels(current_pool, prev_pool):
  start = findDifferent(current_pool.index.id, prev_pool.index.id)
  current_idx = start
  for i = start to prev_pool.index.id.length - 1:
    prev_id = prev_pool.index.id[i]
    current_id = current_pool.index.id[current_idx]
    if prev_id != current_id:
      dels.push(prev_id)    // prev_id 在当前 pool 中不存在 → 被删除
    else:
      current_idx += 1       // 两个 ID 相同，继续向后比较
  return dels
```

**核心思路：**两个 `id` 索引都是升序排列。逐个比较这两个有序列表，找出在旧列表中但不在新列表中的 ID。

#### findDifferent — 二分查找找到第一个不同点

```typescript
findDifferent(current_ids, prev_ids, start=0, end=prev_ids.length-1):
  if prev_ids.length == 0:  return 0
  if prev_ids.length == 1:  return 0
  if end - start <= 2:      return start      // 终止条件
  // 递归二分
  mid = start + floor((end-start) / 2)
  if prev_ids[mid] == current_ids[mid]:     // 相同，后半段搜索
    recurse(mid, end)
  else:                                      // 不同，前半段搜索
    recurse(start, start + ceil((end-start)/2))
```

**算法策略：**
1. 使用二分查找定位「第一个不匹配」的位置——两条 ID 列表在某个前缀是相同的，从某个位置开始出现差异
2. 递归停止时 `end - start <= 2`，返回 `start` 作为第一次不同的位置
3. 从这个位置开始线性扫描，逐项比对两个有序列表：
   - `prev_id != current_id` → `prev_id` 已被删除，记录到 `dels`
   - `prev_id == current_id` → 两者都存在，`current_idx` 向前移动

**时间复杂度：**O(log n) 用于二分定位 + O(k) 用于线性扫描剩余部分（k 为差异数量）。在大多数增删改操作只影响少量条目的场景下，这比全量 map 比较的 diffItemPoolMap（O(n) 遍历所有条目）快得多。

### 8.4 collectChanges — 修改 ID 收集

```typescript
collectChanges(prev_pool, current_pool):
  changes = []
  current_idx = 0
  for prev_idx = 0 while both within bounds:
    current_id = current_pool.index.update_date[reverseIdx(current_idx)]
    prev_id    = prev_pool.index.update_date[reverseIdx(prev_idx)]

    if current_id > prev_pool.latest_id:
      // 新增条目，其 ID 大于旧的 latest_id，直接跳过
      current_idx += 1
    else if current_id == prev_id:
      // 两个 ID 相同，比较引用
      if prev_item === curr_item:  return changes   // 引用相同，无更改
      else:  changes.push(current_id);  current_idx++; prev_idx++
    else:
      // current_id != prev_id
      if !current_pool.map.has(prev_id):
        // prev_id 已被删除，跳过
        prev_idx += 1
      else if prev_item === curr_item:
        return changes  // 无更改
      else:
        changes.push(current_id);  current_idx++; prev_idx++
  return changes
```

**关键设计：**

1. **从 `update_date` 索引反向遍历（`reverseIdx`）**：
   - `update_date` 索引是按日期升序排列的，越靠近末尾表示最近更新
   - `reverseIdx(idx, len) = len - 1 - idx`，将 `current_idx=0` 对应到索引最后一个元素（最近更新）
   - 反向遍历意味着**优先检查最近更新的条目**——这正是存放 change 概率最高的地方
   - 一旦遇到「两个池中的同一 ID 指向相同引用（引用同一）」就立即返回 `changes`——因为从这点开始更早的条目之间必然没有差异

2. **跳过新增条目**（`current_id > prev_pool.latest_id`）：这些条目由 `collectAdds` 处理，不在此收集

3. **跳过已删除条目**（`prev_id` 不在 `current_pool.map` 中）：由 `collectDels` 处理

4. **引用同一性比较**（`prev_item === curr_item` 即引用相等）：
   - 利用 `Immutable.Map` 的特性：如果对象没有被修改，Immutable.Map 会返回相同的引用
   - 如果 `prev_item === curr_item`，说明条目未被修改，且其后的所有条目（按更新时间更早的）也必然未被修改
   - 这是一个**提前退出**的优化，使得 `collectChanges` 在最常见的情况下仅检查少量条目

**时间复杂度：**O(d) 其中 d 是最近修改的条目数量（通常很小）。思路精巧在于：
- 利用 `update_date` 索引让最新的 updation 排最后
- 反向遍历优先检查最新变更
- 一旦碰到无更改的条目就立即终止

### 8.5 算法对比：慢版本 vs 快版本

系统提供了两种 ItemPool diff 算法：

| | `diffItemPoolMap` (慢版本) | `diffItemPoolMapFast` (快版本) |
|---|---|---|
| 原理 | 遍历新 pool 的整个 map (reduce) | 分三路独立算法 |
| 时间复杂度 | O(n) — n 为条目总数 | O(d + k) — d 为变更数，k 为 ID 范围 |
| 优点 | 实现简单，对所有操作类型通用 | 在条目量巨大但每次只更新少量条目的场景下极快 |
| 当前使用于 | （保留在代码中，可用于对照） | **AppliedItemStorage 中正式使用** |

**为什么正式使用 `diffItemPoolMapFast`：**
在条目数上万甚至更多的场景下，如果每次修改都要全量 reduce 遍历所有条目来计算 diff，耗时无法接受。`diffItemPoolMapFast` 的 O(d+k) 复杂度使得 diff 计算几乎不受总条目量影响，保证了操作的实时性。

### 8.6 TagPool diff

TagPool 相比之下比较简单——标签数量通常远小于条目数量（几百到几千），直接使用 `diffTagPoolMap` 遍历所有标签计算 diff 已足够：

```typescript
diffTagPoolMap(map_new, map_prev):
  map_new.reduce(({dels, adds, changes}, tag_new):
    tag_prev = map_prev.get(tag_new.id)
    if tag_prev:
      if tag_prev !== tag_new:  changes.set(prev_id, tag_new)
      else:                     （保持不变）
      dels = dels.delete(tag_new.id)   // 存在 → 不是删除
    else:
      adds.set(tag_new.id, tag_new)    // 不存在 → 新增
  return { dels: map_prev, adds: Immutable.Map(), changes: Immutable.Map() }
```

初始 `dels` 设为旧 map 的副本。遍历新 map 的过程中，如果发现某个 ID 在旧 map 中也存在，就从 `dels` 中移除它——最后 `dels` 中剩下的就是「在旧 map 中但不在新 map 中」的条目，即被删除的。

标签数量较少且 diff 计算直接比较整个 map，不需要像 ItemPool 那样进行二分加速。

---

## 9. 存储层 — 持久化引擎

### 9.1 总体架构

```
存储层
├── StorageQueue (异步写入队列)
│   └── QueuePool<ID, StorageQueueType>  // vait 的 QueuePool
├── Driver (文件系统 I/O)
│   └── 每个 Item/Tag 一个独立的 JSON 文件
└── 版本化管理
    ├── v1 (旧版，单文件 items.json + tags.json)
    └── v2 (当前，每个条目/标签独立文件 + 目录分裂)
```

### 9.2 v2 存储格式

**核心设计：**每个 Item 和 Tag 存为一个独立的 JSON 文件。

**Item 存储路径：**
```
<storage_path>/item-pool/
├── 0/          ← 目录分裂间隔: 4000
│   ├── 0.json
│   ├── 1.json
│   ├── ...
│   └── 3999.json
├── 4000/
│   ├── 4000.json
│   └── ...
└── version     ← 存储版本号标识
```

**Tag 存储路径：**
```
<storage_path>/tag-pool/
├── 0/
│   ├── 0.json
│   ├── 1.json
│   └── ...
└── version
```

**单个 Item JSON 文件内容:** 存储为 `Item_raw` 格式（Date → ISO 字符串）：
```json
{
  "id": 42,
  "title": "示例",
  "tags": [1, 2],
  "cover": "0.jpg",
  "cover_width": 1920,
  "cover_height": 1080,
  "original": ["1.png"],
  "parent": null,
  "attributes": { "author": "张三" },
  "release_date": "2024-01-15T00:00:00.000Z",
  "create_date": "2024-03-20T10:00:00.000Z",
  "update_date": "2024-03-20T10:00:00.000Z"
}
```

加载时通过 `parseRawItem()` 将 ISO 字符串转回 Date 对象，标题通过 `.normalize('NFC')` 标准化 Unicode。

### 9.3 目录分裂

与文件池类似，存储层也采用目录分裂，但分裂间隔不同：

| 层 | 分裂间隔 | 路径示例 |
|----|---------|---------|
| 文件池 (FilePool) | 2,000 | `filepool_path/2000/2000.jpg` |
| 存储层 (Storage 中的 Pool) | 4,000 | `storage_path/item-pool/4000/4000.json` |

`Id2Path(storage_path, cat)` 通过 `splitPoint(4000, id)` 计算目标子目录。

### 9.4 Driver 接口

```typescript
Driver<ID, Obj> {
  create(obj):    Promise<void>   // 创建文件
  delete(id):     Promise<void>   // 删除文件
  update(obj):    Promise<void>   // 更新文件
  readRaw(id):    Promise<string> // 读取原始 JSON 字符串
}
```

所有 I/O 操作通过 `fsQueue`（带并发限制的 vait Queue）执行，限制最大并发数为 `__MAX_CONCURRENCY = 500`。

**错误处理：**Driver 中的每一步操作都会先调用 `queueCheckDirectory(path)` 检查路径状态：
- `notfound` → 拋错（读取/删除/更新）或自动创建目录（创建）
- `dir` → 拋错（目标路径是个目录而不是文件）
- `is_not_dir` → 正常继续操作

### 9.5 StorageQueue — 异步写入队列

`src/server/repo/storage/storage-queue.ts`

```typescript
StorageQueue<ID, Obj>(driver):
  返回: { queuePool, driver, create(), delete(), update() }
```

- 使用 vait 的 `QueuePool<ID, StorageQueueType>` 实现
- `QueuePool` 会**按 ID 分组队列**——同一个 ID 的 create/update/delete 操作按先进先出的顺序串行执行
- 不同 ID 的操作可以并行执行
- 通过 `queuePool.signal.ERROR` 可以监听到队列执行失败的事件

### 9.6 存储中的错误处理

在 `ApplyItemStorage` 和 `ApplyTagStorage` 中，都会监听队列的错误信号：

```typescript
storageQueue.queuePool.signal.ERROR.receive(({ id, payload: type, error: cause }) => {
  has_failure = new Error(`item storage ${type} failure(id=${id})`, { cause })
})
```

如果在一次 diff 持久化过程中发现之前的存储操作已经给错误，整个读写进程会抛异常终止（`throw new Error('has failure')`），以此防止不一致状态蔓延。

### 9.7 v1 → v2 升级

从 v1 升级到 v2 的过程 (`src/server/repo/storage/init/v2.ts:244-269`)：

1. 读取旧的 `items.json` 和 `tags.json`
2. 将 Item 从 `rawItem` 格式解析（date string → Date）
3. 对每个 Item 和 Tag 调用 `driver.create()` 写入独立 JSON 文件
4. 显示进度

通过 `npm run update-storage` 或内部 `updater()` 触发。

### 9.8 数据加载 (readAllIgnoreSequence)

启动时批量加载存储数据：

```
遍历 item-pool 的所有分裂目录
  → 识别其中的 .json 文件
  → 通过 concurrentMap(__MAX_CONCURRENCY=500) 并发读取
  → 每个文件解析 JSON → parseRawItem() → 回调通知进度
  → 返回所有 Item 数组
```

不保证返回顺序（`IgnoreSequence` 指忽略原始存储中的顺序），顺序将在内存中通过 `constructItemIndex()` 重新构建。

**加一个微妙的细节：**在 `readAll` 中，为了确保所有待写入的队列任务已完成后再开始读，会先插入一个 `id=0` 的假任务，等待 `ALL_DONE` 信号，然后暂停队列、读取数据、再恢复队列。

---

## 10. 文件池 (FilePool) — 磁盘文件管理

`src/server/repo/file-pool.ts`

### 10.1 目录分裂策略

文件池将上传文件按编号范围存储到不同子目录中，以解决单目录文件过多导致的文件系统性能问题。

```
filepool_path/
├── latest.json        ← 当前最大文件编号
├── 0/                 ← 编号 0 ~ 1999
├── 2000/              ← 编号 2000 ~ 3999
├── 4000/              ← 编号 4000 ~ 5999
├── 6000/              ← 依此类推
└── ...
```

分裂间隔：`__FILE_POOL_SPLIT_INTERVAL__ = 2000`

```typescript
splitPoint(interval, file_number):
  return floor(file_number / interval) * interval

getFileBasePath(interval, f_id):
  return path.join(`${splitPoint(interval, f_num)}`, f_id)
// 例如：file_id="4200.jpg" → "4000/4200.jpg"
```

**目的：**
1. 避免单目录 `readdir()` 性能退化
2. 方便手动管理和备份
3. 规避某些文件系统对单目录的文件数限制

### 10.2 文件编号管理

**`latest.json`** 持化当前最大文件编号。读取后初始化一个 `Memo` 计数器。

**`requestFileNumber()`** 是每次上传时获取新文件编号的核心函数：
```typescript
requestFileNumber():
  latest = getLatest()
  new_num = latest + 1
  setLatest(new_num)
  await saveLatestFileNumber(latest_num_path, new_num)
  return latest   // 返回旧值(上一个编号, 而非 new_num)
```

返回的是 `latest`（递增前的值），即给调用方的是「下一个可用编号」。`new_num` 是更新后的计数器值。

**写入原子性：**`saveLatestFileNumber` 通过 vait 的 `Sequence()` 包装写入操作，保证并发请求不会被交错，防止两个请求获得相同的文件编号。

### 10.3 未引用文件清理

```typescript
collectUnReferencedFiles(filepool_path, pool, foundCallback):
  1. 从 ItemPool 收集所有被引用的 FileID → refs Set
  2. readdir 所有分裂目录
  3. concurrentMap(10) 并发检查每个分裂目录
  4. 递归收集目录下所有文件 → 筛选哪些不在 refs 中
  5. 返回未引用文件的绝对路径列表
```

清理命令 `npm run clean` 调用此函数后提示用户确认然后删除。

### 10.4 目录递归收集 (getDirectoryFileRecursive)

用于遍历文件池中的所有实际文件（不管目录结构）。采用同步递归方式，遇到子目录则深入收集，遇到文件则直接返回。

---

## 11. 存储版本管理

`src/server/repo/storage/init/index.ts`

### 11.1 版本兼容

| 版本 | 格式 | 说明 |
|------|------|------|
| v1 | 单文件 `items.json` + `tags.json` | 旧版格式 |
| v2 (当前) | 每个条目/标签一个 JSON 文件 | 当前版本 |

启动时检查：如果存储版本 < `LATEST_VERSION`（当前为 2），提示用户运行 `npm run update-storage` 升级。如果存储版本 > `LATEST_VERSION`，说明当前程序太旧，拒绝启动。

### 11.2 存储初始化流程

```typescript
StorageInst(storage_path):
  if 路径不存在:  mkdir + 写入 version 文件 + 初始化 item-pool/ tag-pool/ 目录
  else if 路径是文件: 抛出错误
  else:
    检查 version 文件 → 读取当前版本
    if 当前版本 > 程序版本: 抛出错误
    if 当前版本 < 程序版本: 拒绝
    if 版本匹配: 返回 StorageInstance {存储版本, 路径, LoadPart, SavePart, PartPath}
```

---

## 12. deleteTagAndUpdateItemsOperate — 标签删除级联

`src/server/core/Pool.ts`

这是系统中典型的**跨池级联操作**。删除一个标签时，需要同时将所有引用了该标签的条目中的标签 ID 移除。

### 12.1 操作流程

```
deleteTagAndUpdateItems(tag_pool, item_pool, will_remove_tag_id):
  1. listingItemSimple(item_pool, 'id', ..., filter: has_tag=will_remove_tag_id)
     → 找出所有引用了该标签的条目 ID
  2. 为每个这类条目调用 updateItem，从其 tags 数组中过滤掉该 tag_id
  3. 调用 deleteTag(tag_pool, will_remove_tag_id) 从标签池中删除
  4. 返回 [新的 tag_pool, 新的 item_pool]
```

### 12.2 deleteTagAndUpdateItemsOperate 的封装

```typescript
deleteTagAndUpdateItemsOperate(will_delete_tag_id, [getTagPool, setTagPool],
                                                [getItemPool, setItemPool]):
  [new_tag_pool, new_item_pool] = deleteTagAndUpdateItems(...)
  setTagPool(new_tag_pool)
  setItemPool(new_item_pool)
```

这里有一个重要的细节：内部的 `PoolOperation` 创建的 `itemOp` 虽然也会触发 `updatedCallback` 写入存储队列，但外层直接通过 `setItemPool` / `setTagPool` 覆盖了整个 Pool。这意味着：

- 内部的改变产生的 diff 是通过**一次性的 `updatedCallback`**（即 `() => {}` 空函数）跳过了一般的 diff 持久化
- 外层的 `ApplyItemStorage` / `ApplyTagStorage` 会在下一次操作时**对整个新旧状态进行 diff** 并全量持久化

这种设计避免了「级联删除中每条 updateItem 都触发一次存储 diff 的开销」，而是推迟到整批操作完成后一起处理。

---

## 13. 运行时校验系统 (my-validator)

`src/server/utils/my-validator.ts`

### 13.1 核心概念

系统提供了一个声明式的运行时校验框架：

```typescript
ValidatorInstance<V> = [typedesc: string, validateFunc: (v) => boolean | void]
```

**校验器组合子 (Combinators):**

| 函数 | 作用 |
|------|------|
| `DefineValidator<V>(desc, fn)` | 创建基本校验器 |
| `DefineValidator<V>(desc, [insts...])` | 组合多个校验器（AND 关系） |
| `AnyValidator<T>(desc, [insts...])` | 任一校验器通过即可（OR 关系） |
| `DefineArrayItemValidator<V>(desc, inst)` | 数组元素逐项校验 |
| `loadProperty(object, prop, inst)` | 从对象中提取属性并校验，失败时抛出带类型的错误 |

### 13.2 内置校验器

| 校验器 | 用途 |
|--------|------|
| `v_isObject` | 是否为非数组对象 |
| `v_isString` | 是否为字符串 |
| `v_isNumber` | 是否为有效数字（非 NaN） |
| `v_isNull` | 是否为 null |
| `v_isNoneZero` | 数字且不为零 |
| `v_isNoneEmptyString` | 非空字符串 |
| `v_isDateString` | 是否为合法日期字符串（通过 moment 验证） |
| `v_isItemID` | 数字且不为零 |
| `v_isTagID` | 数字且不为零 |
| `v_isFileID` | 字符串且非空 |
| `v_isAttributes` | 是否为合法 Attributes 对象 |

### 13.3 在 Item 构建中的应用 (`constructNewItem`)

每条 Item 创建时，所有字段都通过 `loadProperty()` 从输入表单中提取并校验：

```typescript
constructNewItem(id, create_form):
  id:              loadProperty({id}, 'id', v_isItemID)
  attributes:      loadProperty(form, 'attributes', v_isAttributes)
  cover:           loadProperty(form, 'cover', v_IsNullAbleFileID)
  cover_width:     loadProperty(form, 'cover_width', v_isNumber)
  original:        loadProperty(form, 'original', v_isOriginal)
  parent:          loadProperty(form, 'parent', v_isParent)
  title:           loadProperty(form, 'title', v_isString)
  tags:            unique(loadProperty(form, 'tags', v_isTagIds))
  release_date:    loadProperty(form, 'release_date', v_isNullAbleDateString)
```

`loadProperty` 不仅校验类型，在校验失败时抛出的错误会明确指出「哪个属性」和「期望的类型」，方便前端排查。

---

## 14. API 架构

### 14.1 请求路由

| 方法 | 路径 | 处理方式 | 说明 |
|------|------|---------|------|
| POST | `/action` | `ActionRoute` 分发 | 统一操作端点 |
| POST | `/file` | koaBody multipart | 上传新文件，返回 FileID |
| POST | `/file/:file_id` | koaBody multipart | 覆盖已有文件 |
| DELETE | `/file/:file_id` | 直接处理 | 删除文件 |
| GET | `/readfile/:file_id` | fs.createReadStream | 返回文件流 |
| GET | `/files/:file_id` | fs.createReadStream | 同一端口直接返回文件 |

### 14.2 中间件栈

```
cors → bodyParser → router（含 /action、/file、/files、/readfile）
```

`/files/:file_id` 直接由 Koa 从文件池读取并返回，不再经过代理或第二个端口。

### 14.3 ActionRoute 分发

```typescript
ActionRoute(repo):
  return {
    ...ItemActionRoute(repo),   // 8 个 Item 操作
    ...TagActionRoute(repo),    // 8 个 Tag 操作
    save() { throw deprecated }, // 已废弃
    imageDimession(),            // 获取图片尺寸
    generateThumb(),            // 生成缩略图(AVIF)
  }
```

客户端通过 `{ action: string, payload: any }` 的 JSON POST 体分发到对应函数。

### 14.4 响应格式

```typescript
backData(ctx, body, status):    // 成功：status + JSON.stringify(body)
backFail(ctx, status, message):  // 失败：status + JSON.stringify({ message })
```

### 14.5 单端口统一服务

API、文件与前端页面运行在同一个 HTTP 端口上（`HTTP_PORT`）：
- `/action`、`/file`、`/files/:file_id`、`/readfile/:file_id` → Koa；
- 开发模式：其余请求交给同进程的 Vite middleware（含 HMR）；
- 生产模式：其余请求由 Koa 返回 `build/` 静态文件，未命中的前端路由回退到 `index.html`。

`GET /files/:file_id` 直接从 `filepool_path` 读取文件，不再有内部文件服务器或代理端口。

### 14.6 文件上传流程

POST `/file` 的完整上传流程：
```
客户端 multipart POST → koaBody 解析
  → formidable 将文件写入 upload_temp_dir
  → detectSingleFile() 校验只有一个 file 字段
  → requestFileNumber() 获取新文件编号
  → constructFileID(num, extname) 构建 FileID
  → getFilePath(file_id) 计算目标路径
  → prepareWriteDirectory(path) 确保目录存在
  → fs.rename(temp, target) 移动文件
  → 返回 FileID 字符串
```

上传覆盖（`POST /file/:file_id`）：
- 先通过 `fileExists()` 检查目标文件是否存在
- 存在 → 删除旧文件 → 移动新文件到目标路径
- 不存在 → 删除临时文件 → 返回 400 错误

---

## 15. 启动流程

```
1. programStart() (src/server/init/program-start.ts)
     ├── 加载 package.json → 打印版本号 "MyRepository ver0.0.0"
     ├── createConfig() → 获取 Config 对象
     └── initRepositoryInstance(config, false)
           │
           ├── StorageInst(config.storage_path)
           │     ├── checkDirectory(storage_path)
           │     ├── 读取 version 文件验证版本
           │     └── 返回 StorageInstance
           │
           ├── PoolStorage(config.storage_path)
           │     ├── itemPoolStorage → InitStorage<ItemID, Item>
           │     └── tag storage  → InitStorage<TagID, Tag>
           │
           ├── poolStorage.item.readAllIgnoreSequence(callback)
           │     └── 遍历 item-pool 目录，并发读取所有 .json
           │     └── 解析 Item_raw → Item
           │
           ├── poolStorage.tag.readAllIgnoreSequence(callback)
           │     └── 遍历 tag-pool 目录，并发读取所有 .json
           │     └── 解析 Tag
           │
           ├── createTagPool(tags) → TagPool (含 name_table, index)
           ├── createItemPool(items) → ItemPool (含 index)
           │
           ├── initFilePool(config.filepool_path)
           │     ├── initDirectory(filepool_path)
           │     ├── 读取/创建 latest.json
           │     └── 返回 requestFileNumber, getFilePath 等
           │
           ├── ApplyTagStorage({tag_pool, storageQueue}) → [getTagPool, tagOp, setTagPool]
           ├── ApplyItemStorage({item_pool, storageQueue}) → [getItemPool, itemOp, setItemPool]
           │
           └── 返回 RepositoryInstance (Object.freeze 冻结)

2. diagnosis(repo, callback)
     ├── 打印仓库信息（存储路径、文件池路径、条目数、标签数）
     └── 调用 callback → createServerApi()

3. createServerApi(config, repo)
     ├── createApi(repo) → Koa app（API + /files + /readfile）
     ├── NODE_ENV=development：同进程创建 Vite middleware（HMR）
     ├── NODE_ENV=production：挂载 build/ 静态文件 + SPA fallback
     ├── http.createServer() → 唯一的 HTTP 服务
     ├── 按 /action、/file、/files、/readfile 前缀分发到 Koa
     └── server.listen(HTTP_PORT) → 服务就绪
```

### 启动时的进度反馈

在读取存储数据时，`processingStatus` 提供实时进度：
- 通过 `updateStatus()` 更新状态栏
- 每当解析了一个 Item 或 Tag 就通知一次
- 完成后显示加载的条目和标签数量

这样可以避免用户在看到 `loading data...` 状态时以为程序卡死了。

---

## 16. 配置说明

`src/server/config/index.ts`

```typescript
Config {
  http_port:      number  // 唯一的 HTTP 服务端口（API + 文件 + 前端）
  storage_path:   string  // 持久化存储根目录
  filepool_path:  string  // 文件池根目录（独立配置，不依赖 storage_path）
}
```

配置由 `src/server/my-config.ts` 从环境变量读取（`dotenv` 加载仓库根目录的 `.env.local` → `.env`，真实环境变量优先）：

| 环境变量 | 说明 |
|---|---|
| `HTTP_PORT` | 1–65535 的整数 |
| `STORAGE_PATH` | 非空路径，相对路径以仓库根为基准 |
| `FILEPOOL_PATH` | 非空路径，独立于 `STORAGE_PATH` |
| `VITE_BASE_PATH` | 前端资源 base，默认 `/` |
| `VITE_API_PREFIX` | 前端 API 前缀，默认 `/`（同源） |
| `VITE_BUILD_DESCRIPTION` | 前端构建说明 |

- `checkConfigObject()` 仍用于测试/JSON 配置校验（`http_port` 为 number，两个路径为非空字符串）；
- `NODE_ENV` 由 npm scripts 设置：`development` 使用 Vite middleware，`production` 提供 `build/` 静态文件。

---

## 17. 可用命令

| 命令 | 入口 | 说明 |
|------|------|------|
| `npm run dev-server` | `src/server/main.ts` | 开发服务：单端口 + Vite middleware + HMR（watch `src/server`） |
| `npm run build-front` | Vite | 构建前端到 `build/` |
| `npm run start-server` | `src/server/main.ts` | 生产服务：单端口 + `build/` 静态文件（需先 build） |
| `npm run start` | 组合命令 | `build-front` 后启动生产服务 |
| `npm run clean` | `src/server/commands/clean.ts` | 清理文件池中孤立文件 |
| `npm run backup-items-tags <save_path>` | `src/server/commands/backup-items-tags.ts` | 备份 items/tags/version 到 `repository_bak-YYYYMMDD-HHmmss`，不含 files |
| `npm run restore-items-tags <backup_path> <restore_path>` | `src/server/commands/restore-items-tags.ts` | 把备份展开到显式指定的新 v2 存储路径，不使用环境变量 `STORAGE_PATH` |
| `npm run update-storage` | `src/server/commands/update-storage.ts` | 升级存储版本格式 |
| `npm test` | Vitest | 运行测试 |
