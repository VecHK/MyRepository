# 运行与数据操作

[返回文档总览](./README.md)

这篇文档面向日常部署与运维：如何配置 `myrepository.yaml`、启停服务、规划多盘 Blob 目录、理解启动时的版本自检、执行冷备份以及排查启动故障。表结构细节见 [data-model.md](./data-model.md)，`.repo.tar` 归档导入导出与跨版本迁移流程见 [migration-and-archive.md](./migration-and-archive.md)。

## 1. 环境与启动命令

运行时要求 **Node.js `>= 26.13.1`**（使用内置 `node:sqlite`，需包含 FTS5 `trigram` 与 `contentless_delete` 支持）以及 `sharp` 原生图像处理依赖。

```bash
npm install
npm run dev-server       # 开发模式：单端口 Hono + Vite HMR，默认监听 44998
npm run build-front      # 仅构建生产前端静态资源到 build/
npm run start-server     # 生产模式：直接启动 Hono 托管 API、Blob 与 build/
npm run start            # 依次执行 build-front 与 start-server
```

离线数据管理 CLI：

```bash
npm run v3:import -- <archive.repo.tar> [...] --storage <storage_dir> [--config <yaml>] [--json]
npm run v3:export-legacy -- <legacy_storage_path> <out_dir> [--filepool <dir>] [--root <id>] [--json]
npm run v3:migrate-blob-layout -- [--config <yaml>] [--json]
```

## 2. YAML 运行配置

服务端与 `v3:*` 数据命令默认读取仓库根目录下的 [myrepository.yaml](../myrepository.yaml)（离线命令可通过 `--config <path>` 指定其他配置文件）：

```yaml
http_port: 44998
storage_path: ./storage
blob_storage_path: ./storage/blobs

# 可选：按用途将高频读取的派生文件分流到独立目录（如 SSD）
# 内置用途 source 不可出现在此映射中
blob_storage_locations:
  thumbnail: /Volumes/SSD/myrepository-thumbnails
  derived: /Volumes/SSD/myrepository-derived
```

配置规则与约束：

- **`http_port`**：`1–65535` 整数。
- **`storage_path`**：SQLite 元数据目录（存放 `version.json` 与 `myrepository.db`），不要求包含 Blob 目录。
- **`blob_storage_path`**：**必填**的默认 Blob 根目录。内置的原始文件用途 `source` 固定写入 `<blob_storage_path>/source/`；未在 `blob_storage_locations` 中单独声明的其他 `purpose` 写入 `<blob_storage_path>/<purpose>/`。
- **`blob_storage_locations`**：可选的 `purpose → 直接根目录` 映射（不再追加 `<purpose>` 子目录名）。`purpose` 名称必须非空且仅含小写字母、数字、`_`、`-`；显式配置 `source` 会被拒绝。
- **相对路径解析**：配置文件内的相对路径统一相对于**该 YAML 文件所在目录**解析为绝对路径。
- **目录创建策略**：启动时会自动创建 `blob_storage_path` 及其 `source/` 子目录，但**不会自动创建 `blob_storage_locations` 中的自定义根目录**——这样当外接盘未挂载时，上传或生成会立即报错而不会静默把文件写进挂载点空目录或回退默认目录。
- **严格校验与 `.env` 边界**：YAML 由严格 Zod schema 校验，未知字段、重复键或缺失必填项都会在打开数据库前报错中止。`.env` 仅用于前端 Vite 构建期变量（`VITE_BASE_PATH`、`VITE_API_PREFIX`、`VITE_BUILD_DESCRIPTION`），服务端运行期不读取环境变量配置。

## 3. Storage v4 与多位置 Blob 物理布局

```text
<storage_path>/
  version.json               # 存储格式版本，当前固定为 4
  myrepository.db            # SQLite 主数据库（PRAGMA user_version = 3）
  myrepository.db-wal        # WAL 预写日志（运行期存在）
  myrepository.db-shm        # WAL 共享内存索引（运行期存在）

<blob_storage_path>/
  source/                    # 原始上传文件与归档导入文件（内置固定位置）
    <id[0:2]>/<id[2:4]>/<id>
  <other_purpose>/           # 未配置自定义 location 的其他用途目录
    <id[0:2]>/<id[2:4]>/<id>

<blob_storage_locations[thumbnail]>/  # 自定义用途根目录（如 SSD 上的 384 封面缩略图）
  <id[0:2]>/<id[2:4]>/<id>

<blob_storage_locations[derived]>/    # 自定义用途根目录（如 generateBookTexture 生成资产）
  <id[0:2]>/<id[2:4]>/<id>
```

关键运维特性：

