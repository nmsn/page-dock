<div align="center">

<img src="docs/assets/readme/icon.png" width="128" alt="PageDock 应用图标" />

<h1>PageDock</h1>

<p><strong>macOS 上的浮窗 PDF / EPUB 阅读器。</strong></p>

<p>把一本书留在屏幕边缘，随时回来，随时离开。</p>

<p>
  <strong>简体中文</strong> · <a href="README.md">English</a>
</p>

<p>
  <img src="https://img.shields.io/badge/version-0.1.0-6255CC?style=flat-square" alt="Version 0.1.0" />
  <img src="https://img.shields.io/badge/macOS-13%2B%20%C2%B7%20Apple%20Silicon-0C0D10?style=flat-square" alt="macOS 13 或更高版本，Apple Silicon" />
  <img src="https://img.shields.io/badge/Electron-45-47848F?logo=electron&logoColor=white&style=flat-square" alt="Electron 45" />
  <img src="https://img.shields.io/badge/license-MIT-6255CC?style=flat-square" alt="许可证：MIT" />
</p>

<p>
  <img src="https://img.shields.io/github/stars/nmsn/page-dock?style=flat-square&color=6255CC" alt="GitHub stars" />
  <img src="https://img.shields.io/badge/status-beta-62C994?style=flat-square" alt="状态：beta" />
  <img src="https://img.shields.io/badge/PRs-welcome-62C994?style=flat-square" alt="欢迎 PR" />
</p>

<p>
  <a href="https://github.com/nmsn/page-dock/releases/latest">
    <img src="https://img.shields.io/badge/⬇%20下载-PageDock%20for%20macOS-6255CC?style=for-the-badge" alt="下载 PageDock for macOS" />
  </a>
</p>

<p>
  <a href="#下载"><strong>下载</strong></a> ·
  <a href="#功能">功能</a> ·
  <a href="#使用指南">使用指南</a> ·
  <a href="#开发">开发</a>
</p>

</div>

![PageDock 书库、PDF 阅读器与 EPUB 阅读器](docs/assets/readme/hero.png)

## 为什么是 PageDock？

大多数阅读器都希望你“回到它那里”。PageDock 反过来：它把一本书留在屏幕边缘，置顶显示，并记住你停下的位置。

- **边工作边读。** 不必切换应用，PDF 或 EPUB 就在手边。
- **回来就能继续。** 书库中的每本书都会恢复上次的阅读位置和缩放，EPUB 的外观设置也会被记住。
- **扫描件也能搜。** 用 Apple Vision 在本地完成 OCR，不上传、不需要账号。

> PageDock 目前为 0.1.0 版本，仍在持续开发中。界面目前为简体中文。

## 功能

### 阅读

- **PDF** — 适配宽度滚动、可选中文字层、目录、搜索与 50–250% 缩放。
- **EPUB** — 可重排文字、章节导航、搜索，以及字体、行距、字色和背景色设置。
- **进度** — 页码、滚动位置和 EPUB 位置按书保存。

### 浮窗

- 阅读器始终置顶。
- 把窗口拖到屏幕**左缘或右缘**附近，会自动吸附。
- 指针移开后，吸附的窗口会收起成一条细边；移到细边上或按全局快捷键即可恢复。
- `⌥⇧R` 随时显示或隐藏阅读器，可在 **书库 → •••** 中修改。

### 本地 OCR

- 用 Apple Vision 为扫描版 PDF 生成可选中、可搜索的文字，全部在你的 Mac 上完成。
- 支持**简体中文**、**English** 和**中英混合**。
- 可识别当前页或整本书，结果会缓存。
- 保留原始版面，也可以切换到**重排**视图。

### 书库

- 添加单个 PDF/EPUB 文件，或递归扫描整个目录。
- 刷新书库以发现变动或丢失的文件；文件丢失后可重新定位，进度不丢。
- 从书库移除一本书，不会删除原文件。
- 深色/浅色主题，以及 EPUB 字体、颜色、背景和行距偏好。

