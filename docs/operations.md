# 运行与数据操作

[返回文档总览](./README.md)

这篇文档给运行和维护用：怎么配置和启动、metadata 与 blob 的目录、打开旧库会发生什么、旧数据怎样进入 v3、出问题时先看哪里。字段定义在 [data-model.md](./data-model.md)，设计原因在 [design.md](./design.md)，archive 线格式在 [repo-export.md](./repo-export.md)。

## 1. 配置与启动

要求 Node **>= 26.13.1**（直接使用内置 `node:sqlite`；还需要 `sharp` 等 npm 依赖）。

```bash
npm install
npm run dev-server       # Hono + Vite middleware，开发用，带 HMR
npm run start            # build-front + 生产 server（同一端口）
npm run build-front      # 单独生成 build/
npm run typecheck
npm test
```

常见 CLI：

```bash
npm run v3:export-legacy -- <legacy_storage_path> <out_dir> --filepool <filepool_path>
npm run v3:import -- <archive.repo.tar> [...] --storage <storage_dir> [--config <yaml>] [--json]
npm run v3:migrate-blob-layout -- [--config <yaml>] [--json]
npm run v3:import -- --help
npm run v3:export-legacy -- --help
```

### 1.1 YAML 运行配置

v3 的服务器配置在项目根的 `myrepository.yaml`（或传给 v3 import/migration CLI 的 `--config`）：

```yaml
http_port: 44998
storage_path: ./storage
blob_storage_path: ./storage/blobs

# 可选；source 不可配置
blob_storage_locations:
  thumbnail: /Volumes/SSD/myrepository-thumbnails
  derived: /Volumes/SSD/myrepository-derived
```

- `http_port`：1–65535 整数。
- `storage_path`：元数据目录（`myrepository.db`、`version.json` 等）。**只放 metadata，不要求 blob 在它里面**。
- `blob_storage_path`：**必填**的 blob 基础目录；默认 purpose 写 `<blob_storage_path>/<purpose>/`，`source` 固定写 `<blob_storage_path>/source/`。
- `blob_storage_locations`：可选的 `purpose → blob 根目录` 映射；映射值是该 purpose 的直接根，不再拼 purpose。
- 相对路径按 YAML 文件所在目录解析；会被规范化为绝对路径。
- purpose 只能使用小写字母、数字、下划线、减号（`^[a-z0-9_-]+$`）且非空。`source` 是程序内置用途，出现在 `blob_storage_locations` 中会被拒绝。
- YAML 由严格的 Zod schema 校验：缺 `blob_storage_path`、未知字段、重复 key、非法 purpose 都在启动时报错。
- `blob_storage_path` 会自动创建；配置的自定义 location 根目录不会自动创建（避免盘未挂载时在错误位置建目录）。上传发现自定义 location 不存在/不可写会失败，不会回退默认目录。
- `.env` 只保留 Vite 的 `VITE_BASE_PATH`、`VITE_API_PREFIX`、`VITE_BUILD_DESCRIPTION` 等构建变量。v3 运行时不再读取 `HTTP_PORT`、`STORAGE_PATH`、`FILEPOOL_PATH`；legacy v2 helper 仍可以在外部环境中使用同名变量，但与 v3 运行无关（仓库的 `.env` 已不再提供它们）。

## 2. Storage 与 blob 布局

```text
<storage_path>/
  version.json               # 存储格式版本，当前 4
  myrepository.db            # SQLite 数据库
  myrepository.db-wal        # WAL 运行时文件，可能存在
  myrepository.db-shm        # 运行时共享内存文件，可能存在

<blob_storage_path>/
  source/                    # source 默认位置（内置，不可配置）
    <id[0:2]>/<id[2:4]>/<id>
  <purpose>/                 # 未配置 location 的其他 purpose
    <id[0:2]>/<id[2:4]>/<id>

<blob_storage_locations[thumbnail]>/  # 例：自定义 location 的直接根
  <id[0:2]>/<id[2:4]>/<id>
```

