# MyRepository API 接口文档

## 1. 基础信息

### 1.1 Base URL

由环境变量 `HTTP_PORT` 决定；前端、API 与文件共用同一个端口：

```
http://<host>:<port>/
```

默认示例：
- 开发环境：`http://localhost:44998/`（`npm run dev-server`，Vite middleware 同端口）
- 生产环境：`http://localhost:44998/`（`npm run start-server`，同端口提供 `build/`）

### 1.2 API 端点概览

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/action` | 通用操作端点（条目、标签、工具） |
| POST | `/file` | 上传新文件 |
| POST | `/file/:file_id` | 覆盖已有文件 |
| DELETE | `/file/:file_id` | 删除文件 |
| GET | `/readfile/:file_id` | 获取文件流 |
| GET | `/files/:file_id` | 获取文件（同端口直接从文件池返回） |

### 1.3 响应格式

**成功响应：**
```json
{
  "status": 200,
  "body": "<序列化 JSON 数据>"
}
```

**失败响应：**
```json
{
  "status": 400,
  "body": "{\"message\": \"错误描述\"}"
}
```

---

## 2. POST /action — 通用操作端点

所有条目和标签的操作都通过这个统一端点分发，请求体格式：

```
POST /action
Content-Type: application/json

{
  "action": "<ActionName>",
  "payload": <PayloadType>
}
```

---

## 3. 条目 (Item) 操作

### 3.1 addItem — 创建条目

创建一条新的记录。

**Payload:**
```
ItemJSONForm {
  title:        string
  attributes?:  Attributes                    // 默认为 {}
  tags?:        TagID[]                       // 标签 ID 列表
  cover?:       FileID | null                 // 封面文件 ID
  cover_width?: number                        // 封面宽度
  cover_height?: number                       // 封面高度
  original?:    FileID | ItemID[] | null      // 源文件或子条目列表
  parent?:      ItemID | null                 // 父条目 ID
  release_date?: string | null                // ISO 日期字符串
}
```

> `Attributes` 类型：`Record<string, string | number | boolean | Array<string | number | boolean>>`

**Response:**
```json
// 返回新建的完整 Item 对象
{
  "id": 42,
  "title": "示例图片",
  "attributes": {},
  "cover": "0.jpg",
  "cover_width": 1920,
  "cover_height": 1080,
  "original": "1.png",
  "parent": null,
  "tags": [1, 2, 3],
  "release_date": "2024-01-15T00:00:00.000Z",
  "create_date": "2024-03-20T10:00:00.000Z",
  "update_date": "2024-03-20T10:00:00.000Z"
}
```

---

### 3.2 getItem — 获取单个条目

**Payload:**
```json
{ "item_id": 42 }
```

**Response:** 完整的 Item 对象（与 addItem 返回格式一致）

---

### 3.3 getItems — 批量获取条目

**Payload:**
```json
[1, 2, 3, 5, 8]
```

**Response:**
```json
[ /* Item 对象数组 */ ]
```

---

### 3.4 deleteItem — 删除条目

**Payload:**
```json
42   // ItemID
```

> 限制：不能删除含有子条目的父条目（需先删除或解除子条目引用）

**Response:**
```json
{ "message": "done" }
```

---

### 3.5 updateItem — 更新条目

支持部分更新。

**Payload:**
```json
{
  "id": 42,
  "data": {
    "title": "新标题",
    "tags": [1, 2, 3, 4],
    "attributes": { "author": "张三" },
    "cover": "5.jpg",
    "original": [100, 101, 102],
    "release_date": "2024-06-01T00:00:00.000Z"
    // 不支持修改 parent 字段
  }
}
```

> 注意：
> - `parent` 字段不可直接修改；父子关系通过父条目的 `original` 字段间接管理
> - `tags` 会自动去重

**Response:**
```json
{ "message": "done" }
```

---

### 3.5.1 lock / updateInLock / unlock — 批量更新锁

`lock` 会保存当前 item pool 快照并锁定 repository。锁定期间，除 `updateInLock` 和 `unlock` 外的所有 action 都会返回 `423`（`repository is locked`），读取类 action 也会被拒绝。

`updateInLock` 的 payload 与 `updateItem` 相同，只在内存中更新 item，不执行单次 storage 写入，并保持所有被修改 item 的 `update_date` 及其在 `update_date` 索引中的位置不变。

`unlock` 会对比 `lock` 时的快照与当前 item pool，一次性执行全量 diff 并将新增、修改、删除项目提交到 storage 写入队列，随后解除锁定。

**lock / unlock Payload:** 无

**updateInLock Payload:**
```json
{
  "id": 42,
  "data": {
    "tags": [1, 2, 3, 4]
  }
}
```

**Response（三个 action 相同）:**
```json
{ "message": "done" }
```

> 锁是内存状态，不会持久化；进程重启后自动解除。调用 `lock` 后必须确保执行 `unlock`，否则其它 action 会持续被拒绝。

---

### 3.6 listing — 简单列表

按索引字段排序，配合过滤规则分页获取条目。

**Payload:**
```json
{
  "sort_by": "id",             // 排序字段：id | release_date | create_date | update_date
  "after_id": 42,              // 起始 ID（用于分页，不传则从头开始）
  "desc": false,               // 是否降序
  "limit": 20,                 // 返回数量上限（0 表示不限制）
  "filter_rules": [            // 过滤规则列表（各规则之间为 AND 关系）
    {
      "name": "has_tag",
      "input": 1,
      "invert": false,
      "logic": "and"
    }
  ]
}
```

**Response:** Item 对象数组

---

### 3.7 listingItemAdvanced — 高级列表

支持多组过滤规则（FilterGroup），各组之间可为 AND 或 OR 关系。还支持按标签名搜索的语法糖。

**Payload:**
```json
{
  "sort_by": "id",
  "after_id": 42,
  "desc": false,
  "limit": 20,
  "filter_groups": [
    {
      "logic": "and",           // 组内规则关系
      "invert": false,          // 是否取反整组结果
      "rules": [
        { "name": "has_tag", "input": 1, "invert": false, "logic": "and" }
      ]
    },
    {
      "logic": "or",
      "invert": false,
      "rules": [
        { "name": "__tagname_contains", "input": "风景", "invert": false, "logic": "and" },
        { "name": "__tagname_equal", "input": "日出", "invert": false, "logic": "and" }
      ]
    }
  ]
}
```

> 特殊规则名 `__tagname_contains` 和 `__tagname_equal` 是服务端提供的语法糖：
> - `__tagname_contains`: 输入搜索关键词，匹配标签名包含该关键词的所有标签
> - `__tagname_equal`: 输入精确标签名，精确匹配

**Response:** Item 对象数组

---

### 3.8 filterList — 过滤列表

在指定 ID 集合的基础上应用过滤。

**Payload:**
```json
{
  "ids": [1, 2, 3, 5, 8, 13, 21],
  "filter_groups": [
    {
      "logic": "and",
      "invert": false,
      "rules": [
        { "name": "empty_tag", "input": null, "invert": false, "logic": "and" }
      ]
    }
  ]
}
```

**Response:** Item 对象数组

---

## 4. 标签 (Tag) 操作

### 4.1 newTag — 创建标签

**Payload:**
```json
{
  "name": "风景",
  "attributes": {}
}
```

**Response:** 创建的完整 Tag 对象
```json
{
  "id": 1,
  "name": "风景",
  "attributes": {}
}
```

---

### 4.2 getTag — 获取单个标签

**Payload:**
```json
{ "tag_id": 1 }
```

**Response:** 完整的 Tag 对象

---

### 4.3 deleteTag — 删除标签

删除标签的同时，自动从所有引用该标签的条目中移除该标签。

**Payload:**
```json
{ "tag_id": 1 }
```

**Response:**
```json
{ "message": "done" }
```

---

### 4.4 updateTag — 更新标签

**Payload:**
```json
{
  "id": 1,
  "data": {
    "name": "新标签名",
    "attributes": { "color": "blue" }
  }
}
```

**Response:**
```json
{ "message": "done" }
```

---

### 4.5 searchTag — 搜索标签

按名称模糊搜索标签。

**Payload:**
```json
"风景"    // 搜索关键词（字符串）
```

**Response:**
```json
[
  { "id": 1, "name": "风景", "attributes": {} },
  { "id": 5, "name": "风景画", "attributes": {} }
]
```

---

### 4.6 getTagByName — 按名称获取标签

**Payload:**
```json
"风景"    // 精确标签名（字符串）
```

**Response:** 匹配的 Tag 对象，未找到则返回 `null`

---

### 4.7 getTagIfNoexistsWillCreateIt — 获取或创建标签

如果标签已存在则返回，不存在则自动创建。

**Payload:**
```json
"风景"    // 标签名（字符串）
```

**Response:** Tag 对象（可能是已有的，也可能是新创建的）

---

### 4.8 tagnameHasDuplicate — 检查标签名重复

批量检查标签名是否已存在。

**Payload:**
```json
["风景", "人物", "日出"]
```

**Response:**
```json
[true, false, true]
```

---

## 5. 工具操作

### 5.1 imageDimession — 获取图片尺寸

**Payload:**
```json
"0.jpg"   // FileID
```

**Response:**
```json
{ "width": 1920, "height": 1080 }
```

---

### 5.2 generateThumb — 生成缩略图

为指定图片生成 AVIF 格式缩略图并保存到文件池。

**Payload:**
```json
"0.jpg"   // 源文件 FileID
```

**Response:**
```json
{
  "id": "100.avif",
  "dimession": { "width": 320, "height": 180 }
}
```

---

## 6. 文件 API

### 6.1 POST /file — 上传新文件

上传文件并自动分配 FileID。

```
POST /file
Content-Type: multipart/form-data

