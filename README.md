# MyRepository

## 开发

```bash
npm install
npm run dev-server
```

开发模式是单端口单体服务：Koa 提供 API 和文件，Vite middleware 提供前端页面与 HMR。默认地址 `http://localhost:44998`，端口与路径由 `.env` 中的 `HTTP_PORT`、`STORAGE_PATH`、`FILEPOOL_PATH` 控制。

## 生产

```bash
npm run start
```

等价于先 `npm run build-front`（输出 `build/`），再 `npm run start-server`（同一端口提供前端、API 和文件）。

## 测试与类型检查

```bash
npm test
npm run typecheck
```
