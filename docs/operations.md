# 运行与数据操作

[返回文档总览](./README.md)

这篇文档面向日常部署与运维：如何配置 `myrepository.local.yaml`、启停服务、规划多盘 Blob 目录、理解启动时的版本自检、执行冷备份以及排查启动故障。表结构细节见 [data-model.md](./data-model.md)，`.repo.tar` 归档导入导出与跨版本迁移流程见 [migration-and-archive.md](./migration-and-archive.md)。

## 1. 环境与启动命令

运行时要求 **Node.js `>= 26.13.1`**（使用内置 `node:sqlite`，需包含 FTS5 `trigram` 与 `contentless_delete` 支持）以及 `sharp` 原生图像处理依赖。

在线服务会自动启动并托管一个长期存活的图片 worker 子进程，不需要额外配置或单独启动；主进程根据 `os.availableParallelism()` 自动设置该子进程的 `UV_THREADPOOL_SIZE`。worker 首次启动握手失败会使整个服务启动失败，运行中退出则由主进程自动重启。队列、重试与并发策略见 [backend.md](./backend.md) 第 5 节。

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

服务端与 `v3:*` 数据命令默认读取仓库根目录下的 `myrepository.local.yaml`（本地文件，已被 `.gitignore` 忽略；离线命令也可通过 `--config <path>` 指定其他配置文件）。首次使用先复制带注释的示例 [myrepository.sample.yaml](../myrepository.sample.yaml)：

```bash
cp myrepository.sample.yaml myrepository.local.yaml
```

如果 `myrepository.local.yaml` 不存在，程序会直接报错并提示该路径。配置结构：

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
- **`blob_storage_locations`**：可选的 `purpose → 直接根目录` 映射（不再追加 `<purpose>` 子目录名）。`purpose` 名称必须非空且仅含小写字母、数字、`_`、`-`；显式配置 `source` 会被拒绝；自定义目录必须预先存在、是目录，并且不能和 `blob_storage_path` 或其他自定义根相等或互相包含。
- **相对路径解析**：配置文件内的相对路径统一相对于**该 YAML 文件所在目录**解析为绝对路径。
- **目录创建策略与启动校验**：启动时会自动创建 `blob_storage_path` 及其 `source/` 子目录，但**不会自动创建 `blob_storage_locations` 中的自定义根目录**。每个自定义根必须已存在且是目录，否则在打开数据库之前启动失败并报 `purpose` 和路径；空目录可用，不自动创建、不回退默认目录。
- **严格校验与 `.env` 边界**：YAML 由严格 Zod schema 校验，未知字段、重复键或缺失必填项都会在打开数据库前报错中止。`.env` 仅用于前端 Vite 构建期变量（`VITE_BASE_PATH`、`VITE_API_PREFIX`、`VITE_BUILD_DESCRIPTION`），服务端运行期不读取环境变量配置。

## 3. Storage v4 与多位置 Blob 物理布局

