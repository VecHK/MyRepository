# 前端

[返回文档总览](./README.md)

这篇文档说明前端的**路由与多栏工作区、各业务页面的用户任务、客户端共享缓存与门控队列，以及服务端数据与本机存储的边界**。界面交互与动效取舍遵循 [UI / UX 设计原则](./ui-ux.md)，底层数据结构以 [data-model.md](./data-model.md) 为准，HTTP 协议与查询语义以 [backend.md](./backend.md) 为准。

## 1. 定位与边界

前端是纯客户端渲染的 React 单页应用：所有结构化读写经 `requestAction()` 调用 `POST /action`，图像渲染与文件上传走 `/blobs`。浏览器不直接访问 SQLite，也不在客户端复刻标签唯一性、`reference_count` 或树无环校验；服务端返回的 `ItemView` 是唯一的展示权威模型。所有应用内提示、确认与文本输入统一使用经典拉丝灰模态窗队列（`WindowDialog`），不调用浏览器原生弹窗。

**服务状态门禁**：入口 [src/index.tsx](../src/index.tsx) 用 [ServerGate.tsx](../src/web/ServerGate.tsx) 包裹正常 App。挂载正常界面之前先调用 `getStatus`，确认服务未处于 Blob 存储封锁；若已封锁，不渲染 Frame 与任何业务请求，只显示 [BlobStorageBlockedView.tsx](../src/web/BlobStorageBlockedView.tsx) 的封锁页。封锁页展示故障时间、触发操作、类型、Pack/Blob ID、purpose、路径、错误/底层原因、持久化错误与最近静默损坏记录，并提供“重新检查状态”和“跳过本次封锁并进入”。跳过调用 `getStatus({ skip_blocked: true })`；成功后重新检查并进入正常应用。ServerGate 在正常运行时以 5 秒间隔查询 `getStatus`，因此后台扫描/深度校验触发的封锁也会切换到封锁页；`getStatus` 在客户端门控中直接发送，不经过 RepositoryGate。启动时 `getStatus` 无法访问则显示连接失败与重试，不加载应用。封锁期间服务端仅放行静态资源、`getStatus`，Web 不发起其他接口请求。

## 2. 路由地图与多栏工作区

### 2.1 路由解析

路由规则集中在 [src/web/app-routes.ts](../src/web/app-routes.ts)。访问 `/` 自动跳转 `/home`，访问 `/query` 跳转第一个已保存的一般查询（无查询则回 `/home`），非法路径自动回退到安全基础页。

| 基础路径 | 侧栏入口 / 页面 | 核心用途 |
|---|---|---|
| `/home` | 主页 | 将自定义查询作为栏目呈现，附服务器统计摘要。 |
| `/reading-corner` | 阅读角 | 开头按作者 Rank 与发布时间展示精选书架，其后展示 `tbr/*` 待读队列与按 `attributes.viewed_at` 倒序的已读书架（区分 3D 书脊架与平铺杂志架）。 |
| `/rank` | 依作者Rank查询 | 通过 `?rank=` 查询参数切换作者分级视角的列表浏览。 |
| `/query/<QueryViewID>` | 一般查询 | 打开仓库选项中对应 ID 的持久化筛选、排序与视图模式配置。 |
| `/document/<ItemID>` | 文档 | 打开指定 `doc` 条目的纯文本编辑器。 |
| `/tags`、`/tags/<TagID>` | 标签管理 | 分页搜索标签词汇表，编辑标签名称、配色、快捷顺序或删除标签。 |
| `/bulk-transform` | 批量转换 | 筛选目标条目，按标签或 Item 字段步骤预览并分批持锁修改。 |
| `/import` | 导入 | 在白板画布中拖入/粘贴文件或文件夹，配合可复用批量步骤的上传选项模板批量生成 Item。 |
| `/blobs-clean` | Blob 存储管理 | 查看无引用/异常位置、深度校验、引用查询和清理记录；从首页的 Blob 摘要卡片进入。 |
| `/preferences` | 偏好设置 | 查看只读的 Pack 文件大小与启用用途，修改单个 Blob 大小上限；从侧边栏「偏好设置」进入，位于「导入/组件展台」下方（生产构建没有「组件展台」，位于「导入」下方）。 |

仅开发模式：侧栏「组件展台」打开 `/component-playground`，与标签管理一样在工作区内分成「侧边栏 → 组件列表 → 当前组件展示页」三列；点击组件列表中的项目只切换右侧展示页。同时支持 `/component-playground/:component_name` 直达（接受组件 id 或显示名），列表切换会同步更新路径。该路由由 `import.meta.env.DEV` 条件解析，生产构建不注册。

在支持列表浏览的基础路径后可叠加子路由（保留来源上下文以便返回）：

- `<base>/manga-viewer/<ItemID>`（支持 `/home`、`/reading-corner`、`/rank`、`/query/<id>`、`/tags/<id>`）：全屏打开漫画阅读器。
- `<base>/related-items/<ItemID>` 与 `<base>/gallery-items/<ItemID>`：围绕源条目查看关联项列表或图片画廊。