## 下载

**系统要求：** macOS 13 或更高版本，Apple Silicon。

1. 从 [GitHub Releases](https://github.com/nmsn/page-dock/releases/latest) 下载最新的 `PageDock-<version>-arm64-mac.zip`。
2. 解压，把 **PageDock** 拖到**应用程序**文件夹。
3. 首次启动时，macOS 可能因为应用未经公证而阻止打开。前往**系统设置 → 隐私与安全性**，点击**仍要打开**。

PageDock 会自动检查更新，在后台下载，并在你重启应用时安装。

> 应用已签名，但未经 Apple 公证。界面目前为简体中文。

## 快速上手

1. 打开 PageDock，会看到书库窗口。
2. 点击**文件**添加 PDF/EPUB，或点击**扫描目录**递归导入整个文件夹。文件会留在原来的位置。
3. 点击一本书，在阅读器中打开。
4. 把阅读器拖到屏幕左缘或右缘附近，窗口会吸附；指针移开后收进边缘。
5. 在任何地方按 `⌥⇧R` 显示或隐藏阅读器。
6. 用**目录**跳转章节，用**更多 → 搜索当前文档**搜索，用**更多 → OCR** 识别扫描版 PDF。

## 使用指南

### 书库

- **文件** — 添加一个或多个 PDF/EPUB 文件。
- **扫描目录** — 递归导入目录中的所有 PDF/EPUB。重复扫描同一目录会更新已有条目，并保留阅读进度。
- **••• → 刷新书库** — 检查文件是否还在，并更新变动过的文件。
- **右键点击书目 → 从书库移除…** — 删除这本书及其进度、OCR 缓存和 EPUB 索引，原文件不受影响。
- **文件丢失** — 点击那一行重新定位文件，进度会保留。

### 阅读器

- **PDF** 以适配宽度的滚动模式打开，文字可以选中。用 **A− / A＋** 缩放，用**目录**跳转大纲，用底部进度条快速翻页。
- **EPUB** 会随窗口宽度重新排版。用**目录**在章节间跳转；可以调整字体、行距、字色和背景色。
- **更多 → 搜索当前文档** 会搜索 PDF 原生文字、OCR 文字和 EPUB 章节。点击结果即可跳转。
- 书库中的书会自动保存阅读位置和 PDF 缩放；EPUB 的外观设置会全局保存。

### 浮窗与吸附

- 阅读器始终置顶，不会被其他窗口盖住。
- 把窗口拖到当前屏幕的左缘或右缘附近，会自动吸附；窗口尺寸和吸附方向会在下次启动时恢复。
- 指针离开吸附的窗口后，窗口会在片刻后收起成一条细边。把指针移到细边上，或按全局快捷键，即可恢复。
- 在任何地方按 `⌥⇧R` 显示或隐藏阅读器。在**书库 → ••• → 隐藏 / 恢复阅读窗**中修改快捷键。

### OCR

1. 从书库打开一本扫描版 PDF。
2. 选择**更多 → OCR 语言**，然后点击**识别当前页**或**识别整本**。
3. 识别完成后，页面保留原始版面，并新增可选中文字；点击**重排文字**可切换到干净的重排视图。

<p align="center">
  <img src="docs/assets/readme/ocr-reflow.png" width="360" alt="OCR 重排视图" />
</p>

<p align="center"><sub>扫描页的 OCR 重排视图</sub></p>

OCR 结果按书、页和语言缓存，并会参与文档搜索。

### 快捷键

| 操作 | 位置 | 快捷键 |
| --- | --- | --- |
| 显示 / 隐藏阅读器 | 任何地方 | `⌥⇧R`（可修改） |
| 打开选中的书 | 书库 | `Enter` 或 `Space` |
| 打开书目右键菜单 | 书库 | 右键或 `Shift+F10` |
| 提交搜索 | 阅读器搜索 | `Enter` |

### 偏好设置

- **主题** — 在书库工具栏切换深色或浅色。
- **EPUB 字体** — 使用原书字体或系统字体。
- **EPUB 行距** — 按原书设置，或 1.2–2.0。
- **EPUB 字色与背景** — 深色模式下各有四种选择。
- **缩放** — 50–250%；PDF 缩放按书保存。

## 截图

<table>
  <tr>
    <td width="50%"><img src="docs/assets/readme/reader-pdf-body.png" alt="PDF 阅读器，文字可选中" /></td>
    <td width="50%"><img src="docs/assets/readme/reader-epub.png" alt="EPUB 阅读器，文字可重排" /></td>
  </tr>
  <tr>
    <td align="center"><sub>PDF · 可选中文字、目录与进度</sub></td>
    <td align="center"><sub>EPUB · 随窗口宽度重新排版</sub></td>
  </tr>
</table>

## 数据与隐私

- 书籍**按原位置引用**，PageDock 不会复制或上传它们。
- OCR 使用 Apple Vision 在本地完成。
- 没有账号、没有统计、没有遥测。唯一的网络请求是 GitHub 更新检查。
- 数据位于 `~/Library/Application Support/page-dock/`：书库数据库、阅读位置、OCR 缓存和设置。
- 从书库移除一本书会删除它的阅读进度、OCR 缓存和 EPUB 索引，但不会删除原文件。

## 常见问题

<details>
<summary>macOS 提示无法打开 PageDock</summary>

PageDock 没有经过 Apple 公证。打开**系统设置 → 隐私与安全性**，找到 PageDock 的提示，点击**仍要打开**。只需操作一次。

</details>

<details>
<summary>全局快捷键不起作用</summary>

可能是 `⌥⇧R` 被其他应用占用了。打开书库，点击 **•••**，在**隐藏 / 恢复阅读窗**中换一个快捷键。

</details>

<details>
<summary>书目显示文件丢失</summary>

文件被移动或重命名了。点击那一行，重新选择文件的位置。PageDock 会保留阅读进度和 OCR 缓存。

</details>

<details>
<summary>数据保存在哪里？</summary>

在 `~/Library/Application Support/page-dock/`。其中包含 `page-dock.db`（书库、进度和 OCR 缓存）、`settings.json`（偏好设置和快捷键）和 `page-dock-window.json`（窗口状态）。

</details>

<details>
<summary>如何卸载 PageDock？</summary>

把 PageDock 拖到废纸篓。如果还想删除书库、阅读位置和 OCR 缓存，再删除 `~/Library/Application Support/page-dock/`。

</details>

<details>
<summary>支持 Intel Mac 吗？</summary>

暂不支持。当前构建面向 Apple Silicon（`arm64`）。

</details>

<details>
<summary>能打开受 DRM 保护的 EPUB 或带密码的 PDF 吗？</summary>

不能。受 DRM 保护的 EPUB、带密码的 PDF 和固定版式 EPUB 暂不支持。

</details>

## 开发

PageDock 使用 Electron、React、TypeScript、PDF.js、epubjs，以及一个 Swift 编写的 OCR 辅助程序。

**环境要求：** macOS 13+（Apple Silicon）、Node.js 22.12+、pnpm 11.7.0、Xcode Command Line Tools。

```sh
pnpm install
pnpm run dev
```

打包、签名、更新和测试版构建见 [docs/development.md](docs/development.md)，架构说明见 [docs/technical-plan.md](docs/technical-plan.md)。

欢迎提交 Issue 和 PR。较大的改动建议先开 Issue 讨论。贡献说明见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 尚未支持

- Windows 和 Linux
- Intel Mac
- 受 DRM 保护的 EPUB 和带密码的 PDF
- 固定版式 EPUB
- 云同步、批注和高亮

## 许可证

[MIT](LICENSE) © 2026 nmsn

第三方软件及许可证见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。
