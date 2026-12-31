# 归档与数据迁移

[返回文档总览](./README.md)

这篇文档统一收口**外部交换格式 `.repo.tar`（archive v2）的线格式规范、前后端导出与原子导入管线、结构化 `TagID` 重写规则，以及 SQLite Schema / Storage 布局 / 旧版 v2 存储的完整升级路径**。内部数据库表定义见 [data-model.md](./data-model.md)，日常 YAML 配置与备份见 [operations.md](./operations.md)。

权威源码位于 [src/shared/repo-export.ts](../src/shared/repo-export.ts)、[src/server/archive/](../src/server/archive)、[src/server/tag-id-rewrite.ts](../src/server/tag-id-rewrite.ts)、[src/server/storage-migration.ts](../src/server/storage-migration.ts) 与 [src/server/migrations/](../src/server/migrations)。

## 1. `.repo.tar`（Archive v2）线格式规范

`.repo.tar` 是用于单棵内容树导出备份与跨库迁移的自包含归档格式，**不是**内部 SQLite 表的直接转储。当前唯一受支持的版本为 `version: 2`（缺少 `role`/`kind` 与标签 `source_id` 的旧 v1 归档会被导入器明确拒绝）。

### 1.1 归档目录布局与路径安全

```text
structure.json
file_pool/
  <blob_id 或旧版安全 FileID>
  ...
```

- 归档根目录只允许 `structure.json` 与 `file_pool/<文件名>` 两类条目。
- 严格拒绝绝对路径、包含 `..` 的路径段、反斜杠、符号链接或重复的 tar entry（见 [archive/path-safety.ts](../src/server/archive/path-safety.ts)）。
- 前端使用 `file_pool/$blob_<64 位小写哈希>`，贴图中的文件引用与归档文件名一致。导入器兼容历史裸哈希和 `123.jpg` 等旧 `FileID`，重新计算文件内容的 SHA-256 并重建属性引用索引。

### 1.2 `structure.json` 结构示例与字段契约

```json
{
  "format": "myrepository-repo",
  "version": 2,
  "exported_at": "2026-12-21T00:00:00.000Z",
  "root": "item-1",
  "items": [
    {
      "key": "item-1",
      "source_id": 228,
      "role": "entity",
      "kind": "manga",
      "title": "漫画标题",
      "attributes": { "page_direction": "rtl" },
      "tags": ["type/manga"],
      "children": ["item-2"],
      "file": null,
      "cover": "file_pool/<384缩略图文件>",
      "cover_width": 523,
      "cover_height": 384,
      "release_date": null,
      "create_date": "2026-12-01T00:00:00.000Z",
      "update_date": "2026-12-02T00:00:00.000Z"
    },
    {
      "key": "item-2",
      "source_id": 1,
      "role": "image",
      "kind": null,
      "title": "0001.jpg",
      "attributes": {},
      "tags": ["type/manga"],
      "children": [],
      "file": "file_pool/<原图文件>",
      "cover": "file_pool/<384缩略图文件>",
      "cover_width": 523,
      "cover_height": 384,
      "release_date": null,
      "create_date": "2026-12-01T00:00:00.000Z",
      "update_date": "2026-12-02T00:00:00.000Z"
    }
  ],
  "tags": [
    {
      "source_id": 7,
      "name": "type/manga",
      "attributes": { "quick_tag_order": 1, "tag_color": "red" }
    }
  ]
}
```

字段约束（Zod 严格对象校验见 [archive/schema.ts](../src/server/archive/schema.ts)）：

