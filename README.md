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

服务端（`dev` / `start-server`）及读取仓库数据的 Node 命令（`clean`、`backup-items-tags`、`restore-items-tags`、`update-storage`、`migrate-book-texture`）均以 Node 参数 `--max-old-space-size=8192` 启动，将 V8 老生代堆上限设为 8192MB。

## 测试与类型检查

```bash
npm test
npm run typecheck
```

## Library 网格框选

Library 网格视图（如 `/query/...`）支持在空白处按住鼠标拖拽框选，选框与条目矩形相交即命中，靠近可视区域上下边缘时会自动滚动。不按修饰键时用框选结果替换当前选区，`Shift` 追加，`Ctrl` / `Cmd` 切换命中项的选中状态。开启条目拖拽时（例如打开子项窗口后）不会从条目上启动框选，避免与拖拽冲突；图库、相关项目页与批量转换预览复用同一套交互。

## 批量迁移到 v3 repository

`v2_legacy` 分支从 `v2_storage` 派生。列表进入多选后，在「批量删除」旁有「批量迁移至v3 repository」：

1. 首次点击会弹出迁移窗口，填写当前 `master` 分支启动的 MyRepository v3 API 地址（例如 `http://localhost:45000`）；握手成功后地址会保存在本浏览器。也可以用 `VITE_V3_REPOSITORY_URL` 预填。弹窗中的「本次额外迁移标签（可选）」使用多标签编辑器，可搜索当前 v2 仓库标签或输入新标签名后按 Enter 添加，可添加多个并逐个移除；选择结果保存在本浏览器 `localStorage` 的 `v2-legacy.v3-migration-extra-tags` 中，下次打开弹窗时恢复。
2. 迁移会以选中的项目为根，递归迁移整棵子树，并用 v3 的 `addItemWithDates.children` 写入子项顺序。普通父项保持源 `original` 顺序；满足下述标签条件的 gallery 会对直接子项重新自然排序。
3. 每个 Item 传输 `title`、`attributes`（只移除顶层的 `book_texture`）、`original` 源文件、原标签名（按名称在 v3 查找或创建），以及 `release_date`、`create_date`、`update_date` 三个时间（ISO 字符串；`release_date` 为 `null` 时原样保留）。源文件优先由 v3 通过本地绝对路径直读导入；兼容模式才由浏览器先 `POST /blobs`。旧封面、旧 ID 仍不传输；标签 Item 自身的时间也不复制，标签仍按名称复用或新建。
4. v3 的 ItemID 由 API 重新分配；attributes 里原本引用的旧 v2 ItemID / TagID 不改写，迁移报告会提示这一边界。
5. Entity 的 `kind` 按以下顺序确定：
   - 带有 `type/author` 标签的 Entity 优先作为作者资料，迁移为 `role: 'entity'`、`kind: 'author'`；标题、`attributes`（如 `rank`）、全部标签、`release_date` 及三个时间照常保留，不附带 `children`。
   - 否则取标签顺序中第一个 `type/*` 的 `*` 作为 `kind`，例如 `type/doujinshi` → `doujinshi`、`type/imageset` → `imageset`。后缀必须符合 v3 kind 约束（小写字母开头，仅含小写字母、数字、`.`、`_`、`-`，长度 1–64），否则规划阶段直接报错。
   - 没有 `type/*` 标签的 Entity 使用 `default`；但如果它带有子项，则等直接子项都创建后，按 v3 返回的实际 `role` 判断：子项非空且全部是 `image` 时为 `gallery`，否则为 `default`。
   - 文件叶子仍根据上传后的 Blob 判定为 `image` 或 `file`，`kind` 为 `null`。
   - 不再用 `attributes.queries`、`attributes.listing`、`attributes.steps`、`attributes.import_whiteboard` 推断 kind。任何待迁移 Item 只要含有这四个属性之一，规划阶段直接报错并拒绝迁移，避免把程序运行配置写入 v3。

迁移通过当前 master 的 `/action`（`getBlobGcStatus` 握手、`getTagIfNoexistsWillCreateIt`、`addItemWithDates`、`addItemWithDatesBatching`、`FileID2Blob`、`removeItemTagsWithoutUpdateDate`）与 v2 的 `fileid2path` 完成；不支持直读时回退到 `/blobs` 上传，不依赖 `.repo.tar`。目标 master 必须同时支持 `addItemWithDates`、`addItemWithDatesBatching` 与 `removeItemTagsWithoutUpdateDate`；不支持时迁移会失败，不会回退到会改写时间的 `addItem`。一次迁移不是服务端事务：中途失败会停止并报告，已经创建到 v3 的 Item 不会自动删除；再次点击会继续创建新 Item。

