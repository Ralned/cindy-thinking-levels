# 思考档位 (Thinking Levels)

参考 [`drscrewdriver/dsh-thinking-levels`](https://github.com/drscrewdriver/dsh-thinking-levels) 与 [`regrevia/dsh-fast-mode`](https://github.com/regrevia/dsh-fast-mode) 实现的 **Cindy** 插件。

零外部 API Key、零网络与文件权限，基于本地确定性规则自动调度模型推理强度（思考档位），内置 **Fast Mode** 动态提速与输入框状态栏快捷滑块。

## 界面截图 / Screenshots

> 以下截图由本插件真实前端页面配合脱敏示例数据渲染。

### 状态栏快捷弹层（Fast Mode & 5 档滑块）
![Fast Mode 快捷弹层](screenshots/fast-popover.png)

### 逐模型思考档位滑块
![逐模型滑块](screenshots/panel-models.png)

### 调度轨迹
![调度轨迹](screenshots/panel-trace.png)

### 插件设置页
![插件设置页](screenshots/settings.png)

## 功能特性

- **Auto 自动调度思考档位**
  - 首轮无工具历史时稳妥固定在 `high` 中枢。
  - 最近 8 次调用中，简单小参数工具（`< 800B`）占比 `>= 75%` 且开启 `allowDowngrade` 时，自动降到 `low`。
  - 混合/重工具或上轮 `error`、存在同参数重复失败时，保底 `high`。
  - 超大载荷（`>= 3200B`）或 `>= 2` 组不同重复失败且开启 `allowUpgrade` 时，升到 `max`。
- **能力守卫与向下夹**
  - 实时读取宿主 `/agent-models` 的 `efforts` 声明，不对无推理能力模型注入档位。
  - `auto` 调度值只向下夹到不高于目标的最高支持档。
  - `will-model-request` payload 阶段兼容 OpenAI Responses（`reasoning.effort`）、Anthropic Messages（`output_config.effort` / `thinking.type`）与 OpenAI Chat Completions（`reasoning_effort`）。
- **Fast Mode 动态提速（`will-compose-context`）**
  - 仅在任务开启 Fast Mode 时的正常新轮次按需注入，关闭时零额外开销，不破坏系统提示词前缀缓存。
  - 成组注入三项提示：**精简输出**、**批量并行工具调用 / 批量读文件**、**与当前档位（`low` / `high` / `max`）联动的思考收敛提示**。
- **状态栏快捷弹层与完整工作台**
  - 输入框下方状态栏左侧 **`思考档位📎`**（14px）：点击弹出 Fast Mode 开关（内置 Lucide `zap` 线框/实心闪电图标）与 5 档快捷滑块（`Auto / 低 / 中 / 高 / 最大`）。
  - 插件详情页「使用」：逐模型分段滑块与家族徽标、会话采样、调度轨迹与规则模拟器。
- **Agent 工具**
  - `get_status`、`set_config`、`explain_decision`、`list_models`（弹层私有工具 `ui_get_fast_state` / `ui_update_fast_state` 仅对页面可见）。

## 安装与使用

1. 将本仓库目录打包为 `.cindy` 或直接通过 Cindy 插件开发工具导入 / 安装。
2. 在具体任务标题菜单 →「任务插件」中勾选 **思考档位**，或在新建任务模型选择器里选择 **自动思考档位**。
3. 在输入框下方状态栏左侧点击 **`思考档位📎`** 即可按任务开关 Fast Mode 或切换默认思考档位。

## 兼容说明

- 清单：`schemaVersion: 3`，`minCindyVersion: "0.1.206"`。
- 无网络权限、无文件权限、无 Node 常驻进程。
- 不替换 Cindy 原生模型选择器弹窗。
- 状态栏外部按钮受 Cindy `0.1.206` 宿主限制暂不支持自定义 SVG 图标，故外部按钮使用 `思考档位📎` 文字，弹层内使用 Lucide `zap` 线框/实心矢量闪电。

## License

MIT