- **`format` / `version`**：固定为 `"myrepository-repo"` 与 `2`。
- **`root` 与 `items[*].key`**：归档内部字符串键，仅用于表达本包内的单父无环树结构（禁止环与多父共享子项）。
- **`items[*].source_id`**：正整数，原内容 `ItemID`。导入 v3 时**原样写入 `items.id`**，以保证 `last_read_position` 等内嵌 `ItemID` 不失效；若同批归档之间或与目标库已有 `items.id` 冲突，整个导入直接中止报错。
- **`items[*].role` 与 `kind`**：归档仅承载 `'entity' | 'image' | 'file'` 三种内容角色（不支持导出文档库的 `'dir' | 'doc'` 及 `item_texts` 正文）；`kind` 仅在 `role === 'entity'` 时为匹配 `^[a-z][a-z0-9._-]{0,63}$` 的字符串，其余角色为 `null`。
- **`items[*].tags`**：有序的标签**名称**数组，导入后按名称映射为 `item_tags` 行与 `position`。
- **`items[*].file` 与 `cover*`**：`image` / `file` 必填 `file_pool/<name>`，`entity` 的 `file` 为 `null`；`cover`、`cover_width`、`cover_height` 为导出时的 384 缩略图快照字段，导入器会校验引用文件存在，但不会写入内部表列（内部读取模型按需重新派生封面）。
- **`items[*].attributes.book_texture`**：支持 v1 与 v2 四种模式（含 `custom-spine` 书脊图片图层）；导出时收集所有关联贴图资产进入 `file_pool/`，导入时递归校验并把所有 `file_id` / `*_file_id` / `*_file_ids` 字段值替换为内容哈希对应的 v3 `blob_id`。
- **顶层 `tags`**：保存导出源库的**全量标签词汇表**（不仅限于本树直接挂载的标签），以便跨包保留保存查询与导入步骤引用的标签。每项包含 `{ source_id, name, attributes }`（剥离服务端维护的 `reference_count`，导入后按真实 `item_tags` 重新计算）。

## 2. 导出与原子导入管线

### 2.1 前端在线导出 `.repo.tar`

实现在 [src/web/views/Library/shared/repo-export.ts](../src/web/views/Library/shared/repo-export.ts) 与 [download.ts](../src/web/views/Library/shared/download.ts)：

1. 用户在包含子项的 `entity` 上点击「导出」，前端先沿 `parent_id` 向上回溯定位顶层根 `Item`（导出整棵顶层树，输出文件名为 `<根标题>.repo.tar`）。
2. 深度优先收集整棵树的所有子孙节点（遇到 `tag`、`dir`、`doc` 或环立即报错），汇总需要打包的去重 `blob_id` 列表（含节点 `blob_id`、`cover.blob_id` 及 `book_texture` 引用的全部文件），同时分页拉取全库所有 `Tag`。
3. 通过可调并发池（`TarDownloadPopover`）经 `/blobs/:id` 下载原始字节，在浏览器内存中生成 `structure.json` 与 `file_pool/*` 的 tar 数据流并触发本地下载。

### 2.2 后端离线原子导入（`v3:import`）

```bash
# 导入单个或多个归档（多归档必须显式传 --storage；目标不存在或为空时新建，已是 v4 库时追加）
npm run v3:import -- backups/archives/*.repo.tar --storage ./storage [--config myrepository.local.yaml] [--json]
```

`import_repo_archives()`（见 [src/server/archive/import-repo.ts](../src/server/archive/import-repo.ts)）严格遵循 **staging 预演 + 原子切换** 流程：

