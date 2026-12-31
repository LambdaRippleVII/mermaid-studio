# Mermaid Studio

面向中文用户的 Mermaid 图表编辑器，提供源码编辑、实时预览、项目管理与可选 AI 助手。当前发布目标为 Windows 10/11 x64。

## 功能

- **可视化编辑：** Monaco 源码编辑、Mermaid 13 实时渲染、源码补全、图形与源码双向高亮。
- **大型图表导航：** 画布滚轮缩放、拖动平移、框选、交互缩略图、节点上下游聚焦。
- **语义大纲：** 浏览符号树、查找定义与引用、按 Mermaid 语义重命名节点。
- **多文件工作区：** 打开文件夹及 `.mmd` / `.mermaid` 文件，使用多标签、文件树、搜索、独立撤销历史和可调面板。
- **主题与布局：** 主题、连线样式、模块颜色覆盖、分层与泳道布局。偏好保存在本机。
- **导出与分享：** PNG（1× 至 4×）、SVG、源码、Markdown、剪贴板与 Mermaid Live Editor 分享链接。分享链接会编码完整源码；分享前请检查内容是否适合公开。
- **AI 助手（可选）：** 多服务商、多模型与模型参数；全文与选区上下文、多轮工具、附件和修改差异预览。任何改动都由用户确认后应用。密钥仅留在运行内存。

## 下载与安装

从 [GitHub Releases](https://github.com/LambdaRippleVII/mermaid-studio/releases) 下载 Windows 中文安装包。桌面版更新器读取 GitHub Release 中的 `latest.json` 和安装器资产，不再依赖独立更新服务器。便携版解压后直接运行 `mermaid-studio.exe`。Windows 需要 WebView2 Runtime，Windows 10/11 通常已预装。

自动更新包已经过 Tauri updater 签名；Windows Authenticode 代码签名尚未配置，系统仍可能显示 SmartScreen 提示。发布说明和校验信息应以对应 Release 页面为准。

## 快速开始

1. 打开一个 `.mmd` / `.mermaid` 文件，或打开包含这些文件的文件夹。
2. 在源码栏编辑 Mermaid；画布会自动更新。点击图形可定位源码，滚轮缩放，空格拖动平移。
3. 用顶部「新建图表」创建空白 Mermaid 文档，或直接打开已有文件。
4. 用「导出」保存图像、SVG、源码或 Markdown。
5. 需要 AI 时，打开「设置」添加兼容 OpenAI Chat Completions 的服务商和模型。选择支持工具调用的模型；浏览器版本还需要服务端允许 CORS。

常用快捷键：`Ctrl+O` 打开文件、`Ctrl+Shift+O` 打开文件夹、`Ctrl+S` 保存、`Ctrl+F` 查找、`Ctrl+H` 替换、`Ctrl+Shift+F` 项目搜索、`Ctrl+Space` 补全、`F2` 重命名、`F12` 跳转定义、`Ctrl+Z` 撤销。

### AI 数据与隐私

发送消息时，助手会获得当前图表全文、当前选区、对话历史以及本轮添加的附件；选区只是重点提示，允许对文件任意位置提出修改。其他项目文件不会自动提交。模型服务商会收到实际发出的提示词和附件，请按其隐私政策管理数据。

助手最多运行 48 轮对话、192 次工具操作。修改以整份源码差异和图形预览呈现，只有点击应用后才写入编辑器；它不会自行保存磁盘文件。API 密钥不写入 localStorage。

## 软件更新

Windows 桌面版启动 5 秒后自动检查更新，无更新和网络失败不弹窗。顶部“检查更新”可手动检查，也可关闭启动检查。先下载并验证签名，再点击安装；安装前检查所有打开文件的未保存状态。Windows 安装过程会退出并重启应用。

更新源采用 `https://github.com/LambdaRippleVII/mermaid-studio/releases/latest/download/latest.json`。GitHub Actions 在推送 `v*` 标签后执行检查、测试、签名构建并创建 Release。私钥通过 GitHub Actions Secret 提供，不能提交到仓库；丢失后无法向已安装客户端签发更新。

## 从源码构建

环境：Node.js 24、npm、Rust MSVC 工具链、Microsoft C++ Build Tools、Windows SDK 和 WebView2 Runtime。

```powershell
npm ci
npm run check
npm run build
npm test
npm run tauri -- dev
```

生成 Windows NSIS 发布包：

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = "C:\安全目录\mermaid-studio-updater.key"
npm run tauri -- build --bundles nsis
```

输出位于 `src-tauri/target/release/bundle/nsis/`。项目 Playwright 配置使用已安装的 Microsoft Edge；桌面冒烟可单独运行 `STUDIO_DESKTOP=1 npx playwright test tests/desktop.spec.ts`。Rust 单元测试：

GitHub Release 发布需要在仓库 Secrets 中配置 `TAURI_SIGNING_PRIVATE_KEY` 和 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`，然后推送形如 `v0.2.3` 的标签。

```powershell
cd src-tauri
cargo test --locked --offline
```

## 项目所用许可与鸣谢

本项目使用 Mermaid 作为图表解析、语义分析和渲染的基础。**感谢 Mermaid 项目及其维护者提供优秀的开源图表工具。** Mermaid 按 MIT License 发布；项目主页：[mermaid-js/mermaid](https://github.com/mermaid-js/mermaid)。本程序是独立编辑器，与 Mermaid 官方无隶属或背书关系。

我们也感谢 Monaco Editor、Svelte、Tauri、Lucide、DOMPurify、pako、diff 和相关开源维护者。直接依赖各自依其仓库附带的 MIT、Apache-2.0 或其他许可证分发；请以对应依赖包中的许可证和通知文件为准。应用没有因为 Mermaid 使用 MIT 就自动整体采用 MIT 许可证；仓库若未单独附本项目 LICENSE 文件，本项目自有代码的再分发许可不由此 README 推定。

构建/分发时须保留第三方软件要求的版权声明和许可证文本。Mermaid 的 MIT License 原文见其仓库 `LICENSE`。

## 支持

欢迎通过 GitHub Issues 提交问题，并附上 Windows 版本、复现步骤以及脱敏后的 Mermaid 最小示例。不要上传 API 密钥或私密图表。