- `version.json` 当前是数字 `4`。v4 的 storage 目录本身不拥有固定的 `blobs` 目录；blob 位置由 YAML 决定。默认配置把 `blob_storage_path` 放在 `./storage/blobs`，但那只是配置值，不是 storage 布局的一部分。
- SQLite schema 当前为 `PRAGMA user_version = 3`，需要支持 FTS5 trigram 及 contentless_delete 的 Node 内置 SQLite。表的定义见 [schema.ts](../src/server/schema.ts)。
- 每个连接打开时设置 `foreign_keys=ON`、`journal_mode=WAL`、`busy_timeout=5000`。
- blob 按内容 id 分片；同一个 `blobs` 元数据行可以在多个 purpose 位置有副本。数据库不记录每个 blob 的位置：配置 location、`<blob_storage_path>` 下默认 purpose 目录和 `source` 共同构成候选集合。
- 读取顺序是：所有**其他 purpose**位置（配置的 location + 默认 purpose 目录）→ 最后 `<blob_storage_path>/source/`。`GET /blobs/:id` 不知道也不传递 location。
- blob 下载（`GET/HEAD /blobs/:id`）支持 HTTP 单段 Range 断点续传：响应带 `Accept-Ranges: bytes` 和内容 hash ETag；有效 Range 返回 206/`Content-Range`，越界返回 416。
- 当前没有 blob GC、完整 v3 备份/恢复 CLI；不要手工删 `blobs` 目录来“清缓存”，可能会破坏引用。

## 3. 打开 storage 时发生什么

`open_v3_storage()` 的行为：

1. 读 `version.json`。
   - 不存在且目录为空/不存在 → 新建 storage（建 schema、写 `version.json=4`）。
   - 不存在但目录非空 → 拒绝。
   - `version=3` → 明确报错，要求先运行 `npm run v3:migrate-blob-layout`（见下节）；不会偷偷用新布局打开。
   - 其它版本 → 报“不支持的存储版本”，没有 v2 updater。
2. 打开 `myrepository.db` 并 `initialize_v3_database(db)`：
   - `user_version == 3`：检查业务表、正文表与全文索引；
   - `user_version == 2`：在事务内重建 `items` 的角色约束、创建正文表并回填已有标题索引，检查外键和完整性；
   - `user_version == 1`：重建到当前版本，并执行旧 Tag ID 迁移；
   - `user_version == 0` 且没有业务表：按 v3 DDL 建空库；
   - `user_version == 0` 但有未知表，或其它版本：拒绝。
3. `V3Repository` 持有这个连接；服务启动时打印 storage path、`storage format: v3 family (storage version 4; SQLite + blobs)`、Items/Tags 数量。

schema 迁移在“打开连接”时自动发生，不依赖 HTTP 服务启动。执行前建议**停掉写者并备份整个 storage 目录**；迁移失败会回滚事务，但备份仍是操作上的保险。

### 3.1 v1→v2（Tag Item 化）会自动做什么

如果你打开的是 schema v1（有独立 `tags` 表）的 v3 数据库：

- 在一个事务里读取旧数据、重建表结构、重插数据；blob 文件不动，旧 ItemID 原样保留。
- 旧 Tag 行变成 `role='tag'` Item；旧 Tag ID 与 Item ID 冲突，所以按旧 Tag id 升序分配新的 Tag Item ID（从旧 `max(items.id)+1` 起，避开 listing/steps 仍引用的旧 TagID）。
- 重写 `item_tags.tag_id`、`attributes.listing` 的 Tag 选项 value、`attributes.steps` 的 tag/from/to id；旧 step 快照的 `name` 变 `title`；给 Tag 补 `name_key` 和 `reference_count`（由 item_tags trigger 累加）。
- 运行 `foreign_key_check`、`integrity_check`，确认计数一致后才设 `user_version=3`。
- 浏览器 localStorage 的旧列表偏好因 `LISTING_DATA_VERSION` 变为 3 而失效并回退默认；数据库中的 saved-query 已经改好。

迁移不会把指向早已删除 Tag 的悬空 TagID 强行映射到新 Tag；它会保留原值并让新 Tag 分配避开这些数字。详见 [data-model 的迁移章节](./data-model.md)。迁移没有降级路径；确认备份后再从旧副本回退。

