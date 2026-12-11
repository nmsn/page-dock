# ADR-002：自签名证书 + GitHub Releases 实现应用内更新

- 状态：已接受
- 日期：2026-12-09
- 适用范围：macOS 独立 App 的签名、分发与应用内更新

## 背景

首版不申请 Apple Developer 账号，同时需要把应用打包成独立 App，并在应用内检查、下载和安装更新。macOS 的 Squirrel.Mac 只安装签名与当前运行应用一致的新版本，所以约束是：签名身份必须在每个版本之间保持稳定。

## 决策

- 用 `electron-builder` 打包为 zip，输出到 `release/`。`pnpm run dist` 只打包，`pnpm run release` 打包并上传到 GitHub Release。
- 用登录钥匙串中的自签名证书 `PageDock Code Signing` 签名，不公证、不申请时间戳。它的 designated requirement 绑定证书，而不是某一次构建，所以 Squirrel.Mac 接受后续版本。
- 用 `electron-updater` 以 GitHub Releases 为更新源。`pnpm run release` 通过 `gh` 创建正式 Release 并上传 zip、blockmap 和 `latest-mac.yml`，已安装的应用立即能看到更新。
- 更新体验：启动 15 秒后检查一次，之后每 4 小时检查；后台下载；下载完成后窗口底部出现"重启更新"提示，列表页和阅读页都有，也可以退出时自动安装。后台检查失败保持安静，手动检查失败给出中文原因。
- 开发模式不连接更新服务，列表页显示"（开发模式）"。

## 选择原因

| 方案 | 结果 |
|---|---|
| Ad-hoc 签名（`identity: "-"`） | designated requirement 只绑定单次构建的 cdhash，新版本无法通过校验，不能原地更新 |
| Apple Developer ID + 公证 | 首次启动没有 Gatekeeper 拦截，体验最好，但需要付费账号和公证流程 |
| 自签名证书 + GitHub Releases | 不需要账号即可原地更新；代价是首次启动需要用户手动放行 |
| 不做应用内更新，手动下载替换 | 实现最简单，但每次升级都要用户自己替换 App |

首版选择第三种。它的额外风险是：持有 `.p12` 和密码的人可以签出被已安装应用接受的更新，因此证书和 GitHub 账号都属于发布凭据。

## 验证过程与观察

在 Apple Silicon macOS 开发环境中，用本地 HTTP 服务模拟更新源，连续完成 0.1.0 → 0.1.1 → 0.1.2 → 0.1.3 → 0.1.4 → … → 0.1.7 的更新：

- `electron-builder@26.18.0` 接受自签名身份，产物通过 `codesign --verify --deep --strict`，hardened runtime 默认开启，OCR 辅助程序和 `.node` 模块都包含在签名内。
- 手动检查 → 下载 → `update-downloaded` → `quitAndInstall()`：ShipIt 约 0.7 秒完成替换，约 2.4 秒后重新启动到新版本。
- 自动检查（启动 15 秒后）、完整下载和退出时安装（`autoInstallOnAppQuit`）都正常。
- 差分下载生效：一次更新"完整 151,749 KB，实际下载 2,947 KB（2%）"，约 2 秒完成。
- `electron-updater@6.8.11` 有一个缺陷：差分下载的服务器中途断开时，主进程抛出未处理的错误并弹出系统对话框。升级到 `6.8.12` 后同一场景会记录日志并回退到完整下载。
- `spctl` 拒绝该应用，符合预期：它没有 Apple 签发。
- 用最终配置 `npm run dist` 启动打包后的应用，更新源指向真实的 GitHub Releases：线上还没有 Release 时，后台检查保持安静，手动检查显示"检查更新失败。"。
- 向 GitHub Release 的真实上传：`pnpm run release` 创建带 zip、blockmap 和 `latest-mac.yml` 的正式 Release；0.1.0 应用检查到 0.1.1，后台下载完成后出现"重启更新"，退出安装，重新启动后版本为 0.1.1。

这些结果说明签名链路和安装流程在本机可用，不代表其他 Mac 上的首次安装体验，见"尚未验证"。

## 后果

- 证书必须备份。丢失后，已安装的应用不会再接受新版本，用户需要手动下载一次。备份位置和恢复命令见 README 的 "Packaging and updates"。
- 另一台 Mac 首次启动会被 Gatekeeper 拦截，需要到"系统设置 → 隐私与安全性"点"仍要打开"。
- 只产出 arm64 的 zip，没有 DMG，也没有 Intel 构建。
- 打包版和开发版共用 `~/Library/Application Support/page-dock`。
- 以后改用 Apple Developer ID 时：修改 `mac.identity`，去掉 `timestamp: none`，补充公证配置。

## 尚未验证

- 带隔离属性的真实下载安装，以及应用内更新之后在另一台 Mac 上 Gatekeeper 的表现。
- 已安装的自签名版本能否原地升级到 Developer ID 签名的版本；如果不能，那次升级需要用户手动下载。
