# 运行与数据操作

[返回文档总览](./README.md)

这篇文档给运行和维护用：怎么启动、storage 由什么组成、打开旧库会发生什么、旧数据怎样进入 v3、出问题时先看哪里。字段定义在 [data-model.md](./data-model.md)，设计原因在 [design.md](./design.md)，archive 线格式在 [repo-export.md](./repo-export.md)。

## 1. 环境与启动

要求 Node **>= 26.13.1**（直接使用内置 `node:sqlite`；还需要 `sharp` 等 npm 依赖）。

```bash
npm install
npm run dev-server       # Koa + Vite middleware，开发用，带 HMR
npm run start            # build-front + 生产 server（同一端口）
npm run build-front      # 单独生成 build/
npm run typecheck
npm test
```

常用 CLI：

```bash
npm run v3:export-legacy -- <legacy_storage_path> <out_dir> --filepool <filepool_path>
npm run v3:import -- <archive.repo.tar> [...] --storage <storage_dir> [--json]
npm run v3:import -- --help
npm run v3:export-legacy -- --help
```

运行环境（检查入仓库的 `.env`，也可用进程环境覆盖）：

| 变量 | 用途 |
|---|---|
| `HTTP_PORT` | 监听端口；当前仓库 `.env` 默认 `44998`。缺省/非 1–65535 整数会启动报错。 |
| `STORAGE_PATH` | v3 存储根目录；`.env` 默认 `./storage`；相对路径相对项目根目录解析。 |
| `FILEPOOL_PATH` | 旧 v2 配置；v3 **不读取**它（v3 blob 固定在 `<STORAGE_PATH>/blobs`）。保留这个变量不报错。 |

`.env.local` 和 `.env` 由 `dotenv` 加载。`VITE_BASE_PATH`、`VITE_API_PREFIX`、`VITE_BUILD_DESCRIPTION` 是 Vite 构建/开发时的变量，不是服务器运行时配置；`VITE_BASE_PATH` 必须以 `/` 开头。

首次启动一个不存在的目录会创建空 v3 storage；已有非空目录但没有 `version.json` 会拒绝初始化，不会把它当空目录覆盖。`storage_old` 从不被 v3 运行时读取。

## 2. Storage 布局

```text
<STORAGE_PATH>/
  version.json               # 存储格式版本，当前 3
  myrepository.db            # SQLite 数据库
  myrepository.db-wal        # WAL 运行时文件，可能存在
  myrepository.db-shm        # 运行时共享内存文件，可能存在
  blobs/
    <hash[0:2]>/<hash[2:4]>/<hash>   # 内容寻址的原始字节
```

- `version.json` 当前内容是数字 `3`；它和 SQLite 的 `PRAGMA user_version` 无关。
- SQLite schema 当前 `user_version = 2`。表的定义见 [schema.ts](../src/server/schema.ts)。
- 每个连接打开时设置 `foreign_keys=ON`、`journal_mode=WAL`、`busy_timeout=5000`。
- blob 文件路径由 id 分片；同一内容只有一个 blob 文件和一个 `blobs` 行。Item 的 blob 引用存在 `blob_id`，以及少数 attributes 的 `*_file_id`（领域兼容字段）。
- 当前没有 blob GC、v3 完整备份/恢复 CLI；不要手工删 `blobs` 目录来“清缓存”，可能会破坏引用。

## 3. 打开 storage 时发生什么

`open_v3_storage()` 的行为：

1. 读 `version.json`。
   - 不存在且目录为空/不存在 → 新建 storage（建 schema、写 `version.json=3`）。
   - 不存在但目录非空 → 拒绝。
   - 存在但不是 3 → 报“不支持的存储版本”，没有 v2 updater。
2. 打开 `myrepository.db` 并 `initialize_v3_database(db)`：
   - `user_version == 2`：检查必需的 4 张表存在，继续；
   - `user_version == 1`：执行一次 v1→v2 迁移后继续；
   - `user_version == 0` 且没有业务表：按 v2 DDL 建空库；
   - `user_version == 0` 但有未知表，或其它版本：拒绝。
3. `V3Repository` 持有这个连接；服务启动时打印 storage path、`storage format: v3`、Items/Tags 数量。

迁移在“打开连接”时自动发生，不依赖 HTTP 服务启动。执行前建议**停掉写者并备份整个 storage 目录**；迁移失败会回滚事务，但备份仍是操作上的保险。

### 3.1 v1→v2（Tag Item 化）会自动做什么

如果你打开的是 schema v1（有独立 `tags` 表）的 v3 数据库：