### 2.2 多栏工作区

多栏布局由 [src/web/workspace/](../src/web/workspace) 管理，在同一个 React 树内并排渲染：

- **分栏开启与插入位置**：左键点击侧栏在当前活动栏打开；右键侧栏入口、一般查询或文档选择「在右侧分栏打开」会在最右侧追加并激活新栏；在列表结果中触发「在右侧分栏查看关联项」则紧贴发起分栏右侧插入新栏。单栏时隐藏栏头，多栏时可通过栏头按钮复制当前栏到最右侧。
- **容量与尺寸调整**：最多同时开启 **4 栏**，每栏最小宽度 `320px`（视口不足时横向滚动）。支持拖拽栏头交换顺序、拖拽分隔线调整宽度比例、双击分隔线均分相邻两栏；点击 `×` 关闭分栏后焦点优先移交左邻。
- **URL 与历史同步**：仅**最左栏**与浏览器地址栏及前进/后退历史同步（换位或关闭导致最左栏易主时自动替换当前历史项）；其余分栏在各自容器内独立维护页面栈、选择集与滚动锚点。通过左侧侧边栏切换当前分栏的路由一律使用 `replace`，不新增历史项；只有确实改变了当前分栏路由时才清空该分栏全部列表锚点，其它分栏不受影响。刷新按钮、浏览器刷新以及页面内导航不清锚点。
- **全屏层与单例任务栏**：原图看图器、漫画阅读器与图书贴图对话框全屏覆盖整个窗口。`/import` 与 `/bulk-transform` 在全工作区内各自最多开启一栏，重复点击自动聚焦已有分栏；上传或持锁转换执行期间禁止关闭对应分栏。`/blobs-clean` 与 `/preferences` 是普通页面，不加入单例限制，可以分栏、重复打开、保存/恢复；偏好设置页不加载列表数据、不显示列表工具栏，侧栏内容策略在该页暂不可用。

## 3. 页面与功能域

### 3.1 首页、阅读角、作者 Rank 与内容策略

首页「信息展示 → Blob 存储」摘要卡片的主数字是登记容量（`registered_bytes`，由 `blobs` 表的触发器即时汇总，客户端经轮询刷新），并标注「登记容量」；物理文件合计大小、文件数、无引用数量和可回收空间来自最近一次成功扫描并标注为「上次扫描」，尚未扫描时显示等待/尚未扫描。每个 Pack 文件按一个物理文件、以其文件大小计入；卡片上的无引用字节标为「可回收」，并提示 Pack 空间仅复用、不自动删除整包。点击卡片后在当前分栏打开 `/blobs-clean` 页面（不再使用弹窗），可查看无引用位置、异常位置、深度校验、引用查询和清理记录；工具栏同时提供「重新扫描」「重建引用索引」与只读的「深度校验」。无引用列表每行代表一个物理位置（旧独立文件或 Pack 条目）；异常列表还会显示 Pack 文件级异常行（无 Blob ID，显示短 Pack ID、用途、文件大小与异常说明）。普通位置行显示位置（`旧文件` 或短 Pack ID）、用途、大小（Pack 行另列含 64 字节记录头的记录长度）、无引用起始时间与自动清理/异常；同一 Blob 可在多个位置各占一行。每页显示 50 条，表头复选框选中当前筛选结果的全部页面。清理前展示选中数量和可回收空间，并说明清理 Pack 记录只会转为 Pack 内可重用空间、Pack 文件不会缩小且空 Pack 不自动删除，只有旧独立文件清理才直接释放磁盘；清理记录同样以「清理 N 项 / 可回收 X」汇总。多个分栏共用扫描状态与策略，设置保存到 `sys/repository_options`。引用查询的最近盘点位置覆盖旧独立文件与 Pack 所在 purpose；引用项目在当前分栏跳转到对应标签/文档/图库或看图层并保留返回上下文。具体规则见 [运维说明](./operations.md)。

**深度校验页签**：展示上次校验时间、Pack 数量、已打开文件数、读取字节数、问题数与错误信息；本次校验通过时提示未发现问题。含存活记录的 Pack 会整文件顺序读取（约 512 MiB/个，空 Pack 仅读文件头），并检查现有旧独立文件哈希与已登记旧独立文件是否缺失；报告表格列出问题类型（Pack 结构 / Pack 记录 / 内容校验 / Pack 文件 / 旧独立文件）、Blob ID（可复制或点击跳转引用查询）、Pack ID 或文件路径以及说明；超过 200 条时提示仅展示前 200 条。已登记 Pack 的缺失、截断、不可读、头/记录头/布局或内容不符会触发全局封锁并中止深度校验；错误结果保存为 `pack_check.error`，Web 在下次状态检查切换到封锁页。静默内容损坏同时持久化到 `blob_integrity_incidents` 并进入封锁页记录列表；旧独立文件哈希不符只报告与记录，不封锁。成功校验一个 Pack 会将其未解决的损坏记录标为已解决。深度校验独立于轻量扫描，手动触发、不修复也不删除，校验期间只暂停目标 Pack 的物理写入，不影响正常读取。

