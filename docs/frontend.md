# 前端

[返回文档总览](./README.md)

这篇文档说明**前端有哪些页面、每个页面用来做什么、用户主要能完成什么任务**。它不展开 React hooks、props、CSS 或状态实现细节；那些由源码负责。数据结构以 [data-model.md](./data-model.md) 为准，服务端能力与约束以 [backend.md](./backend.md) 为准。

## 1. 定位

前端是一个单页应用：读数据经由 `requestAction()` 调用 `/action`，文件显示/上传走 `/blobs`，不在浏览器里直接读 SQLite，也不在客户端重新实现 Tag 唯一性、引用计数或树约束。页面决定“用户看见什么和能做什么”，服务器返回的 `ItemView` 是数据的权威展示模型。

当前界面是中文为主，面向单用户的资料库日常操作：浏览和阅读收藏、组织 Tag、保存常用查询、批量改 Tag、导入文件和管理上传选项。

## 2. 路由地图

路由解析集中在 [app-routes.ts](../src/web/app-routes.ts)。`/` 会跳到 `/home`；`/query` 会进入第一个已保存查询（没有就回 `/home`）；非法/失效的地址会退回一个安全的页面。

| 基础路径 | 页面 | 用途 |
|---|---|---|
| `/home` → 侧栏“主页” | 首页书架 | 以“精选”和自定义栏目的书架来发现内容。 |
| `/viewed` → “待读&已读” | 待读与已读 | 集中处理 `tbr/*` 待读和 `status/Viewed` 已读条目。 |
| `/rank` → “依作者Rank查询” | 作者 Rank 查询 | 用 `?rank=` 切换作者 Rank 视角的查询。 |
| `/query/<QueryViewID>` | 一般查询 | 仓库选项中的列表筛选、排序和展示模式。 |
| `/document/<ItemID>` | 文档 | 纯文本编辑，可刷新和前进后退。 |
| `/tags`、`/tags/<TagID>` → “标签管理” | Tag 管理 | 搜索 Tag、查看详情、管理名称/颜色/快捷顺序等。 |
| `/bulk-transform` → “批量转换” | 批量转换 | 先按筛选器找匹配项，再用 remove/append/replace 步骤批量修改 Tag。 |
| `/import` → “导入” | 导入 | 拖入/粘贴文件，用上传选项把文件导入为 Item，或在白板上整理。 |

在任一基础路径后可以叠加：

- `/manga-viewer/<ItemID>`：打开某个 Item 的阅读器。
- `/related-items/<ItemID>`：以某个 Item 为源的关联项列表。
- `/gallery-items/<ItemID>`：以某个 Item 为源的图库浏览。

### 多栏工作区

- 普通点击侧栏在活动栏打开页面。右键页面入口、一般查询或文档，选择「在右侧分栏打开」，会在最右侧追加并激活一栏。查询结果中的「在右侧分栏查看关联项」会紧挨发起操作的分栏右侧插入新栏，将后续栏顺次右移。
- 单栏时隐藏栏头。多栏时可通过栏头的分栏按钮将当前页面复制到最右侧。
- 最多四栏。拖动栏头换位，拖动分隔线调宽，双击分隔线均分相邻两栏。栏宽下限为 320px，空间不足时横向滚动。多栏时点 × 关闭，活动栏关闭后优先选中左邻。
- 最左栏使用浏览器 URL 及前进后退，其他栏保留自己的页面和子页返回入口。换位或关闭使最左栏变化时替换浏览器当前历史项。刷新后从当前标签页恢复布局，最左栏以地址栏为准。
- 图片、漫画和图书贴图编辑器全屏显示。导入和批量转换各自只开一份，重复打开会定位到已有栏。任务执行期间保留该栏，任务结束或停止并解锁后可以关闭。
- 各栏独立滚动、选择和分页。相同文档共享即时草稿、保存状态和冲突处理，光标和选区独立。相同的一般查询共享筛选、排序和展示模式。
- 每个 CoverFlow 视图在本栏右侧显示自己的详情、操作和标签编辑器。缩略图带只占本栏的预览区域。窄栏会缩减详情宽度，两栏同时使用 CoverFlow 时各自显示对应的右侧栏。

## 3. 页面与用户任务

### 3.1 首页、待读已读与 Rank

**首页 / 主页** 是用书架展示的发现页。它不只是一张固定列表：

- “精选”栏目按作者 Rank 组织，强调按发布时间从早到晚的推荐顺序。
- 用户保存的查询可以作为“自定义栏目”出现在首页。
- 页面有日期范围等筛选偏好，以及服务器状态摘要；这些界面偏好只影响本机，不是服务端数据模型。
- 首页会影响后续进入 Library 的初始查询条件，用户无需重新输入一遍筛选。