### 3.2 storage v3 → v4（blob 布局）需要显式迁移

v3 的旧 blob 布局是 `<storage_path>/blobs/<id[0:2]>/<id[2:4]>/<id>`；v4 要求 `<blob_storage_path>/source/...`。如果现有 `version.json` 是 3，**先**配置好 YAML 中的 `blob_storage_path`（以及需要的 locations），然后运行：

```bash
npm run v3:migrate-blob-layout -- --json
```

迁移步骤：

- 读取旧 storage 的 `blobs` 表；把每个已知 id 的旧文件复制到 `<blob_storage_path>/source/...`，校验文件内容 hash。
- 全部成功后才把 `version.json` 从 3 改为 4；随后删除旧的 hash 分片文件，并移除空的旧 hash 目录。
- 失败或中断时 `version.json` 仍是 3，旧文件还在；重跑会跳过已经验证存在的目标文件。迁移不会猜测缺失的 blob：缺文件会报错并停止升级。
- 迁移后旧 `storage_path/blobs` 只应剩 `source/`（如果 `blob_storage_path` 正好就是 `storage_path/blobs`）；具体看 YAML。不要手动改 `version.json` 代替迁移。

`v3:import` 也要求目标 storage 是 v4；旧 v3 storage 要先运行上面的迁移。新代码若打开 v3 会报错并给出命令。`--config <yaml>` 可指定其他配置文件；不传则使用项目根的 `myrepository.yaml`。

## 4. 从旧 v2 存储导入

v3 没有 `v2 → v3` updater，也不直接读旧的 `item-pool` / `tag-pool` / `files`。流程是：

```bash
# 1. 只读旧存储，导出成 archive v2（通常是每棵顶层 Root 一个 .repo.tar）
npm run v3:export-legacy -- storage_old backups/archives --filepool storage_old/files

# 2. 把全部归档导入 v3 storage（多 archive 要显式 --storage）
npm run v3:import -- backups/archives/*.repo.tar --storage storage

# 机器可读报告
npm run v3:import -- backups/archives/*.repo.tar --storage storage --json
```

`v3:import` 总会读取 YAML 的 blob 配置；blob 位置不因 `--storage` 改变。如果使用非默认配置，传 `--config <yaml>`。

### 导出器

- 只读旧存储，不修改 `storage_old`。
- `--root <ItemID>` 只导出某棵树，并沿旧 parent 链找到它的顶层祖先；否则导出全部顶层 Root。
- 文件名是 `<根 Item 标题>.repo.tar`；`--filepool` 指旧文件目录，`--out` 或第二个位置参数是输出目录。
- 旧导出器按旧结构推断 role/kind：文件叶子按 MIME / 扩展名分 `image`/`file`，有子项的容器 → `entity/manga`，`attributes.listing` → `entity/saved-query`，`attributes.steps`/`import_whiteboard` → `entity/import-option`；未知形状直接报错，不猜。
- v1 archive 会被导入器拒绝；必须用当前导出器生成 v2 archive。

### 导入器

- 输入是一个或多个 archive v2。目标不存在/空目录时建新 v4 storage；已是 v4 则 `append`；其它情况拒绝。
- 先在目标同级的 staging 目录完成全部工作，最后原子切换；任何校验失败都不修改原目标。
- 归档的 file_pool 原始 blob 一律按 purpose=`source` 写到 YAML 的 blob 位置。目标 storage 内已有的 blob 根（默认 `./storage/blobs` 这种）会被 staging 重定向并在提交时随 metadata 一起替换；外部 blob 根直接复用/写最终位置，不在 staging 复制整棵旧 blob 树。
- 导入的新 blob 在 metadata 提交前写入；失败最多留下没有被 `blobs` 行引用的内容寻址文件（当前没有 GC），不会留下 DB 指向缺失文件的状态。
- 多归档时合并 Tag：相同 Tag 必须同名/同属性（`reference_count` 不计入归档属性比较），同一次导入还必须整体一致；同一次导入的 Item source_id 必须全局唯一。
- Item source_id 尽量保持为 `items.id`；单个归档内已有冲突或与目标现有 Item 冲突会拒绝。Tag 先看已有同名 Tag 是否可复用；否则优先沿用 Tag 的 `source_id`（没被 Item id 占用时），冲突才分配新 id。
- 导入按文件内容 SHA-256 写 blob，按内容去重；报告中的 `deduped_file_count`、`new_blob_count` 可用于核对。导入包含明确的 `unreferenced_files` 警告（归档里有但没被引用的文件）。
- 一次性导入多个 archive 的常用参数是 `--storage`；`--json` 输出完整 `RepoImportBatchReport`（`archive_count`、`item_count`、`items_by_role`、`tag_count`、`new_tag_count`、`storage_counts` 等）。

