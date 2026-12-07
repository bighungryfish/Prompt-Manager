# Prompt Manager

Prompt Manager 是一个本地优先的提示词工作台。你可以按项目整理常用提示词，边读边评，保存值得复用的版本。接入 Codex 等支持 MCP 的 Agent 后，也可以直接用一句话查找、优化或评分，再回到桌面客户端核对结果。

**App 与 MCP 版本 0.1.1** · Windows x64 · macOS 14.4+（Apple Silicon / Intel）· MIT

## 选择使用方式

| 方式 | 适合谁 | 第一次使用 |
| --- | --- | --- |
| **桌面端 + MCP（推荐）** | 希望有可视化面板，能直接查看 Agent 的修改、对照版本和核对评分 | 安装并打开桌面端，再按下文接入随包的 MCP。Windows 可在安装向导里选择目录，Mac 默认安装到「应用程序」。[下载桌面端](https://github.com/bighungryfish/Prompt-Manager/releases/latest) |
| **仅 MCP** | 主要通过 Codex 等 Agent 管理提示词 | 安装 Node.js 22.13+，解压 MCP 压缩包并连接 Agent。首次启动服务会自动创建空工作区，可直接让 Agent 创建第一条提示词。[下载 MCP](https://github.com/bighungryfish/Prompt-Manager/releases/latest/download/Prompt-Manager-MCP.zip) |

两种方式使用同一份本机数据库。先通过 MCP 创建提示词，再在同一台电脑、同一系统账户下打开桌面端，项目、正文、已保存的版本和评分会直接出现在面板中。若设置过 `PROMPT_MANAGER_DB`，两端需指向同一个绝对路径。

## 示例

假设客服收到一张只写着「急！请马上回复！」的工单，该给它什么优先级？下面用「客服工单分类」演示如何整理提示词、修改判断规则、核对差异并给草稿打分。

### 1. 项目管理

首次打开是空工作区。新建「客户体验」项目，从项目右侧的 `···` 菜单添加「工单处理」模块，再从模块菜单新建「客服工单分类」。写好初稿后点击 **保存版本**，填上备注，之后就能在 **版本存档** 中找到这份初稿。

![项目管理界面。左侧项目树展开了「客户体验」的管理菜单，右侧显示「客服工单分类」的初稿和保存备注。](docs/images/project-management.png)

### 2. Markdown 编辑

回到 **提示词** 页签，勾选 **Markdown 预览**，就能在正文里直接编辑标题、列表和加粗文字。把初稿里的「用户催促时，标记为高优先级」改为三条规则，明确只有催促语、没有说明实际影响时，优先级填「待确认」。

![Markdown 编辑界面。「分类规则」按列表展示，三种优先级以粗体标出，下方是要求返回 JSON 的输出说明。](docs/images/markdown-editor.png)

### 3. 版本对比

点击 **展开对照**，选择刚保存的初稿，勾选 **高亮差异**。两栏会切换为纯文本。左侧绿色标出草稿新增的三条规则，右侧红色标出初稿中被替换的一行。

![版本对比界面。左侧是可编辑的当前草稿，右侧是只读的初稿，新增和删除的优先级规则逐行对齐。](docs/images/version-comparison.png)

### 4. 提示词评分

点击 **提示词评估**，左侧保留可滚动的草稿，右侧按五个维度打分。本例的五项平均分是 **88/100**。在「修改建议」中记下下一步要补的规则，例如同一工单同时涉及支付和物流时，应该怎样选主分类。

![提示词评估窗口。左侧显示本次评分对应的正文，右侧显示五项分数、平均分 88 和修改建议。](docs/images/prompt-review.png)

## 平台与安装

| 入口 | 如何开始 | 数据保存在何处 |
| --- | --- | --- |
| 浏览器快速体验 | 下载或克隆仓库，用现代浏览器打开 `dist/index.html`，保留同目录资源 | 当前浏览器的本地存储 |
| Windows 桌面端 | 下载 `Prompt-Manager-Windows-x64-Setup.exe`，在安装向导选择目录，通过开始菜单启动。也可用 ZIP 便携版 | 当前 Windows 用户的 SQLite 工作区 |
| macOS 桌面端 | 下载 `Prompt-Manager-macOS-universal.pkg`，安装后在「应用程序」打开；也可用通用架构 ZIP | 当前 macOS 用户的 SQLite 工作区 |

可以直接从本仓库体验网页或构建客户端。可下载的安装包以 [GitHub Releases](https://github.com/bighungryfish/Prompt-Manager/releases) 为准。Windows 桌面端依赖 Edge WebView2 Runtime 和 .NET Framework 4.6.2 或更高版本。Mac 构建包含本地签名，详见 [macOS 构建与验收说明](macos/README.md)。

### Mac 首次安装时提示「Apple 无法验证」

当前 0.1.1 的 Mac 安装包未经 Apple 公证。如果确认文件来自本项目的 [GitHub Release](https://github.com/bighungryfish/Prompt-Manager/releases/tag/v0.1.1)，并信任该文件，可按以下步骤继续：

1. 双击下载的 PKG。看到截图所示类型的「未打开」警告时，点击 **完成**。
2. 打开 ** → 系统设置 → 隐私与安全性**，下滑到「安全性」，找到显示该安装包名称的提示，点击 **仍要打开**。
3. 根据系统提示确认身份，再点击 **打开**，跟随安装向导完成安装。如果首次启动 App 也出现相同提示，可对 Prompt Manager 本身重复以上操作。

如果没有看到按钮，重新尝试打开文件后再回到该设置页。受管理的 Mac 可能需要联系管理员。[Apple 官方操作说明](https://support.apple.com/zh-cn/102445)

## 日常使用

| 想完成的事 | 在哪里操作 |
| --- | --- |
| 整理不同业务的提示词 | 以「项目 → 模块 → 提示词」组织。项目和模块旁的 `···` 菜单用于新建或管理子项；侧栏可以按项目名搜索。 |
| 编辑带 Markdown 的长提示词 | 勾选**Markdown 预览**，在同一区域直接编辑渲染后的内容。草稿自动保存，复制图标复制完整 Markdown 原文。 |
| 看清两版差异 | **展开对照**后，两侧显示纯文本。可以拖动分隔线、打开差异高亮，或折叠相同行。 |
| 记录提示词质量 | **提示词评估**从目标清晰度、指令完备度、结构可执行性、歧义控制、稳健性五项打分，每项 0–100 分，五项等权。评分对应当时的正文。 |
| 管理历史版本 | 在 **版本存档** 中按名称或备注搜索。点击版本名称可查看完整备注、正文和分项评分，点击未评或部分评分的单元格可补评。行末的 **···** 菜单可以将此版本用于新草稿或删除它。 |
| 找回误删内容 | 在侧栏**回收站**恢复项目、模块和提示词。支持批量恢复和彻底删除。 |
| 更新客户端 | 在 **设置 → 检查更新** 查看新版。带有应用内更新器的桌面端可直接 **下载更新**，下载期间可以继续编辑。校验通过后，返回设置即可安装。0.1.1 及更早的客户端需从 Release 手动升级一次。 |

Windows 安装版和便携版均在原目录更新 App 与随包 MCP。选择 **重启并更新** 后，客户端退出，更新成功后从原位置重新启动。当前 Windows 程序尚未签名，部分设备首次启动新版时会显示系统安全确认。若程序目录不可写、文件被占用或磁盘不支持事务替换，设置中提供手动下载入口。单独下载的 MCP 包仍可从 Release 更新。

macOS 系统安装版在设置中下载并校验 PKG，再由 **打开系统安装器** 交给 macOS 安装到原系统位置。安装器可能要求管理员确认。便携版若将 App 和配套的 `mcp` 放在同一专用文件夹中，可在磁盘支持原子交换、目录可写且 Gatekeeper 批准新版时原地更新、重启。当前未经 Apple 公证的发行包可能需要按上方 Mac 安装说明手动升级。正在运行的 Agent 请在升级后重新连接 MCP，以载入新版。

## 让 Agent 管理同一个工作区

调用 MCP 需要 **Node.js 22.13 或更高版本**。MCP 首次启动时会自动创建空工作区。已有 SQLite 工作区会直接复用。若从早期仅有 WebView2 数据的 Windows 原型升级，请先打开一次桌面端，完成旧数据迁移。

在包含已构建的 `mcp/` 的发行目录中运行以下命令，获取带有本机绝对路径的 stdio 配置。若使用源码，先执行下方的 MCP 构建步骤。

```sh
node mcp/build/server.cjs --print-config
```

将输出的 `prompt-manager` 条目加入 Agent 的 MCP 配置。使用 Codex CLI 时，也可以在该目录直接注册：

通过安装向导安装后，Windows 的 `mcp` 目录就在所选安装目录中；macOS 安装包把它放在 `/Library/Application Support/Prompt Manager/mcp`。请在包含 `mcp` 的目录执行命令。

**Windows PowerShell**

```powershell
codex mcp add prompt-manager -- (Get-Command node).Source (Resolve-Path mcp/build/server.cjs).Path
```

**macOS**

```sh
codex mcp add prompt-manager -- "$(command -v node)" "$PWD/mcp/build/server.cjs"
```

连接后可以这样使用：

> 在空工作区创建「客户体验」项目和「工单处理」模块，然后新建「客服工单分类」，正文写「根据工单内容判断问题类型，并引用原文说明依据」。

> 在「客户体验」中找到「客服工单分类」，按五项标准评分。保留原有 JSON 字段，给我一份优化稿，先让我看。
>
> 将这份优化稿写回草稿，重新评分，把理由一起保存，再存一个名为「增加优先级规则」的版本。

内置优化与评分技能改编自 Prompt Optimizer 的历史 MIT 模板，由 Agent 配置的模型执行。手动编辑和评分可以离线使用。通过 Agent 处理的正文会交给其配置的模型；服务本身无需额外的模型 API Key。并发更新时，服务会检查所评或所改的正文是否仍与读取时一致。[MCP 接入、工具与技能说明](mcp/README.md)

## 数据、备份与迁移

| 平台 | 默认数据库 |
| --- | --- |
| Windows | `%LOCALAPPDATA%\Prompt Manager\workspace.sqlite3` |
| macOS | `~/Library/Application Support/Prompt Manager/workspace.sqlite3` |
| Linux（仅 MCP） | `$XDG_DATA_HOME/Prompt Manager/workspace.sqlite3`，未设置时使用 `~/.local/share/Prompt Manager/workspace.sqlite3` |

备份或迁移时，先退出桌面端并停止连接该库的 MCP 服务，再复制数据库。恢复前保留目标工作区的备份。可使用 `PROMPT_MANAGER_DB` 为桌面端与 MCP 指定同一个绝对路径。旧版 Windows 客户端首次升级时会迁移原 WebView2 工作区。浏览器体验版独立存储，清除浏览器站点数据会清除该工作区。

## 从源码构建与验证

```sh
git clone https://github.com/bighungryfish/Prompt-Manager.git
cd Prompt-Manager
```

**Windows x64**。安装 Node.js 22.13+ 后，在 PowerShell 运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File desktop/build.ps1
```

脚本会准备 MCP 依赖并校验下载的 WebView2 SDK。输出为 `desktop/build/Prompt Manager/Prompt Manager.exe` 和同目录上一级的 Windows 发行包。

制作带路径选择和卸载向导的安装包，需要 NSIS 3。执行 `desktop/build-installer.ps1`，在 `desktop/build/` 获取 `Prompt-Manager-Windows-x64-Setup.exe`。默认安装在当前用户的 `%LOCALAPPDATA%\Programs\Prompt Manager`。

**macOS**。安装 Xcode Command Line Tools 及 macOS 14.4+ SDK。在 Mac 上运行：

```sh
npm ci --prefix mcp
npm run build --prefix mcp
bash macos/build.sh
```

输出为 `macos/build/Prompt Manager.app`、通用架构 ZIP 和 PKG。PKG 将应用装入 `/Applications`。当前应用使用本地签名，PKG 尚未使用 Developer ID 签名或办理 Apple 公证。只需桌面应用时可直接运行 `bash macos/build.sh --app-only`。

**开发与测试**。修改编辑器源码后重建前端资源。开发 MCP 时运行协议测试。Mac 原生窗口及剪贴板的验证步骤见 [macOS 说明](macos/README.md)。

```sh
npm ci --prefix editor
npm run build --prefix editor
npm ci --prefix mcp
npm run build --prefix mcp
npm test --prefix mcp
```

运行 `npm run package --prefix mcp` 可生成 `mcp/build/Prompt-Manager-MCP.zip`。ZIP 包含服务、内置技能、接入说明与许可，解压后无需安装 npm 依赖。打包在 Windows 使用系统 tar.exe，在 macOS、Linux 使用 zip。

| 目录 | 内容 |
| --- | --- |
| `dist/`、`editor/` | 工作台界面、Markdown 编辑、版本对照以及编辑器构建入口 |
| `desktop/`、`macos/` | Windows 和 macOS 原生宿主、工作区桥接与打包脚本 |
| `mcp/` | stdio 服务、管理工具、优化与评分技能及协议测试 |

更新检查优先读取 GitHub 最新正式版，遇到 API 限流时从官方仓库读取 `updates/stable.json`。桌面更新器只处理官方仓库的新版正式发行包，在安装前校验 SHA-256。浏览器体验版沿用发布页下载入口。

维护者发布新版时，同步更新 `dist/index.html` 中的 `client-version`、`mcp/package.json` 与锁文件中的项目版本，并运行 MCP 测试核对协议返回值。将 Windows、Mac 两套安装包与 ZIP 以及 `Prompt-Manager-MCP.zip` 上传到草稿 Release，再将它发布为 Latest。发布后执行 `node updates/sync-stable.mjs vX.Y.Z`（将版本号替换为实际标签）并提交生成的清单。脚本从 GitHub 读取五个公开文件的大小和 SHA-256。维护者遇到匿名 API 限流时可在本机设置 `GH_TOKEN` 再执行。

## 参考项目 · Prompt Optimizer

Prompt Manager 的提示词优化流程和评分量表参考了 [Prompt Optimizer（linshenkx/prompt-optimizer）](https://github.com/linshenkx/prompt-optimizer)。感谢上游作者及贡献者。两份内置 MCP 技能基于该项目 [MIT 许可时期的模板](https://github.com/linshenkx/prompt-optimizer/tree/93c37090846dd7ba9619a0ebc152f205624df9f1) 适配，并补充了本地草稿、版本与评分写回流程。具体参考文件和许可见[优化技能](mcp/skills/optimize/SKILL.md)及[评分技能](mcp/skills/evaluate/SKILL.md)。

## 参与贡献与许可

遇到问题时，欢迎在 [Issues](https://github.com/bighungryfish/Prompt-Manager/issues) 提供客户端版本、操作系统、复现步骤及预期结果。提出新功能时，可以描述你在管理哪类提示词，以及当前在哪一步遇到了困难。提交改动请附验证步骤；界面改动欢迎附截图。

项目原创代码与 Logo 使用 [MIT 许可证](LICENSE)。编辑器依赖见[第三方许可清单](editor/THIRD-PARTY-LICENSES.txt)。优化和评分技能各自附有[优化模板许可](mcp/skills/optimize/LICENSE)和[评分模板许可](mcp/skills/evaluate/LICENSE)。发行包附带相应的第三方声明。