- 在一个事务里读取旧数据、重建表结构、重插数据；blob 文件不动，旧 ItemID 原样保留。
- 旧 Tag 行变成 `role='tag'` Item；旧 Tag ID 与 Item ID 冲突，所以按旧 Tag id 升序分配新的 Tag Item ID（从旧 `max(items.id)+1` 起，避开 listing/steps 仍引用的旧 TagID）。
- 重写 `item_tags.tag_id`、`attributes.listing` 的 Tag 选项 value、`attributes.steps` 的 tag/from/to id；旧 step 快照的 `name` 变 `title`；给 Tag 补 `name_key` 和 `reference_count`（由 item_tags trigger 累加）。
- 运行 `foreign_key_check`、`integrity_check`，确认计数一致后才设 `user_version=2`。
- 浏览器 localStorage 的旧列表偏好因 `LISTING_DATA_VERSION` 变为 3 而失效并回退默认；数据库中的 saved-query 已经改好。

旧库可能保存着指向早已删除 Tag 的 TagID；迁移不会把它们强行映射到一个新 Tag，而是保留原值并让新 Tag 分配避开这些数字。详见 [data-model 的迁移章节](./data-model.md)。迁移没有降级路径；确认备份后再从旧副本回退。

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

### 导出器

- 只读旧存储，不修改 `storage_old`。
- `--root <ItemID>` 只导出某棵树，并沿旧 parent 链找到它的顶层祖先；否则导出全部顶层 Root。
- 文件名是 `<根 Item 标题>.repo.tar`；`--filepool` 指旧文件目录，`--out` 或第二个位置参数是输出目录。
- 旧导出器按旧结构推断 role/kind：文件叶子按 MIME / 扩展名分 `image`/`file`，有子项的容器 → `entity/manga`，`attributes.listing` → `entity/saved-query`，`attributes.steps`/`import_whiteboard` → `entity/import-option`；未知形状直接报错，不猜。
- v1 archive 会被导入器拒绝；必须用当前导出器生成 v2 archive。

### 导入器

- 输入是一个或多个 archive v2。目标不存在/空目录时建新 v3 storage；已是 v3 storage 则 `append`；其它情况拒绝。
- 先在目标同级的 staging 目录完成全部工作，最后原子切换；任何校验失败都不修改原目标。
- 多归档时合并 Tag：相同 Tag 必须同名/同属性（`reference_count` 不计入归档属性比较），同一次导入还必须整体一致；同一次导入的 Item source_id 必须全局唯一。
- Item source_id 尽量保持为 `items.id`；单个归档内已有冲突或与目标现有 Item 冲突会拒绝。Tag 先看已有同名 Tag 是否可复用；否则优先沿用 Tag 的 `source_id`（没被 Item id 占用时），冲突才分配新 id。
- 导入按文件内容 SHA-256 写 blob，按内容去重；报告中的 `deduped_file_count`、`new_blob_count` 可用于核对。导入包含明确的 `unreferenced_files` 警告（归档里有但没被引用的文件）。
- 一次性导入多个 archive 的常用参数是 `--storage`；`--json` 输出完整 `RepoImportBatchReport`（`archive_count`、`item_count`、`items_by_role`、`tag_count`、`new_tag_count`、`storage_counts` 等）。

### 已经验证过的历史数据

之前做过的本地迁移快照校验：`storage_old` 的 71 个顶层 Root 导成 71 个 archive，导入一个 v3 storage 后是 484 个内容 Item + 36 个 Tag Item、3071 条 item_tags；913 个文件去重成 911 个 blob。旧 ItemID、parent/order、item_tags 顺序和 attributes 已对照过；TagID 因为旧空间冲突经过重映射，旧 `listing`/`steps` 内引用也按映射重写。

## 5. 运行与诊断

- 服务启动日志会打印版本、storage path、`storage format: v3 (SQLite + blobs)`、Items count、Tags count；随后监听 `HTTP_PORT`。
- `getServerStatus` 只给统计：`item_count` 是内容 Item 数（不含 `role='tag'`），`tag_count` 是 Tag Item 数。它不检查完整数据库。
- 代码里 `V3Repository.check_integrity()` 会运行 `PRAGMA foreign_key_check` + `PRAGMA integrity_check`；导入结束后也会跑这些检查。当前没有专门的 HTTP 健康检查接口/独立 integrity CLI。
- 如果启动失败，按以下顺序排查：`.env` 的 `HTTP_PORT`/`STORAGE_PATH` 是否有值；storage 是否已经有 `version.json` 且为 3；SQLite `user_version` 是否是不支持的版本；启动日志中的 schema/迁移错误。不要为了让启动通过而手工删除 schema 表。
- 若要保留当前库作备份：停掉服务，复制**整个** storage 目录（包括 db、`-wal`、`-shm`、`version.json`、`blobs`）；不要只复制一个运行中的 db 文件而漏掉 WAL。项目没有自动备份命令。
- 没有 blob GC，因此删除 Item 后文件可能仍保留；这不会影响数据正确性，但会占用磁盘。不要手动删除被引用 blob。当前也没有 v3 backup/restore 工具；旧 v2 的 clean/backup/update-storage 命令不适用于 v3。

## 6. 不做的操作与边界

- 不能通过 `version.json` 以外的方式“升级” storage；v3 不接受 v2 的 JSON/Pool 目录，必须走 archive 导入。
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