### 已经验证过的历史数据

之前做过的本地迁移快照校验：`storage_old` 的 71 个顶层 Root 导成 71 个 archive，导入一个 v3 storage 后是 484 个内容 Item + 36 个 Tag Item、3071 条 item_tags；913 个文件去重成 911 个 blob。旧 ItemID、parent/order、item_tags 顺序和 attributes 已对照过；TagID 因为旧空间冲突经过重映射，旧 `listing`/`steps` 内引用也按映射重写。

## 5. 运行、诊断与维护边界

- 服务启动日志会打印版本、storage path、`storage format: v3 family (storage version 4; SQLite + blobs)`、Items count、Tags count；随后监听配置的 `http_port`。
- `getServerStatus` 只给统计：`item_count` 是内容 Item 数（不含 `role='tag'`），`tag_count` 是 Tag Item 数。它不检查完整数据库。
- 代码里 `V3Repository.check_integrity()` 会运行 `PRAGMA foreign_key_check` + `PRAGMA integrity_check`；导入结束后也会跑这些检查。当前没有专门的 HTTP 健康检查接口/独立 integrity CLI。
- 如果启动失败，按以下顺序排查：YAML 必填项和路径；`blob_storage_locations` 的 purpose 是否符合小写 slug；是否有“配置了 location 又存在 `<blob_storage_path>/<purpose>` 默认目录”的冲突；`version.json` 是否为 4（旧 v3 先迁移）；SQLite `user_version` 是否支持；启动日志中的 schema 错误。不要为了让启动通过而手工删除 schema 表或冲突目录。
- 若要保留当前库作备份：停掉服务，复制**整个 metadata storage 目录**以及 YAML 指向的所有 blob 根（包括 `blob_storage_path` 和各 location）；不要只复制一个运行中的 db 文件而漏掉 WAL。当前没有自动备份命令。
- 没有 blob GC，因此删除 Item 后文件可能仍保留；这不会影响数据正确性，但会占用磁盘。不要手动删除被引用 blob。当前也没有 v3 backup/restore 工具；旧 v2 的 clean/backup/update-storage 命令不适用于 v3。
- **location 路径被视为不可变运维约束**：已写入过数据的 purpose，不要把其 location 改到别的路径或删掉映射；否则旧 blob 不在候选位置里。确实要搬时，应停服、移动文件并验证后再改配置；程序不会通过历史记录自动拦截这类“改路径”。

## 6. 不做的操作与边界

- 不能通过 `version.json` 以外的方式“升级” storage；v3 不接受 v2 的 JSON/Pool 目录，必须走 archive 导入。旧 blob 布局只能通过 `v3:migrate-blob-layout` 迁到 v4。
- 不支持对 schema/存储降级；从 v1 打开即迁移到 v2，迁移前的备份是唯一回退手段。
- 没有账号、鉴权、多租户；不要把服务暴露给不可信网络。
- 没有 blob GC，没有完整 v3 备份/恢复，没有通用 migration 框架；这些是后续范围。
- 没有 DB Worker 异步查询层；当前 `DatabaseSync` 在主线程同步执行，复杂查询会阻塞事件循环。

## 7. 相关文档

- 字段与约束：[data-model.md](./data-model.md)
- 服务启动/API/导入实现：[backend.md](./backend.md)
- 为什么这样分层：[design.md](./design.md)
- 归档 field-level 规则：[repo-export.md](./repo-export.md)
- 修改代码与测试：[development.md](./development.md)
