# 通过 Agent 管理 Prompt Manager

安装 **Node.js 22.13 或更高版本**。默认推荐 **桌面端 + MCP**，可以在面板中查看 Agent 创建的正文、版本及评分。如果只用 Agent，下载并解压 [MCP 独立包](https://github.com/bighungryfish/Prompt-Manager/releases/download/mcp-v1.1.0/Prompt-Manager-MCP.zip)，保留完整的 `mcp/` 目录。

独立包首次由 Agent 启动时会创建空工作区。有现成的 SQLite 工作区时会直接读取。以后在同一系统账户下安装并打开桌面端，就能看到之前的提示词。使用桌面端 0.1.0 随包的旧服务，或需要迁移早期 Windows WebView2 数据时，请先打开一次桌面端。

## 连接

在发行包中包含 `mcp/` 的目录打开终端，运行：

```sh
node mcp/build/server.cjs --print-config
```

这条命令输出使用本机绝对路径的 JSON。将其中的 `prompt-manager` 条目加入 Agent 的 MCP 配置并重新连接。若客户端按字段配置，传输选择 **stdio**，命令填输出的 `command`，参数填 `args`，整条文件路径作为一个参数。移动发行包后重新生成配置即可。

使用 Codex CLI 时，在包含 `mcp/` 的目录执行以下对应命令，然后让 Agent「列出我的项目」。第一次返回空列表是正常的，接着可以让它创建项目、模块和提示词。

Windows PowerShell：

```powershell
codex mcp add prompt-manager -- (Get-Command node).Source (Resolve-Path mcp/build/server.cjs).Path
```

macOS / Linux：

```sh
codex mcp add prompt-manager -- "$(command -v node)" "$PWD/mcp/build/server.cjs"
```

从源码使用时先在仓库根目录运行：

```sh
npm ci --prefix mcp
npm run build --prefix mcp
npm test --prefix mcp
```

## 试用

可以对 Agent 说：

- “在所有项目里找出和客服工单有关的提示词，列出项目、模块和名称。”
- “优化『客服工单分类』。保留 JSON 输出要求，先给我看候选稿。”
- “把我选定的候选稿应用到草稿，按五项标准评分，写回分数和理由，最后保存一个版本。”

管理工具以 ID 定位项目、模块和提示词。`list_workspace` 与 `search_prompts` 用于查找，`get_prompt` 返回原文和已有版本目录。更新正文或评分需要同时提供读取时的原文，草稿已经变化时服务会返回冲突。移入回收站可以恢复；永久清理条目还要传入名称，删除存档需要传入标题。

## 内置技能

`optimize_prompt` 和 `evaluate_prompt` 同时提供为 MCP 工具和提示模板，以兼容仅支持工具调用的 Agent。它们返回本地技能及目标草稿，模型在 Agent 侧完成推理。成绩和候选稿由独立的写入工具保存。技能本身也可通过 `resources/list`、`resources/read` 离线读取。

- [优化技能](skills/optimize/SKILL.md)保留原意、占位符、输入输出和用户指定的约束。
- [评分技能](skills/evaluate/SKILL.md)按目标清晰度、指令完备度、结构可执行性、歧义控制和健壮性分别打 0–100 分，五项等权。

两份技能由本项目从 linshenkx/Prompt Optimizer 的历史 MIT 模板适配为 Agent 工作流，已附固定版本来源和原许可。整个服务无需另配模型 API Key。Agent 读取的提示词将交给其配置的模型处理。

## 工作区位置

Windows 默认数据库为 `%LOCALAPPDATA%\Prompt Manager\workspace.sqlite3`，macOS 为 `~/Library/Application Support/Prompt Manager/workspace.sqlite3`，Linux 为 `${XDG_DATA_HOME:-$HOME/.local/share}/Prompt Manager/workspace.sqlite3`。通过 `PROMPT_MANAGER_DB` 可以指定其他数据库的绝对路径。连接自定义工作区时，桌面端与 MCP 使用相同设置。浏览器体验版的数据单独保存。