- **主页（`/home`）**：可将已保存的一般查询作为自定义栏目挂载到首页，并提供日期范围等本机偏好过滤。
- **阅读角（`/reading-corner`）**：开头按作者 Rank 与发布时间从早到晚展示精选书架；其后展示带 `tbr/*` 且缺少有效已读时间的项目，以及按 `viewed_at` 过滤并倒序展示有子项的书籍：`complete`、`spine-no-back`、`custom-spine` 进入 3D 书脊书架，`no-spine` 与未配置贴图的书进入杂志架。通过项目菜单或 CoverFlow 详情栏的「设定已读」可为任意 `entity` 在浮层中输入已读时间（不再要求有子项），写入 `attributes.viewed_at`；留空确认则会移除该属性（取消已读）。阅读进度独立保存。
- **精选与 Rank 作者查询**：阅读角精选书架和依作者 Rank 查询的作者查询都附带 `kind_equal('author')`，使用 `items_kind(kind) WHERE kind IS NOT NULL` 部分索引，避免全表扫描作者条目。
- **依作者Rank查询（`/rank`）**：通过自定义下拉菜单 `MenuSelect` 切换 `?rank=`，复用统一的 Library 列表视图。
- **全局内容策略**：侧栏底部提供带说明的下拉选择器（`nsfw` 仅看含 `nsfw` 标签项 / `sfw` 隐藏含 `nsfw` 标签项 / `off` 显示全部）。生成的 `AND` 过滤组会前置到查询条件最前端以防被后续 `OR` 组绕过，配置持久化在仓库选项 `sidebar.content_policy` 中。

### 3.2 一般查询与筛选栏（`ListingBar`）

一般查询将常用的**筛选条件组、排序字段/方向与展示模式（`grid`/`list`/`coverflow`）**持久化在带 `sys/repository_options` 标签的单例 `repository-options` 条目的 `attributes.queries` 数组中（旧版独立的 `saved-query` 条目会在首次加载时自动合并清理）：

- **侧栏管理**：点击「＋ 创建查询」通过内联弹窗新建；鼠标直接拖拽（触屏长按 250ms 后拖拽）调整排列顺序并写回仓库选项；行尾 `×` 确认删除（仅剩最后一个查询时隐藏删除入口，删除后正在浏览该查询的所有分栏自动回退）。
- **筛选编辑器（`ListingBar`）**：支持全文搜索（`full_text` 空格分词，同时匹配标题与文档正文）、标题字面量匹配、多标签组合匹配（`all` / `any` / `none` / `exactly_one`）、`kind` 精确匹配、属性存在、`attributes` 为空（`{}`，可反转匹配非空）、嵌套对象部分匹配、直接子项数量和日期范围。标题筛选的浮层提供默认勾选的「忽略大小写」选项，取消后改为区分大小写；旧保存规则缺少该字段时按勾选处理，该选项随筛选值一起保存。全文搜索不受该选项影响。各栏修改同一查询时在内存即时同步，经 300ms 防抖后提交服务端。
- **属性比较**：输入顶层属性名并选择文本、数字、布尔值、空值或时间。例如 `score >= 8.5` 选数字，`rank = 💘💘` 选文本。时间可只填一端；两端留空匹配所有有效时间，勾选反转即可查缺少有效时间的项目。「时间范围 → 已读时间」直接对应 `viewed_at`。
- **排序**：在一般查询工具栏选择已读时间、Rank 或「其他属性…」，输入 `score` 等键名。属性排序会排除缺失值、空值、数组和对象；`false`、`0`、空字符串均参与排序。保存后首页对应书架也按此排序。

### 3.3 文档库与纯文本编辑

侧栏在「一般查询」下方渲染层级文档树（源码见 [src/web/views/Documents/](../src/web/views/Documents)）：

- **目录树组织**：每层按“目录优先 → 标题自然排序 → ID”展示；点击目录展开/收起（展开节点 ID 数组持久化在 `repository-options` 的 `sidebar.document_expanded_ids` 中）。支持在顶层或指定目录内新建子目录与文档（新建文档默认标题 `notitle`，允许重名），支持拖拽节点到目标目录或顶层「文档」标题完成移动（`moveDocumentNode`）。递归删除目录会一并清理子树与正文，正在打开被删文档的分栏自动跳回主页。
- **纯文本编辑器（`/document/<ItemID>`）**：顶部点击标题可直接重命名，支持五档字号调节（记忆在 `document_editor.font_size`）。正文停止输入 **500ms** 后自动保存，切换页面或按 `Cmd/Ctrl+S` 立即提交。
- **多栏草稿共享与冲突恢复**：多个分栏打开同一篇文档时共享实时内存草稿与保存状态（光标与选区各自独立）。保存失败的未提交草稿保留在当前标签页内存并在侧栏显示 `!` 标记；若服务端返回 `409` 版本冲突，编辑器支持一键复制当前草稿并在确认后重载服务端最新正文。

### 3.4 Library：列表视图、框选与归档导出

Library 是承载查询结果的核心浏览区，提供**网格（`grid`）**、**列表（`list`）**与 **CoverFlow** 三种视图（分栏使用 CoverFlow 时各自在栏内右侧展示独立的详情与标签面板）：