**待读&已读** 把两种常用状态集中到一页：“待读”是 `tbr/*` 类 Tag，“已读”是 `status/Viewed`。页面提供排序、tbr 权重、类型和时间范围等控制，适合清理阅读队列。它不是一个独立的表，仍然是普通 Item 通过 Tag 查询得到的结果。

**依作者Rank查询** 提供一个以作者 Rank 为参数的视角；`RankQueryBar` 切换 `?rank=` 并驱动同一套列表查询。这里的 Rank 值是查询条件的一部分，不改变 Item 本身。

### 3.2 一般查询（saved-query）

选择「添加筛选 → 全文搜索」，用空格分隔关键词。例如 `会议 计划` 可以同时命中标题里的「会议」和正文里的「计划」。筛选支持反选、组合和保存。查询结果中打开文档会进入编辑器，打开目录会定位到左侧树。

**文档**：侧边栏「一般查询」后显示文档树。每层先列目录，再列文档，各自按标题自然排序，同名按 ID 排序。点标题区按钮在顶层新建，右键目录或点行尾菜单在目录内新建。文档默认叫 `notitle`，支持同名。点击目录展开或收起，拖动行到目录或「文档」标题移动。展开状态保存在仓库选项中。删除目录会一并删除子树及正文，打开被删除文档的各栏都会返回主页。

**编辑**：点击文档打开右侧纯文本编辑器，点顶部标题重新命名。停止输入 500 ms 后自动保存，切换页面或按 Cmd/Ctrl+S 立即提交。失败的草稿保留在当前标签页内存，侧栏标记 `!`。版本冲突时可复制草稿，确认后载入最新版本。

“一般查询”是用户保存的列表状态：**筛选条件、排序、分组/展示设置**都可以随这个 Item 持久化，之后一键回到同样的列表。

- 查询保存在带 `sys/repository_options` 标签的 `repository-options` Item，筛选中的 TagID 和标签名称快照用于重建条件。
- 可以从侧栏“＋ 创建查询”新建、命名、删除；删除到只剩一个查询时不再显示删除入口。
- 在「一般查询」中用鼠标直接拖动查询行调整顺序。触控时长按 250 毫秒后拖动，短按打开，滑动滚动侧栏。松开时将顺序保存到仓库选项，点击行尾 × 可以确认删除。
- `/query/<id>` 对应仓库选项内的一个查询 ID。删除查询后，所有使用它的分栏回退到现有查询或 `/home`。

### 3.3 Library：列表、选择和条目操作

Library 是浏览一类 Item 的主工作区，也是查询条件、排序、选择、条目操作共同出现的地方。

- **三种视图**：网格（grid）、列表（list）、CoverFlow。它们展示同一批 `ItemView`，只是信息密度和封面展示方式不同；默认是网格。
- **列表栏**：显示和编辑当前筛选条件（Tag 过滤、属性过滤、日期/存在性等）、排序字段与方向、是否降序等。筛选结果通过 `/action` 的 listing 查询获得，分页用游标继续取。
- **筛选器**：Tag 过滤支持选择多个 Tag 并选择匹配模式；属性筛选支持等值/存在/对象匹配等查询；这些是 `FilterGroup`/`FilterRule` 的 UI 表达。
- **选择**：可以多选 Item，出现 selection 相关操作：批量加/移除 Tag、清除 Tag、打开标签/批量操作等。选择状态属于页面，不是数据关系。
- **列表条目菜单**：重命名、改 Tag、删除、打开详情/关联项等入口；具体可用项随 Item 的 role 和当前状态变化。
- **子项**：可以打开“子项窗口”查看直接子项并调整顺序；由于 `children` 是完整有序列表，调整顺序是写回完整数组，不是单独修改某个 child 的索引。
- **图片/书封显示**：image Item 有 blob 和派生封面；网格和 CoverFlow 会展示书封/书脊效果。

Library 的三种列表视图本身不实现业务查询：它们消费同一个经过 SQL 过滤/排序的 `ItemView[]`。理解列表结果要看 [backend.md](./backend.md) 的查询章节，理解“列表里为何有此字段”要看 [data-model.md](./data-model.md)。

### 3.4 阅读器、关联项和图库

- **MangaViewer**：从 Library 等位置打开单个 item 的阅读界面。它处理页/方向、阅读进度、阅读器设置（如页面布局、颜色/显示偏好）等；阅读位置和部分设置属于本机偏好。它是典型的“查看”任务，不改变 Item 的树关系。
- **RelatedItemsView**：围绕一个源 Item 展示有关联的条目，适合在同一主题/标签上下文里继续浏览；打开后仍可进入 Library 的阅读或条目菜单。
- **GalleryItemsView**：以图片为主的画廊浏览，用于查看图片子树或关联图片；同样使用 `ItemView` 的 `cover`/`blob` 等派生字段。
- 这些嵌套页面保留 base 路径的上下文（来源查询、来源 Tag 等），所以从它们返回不会丢失当前浏览上下文。

