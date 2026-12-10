# 浮窗式 PDF / EPUB 阅读器技术方案

> 状态：产品范围已确认；首版采用 PDF.js + epubjs，决策见 [ADR-001](decisions/001-rendering-engine.md)。
> 目标：作为 macOS Apple Silicon 自用开发版的产品与工程蓝图。本文中的版本号应在实际开工时选用当期兼容的稳定版，并锁定依赖。

## 1. 产品目标

开发一个适用于 macOS 的轻量浮窗阅读器，首版支持 PDF 和可重排 EPUB。用户可以把阅读窗拖到当前显示器四角自动吸附、置顶显示，调整窗体尺寸和文档缩放，并通过按钮或可配置的全局快捷键快速隐藏/恢复。

核心体验要求：

- PDF 使用固定页面布局，默认纵向滚动并适配窗体宽度。
- EPUB 使用连续滚动和可重排排版，窗体宽度变化时文字自动换行。
- 扫描 PDF 支持用户手动启动本地 OCR；识别后既能保留 PDF 原版面并搜索/复制文字，也能切换到重排文本。
- 文档只保留在用户指定路径；应用不复制或上传原始书籍文件。
- 首版不实现账户、远程同步、文件系统实时监视、PDF 密码支持或 DRM 内容支持。

## 2. 已确认的产品决策

| 决策 | 首版约定 |
|---|---|
| 平台和硬件 | macOS，Apple Silicon，先匹配开发机当前系统 |
| 分发 | 独立 App；自签名 + GitHub Releases 应用内更新，不建设 App Store、不做 Apple 公证，见 [ADR-002](decisions/002-self-signed-updates.md) |
| 应用技术栈 | Electron + React + TypeScript |
| 主窗口 | 单一 BrowserWindow；书库列表与阅读器为两种视图 |
| 阅读模式 | 始终置顶；拖到当前显示器四角附近自动吸附；窗口可自由拖动和调整大小 |
| 显示器/全屏 | 按当前显示器吸附；不跨 macOS 桌面空间，不覆盖全屏应用 |
| 隐藏 | 当前阅读视图按钮或可修改的全局快捷键；切换焦点时不自动隐藏 |
| 窗口持久化 | 书库和阅读视图共用同一位置与尺寸，恢复最后一次的角落和 bounds |
| 书籍来源 | 单文件打开或递归扫描用户选定目录；仅手动刷新，不常驻监视目录 |
| 文件存储 | 默认引用原文件，不复制到应用私有书库 |
| 文件丢失 | 保留书目和阅读记录，提示文件不可用并允许重新定位 |
| PDF | 滚动阅读、固定页面、自动适配宽度；支持页面原文和 OCR 后文本视图 |
| EPUB | 只支持无 DRM 的可重排 EPUB；连续滚动；固定版式 EPUB 暂不支持 |
| OCR | macOS Vision 本地识别；用户主动触发；手选简体中文、英文或混合文本 |
| 同步 | 首版不做同步；首版数据结构不额外预留同步协议 |

建议默认尺寸为约 `480 × 680` points，建议最小尺寸为 `320 × 360` points；均应可调整。该初值是实现建议，可在视觉原型阶段按实际样本微调。

## 3. 推荐技术栈

| 层 | 建议方案 | 用途 |
|---|---|---|
| 桌面运行时 | Electron | BrowserWindow、全局快捷键、文件选择、主/渲染进程隔离 |
| UI | React + TypeScript | 书库、浮窗工具栏、阅读状态、OCR 控件 |
| 开发构建 | Vite + Electron 启动脚本 | Web 热更新与桌面主进程联调 |
| PDF 引擎 | PDF.js (`pdfjs-dist`) | 页面解析与绘制、文本层、目录、页面搜索和文字选择 |
| EPUB 引擎 | epubjs | EPUB 压缩包、元数据、目录、章节 XHTML 和位置标识处理 |
| 本地元数据 | SQLite（Electron 主进程访问） | 书目索引、阅读位置、OCR 结果索引 |
| OCR | Swift helper + Apple Vision | 对 PDF 页面图像识别并返回文本与页面坐标 |
| PDF 搜索/标注坐标 | PDF.js text layer + OCR overlay | 原生文字层与 OCR 文字层统一在页面坐标系中展示 |

