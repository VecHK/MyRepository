# MyRepository

文档从 [docs/README.md](docs/README.md) 的总览开始：其中链接了[设计理念](docs/design.md)、[数据模型](docs/data-model.md)、[后端](docs/backend.md)、[前端](docs/frontend.md)、[运行与数据操作](docs/operations.md)、[开发与测试](docs/development.md) 和 [archive v2 线格式](docs/repo-export.md)。

## 开发

```bash
npm install
npm run dev-server
```

开发模式是单端口单体服务：Hono（Node adapter）提供 API 和 blob，Vite middleware 提供前端页面与 HMR。默认地址 `http://localhost:44998`；端口、元数据目录和 blob 位置由 [myrepository.yaml](myrepository.yaml) 配置（`http_port`、`storage_path`、`blob_storage_path`、`blob_storage_locations`）。`.env` 只保留 Vite 的 `VITE_*` 构建变量；不再使用 `FILEPOOL_PATH`。`GET/HEAD /blobs/:id` 支持 HTTP `Range` 断点续传（206/416）。

运行时要求 Node >= 26.13.1（使用内置 `node:sqlite`）。

## 从旧存储导出并导入

旧版 v2 的 `item-pool` / `tag-pool` / `files` 不会被 v3 直接读取。先用旧存储导出器生成 archive v2 `.repo.tar`，再用 v3 导入器导入：

```bash
npm run v3:export-legacy -- storage_old backups/archives --filepool storage_old/files
npm run v3:import -- --storage storage backups/archives/*.repo.tar
```

- 导出器为每个顶层 Root 生成一个 `.repo.tar`；Item 的旧数字 ID 会在导入时保留，Tag 的旧数字 ID 在没有冲突时沿用、冲突时由导入器重编号并重写引用。
- 导入可一次传入多个归档，也可向已有 v3 storage 追加；先在 staging 完成校验，再原子切换。
- v3 没有从 v2 存储升级的 updater。

## 生产

```bash
npm run start
```

等价于先 `npm run build-front`（输出 `build/`），再 `npm run start-server`（同一端口提供前端、API 和 blob）。

## 测试与类型检查

```bash
npm test
npm run typecheck
```
