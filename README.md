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

## 批量迁移到 v3 repository

`v2_legacy` 分支从 `v2_storage` 派生。列表进入多选后，在「批量删除」旁有「批量迁移至v3 repository」：

1. 首次点击会弹出迁移窗口，填写当前 `master` 分支启动的 MyRepository v3 API 地址（例如 `http://localhost:45000`）；握手成功后地址会保存在本浏览器。也可以用 `VITE_V3_REPOSITORY_URL` 预填。
2. 迁移会以选中的项目为根，递归迁移整棵子树并用 v3 的 `addItemWithDates.children` 保持原来的子项顺序。
3. 每个 Item 传输 `title`、`attributes`（只移除顶层的 `book_texture`）、`original` 源文件（先 `POST /blobs`）、原标签名（按名称在 v3 查找或创建），以及 `release_date`、`create_date`、`update_date` 三个时间（ISO 字符串；`release_date` 为 `null` 时原样保留）。旧封面、旧 ID 仍不传输；标签 Item 自身的时间也不复制，标签仍按名称复用或新建。
4. v3 的 ItemID 由 API 重新分配；attributes 里原本引用的旧 v2 ItemID / TagID 不改写，迁移报告会提示这一边界。
5. Entity 的 `kind` 按以下顺序确定：
   - 带有 `type/author` 标签的 Entity 优先作为作者资料，迁移为 `role: 'entity'`、`kind: 'author'`；标题、`attributes`（如 `rank`）、全部标签、`release_date` 及三个时间照常保留，不附带 `children`。
   - 否则取标签顺序中第一个 `type/*` 的 `*` 作为 `kind`，例如 `type/doujinshi` → `doujinshi`、`type/imageset` → `imageset`。后缀必须符合 v3 kind 约束（小写字母开头，仅含小写字母、数字、`.`、`_`、`-`，长度 1–64），否则规划阶段直接报错。
   - 没有 `type/*` 标签的 Entity 使用 `default`；但如果它带有子项，则等直接子项都创建后，按 v3 返回的实际 `role` 判断：子项非空且全部是 `image` 时为 `gallery`，否则为 `default`。
   - 文件叶子仍根据上传后的 Blob 判定为 `image` 或 `file`，`kind` 为 `null`。
   - 不再用 `attributes.queries`、`attributes.listing`、`attributes.steps`、`attributes.import_whiteboard` 推断 kind。任何待迁移 Item 只要含有这四个属性之一，规划阶段直接报错并拒绝迁移，避免把程序运行配置写入 v3。

迁移通过当前 master 的 `/action`（`getBlobGcStatus` 握手、`getTagIfNoexistsWillCreateIt`、`addItemWithDates`）与 `/blobs` 完成，不依赖 `.repo.tar`。目标 master 必须支持 `addItemWithDates`；不支持时迁移会直接失败，不会回退到会改写时间的 `addItem`。一次迁移不是服务端事务：中途失败会停止并报告，已经创建到 v3 的 Item 不会自动删除；再次点击会继续创建新 Item。

弹窗中的“文件叶子并发”滑块可设为 `1、2、3、4、6、8、12、16`，默认 `3`。只有 `original` 为文件 ID 的叶子会以“读取源文件 → 上传 Blob → 创建 Item（图片此时生成缩略图）”整段并发执行；其余 Item 会在所有文件叶子完成后再按原顺序创建。并发数为 `1` 时保持原来的完全串行顺序。任一叶子失败后不再派发新的文件叶子，先等待已经在途的叶子结束再报告错误；已创建的数据仍不回滚，并发时目标 Item 的新 ID 与完成顺序可能不同，但父子顺序和迁移报告中的源到目标顺序保持不变。

迁移全部 Item 创建成功之后，会依次在 v3 和 v2 两边打标：

1. v3：用 `lock → getItems → updateInLock → unlock` 给所有本轮新建的 v3 Item 追加 `v3_migrated`；
2. v2：用同样的 `lock → getItems → updateInLock → unlock` 给所有对应的 v2 原 Item（选中根及其全部子项）追加同名 `v3_migrated`。

新 v3 Item 的 `update_date` 在创建时由 `addItemWithDates` 按源值写入，之后两边打标使用的 `updateInLock` 都不再刷新 `update_date`；流程不使用普通 `updateItem`，也不改变已有 tag 的顺序。任一阶段的 `lock`/`updateInLock` 失败或锁定期间出错，迁移都不会显示为成功，并会尽量在 `finally` 中解锁；已经写入的数据不会自动删除。