- **鼠标框选与批量改标**：网格视图支持按住空白处拖拽矩形框选多个条目（结合修饰键增减选区），选中多项后可在侧栏底部标签栏一键批量增删标签或批量删除。
- **子项窗口与单条操作**：右键或点击更多按钮可重命名、查看原始 JSON、打开关联项/图库，或弹出可拖拽的「子项窗口」预览并重排 `entity` 的完整 `children` 顺序。
- **前端 `.repo.tar` 导出**：对包含子项的 `entity` 点击「导出」会在窗口内打开可拖拽进度浮窗（`TarDownloadPopover`），其内容使用 `OperationWindow`，支持动态调节并发数（`1–23`）或按 `Escape` 取消，在浏览器端拉取整棵内容树、全量标签与关联 Blob 流式打包下载 archive v2 归档。

### 3.5 阅读器、原图看图器、关联项与图库

- **MangaViewer（漫画阅读器）**：支持单页、跨页拼接与纵向滚动布局，提供仿真书页卷曲拖拽翻页动效（`PageCurlRenderer`）与阅读色彩滤镜；阅读方向（`page_direction`）与上次阅读页码（`last_read_position`）写回条目 `attributes`，界面缩放与显示偏好保存在本机 `localStorage`。
- **Detail（全屏原图看图器）**：支持指针拖拽平移、滚轮/双指缩放手势与 HDR 图像展示；入场时仅等待 `382ms` 封面飞行动画完成即触发原图 `decode()` 替换，不因背景遮罩过渡阻塞高清图呈现，且加载指示器默认静音。
- **关联项与图库**：`RelatedItemsView` 聚合展示共享特定标签上下文的相关条目；`GalleryItemsView` 平铺展示条目子树内的全部图像。

### 3.6 标签管理与批量转换

- **标签管理（`/tags`）**：左侧通过 `searchTagPage` 分页检索标签，右侧修改名称、颜色或快捷标签排序（`QuickTagSetting`）；`reference_count` 仅作只读事实承载，不允许手填篡改。
- **批量转换（`/bulk-transform`）**：先配置筛选条件定位候选集，再编排按从上到下顺序执行的有序步骤：标签 `remove`/`append`/`replace`（含源标签缺失时追加目标或忽略策略）、`set_kind`、`set_attributes`（直接输入 JSON 或 JS 表达式）、`set_release_date`（时间输入或 JS 表达式）。纯标签步骤仍调用服务端递归 CTE 预筛真正会发生变化的条目；含字段或表达式步骤时由浏览器读取匹配项并计算计划。确认后由前端循环执行 `lock → 分批 updateInLock → unlock`（批次间隙短暂解锁让出通道，异常中断时在 `finally` 确保释放锁）；计划阶段的表达式错误会阻止确认，执行期间求值失败会中止批量任务并报告。
- **JS 表达式（批量转换与上传选项共用）**：按单个 JS 表达式解析，不能写顶层语句；可访问 `$item`。`$item` 是当前 Item 的深拷贝（`structuredClone`），且随步骤顺序应用前面的结果；直接修改 `$item` 不会影响原 Item，只有表达式返回值才会成为新值。`$item` 的 `release_date`/`create_date`/`update_date` 是 `Date` 或 `null`，`attributes` 是普通 JS 对象。表达式必须同步返回，返回 Promise 会报错。表达式在浏览器主线程执行、可以访问页面环境，**不是沙箱**：只应填写可信内容，死循环会卡住页面，浏览器若通过 CSP 禁用 `eval`/`Function` 也会失效；服务端不执行表达式，只接收计算后的字段补丁。`attributes` 结果必须是 JSON 对象（字符串、有限数字、布尔、`null`、数组、普通对象），拒绝 `Date`、`undefined`、函数、`NaN`/`Infinity`、循环引用和类实例；`Date` 请转成 ISO 字符串或毫秒时间戳。`release_date` 接受 `Date`、ISO 时间字符串、毫秒整数或 `null`（清空）。`kind` 为小写字面量 slug，且只对 `entity` 生效。批量转换的“将修改”计划与实际执行各求值一次，依赖时间或随机数的表达式可能产生不同结果，应保持确定性。

### 3.7 导入白板与上传选项

导入页（`/import`）将文件拖放/粘贴与可视化整理结合在一张画布上：

