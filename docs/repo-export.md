# `*.repo.tar` 导出格式（v1）

“导出”用于把一棵完整 Item 树保存成可被新数据结构导入的归档。

## 入口与根节点

- 导出的文件名是 `<根 Item 标题>.repo.tar`。
- 从一个有子项的 Item 触发导出时，沿着 `parent` 链找到顶层祖先；导出的是该祖先的**整棵 Item 树**（包括点击项的兄弟分支），不是点击项自己的子树。
- 找不到父项、父链成环或根项没有可导出的子项时，导出失败。

## 归档布局

```text
structure.json
file_pool/
  <FileID>
  ...
```

归档根目录只有 `structure.json` 和 `file_pool`。归档不包含缩略图、封面等可再生成的派生数据；但 `structure.json` 中 Item 的 `attributes` 若引用了旧 FileID（例如 `book_texture`），对应文件也会放入 `file_pool`。

## structure.json

UTF-8 JSON。v1 结构：

```json
{
  "format": "myrepository-repo",
  "version": 1,
  "exported_at": "2026-12-21T00:00:00.000Z",
  "root": "item-1",
  "items": [
    {
      "key": "item-1",
      "source_id": 123,
      "title": "根 Item",
      "attributes": {},
      "tags": ["type/manga"],
      "children": ["item-2", "item-3"],
      "file": null,
      "cover": "file_pool/456.avif",
      "cover_width": 300,
      "cover_height": 420,
      "release_date": null,
      "create_date": "2026-12-01T00:00:00.000Z",
      "update_date": "2026-12-02T00:00:00.000Z"
    }
  ],
  "tags": [
    { "name": "type/manga", "attributes": { "color": "red" } }
  ]
}
```

字段说明：

- `key`：归档内唯一 key，不是目标数据库的主键；`root` 和 `children` 都引用它。
- `source_id`：源 ItemID，仅用于追溯/对照；新库可以重新分配 ID。
- `tags`：按名称保存，不保存旧 TagID；顶层 `tags` 保存归档中用到的每个 Tag 的 `name` 和 `attributes`。新库导入时可按名称查找或创建 Tag Item，再写入 Item 的 tag 引用。
- `children`：按原 `original` 顺序排列的归档 key；没有子项时为空数组。共享子项在 `items` 中只出现一次，可被多个 Item 引用；出现环时导出失败。
- `file`：如果是旧模型的单文件 Item，则为 `file_pool/<FileID>`；否则为 `null`。
- `cover`：旧封面文件在归档中的路径；没有则为 `null`。
- `attributes`：原样保存当前 Item 的 attributes（JSON 对象）。
- `release_date` / `create_date` / `update_date`：ISO 时间字符串。

## `file_pool`

- 文件名使用原 FileID；同一 FileID 在归档中只放一份。
- 包含整棵树中所有实际被引用的文件：叶子 Item 的 `original`、`cover`，以及 `attributes.book_texture` 引用的文件。
- 文件内容按原始字节写入，不做转码；下载/读取文件失败会中止导出。
- 解包后 `structure.json` 里的 `file` / `cover` 路径和 `attributes` 中的旧 FileID 都可以通过 `file_pool/<FileID>` 对应到实际文件。

## 版本

- `format` 固定为 `myrepository-repo`，当前 `version` 为 `1`。
- 目标导入器遇到未知版本应明确报错，不猜测字段。
