# ADR-001：选择 PDF.js + epubjs

- 状态：已接受
- 日期：2026-12-04
- 适用范围：PageDock 首版 PDF 与可重排 EPUB 阅读

## 背景

首版只支持 PDF 与可重排 EPUB，重点是小型可调整浮窗、PDF 页面宽度适配、PDF 原生文本选择，以及 EPUB 随宽度重排。需要在独立 renderer 和 Koodo 使用的 Kookit 之间做选择。

## 决策

- PDF 使用 `pdfjs-dist@6.5.438`。
- EPUB 使用 `epubjs@0.3.93`。
- 两种引擎都封装在 PageDock 自己的阅读组件/适配边界内；Electron 窗口和书库不直接依赖第三方对象。
- 固定版式 EPUB、扫描 PDF OCR 和同步仍按产品范围分别实现，不由引擎选择自动带入。

这两个包的 npm 元数据分别标注 PDF.js 为 Apache-2.0、epubjs 为 BSD-2-Clause；版本通过 `package-lock.json` 固定。

## 验证过程与观察

在 Apple Silicon macOS 开发环境中，通过真实 Electron 浮窗打开本地合成样本：3 页 PDF（不同页面尺寸、文字内容）和含 OPF、导航、XHTML、CSS 及多段正文的可重排 EPUB。验证包含文字层内容、浮窗缩放尺寸、宽度适配和 EPUB iframe 内容。该验证用于确认集成路径，不代表复杂真实书籍的兼容性评测。

### PDF.js + epubjs

- PDF.js 解析并绘制 3 页；`TextLayer` 生成可选择文字，能够读取样本文本。
- Electron 窗口从 `480×680` 调整到 `360×520` 时，PDF 页面宽度随阅读区域从约 `379px` 变为 `244px`，页面保持固定版式。
- EPUB 在 `360×520` 窗口下内容宽度约 `248px`，调整到 `520×680` 后约 `423px`；正文随可用宽度重排，未出现横向溢出。
- Vite 生产构建输出约 1.02 MB 的 JS、1.27 MB 的 PDF worker 和 235 KB CSS（未压缩）；构建出现大 chunk 提示，后续可按 PDF/EPUB 分开动态加载。

### Kookit

验证使用 Kookit `dev` 源码提交 `1f5ac8d`。它也能显示同一 EPUB 和 PDF 样本，并随窗口宽度调整。单独接入需要额外遵守宿主约定：

- PDF.js 必须在 Kookit bundle 执行前设置到 `window.pdfjsLib`。
- `GeneralRender` 通过文档级 `#page-area` 查找阅读 iframe；宿主容器需使用该 ID。
- EPUB 章节资源会经由 `blob:` URL 获取；CSP 的 `connect-src` 必须允许 blob 请求。
- `renderTo()` 负责建文档/章节列表，宿主还要显式跳到章节，并在 resize 重建 rendition 时保存、恢复 `getPosition()` / `goToPosition()`。
- GitHub 源码的 Rollup 配置输出目录硬编码为 Windows 下 Koodo 项目路径，验证时必须在隔离的临时克隆中改输出目的地。旧开发依赖与 TypeScript peer 范围冲突，普通 `npm install` 报 `ERESOLVE`；加 `--legacy-peer-deps` 后才可构建。
- Kookit 声明 AGPL-3.0-or-later。构建出的完整 UMD 文件约 3.6 MB，且仍需宿主提供 PDF.js；源码项目未发布可直接安装的 npm 包。

## 选择原因

PageDock 首版只需要两种格式。独立引擎已能满足本地样本验证，职责分明，支持直接使用 PDF.js 的 text layer 和 EPUB 的 XHTML reflow。它减少 Kookit 对宿主 DOM ID、全局变量、CSP、resize 重建和本地构建补丁的依赖，也避免为了 PDF/EPUB 将其所有格式支持和 AGPL 代码带入项目。

## 后果

- PageDock 自己实现 PDF/EPUB locator 归一化、目录 UI、位置持久化、搜索/OCR overlay 和 resize 生命周期。
- PDF.js worker 要与 `pdfjs-dist` 精确同版本；构建需保留 worker 文件。
- EPUB renderer 使用 iframe 和本地 archive 资源；需要继续验证真实 EPUB 的 CSS、字体、图片、内部链接和章节位置。
- 若未来增加 MOBI、AZW3、漫画等格式，或发现独立 EPUB/PDF 兼容性不足，可重新评估 Kookit；重新评估时必须处理 AGPL 许可、宿主契约和可复现构建。

## 尚未验证

本次未使用复杂真实书籍或扫描件；未验证 PDF outline/搜索 UI、复杂表格/旋转页、EPUB 嵌入字体、加密文档、内存峰值和长时间阅读。OCR 采用单独的 Vision helper 方案，不属于本 ADR 的 renderer 验证范围。