- 文件或文件夹拖入空白处按默认规则上传为 `image`/`file`/`entity` 节点并挂上 `sys/imported_in_whiteboard` 标签；拖到某个**上传选项卡片**（带 `sys/repository_import_options` 标签的 `import-option` 条目）上则自动执行预设的处理步骤：标签 `remove`/`append`/`replace`（内嵌 `TagSnapshot`）、`set_kind`、`set_attributes` 与 `set_release_date`；字段步骤与批量转换共用同一套 JS 表达式规则。上传选项还可配置子项目步骤规则：`不应用`、`应用`（沿用主步骤）或`应用不同规则`（独立子步骤），并用层级深度限制范围；`0` 表示所有层级，`N` 包含第 1 层到第 N 层（直接子项为第 1 层，根不计入）。白板上的已有项目拖入上传选项时，按该规则处理根及后代并移出白板；多选拖拽时每个被拖拽的 Item 各自作为根计算深度，子项不会被重复处理。普通点击上传选项卡片会直接打开该选项的编辑页；右上角“管理上传选项”仍可打开完整列表。上传选项还有“接收规则”：`任意 Item`、`仅接受无子项 Item`（单文件）或`最多 N 层子树`。后者按根以下的深度限制（根为第 0 层，`1` = 根 + 直接子项，`2` = 再包含孙项）；超过限制的 Item 拖到卡片上不会产生任何修改（标签、坐标、白板状态都不变），从系统直接拖进来的文件夹不符合时也会放弃上传，两种情况都会显示不符合校验的提示。纯标签步骤仍在上传创建时直接并入标签；只要主步骤或适用的子步骤含有字段/表达式步骤，就直接上传会先创建 Item 以取得完整 `$item`，再按顺序用 `updateItem` 应用全部步骤（这些 Item 会经历一次更新，`update_date` 略晚于创建时间），失败时仍删除已创建的 Item。
- **上传并发**：右上角“管理上传选项”左侧的“上传并发”滑块可选 `1`、`2`、`4`、`8`、`16`，默认 `1`。同一页面内同时拖入的多个节点以及单个文件夹内的所有文件共用一个 `Executor` 队列；每个调度单元包含一次 Blob 上传和该文件 Item 的创建。调高并发会立即派发排队任务，调低只影响后续派发、不中断已在进行中的上传。创建文件夹父项和应用上传选项的后续步骤不在文件并发槽位内。单个文件失败后会等待同源已在途文件结束、跳过该源尚未开始的排队任务，再清理该源已创建的 Item。
- 白板画布同样支持**鼠标拖拽框选多个节点**，结合侧栏对多选导入项统一补充标签、移出白板或删除；卡片与节点坐标持久化在 `attributes.import_whiteboard` 中。

### 3.8 3D 书架、装订框与图书贴图设计

- **装订视觉规则**：平铺封面仅对漫画与同人本启用装帧效果——凡配置了有效 `book_texture` 或子页数 `> 64` 的条目按胶装书脊样式（圆角阴影、隐藏压痕）渲染；未配置贴图且页数 `<= 64` 时渲染骑马钉折痕。
- **贴图编辑对话框（`BookTextureDialog`）**：提供四种并列单选模式——`complete`（完整展开封皮裁切）、`spine-no-back`（正封+书脊裁切）、`custom-spine`（1–2 张封面源图 + 独立 `SpineEditor` 自定义书脊厚度、背景色、竖排/横排文字图层与圆/方/矩形裁切配图图层）、`no-spine`（1–2 张平铺封面源图，3D 模式下使用自动合成标题书脊）。在 `custom-spine` 与 `no-spine` 间切换且源图裁切未变时直接复用已有 `derived` 封面资产。书脊配图裁剪支持四角与四边缩放，并可对裁剪后的配图向右累计旋转 90°，旋转时原图和裁剪框保持不动；裁剪窗口还可【重新选图】，从当前项目、关联项目或本地文件单选替换**当前图片图层**引用的原图。换图后保留当前裁剪形状、旋转角度和裁剪结果宽高比，新图裁剪框居中并取最大可用范围；取消不改动图层，确定才作为一步可撤销编辑。封面【裁剪源图】同样提供四角与四边缩放，但不含旋转。书脊设置中的【隐藏 MR 标志】和【隐藏 ItemID】默认不勾选；隐藏后对应顶部 44 或底部 36 的保留区不再限制图层，书脊外边界、水平范围仍保留，已保存的图层坐标不会自动改写，重新显示时越界图层仅在显示上被夹回安全区。隐藏开关属于书脊草稿并支持撤销/重做，保存时随 `spine_design` 落盘。书脊标题栏的【复制书脊】打开二级选择窗口：横向书脊逐行向下排列；当前书 `sys/related/*` 关联的其他书脊不设 50 条上限、按当前标签顺序置顶，其余书脊按最近更新倒序最多取 50 条，书名搜索只筛选【其他书脊】。两段最终按 ItemID 去重，点选后整份 `spine_design`（包括两个隐藏开关）立即替换当前草稿并记为一步可撤销操作，保存时才落盘。
- **3D 飞书交互（`FlyingBook`）**：书架点击书脊会抽出 3D 书本飞向视口中央，支持指针拖拽旋转与悬停倾斜，收起时沿归位、停顿、推入书架三阶段衔接相邻阴影。

### 3.9 偏好设置（`/preferences`）

从侧边栏主导航的「偏好设置」进入（与「主页/阅读角/依作者Rank查询/标签管理/批量转换/导入/组件展台」平级，位于「导入/组件展台」下方；生产构建没有「组件展台」，位于「导入」下方），是普通分栏页面（见 2.2）。页面经 `getPreferences` 加载，分为「Pack 存储」与「说明」：