### 本次额外迁移标签

固定的 `v3_migrated` 与临时的 `sys/migrating` 之外，可以选择任意多个额外的迁移标签。它们只作为本次迁移的批次标记，不替代两个固定标签：

- 编辑器只记录标签名称，输入、搜索或选中时不会在仓库中创建标签。开始迁移时才会在 v3 与 v2 分别按名称查找或创建；已有同名标签按不区分大小写的规则复用，新标签使用默认属性，颜色等属性不跨仓库复制。源仓库与目标仓库中的 Tag ID 不同。
- 标签名会去掉首尾空白，按不区分大小写去重并保留首次出现的写法。`v3_migrated` 已由系统自动添加，不能再作为额外标签；`sys/` 是系统保留前缀，不能用于额外标签。校验失败会在 `target.verify()`、任何标签写入或目标 Item 创建前停止。浏览器里损坏或过期的已保存标签名会在读取时丢弃。
- v3 在创建任何 Item 前先取得额外标签 ID，随后每个新建的 `entity` / `image` / `file` Item 在 `addItemWithDates` 或 `addItemWithDatesBatching` 的 `tags` 中直接带上它们。与原有标签（包括复制自 v2 的同名标签）按 Tag ID 去重，不会重复关联。
- v2 在所有目标 Item 创建成功之后，与 `v3_migrated` 一起取得额外标签，并在同一次仓库锁内通过同一个 `updateInLock` 请求给所有对应的原 Item 追加；每个源 Item 最多写入一次，不修改 `update_date`。中间失败、解锁和校验语义与原有 v2 回标相同。
- 选中的根及其全部子项都会带这些标签；v3 目标 Item 从创建起就有，v2 源 Item 只在整个 v3 侧创建成功后追加。迁移失败时已经写入的目标 Item 可能保留它们，源 Item 可能尚未追加或只追加了一部分；完成报告会列出本次额外标签名称，并分别给出 v3、v2 的标记数量。收尾只删除 `sys/migrating`，不会删除额外标签。
- 额外标签不建立源 Item 与目标 Item 的一一对应关系，也不改变重试会产生新目标 Item 的现有语义。输入框的记忆只用于方便选择，不代表这些标签已存在于任一仓库。

打开迁移窗口后的规划阶段会读取选中树中 Entity 引用到的标签名称以推断 kind。这些 `getTag` 请求通过 vait 的 `Executor` 限制为最多同时 16 个，避免选中大量项目时瞬时并发过高。点击开始后的执行阶段仍按标签顺序逐个读取并创建 v3 标签。

弹窗中“文件批次大小”滑块可选 `8、16、24、32、64`，默认 `8`，决定每个文件批次最多包含多少条；“文件叶子并发”滑块可选 `1、2、3、4、6、8、12、16`，默认 `3`。源端提供 `fileid2path`、目标提供 `FileID2Blob` 时，最多同时推进这么多条批次流水线，每条流水线按 `fileid2path → FileID2Blob → addItemWithDatesBatching` 顺序独立执行，不同流水线可以处在不同阶段。某批 `fileid2path` 出现任一 `failure` 时，该批不会进入 `FileID2Blob` 或创建 Item；任一批任一阶段失败后不再派发新批次，尚未进入下一阶段的在途批次也会放弃后续阶段，并使整次迁移失败。已发出的目标请求会等待收尾，已经创建或导入的 Blob/Item 不回滚；并发越大，失败时可能已经在途的数据越多。旧上传兼容模式下，“文件叶子并发”改为控制同时上传的文件叶子数，同一批返回后才继续下一批。其余 Item 会在所有文件叶子创建完成后按原顺序创建。批量时目标 Item 的新 ID 与完成顺序可能不同，但父子归属关系和迁移报告中的源到目标顺序保持不变；需要修正的目标子项顺序仅按下述 gallery 排序规则调整。

