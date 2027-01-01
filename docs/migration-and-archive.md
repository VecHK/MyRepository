# 归档与数据迁移

[返回文档总览](./README.md)

本文说明 `.repo.tar` 交换格式、身份冲突与引用重写，以及旧库升级路径。当前组合是 **Storage v4、SQLite Schema v9、归档 v3**，三个版本各自独立。整库备份与恢复请用 [v3:backup](./backup.md)，不要用单树导出替代。

权威源码位于 [src/shared/repo-export.ts](../src/shared/repo-export.ts)、[src/server/archive/](../src/server/archive)、[src/server/tag-id-rewrite.ts](../src/server/tag-id-rewrite.ts)、[src/server/storage-migration.ts](../src/server/storage-migration.ts) 与 [src/server/migrations/](../src/server/migrations)。

## 1. `.repo.tar`（Archive v3）线格式规范

浏览器导出 `version: 3`，旧文件池导出器 `v3:export-legacy` 仍写 `version: 2`。`v3:import` 读取两种版本，拒绝缺少角色与标签来源 ID 的 v1。归档只覆盖一棵收藏树、标签词汇表及相关文件，不包含文档树、正文或数据库布局。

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
  "version": 3,
  "exported_at": "2026-12-21T00:00:00.000Z",
  "root": "item-1",
  "items": [
    {
      "key": "item-1",
      "source_id": 228,
      "global_id": "804700ab-d3c6-442e-b4bf-f61ec46a1a0a",
      "alias": "books/228",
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
      "global_id": "84482673-5493-4154-ae87-e7959be4b143",
      "alias": null,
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
      "global_id": "64eb85ec-f888-49cb-9403-2286361a93d0",
      "alias": null,
      "name": "type/manga",
      "attributes": { "quick_tag_order": 1, "tag_color": "red" }
    }
  ]
}
```

字段约束（Zod 严格对象校验见 [archive/schema.ts](../src/server/archive/schema.ts)）：

- **`format` / `version`**：`"myrepository-repo"` 与整数 `3`（兼容 `2`）。
- **`root` 与 `items[*].key`**：归档内部字符串键，仅用于表达本包内的单父无环树结构（禁止环与多父共享子项）。
- **`source_id`**：正整数，表示来源库的本地数字 ID，不保证等于导入后的 ID。
- **`global_id` / `alias`**：v3 的 Item 与 Tag 都必须带 UUIDv4 和一个可空别名。UUID 统一转小写；非空别名遵守 [Item 规则](./data-model.md)，两者分别跨角色唯一。导出时系统别名写 `null`，导入拒绝 `sys/` 别名。v2 不含这两列，导入新行时分配 UUID，别名为空。
- **`items[*].role` 与 `kind`**：归档仅承载 `'entity' | 'image' | 'file'` 三种内容角色（不支持导出文档库的 `'dir' | 'doc'` 及 `item_texts` 正文）；`kind` 仅在 `role === 'entity'` 时为匹配 `^[a-z][a-z0-9._-]{0,63}$` 的字符串，其余角色为 `null`。
- **`items[*].tags`**：有序的标签**名称**数组，导入后按名称映射为 `item_tags` 行与 `position`。
- **`items[*].file` 与 `cover*`**：`image` / `file` 必填 `file_pool/<name>`，`entity` 的 `file` 为 `null`；`cover`、`cover_width`、`cover_height` 为导出时的 384 缩略图快照字段，导入器会校验引用文件存在，但不会写入内部表列（内部读取模型按需重新派生封面）。
- **`items[*].attributes.book_texture`**：支持 v1 与 v2 四种模式（含 `custom-spine` 书脊图片图层）；导出时收集所有关联贴图资产进入 `file_pool/`，导入时递归校验并把所有 `file_id` / `*_file_id` / `*_file_ids` 字段值替换为内容哈希对应的 v3 `blob_id`。
- **顶层 `tags`**：保存全量标签词汇表。除身份字段外还包含 `name` 和 `attributes`；剥离 `reference_count`，导入时由真实关联重新计算。
- **文件引用**：除原文件、封面、贴图 FileID 外，还收集 Item 和 Tag 属性文本中的显式 `$blob_<hash>`。普通文本里的裸哈希只作 GC 保护线索，不强制打包。导入时引用必须在包内可解析；以哈希命名的文件还要核对实际 SHA-256，不改写任意文本。

## 2. 导出与原子导入管线

### 2.1 前端在线导出 `.repo.tar`

实现在 [src/web/views/Library/shared/repo-export.ts](../src/web/views/Library/shared/repo-export.ts) 与 [download.ts](../src/web/views/Library/shared/download.ts)：

1. 用户在包含子项的 `entity` 上点击「导出」，前端先沿 `parent_id` 向上回溯定位顶层根 `Item`（导出整棵顶层树，输出文件名为 `<根标题>.repo.tar`）。
2. 深度优先收集整棵树（遇到 `tag`、`dir`、`doc` 或环立即报错），分页拉取全库所有 `Tag`，按上面的文件引用规则去重。
3. 通过可调并发池（`TarDownloadPopover`）经 `/blobs/:id` 下载原始字节，在浏览器内存中生成 `structure.json` 与 `file_pool/*` 的 tar 数据流并触发本地下载。

### 2.2 后端离线原子导入（`v3:import`）

```bash
# 导入单个或多个归档（多归档必须显式传 --storage；目标不存在或为空时新建，已是 v4 库时追加）
npm run v3:import -- backups/archives/*.repo.tar --storage ./storage [--config myrepository.local.yaml] [--json]
```

先停服。`import_repo_archives()`（见 [archive/import-repo.ts](../src/server/archive/import-repo.ts)）在[跨进程存储锁](./operations.md)保护下建立同级 staging，校验完成后切换目录：

1. **解析与图校验**：解包每个 `.repo.tar`，校验 `structure.json` Schema、树连通无环无共享子项、`file_pool` 引用完整性（多出的未引用文件记入报告的 `unreferenced_files` 警告）。
2. **冲突预检**：同批内容 `source_id` 不得重复。跨包同一 Tag 必须有一致的来源 ID、名称和去掉计数的属性；都有 v3 身份时还需 UUID、别名一致。目标库已有名称和属性一致的标签时复用目标行，不覆盖其身份。UUID 或非空别名若被其他对象占用，整批拒绝；重复导入同一内容不会自动合并。
3. **本地编号**：以目标库 `sqlite_sequence` 中 `items` 的历史高水位为界。内容来源 ID 高于水位时沿用，否则另分配新号（v2 若与现存行直接撞号则拒绝）。新 Tag 避开水位、已占用 ID 和目标库旧标签引用。导入按映射重建父子与标签关联，报告的 `root_item_id` 是目标库 ID。不要假定任意自定义属性内的数字（如阅读位置）会随本地编号自动重写。
4. **写入 Blob**：追加时用 SQLite 备份 API 复制数据库，将内部 Blob 根复制到 staging 并重映射 GC 目录身份与签名；外部根直接使用最终位置。`file_pool` 文件重新计算 SHA-256，经 `BlobService` 按 `source` 去重写入，沿用当前用途、阈值与延迟打包规则。新增 Blob 行的 `create_date` 取导入时间，已有行保留原值。
5. **事务写入与引用重写**：在 SQLite 事务内插入新 `Tag`（`name → title`，`reference_count = 0`）、插入内容 `Item` 与 `item_tags`（触发器自动累加 `reference_count`），同时改写 `attributes.book_texture` 内的 `blob_id` 及查询/步骤内的 `TagID`。
6. **核验与切换**：核对行数、标签计数、`foreign_key_check` 与 `integrity_check`。追加时先把旧库改名留存，再将 staging 改名到目标路径；切换失败会尝试还原旧库。外部 Blob 根不在目录切换范围内，失败可能留下未引用分片或未登记 Pack；扫描只报告未登记 Pack，不会自动删除。

## 3. 结构化 `TagID` 重写与悬空引用保护

在旧库升级或归档导入发生 `TagID` 重映射时，[src/server/tag-id-rewrite.ts](../src/server/tag-id-rewrite.ts) **只按精确 AST/JSON 路径改写已知的标签引用**，绝不对 JSON 做全局数字替换：

1. **`attributes.listing`**（兼容旧 `saved-query`）：改写 `value_table[*].input[*].value` 与 `client_filter_rules[*].init_value.input[*].value` 中的数字 `TagID`。
2. **`attributes.queries[*].listing`**（当前 `repository-options` 单例的一般查询列表）：解析每条查询的 `listing`（兼容对象或序列化 JSON 字符串并保持原存储形态）后应用上述同一规则。
3. **`attributes.steps`**（`import-option` 上传模板步骤）：改写 `remove`/`append` 的 `tag.id` 及 `replace` 的 `from.id`/`to.id`，并把旧快照里的 `name` 字段规范化为 `title`。

**悬空旧引用避让规则**：历史查询或导入步骤里可能残留早已删除的旧 `TagID`。分配器在生成新 `Tag` 的主键前，会先调用 `collect_tag_reference_ids_from_attributes` 收集全库及待导入数据中上述三处引用的全部数字集合，并在分配新 ID 时主动跳过它们——确保失效的旧筛选条件继续安全地“不命中任何标签”，而不会静默绑架到一个毫不相关的新标签上。

## 4. 全量版本迁移矩阵

| 迁移场景 | 源状态 → 目标状态 | 触发方式 | 权威实现 |
|---|---|---|---|
| SQLite Schema v1 升级 | `1 → 2` | 合并独立 `tags` 表与 `items` | [migrations/v1-to-v2.ts](../src/server/migrations/v1-to-v2.ts) |
| SQLite Schema v2 升级 | `2 → 3` | 增加文档库与 FTS5 | [migrations/v2-to-v3.ts](../src/server/migrations/v2-to-v3.ts) |
| SQLite Schema v3 升级 | `3 → 4` | 创建并回填 Blob 反向引用索引与清理状态 | [db.ts](../src/server/db.ts) |
| SQLite Schema v4 升级 | `user_version = 4` → `5` | 创建并回填 Blob 统计汇总 | [migrations/v4-to-v5.ts](../src/server/migrations/v4-to-v5.ts) |
| SQLite Schema v5 升级 | `user_version = 5` → `6` | 创建 `items_kind` 部分索引 | [migrations/v5-to-v6.ts](../src/server/migrations/v5-to-v6.ts) |
| SQLite Schema v6 升级 | `user_version = 6` → `7` | 创建 Pack 表、偏好、深度校验状态与 Pack GC 表/视图 | [migrations/v6-to-v7.ts](../src/server/migrations/v6-to-v7.ts) |
| SQLite Schema v7 升级 | `user_version = 7` → `8` | 创建静默损坏记录表 `blob_integrity_incidents` 与索引 | [migrations/v7-to-v8.ts](../src/server/migrations/v7-to-v8.ts) |
| SQLite Schema v8 升级 | `8 → 9` | Item 双 ID、别名与系统保护，Pack 迁移及整包回收日志 | [migrations/v8-to-v9.ts](../src/server/migrations/v8-to-v9.ts) |
| Blob 物理目录升级 | Storage `version.json = 3` → `4` | **显式运行** `npm run v3:migrate-blob-layout` | [storage-migration.ts](../src/server/storage-migration.ts) |
| 旧版 v2 文件池存储迁入 | `item-pool` / `tag-pool` / `files` → Storage v4 | **离线两步**：`v3:export-legacy` → `v3:import` | [archive/export-legacy-v2.ts](../src/server/archive/export-legacy-v2.ts) |
| 前端查询与侧栏配置合并 | `sys/repository_query` + `saved-query` → `repository-options` (`v2`) | 浏览器首次打开应用时**惰性自动合并** | [query-view-data.ts](../src/web/views/QueryViews/query-view-data.ts) |
| 图书自定义书脊模式归一 | `{ mode: 'no-spine', spine_design }` → `mode: 'custom-spine'` | 读取解析时**内存自动归一**（重存后落盘） | [shared/book-texture.ts](../src/shared/book-texture.ts) |

### 4.1 SQLite Schema 离线升级（`v1`–`v8` → `v9`）

开发热重载和生产启动不会触发该升级。停止服务，完成[冷备份及恢复演练](./backup.md)后，使用 `npm run v3:migrate-schema -- --config <yaml>` 查看版本，追加 `--apply` 执行升级。必须在独占锁下操作 Storage v4。

- **`v1 → v2`**：保留内容 ID，将独立 `tags` 表中的标签并入 `items`，避开悬空引用分配新 ID，重写关联和已知属性路径。
- **`v2 → v3`**：重建 `items` 纳入文档角色和唯一顶层目录，保留原标签关联和缩略图，创建正文、全文索引及触发器，回填非标签标题。
- **`v3 → v4`**：事务中建立反向索引和清理状态，扫描历史属性与文档，原文件继续使用裸哈希路径。首次默认「不定时清理」。
- **`v4 → v5`**：事务中创建单行汇总表 `blob_stats`，从现有 `blobs` 与 `blob_gc_files` 回填登记与扫描统计，再创建触发器（覆盖 Blob 增删、size 更新及 candidate 清除），最后置 `user_version = 5`。
- **`v5 → v6`**：事务中创建 `items_kind(kind) WHERE kind IS NOT NULL` 部分索引，随后置 `user_version = 6`；已有 kind 数据无需重写。
- **`v6 → v7`**：事务中创建 `preferences`、`blob_packs`、`blob_pack_entries`、`blob_pack_available_segments`、`blob_pack_retired_segments`、`blob_pack_check_state`、`blob_pack_gc_files`、`blob_pack_gc_entries` 与视图 `blob_gc_locations`，随后置 `user_version = 7`。旧独立 Blob 文件及其数据不迁移、不改写。
- **`v7 → v8`**：创建 `blob_integrity_incidents` 及索引，记录 Pack 头、记录头或内容与独立文件哈希异常。
- **`v8 → v9`**：事务内重建 `items`，保留现有数字 ID、关系和日期，逐行生成 UUIDv4，恢复索引与触发器，增加 Pack 迁移和回收状态表。已有顶层文档根绑定 `sys/document/root`；旧标签能唯一确定的仓库选项绑定 `sys/repository/options`，多个候选留给前端合并。外键与完整性检查通过后提交。

上述升级不改动 Blob 文件，Storage 仍为 v4。打开旧库前先做[离线备份](./backup.md)；升级不可自动回退，不要用旧程序写入新库。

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