- **Pack 文件大小**：只读输入框显示 `512 MiB`（由 `blob_pack_file_bytes` 换算），不可修改。
- **单个 Blob 大小上限**：下拉只提供 `16`、`32`、`64`、`128`、`256` MiB，默认 `256` MiB；选择后点击「保存」调用 `setBlobPackThreshold`，成功后刷新偏好并显示「已保存：单个 Blob 大小上限为 X MiB」。提示明确该值只影响之后新增的物理副本，已有副本直接复用，不迁移已有数据。
- **启用 Pack 的用途**：只读展示 YAML `blob_pack.purposes` 列表（`source` / `thumbnail` / `derived` 显示中文标签，其余显示原 purpose；空列表显示未启用任何用途），并提示由 YAML 控制、修改后需重启服务生效。
- **错误处理**：读取失败显示错误与「重试」按钮；保存失败通过 `appAlert` 提示且不清空当前选择。

## 4. 客户端数据层与存储边界

### 4.1 共享缓存、写入变基与持锁门控

[src/web/api/item-store.ts](../src/web/api/item-store.ts) 与 [src/web/api/repository-actions.ts](../src/web/api/repository-actions.ts) 在 `requestAction()` 之上构成了多栏共享的数据协调层：

1. **实体级缓存与窗口订阅（`ItemCache`）**：各分栏持有各自有序的 `ItemID[]` 列表并通过 `useItemWindow()` 钉住（pin）正在展示的 ID，而每个 `ItemID` 的最新对象全局只存一份。相同时刻相同参数的读请求自动合并在途 Promise；乱序返回的旧批次读请求通过递增 `sequence`/`epoch` 戳记防止覆盖新写入结果；未发生实质内容变化的行复用原对象引用以避免重置打开中的编辑器。
2. **合并失效通知（`invalidate`）**：多选改标或连续上传触发的变更按 `'items' | 'tags' | 'tree' | 'relations'` 四个维度在 `75ms` 窗口内去重合并，每栏每次突发写操作只重查一次 SQL 列表。
3. **同 ID 串行写队列与补丁更新（`enqueue` + `rebasePatch`）**：针对同一个 `ItemID` 的 `updateItem` / `updateTag` 自动排队串行发送。`updateItem` 在排队期间若缓存里的最新对象已前进，`rebasePatch` 会基于修改前后差异自动合并 `tags` 增删与 `attributes` 键值变更，避免并发点选标签互相覆盖（`repository-options` 单例由自身写入队列全量管理，跳过变基）。`updateTag` 只提交被修改的字段，Tag 的 `attributes` 服务端按字段补丁合并（`null` 表示删除），因此不经过整份 attributes 的 `rebasePatch` 重建；并发修改不同属性时不会相互覆盖。
4. **持锁门控（`RepositoryGate`）**：当批量转换发起 `lock` 时，门控先等待当前在途普通请求收尾，随后挂起其他分栏发起的新常规读写（放行持锁作业自身的 `getItems`、`updateInLock` 与 `unlock`），从而避免其他分栏撞上服务端 `423` 报错；`unlock` 完成后自动按每批 250 条拉取期间变更过的全部 `Item` 刷新缓存并广播失效。

### 4.2 服务端持久化 vs 浏览器存储对照

| 状态数据 | 权威存储位置 | 作用域与说明 |
|---|---|---|
| 收藏条目、树关系、标签、文档正文与贴图配置 | SQLite + Blob 存储 | 经 `/action` 与 `/blobs` 读写，全局唯一事实源。 |
| 一般查询列表、侧栏折叠/文档展开、内容策略、文档字号 | `repository-options` 单例 Item 的 `attributes` | 跨分栏、跨标签页持久化共享（`localStorage['content-policy']` 仅作首次升级前的历史种子）。 |
| Pack 单个 Blob 大小上限、启用用途与 Pack 文件大小 | 阈值存于 SQLite `preferences` 表（经 `/action` 的 `getPreferences` / `setBlobPackThreshold`）；启用用途来自 `myrepository.local.yaml` 的 `blob_pack.purposes`；文件大小固定 512 MiB | 阈值保存后立即影响后续新增物理副本，无需重启，不迁移已有数据；启用用途修改 YAML 后需重启，偏好页只读展示。 |
| 多栏布局（栏顺序、各栏路径、宽度比例、活动栏） | `sessionStorage['repository-workspace-v1']` | 当前浏览器标签页内刷新恢复，最左栏以当前 URL 为准。 |
| 列表滚动恢复锚点 | `sessionStorage['library-listing-anchors-v2']` | 按分栏 ID、页面、查询 ID 与展示模式隔离；侧边栏真实切换当前分栏时清空该分栏的全部锚点，刷新仍按现有锚点恢复。 |
| 临时列表筛选草稿 | `localStorage['listing']`（`LISTING_DATA_VERSION = 3`） | 本机草稿缓存，版本号不匹配时自动丢弃回退默认。 |
| 首页日期/待读偏好、阅读器界面设置 | `localStorage['home-preferences']`、`localStorage['manga-viewer-settings']` | 纯本机视觉与筛选偏好，不影响服务端条目数据。 |