迁移窗口为单列布局：目标 API 地址、本次额外迁移标签编辑器与两个滑块在上方，计划摘要和迁移报告位于操作栏上方；底部操作栏从左到右依次为带边框的 LCD 分段进度条、当前阶段状态和按钮区。状态中的进度计数使用 `TabularNumber` 显示，文字保持单行并在超出宽度时省略；迁移进行期间隐藏按钮区。进度覆盖 API 验证、v2/v3 标签准备、Item 创建、v2 回标与 v3 标记收尾；窄屏时操作栏自动换行。

旧 `collect.ts` 导入的 gallery 可能保留了文件系统读取顺序。迁移时，如果源父 Item 有非空子项、自身带有 `media/gallery` 标签且不带有 `source/hitomi` 标签（标签名精确匹配，不区分大小写），则其直接子项会在写入 v3 前重新排序：按子项 `title`（collect 保存的原始文件 basename）使用 `sortFiles` 相同的 `Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })` 自然排序，数字按数值比较、忽略大小写，比较相等的标题保持原有相对顺序。这里只复用比较器，不照搬 `sortFiles` 的隐藏文件过滤，所有子项都会保留，包括以 `.` 开头的项。判断只使用源父 Item 自身的标签，与 v3 根据图片子项推导出的 `kind: gallery` 无关；嵌套的匹配父项各自排序自己的直接子项。排序只改变目标的 `children` 数组，不修改源 `original`，也不改变迁移规划、并发派发、报告中的创建顺序、标签或日期；已经迁移到 v3 的旧 Item 不会被追溯修改。

迁移还会按独立的已读规则生成 v3 的 `viewed_at`：如果源 Item 自身有非空直接子项，并且同时带有 `media/gallery` 和 `status/Viewed` 标签（标签名精确匹配，不区分大小写），则在创建目标 Item 时把源 `update_date` 的 Unix 毫秒数写入目标 `attributes.viewed_at`。该规则不检查 `source/hitomi`，也不会改变上述排序；判断只使用源 Item 自身的标签，不向祖先或子项传播，嵌套子树中每个匹配的 Item 各自处理。写入只发生在目标 Item 的 attributes 副本上，源 Item 的 attributes 和 `update_date` 都不变；命中时覆盖源 attributes 原有的 `viewed_at`，未命中时保留原有的 attributes 复制行为（包括已有的 `viewed_at`）。`status/Viewed` 仍按普通标签照常迁移，`attributes.viewed_at` 与 tags、日期一起在创建请求中写入；已经迁移到 v3 的旧 Item 不会被追溯修改。设置该属性不会改变 v3 已读书架现有的其他筛选条件。

所有待迁移 Item 的 `create_date`、`update_date` 和非空 `release_date` 都必须能转换为 v3 接受范围内的有效时间。规划阶段会校验整棵树，执行入口在 `target.verify()` 和任何目标写入前再次校验；任一项无效时，迁移会在创建标签、上传 Blob 或创建 Item 之前报错停止并列出所有有问题的 Item 和字段，不会跳过该 Item 继续执行。迁移窗口会直接显示该规划错误，此时不能开始迁移。

迁移全部 Item 创建成功之后，按以下顺序完成标记与收尾：

1. v3：所有新 Item 在 `addItemWithDates` / `addItemWithDatesBatching` 创建时就已经在 `tags` 中带上 `v3_migrated`、本次额外迁移标签（如有）和 `sys/migrating`，不再为补标锁定 v3，也不调用 v3 的 `updateInLock`；
2. v2：用 `lock → getItems → updateInLock → unlock` 给所有对应的 v2 原 Item（选中根及其全部子项）追加 `v3_migrated` 与本次额外迁移标签（如有）；
3. v3：v2 回标成功后，针对本轮记录的新 v3 Item ID 调用 `removeItemTagsWithoutUpdateDate` 移除 `sys/migrating`，随后用 `getItems` 校验；全程不锁定 v3。

新 v3 Item 的 `update_date` 在创建时由 `addItemWithDates` 按源值写入，`v3_migrated` 也随创建写入，因此 v3 侧不再有创建后的打标更新。v2 回标使用 `updateInLock`，不刷新 v2 的 `update_date`；流程不使用普通 `updateItem`，也不改变已有 tag 的顺序。v2 回标的任一阶段失败或锁定期间出错，迁移都不会显示为成功，并会尽量在 `finally` 中解锁；已经写入的数据不会自动删除。`removeItemTagsWithoutUpdateDate` 只删除指定标签关联，不修改任何字段或 `update_date`；其收尾清理失败仍返回完成报告并附带警告。

