A Cindy plugin inspired by `dsh-thinking-levels` and `dsh-fast-mode` that automatically schedules reasoning effort from tool-call history and failure signals, with built-in Fast Mode and a statusbar popover slider.

- **Auto schedule**: Starts at `high` with no tool history; drops to `low` when >=75% of recent calls are small simple tools (`allowDowngrade`); holds `high` on errors/repeat failures; and lifts to `max` on huge payloads or >=2 repeated failure groups (`allowUpgrade`).
- **Fast Mode**: Uses `will-compose-context` to inject concise output, parallel tool batching, and tier-aware thinking convergence hints only when enabled for a task (zero extra tokens when off, zero file/network permissions).
- **Capability guard & downward clamp**: Reads `/agent-models` and never injects unsupported effort values; scheduled values clamp downward to the highest advertised tier <= target.
- **Popover & workbench**: Click the bottom-left statusbar button for a quick Fast Mode switch and 5-stop slider, or open **Use** on the plugin card for per-model sliders, live tool samples, traces, and the rule simulator.

To enable per-turn scheduling, select **Thinking Levels** in a task's **Task Plugins** menu (or pick **Auto** in the new-task model picker). It does not replace Cindy's built-in model dialog.