```text
<storage_path>/
  version.json               # 存储格式版本，当前固定为 4
  myrepository.db            # SQLite 主数据库（PRAGMA user_version = 6）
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
- **自定义目录路径的不可变约束**：一旦某个 `purpose` 已向某个自定义 `location` 写入过文件，就不能直接从 YAML 删除该映射或改指新空目录，否则原有文件会脱离读取候选集而返回 `404`。如需更换磁盘路径，必须先停服、把原目录下的两级哈希分片完整迁移到新目录，再修改 `myrepository.local.yaml`。
- **启动冲突硬保护**：如果某个 `purpose` 在 `blob_storage_locations` 中配置了自定义路径，同时默认路径 `<blob_storage_path>/<purpose>` 也存在，服务在启动阶段会直接打印两侧路径并报错退出（不提供忽略开关），防止同一用途出现双写分裂。此外，`blob_storage_path` 与所有自定义 purpose 根之间、以及各自定义根之间不能相等或互相包含；包含关系检查**不包含 `storage_path`**（配置文件默认就可能把 `blob_storage_path` 放在 `storage_path` 下）。

## 4. 启动时的版本与完整性自检

调用 `programStart()` / `open_v3_storage()` 打开存储目录时按以下顺序检查：

1. **检查 `version.json`（存储目录布局版本）**
   - 目录不存在或为空目录：自动初始化新库，创建 Storage v4 与 SQLite Schema v6，并写入 `version.json = 4`。
   - `version.json == 4`：校验通过，继续打开 SQLite。
   - `version.json == 3`：拒绝启动，提示先执行 `npm run v3:migrate-blob-layout` 将旧 `<storage_path>/blobs/` 分片迁移至 `<blob_storage_path>/source/`。
   - 目录非空但缺少 `version.json`，或为其他未知版本号：直接报错中止（不支持直接打开旧版 v2 的 `item-pool` 目录）。
2. **检查 SQLite `PRAGMA user_version`（数据库表结构版本）**
   - `user_version == 6`：校验核心表、全文索引、Blob GC 表和汇总触发器，处理遗留的引用变更。
   - `user_version == 1 / 2 / 3 / 4 / 5`：按版本自动迁移至 v6；低版本会首次构建属性、正文和文件的引用索引，v4 会回填 Blob 统计汇总，v5 会补建 `items_kind` 部分索引。旧库的无引用时间从首次识别时算起。
   - `user_version == 0` 且无用户表：建表并设为 `6`；若有未知表或未知版本号则拒绝打开。
3. **打印诊断信息**：启动成功后输出 `storage path`、`storage format: v3 family (storage version 4; SQLite + blobs)` 以及当前 `Items` / `Tags` 数量，开始监听 HTTP 端口。

存储检查通过后、开始监听前，服务还会启动图片 worker 并等待它以当前并发配置完成握手；首次启动失败会清理资源并退出，不会回退到主进程执行图片转换。

各版本升级的内部细节与 `.repo.tar` 导入导出流程统一见 [migration-and-archive.md](./migration-and-archive.md)。

## 5. 备份、排障与维护边界

### 5.1 冷备份与恢复建议

当前没有在线热备份 CLI，备份时请遵循以下步骤：

1. **先停止服务进程**（发送 `SIGINT` / `SIGTERM` 让 SQLite 正常关闭并落盘 WAL），避免在写入中途单拷 `.db` 文件而遗漏 `-wal` 数据。
2. 完整复制 `<storage_path>` 目录（含 `version.json`、`myrepository.db` 及可能残留的 `-wal`/`-shm`）。
3. 完整复制 `<blob_storage_path>` 以及 `myrepository.local.yaml` 中 `blob_storage_locations` 指向的**每一个**外部目录。
4. 在打开涉及 Schema 自动升级（如 `v3 → v4`）或运行 `v3:migrate-blob-layout` 前，务必先保留一份上述完整冷备份——所有迁移均为单向升级，不提供自动降级脚本。

### 5.2 启动失败排查顺序

1. 核对 `myrepository.local.yaml` 语法、必填字段 `blob_storage_path` 及 `purpose` 命名规则（禁止配置 `source`）。
2. 若报 `blob 存储位置不存在` / `不是目录`：先创建对应自定义目录；若报位置冲突：检查 `blob_storage_path` 与自定义根是否相等或互相包含。
3. 若报 Blob 目录冲突：核实 `<blob_storage_path>/<purpose>` 与自定义 `location` 的文件归属，合并到目标位置并移除多余目录后再启动。
4. 若报存储版本为 `3`：确认 YAML 的 `blob_storage_path` 已指向期望位置后运行 `npm run v3:migrate-blob-layout`。
5. 若运行期上传或封面生成报目录不存在/权限错误：检查 `blob_storage_locations` 对应的外接盘是否已挂载且可写。
6. 若启动日志报图片 worker 退出或接口持续返回 `503`：确认运行用户可创建子进程，且仓库依赖与 TypeScript 加载环境完整；worker 运行中崩溃会按退避自动重启，单个正在处理的任务最多自动重试一次。`429` 表示图片等待队列已满（1024 个），可按响应头 `Retry-After` 稍后重试。两类错误均不表示数据库或 Blob 已被部分写入。
7. 使用首页「Blob 存储」卡片进入 `/blobs-clean` 页面核对引用和清理文件。手工修改版本、触发器和分片目录可能造成索引失效或文件丢失。

### 5.3 运维与安全边界

- **禁止公网裸奔**：系统按本机单用户设计，无登录鉴权与访问控制，切勿将监听端口直接暴露到不可信公网。
- **Blob 清理**：下述流程适用于本库独占的全部存储目录。每个仓库运行一个服务实例，归档导入和目录迁移在停服时执行。

### Blob 扫描与清理

首页「信息展示 → Blob 存储」摘要卡片的大数字是 `blobs` 表的**实时登记容量**（`SUM(blobs.size)` 由数据库触发器增量维护，状态接口读取单行汇总），会随 Blob 登记和 GC 删除立即变化；已登记数量同样实时。物理文件实际大小、文件数、无引用数量及预计可释放空间仍来自最近一次成功扫描，并在卡片上标注为「上次扫描」。点击卡片在分栏内打开 `/blobs-clean` 管理页面。服务不会在启动时补扫，也不会定时自动扫描；扫描只在用户点击「重新扫描」或「重建引用索引」完成后执行，用于核对未登记/缺失/异常文件与生成清理候选。上传、删除或修改引用后可点击「重新扫描」更新物理清单。

登记容量不等于实际磁盘占用：同一内容如果出现在多个 purpose 根目录，登记容量只计一次而物理扫描会计算多份；未登记文件计入物理占用但不计入登记容量；缺失文件则相反。状态接口的 `bytes` 仍表示上次扫描物理文件总大小，`registered_bytes` 才是实时登记容量。

界面中的容量统一按 1024 进制换算，并使用 `KiB`、`MiB`、`GiB`、`TiB` 标注。

- **不定时清理（默认）**：记录无引用起点，由用户手动触发扫描并清理。所有策略均支持随时勾选无引用文件，确认后永久删除。表头全选覆盖当前筛选结果的所有页。
- **7 / 30 / 365 天后清理**：扫描完成时，自动删除到期的无引用文件，包含原图、派生文件及校验通过的未登记分片。生效起点取首次无引用时间和最近策略变更时间中的较晚者。重复保存相同策略沿用原起点，重新引用或上传会撤销旧资格。由于服务不再自动扫描，自动清理也只会在一次手动扫描（「重新扫描」或重建引用索引后的扫描）完成后执行。
- **引用查询**：输入 `$blob_<64 位小写哈希>` 或历史裸哈希，可查看原文件、缩略图、属性、文档中的引用。丢失的资源可按 ID 定位引用者。索引需要校正时使用「重建引用索引」，完成后自动扫描。
- **异常与恢复**：磁盘离线或扫描失败时保留上次快照，暂停物理清理。接回原盘后重新扫描。清理使用各根目录内的 `.myrepository-gc` 暂存区和数据库日志，启动时还原未提交的移动、完成已提交的删除。清理记录按物理文件统计移除的字节数，文件系统实际可用空间还受硬链接和快照影响。
- **主线程同步查询**：当前 SQLite 运行在 Node 主线程，极端大体量全表 JSON 过滤期间会短暂阻塞同进程并发请求；Blob 状态统计已改为读取单行汇总，避免在百万级 Blob 时每次轮询全表聚合。

## 6. 相关文档

- 归档线格式、导入导出 CLI 与版本迁移全流程：[migration-and-archive.md](./migration-and-archive.md)
- 数据库表结构与约束：[data-model.md](./data-model.md)
- 服务端 HTTP 与存储实现：[backend.md](./backend.md)
- 架构取舍背景：[design.md](./design.md)