## 5. 共享组件与源码入口

- **路由与工作区外壳**：[app-routes.ts](../src/web/app-routes.ts)、[Frame.tsx](../src/web/Frame.tsx)、[App.tsx](../src/web/App.tsx)、[src/web/workspace/](../src/web/workspace)。
- **客户端 API 与缓存协调**：[action.ts](../src/web/api/action.ts)、[action-response.ts](../src/web/api/action-response.ts)、[item-store.ts](../src/web/api/item-store.ts)、[repository-actions.ts](../src/web/api/repository-actions.ts)。
- **统一动作按钮 Button**：[Button/](../src/web/components/Button) 是确认、取消、保存、删除、重试等标准文字动作按钮的统一外观。`color-theme` 取 `primary`、`danger`、`warning`、`normal` 或 `{ backgroundColor, fontColor }`；`warning` 使用黄色 HSL 渐变和白色文字，自定义颜色只接受 `hsl()`（拒绝 hex、rgb/rgba、命名色、CSS 变量和 `hsla()`），渐变上端与边框由该颜色派生；`showShadow` 控制外侧投影（默认 `true`，内高光与内暗边保留），`active` 强制按下外观，`disabled` 使用原生禁用并显示半透明与拒绝指针，`hoverCursor` 默认为 `pointer`（禁用时始终为 `not-allowed`）。它支持全部原生 button 属性、`ref` 转发与默认 `type="button"`；菜单项、标签页、分段选择、色块、分页、图标按钮、纯文字链接和卡片等特殊控件不使用该组件。源码见 [Button/](../src/web/components/Button) 与 [theme.ts](../src/web/components/Button/theme.ts)。
- **平面按钮 FlatButton**：[FlatButton/](../src/web/components/FlatButton) 沿用 Button 的 `color-theme`（含 `warning`）、`active`、`disabled`、`hoverCursor`、尺寸、原生属性和 `ref`，但不使用外投影、内高光或 `text-shadow`。`variant` 默认 `solid`，使用主题主色作为纯色背景；`outline` 使用透明背景和边框，文字取主题字色与边框色中较深者，按下时填充边框色并切回主题字色。额外参数 `borderColor?: HslColor` 覆盖由主题推导的边框色（也用作按下状态的背景），未传时使用主题边框；`borderColor` 同样只接受 `hsl()`，非法值会抛出错误。源码见 [FlatButton/](../src/web/components/FlatButton)。
- **文字按钮 TextButton**：[TextButton/](../src/web/components/TextButton) 无边框、无背景、无阴影，文字颜色继承调用方，可通过 `style` 或 `className` 指定颜色。hover 时显示下划线；点击时复制文字为覆盖元素，以按钮中心（默认 `center center`）为 `transform-origin`，非等比拉伸到以按钮最长边为边长的尺寸（长边方向不放大，短边拉到与长边等长）并渐隐；多次点击可叠加，动画遵循 `prefers-reduced-motion`。支持全部原生 button 属性、`ref`、`disabled`、`hoverCursor` 与默认 `type="button"`；不提供 `color-theme`。源码见 [TextButton/](../src/web/components/TextButton)。
- **等宽数字 TabularNumber**：[TabularNumber.tsx](../src/web/components/TabularNumber.tsx) 用等宽数字避免数值跳动：`rule` 取 `{ scene: 'direct' }`（默认，原始数字）、`{ scene: 'commas' }`（千分位）或 `{ scene: 'padleft', padLength, padChar? }`（对原始数字串左侧补位，`padChar` 默认 `'0'`）；`effect` 取 `'use_css'`（默认，使用 `font-variant-numeric: tabular-nums`）或 `'use_font'`（使用等宽字体栈）；`slashedZero` 为真时追加 `slashed-zero`（`use_css` 下为 `tabular-nums slashed-zero`，`use_font` 下为 `slashed-zero`）；`minWidth` 设置最小显示宽度（数字按 px，或使用 `ch` 等字符串），未传时无最小宽度，传入后以 `inline-block` 生效；`innerAlign` 取 `left`、`center`（默认）或 `right`，控制该最小宽度内的对齐，未设置 `minWidth` 时忽略。
- **操作进度窗口 OperationWindow**：[OperationWindow/](../src/web/components/OperationWindow) 汇总标题、标题右侧信息、进度条和可选并发操作：`title` 与 `titleRight` 为 ReactNode，`percentage` 夹取到 `0–100` 后驱动 `SegmentLCDProgress` 并同步 `progressbar` 的 ARIA 数值；`concurrentActions` 可省略，省略时窗口底部增加 6px 留白，传入时不增加额外留白，其 `label` 默认“并发量”，`slider` 直接接收 `TicksSliderProps` 并自动按可用宽度测量轨道，显式 `trackWidth` 优先；传入 `onClose` 时显示红色关闭按钮，可用 `closeLabel` 与 `progressLabel` 覆盖默认无障碍文案。支持原生 `div` 属性、`className`、`style` 和 `ref`；窗口定位与拖拽由调用方负责。
- **通用交互基础设施**：[WindowDialog/](../src/web/components/WindowDialog)（可拖拽模态窗队列）、[LayoutDialog/](../src/web/components/LayoutDialog)（带显示规则和操作栏的白色浮层外壳）、[Menu/](../src/web/components/Menu)（统一弹出菜单与 `MenuSelect` 选择器）、[TagSearchPicker.tsx](../src/web/components/TagSearchPicker.tsx)、[Detail/](../src/web/components/Detail)、[MangaViewer/](../src/web/components/MangaViewer)、[Spinner/](../src/web/components/Spinner)（支持 `mute` 静音）。
- **布局浮层 LayoutDialog**：[LayoutDialog/](../src/web/components/LayoutDialog) 的 `mode` 取 `absolute`（相对最近的定位祖先）或 `fixed`（相对视口），默认 `fixed`。传入 `anchorPoint` 与 `showRule` 后，`{ scene: 'center-bottom' }` 把浮层底部中心对齐触发点（重命名确认），`{ scene: 'show-on-no' }` 把操作栏中内置 `no` 动作的中心对齐触发点（删除确认；没有内置 no 动作时回退到 center-bottom）。children 统一包在 `.layout-dialog-body` 中，默认 padding 为 `14px 16px 8px`，`position: 'right'` 时为 `8px 16px`；底部操作栏固定 `padding: 0 8px 8px`。`actions` 取 `{ scene: 'actions', position?: 'right' | 'bottom', actions: LayoutDialogAction[] }` 或 `{ scene: 'auto-close' }`：`position` 默认 `bottom`，`right` 把内容与操作栏左右排列（重命名），`bottom` 把操作栏排在内容下方（删除），`auto-close` 固定使用 `bottom`；操作栏支持内置 `{ type: 'yes' }`、`{ type: 'no' }` 与 `{ type: 'custom', node }` 动作，内置按钮通过 `onAction` 回调。`auto-close` 渲染环形倒计时动画，并在 `autoCloseDurationMs`（默认 3000）后调用 `onAutoClose`。可用 `yesLabel`、`noLabel`、`autoCloseLabel` 覆盖默认无障碍文案，并支持原生 `div` 属性、`className`、`style` 与 `ref`。
- **各业务视图目录**：[Home/](../src/web/views/Home)、[Viewed/](../src/web/views/Viewed)、[RankQuery/](../src/web/views/RankQuery)、[QueryViews/](../src/web/views/QueryViews)、[Documents/](../src/web/views/Documents)、[Library/](../src/web/views/Library)、[Bookshelf/](../src/web/views/Bookshelf)、[TagManager/](../src/web/views/TagManager)、[BulkTransform/](../src/web/views/BulkTransform)、[Import/](../src/web/views/Import)、[BlobClean/](../src/web/views/BlobClean)（含 `VerifyPanel.tsx`、`presentation.ts`、`Copy.tsx`）、[Preferences/](../src/web/views/Preferences)（视图与 `preferences.ts` 数据辅助）、[ComponentPlayground/](../src/web/views/ComponentPlayground)（仅开发模式）。