### 3.5 标签管理

标签管理页面用于维护整个 Tag 词汇表：

- 搜索 Tag（服务端 `searchTagPage` 分页）、在左侧列表选择 Tag；
- 查看某个 Tag 的详情：名称、颜色、快捷顺序等；`reference_count` 在 ItemView 中存在，但当前 Tag 管理界面不把它当作表单项。
- 编辑名称/颜色/顺序或删除 Tag；
- 看哪些 Tag 是快捷 Tag，以及它们的展示顺序；
- 被删除的 Tag 会从所有 Item 的标签列表里消失；相关引用计数由服务器维护。

Tag 的名字是 `title`，颜色/快捷顺序在 `attributes`；`reference_count` 是只读的服务器字段，不是用户填写的表单项。TagManager 的筛选/搜索只展示 Tag Item，不应把普通 Item 的标题当 Tag 搜索。

### 3.6 批量转换（Bulk Transform）

批量转换是“筛选一批 Item，按步骤修改它们的 Tags”的工作流：

1. 用筛选器找到匹配的 Item（显示匹配数，可重新查找）。
2. 添加步骤：`remove` 移除 Tag、`append` 追加 Tag、`replace` 把源 Tag 替换成目标 Tag。replace 还有“找不到源 Tag 时追加目标”或“什么都不做”的策略。
3. 预览：应用这些有序步骤后，实际会有多少 Item 变化，并列出计划；步骤顺序会影响结果。
4. 执行：页面会锁定 repository，分批更新（可设并发/解锁节奏），并显示已处理、失败、重新锁定等进度；完成后解锁。
5. 结果展示已更新、跳过、失败的计数；出错时也要恢复解锁，避免卡在锁定状态。

批量转换不是单一的服务端事务：它由前端编排多个 `lock` / `updateInLock` / `unlock` 调用；服务端提供匹配 predicate（`listingItemAdvancedIds` + `steps`）和更新原语。页面因此要说明“改了哪些”和“哪些没改”，而不是假设所有匹配项都变形。

### 3.7 导入与上传选项

导入页面的目标是**把文件变成资料库里的 Item**，而不只是上传 blob：

- 可以把文件或文件夹拖入，或粘贴/复制文件；白板里的节点表示待导入文件/文件夹/已上传项目。
- **上传选项**是保存的导入模板：名称、初始 tags、导入 steps、位置等。它们以 `kind='import-option'` 的 Item 存储，通过 `sys/repository_import_options` Tag 被页面识别。
- 文件拖到某个上传选项上会应用它的规则（例如设标题、加 Tag、执行批量步骤）；拖到空白处则按普通上传处理。
- **Import 白板**用于排列导入节点和上传选项，节点位置保存在 attributes 中，刷新后仍可恢复。白板信息和上传选项都是 Item/attributes 数据，前端只负责呈现与编排。
- 上传选项的编辑会使用和批量转换相同的步骤编辑/选 Tag 交互；步骤里保存的是 `TagSnapshot`（`id/title/attributes` 的轻量快照），不是完整 Tag Item，也不带 `reference_count`。
- 大文件上传先显示“正在上传”，然后才把生成的 Item 放进白板；失败会明确显示而不是留下半个 Item。

### 3.8 书架与图书贴图

首页和“已看”以书架构图展示条目：书封、书脊、阴影和翻开的书本效果是展示层，由 Item 的派生封面和 `book_texture` attributes 驱动。

存在“设定图书贴图”的对话框，用于为书籍配置/生成封面与书脊等展示素材。生成出来的纹理保存为 blob，并把 `book_texture` 的字段写回 attributes；`file_id` 等是旧领域字段名，但值是 v3 blob id。该功能仅影响展示，不改变 Item 的树和 Tag 关系。

### 3.9 ListingBar：列表筛选与排序

列表栏横跨 Library、首页等列表上下文，是用户编辑查询条件的地方：

- **TagFilterEditor**：选 Tag、按名称搜索、选择 all/any/none 等匹配语义。
- **属性/对象过滤编辑器**：属性的存在、等值、对象部分匹配、日期范围、子项数等条件。
- **日期过滤与排序**：发布日期/创建/更新日期、升降序、分页 limit。
- **保存/恢复**：各栏从仓库选项读取同一个查询的配置，输入变化立即在内存同步，300ms 防抖后通过统一的写入队列持久化。
- **旧数据保护**：浏览器 localStorage 有 `listing` 和版本号；当前 `LISTING_DATA_VERSION=3`，旧版本快照会被弃用，因为旧 TagID 可能已随 schema v1→v2 迁移重编号。

## 4. 跨页状态与客户端边界