依赖版本在实现时通过 lockfile 固定。不要把 PDF.js worker 当成普通 UI 资源遗漏在生产构建中；PDF.js 主模块与 worker 必须版本一致。

## 4. PDF/EPUB 引擎技术验证

已用相同的本地合成 PDF/EPUB 样本完成初步验证，并采用 PDF.js + epubjs。阅读器仍通过本项目自己的 renderer adapter 隔离第三方 API，保持将来替换或增加引擎的空间。样本验证结果与限制记录在 [ADR-001](decisions/001-rendering-engine.md)。

### 4.1 候选方案

| 方案 | 优点 | 需要验证的点 |
|---|---|---|
| PDF.js + epubjs（已选） | 格式职责清晰；实际样本已验证页面绘制、文字层、EPUB 重排与 resize | 目录、CFI/位置恢复、搜索和 PDF OCR 视图由本项目适配层实现 |
| Kookit（备选） | 同一 renderer 提供 PDF/EPUB；样本可显示并随宽度调整 | AGPL-3.0-or-later；需要宿主先设置 PDF.js 全局、提供 `#page-area` 容器和 blob CSP；GitHub 源码构建有旧工具链/Windows 输出路径耦合 |

Kookit 源码与关键实现：

- [BookHelper renderer 分发](https://github.com/koodo-reader/kookit/blob/dev/src/helpers/bookHelper.ts)
- [EPUB renderer](https://github.com/koodo-reader/kookit/blob/dev/src/renders/EpubRender.ts)
- [EPUB loader](https://github.com/koodo-reader/kookit/blob/dev/src/libs/epub-loader.ts)
- [本地 EPUB 实现](https://github.com/koodo-reader/kookit/blob/dev/src/libs/epub.js)
- [PDF renderer](https://github.com/koodo-reader/kookit/blob/dev/src/renders/PdfRender.ts)
- [PDF 转文本 renderer](https://github.com/koodo-reader/kookit/blob/dev/src/renders/PdfTextRender.ts)

Kookit 的公开代码中，普通 EPUB 由 `EpubRender` 处理，固定版式 EPUB 会走固定版式 renderer；PDF 默认由 `PdfRender` 处理，转换为文本时走 `PdfTextRender`。PDF.js 由宿主页面提供给 Kookit，而不是 Kookit `package.json` 的依赖。Kookit 内部 EPUB loader 使用 JSZip，解压失败时可切换到 fflate，并调用自身的 EPUB 实现处理 package、目录和章节资源。

本项目首版不支持固定版式 EPUB，因此验证重点是常见可重排 EPUB。引擎比较不能仅用一份无图片的 EPUB 作结论。

### 4.2 验证样本与选择标准

首轮验证使用本地生成的 3 页 PDF 和一个包含 OPF、导航、XHTML、CSS 与长段落的 EPUB。两条路线均成功显示；PDF.js text layer 可读到样本文字，PDF 页面和 EPUB 内容都随浮窗宽度变化。具体窗口尺寸、build 产物和 Kookit 的集成要求记录在 [ADR-001](decisions/001-rendering-engine.md)。

后续实现仍需使用更丰富的真实样本验证：

1. 普通可搜索 PDF：目录、嵌入字体、图片、横向页和旋转页。
2. 扫描 PDF：简体中文、英文和中英混排页面。
3. 可重排 EPUB：章节内链接、CSS、图片、嵌入字体和复杂段落。
4. 损坏/不规范 EPUB：记录失败信息和恢复方式；不要求首版兼容所有变体。

在发布可用版本前，还需验证大文件打开时间、可见页渲染、目录跳转、阅读位置保存/恢复、搜索、OCR overlay、内存释放和打包 worker 路径。若未来扩展更多文件格式，或独立引擎在真实书籍上出现明显兼容缺口，再重新评估 Kookit；重新评估时复核其 AGPL 义务和宿主集成成本。

## 5. 系统架构

```mermaid
flowchart LR
    User[用户]
    Window[单一主窗口\nReact：书库 / 阅读视图]
    Main[Electron 主进程]
    DB[(SQLite\n用户数据目录)]
    Files[原始 PDF / EPUB\n用户目录]
    Engine[Renderer Adapter\nPDF / EPUB]
    PDFJS[PDF.js]
    EPUB[EPUB renderer]
    OCR[Swift OCR helper\nApple Vision]
    Cache[(OCR 缓存文件)]

    User --> Window
    Window -->|受限 IPC：扫描/打开| Main
    Main --> DB
    Main --> Files
    Main --> Window
    Window --> Engine
    Engine --> PDFJS
    Engine --> EPUB
    Window -->|OCR 页面请求| Main
    Main --> OCR
    OCR -->|文本 + 坐标| Main
    Main --> Cache
    Main -->|IPC 结果| Window
    Window -->|阅读位置| Main
    Main --> DB
```

### 5.1 进程职责

**Electron 主进程**

- 创建并管理单一主窗口；根据书库/阅读模式切换置顶，控制角落吸附、窗口显隐和全局快捷键。
- 通过文件选择器取得文件/目录授权，扫描目录、读取 stat、更新书目记录。
- 独占 SQLite 写入，验证 renderer 发来的 IPC 参数。
- 启动和管理 Swift OCR helper，执行超时、取消、临时文件清理与缓存写入。

**React 渲染进程**

- 书库界面、最近阅读和不可用文件状态。
- 阅读工具栏和格式 renderer adapter。
- PDF 页面渲染、EPUB iframe/章节布局、OCR 结果显示。
- 只调用窄接口 IPC；不直接访问 Node 文件系统或数据库。

**Swift OCR helper**

- 使用 Vision 的 `VNRecognizeTextRequest` 读取本地页面图像。
- 返回结构化结果：识别文本、置信度、页面归一化 bounding box、语言和耗时。
- 不访问网络、不保留临时图像；单次任务结束后由主进程清理输入文件。

### 5.2 模块边界

建议代码布局：

```text
src/
├── app/                    # React 入口、路由、窗口页
├── library/                # 目录扫描、书库视图、metadata
├── reader/
│   ├── core/               # 阅读器状态与定位协议
│   ├── adapters/           # PdfAdapter、EpubAdapter
│   ├── pdf/                # PDF 页面、文本层、OCR overlay
│   ├── epub/               # EPUB 章节 iframe 与排版
│   └── controls/           # 缩放、目录、位置控制
├── storage/                # renderer 可用的数据 DTO 与 IPC client
└── shared/                 # IPC DTO、格式和 locator 类型
main/
├── windows/                # main/library/reader window factory
├── ipc/                    # 按域注册和校验 IPC
├── library/                # 文件系统操作与目录扫描
├── database/               # SQLite schema、migration、repository
└── ocr/                    # Swift helper 启动、任务与缓存
native/vision-ocr/          # Swift Vision helper 源码
```

## 6. 窗口与交互设计

### 6.1 窗口结构

- **单一主窗口**：React 在书库列表和阅读视图之间切换；阅读视图置顶，书库视图恢复普通层级。窗口切换不新建原生窗口，bounds 和角落吸附状态保持不变。
- 使用不透明窗口，不做透明伪装或跨全屏覆盖。
- 主窗口可调整大小；拖动区域与工具按钮分开设置，按钮不应触发窗口拖动。

### 6.2 角落吸附

1. 监听主窗口结束拖动后的 bounds；书库和阅读视图共享吸附状态。
2. 使用窗口中心点确定目标显示器；读取该显示器 `workArea`，避免菜单栏和 Dock。
3. 若窗口边界距某个角落小于吸附阈值（建议 24 points），将其贴到相应角落并保留 12 points 内边距。
4. 窗口拖离角落后解除吸附；吸附只是位置快捷操作，窗口仍可自由移动。
5. `resize` 时保持用户当前角落锚点，避免窗体变宽后漂离该角。
6. 记忆最后使用的尺寸、角落与缩放。恢复时重新校验 bounds 与当前 `workArea` 的交集，外接显示器已断开时移回主显示器。

### 6.3 置顶和显隐

- 阅读视图通过 Electron `setAlwaysOnTop(true, "floating")` 将主窗口设为普通窗口层级之上；返回书库时恢复普通层级。
- 默认只在当前 macOS 桌面空间显示；不设置跨所有 Spaces 可见。
- 不进入其他应用的全屏 Space，也不覆盖全屏应用。
- 全局快捷键由主进程 `globalShortcut` 注册；默认建议 `Option+Shift+R`，设置页允许更改。
- 注册失败时提示组合冲突，并允许重试；窗口关闭时解除已注册的快捷键。
- 快捷键和阅读视图按钮共用同一个 `toggleWindowVisibility` 状态路径。
- 切换焦点不隐藏窗口；快捷键/按钮是唯一隐藏触发器。

### 6.4 阅读控件

工具栏首版提供：目录/返回书库、缩小、放大、100% 重置、适应宽度、OCR（扫描 PDF）、原页/重排文本切换。阅读位置变化后节流保存，窗口关闭和应用退出前再做一次最终保存。

## 7. 文档读取与显示

### 7.1 PDF

- 用 PDF.js 从本地路径对应的文件数据创建 PDF document；密码文件首版明确提示不支持。
- 按需创建页面，不一次性 rasterize 整本 PDF。使用可见区域 + 少量相邻页预渲染，离开缓冲范围的页面释放 canvas。
- 每页按 PDF 原始纵横比绘制；滚动模式使用容器宽度/页面宽度计算 scale，窗体 resize 后重算 viewport 并重绘。
- PDF.js text layer 负责原生文字选择、复制、搜索。页面图形仍维持 PDF 原布局，不做重排。
- 目录来自 PDF outline；阅读位置以页码、页内偏移或 PDF.js destination 保存。
- 页级任务有取消/过期保护，快速 resize 时丢弃旧 viewport 渲染结果。

### 7.2 EPUB

- 读取 ZIP 容器中的 `META-INF/container.xml`、OPF package、manifest、spine、navigation 和章节 XHTML/资源。
- 按 spine 顺序在 iframe 中展示 XHTML；图片、CSS、字体资源须以 archive 内资源路径解析，不执行外部文件路径。
- 普通 EPUB 文本采用 CSS reflow；reader column 宽度跟随浮窗宽度，字号/行高由阅读设置控制。
- 首版仅可重排 EPUB；检测到 `pre-paginated` 固定版式时显示明确提示，而不是错误地套用文字重排。
- 以 EPUB CFI 或所选引擎等价 locator 记录位置；目录跳转和重新打开应回到同一章节附近。

### 7.3 Renderer adapter 接口

引擎差异必须收在适配层，不让窗口/书库代码依赖某个第三方库 API：

```ts
type Locator =
  | { format: "pdf"; page: number; offset?: number; zoom?: number }
  | { format: "epub"; cfi: string; href?: string; fraction?: number };

interface ReaderAdapter {
  open(source: BookSource, options: ReaderOptions): Promise<void>;
  render(container: HTMLElement): Promise<void>;
  getLocator(): Locator | null;
  goTo(locator: Locator): Promise<void>;
  setViewport(width: number, height: number): void;
  setZoom(value: number): void;
  search(query: string): Promise<SearchResult[]>;
  close(): Promise<void>;
}
```

PDF 和 EPUB 各实现一个 adapter。adapter 还需要提供目录、加载状态、选区文本和错误事件；界面不直接访问 `pdfjsLib` 或 EPUB engine 私有对象。

## 8. OCR 方案

### 8.1 流程

1. 用户在扫描 PDF 上选择“识别页面/本书”。默认先识别当前页；允许之后扩展为整本队列。
2. PDF.js 将目标页按 OCR scale 绘制到 canvas，再输出临时 PNG/JPEG。
3. renderer 通过 IPC 把临时图像数据和页码、语言发给主进程；主进程限制图像大小、检查格式并写入临时目录。
4. 主进程启动 Swift helper。helper 用 Vision `VNRecognizeTextRequest` 识别，语言选择来自用户设置（简体中文、英文、中文+英文）。
5. helper 返回行级或词级文本、置信度与归一化 bounding box。主进程验证 JSON 结构、响应大小和请求 id 后回传。
6. renderer 生成 OCR cache，并将结果应用到 PDF 的两种视图。

### 8.2 原版面可搜索视图

- 页面视觉内容仍由 PDF.js 绘制。
- 对原生 text layer 已覆盖的页面直接使用 PDF.js 的 text content；扫描页面则把 OCR bounding box 映射到 viewport 坐标，叠加透明/不可见但可选择的文字节点。
- OCR 叠层不能挡住原页点击、批注或翻页；需支持 DOM selection、复制、查找和辅助功能。
- 坐标变换要覆盖 PDF 页面旋转、裁切、缩放和 devicePixelRatio。

### 8.3 重排文本视图

- 从 PDF.js 原生 text layer 或 OCR 结果生成页级段落，再按页顺序组织为可滚动文本。
- 保留页码锚点，提供返回 PDF 原页的操作；重排位置按页码 + 段落偏移保存。
- 列顺序、表格、页眉页脚和复杂版面识别会有损；界面明确标注这是提取/识别文本，而非 PDF 原版面。

### 8.4 OCR 缓存和错误处理

- 缓存键至少包含 `bookId/fileFingerprint + page + language + Vision/helper version`。
- 文件 fingerprint 变化时旧缓存失效；提供单页和整本缓存清除。
- 任务可显示进度、暂停/取消；单页错误不应阻断整本任务。
- helper 超时、语言不可用或进程崩溃时返回明确错误；临时文件在成功、失败和取消路径都清理。
- OCR 不自动上传图像。首版应用自身不发起 OCR 网络请求。

## 9. 本地数据设计

SQLite 文件放在 Electron `app.getPath("userData")` 下。原始 PDF/EPUB 不复制。数据库只存索引和用户状态。

### `books`

- `id TEXT PRIMARY KEY`：应用生成的稳定 UUID。
- `path TEXT NOT NULL`：当前原始文件路径。
- `format TEXT NOT NULL`：`PDF` 或 `EPUB`。
- `title TEXT`、`author TEXT`：从元数据提取；失败时回退文件名。
- `size INTEGER`、`modifiedAt INTEGER`、`fingerprint TEXT`：文件变化检测和 OCR 缓存失效。
- `availability TEXT NOT NULL`：`available` / `missing`。
- `addedAt INTEGER`、`lastReadAt INTEGER`。
- 对规范化 path 建唯一索引，目录刷新时避免重复加入同一条路径。

### `reading_positions`

- `bookId TEXT PRIMARY KEY REFERENCES books(id)`。
- `locatorJson TEXT NOT NULL`：PDF 页码/偏移或 EPUB locator/CFI。
- `updatedAt INTEGER NOT NULL`。

### `ocr_page_cache`

- `cacheKey TEXT PRIMARY KEY`、`bookId TEXT`、`page INTEGER`、`language TEXT`、`engineVersion TEXT`。
- `text TEXT NOT NULL`、`boxesJson TEXT NOT NULL`、`createdAt INTEGER NOT NULL`。
- 可以独立存为 JSON 文件并在 SQLite 记录路径；若使用 SQLite，需控制单次写入与备份体积。

### `app_settings`

保存最后窗口状态、全局缩放、OCR 语言、快捷键、已授权目录等设置。不得保存远程同步 token（首版无远程同步）。

### 文件扫描规则

- 只按 `.pdf` 和 `.epub` 扩展名（大小写不敏感）纳入。
- 用户手动选择一个或多个扫描根目录，刷新时递归遍历；默认不跟随符号链接，避免循环和意外越权。
- 扫描和元数据提取放在后台任务中，列表逐条更新；刷新取消不会清空既有记录。
- 文件找不到时标记 `missing`、保留 `books` 与 `reading_positions`；用户重新定位后更新同一条 `bookId`。
- 对同一路径只保留一条记录。首版不做跨路径内容 hash 去重，避免大文件全量读盘。

## 10. IPC 与安全边界

- `contextIsolation: true`、`nodeIntegration: false`；renderer 不暴露通用 Node API。
- preload 只暴露明确 API，例如 `library:scan`、`library:refresh`、`reader:open`、`reader:save-position`、`window:snap`、`window:toggle-visibility`、`ocr:run`、`ocr:cancel`。
- 每个 IPC handler 校验参数类型、长度、路径、格式、页码和 OCR 图像大小；主进程不接受任意 SQL、任意 shell 命令或任意目标路径。
- 数据库只由主进程连接和写入；SQL 使用参数化查询。
- OCR Swift helper 只由主进程以固定可执行路径和参数启动，不拼接用户输入到 shell 字符串。
- EPUB 的 XHTML/CSS 在隔离 iframe 中渲染；不允许其访问 Electron API。外部链接通过受控的系统浏览器打开。
- 只读取用户通过系统文件选择器/目录选择器明确授权的本地文档。

## 11. 错误和状态

| 情况 | 处理 |
|---|---|
| 文件损坏或格式不支持 | 显示文件名和可理解错误；保留书目记录 |
| 引用文件不存在 | 显示 missing 状态，提供重新定位 |
| EPUB 固定版式或 DRM | 提示首版不支持；不尝试绕过 DRM |
| PDF 密码保护 | 提示首版不支持密码 PDF |
| PDF 页面渲染失败 | 保留页导航，显示单页错误和重试操作 |
| OCR 语言未安装/不可用 | 列出系统可用语言或说明下载/系统限制，不清空已有缓存 |
| 全局快捷键冲突 | 保持窗口按钮可用，提示冲突并允许修改快捷键 |
| 显示器断开或分辨率变化 | 夹限窗口位置到主显示器 workArea，保留用户尺寸（受 min/max 限制） |

## 12. 实施阶段

### 阶段 0：阅读引擎验证（已完成）

已用本地合成样本对比 PDF.js + epubjs 与 Kookit，并在 [ADR-001](decisions/001-rendering-engine.md) 记录选择。当前 ReaderView 已接入 PDF.js 和 epubjs；复杂真实文档兼容性仍需在后续打磨阶段验证。

### 阶段 1：窗口骨架（基础版已实现）

已实现单一 BrowserWindow、阅读视图置顶/书库视图普通层级、四角吸附、resize 保持角落、bounds/角落恢复和快捷隐藏/恢复。后续仍需在多显示器、应用全屏和断开显示器场景中验证。

### 阶段 2：本地书库（基础版已实现）

已实现单文件加入、递归目录扫描、手动刷新、SQLite 书目索引、缺失文件标记和重新定位。书籍原文件保持原地；真实大目录扫描性能和权限错误提示仍需打磨。

### 阶段 3：PDF 与 EPUB 阅读（基础 renderer 和位置保存已接入）

已接入 PDF.js 页面滚动/适宽/text layer、epubjs 可重排连续滚动、SQLite locator 保存/恢复、EPUB navigation/PDF outline 目录跳转，以及 PDF 原生文本和 EPUB 章节文本搜索。EPUB 位置恢复、目录跳转和两种格式的搜索已用合成样本运行验证；PDF 页码/偏移恢复与 PDF outline 仍需复杂真实文档验证。后续完成 renderer adapter 接口接线、长文档虚拟化和缓存释放。

### 阶段 4：OCR（本地单页/整本流程已实现）

已实现 Swift Vision helper、当前页和整本 PDF 的手动顺序 OCR、页级缓存、原页透明可选择文字层、搜索集成和重排文本视图。样本验证了英文识别与缓存命中；取消会在当前页任务结束后停止后续页面。后续验证真实中英扫描样本、崩溃恢复，以及正式安装包中的 helper 资源配置。

### 阶段 5：打磨

完善键位冲突处理、错误信息、快捷操作、窗口状态恢复、真实书籍兼容性；整理本机开发启动、构建与数据备份说明。

## 13. 完成标准

首版可认为完成，需要满足以下可观察标准：

1. 能打开单个 PDF/EPUB，也能递归扫描所选目录并手动刷新；不会复制原文档。
2. 可重排 EPUB 能显示目录并在改变浮窗宽度后重新换行；关闭重开后回到原位置。
3. PDF 滚动模式能显示连续页面；调窗宽后维持页面纵横比并适配宽度；普通 text layer 能选择、复制和搜索文字。
4. 浮窗能拖到当前显示器四角吸附、置顶、自由 resize；切换焦点不自动隐藏；快捷键和按钮都能隐藏/恢复。
5. 扫描 PDF 手动执行本地 OCR 后，可切换原版面文字层和重排文本；页码锚点往返正确；重新打开可命中有效缓存。
6. 文件丢失后保留书目和位置，重新定位不会产生重复记录。
7. Reader renderer 无 Node 权限；IPC 对路径、格式、页码和载荷大小进行校验。
8. 窗口位置在显示器变化后仍可见；应用不覆盖全屏应用。

## 14. 主要风险与缓解

- **阅读引擎兼容性**：初步 smoke 已通过，但复杂 EPUB 资源和 PDF 特性覆盖不足。继续用真实样本验证并保持 renderer adapter 边界。
- **PDF OCR overlay 坐标**：旋转、crop 和缩放容易导致文字偏移。统一保存归一化页面坐标，通过 PDF.js viewport transform 映射，并覆盖多种页面方向验证。
- **扫描 PDF 资源占用**：整本 OCR 与整本 canvas 渲染会占用大量内存。按页队列、可取消、限制并发和缓存，并延迟释放离屏页面。
- **目录扫描耗时**：大型目录会阻塞 UI。主进程异步遍历，分页/逐项报告进度，支持取消与手动刷新。
- **macOS 原生 helper 调试/打包**：Swift 二进制与 Electron app 架构必须一致。首版限定 Apple Silicon；把 helper 构建、调用和返回协议单独验证。
- **浮窗与 macOS Spaces**：系统版本会影响全屏空间和窗口层级行为。按确认范围只支持当前桌面空间，不承诺覆盖全屏应用，并在开发机验证。
- **许可证**：首版采用的 PDF.js 为 Apache-2.0、epubjs 为 BSD-2-Clause。若未来引入 Kookit 或计划公开分发，需重新审查所有依赖许可证和分发义务。

## 15. 参考

- Koodo Reader 项目中 PDF.js 初始化：[`index.html`](../index.html)
- Koodo Reader 中 `BookHelper.getRendition()` 使用与 OCR worker 注入：[`viewer/component.tsx`](../src/containers/viewer/component.tsx)
- Koodo Reader 中 PDF/分页分类：[`common.ts`](../src/utils/common.ts)
- Kookit 源码：[`koodo-reader/kookit`](https://github.com/koodo-reader/kookit)
- PDF.js：[`mozilla/pdf.js`](https://github.com/mozilla/pdf.js)