1. **解析与图校验**：解包每个 `.repo.tar`，校验 `structure.json` Schema、树连通无环无共享子项、`file_pool` 引用完整性（多出的未引用文件记入报告的 `unreferenced_files` 警告）。
2. **全批次冲突预检**：合并所有归档顶层的 `tags`（同名标签在剥离 `reference_count` 后的 `attributes` 必须一致，否则报错）；核对所有内容 `Item.source_id` 彼此唯一且不与目标库已有 `items.id` 冲突。
3. **分配 Tag Item ID**：若目标库已有同名 Tag（且属性兼容）则直接复用其 ID；否则若归档 `Tag.source_id` 未被任何已有或待导入的 Item ID 占用、也未落在悬空引用保护集内，则原样沿用 `source_id`；否则从当前最大已用 ID 之后顺延分配新 ID。
4. **建立同级 staging 环境与写入 Blob**：在 `<storage_path>` 同级创建临时 staging 目录（新建空库或复制目标库现有 `myrepository.db` 与内部 Blob 根）。对于归档中的 `file_pool` 文件，统一重新计算 SHA-256 并经 `BlobService` 按 **`purpose = 'source'`** 写入：新内容若无任何已有副本，且 YAML `blob_pack.purposes` 包含 `source`、大小不超过阈值（新库默认 256 MiB，追加时沿用目标库 `preferences`）、记录能装入 Pack，则写入对应 Blob 根下的 `.packs/<uuid>.pack`；否则写入 `<blob_storage_path>/source/<hash[0:2]>/<hash[2:4]>/<hash>`。`blob_storage_path` 位于 `storage_path` 内部时 Pack 与分片都暂存至 staging 对应子目录（追加时旧内部根会被复制；GC 快照中的根目录身份与已扫描旧文件签名会同步映射到副本，避免切回后误判“存储位置被替换”或重置无引用时钟），位于外部磁盘时直接写入最终根目录（其 `.packs/` 同理）。新增 Blob 行的 `create_date` 统一取导入时间（程序化接口的 `now` 选项，缺省为任务开始时间；CLI 使用任务开始时间），已存在的 Blob 行复用原值。`v3:import` 通过 `--config` 读取上述 `blob_pack` 配置。
5. **事务写入与引用重写**：在 SQLite 事务内插入新 `Tag`（`name → title`，`reference_count = 0`）、插入内容 `Item` 与 `item_tags`（触发器自动累加 `reference_count`），同时改写 `attributes.book_texture` 内的 `blob_id` 及查询/步骤内的 `TagID`。
6. **完整性核验与原子切换**：验证所有 Tag 的 `reference_count` 与 `item_tags` 实数一致，执行 `PRAGMA foreign_key_check` 与 `PRAGMA integrity_check`；全部通过后原子替换目标 `storage_path`。任一步骤失败都会保留原目标库完好并清理 staging；若外部 Blob 根已写入新分片或 Pack 文件，这些外部文件不会自动删除，可能留下无害的未引用内容寻址文件或未登记 Pack 文件（扫描会报告，第一版不自动删除），绝不会出现数据库指向缺失文件的损坏状态。

## 3. 结构化 `TagID` 重写与悬空引用保护

在旧库升级或归档导入发生 `TagID` 重映射时，[src/server/tag-id-rewrite.ts](../src/server/tag-id-rewrite.ts) **只按精确 AST/JSON 路径改写已知的标签引用**，绝不对 JSON 做全局数字替换：

1. **`attributes.listing`**（兼容旧 `saved-query`）：改写 `value_table[*].input[*].value` 与 `client_filter_rules[*].init_value.input[*].value` 中的数字 `TagID`。
2. **`attributes.queries[*].listing`**（当前 `repository-options` 单例的一般查询列表）：解析每条查询的 `listing`（兼容对象或序列化 JSON 字符串并保持原存储形态）后应用上述同一规则。
3. **`attributes.steps`**（`import-option` 上传模板步骤）：改写 `remove`/`append` 的 `tag.id` 及 `replace` 的 `from.id`/`to.id`，并把旧快照里的 `name` 字段规范化为 `title`。

**悬空旧引用避让规则**：历史查询或导入步骤里可能残留早已删除的旧 `TagID`。分配器在生成新 `Tag` 的主键前，会先调用 `collect_tag_reference_ids_from_attributes` 收集全库及待导入数据中上述三处引用的全部数字集合，并在分配新 ID 时主动跳过它们——确保失效的旧筛选条件继续安全地“不命中任何标签”，而不会静默绑架到一个毫不相关的新标签上。

## 4. 全量版本迁移矩阵

