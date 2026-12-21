# `.repo.tar` 导出格式（v2）

“导出”把一棵完整 Item 树保存为可导入 v3 SQLite 存储的归档。v2 归档包含 role/kind 和 Tag 的 source_id；v1 归档不再被导入器接受。

本文是 archive v2 的**线格式**权威页。v3 内部数据模型见 [data-model.md](./data-model.md)，后端导入流程见 [backend.md](./backend.md)，操作命令见 [operations.md](./operations.md)，全部文档见 [文档总览](./README.md)。

## 入口与根节点

- 文件名是 `<根 Item 标题>.repo.tar`。
- 从一个有子项的 `entity` 触发导出时，先沿 `parent_id` 链找到顶层祖先；导出该祖先的**整棵 Item 树**（包括点击项的兄弟分支）。
- 找不到父项、父链成环、根项没有子项或遇到共享子项（一个 Item 被多个父项引用）时，导出失败。
- 一个归档只包含一个顶层祖先的 Item 树；多个顶层树需要分别导出。

## 归档布局

```text
structure.json
file_pool/
  <blob_id>
  ...
```

归档根目录只有 `structure.json` 和 `file_pool/`。

- 从 v3“导出”生成的 `file_pool` 使用内容寻址 blob id（64 位小写 SHA-256 hex）作为文件名；从旧 v2 存储用 `v3:export-legacy` 生成的归档则在 `file_pool` 保留旧 FileID 文件名。两种名字都只是归档内路径：导入器一律按文件内容的 SHA-256 变成 v3 blob id。
- 包含这棵树引用的文件：`file` Item 的 `blob_id`、派生封面 `cover` 的 blob，以及 `attributes.book_texture` 中引用的 blob。
- 文件内容是原始字节；导出读取失败会中止整个导出。

## structure.json

UTF-8 JSON，v2 示例：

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
      "children": ["item-2", "item-3"],
      "file": null,
      "cover": "file_pool/<封面缩略图blob>",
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
      "title": "chi01-0001.jpg",
      "attributes": { "orientation": -1 },
      "tags": ["type/manga"],
      "children": [],
      "file": "file_pool/<图片blob>",
      "cover": "file_pool/<384缩略图blob>",
      "cover_width": 523,
      "cover_height": 384,
      "release_date": null,
      "create_date": "2026-12-01T00:00:00.000Z",
      "update_date": "2026-12-02T00:00:00.000Z"
    }
  ],
  "tags": [
    { "source_id": 7, "name": "type/manga", "attributes": { "quick_tag_order": 1, "tag_color": "red" } }
  ]
}
```

字段说明：

- `key`：归档内唯一 key；`root` 和 `children` 引用它，不是 v3 数据库主键。
- `source_id`：旧 ItemID。v3 **导入时装回相同数字 ID**（`items.id = source_id`），用于保留 `attributes.last_read_position` 等内嵌 ItemID；冲突时导入报错。
- `role`：归档 items 仍只有 `entity | image | file`；Tag 不放在 items 数组里，而由顶层 `tags` 段表示并在导入后成为 role=tag Item。
- `kind`：只有 `role='entity'` 非空，其余为 `null`；开放的小写 slug（如 `manga`、`saved-query`、`import-option`）。
- `title`、`attributes`、日期为 v3 Item 的通用数据；日期是 ISO 字符串。
- `tags`：Tag **名称**数组（按 Item 的 `item_tags.position` 顺序）。顶层 `tags` 保存**全部 Tag**（不仅是本树直接挂的 Tag），每项 `{source_id, name, attributes}`。v3 导入时 tag 变成 `role='tag'` 的 Item：source_id 若没被任何 Item id 占用就沿用，否则分配最大 Item id 之后的新 id；`attributes.listing`、`attributes.steps` 中嵌入的 TagID 随映射一起重写。Tag attributes 不含 `reference_count`，导入后按引用关系重算。
- `children`：按 v3 `order_index` 顺序排列的归档 key。只允许一棵单父树；共享子项和环会被拒绝。
- `file`：`role='image' | 'file'` 时为 `file_pool/<blob_id>`；`role='entity'` 时为 `null`。
- `cover`、`cover_width`、`cover_height`：导出时由“可按顺序找到的第一张图片的 384 缩略图”派生的视图字段。它们**不写入 v3 Item**；导入器可以校验该路径存在，但不会创建 cover 列。`cover_width/height` 是 384 缩略图的像素尺寸。
- `attributes`：v3 Item 的 attributes JSON。`book_texture` 内保留 `file_id` / `*_file_id` / `source_file_ids` 等字段名，但值已经是 v3 blob id；`book_texture` 自己内部的 width/height 仍保留。Tag Item 的 `reference_count` 不写进归档。

## file_pool 与 blob id

- v3 导出的文件名来自 blob id；legacy 导出器使用旧的 `123.jpg` 这类 FileID。导入器只信任内容 hash。
- 导入器不按 tar 路径落盘；文件内容重新计算 SHA-256，只写到 `blobs/<hash[0:2]>/<hash[2:4]>/<hash>`。同一 blob 在归档中只放一份。
- 导入期只存在一次 `archive_path → blob_id` 映射（用于完成 file/attributes 关联），不会持久化旧 FileID。

## 与 v3 内部模型的关系

- archive 是交换格式，不是 v3 表的 JSON dump。归档里的 `key` 是树内引用，`source_id` 才是可保留的数字身份；导入后才是 `items.id` / `item_tags` 等内部关系。
- 顶层 `tags` 导入后变成 `role='tag'` 的 Item；Item 的 `tags` 名称数组被解析为 `item_tags`，`attributes.listing` / `attributes.steps` 里的 TagID 使用同一份导入映射重写。`attributes` 里的 TagID 是保存的查询/快照，不等于真实的 item_tags 引用，也不计入 `reference_count`。
- 导入的 `file_pool` 原始文件一律按 purpose=`source` 写入 YAML 配置的 blob 位置（或默认 `<blob_storage_path>/source/`）。archive 不记录、也不依赖 blob 的物理 location；下载和导出通过全局 blob id 在所配置的 locations 中查找。
- Tag 的 `source_id` 与 Item `source_id` 可能来自两个旧数字空间：源 id 未被 Item 占用时可沿用，否则分配到新的 Tag Item id。分配会避开 listing/steps 中仍被引用的旧 TagID，避免悬空引用被新 Tag 接管。
- Tag attributes 不写 `reference_count`；导入后按实际 `item_tags` 重算。完整字段和约束见 [data-model.md](./data-model.md)。

## 版本

- `format` 固定为 `myrepository-repo`，当前 `version` 为 `2`。
- 导入器拒绝 v1；v1 缺少 `role` / `kind` 和顶层 Tag `source_id`。请用当前导出器重新导出。
- 未知版本、未知字段、错误路径（绝对路径、`..`、符号链接、重复 entry 等）都会直接报错，不猜测。