### 4.1 URL 是主要页面状态

- 最左栏的基础页面、查询 ID、路由式阅读器、关联/图库来源用 URL 表示。其他栏的导航由工作区管理。
- `/rank?rank=...` 把 Rank 值放在查询串里。
- 局部筛选草稿、滚动锚点等是临时界面状态，不进入数据库。

### 4.2 服务器数据 vs 本机偏好

| 数据 | 存储位置 | 说明 |
|---|---|---|
| 收藏 Item、children、tags、Tag 定义、查询设置 | SQLite | 通过 `/action` 读写；服务器是权威。 |
| 一般查询、筛选、排序、视图模式 | `repository-options` 的 `attributes.queries` | 按查询 ID 共享。 |
| 分栏布局 | `sessionStorage['repository-workspace-v1']` | 保存栏顺序、页面地址、宽度比例和活动栏 ID。 |
| 列表偏好（排序/过滤草稿） | `localStorage['listing']`，带 `version` | 版本不匹配会回退默认；当前版本 3。 |
| 内容策略、侧栏折叠、文档字号 | `repository-options` 的 `sidebar` 和 `document_editor` | 各栏共享；内容策略适用于支持该条件的页面。 |
| 首页偏好 | `localStorage['home-preferences']` | 时间范围、待读排序/级别/类型等。 |
| 阅读器设置 | `localStorage['manga-viewer-settings']` | 页面显示偏好；阅读位置是 Item attributes 里的字段。 |
| 列表滚动锚点 | `sessionStorage['library-listing-anchors-v2']` | 按栏 ID、页面、查询与展示模式隔离。 |

读 Item 时，服务器返回日期字符串；`requestAction()` 会把 `ItemView` 的 `release_date`/`create_date`/`update_date` 还原为 `Date`。用户 attributes 中同名的普通字符串不会被当作 Item 日期转换。

### 4.3 前端不拥有的事情

- Tag 名称唯一性、`name_key`、Tag 不能带 tags/children；
- `reference_count` 的计算与维护；
- children 顺序的合法性和树的无环验证；
- 某个 filter 在 SQL 里的真实语义、分页游标；
- archive 结构和数据库迁移；
- blob 的 SHA-256 命名、purpose 到 location 的解析、缩略图/书封生成落点；前端用户上传不传 purpose，由服务器按默认 `source` 处理。

前端在需要这些结果时只调用服务器。界面上看到的是服务器的 `ItemView`；当服务器拒绝一次写入（例如对 Tag Item 调用了带 tags 的 `updateItem`），客户端把它显示为错误，而不是自行“修正”数据。

## 5. 共享 UI 的用途

不列具体 props；按用途分组：

- **Tag 搜索/选择/展示**：`TagSearchPicker`、`TagManager/QuickTagSetting`、`TagInfoBar`、`ItemQuickTags`、`QuickTagMenu`、`BulkTagPicker` —— 选一个 Tag、给 Item 改 Tag、编辑快捷 Tag、显示颜色和顺序。
- **列表/筛选**：`ListingBar` 的 Tag/属性/日期过滤编辑器、`TagFilterEditor`、`query` 相关 helper、`HomeShelf`、`Library` 的 grid/list/CoverFlow 视图 —— 查询条件、列表显示和分页。
- **Item 操作**：`ItemMenu`、`LibraryViewActions`、子项窗口、关联/图库视图、选择 helper —— 进入详情、改标题、改 Tag、调整子项顺序。
- **阅读和书封**：`MangaViewer`、`BookTextureDialog`、`BookshelfRow`、书封几何/贴图组件 —— 阅读、书封和书架的视觉呈现。
- **导航**：`QueryViews` 侧栏 —— 主页、已读、Rank、标签、批量转换、导入、保存查询的入口。
- **反馈/基础组件**：Loading、FailureLayout、Spinner、LedIndicator、segment progress、确认/菜单定位等 —— 加载、错误、进度与触屏交互反馈。

## 6. 读源码的入口

路由和页面选择看 [app-routes.ts](../src/web/app-routes.ts)、[Frame.tsx](../src/web/Frame.tsx)、[App.tsx](../src/web/App.tsx)。页面目录在 [src/web/views](../src/web/views)，共享组件在 [src/web/components](../src/web/components)，action 客户端边界在 [action.ts](../src/web/api/action.ts) 和 [action-response.ts](../src/web/api/action-response.ts)。本地偏好解析分别在 `listing-data.ts`、`home-preferences.ts`、`content-policy.ts`、`MangaViewer/settings.ts`、`library/shared/listing-anchor-storage.ts`。

推荐配合阅读：先看 [backend.md](./backend.md) 的 action 目录和 [data-model.md](./data-model.md) 的读写模型，再打开 `Frame.tsx` 看页面怎样消费它们。
