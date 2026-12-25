'use strict';

window.ThinkingLevelsUI = (() => {
  const ALL_LEVELS = ['auto', 'off', 'on', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
  const EFFORT_SLIDER_RANK = {
    auto: 0,
    off: 1,
    on: 2,
    minimal: 3,
    low: 4,
    medium: 5,
    high: 6,
    xhigh: 7,
    max: 8,
  };

  const LEVEL_LABELS = {
    'zh-CN': {
      auto: 'Auto',
      off: 'Off',
      on: 'On',
      minimal: '极低',
      low: '低',
      medium: '中',
      high: '高',
      xhigh: '特高',
      max: '最大',
      inherit: '跟随全局',
    },
    en: {
      auto: 'Auto',
      off: 'Off',
      on: 'On',
      minimal: 'Minimal',
      low: 'Low',
      medium: 'Medium',
      high: 'High',
      xhigh: 'XHigh',
      max: 'Max',
      inherit: 'Inherit',
    },
  };

  const I18N = {
    'zh-CN': {
      title: '思考档位',
      subtitle: '参考 dsh-thinking-levels：按工具调用历史与失败信号自动调度思考档位。',
      enabled: '启用自动调度与 Auto 模型入口',
      defaultLevel: '默认思考档位',
      subagentLevel: '子代理默认档位',
      allowDowngrade: '允许降档（≥75% 简单小工具 → low）',
      allowUpgrade: '允许升档（超大载荷或 ≥2 组重复失败 → max）',
      payloadRewrite: '在 will-model-request payload 阶段重写推理字段',
      fastMode: '默认开启 Fast Mode（精简输出 + 批量并行工具调用 + 思考收敛）',
      simpleTools: '额外简单工具名（逗号或换行分隔）',
      simpleToolsRegex: '简单工具正则（每行一条）',
      fallbackModel: 'Auto 模型入口保底路由',
      pickModel: '选择模型',
      clear: '清除',
      save: '保存设置',
      saved: '已保存并同步',
      saveError: '保存失败',
      followDefault: '跟随默认',
      resetDefault: '↺ 重置默认',
      usageHint: '启用方式：在任务菜单「任务插件」中勾选本插件（支持每轮/每步动态调整），或在新建任务模型选择器中选择「自动思考档位」。点插件卡片「使用」可打开逐模型滑块与调度轨迹。',
      tabModels: '逐模型滑块',
      tabSessions: '会话采样',
      tabTrace: '调度轨迹',
      tabSim: '规则模拟',
      refresh: '刷新',
      clearTrace: '清空轨迹',
      resetSessions: '重置采样',
      searchModels: '筛选模型或供应商…',
      showHidden: '显示隐藏模型',
      noModels: '未读取到可用模型。',
      noReasoning: '未声明推理档位（自动剥离，不注入）',
      noSessions: '暂无工具调用采样记录。在任务菜单「任务插件」勾选本插件并运行工具后，这里会实时显示。',
      noTrace: '暂无调度轨迹记录。',
      simRun: '测试调度',
      simCallsLabel: '工具调用样本（每行：工具名 参数字节数，如 read_file 120）',
      simRepeatFailures: '重复失败组数',
      simTurnErrored: '上轮报错 (error)',
      simResult: '调度结果',
      colTime: '时间',
      colHook: '节点',
      colModel: '模型',
      colIntent: '意图 → 生效',
      colReason: '原因',
      colTools: '工具/简单%/最大字节',
      statusOn: '运行中',
      statusOff: '已暂停',
      traceCount: '条轨迹',
      sessionCount: '个会话',
      modelOverrideCount: '个覆盖',
      notSet: '未设置（将使用当前任务模型或首个可用模型）',
      pickerUnsupported: '当前宿主不支持弹窗选模，请在桌面端使用。',
      reasonMap: {
        no_tool_history_hub: '无工具历史，稳妥取 high 中枢',
        simple_tools_downgrade: '简单小工具 ≥75%，降档至 low',
        heavy_payload_upgrade: '参数超大，升档至 max',
        repeat_failure_floor: '存在重复失败，保底 high',
        repeat_failure_upgrade: '≥2 组重复失败，升档至 max',
        turn_error_floor: '上轮报错，保底 high',
        mixed_or_default_hub: '混合/重工具，保持 high',
        manual_model_override: '模型单独覆盖',
        manual_default: '全局手动固定档位',
        model_no_reasoning_support: '模型无推理能力，已守卫剥离',
        manual_level_unsupported_strip: '模型不支持该手动档位，已剥离',
        clamp_no_supported_tier: '无兼容档位，已剥离',
        toggle_off: '开关型关闭',
        toggle_on: '开关型开启',
        strip_on_for_effort_model: 'effort 型模型剥离 on',
        fast_mode_injected: '已注入 Fast Mode 提速提示',
      },
    },
    en: {
      title: 'Thinking Levels',
      subtitle: 'Cindy port of dsh-thinking-levels: auto-schedule reasoning effort from tool-call history and failure signals.',
      enabled: 'Enable auto-scheduling and Auto route model',
      defaultLevel: 'Default thinking level',
      subagentLevel: 'Subagent default level',
      allowDowngrade: 'Allow downgrade (>=75% small simple tools -> low)',
      allowUpgrade: 'Allow upgrade (huge payload or >=2 repeat failures -> max)',
      payloadRewrite: 'Rewrite effort fields in will-model-request payload stage',
      fastMode: 'Enable Fast Mode by default (concise output + parallel batching + thinking convergence)',
      simpleTools: 'Extra simple tool names (comma or newline separated)',
      simpleToolsRegex: 'Simple tool regexes (one per line)',
      fallbackModel: 'Auto route fallback model',
      pickModel: 'Pick model',
      clear: 'Clear',
      save: 'Save settings',
      saved: 'Saved & synced',
      saveError: 'Save failed',
      followDefault: 'Default',
      resetDefault: '↺ Reset',
      usageHint: 'Enable per task via the task menu -> Task Plugins (per-turn / per-request scheduling), or pick "Auto (Thinking Levels)" in the new-task model picker. Open "Use" on the plugin card for per-model sliders and traces.',
      tabModels: 'Models',
      tabSessions: 'Sessions',
      tabTrace: 'Trace',
      tabSim: 'Simulator',
      refresh: 'Refresh',
      clearTrace: 'Clear trace',
      resetSessions: 'Reset samples',
      searchModels: 'Filter models or providers...',
      showHidden: 'Show hidden',
      noModels: 'No available models found.',
      noReasoning: 'No reasoning metadata (guarded: stripped)',
      noSessions: 'No tool samples yet. Enable this plugin in a task\'s Task Plugins menu and run a tool call.',
      noTrace: 'No scheduling traces yet.',
      simRun: 'Run simulation',
      simCallsLabel: 'Tool call samples (one per line: tool_name args_bytes, e.g. read_file 120)',
      simRepeatFailures: 'Repeat failure groups',
      simTurnErrored: 'Previous turn errored',
      simResult: 'Decision',
      colTime: 'Time',
      colHook: 'Hook',
      colModel: 'Model',
      colIntent: 'Intent -> Effective',
      colReason: 'Reason',
      colTools: 'Calls / Simple% / Max bytes',
      statusOn: 'Active',
      statusOff: 'Paused',
      traceCount: 'traces',
      sessionCount: 'sessions',
      modelOverrideCount: 'overrides',
      notSet: 'Not set (uses task model or first compatible model)',
      pickerUnsupported: 'Host model picker is unavailable here.',
      reasonMap: {
        no_tool_history_hub: 'No tool history -> hub (high)',
        simple_tools_downgrade: '>=75% simple tools -> low',
        heavy_payload_upgrade: 'Heavy payload -> max',
        repeat_failure_floor: 'Repeat failure -> floor high',
        repeat_failure_upgrade: '>=2 repeat failures -> max',
        turn_error_floor: 'Turn errored -> floor high',
        mixed_or_default_hub: 'Mixed/heavy tools -> high',
        manual_model_override: 'Per-model override',
        manual_default: 'Global manual level',
        model_no_reasoning_support: 'No reasoning support (stripped)',
        manual_level_unsupported_strip: 'Unsupported manual tier (stripped)',
        clamp_no_supported_tier: 'No compatible tier (stripped)',
        toggle_off: 'Toggle off',
        toggle_on: 'Toggle on',
        strip_on_for_effort_model: 'Stripped toggle on',
        fast_mode_injected: 'Injected Fast Mode context',
      },
    },
  };

  const FAMILY_CATALOG = [
    { label: 'OpenAI', match: /(?:^|\/)(?:gpt-5|gpt-6|o[134])/i },
    { label: 'Claude', match: /claude/i },
    { label: 'Gemini 4', match: /gemini-4|gemini-helium|gemini-hydrogen|gemini-carbon|gemini-neon/i },
    { label: 'Gemini 3', match: /gemini-3/i },
    { label: 'DeepSeek', match: /deepseek/i },
    { label: 'Grok', match: /grok/i },
    { label: 'Qwen', match: /qwen/i },
    { label: 'GLM/Kimi/MiniMax', match: /\b(?:glm|kimi|minimax)\b|z-ai|moonshot/i },
  ];

  function resolveLang(rawLocale) {
    return typeof rawLocale === 'string' && rawLocale.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
  }

  function getStrings(rawLocale) {
    const lang = resolveLang(rawLocale);
    return { lang, t: I18N[lang], levelLabels: LEVEL_LABELS[lang] };
  }

  function detectFamilyLabel(model) {
    const hay = `${model.providerId || ''}/${model.id || ''} ${model.name || ''}`;
    for (const fam of FAMILY_CATALOG) {
      if (fam.match.test(hay)) return fam.label;
    }
    return null;
  }

  function formatReason(reason, t) {
    if (!reason) return '';
    if (t.reasonMap[reason]) return t.reasonMap[reason];
    const m = reason.match(/^(.+)_clamped_to_(.+)$/);
    if (m) {
      const base = t.reasonMap[m[1]] || m[1];
      return `${base} (↓ ${m[2]})`;
    }
    return reason;
  }

  function orderEffortsForSlider(efforts) {
    const unique = [];
    const seen = new Set();
    for (const id of efforts) {
      if (!id || seen.has(id)) continue;
      seen.add(id);
      unique.push(id);
    }
    return unique.sort((a, b) => {
      const ra = EFFORT_SLIDER_RANK[a] ?? 100;
      const rb = EFFORT_SLIDER_RANK[b] ?? 100;
      return ra - rb;
    });
  }

  function nearestStopIndex(stops, value) {
    if (stops.length === 0) return 0;
    if (!value) return 0;
    const exact = stops.indexOf(value);
    if (exact >= 0) return exact;
    const rank = EFFORT_SLIDER_RANK[value] ?? 100;
    let best = 0;
    let bestDist = Infinity;
    stops.forEach((s, idx) => {
      const sr = EFFORT_SLIDER_RANK[s] ?? 100;
      const d = Math.abs(sr - rank);
      if (d <= bestDist) {
        bestDist = d;
        best = idx;
      }
    });
    return best;
  }

  function parseListInput(text) {
    return String(text || '')
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  }

  function parseLinesInput(text) {
    return String(text || '')
      .split(/\n+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  }

  /**
   * Accessible segmented thinking-level slider with drag + snap-on-release commit.
   */
  function createSegmentedSlider(container, opts) {
    const {
      stops,
      value,
      labels,
      title,
      resetLabel,
      onChange,
      onReset,
    } = opts;
    container.innerHTML = '';
    const ordered = orderEffortsForSlider(stops && stops.length > 0 ? stops : ALL_LEVELS);
    let activeIdx = nearestStopIndex(ordered, value);
    let committedIdx = activeIdx;
    let dragging = false;

    const wrap = document.createElement('div');
    wrap.className = 'tl-slider-wrap';

    const head = document.createElement('div');
    head.className = 'tl-slider-head';
    const titleEl = document.createElement('span');
    titleEl.className = 'tl-muted';
    titleEl.textContent = title ? `${title}: ` : '';
    const valBadge = document.createElement('span');
    valBadge.className = 'tl-badge tl-badge-accent';
    titleEl.appendChild(valBadge);
    head.appendChild(titleEl);

    if (typeof onReset === 'function') {
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'tl-btn';
      resetBtn.textContent = resetLabel || '↺';
      resetBtn.onclick = () => onReset();
      head.appendChild(resetBtn);
    }

    const track = document.createElement('div');
    track.className = 'tl-slider-track';
    track.tabIndex = 0;
    track.setAttribute('role', 'slider');
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', String(Math.max(0, ordered.length - 1)));

    const rail = document.createElement('div');
    rail.className = 'tl-slider-rail';

    const fill = document.createElement('div');
    fill.className = 'tl-slider-fill';
    rail.appendChild(fill);

    const pctFor = (idx) => (ordered.length <= 1 ? 0 : (idx / (ordered.length - 1)) * 100);

    ordered.forEach((_, idx) => {
      const tick = document.createElement('span');
      tick.className = 'tl-slider-tick';
      tick.style.left = `${pctFor(idx)}%`;
      rail.appendChild(tick);
    });

    const thumb = document.createElement('span');
    thumb.className = 'tl-slider-thumb';
    rail.appendChild(thumb);
    track.appendChild(rail);

    const labelsRow = document.createElement('div');
    labelsRow.className = 'tl-slider-labels';
    const stopBtns = ordered.map((id, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tl-slider-stop-btn';
      btn.textContent = labels?.[id] || id;
      btn.title = id;
      btn.onclick = () => {
        activeIdx = idx;
        committedIdx = idx;
        render(idx);
        if (typeof onChange === 'function') onChange(ordered[idx]);
      };
      labelsRow.appendChild(btn);
      return btn;
    });

    function render(idx, rawPct) {
      const clampedIdx = Math.max(0, Math.min(ordered.length - 1, idx));
      const p = typeof rawPct === 'number' ? rawPct : pctFor(clampedIdx);
      fill.style.width = `${p}%`;
      thumb.style.left = `${p}%`;
      const id = ordered[clampedIdx];
      valBadge.textContent = labels?.[id] || id;
      track.setAttribute('aria-valuenow', String(clampedIdx));
      track.setAttribute('aria-valuetext', labels?.[id] || id);
      stopBtns.forEach((b, i) => b.classList.toggle('is-active', i === clampedIdx));
    }

    function idxFromClientX(clientX) {
      const rect = rail.getBoundingClientRect();
      if (rect.width <= 0 || ordered.length <= 1) return { idx: 0, pct: 0 };
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const idx = Math.round(ratio * (ordered.length - 1));
      return { idx, pct: ratio * 100 };
    }

    track.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      track.focus();
      dragging = true;
      track.classList.add('is-dragging');
      track.setPointerCapture(e.pointerId);
      const { idx, pct } = idxFromClientX(e.clientX);
      activeIdx = idx;
      render(idx, pct);
    });

    track.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const { idx, pct } = idxFromClientX(e.clientX);
      activeIdx = idx;
      render(idx, pct);
    });

    const finishDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      track.classList.remove('is-dragging');
      try {
        track.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if not captured.
      }
      render(activeIdx);
      if (activeIdx !== committedIdx) {
        committedIdx = activeIdx;
        if (typeof onChange === 'function') onChange(ordered[activeIdx]);
      }
    };

    track.addEventListener('pointerup', finishDrag);
    track.addEventListener('pointercancel', finishDrag);

    track.addEventListener('keydown', (e) => {
      let next = activeIdx;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = Math.min(ordered.length - 1, activeIdx + 1);
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = Math.max(0, activeIdx - 1);
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = ordered.length - 1;
      else return;
      e.preventDefault();
      activeIdx = next;
      committedIdx = next;
      render(next);
      if (typeof onChange === 'function') onChange(ordered[next]);
    });

    render(activeIdx);
    wrap.appendChild(head);
    wrap.appendChild(track);
    wrap.appendChild(labelsRow);
    container.appendChild(wrap);
  }

  return {
    ALL_LEVELS,
    EFFORT_SLIDER_RANK,
    getStrings,
    detectFamilyLabel,
    formatReason,
    orderEffortsForSlider,
    parseListInput,
    parseLinesInput,
    createSegmentedSlider,
  };
})();
