# 运行与数据操作

[返回文档总览](./README.md)

这篇文档面向日常部署与运维：如何配置 `myrepository.local.yaml`、启停服务、规划多盘 Blob 目录、理解 Pack 存储第一版与偏好设置、理解启动时的版本自检、执行冷备份以及排查启动故障。表结构细节见 [data-model.md](./data-model.md)，`.repo.tar` 归档导入导出与跨版本迁移流程见 [migration-and-archive.md](./migration-and-archive.md)，Pack 的模块与 Action 契约见 [backend.md](./backend.md)。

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

# 可选：按用途启用 Blob Pack（第一版）；修改后需重启服务
# 未列出、省略或空列表的用途仍写旧独立文件
# blob_pack:
#   purposes:
#     - source
#     - thumbnail
```

配置规则与约束：

- **`http_port`**：`1–65535` 整数。
- **`storage_path`**：SQLite 元数据目录（存放 `version.json` 与 `myrepository.db`），不要求包含 Blob 目录。
- **`blob_storage_path`**：**必填**的默认 Blob 根目录。内置的原始文件用途 `source` 固定写入 `<blob_storage_path>/source/`；未在 `blob_storage_locations` 中单独声明的其他 `purpose` 写入 `<blob_storage_path>/<purpose>/`。
- **`blob_storage_locations`**：可选的 `purpose → 直接根目录` 映射（不再追加 `<purpose>` 子目录名）。`purpose` 名称必须非空且仅含小写字母、数字、`_`、`-`；显式配置 `source` 会被拒绝；自定义目录必须预先存在、是目录，并且不能和 `blob_storage_path` 或其他自定义根相等或互相包含。
- **`blob_pack`**：可选顶层配置，结构为 `{ purposes: string[] }`。严格校验：`blob_pack` 或 `purposes` 出现未知字段、缺失 `purposes`、`purpose` 名称非法或重复都会在启动时拒绝；`purposes` 可为空列表，也可包含 `source`。它只控制所列 purpose 在**之后新增物理副本**时是否可以使用 Pack（还须满足 `/preferences` 中的大小阈值）；未列出、省略或空列表的用途仍写入旧独立文件。`blob_storage_locations` 的映射规则不变，Pack 文件写在该 purpose 根目录的 `.packs/` 下。**修改后必须重启服务生效**。
- **相对路径解析**：配置文件内的相对路径统一相对于**该 YAML 文件所在目录**解析为绝对路径。
- **目录创建策略与启动校验**：启动时会自动创建 `blob_storage_path` 及其 `source/` 子目录，但**不会自动创建 `blob_storage_locations` 中的自定义根目录**。每个自定义根必须已存在且是目录，否则在打开数据库之前启动失败并报 `purpose` 和路径；空目录可用，不自动创建、不回退默认目录。
- **严格校验与 `.env` 边界**：YAML 由严格 Zod schema 校验，未知字段、重复键或缺失必填项都会在打开数据库前报错中止。`.env` 仅用于前端 Vite 构建期变量（`VITE_BASE_PATH`、`VITE_API_PREFIX`、`VITE_BUILD_DESCRIPTION`），服务端运行期不读取环境变量配置。

## 3. Storage v4 与多位置 Blob 物理布局

```text
<storage_path>/
  version.json               # 存储格式版本，当前固定为 4
  myrepository.db            # SQLite 主数据库（PRAGMA user_version = 8）
  myrepository.db-wal        # WAL 预写日志（运行期存在）
  myrepository.db-shm        # WAL 共享内存索引（运行期存在）
  .myrepository-blob-block.json # 活动封锁标记（仅在检测到 Pack 故障时生成；原子写入）

<blob_storage_path>/
  source/                    # 原始上传文件与归档导入文件（内置固定位置）
    <id[0:2]>/<id[2:4]>/<id> # 旧独立文件
    .packs/<pack_id>.pack    # 启用 Pack 的用途创建：固定 512 MiB 的 Pack 文件
  <other_purpose>/           # 未配置自定义 location 的其他用途目录
    <id[0:2]>/<id[2:4]>/<id>
    .packs/<pack_id>.pack

<blob_storage_locations[thumbnail]>/  # 自定义用途根目录（如 SSD 上的 384 封面缩略图）
  <id[0:2]>/<id[2:4]>/<id>
  .packs/<pack_id>.pack

<blob_storage_locations[derived]>/    # 自定义用途根目录（如 generateBookTexture 生成资产）
  <id[0:2]>/<id[2:4]>/<id>
  .packs/<pack_id>.pack