| 迁移场景 | 源状态 → 目标状态 | 触发方式 | 权威实现 |
|---|---|---|---|
| SQLite Schema v1 升级 | `user_version = 1`（独立 `tags` 表）→ `8` | 打开数据库时**自动原地事务升级**，后续步骤继续升级至 8 | [migrations/v1-to-v2.ts](../src/server/migrations/v1-to-v2.ts) |
| SQLite Schema v2 升级 | `user_version = 2`（无文档库/FTS5）→ `3` → … → `8` | 打开数据库时**自动原地事务升级** | [migrations/v2-to-v3.ts](../src/server/migrations/v2-to-v3.ts) |
| SQLite Schema v3 升级 | `user_version = 3` → `4` → `5` → `6` → `7` → `8` | 自动创建并回填 Blob 反向引用索引、汇总表、kind 索引、Pack 与静默损坏记录表 | [db.ts](../src/server/db.ts) |
| SQLite Schema v4 升级 | `user_version = 4` → `5` | 创建并回填 Blob 统计汇总 | [migrations/v4-to-v5.ts](../src/server/migrations/v4-to-v5.ts) |
| SQLite Schema v5 升级 | `user_version = 5` → `6` | 创建 `items_kind` 部分索引 | [migrations/v5-to-v6.ts](../src/server/migrations/v5-to-v6.ts) |
| SQLite Schema v6 升级 | `user_version = 6` → `7` | 创建 Pack 表、偏好、深度校验状态与 Pack GC 表/视图 | [migrations/v6-to-v7.ts](../src/server/migrations/v6-to-v7.ts) |
| SQLite Schema v7 升级 | `user_version = 7` → `8` | 创建静默损坏记录表 `blob_integrity_incidents` 与索引 | [migrations/v7-to-v8.ts](../src/server/migrations/v7-to-v8.ts) |
| Blob 物理目录升级 | Storage `version.json = 3` → `4` | **显式运行** `npm run v3:migrate-blob-layout` | [storage-migration.ts](../src/server/storage-migration.ts) |
| 旧版 v2 文件池存储迁入 | `item-pool` / `tag-pool` / `files` → Storage v4 | **离线两步**：`v3:export-legacy` → `v3:import` | [archive/export-legacy-v2.ts](../src/server/archive/export-legacy-v2.ts) |
| 前端查询与侧栏配置合并 | `sys/repository_query` + `saved-query` → `repository-options` (`v2`) | 浏览器首次打开应用时**惰性自动合并** | [query-view-data.ts](../src/web/views/QueryViews/query-view-data.ts) |
| 图书自定义书脊模式归一 | `{ mode: 'no-spine', spine_design }` → `mode: 'custom-spine'` | 读取解析时**内存自动归一**（重存后落盘） | [shared/book-texture.ts](../src/shared/book-texture.ts) |

### 4.1 SQLite Schema 自动升级（`v1 / v2 / v3 / v4 / v5 / v6 / v7 → v8`）

