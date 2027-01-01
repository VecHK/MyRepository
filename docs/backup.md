# 全量备份、校验与离线恢复

全量备份用于恢复**整个资料库**，不是用于跨库合并的 `.repo.tar`。SQLite 保存 Pack 活跃记录的唯一索引；切勿把不同时间的数据库、独立 Blob 或 Pack 混用。

## 选择备份方式

**升级前用冷备份。** 先停止服务、导入、迁移等所有写入程序，确认所有卷已挂载。显式指定源 YAML 和不存在的输出目录。输出必须独立于源存储和所有 Blob 根，不能是其子目录或祖先。

```sh
npm run v3:backup -- create --config ./myrepository.local.yaml --out /backup/library-2027-01-02
```

冷备份获取资料库及 Blob 根的独占锁，通过只读 SQLite 连接调用备份 API，包含已提交但尚在 WAL 中的数据，不会初始化空库，也不会执行 schema 升级。支持 Storage v4 和迁移前的 Storage v3（旧版只使用 `<storage_path>/blobs` 下的散列分片）。不要为解除占用而删除锁文件。

**运行中用在线备份。** 在服务所在机器上指定实际 HTTP 端口：

```sh
npm run v3:backup -- online --port 44998
```

服务固定写入 `<storage_path>.backup`，例如 `/data/library.backup`。已有同名目录时拒绝写入；先把上次完整备份移到独立介质并校验。CLI 使用 `127.0.0.1` 的专用 `POST /backup`，不接受输出路径、覆盖选项或请求体。服务只接受带专用请求头的本机调用，拒绝浏览器 Origin 和转发来源；请勿通过反向代理开放这个端点。本机访问限制不是用户认证。

在线备份不是无停写热备。批量锁、GC、深度校验、Pack 维护或其他备份进行中时不能启动。服务先暂停接收新写入，等待已接收的上传、修改等操作完成，再创建并核验快照；完成或失败后恢复写入。此时写操作及可能产生写入的查询返回 HTTP 423。状态、标签、正文、Blob 下载等只读请求仍可用；按 ID 读取 Item 只使用缓存的封面，不生成新缩略图。不要在此期间手动改动源文件。CLI 断开不表示服务端任务已取消。

## 校验

```sh
npm run v3:backup -- verify --backup /backup/library-2027-01-02
```

备份生成后先在同一文件系统的临时目录中校验，成功才改名发布。复制到其他介质后应再校验一次。命令成功输出 JSON 摘要，失败退出码非零。保留完整目录：

- `manifest.json`、`manifest.sha256` 和可能的 `manifest.<序号>.json` 分片：格式、时间、Storage/schema 版本、目录、各文件长度和 SHA-256。
- `storage/`：独立 SQLite 快照、`version.json`、存在时的 Blob 封锁标记、默认 Blob 根和自定义位置的内容（含 `.packs/`、GC 暂存及恢复所需文件）。不复制 `LOCK`、SQLite 的 WAL/SHM 或运行中的文件句柄。
- `source-config.json` 是源端生效配置，包含原绝对路径；`myrepository.local.yaml` 是按备份布局生成的配置，`RESTORE.txt` 记录恢复步骤。不要直接从备份目录启动服务。

校验检查清单、缺失或额外的文件、独立 Blob 内容与散列名、已登记 Blob 的可用副本、Pack 布局/头/活跃记录及内容、SQLite 完整性和外键。不会自动修复源数据。符号链接和特殊文件会导致失败。Pack 按完整逻辑大小流式复制，稀疏文件可能占满 512 MiB；为备份、恢复及校验临时索引预留空间。SHA-256 用于检测损坏，不是签名或加密。只恢复可信来源的备份，并对备份介质实施访问控制。

## 离线恢复

停止将使用恢复目标的程序。仅支持恢复到不存在或完全为空的独立目录，不能原地覆盖或合并，也不提供 HTTP 恢复接口。

```sh
npm run v3:backup -- restore --backup /backup/library-2027-01-02 --target /data/library-restored
```

1. 恢复先校验整套备份，获取目标路径锁，在同级临时目录重新复制并逐文件校验。最终以目录改名发布；若目标出现其他文件则拒绝覆盖。失败时不要使用残留的 `.partial-*` 或 `.restore-*` 目录。
2. 恢复目标本身是 `storage_path`。默认 Blob 位于 `<目标>/blobs`，自定义根收拢到 `<目标>/locations/<purpose>`，不会回写源盘。恢复重映射 GC 暂存路径和目录身份，作废旧扫描候选、签名与 Pack 校验缓存。保留原 Blob 封锁状态；不要为通过检查而手工删除故障标记。
3. 检查 `<目标>/myrepository.local.yaml` 中的路径和端口。将其作为**恢复实例**的运行配置，不要直接复用源 YAML。若仍是 Storage v3，先执行 `npm run v3:migrate-blob-layout -- --config /data/library-restored/myrepository.local.yaml`。对于 Storage v4，执行 `npm run v3:migrate-schema -- --config /data/library-restored/myrepository.local.yaml` 查看版本；若低于 v9，在确认目标为恢复副本后加 `--apply` 演练单向升级。保留原备份。
4. 按[运行与数据操作](./operations.md)启动恢复实例，抽查 Item、正文、缩略图和原文件，重新执行 Blob 扫描与深度校验，确认无误后再切换业务流量。