```

关键运维特性：

- **SQLite 连接参数**：每次打开连接固定设置 `PRAGMA foreign_keys = ON`、`PRAGMA journal_mode = WAL`、`PRAGMA busy_timeout = 5000`。
- **读取顺序与无位置表设计**：数据库 `blobs` 表不记录物理路径。读取时由 `BlobService` 统一解析位置：先查找该 Blob ID 的 Pack 条目（`blob_pack_entries` → `blob_packs.purpose` → 对应根目录 `.packs/`），再按“所有非 `source` 候选根（`blob_storage_locations` 配置值 + `<blob_storage_path>` 下已存在的默认用途子目录），最后 `<blob_storage_path>/source/`”的顺序查找旧独立文件。`GET/HEAD /blobs/:id` 仍固定为同一个 URL。
- **`.packs` 目录**：只由 Pack 写入流程创建，位于各 purpose 根目录下；其文件名固定为 `<uuid>.pack`。旧独立文件与 Pack 可以同时存在（例如历史副本、或写入规则变化前后），扫描与校验分别处理。`.packs` 不参与两级哈希分片遍历，改由 Pack 清单单独盘点。
- **自定义目录路径的不可变约束**：一旦某个 `purpose` 已向某个自定义 `location` 写入过文件（包括 `.packs/`），就不能直接从 YAML 删除该映射或改指新空目录，否则原有文件与 Pack 会脱离读取候选集而返回 `404`。如需更换磁盘路径，必须先停服、把原根目录下的哈希分片与 `.packs/` 完整迁移到新目录，再修改 `myrepository.local.yaml`。
- **启动冲突硬保护**：如果某个 `purpose` 在 `blob_storage_locations` 中配置了自定义路径，同时默认路径 `<blob_storage_path>/<purpose>` 也存在，服务在启动阶段会直接打印两侧路径并报错退出（不提供忽略开关），防止同一用途出现双写分裂。此外，`blob_storage_path` 与所有自定义 purpose 根之间、以及各自定义根之间不能相等或互相包含；包含关系检查**不包含 `storage_path`**（配置文件默认就可能把 `blob_storage_path` 放在 `storage_path` 下）。

## 4. Pack 存储（第一版）

Pack 是可选的小 Blob 容器，只影响“尚无任何可读副本”的新内容写入：不会把旧独立文件迁入 Pack，也不会重排已有 Pack 内的存活记录。相关表与字段见 [data-model.md](./data-model.md) 2.7 节。

### 4.1 启用、阈值与全局去重

- **按用途启用**：YAML `blob_pack.purposes` 是唯一总开关（按 purpose 生效），`source` 可列入；未列出、缺省或空列表的 purpose 新写入走旧独立文件。修改后需重启服务。禁用或移除某个 purpose 不影响旧 Pack 的读取、扫描与清理；重新启用后，可继续使用旧 Pack 中已有的可重用段（Pack 的 purpose 归属仍以创建时为准）。
- **大小阈值**：侧边栏主导航的「偏好设置」（`/preferences`，位于「导入/组件展台」下方；生产构建没有「组件展台」，位于「导入」下方）提供全局的「单个 Blob 大小上限」，可选 16、32、64、128、256 MiB，默认 256 MiB。满足 `blob.size <= 阈值`（包含边界）才算通过尺寸条件。阈值保存在服务端 SQLite 的 `preferences` 表（`blob_pack.threshold_mib`），经 `setBlobPackThreshold` 保存后对后续写入立即生效，无需重启；不迁移、不重写、不删除已有数据。页面上的「启用 Pack 的用途」来自 YAML，只读显示；Pack 文件大小固定 512 MiB 也只读显示。
- **何时进入 Pack**：只有同时满足「purpose 在 `blob_pack.purposes` 中」「大小不超过阈值」「单条记录（64 字节记录头 + payload）能装入 Pack 数据区」的新内容，才会尝试分配 Pack 记录；否则走旧独立文件。修改阈值只影响之后新增的物理副本。
- **全局去重优先**：无论 purpose 是否启用、阈值是多少、请求的 purpose 是什么，只要该内容已有任意可读副本（旧独立文件或任一 Pack 条目），就直接复用既有 Blob 元数据（若只有可读文件而缺少 `blobs` 行，则补登记元数据），不产生新物理副本；`purpose` 只在完全没有副本时决定新副本落在哪个根（Pack 的 purpose 或旧文件目录）。同一 Blob ID 的并发上传由进程内 single-flight 串行，同一内容只会提交一份新物理副本。空文件仍拒绝上传。
- **归档导入**：`v3:import` 读取 YAML 的 `blob_pack`，新增的 `source` 内容同样按上述规则落点；新增 Blob 行的 `create_date` 取导入时间（`now` 选项，CLI 使用任务开始时间；追加到已有库时沿用目标库阈值），已有副本复用原行。

### 4.2 文件格式、目录布局与状态表

- **路径与大小**：每个 Pack 属于一个 purpose（记录在 `blob_packs.purpose`），路径固定为 `<purpose 根>/.packs/<pack_id>.pack`，`<pack_id>` 为 UUID。文件大小固定为 512 MiB（536,870,912 字节）。创建时逻辑大小即 512 MiB；Linux 上 best-effort 调用 `fallocate` 预留空间，其他平台或文件系统不支持时回退为稀疏文件（逻辑大小仍为 512 MiB，实际磁盘占用可能更小）。
- **二进制布局**：文件头固定 4096 字节，含魔数 `MRPACK01`、格式版本、头长度、16 字节 UUID、声明的文件大小（512 MiB）与 CRC32C。每条记录由 64 字节记录头（魔数 `MREC`、版本、头长度、32 字节 Blob ID、payload 长度、记录长度、保留字段、CRC32C）后紧跟原样 payload 组成，不压缩、不加密。没有 Footer、没有记录级存活标记、没有 Pack 内索引。
- **数据库布局是唯一真相**：记录位置与存活状态只由数据库表决定。数据区 `[4096, 512 MiB)` 必须始终被存活记录、待回收段与可重用段完整覆盖，且无空洞、无重叠。不得从文件头开始连续扫描记录来判断活跃记录；损坏的 Pack 头或记录头也不能改变数据库记录的存活状态。`PackStore` 的轻量盘点与深度校验都按数据库布局导航；布局无法覆盖完整文件时触发 Blob 存储封锁，不进行深度内容校验。
- **状态表**：
  - `preferences`：运行时偏好键值（严格单值），当前保存 `blob_pack.threshold_mib`。
  - `blob_packs`：Pack 元数据（UUID 主键、所属 `purpose`、格式版本、固定大小 512 MiB、创建时间）；`purpose` 只存在于 Pack 上，不在可重用段上。
  - `blob_pack_entries`：存活记录（所属 Pack、Blob ID、记录偏移、记录长度、payload 偏移与长度、创建时间）；记录偏移 ≥ 4096，`payload_offset = record_offset + 64`，记录长度 = payload 长度 + 64。
  - `blob_pack_available_segments`：可重用段（Pack、偏移、长度）；创建 Pack 时立即把整段数据区 `[4096, 512 MiB)` 登记为一条可重用段。
  - `blob_pack_retired_segments`：待回收段（`location_id` 对应已删除记录的原编号、Pack、偏移、长度）；仅在该记录仍有读取租约时存在，最后一个读取结束后归还并可重用。
  - `blob_pack_check_state`：单行深度校验状态，保存 `checked_at`、`packs`、`files`、`bytes`、`issues`、`error` 与 `report`（JSON 数组，最多保留前 200 条问题）。
  - `blob_integrity_incidents`：校验发现的静默内容不符记录（Pack 头/记录头 CRC、payload SHA-256、旧独立文件 SHA-256）；缺失、截断、不可读、布局与元数据不一致不写入该表。每条含检测/解决时间、类型、来源、Pack/Blob ID、路径、消息与细节；成功深度校验把对应记录标记为已解决，历史保留。
  - `blob_pack_gc_files`、`blob_pack_gc_entries` 与视图 `blob_gc_locations`：最近一次轻量扫描的 Pack 文件清单、Pack 条目清单，以及合并旧独立文件与 Pack 条目的清理候选位置视图。
- **空 Pack 与释放**：空 Pack 合法且保留。创建 Pack 时整段数据区都是可重用段；即使其中全部内容被清理，第一版也**不会自动删除空 Pack**，文件保留到后续同 purpose 写入复用。只有删除旧独立文件才会直接释放磁盘空间；清理 Pack 条目只是把空间转为 Pack 内可重用段。

### 4.3 写入分配、提交与失败语义

- **按 purpose 分配**：在该 purpose 的 Pack 可重用段（`blob_pack_available_segments` 经 `blob_packs.purpose` 关联）中查找长度足够容纳本次记录（记录头 + payload）的段，按 Pack 创建时间、Pack ID、段偏移排序取首个；取得该 Pack 的物理写入互斥锁后重新核对段仍满足条件，再写入记录头与 payload。
- **写入前结构校验**：选定 Pack 并持有其互斥锁后，先检查文件存在、可读、大小恰为 512 MiB、Pack 头/CRC，以及存活记录、待回收段、可重用段是否连续覆盖整个数据区；随后才修改文件。读取具体记录时同样检查 Pack 头与目标记录头/CRC、Blob ID、长度和范围，但不逐次重算 payload 哈希。上述检查失败、Pack I/O 失败或读取中途截断都会触发全局封锁，不创建替代 Pack、不回退旧文件。
- **无可用段时新建 Pack**：先创建 `<purpose 根>/.packs/<uuid>.pack`，把逻辑大小设为 512 MiB、写入文件头并 `fsync`，关闭文件后 `fsync` `.packs` 目录，然后在数据库事务中登记 `blob_packs` 与整段可重用区；之后回到通用分配流程。新建的空 Pack 可立即被本次写入复用。同一 purpose 的“无可用段 → 建包”决策由进程内互斥串行化并在锁内二次检查，多个不同内容并发首次写入会共用同一个新 Pack，而不是各自生成空 Pack。
- **提交顺序**：数据写入并 `fsync` 完成后，才在一个数据库事务中删除或切分所用的可重用段、插入 `blob_pack_entries`，并登记/更新 `blobs` 元数据与 GC 引用状态。因此数据库记录不会指向尚未落盘的数据。同一 Blob ID 同一时间只允许一个写入流程（single-flight），并发相同内容只会提交一份新物理副本。文件源写入最多复制申报的 payload 长度，并在提交前额外探测尾字节、复算 SHA-256 与 Blob ID 比对；源文件在等待锁期间增长或改写会直接失败，不会越过分配段或提交与 Blob ID 不符的内容。
- **失败语义**：Pack 路径一旦选定，写入 I/O 失败直接向上报错，**不会自动回退**到旧独立文件；只有原本就不满足 Pack 条件（purpose 未启用、超过阈值、记录放不进 Pack）才走旧独立文件。已登记 Pack 缺失、截断、不可读、结构或内容异常不是普通请求错误，而是持久全局封锁：当前请求失败，后续除 `getStatus` 外均被拒绝，必须修复 Pack 后通过封锁页跳过或重启。新建的 Pack 与已有 Pack 在写入失败后保留，不自动删除。`PackStore` 为每个 Pack 维护物理写入/校验互斥锁，不同 Pack 之间互不阻塞。
- **读取互斥**：普通读取不获取该写锁，只按记录获取读取租约，因此校验或写入某个 Pack 时不会阻塞正常读取（见 4.4）。

### 4.4 读取保护、清理与空 Pack

- **统一读取句柄**：`GET/HEAD /blobs/:id`、缩略图与书封生成、`exists` 与去重都通过 `BlobService` 访问。存在 Pack 条目时先校验该 Pack 文件/头及目标记录头（读取阶段还校验目标记录范围与 CRC）；任一失败立即全局封锁，不返回 404 也不回退旧独立文件或其它 Pack。只有没有 Pack 条目（或条目已被并发 GC 正常删除）时才尝试旧独立文件。Range 请求对 Pack 记录映射为 `payload_offset + start` 到 `payload_offset + end` 后流式读取；流中 I/O 错误或实际读取长度不足同样封锁。
- **读取租约**：打开 Pack 记录时按具体记录位置（`blob_pack_entries.id`）取得读取租约；HTTP 读取持有到响应流结束（`HEAD` 在返回时释放），缩略图/书封等内部读取在把 Pack payload 读成 Buffer 后释放，Worker 随后使用已读出的 Buffer、不再依赖 Pack。清理逻辑删除记录时，如果该位置仍有读取租约，记录转为 `blob_pack_retired_segments`，最后一个读取结束后才回到 `blob_pack_available_segments`，并与相邻空闲段合并。
- **重启恢复**：读取租约只存在于进程内存。服务启动时 `BlobService` 会执行 `PackStore.recover()`，清除旧租约对应的待回收状态，把所有 `blob_pack_retired_segments` 恢复为可重用段并合并相邻空闲段。
- **清理差异**：Pack 条目清理不重读 payload，也不校验整个 Pack 内容；在目标 Pack 的互斥锁与数据库事务中复查引用后删除记录并归还空间（若有读取则进入待回收）。旧独立文件保留原有流程：删除前校验哈希，用 `.myrepository-gc` 暂存区与数据库日志实现中断恢复。只有旧独立文件清理会直接减少物理文件、释放磁盘。
- **GC 与不可读副本**：清理前校验涉及 Pack 的存在性、大小、头、记录头与完整布局；发现已登记 Pack 故障时会封锁并中止清理，不再把它当作“可跳过”副本。对旧独立文件，GC 区分“物理位置是否存在”和“是否存在可读副本”：前者用于决定是否保留 `blobs` 登记和 `blob_unreferenced`，因此存在但不可读的 loose 文件不会导致元数据被删；后者仍用于最后可读副本保护。扫描遇到不可读的未登记 loose 文件时记录单文件 issue，不再让整次扫描崩溃。
- **缩略图与书封**：源 Blob 在 Pack 中时，主进程把该 Blob 的 payload 从 Pack 读取为 Buffer 后传给图片服务，不写临时文件。图片 Worker 仍是独立进程，IPC 使用 advanced 序列化，源可以是旧独立文件路径或 Buffer；worker 不直接访问数据库或 Blob，也不写 Blob。
- **不要手工删除 Pack 文件**：第一版没有删除空 Pack 或整包释放空间的接口/维护任务。手工删除已登记 `.packs/<uuid>.pack` 会使读取/写入/诊断立即触发全局封锁（而非只是报告）；必须按冷备份流程成组恢复。封锁标记只表示当前活动封锁，修复 Pack 后可在 Web 封锁页显式跳过；已记录的静默损坏 Pack 在跳过后的下一次访问仍会立即重新封锁，直到通过完整深度校验。

### 4.5 备份、恢复与第一版边界

- **必须成组备份/恢复**：Pack 与 SQLite 必须作为一个整体处理。数据库布局是唯一索引，单靠 `.packs` 文件无法重建 Blob 活跃索引、记录归属或 Item 引用；冷备份时每个 Blob 根都必须包含其 `.packs/` 目录（见 6.1）。
- **损坏影响**：没有副本、纠删码或自动修复。一个 Pack 文件损坏会影响其中全部 Blob；检测到后服务立即封锁并保留故障详情的持久标记。若 Pack 文件缺失、大小异常或不可读，即使同一 Blob 另有旧独立文件或其它 Pack 副本，读取、去重和写入仍会封锁，不回退；恢复后才可按组备份流程继续。Pack 内容的静默损坏不会在普通读取中逐次重算，需由深度校验发现；深度校验发现后会写入静默损坏记录并封锁，修复后再次成功深度校验方可解除已知损坏 Pack 的隔离。
- **第一版不做**：旧独立文件迁入 Pack、碎片整理或搬迁存活记录、自动删除空 Pack、副本/自动修复、自动扫描/自动校验、多实例、压缩/加密、安全擦除。

## 5. 启动时的版本与完整性自检

调用 `programStart()` / `open_v3_storage()` 打开存储目录时按以下顺序检查：

1. **检查 `version.json`（存储目录布局版本）**
   - 目录不存在或为空目录：自动初始化新库，创建 Storage v4 与 SQLite Schema v8，并写入 `version.json = 4`。
   - `version.json == 4`：校验通过，继续打开 SQLite；若 `myrepository.db` 缺失、不是普通文件、为空或未初始化（`user_version = 0`），直接报错中止，不会按新存储建立空库覆盖 Blob/Pack 的元数据。`v3:migrate-blob-layout` 同样在数据库缺失时拒绝迁移并把 `version.json` 保持在 3。
   - `version.json == 3`：拒绝启动，提示先执行 `npm run v3:migrate-blob-layout` 将旧 `<storage_path>/blobs/` 分片迁移至 `<blob_storage_path>/source/`。
   - 目录非空但缺少 `version.json`，或为其他未知版本号：直接报错中止（不支持直接打开旧版 v2 的 `item-pool` 目录）。
2. **检查 SQLite `PRAGMA user_version`（数据库表结构版本）**
   - `user_version == 8`：校验核心表、全文索引、Blob GC 表、Pack 表/偏好/校验状态、静默损坏记录表与汇总触发器，处理遗留的引用变更。
   - `user_version == 1 / 2 / 3 / 4 / 5 / 6`：按版本自动迁移至 v8；低版本会首次构建属性、正文和文件的引用索引，v4 会回填 Blob 统计汇总，v5 会补建 `items_kind` 部分索引，v6 会新增 `preferences`、Pack 元数据/段/校验状态表、Pack GC 快照表与 `blob_gc_locations` 视图，v7 会新增 `blob_integrity_incidents` 静默损坏记录表与索引。旧独立 Blob 文件与数据不迁移、不改写。旧库的无引用时间从首次识别时算起。
   - `user_version == 7`：自动迁移至 v8，创建静默损坏记录表，不清洗或改写现有 Blob/Pack 数据。
   - `user_version == 0` 且无用户表：建表并设为 `8`；若有未知表或未知版本号则拒绝打开。
   - **旧版本程序不要打开新库**：`user_version == 8` 的数据库不受旧版程序支持（会被以不支持的 schema 版本拒绝）；升级前先做完整冷备份，升级后不要回退到旧程序。
3. **打印诊断信息**：启动成功后输出 `storage path`、`storage format: v3 family (storage version 4; SQLite + blobs)` 以及当前 `Items` / `Tags` 数量，开始监听 HTTP 端口。

存储检查通过后、开始监听前，服务还会启动图片 worker 并等待它以当前并发配置完成握手；首次启动失败会清理资源并退出，不会回退到主进程执行图片转换。若 `<storage_path>/.myrepository-blob-block.json` 存在，服务仍启动 HTTP 与图片 worker 以提供静态页面和 `getStatus`，但跳过 GC 启动/恢复，并在终端打印封锁详情；此时只有 `getStatus` 与 Web 封锁页可用。Web 进入正常界面前会调用 `getStatus` 并显示封锁页，“跳过本次封锁并进入”会删除活动封锁标记但保留静默损坏记录；再次访问仍损坏的 Pack 会立即重新封锁，已确认静默损坏的 Pack 还需成功完成一次深度校验才会解除隔离。

各版本升级的内部细节与 `.repo.tar` 导入导出流程统一见 [migration-and-archive.md](./migration-and-archive.md)。

## 6. 备份、排障与维护边界

### 6.1 冷备份与恢复建议

当前没有在线热备份 CLI，备份时请遵循以下步骤：

1. **先停止服务进程**（发送 `SIGINT` / `SIGTERM` 让 SQLite 正常关闭并落盘 WAL），避免在写入中途单拷 `.db` 文件而遗漏 `-wal` 数据。
2. 完整复制 `<storage_path>` 目录（含 `version.json`、`myrepository.db` 及可能残留的 `-wal`/`-shm`）。
3. 完整复制 `<blob_storage_path>` 以及 `myrepository.local.yaml` 中 `blob_storage_locations` 指向的**每一个**外部目录；每个根目录都必须包含其 `.packs/` 目录（若存在）。**Pack 文件与 SQLite 必须成组备份、成组恢复**：单独恢复 Pack 或单独恢复数据库都会造成记录/文件不一致（缺失 Pack、未登记 Pack 或读取不到 Blob），且 `.packs/` 文件不能替代数据库重建活跃索引。
4. 同时保留 `myrepository.local.yaml`，以恢复 `blob_storage_locations` 与 `blob_pack` 等配置。
5. 在打开涉及 Schema 自动升级（如 `v3 → v4`、`v6 → v7`）或运行 `v3:migrate-blob-layout` 前，务必先保留一份上述完整冷备份——所有迁移均为单向升级，不提供自动降级脚本。

### 6.2 启动失败与 Pack 异常排查顺序

1. 核对 `myrepository.local.yaml` 语法、必填字段 `blob_storage_path`、`purpose` 命名规则（禁止在 `blob_storage_locations` 中配置 `source`）以及 `blob_pack.purposes` 是否合法、无重复。
2. 若报 `blob 存储位置不存在` / `不是目录`：先创建对应自定义目录；若报位置冲突：检查 `blob_storage_path` 与自定义根是否相等或互相包含。
3. 若报 Blob 目录冲突：核实 `<blob_storage_path>/<purpose>` 与自定义 `location` 的文件归属，合并到目标位置并移除多余目录后再启动。
4. 若报存储版本为 `3`：确认 YAML 的 `blob_storage_path` 已指向期望位置后运行 `npm run v3:migrate-blob-layout`。
5. 若运行期上传或封面生成报目录不存在/权限错误：检查 `blob_storage_locations` 对应的外接盘是否已挂载且可写；若 Pack 写入报 I/O 错误，检查磁盘空间、挂载与权限。Pack 写入失败不会自动回退旧独立文件；如果封锁已触发，后续请求只会拿到 `getStatus`，需修复 Pack 后通过 Web 封锁页跳过。不要为了绕过封锁直接把用途从 `blob_pack.purposes` 移除：已有损坏 Pack 仍会因读取/校验被触发，必须先恢复或隔离数据。
6. 若启动日志报图片 worker 退出或接口持续返回 `503`：确认运行用户可创建子进程，且仓库依赖与 TypeScript 加载环境完整；worker 运行中崩溃会按退避自动重启，单个正在处理的任务最多自动重试一次。`429` 表示图片等待队列已满（1024 个），可按响应头 `Retry-After` 稍后重试。两类错误均不表示数据库或 Blob 已被部分写入。
7. 使用首页「Blob 存储」卡片进入 `/blobs-clean` 页面核对引用和清理文件。手工修改版本、触发器和分片目录可能造成索引失效或文件丢失。
8. 若读取、写入、扫描或「深度校验」触发 Blob 存储封锁：查看终端日志或 `getStatus`/Web 封锁页的故障字段，确认对应 purpose 根目录（含 `.packs/`）是否完整挂载/复制且权限正确。未登记 `.pack` 不会被自动删除，也不会单独触发封锁；已登记 Pack 的缺失、截断、不可读、头/记录头/布局/内容异常会封锁且不回退。第一版不修复、不搬移记录，需从成组冷备份恢复 Pack 与 SQLite；修复后通过封锁页“跳过”并视需要重启，若涉及静默内容损坏还需成功完成一次深度校验。
9. 若程序提示不支持的 SQLite schema 版本，或旧程序无法打开新库：新库为 `user_version = 8`（Storage `version.json` 仍为 `4`），请使用当前版本程序；升级前先冷备，不要用旧版程序写入新库。
10. 若重启后仍显示封锁：检查 `<storage_path>/.myrepository-blob-block.json` 是否因故障尚未清除。可在 Web 封锁页点击“跳过本次封锁并进入”；该操作只解除活动封锁，不删除 `blob_integrity_incidents` 中未解决的记录。若访问某个 Pack 后立刻再次封锁，说明它仍是已知损坏 Pack，需修复后再运行深度校验。

### 6.3 运维与安全边界

- **禁止公网裸奔**：系统按本机单用户设计，无登录鉴权与访问控制，切勿将监听端口直接暴露到不可信公网。
- **Blob 清理**：下述流程适用于本库独占的全部存储目录。每个仓库运行一个服务实例，归档导入和目录迁移在停服时执行。
- **Pack 第一版边界**：不支持删除 Pack 文件、旧文件迁入 Pack、碎片整理、自动删除空 Pack、副本/自动修复、自动扫描/深度校验、多实例、压缩/加密与安全擦除。详见 4.5。

### 6.4 Blob 扫描、深度校验与清理

首页「信息展示 → Blob 存储」摘要卡片的大数字是 `blobs` 表的**实时登记容量**（`SUM(blobs.size)` 由数据库触发器增量维护，状态接口读取单行汇总），会随 Blob 登记和 GC 删除立即变化；已登记数量同样实时。页面状态经轮询刷新（空闲时 60 秒，维护任务期间 1.5 秒），写操作后不会主动推送。物理文件合计大小（Pack 按整文件逻辑大小计，不等于真实磁盘占用）、文件数、无引用数量及「可回收」空间来自最近一次成功扫描，并在卡片上标注为「上次扫描」。点击卡片在分栏内打开 `/blobs-clean` 管理页面。服务不会在启动时补扫，也不会定时自动扫描；轻量扫描只在用户点击「重新扫描」或「重建引用索引」完成后执行，用于核对未登记/缺失/异常位置与生成清理候选。上传、删除或修改引用后可点击「重新扫描」更新物理清单。

**统计口径**

- 登记容量与数量来自 `blobs`（每条 Blob 只计一次，实时）；物理文件数与大小来自最近一次扫描快照，包含旧独立文件与 Pack 文件。
- 每个 Pack 文件按**一个物理文件**、以其文件大小（正常固定 512 MiB；异常时按实际 `stat` 大小）计入，不按 Pack 内记录数或存活 payload 累计。未登记 Pack 文件也会计入物理文件数/大小并标记异常。因此物理占用可能远大于登记容量：同一内容的多个历史副本、未登记文件、以及 Pack 中尚未使用的空间都会反映在物理统计中，而登记容量只按 Blob 计一次。
- 无引用项的「可回收」字节：旧独立文件按文件大小计；Pack 条目按 payload 长度计（不含 64 字节记录头）。**Pack 条目可回收字节只是 Pack 内可重用空间，不代表磁盘立即释放**；清理后 Pack 文件不会缩小，空 Pack 也不会自动删除，只有清理旧独立文件才直接释放磁盘。首页、清理确认、清理记录与提示文案统一使用「可回收」，不承诺清理 Pack 条目立即释放对应磁盘。
- 异常数量包含旧独立文件异常、未登记 Pack 文件异常与 Pack 条目异常（Blob 未登记、大小异常等）；已登记 Pack 的结构/头/记录/内容故障会触发全局封锁并中止扫描，不生成新的普通异常快照行。异常页签同时展示未登记 Pack 文件级异常行（没有 Blob ID 与清理候选），使页签计数与列表一致。

**轻量扫描与清单**

- 轻量扫描遍历所有 Blob 根的两级哈希分片（旧独立文件；已登记文件只读元数据，不读 payload；未登记且未在使用中的旧独立文件会计算 SHA-256 校验），并单独盘点所有根下的 `.packs/`：对已登记 Pack 检查文件是否存在、大小、4096 字节文件头及 CRC 与数据库段布局能否完整覆盖文件；这些检查失败（除未登记的额外 Pack 文件）会触发全局封锁并中止扫描，保留上次成功快照。对 `.packs/` 下符合 `<uuid>.pack` 但未登记的 Pack 记为「未登记 Pack」。轻量扫描不读取已登记 payload，不重读整段 Pack。
- 清理候选按物理位置生成：旧独立文件一行、Pack 条目一行；同一 Blob 可同时在多个位置存在（包括旧独立文件与 Pack）。Pack 条目携带所属 Pack、记录编号、payload 大小与含 64 字节记录头的记录长度，参与候选、筛选、清理与引用位置展示。
- Pack 文件按 Pack ID 在 `.packs/` 下审计；未登记 Pack 文件只在异常列表中报告，第一版**不会自动删除未登记文件**。已登记 Pack 的缺失、截断、不可读、头/记录头或布局异常会在扫描后段触发封锁并中止，不会发布成普通异常行。未登记 Pack 的文件级异常在异常列表中单独成行（`kind = pack-file`，携带 Pack ID、登记状态与实际文件大小，但无 Blob ID 与可清理位置）。无法从 Pack 恢复数据库缺失的活跃索引：Pack 只有记录头与 payload，没有 Item/Blob 归属关系或 Pack 内索引，数据库布局与 `blobs`/`items` 才是活跃事实源。
- 清理：旧独立文件保持原有流程（清理前校验哈希；以 `.myrepository-gc` 暂存区与数据库日志实现中断恢复）；Pack 条目清理不重读 payload，但会在目标 Pack 锁下先做结构校验，在数据库事务内复查引用、删除记录并归还可重用空间；若仍有读取租约则进入待回收段，最后一个读取结束后才可重用（见 4.4）。清理涉及的已登记 Pack 不健康时立即触发封锁并中止。

**深度校验（独立手动）**

页面工具栏「深度校验」对应 Action `verifyBlobPacks`，是**独立于轻量扫描的手动任务**，不会随扫描执行，也不会自动或定时执行。最近一次结果保存在 `blob_pack_check_state`，由 `getBlobGcStatus().pack_check` 返回，字段为 `checked_at`、`packs`、`files`、`bytes`、`issues`、`error`、`report`（`packs` 为已登记 Pack 总数，`files`/`bytes` 为本次实际打开的已登记 Pack 与旧独立文件数及读取字节数，界面显示为“已打开文件”；未登记 Pack 文件只进报告、不计入这两个数；`issues` 为问题总数，`report` 最多保留前 200 条，界面会提示截断）。它：

- 检查全部已登记 Pack 的全部存活记录：每个 Pack 从文件头开始、按数据库布局顺序读取一次；使用固定 4 MiB 缓冲与增量 SHA-256，不把 512 MiB 整包读入内存；按数据库布局导航，不信任损坏的记录头来判断存活；空闲区与待回收区也会顺序读过，但不校验残留内容；空 Pack 只检查文件头与文件大小，不读满。因此只要 Pack 含任一存活记录，实际就会整文件顺序读取约 512 MiB。发现已登记 Pack 的缺失、截断、不可读、头/记录头/布局/内容异常时，立即触发全局封锁并中止诊断，不再继续其它 Pack。
- 同时检查全部现有旧独立文件：逐个流式计算 SHA-256（文件之间仍分别打开读取），检查 `.packs/` 下的未登记 Pack 文件，并核对 `blobs` 中仅以旧独立文件为唯一物理副本的记录是否实际存在（候选集合在深度校验开始时快照，校验期间新登记的 Blob 不会被误报缺失）。旧独立文件哈希不符写入 `blob_integrity_incidents`、进入 `pack_check.report`，但不触发全局封锁；未登记 Pack、旧独立文件缺失等仍只报告。
- 报告 Pack 头异常、记录头异常、记录头与数据库不一致、payload 的 SHA-256 与 Blob ID 不一致、登记大小不一致、Blob 元数据缺失、Pack 文件缺失、布局异常、旧独立文件哈希不一致、旧独立文件缺失、未登记 Pack 文件等；**不修复、不删除、不触发清理**。其中已登记 Pack 的结构/内容故障会先持久化封锁并中止，静默内容不符留在 `blob_integrity_incidents`；任务结果仍保留已完成统计与 `pack_check.error`。
- 与其它维护任务（扫描、重建引用索引、清理）互斥，共享「一次只运行一个维护任务」的约束；校验期间只暂停目标 Pack 的物理写入（逐 Pack 互斥锁），不阻塞正常读取。成功校验一个 Pack 后，会把该 Pack 尚未解决的静默损坏记录标为已解决并移除其已知损坏身份；发现 Pack 故障则立即封锁并中止，后续正常请求被拒绝。深度校验失败不会把最近一次成功轻量扫描的 `blob_gc_state.error` 置位；封锁状态会阻止后续访问与清理，直到修复并通过 Web 封锁页跳过。深度校验本身不更新轻量扫描快照。

**清理策略、引用与恢复**

- **不定时清理（默认）**：记录无引用起点，由用户手动触发扫描并清理。所有策略均支持随时勾选无引用项，确认后永久移除。表头全选覆盖当前筛选结果的所有页。
- **7 / 30 / 365 天后清理**：扫描完成时，自动清理到期的无引用项，包含旧独立文件、Pack 条目以及校验通过的未登记旧独立分片。生效起点取首次无引用时间和最近策略变更时间中的较晚者。重复保存相同策略沿用原起点，重新引用或上传会撤销旧资格。由于服务不再自动扫描，自动清理也只会在一次手动扫描（「重新扫描」或重建引用索引后的扫描）完成后执行。
- **引用查询**：输入 `$blob_<64 位小写哈希>` 或历史裸哈希，可查看原文件、缩略图、属性、文档中的引用；最近盘点位置同时覆盖旧独立文件与 Pack 所在 purpose。丢失的资源可按 ID 定位引用者。索引需要校正时使用「重建引用索引」，完成后自动扫描。
- **异常与恢复**：磁盘离线、目标根目录身份变化（例如外接盘未挂载但挂载点目录仍存在、同路径目录被删除重建或换卷）或扫描失败时保留上次快照，暂停物理清理。接回原盘后重新扫描。旧独立文件清理使用各根目录内的 `.myrepository-gc` 暂存区和数据库日志，启动时还原未提交的移动、完成已提交的删除（已提交删除的暂存内容不再要求哈希一致）；Pack 的读取租约在重启时清空，待回收段恢复为可重用段。清理记录按「项」统计 removed / skipped / failed，`bytes` 为可回收字节（旧独立文件为文件大小，Pack 条目为 payload 大小），不等同于磁盘立即释放量；文件系统实际可用空间还受硬链接、稀疏文件、`fallocate` 预留与快照影响。已登记 Pack 的结构/内容故障会持久封锁整个 Blob API；修复后通过 Web 封锁页跳过，静默内容损坏需深度校验通过后才解除对应 Pack 的已知损坏隔离。
- **主线程同步查询**：当前 SQLite 运行在 Node 主线程，极端大体量全表 JSON 过滤期间会短暂阻塞同进程并发请求；Blob 状态统计已改为读取单行汇总，避免在百万级 Blob 时每次轮询全表聚合。

## 7. 相关文档

- 归档线格式、导入导出 CLI 与版本迁移全流程：[migration-and-archive.md](./migration-and-archive.md)
- 数据库表结构与约束（含 Pack 表、偏好与 GC 视图）：[data-model.md](./data-model.md)
- 服务端 HTTP、Blob 读取/写入与存储实现：[backend.md](./backend.md)
- 架构取舍背景：[design.md](./design.md)