### 迁移期间的 `sys/migrating` 标记

目标 v3 仓库为本轮新建的内容 Item 使用临时标签 `sys/migrating`，便于中断后筛选和清理残留：

- 在 `target.verify()` 之后、创建任何目标 Item 之前，先在目标库查找或创建 `v3_migrated`、`sys/migrating` 与本次额外迁移标签（已有则复用）。随后每个新建的 `entity` / `image` / `file` Item 在 `addItemWithDates` 的 `tags` 中同时带有这些标签；迁移新建的 Tag Item 本身不带标签。源 v2 仓库不创建、不附加、不移除 `sys/migrating`。
- 两个标签都从 Item 创建起存在，直到整次迁移（含 v2 回标校验）成功后的收尾清理。任一阶段失败都会保留，已写入的目标 Item 可按 `sys/migrating` 筛选后处理。因为创建时就带 `v3_migrated`，创建中途失败的 Item 也会同时带两个标签；`sys/migrating` 才表示尚未完成收尾。界面会提示清理后再重试。
- 只有 `execute_v2_to_v3_migration` 整个流程成功（包括源库回标校验）后，才针对本轮 `created_items` 的 `target_id` 逐条调用 `removeItemTagsWithoutUpdateDate` 移除该标签，并复核；不锁定 v3，不覆盖完整标签数组，其他标签的顺序和 `update_date` 不变。本轮之前已带该标签的目标 Item 不会被清理，目标库中的 `sys/migrating` Tag 本身也保留，供后续迁移复用。直接调用 `execute_v3_migration` 时，在该函数的 v3 步骤成功后清理。
- 若移除标签本身失败，数据迁移和两边 `v3_migrated` 均已完成，不会被当作可重跑失败处理：函数返回完成报告并附带 `migrating_cleanup_warning`，界面显示警告且不重新开放「开始迁移」。此时仍可能有目标 Item 保留 `sys/migrating`，请勿重复迁移，可在目标库按该标签筛选并手动处理。
- `sys/migrating` 是迁移保留名。若本轮 v2 源 Item 使用了同名标签（大小写不敏感），迁移会在写入任何目标 Item 前报错并拒绝执行，避免把用户标签当作迁移标记清理。
- 该标签不区分迁移批次。成功后的自动清理只处理本轮创建的目标 ID，但人工按标签批量删除前必须确认没有另一轮迁移正在运行，否则可能影响另一轮尚未收尾的 Item。

## 批量删除与 FileID 清理

`v2_legacy` 的「批量删除」通过服务端动作 `deleteItemsRecursiveWithFileCleanup` 一次删除所有选中根及其全部后代，并顺带清理本次删除释放的文件：

- FileID 引用只来自 Item：`cover`、字符串形式的 `original`，以及 `attributes.book_texture`（v1/v2 的源图、合成图和生成的资源）。`original` 为数组时是子 ItemID，不当作文件。
- 删除前记录整个仓库的引用集合；Item 删除后先等待存储队列确认写入完成，再用剩余 Item 的全部引用做差集，只删除“本次删除释放且已无任何剩余引用”的文件。被其它 Item 共享的封面、原始文件或书籍贴图文件会保留。
- 返回结果包含已删除、原本已不存在和删除失败的文件统计。文件删除失败不会回滚已经成功的 Item 删除；前端会提示仍有文件未能清理，可稍后运行 `npm run clean`。如果 Item 删除的持久化写入失败，则不会删除任何文件。
- 从 Item 删除开始到文件清理结束期间，其它 `/action` 请求返回 `423`（`repository is cleaning deleted files`），避免并发修改重新引用待删除文件。仓库处于原有锁定状态时，该动作同样返回 `423`。
- 不会扫描或删除与本次删除无关的未引用文件、历史上已经存在的孤儿文件或失败上传残留；`npm run clean` 继续保留用于这些情况。
- 只有批量删除启用自动清理。单条 `deleteItem`、`deleteItemRecursive`、导入失败回滚、白板删除等其它入口保持原行为，不自动清理文件。
- 批量删除确认框会明确提示源文件、封面和书籍贴图文件将被永久删除。