file: <binary>
```

**Response:**
```json
"0.jpg"   // 返回分配的 FileID（字符串）
```

---

### 6.2 POST /file/:file_id — 覆盖已有文件

```
POST /file/0.jpg
Content-Type: multipart/form-data

file: <binary>
```

**Response:**
```json
"0.jpg"   // 返回被覆盖的 FileID
```

> 如果 FileID 不存在，返回 400 错误

---

### 6.3 DELETE /file/:file_id — 删除文件

```
DELETE /file/0.jpg
```

**Response:**
```json
{ "message": "done" }
```

---

### 6.4 GET /readfile/:file_id — 读取文件流

```
GET /readfile/0.jpg
```

返回文件二进制流。

---

### 6.5 GET /files/:file_id — 直接读取文件

```
GET /files/0.jpg
```

由 Koa 直接从 `FILEPOOL_PATH` 读取并返回，带 `Content-Type`、`Content-Length` 和长缓存；不存在的文件返回 404。

---

## 7. 过滤规则参考

### 7.1 FilterRule 类型

```
FilterRule {
  name:     FilterRuleName       // 规则名称
  input:    any                  // 规则参数
  logic:    "and" | "or"        // 与同组其他规则的逻辑关系
  invert?:  boolean              // 是否取反（默认 false）
}
```

### 7.2 FilterRuleName 列表

| 规则名 | input 类型 | 说明 |
|--------|-----------|------|
| `title` | `string` | 标题包含指定字符串 |
| `has_tag` | `TagID` | 包含指定标签 |
| `empty_tag` | `null` | 无任何标签 |
| `empty_release_date` | `null` | 发布日期为空 |
| `has_multi_original` | `null` | 有多个子条目（`original` 为数组）|
| `is_child_item` | `null` | 是子条目（`parent` 不为空）|
| `parent` | `ItemID \| null` | 父条目等于指定值 |
| `attribute_equal` | `{ name: string, value: any }` | 自定义属性精确匹配 |
| `__tagname_contains` | `string` | 标签名包含关键词（服务端语法糖）|
| `__tagname_equal` | `string` | 标签名精确匹配（服务端语法糖）|
| `__custom_predicate` | `(item) => boolean` | 自定义谓词函数（仅内部使用）|

### 7.3 FilterGroup 类型

```
FilterGroup {
  logic:   "and" | "or"     // 组内规则的逻辑关系
  invert:  boolean           // 是否取反整个组的结果
  rules:   FilterRule[]      // 组内规则列表
}
```

多组之间为 AND 关系（外层循环），组内由 `logic` 字段决定。

---

## 8. 类型定义汇总

### 8.1 Item (条目)

```typescript
Item {
  id:            ItemID               // 数字 ID
  title:         string               // 标题
  tags:          TagID[]              // 关联标签
  cover:         FileID | null        // 封面文件
  cover_width:   number               // 封面宽度
  cover_height:  number               // 封面高度
  original:      FileID | ItemID[] | null  // 源文件或子条目
  parent:        ItemID | null        // 父条目
  attributes:    Attributes           // 自定义属性
  release_date:  Date | null          // 发布日期
  create_date:   Date                 // 创建日期
  update_date:   Date                 // 更新日期
}
```

### 8.2 Tag (标签)

```typescript
Tag {
  id:          TagID       // 数字 ID
  name:        string      // 名称（唯一）
  attributes:  Attributes  // 自定义属性
}
```

### 8.3 FileID

```typescript
FileID = string   // 格式: "[数字编号].[格式]", 如 "0.jpg", "42.avif"
```

### 8.4 Attributes (自定义属性)

```typescript
Attributes = Record<string, string | number | boolean | Array<string | number | boolean>>
```

### 8.5 ID 类型

| 类型 | 底层 | 用途 |
|------|------|------|
| `ItemID` | `number` | 条目 ID |
| `TagID` | `number` | 标签 ID |
| `FileID` | `string` | 文件 ID |