- **`v1 → 当前版本`**：读取旧 `items` 与独立 `tags` 表，按当前 `V3_SCHEMA_SQL` 重建全部表、索引、统计表与触发器。保留内容 `ItemID`，将旧 Tag 按升序重分配至 `MAX(items.id) + 1` 起的新 ID（避开悬空引用），同步重写 `item_tags.tag_id` 及 `attributes` 内的标签引用，校验计数与完整性后置为当前 `user_version`。
- **`v3 → v4`**：包括下述 v2 升级后的库。事务中建立反向索引和清理状态，扫描历史属性与文档，原文件继续使用裸哈希路径。首次默认「不定时清理」。
- **`v4 → v5`**：事务中创建单行汇总表 `blob_stats`，从现有 `blobs` 与 `blob_gc_files` 回填登记与扫描统计，再创建触发器（覆盖 Blob 增删、size 更新及 candidate 清除），最后置 `user_version = 5`。
- **`v5 → v6`**：事务中创建 `items_kind(kind) WHERE kind IS NOT NULL` 部分索引，随后置 `user_version = 6`；已有 kind 数据无需重写。
- **`v6 → v7`**：事务中创建 `preferences`、`blob_packs`、`blob_pack_entries`、`blob_pack_available_segments`、`blob_pack_retired_segments`、`blob_pack_check_state`、`blob_pack_gc_files`、`blob_pack_gc_entries` 与视图 `blob_gc_locations`，随后置 `user_version = 7`。旧独立 Blob 文件及其数据不迁移、不改写。
- **`v7 → v8`**：事务中创建 `blob_integrity_incidents` 及索引，用于持久记录 Pack 头/记录头 CRC、payload 与旧独立文件哈希不符；随后置 `user_version = 8`。Blob/Pack 数据不改写；Storage `version.json` 保持 `4`。升级前请先做完整冷备份：`v1`–`v7` 都会自动升级到 `8`，旧版本程序不能打开 `user_version = 8` 的库，且不提供自动降级脚本。封锁标记是存储目录下的独立 JSON 文件，不随数据库迁移生成或删除。
- **`v2 → v3`**：在关闭外键检查并开启 `BEGIN IMMEDIATE` 事务的保护下，仅重建 `items` 表以纳入 `dir`/`doc` 角色 `CHECK` 与 `items_document_root` 唯一索引（原位保留 `item_tags` 与 `item_thumbnails`，避免重复触发标签引用计数累加），随后创建 `item_texts`、`item_fts` 及同步触发器，将存量非 `tag` 条目的标题回填至 `item_fts` 并执行 FTS `integrity-check`、外键检查与数据库完整性检查，通过后置 `user_version = 3`。

### 4.2 Storage `v3 → v4` Blob 布局显式迁移

旧 Storage v3 将所有 Blob 混放在 `<storage_path>/blobs/<id[0:2]>/<id[2:4]>/<id>`；v4 要求原始文件位于 `<blob_storage_path>/source/...`。升级步骤：

1. 先确认 `myrepository.local.yaml` 中的 `storage_path` 与 `blob_storage_path` 已配置妥当，并做好冷备份。
2. 执行迁移命令：
   ```bash
   npm run v3:migrate-blob-layout -- [--config myrepository.local.yaml] [--json]
   ```
3. 命令逐条扫描数据库的 `blobs` 表，将旧分片文件复制到 `<blob_storage_path>/source/` 对应分片并重新校验 SHA-256（若目标已存在且哈希一致则幂等跳过；若源文件缺失则立即中止且保持 `version.json = 3` 不变）。
4. 全部校验通过后才将 `version.json` 改写为 `4`，最后清理旧 `<storage_path>/blobs` 下的两级哈希分片文件与空目录。

### 4.3 从旧版 v2 存储导出并迁入（`v3:export-legacy`）

v3 运行时不直接读取旧版 v2 的 JSON 池目录，需先只读导出为 archive v2 再导入：

```bash
# 1. 将旧存储全部顶层 Root 导出为 .repo.tar（也可用 --root <ItemID> 仅导出指定树）
npm run v3:export-legacy -- ./storage_old ./backups/archives --filepool ./storage_old/files

# 2. 批量原子导入到 v3 存储
npm run v3:import -- ./backups/archives/*.repo.tar --storage ./storage
```

旧导出器对旧条目的确定性分类规则（遇到未知形态直接抛错，绝不猜测）：

- `original` 为字符串文件名：按扩展名判别为 `role = 'image'` 或 `role = 'file'`（从旧 `<filepool>/<floor(num/2000)*2000>/<FileID>` 读取原文件）。
- `original` 为子项数组：归类为 `role = 'entity', kind = 'manga'`。
- 无 `original` 但含 `Array.isArray(attributes.queries)`：归类为 `role = 'entity', kind = 'repository-options'`。
- 无 `original` 但含 `attributes.listing`：归类为 `role = 'entity', kind = 'saved-query'`（导入后由前端首次加载时自动并入 `repository-options`）。
- 无 `original` 但含 `attributes.steps` 或 `attributes.import_whiteboard`：归类为 `role = 'entity', kind = 'import-option'`。