- **SQLite 连接参数**：每次打开连接固定设置 `PRAGMA foreign_keys = ON`、`PRAGMA journal_mode = WAL`、`PRAGMA busy_timeout = 5000`。
- **读取顺序与无位置表设计**：数据库 `blobs` 表不记录物理路径。`GET/HEAD /blobs/:id` 先检查所有非 `source` 候选根（`blob_storage_locations` 配置值 + `<blob_storage_path>` 下已存在的默认用途子目录），最后检查 `<blob_storage_path>/source/`。
- **自定义目录路径的不可变约束**：一旦某个 `purpose` 已向某个自定义 `location` 写入过文件，就不能直接从 YAML 删除该映射或改指新空目录，否则原有文件会脱离读取候选集而返回 `404`。如需更换磁盘路径，必须先停服、把原目录下的两级哈希分片完整迁移到新目录，再修改 `myrepository.yaml`。
- **启动冲突硬保护**：如果某个 `purpose` 在 `blob_storage_locations` 中配置了自定义路径，同时默认路径 `<blob_storage_path>/<purpose>` 也存在，服务在启动阶段会直接打印两侧路径并报错退出（不提供忽略开关），防止同一用途出现双写分裂。

## 4. 启动时的版本与完整性自检

调用 `programStart()` / `open_v3_storage()` 打开存储目录时按以下顺序检查：

1. **检查 `version.json`（存储目录布局版本）**
   - 目录不存在或为空目录：自动初始化新库，创建 Schema v3 并写入 `version.json = 4`。
   - `version.json == 4`：校验通过，继续打开 SQLite。
   - `version.json == 3`：拒绝启动，提示先执行 `npm run v3:migrate-blob-layout` 将旧 `<storage_path>/blobs/` 分片迁移至 `<blob_storage_path>/source/`。
   - 目录非空但缺少 `version.json`，或为其他未知版本号：直接报错中止（不支持直接打开旧版 v2 的 `item-pool` 目录）。
2. **检查 SQLite `PRAGMA user_version`（数据库表结构版本）**
   - `user_version == 3`：校验 6 张核心表/虚表（`items`、`blobs`、`item_tags`、`item_thumbnails`、`item_texts`、`item_fts`）齐全后就绪。
   - `user_version == 2` 或 `user_version == 1`：在 `BEGIN IMMEDIATE` 事务内自动原地升级至当前 `user_version = 3`（含旧独立 `tags` 表合并或 `items` 角色扩展、`item_texts`/`item_fts` 建表与标题索引回填），通过 `foreign_key_check` 与 `integrity_check` 后提交；失败则完整回滚。
   - `user_version == 0` 且无用户表：建表并设为 `3`；若有未知表或未知版本号则拒绝打开。
3. **打印诊断信息**：启动成功后输出 `storage path`、`storage format: v3 family (storage version 4; SQLite + blobs)` 以及当前 `Items` / `Tags` 数量，开始监听 HTTP 端口。

各版本升级的内部细节与 `.repo.tar` 导入导出流程统一见 [migration-and-archive.md](./migration-and-archive.md)。

## 5. 备份、排障与维护边界

### 5.1 冷备份与恢复建议

当前没有在线热备份 CLI，备份时请遵循以下步骤：

1. **先停止服务进程**（发送 `SIGINT` / `SIGTERM` 让 SQLite 正常关闭并落盘 WAL），避免在写入中途单拷 `.db` 文件而遗漏 `-wal` 数据。
2. 完整复制 `<storage_path>` 目录（含 `version.json`、`myrepository.db` 及可能残留的 `-wal`/`-shm`）。
3. 完整复制 `<blob_storage_path>` 以及 `myrepository.yaml` 中 `blob_storage_locations` 指向的**每一个**外部目录。
4. 在打开涉及 Schema 自动升级（如 `v1/v2 → v3`）或运行 `v3:migrate-blob-layout` 前，务必先保留一份上述完整冷备份——所有迁移均为单向升级，不提供自动降级脚本。

### 5.2 启动失败排查顺序

1. 核对 `myrepository.yaml` 语法、必填字段 `blob_storage_path` 及 `purpose` 命名规则（禁止配置 `source`）。
2. 若报 Blob 目录冲突：核实 `<blob_storage_path>/<purpose>` 与自定义 `location` 的文件归属，合并到目标位置并移除多余目录后再启动。
3. 若报存储版本为 `3`：确认 YAML 的 `blob_storage_path` 已指向期望位置后运行 `npm run v3:migrate-blob-layout`。
4. 若运行期上传或封面生成报目录不存在/权限错误：检查 `blob_storage_locations` 对应的外接盘是否已挂载且可写。
5. **切勿**为绕过报错而手工修改 `version.json`、手工删除 SQLite 触发器/表，或手工清理 `blobs` 目录下的分片文件（当前无引用计数 GC，误删分片会导致关联条目丢失原文件）。

### 5.3 运维与安全边界

- **禁止公网裸奔**：系统按本机单用户设计，无登录鉴权与访问控制，切勿将监听端口直接暴露到不可信公网。
- **孤儿 Blob 暂不自动回收**：删除 Item 或替换贴图不会物理删除底层 SHA-256 文件；这保证了内容共享零误删，但长期积累的无引用分片暂不提供自动 GC 命令。
- **主线程同步查询**：当前 SQLite 运行在 Node 主线程，极端大体量全表 JSON 过滤期间会短暂阻塞同进程并发请求。

## 6. 相关文档

- 归档线格式、导入导出 CLI 与版本迁移全流程：[migration-and-archive.md](./migration-and-archive.md)
- 数据库表结构与约束：[data-model.md](./data-model.md)
- 服务端 HTTP 与存储实现：[backend.md](./backend.md)
- 架构取舍背景：[design.md](./design.md)