**开发用组件展台**：运行 `npm run dev` 后，从侧栏「组件展台」进入 `/component-playground`。它像标签管理一样作为普通工作区页面打开，使用同样的侧边栏、多栏布局与恢复方式；页面内左侧是组件列表，右侧只显示当前选中的组件展示页，点击列表项即可切换并同步更新到 `/component-playground/:component_name`，也可直接用组件 id 或显示名（不区分大小写与连字符）打开对应组件。可查看 Button（预设、自定义 HSL、`showShadow`、`active`、`disabled`、`hoverCursor`、交互预览）、FlatButton（预设、`borderColor`、实心/透明描边、按下与禁用状态）、TextButton（hover 与非等比拉伸的迸发演示）、Spinner、TabularNumber、LedIndicator、SegmentLCDProgress、TicksSlider、MenuSelect、WindowDialog、LayoutDialog 和 OperationWindow；其中 TabularNumber 提供每 100 毫秒自增一次的三组对比演示：普通数字抖动、TabularNumber 以及 `padleft` 规则的补零显示，并展示 `commas` / `direct`（默认）/ `padleft`、`effect`、`slashedZero`、`minWidth` 与 `innerAlign` 示例；刻度滑块的当前值也使用带 `minWidth` 的 TabularNumber；LayoutDialog 每次点击追加独立实例，可按点击位置打开 center-bottom 重命名（`position: right`）、show-on-no 删除（`position: bottom`）、auto-close 环形倒计时与 custom 操作栏，并展示固定的 body padding 与底部操作栏 padding，另在相对容器内演示 absolute 定位；OperationWindow 展示可关闭的“正在导出”窗口、进度推进和并发滑块，并并列展示省略 `concurrentActions` 与使用默认“并发量”标签的两种形态。所有状态均为页面本地状态，不请求仓库数据。该路由只在 Vite 开发模式解析，页面通过动态导入加载，侧栏入口也只在开发模式显示，生产构建不注册该路由、不打包该页面；源码见 [ComponentPlayground/](../src/web/views/ComponentPlayground)。
