/* global cindy, fetch, BroadcastChannel */
'use strict';

const CHANNEL_NAME = 'thinking-levels';
const FAST_MODE_CONTROL_ID = 'fast-mode-popover';
const FAST_MODE_SESSION_LIMIT = 128;
const SHORT_LEVEL_LABELS = {
  'zh-CN': { auto: 'Auto', off: 'Off', on: 'On', minimal: '极低', low: '低', medium: '中', high: '高', xhigh: '特高', max: '最大' },
  en: { auto: 'Auto', off: 'Off', on: 'On', minimal: 'Min', low: 'Low', medium: 'Med', high: 'High', xhigh: 'XHi', max: 'Max' },
};
const STANDARD_LEVELS = ['off', 'on', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const ALL_LEVELS = [...STANDARD_LEVELS, 'auto'];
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

const TOOL_SAMPLE_WINDOW = 8;
const FAILURE_LOOKBACK = 8;
const HEAVY_ARGS = 800;
const TRACE_LIMIT = 60;
const MODEL_CACHE_TTL_MS = 60000;

/**
 * Simple deterministic tool whitelist ported from dsh-thinking-levels plus
 * common Cindy / Claude Code / Codex built-in tool names.
 * Only known wrapper namespace `ops_` is stripped so look-alikes like
 * `codebase_search` or `web_search` stay heavy.
 */
const SIMPLE_TOOL_RE = /^(?:fs|bash|terminal|shell|pwsh|cmd|sh|code|text|todo|job|skill|read|list|search|write|grep|glob|edit|ls|cat|rm|mv|cp|touch|mkdir|pwd|head|tail|view|find|run_command|manage_task|str_replace|apply_patch|todo_write)(?:_|$)/i;
const TOOL_NAMESPACE_RE = /^(?:ops_)+/i;

const DEFAULT_CONFIG = {
  enabled: true,
  level: 'auto',
  subagentLevel: 'inherit',
  allowDowngrade: true,
  allowUpgrade: false,
  payloadRewrite: true,
  fastMode: false,
  fastModeSessions: {},
  simpleTools: [],
  simpleToolsRegex: [],
  fallbackRoute: null,
  models: {},
};

const FAMILY_CATALOG = [
  { id: 'openai-gpt', label: 'OpenAI', match: /(?:^|\/)(?:gpt-5|gpt-6|o[134])/i, hint: 'none/minimal/low/medium/high/xhigh/max' },
  { id: 'anthropic-claude', label: 'Claude', match: /claude/i, hint: 'low/medium/high/xhigh/max' },
  { id: 'google-gemini4', label: 'Gemini 4', match: /gemini-4|gemini-helium|gemini-hydrogen|gemini-carbon|gemini-neon/i, hint: 'minimal/low/medium/high/xhigh' },
  { id: 'google-gemini3', label: 'Gemini 3', match: /gemini-3/i, hint: 'low/medium/high' },
  { id: 'deepseek', label: 'DeepSeek', match: /deepseek/i, hint: 'off/low/high/max' },
  { id: 'xai-grok', label: 'Grok', match: /grok/i, hint: 'low/medium/high' },
  { id: 'qwen', label: 'Qwen', match: /qwen/i, hint: 'low/medium/high/xhigh (or toggle)' },
  { id: 'glm-kimi-minimax', label: 'GLM/Kimi/MiniMax', match: /\b(?:glm|kimi|minimax)\b|z-ai|moonshot/i, hint: 'low/medium/high/xhigh/max' },
];

const bc = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL_NAME) : null;

let config = cloneConfig(DEFAULT_CONFIG);
let hostLocale = 'zh-CN';
let modelsCache = [];
let modelsCacheAt = 0;
let modelsFetchPromise = null;
let simpleMatcherCache = { key: '', matcher: null };

/** sessionId -> { calls: [], failureLog: [], pendingById: Map, seenResultIds: Set, turnErrored: boolean, lastDecision: null, lastTurn: null, updatedAt: number } */
const sessions = new Map();
/** Ring buffer of recent scheduling decisions (newest first). */
let trace = [];
let activeFastConsumers = [];

function cloneConfig(src) {
  return {
    enabled: src.enabled !== false,
    level: isEffortId(src.level) ? src.level : 'auto',
    subagentLevel: src.subagentLevel === 'inherit' || isEffortId(src.subagentLevel) ? src.subagentLevel : 'inherit',
    allowDowngrade: src.allowDowngrade !== false,
    allowUpgrade: src.allowUpgrade === true,
    payloadRewrite: src.payloadRewrite !== false,
    fastMode: src.fastMode === true,
    fastModeSessions: normalizeFastModeSessions(src.fastModeSessions),
    simpleTools: normalizeStringArray(src.simpleTools),
    simpleToolsRegex: normalizeStringArray(src.simpleToolsRegex),
    fallbackRoute: normalizeFallbackRoute(src.fallbackRoute),
    models: normalizeModelOverrides(src.models),
  };
}

function normalizeFastModeSessions(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const entries = Object.entries(raw);
  for (const [k, v] of entries.slice(-FAST_MODE_SESSION_LIMIT)) {
    if (!k || k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (typeof v === 'boolean') out[k] = v;
  }
  return out;
}

function isFastModeEnabled(sessionId) {
  if (sessionId && Object.prototype.hasOwnProperty.call(config.fastModeSessions, sessionId)) {
    return config.fastModeSessions[sessionId] === true;
  }
  return config.fastMode === true;
}

function isEnLocale() {
  return String(hostLocale || '').toLowerCase().startsWith('en');
}

function formatFastButtonTitle(sessionId) {
  const base = isEnLocale() ? 'Thinking 📎' : '思考档位📎';
  if (!config.enabled) return base;
  const on = isFastModeEnabled(sessionId);
  if (!on) return base;
  const st = sessionId ? sessions.get(sessionId) : null;
  const projected = st ? summarizeSessions(sessionId)[0] : null;
  const eff = st?.lastDecision?.effective || projected?.projectedAutoLevel || null;
  const dict = isEnLocale() ? SHORT_LEVEL_LABELS.en : SHORT_LEVEL_LABELS['zh-CN'];
  if (eff) return `${base} · ${dict[eff] || eff}`;
  return `${base} · ${isEnLocale() ? 'Fast' : '极速'}`;
}

function buildFastPopoverPayload(sessionId) {
  const sid = typeof sessionId === 'string' && sessionId ? sessionId : null;
  const st = sid ? sessions.get(sid) : null;
  const projected = st ? summarizeSessions(sid)[0] : null;
  const effective = st?.lastDecision?.effective || projected?.projectedAutoLevel || null;
  return {
    ok: true,
    enabled: config.enabled !== false,
    sessionId: sid,
    fastMode: isFastModeEnabled(sid),
    level: config.level || 'auto',
    effective,
    hostLocale,
  };
}

function publishFastControls(onlySessionId) {
  if (!cindy.ui || typeof cindy.ui.updateContribution !== 'function') return;
  if (activeFastConsumers.length === 0) {
    if (onlySessionId) {
      cindy.ui.updateContribution(
        FAST_MODE_CONTROL_ID,
        () => ({ title: formatFastButtonTitle(onlySessionId), visible: true }),
        { sessionId: onlySessionId },
      );
    }
    return;
  }
  const seen = new Set();
  for (const target of activeFastConsumers) {
    const sid = target.sessionId || null;
    if (onlySessionId && sid !== onlySessionId) continue;
    const key = `${sid || ''}\0${target.clientId || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const updateTarget = {};
    if (sid) updateTarget.sessionId = sid;
    if (target.clientId) updateTarget.clientId = target.clientId;
    cindy.ui.updateContribution(
      FAST_MODE_CONTROL_ID,
      () => ({ title: formatFastButtonTitle(sid), visible: true }),
      Object.keys(updateTarget).length > 0 ? updateTarget : undefined,
    );
  }
}

function buildFastModeContextText(effectiveLevel, en) {
  let thinkingHintZh;
  let thinkingHintEn;
  if (effectiveLevel === 'low' || effectiveLevel === 'minimal' || effectiveLevel === 'off') {
    thinkingHintZh = '当前为轻步骤（low）：直接执行与验证，不重复推演已知事实，一步到位再简短汇报。';
    thinkingHintEn = 'Light tier (low): execute and verify directly; do not re-derive known facts.';
  } else if (effectiveLevel === 'max' || effectiveLevel === 'xhigh') {
    thinkingHintZh = '当前为重步骤（max）：先精准定位根因或反例再动手，避免盲目试错循环。';
    thinkingHintEn = 'Heavy tier (max): pinpoint root cause or counterexample before editing; avoid trial-and-error loops.';
  } else {
    thinkingHintZh = '当前为中枢步骤（high）：仅对真正存在歧义、跨文件依赖或风险点做简短推演，确定部分直接推进。';
    thinkingHintEn = 'Hub tier (high): keep reasoning focused on real ambiguity, cross-file impact, or risks; act directly on clear parts.';
  }
  if (en) {
    return [
      '[Fast Mode]',
      '- Concise output: skip pleasantries and restating context; lead with conclusions and changes.',
      '- Parallel batching: issue independent file reads, searches, listings, or checks together in one turn instead of serially.',
      `- Thinking convergence: ${thinkingHintEn}`,
    ].join('\n');
  }
  return [
    '[Fast Mode]',
    '- 精简输出：省去寒暄和重复复述，直接给结论、改动与验证结果。',
    '- 批量并行工具调用：互不依赖的读文件、搜索、查看目录与检查尽量合并到同一轮并行发出，减少串行往返。',
    `- 思考收敛：${thinkingHintZh}`,
  ].join('\n');
}

function sendMcpResult(callId, payload) {
  cindy.send({
    type: 'tool-result',
    callId,
    ok: true,
    result: {
      content: [{ type: 'text', text: JSON.stringify(payload) }],
      structuredContent: payload,
    },
  });
}

function normalizeStringArray(val) {
  if (!Array.isArray(val)) return [];
  return val
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item) => item.length > 0)
    .slice(0, 128);
}

function normalizeFallbackRoute(route) {
  if (!route || typeof route !== 'object') return null;
  const agentKind = typeof route.agentKind === 'string' ? route.agentKind : '';
  const model = typeof route.model === 'string' ? route.model : '';
  const providerId = typeof route.providerId === 'string' ? route.providerId : '';
  if (!agentKind || !model || !providerId) return null;
  const out = { agentKind, model, providerId };
  if (typeof route.effort === 'string' && route.effort.length > 0) out.effort = route.effort;
  if (route.agentDeviceId === null || typeof route.agentDeviceId === 'string') {
    out.agentDeviceId = route.agentDeviceId;
  }
  return out;
}

function normalizeModelOverrides(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (!k || k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (typeof v === 'string' && isEffortId(v)) {
      out[k] = { level: v };
    } else if (v && typeof v === 'object' && isEffortId(v.level)) {
      const entry = { level: v.level };
      if (v.toggleOnly === true) entry.toggleOnly = true;
      if (v.efforts === false) entry.efforts = false;
      else if (Array.isArray(v.efforts)) {
        entry.efforts = v.efforts.filter((e) => typeof e === 'string' && e.trim().length > 0);
      }
      out[k] = entry;
    }
  }
  return out;
}

function isEffortId(value) {
  return typeof value === 'string' && ALL_LEVELS.includes(value);
}

function escapeRe(source) {
  return source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getSimpleMatcher(literal, regex) {
  const lit = normalizeStringArray(literal);
  const reg = normalizeStringArray(regex);
  const key = `${lit.join('\0')}\x01${reg.join('\0')}`;
  if (simpleMatcherCache.key === key) return simpleMatcherCache.matcher;
  if (lit.length === 0 && reg.length === 0) {
    simpleMatcherCache = { key, matcher: null };
    return null;
  }
  const literalRe = lit.length === 0
    ? null
    : new RegExp(`^(?:${lit.map(escapeRe).join('|')})(?:_|$)`, 'i');
  const rawRes = [];
  for (const pattern of reg) {
    try {
      rawRes.push(new RegExp(pattern, 'i'));
    } catch {
      // Skip invalid user regex without throwing inside request hooks.
    }
  }
  if (!literalRe && rawRes.length === 0) {
    simpleMatcherCache = { key, matcher: null };
    return null;
  }
  const matcher = {
    test(name) {
      const bare = name.replace(TOOL_NAMESPACE_RE, '');
      return (literalRe !== null && (literalRe.test(name) || literalRe.test(bare)))
        || rawRes.some((re) => re.test(name) || re.test(bare));
    },
  };
  simpleMatcherCache = { key, matcher };
  return matcher;
}

function isSimpleToolName(name, extraMatcher) {
  if (typeof name !== 'string' || !name) return false;
  const bare = name.replace(TOOL_NAMESPACE_RE, '');
  return SIMPLE_TOOL_RE.test(bare) || (extraMatcher !== null && extraMatcher.test(name));
}

function clampToEfforts(level, efforts) {
  if (!Array.isArray(efforts) || efforts.length === 0) return undefined;
  if (efforts.includes(level)) return level;
  const target = EFFORT_SLIDER_RANK[level] ?? 0;
  let best;
  let bestRank = -1;
  for (const id of efforts) {
    if (id === 'off' || id === 'auto') continue;
    const r = EFFORT_SLIDER_RANK[id] ?? 0;
    if (r <= target && r > bestRank) {
      bestRank = r;
      best = id;
    }
  }
  return best;
}

function detectFamily(model) {
  const hay = `${model.providerId || ''}/${model.id || ''} ${model.name || ''}`;
  for (const fam of FAMILY_CATALOG) {
    if (fam.match.test(hay)) return { id: fam.id, label: fam.label, hint: fam.hint };
  }
  return null;
}

function getOrCreateSession(sessionId) {
  let st = sessions.get(sessionId);
  if (!st) {
    st = {
      sessionId,
      calls: [],
      failureLog: [],
      pendingById: new Map(),
      seenResultIds: new Set(),
      turnErrored: false,
      lastDecision: null,
      lastTurn: null,
      updatedAt: Date.now(),
    };
    sessions.set(sessionId, st);
    // Keep memory bounded.
    if (sessions.size > 64) {
      let oldestKey = null;
      let oldestTs = Infinity;
      for (const [k, v] of sessions.entries()) {
        if (v.updatedAt < oldestTs) {
          oldestTs = v.updatedAt;
          oldestKey = k;
        }
      }
      if (oldestKey) sessions.delete(oldestKey);
    }
  }
  return st;
}

function resetAllSessions() {
  sessions.clear();
}

function canonicalArgsInfo(input) {
  let str = '';
  try {
    str = typeof input === 'string' ? input : JSON.stringify(input ?? '');
  } catch {
    str = '';
  }
  return {
    argsSize: str.length,
    fpArgs: str.slice(0, 512),
  };
}

function computeFailureSignal(st) {
  const counts = new Map();
  const recent = st.failureLog.slice(-FAILURE_LOOKBACK);
  for (const entry of recent) {
    if (!entry.failed) continue;
    counts.set(entry.fingerprint, (counts.get(entry.fingerprint) || 0) + 1);
  }
  let repeatFailures = 0;
  for (const count of counts.values()) {
    if (count >= 2) repeatFailures += 1;
  }
  return {
    repeatFailures,
    turnErrored: st.turnErrored === true,
  };
}

function scheduleEffort(calls, allowDowngrade, allowUpgrade, extraMatcher, failure) {
  if (!Array.isArray(calls) || calls.length === 0) {
    return { level: 'high', reason: 'no_tool_history_hub', simpleRatio: 1, heaviest: 0 };
  }
  const simpleCount = calls.filter(
    (call) => isSimpleToolName(call.name, extraMatcher) && call.argsSize < HEAVY_ARGS,
  ).length;
  const ratio = simpleCount / calls.length;
  const heaviest = calls.reduce((mx, call) => Math.max(mx, call.argsSize || 0), 0);

  if (failure && (failure.repeatFailures > 0 || failure.turnErrored)) {
    if (failure.repeatFailures >= 2 && allowUpgrade) {
      return { level: 'max', reason: 'repeat_failure_upgrade', simpleRatio: ratio, heaviest };
    }
    return {
      level: 'high',
      reason: failure.repeatFailures > 0 ? 'repeat_failure_floor' : 'turn_error_floor',
      simpleRatio: ratio,
      heaviest,
    };
  }
  if (ratio >= 0.75 && allowDowngrade) {
    return { level: 'low', reason: 'simple_tools_downgrade', simpleRatio: ratio, heaviest };
  }
  if (heaviest >= HEAVY_ARGS * 4 && allowUpgrade) {
    return { level: 'max', reason: 'heavy_payload_upgrade', simpleRatio: ratio, heaviest };
  }
  return { level: 'high', reason: 'mixed_or_default_hub', simpleRatio: ratio, heaviest };
}

function agentToRouteKind(agent) {
  if (agent === 'claude-code' || agent === 'cc') return 'cc';
  if (agent === 'codex') return 'codex';
  if (agent === 'pi') return 'pi';
  return agent || '';
}

function findModelMeta(route) {
  if (!route || !Array.isArray(modelsCache)) return null;
  const modelId = route.model || route.id;
  const providerId = route.providerId;
  const routeAgent = agentToRouteKind(route.agentKind || route.agent);
  // Exact match on providerId + id + agent
  let found = modelsCache.find(
    (m) => m.id === modelId
      && (!providerId || m.providerId === providerId)
      && (!routeAgent || agentToRouteKind(m.agent) === routeAgent),
  );
  if (found) return found;
  // Fallback match on providerId + id
  if (providerId) {
    found = modelsCache.find((m) => m.id === modelId && m.providerId === providerId);
    if (found) return found;
  }
  // Last fallback: unique id match
  const byId = modelsCache.filter((m) => m.id === modelId);
  return byId.length === 1 ? byId[0] : null;
}

function findOverride(route) {
  const modelsMap = config.models || {};
  const modelId = route?.model || route?.id || '';
  const providerId = route?.providerId || '';
  const agent = agentToRouteKind(route?.agentKind || route?.agent || '');
  const candidates = [];
  if (providerId && modelId) candidates.push(`${providerId}/${modelId}`);
  if (agent && modelId) candidates.push(`${agent}/${modelId}`);
  if (modelId) candidates.push(modelId);
  for (const key of candidates) {
    if (Object.prototype.hasOwnProperty.call(modelsMap, key)) {
      return { key, override: modelsMap[key] };
    }
  }
  return { key: null, override: null };
}

function resolveEffortForContext({ route, calls, failure, requestedOverride, cfgOverride }) {
  const cfg = cfgOverride || config;
  const meta = findModelMeta(route);
  const { key: overrideKey, override } = findOverride(route);

  let efforts = Array.isArray(meta?.efforts) ? meta.efforts.slice() : [];
  if (override?.efforts === false) efforts = [];
  else if (Array.isArray(override?.efforts) && override.efforts.length > 0) efforts = override.efforts.slice();

  const toggleOnly = override?.toggleOnly === true;
  const supportsReasoning = toggleOnly || efforts.length > 0;
  const requested = requestedOverride && isEffortId(requestedOverride)
    ? requestedOverride
    : (override?.level || cfg.level || 'auto');

  const base = {
    overrideKey,
    requested,
    supportsReasoning,
    advertisedEfforts: efforts,
    toggleOnly,
  };

  if (!supportsReasoning) {
    return {
      ...base,
      inject: false,
      effective: null,
      rawScheduled: null,
      reason: 'model_no_reasoning_support',
      simpleRatio: null,
      heaviest: 0,
    };
  }

  if (toggleOnly) {
    const level = requested === 'off' ? 'off' : 'high';
    return {
      ...base,
      inject: true,
      effective: level,
      rawScheduled: requested,
      reason: requested === 'off' ? 'toggle_off' : 'toggle_on',
      simpleRatio: null,
      heaviest: 0,
    };
  }

  if (requested === 'on') {
    return {
      ...base,
      inject: false,
      effective: null,
      rawScheduled: null,
      reason: 'strip_on_for_effort_model',
      simpleRatio: null,
      heaviest: 0,
    };
  }

  if (requested !== 'auto') {
    if (efforts.includes(requested)) {
      return {
        ...base,
        inject: true,
        effective: requested,
        rawScheduled: requested,
        reason: override ? 'manual_model_override' : 'manual_default',
        simpleRatio: null,
        heaviest: 0,
      };
    }
    return {
      ...base,
      inject: false,
      effective: null,
      rawScheduled: requested,
      reason: 'manual_level_unsupported_strip',
      simpleRatio: null,
      heaviest: 0,
    };
  }

  const matcher = getSimpleMatcher(cfg.simpleTools, cfg.simpleToolsRegex);
  const sched = scheduleEffort(calls, cfg.allowDowngrade, cfg.allowUpgrade, matcher, failure);
  const clamped = clampToEfforts(sched.level, efforts);
  if (!clamped) {
    return {
      ...base,
      inject: false,
      effective: null,
      rawScheduled: sched.level,
      reason: 'clamp_no_supported_tier',
      simpleRatio: sched.simpleRatio,
      heaviest: sched.heaviest,
    };
  }
  return {
    ...base,
    inject: true,
    effective: clamped,
    rawScheduled: sched.level,
    reason: clamped === sched.level ? sched.reason : `${sched.reason}_clamped_to_${clamped}`,
    simpleRatio: sched.simpleRatio,
    heaviest: sched.heaviest,
  };
}

function recordTrace(entry) {
  trace.unshift(entry);
  if (trace.length > TRACE_LIMIT) trace = trace.slice(0, TRACE_LIMIT);
}

function shortReasonText(decision) {
  const map = {
    no_tool_history_hub: 'No tool history -> hub',
    simple_tools_downgrade: 'Simple tools >=75% -> low',
    heavy_payload_upgrade: 'Large payload -> max',
    repeat_failure_floor: 'Repeat failure -> high',
    repeat_failure_upgrade: '2+ repeat failures -> max',
    turn_error_floor: 'Previous turn error -> high',
    mixed_or_default_hub: 'Mixed/heavy tools -> high',
    manual_model_override: 'Model override',
    manual_default: 'Manual default',
    model_no_reasoning_support: 'No reasoning metadata',
    manual_level_unsupported_strip: 'Unsupported manual tier',
    clamp_no_supported_tier: 'No compatible tier',
    toggle_off: 'Toggle off',
    toggle_on: 'Toggle on',
    strip_on_for_effort_model: 'Stripped toggle on',
  };
  const label = map[decision.reason] || decision.reason;
  const text = `${decision.requested} -> ${decision.effective || 'default'} (${label})`;
  return text.slice(0, 180);
}

/**
 * Safely rewrite reasoning effort fields on a provider request payload.
 * Returns { changed: boolean, request?: object, format?: string, field?: string, from?: string, to?: string }.
 */
function rewritePayloadEffort(req, effective, advertisedEfforts, toggleOnly) {
  if (!req || typeof req !== 'object' || Array.isArray(req)) return { changed: false };

  // 1) OpenAI Responses API
  if (req.reasoning && typeof req.reasoning === 'object' && !Array.isArray(req.reasoning)) {
    const target = effective === 'off' ? 'none' : effective;
    const allowed = Array.isArray(advertisedEfforts) && advertisedEfforts.length > 0
      ? (advertisedEfforts.includes(target) || (effective === 'off' && advertisedEfforts.includes('none')))
      : true;
    if (!allowed) return { changed: false };
    if (req.reasoning.effort === target) return { changed: false };
    return {
      changed: true,
      format: 'openai-responses',
      field: 'reasoning.effort',
      from: req.reasoning.effort ?? null,
      to: target,
      request: { ...req, reasoning: { ...req.reasoning, effort: target } },
    };
  }

  // 2) Anthropic Messages API
  const isAnthropic = (req.output_config && typeof req.output_config === 'object')
    || (req.thinking && typeof req.thinking === 'object');
  if (isAnthropic) {
    if (req.output_config && typeof req.output_config === 'object' && typeof req.output_config.effort === 'string') {
      if (effective === 'off') {
        if (req.thinking && req.thinking.type === 'enabled' && !toggleOnly) {
          return {
            changed: true,
            format: 'anthropic-messages',
            field: 'thinking.type',
            from: req.thinking.type,
            to: 'disabled',
            request: { ...req, thinking: { type: 'disabled' } },
          };
        }
        return { changed: false };
      }
      const anthropicAllowed = ['low', 'medium', 'high', 'xhigh', 'max'];
      const target = clampToEfforts(effective, anthropicAllowed);
      if (!target || req.output_config.effort === target) return { changed: false };
      return {
        changed: true,
        format: 'anthropic-messages',
        field: 'output_config.effort',
        from: req.output_config.effort,
        to: target,
        request: { ...req, output_config: { ...req.output_config, effort: target } },
      };
    }
    if (effective === 'off' && req.thinking && req.thinking.type === 'enabled') {
      return {
        changed: true,
        format: 'anthropic-messages',
        field: 'thinking.type',
        from: 'enabled',
        to: 'disabled',
        request: { ...req, thinking: { type: 'disabled' } },
      };
    }
    return { changed: false };
  }

  // 3) OpenAI Chat Completions API
  if (Array.isArray(req.messages)) {
    const hasField = Object.prototype.hasOwnProperty.call(req, 'reasoning_effort');
    if (!hasField && (!Array.isArray(advertisedEfforts) || advertisedEfforts.length === 0)) {
      return { changed: false };
    }
    const target = effective === 'off' ? 'none' : effective;
    if (effective === 'off' && !advertisedEfforts.includes('off') && !advertisedEfforts.includes('none')) {
      if (!hasField) return { changed: false };
      const next = { ...req };
      delete next.reasoning_effort;
      return {
        changed: true,
        format: 'openai-completions',
        field: 'reasoning_effort',
        from: req.reasoning_effort ?? null,
        to: null,
        request: next,
      };
    }
    if (req.reasoning_effort === target) return { changed: false };
    return {
      changed: true,
      format: 'openai-completions',
      field: 'reasoning_effort',
      from: req.reasoning_effort ?? null,
      to: target,
      request: { ...req, reasoning_effort: target },
    };
  }

  return { changed: false };
}

function summarizeSessions(filterSessionId) {
  const list = [];
  for (const st of sessions.values()) {
    if (filterSessionId && st.sessionId !== filterSessionId) continue;
    const failure = computeFailureSignal(st);
    const matcher = getSimpleMatcher(config.simpleTools, config.simpleToolsRegex);
    const sched = scheduleEffort(st.calls, config.allowDowngrade, config.allowUpgrade, matcher, failure);
    list.push({
      sessionId: st.sessionId,
      callCount: st.calls.length,
      recentCalls: st.calls.slice(-TOOL_SAMPLE_WINDOW),
      simpleRatio: Math.round(sched.simpleRatio * 100),
      heaviestArgs: sched.heaviest,
      repeatFailures: failure.repeatFailures,
      turnErrored: failure.turnErrored,
      projectedAutoLevel: sched.level,
      projectedReason: sched.reason,
      fastMode: isFastModeEnabled(st.sessionId),
      lastDecision: st.lastDecision,
      lastTurn: st.lastTurn,
      updatedAt: st.updatedAt,
    });
  }
  list.sort((a, b) => b.updatedAt - a.updatedAt);
  return list;
}

function buildRuntimeSnapshot(filterSessionId, traceLimit) {
  const limit = Math.max(1, Math.min(TRACE_LIMIT, Number(traceLimit) || 30));
  const filteredTrace = filterSessionId
    ? trace.filter((item) => item.sessionId === filterSessionId)
    : trace;
  return {
    config: cloneConfig(config),
    hostLocale,
    sessions: summarizeSessions(filterSessionId),
    trace: filteredTrace.slice(0, limit),
    modelsCount: modelsCache.length,
    modelsUpdatedAt: modelsCacheAt,
  };
}

function broadcastState() {
  if (!bc) return;
  bc.postMessage({ type: 'runtime-state', state: buildRuntimeSnapshot(null, 30) });
}

async function loadConfig() {
  try {
    const res = await fetch('/kv');
    if (res.ok) {
      const raw = await res.json();
      config = cloneConfig(raw || {});
    }
  } catch {
    // Keep in-memory defaults.
  }
}

async function saveConfig(next) {
  config = cloneConfig(next);
  const res = await fetch('/kv', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  if (!res.ok) throw new Error(`Failed to save /kv (${res.status})`);
  await publishModels();
  broadcastState();
  publishFastControls();
}

async function refreshModels(force) {
  const now = Date.now();
  if (!force && modelsCache.length > 0 && now - modelsCacheAt < MODEL_CACHE_TTL_MS) {
    return modelsCache;
  }
  if (modelsFetchPromise) return modelsFetchPromise;
  modelsFetchPromise = (async () => {
    try {
      const res = await fetch('/agent-models');
      if (res.ok) {
        const body = await res.json();
        if (Array.isArray(body?.models)) {
          modelsCache = body.models;
          modelsCacheAt = Date.now();
        }
      }
    } catch {
      // Retain stale cache if temporarily unavailable.
    } finally {
      modelsFetchPromise = null;
    }
    return modelsCache;
  })();
  return modelsFetchPromise;
}

async function publishModels() {
  try {
    const list = config.enabled
      ? [{
        id: 'auto',
        name: 'Auto (Thinking Levels)',
        description: 'Starts at high, schedules low/high/max from tool history and failure signals',
        locales: {
          'zh-CN': {
            name: '自动思考档位',
            description: '首轮按 high 启动，后续按工具历史与失败信号在 low/high/max 间调度',
          },
          en: {
            name: 'Auto (Thinking Levels)',
            description: 'Starts at high, schedules low/high/max from tool history and failure signals',
          },
        },
        target: { type: 'route' },
      }]
      : [];
    await fetch('/models', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ models: list }),
    });
  } catch {
    // Ignore on older hosts without /models route support.
  }
}

async function loadHostContext() {
  try {
    const res = await cindy.request({ kind: 'app-context' });
    if (res?.ok && res.context) {
      hostLocale = res.context.uiLocale || res.context.locale || 'zh-CN';
    }
  } catch {
    // Keep default locale.
  }
}

function handleToolExecution(msg) {
  if (msg.dropped > 0) resetAllSessions();
  const data = msg.data || {};
  const sessionId = data.sessionId;
  if (!sessionId) return;
  const st = getOrCreateSession(sessionId);
  st.updatedAt = Date.now();

  const payload = data.payload && typeof data.payload === 'object' ? data.payload : {};
  const eventType = data.eventType;

  if (eventType === 'tool_use') {
    const name = typeof payload.name === 'string'
      ? payload.name
      : (typeof payload.toolName === 'string' ? payload.toolName : 'tool');
    const rawArgs = payload.input !== undefined
      ? payload.input
      : (payload.arguments !== undefined ? payload.arguments : payload.args);
    const { argsSize, fpArgs } = canonicalArgsInfo(rawArgs);
    const sample = { name, argsSize, ts: Date.now() };
    st.calls.push(sample);
    if (st.calls.length > TOOL_SAMPLE_WINDOW) st.calls = st.calls.slice(-TOOL_SAMPLE_WINDOW);

    const logItem = {
      name,
      fingerprint: `${name}\0${fpArgs}`,
      failed: false,
      ts: sample.ts,
    };
    st.failureLog.push(logItem);
    if (st.failureLog.length > FAILURE_LOOKBACK * 2) {
      st.failureLog = st.failureLog.slice(-FAILURE_LOOKBACK * 2);
    }
    const toolUseId = typeof payload.toolUseId === 'string' ? payload.toolUseId : null;
    if (toolUseId) {
      st.pendingById.set(toolUseId, logItem);
      if (st.pendingById.size > 64) {
        const firstKey = st.pendingById.keys().next().value;
        st.pendingById.delete(firstKey);
      }
    }
    publishFastControls(sessionId);
    return;
  }

  if (eventType === 'tool_result' || eventType === 'tool_result_full') {
    const isError = payload.isError === true || payload.is_error === true || Boolean(payload.error);
    const ids = [];
    if (typeof payload.toolUseId === 'string') ids.push(payload.toolUseId);
    if (Array.isArray(payload.toolUseIds)) {
      for (const id of payload.toolUseIds) {
        if (typeof id === 'string') ids.push(id);
      }
    }
    if (ids.length === 0) {
      if (isError && st.failureLog.length > 0) {
        st.failureLog[st.failureLog.length - 1].failed = true;
      }
      return;
    }
    for (const id of ids) {
      const logItem = st.pendingById.get(id);
      if (logItem) {
        if (isError) logItem.failed = true;
        if (eventType === 'tool_result_full') {
          st.pendingById.delete(id);
          st.seenResultIds.add(id);
        }
      } else if (isError && !st.seenResultIds.has(id)) {
        st.seenResultIds.add(id);
        st.failureLog.push({ name: 'tool', fingerprint: `tool\0${id}`, failed: true, ts: Date.now() });
      }
    }
    if (st.seenResultIds.size > 128) {
      const it = st.seenResultIds.values();
      for (let i = 0; i < 64; i += 1) {
        const k = it.next().value;
        if (k === undefined) break;
        st.seenResultIds.delete(k);
      }
    }
  }
}

function handleTurnEvent(msg) {
  if (msg.dropped > 0) resetAllSessions();
  const data = msg.data || {};
  const sessionId = data.sessionId;
  if (!sessionId) return;
  const st = getOrCreateSession(sessionId);
  st.updatedAt = Date.now();
  if (msg.name === 'did-turn-end') {
    st.turnErrored = data.endReason === 'error';
    st.lastTurn = {
      endReason: data.endReason || 'completed',
      durationMs: data.durationMs ?? null,
      model: data.model || null,
      usage: data.usage
        ? {
          inputTokens: data.usage.inputTokens ?? null,
          outputTokens: data.usage.outputTokens ?? null,
          cacheReadTokens: data.usage.cacheReadTokens ?? null,
        }
        : null,
      ts: Date.now(),
    };
  }
}

function pickStartTaskBaseRoute(msgData) {
  if (msgData.route && msgData.route.model && msgData.route.providerId && msgData.route.agentKind) {
    return { ...msgData.route };
  }
  if (config.fallbackRoute) {
    return { ...config.fallbackRoute };
  }
  const candidate = modelsCache.find((m) => m.visible !== false && Array.isArray(m.efforts) && m.efforts.length > 0)
    || modelsCache.find((m) => m.visible !== false)
    || modelsCache[0];
  if (!candidate) return null;
  const out = {
    agentKind: agentToRouteKind(candidate.agent),
    model: candidate.id,
    providerId: candidate.providerId,
  };
  if (candidate.agentDeviceId !== undefined) out.agentDeviceId = candidate.agentDeviceId;
  return out;
}

function handleWillStartTask(msg) {
  const hookId = msg.hookId;
  if (!config.enabled) {
    cindy.send({ type: 'event-verdict', hookId, action: 'allow' });
    return;
  }
  const data = msg.data || {};
  const baseRoute = pickStartTaskBaseRoute(data);
  if (!baseRoute) {
    cindy.send({ type: 'event-verdict', hookId, action: 'allow' });
    return;
  }
  const decision = resolveEffortForContext({
    route: baseRoute,
    calls: [],
    failure: { repeatFailures: 0, turnErrored: false },
  });
  const nextRoute = {
    agentKind: baseRoute.agentKind,
    model: baseRoute.model,
    providerId: baseRoute.providerId,
  };
  if (baseRoute.agentDeviceId !== undefined) nextRoute.agentDeviceId = baseRoute.agentDeviceId;
  if (decision.inject && decision.effective) {
    nextRoute.effort = decision.effective;
  }
  recordTrace({
    ts: Date.now(),
    sessionId: null,
    hook: 'will-start-task',
    model: baseRoute.model,
    providerId: baseRoute.providerId,
    agentKind: baseRoute.agentKind,
    requested: decision.requested,
    rawScheduled: decision.rawScheduled,
    effective: decision.effective,
    reason: decision.reason,
    callCount: 0,
    simpleRatio: null,
    heaviestArgs: 0,
    repeatFailures: 0,
    turnErrored: false,
    applied: true,
  });
  cindy.send({
    type: 'event-verdict',
    hookId,
    action: 'route',
    route: nextRoute,
    reason: shortReasonText(decision),
  });
}

function handleWillStartTurn(msg) {
  const hookId = msg.hookId;
  if (!config.enabled) {
    cindy.send({ type: 'event-verdict', hookId, action: 'allow' });
    return;
  }
  const data = msg.data || {};
  const route = data.route;
  if (!route || !route.model || !route.providerId || !route.agentKind) {
    cindy.send({ type: 'event-verdict', hookId, action: 'allow' });
    return;
  }
  const st = data.sessionId ? getOrCreateSession(data.sessionId) : null;
  const calls = st ? st.calls : [];
  const failure = st ? computeFailureSignal(st) : { repeatFailures: 0, turnErrored: false };
  const decision = resolveEffortForContext({ route, calls, failure });

  const applied = decision.inject && decision.effective && decision.effective !== route.effort;
  const entry = {
    ts: Date.now(),
    sessionId: data.sessionId || null,
    hook: 'will-start-turn',
    model: route.model,
    providerId: route.providerId,
    agentKind: route.agentKind,
    requested: decision.requested,
    rawScheduled: decision.rawScheduled,
    effective: decision.effective,
    previousEffort: route.effort || null,
    reason: decision.reason,
    callCount: calls.length,
    simpleRatio: decision.simpleRatio !== null ? Math.round(decision.simpleRatio * 100) : null,
    heaviestArgs: decision.heaviest,
    repeatFailures: failure.repeatFailures,
    turnErrored: failure.turnErrored,
    applied: Boolean(applied),
  };
  recordTrace(entry);
  if (st) {
    st.lastDecision = entry;
    st.updatedAt = entry.ts;
    publishFastControls(data.sessionId);
  }

  if (!applied) {
    cindy.send({ type: 'event-verdict', hookId, action: 'allow' });
    return;
  }
  const nextRoute = {
    agentKind: route.agentKind,
    model: route.model,
    providerId: route.providerId,
    effort: decision.effective,
  };
  if (route.agentDeviceId !== undefined) nextRoute.agentDeviceId = route.agentDeviceId;
  cindy.send({
    type: 'event-verdict',
    hookId,
    action: 'route',
    route: nextRoute,
    reason: shortReasonText(decision),
  });
}

function handleWillComposeContext(msg) {
  const hookId = msg.hookId;
  const data = msg.data || {};
  const sessionId = typeof data.sessionId === 'string' && data.sessionId ? data.sessionId : null;
  if (!config.enabled || !isFastModeEnabled(sessionId)) {
    cindy.send({ type: 'event-verdict', hookId, action: 'allow' });
    return;
  }
  const st = sessionId ? sessions.get(sessionId) : null;
  const projected = st ? summarizeSessions(sessionId)[0] : null;
  const routeHint = st?.lastDecision
    ? { model: st.lastDecision.model, providerId: st.lastDecision.providerId, agentKind: st.lastDecision.agentKind }
    : (st?.lastTurn?.model ? { model: st.lastTurn.model } : null);
  const overrideLevel = routeHint ? findOverride(routeHint).override?.level : null;
  const intentLevel = overrideLevel || config.level || 'auto';
  const effective = st?.lastDecision?.effective
    || (intentLevel !== 'auto' ? intentLevel : null)
    || projected?.projectedAutoLevel
    || 'high';
  const text = buildFastModeContextText(effective, isEnLocale());
  recordTrace({
    ts: Date.now(),
    sessionId,
    hook: 'will-compose-context',
    model: st?.lastDecision?.model || st?.lastTurn?.model || '-',
    providerId: st?.lastDecision?.providerId || null,
    agentKind: st?.lastDecision?.agentKind || null,
    requested: 'fast-mode',
    rawScheduled: effective,
    effective,
    reason: 'fast_mode_injected',
    callCount: st ? st.calls.length : 0,
    simpleRatio: projected ? projected.simpleRatio : null,
    heaviestArgs: projected ? projected.heaviestArgs : 0,
    repeatFailures: projected ? projected.repeatFailures : 0,
    turnErrored: projected ? projected.turnErrored : false,
    applied: true,
  });
  cindy.send({
    type: 'event-verdict',
    hookId,
    action: 'context',
    blocks: [{ id: 'fast-mode', text }],
  });
}

function handleWillModelRequest(msg) {
  const hookId = msg.hookId;
  if (!config.enabled) {
    cindy.send({ type: 'event-verdict', hookId, action: 'allow' });
    return;
  }
  const data = msg.data || {};
  const route = data.route;
  if (!route || !route.model) {
    cindy.send({ type: 'event-verdict', hookId, action: 'allow' });
    return;
  }
  const st = data.sessionId ? getOrCreateSession(data.sessionId) : null;
  const calls = st ? st.calls : [];
  const failure = st ? computeFailureSignal(st) : { repeatFailures: 0, turnErrored: false };
  const decision = resolveEffortForContext({ route, calls, failure });

  if (data.phase === 'select') {
    const applied = decision.inject && decision.effective && decision.effective !== route.effort;
    const entry = {
      ts: Date.now(),
      sessionId: data.sessionId || null,
      hook: 'will-model-request:select',
      model: route.model,
      providerId: route.providerId || null,
      agentKind: route.agentKind || null,
      requested: decision.requested,
      rawScheduled: decision.rawScheduled,
      effective: decision.effective,
      previousEffort: route.effort || null,
      reason: decision.reason,
      callCount: calls.length,
      simpleRatio: decision.simpleRatio !== null ? Math.round(decision.simpleRatio * 100) : null,
      heaviestArgs: decision.heaviest,
      repeatFailures: failure.repeatFailures,
      turnErrored: failure.turnErrored,
      applied: Boolean(applied),
    };
    recordTrace(entry);
    if (st) {
      st.lastDecision = entry;
      st.updatedAt = entry.ts;
      publishFastControls(data.sessionId);
    }
    if (!applied || !route.providerId || !route.agentKind) {
      cindy.send({ type: 'event-verdict', hookId, action: 'allow' });
      return;
    }
    const nextRoute = {
      agentKind: route.agentKind,
      model: route.model,
      providerId: route.providerId,
      effort: decision.effective,
    };
    if (route.agentDeviceId !== undefined) nextRoute.agentDeviceId = route.agentDeviceId;
    cindy.send({
      type: 'event-verdict',
      hookId,
      action: 'route',
      route: nextRoute,
      reason: shortReasonText(decision),
    });
    return;
  }

  if (data.phase === 'payload') {
    if (!config.payloadRewrite || !decision.inject || !decision.effective) {
      cindy.send({ type: 'event-verdict', hookId, action: 'allow' });
      return;
    }
    const patched = rewritePayloadEffort(
      data.request,
      decision.effective,
      decision.advertisedEfforts,
      decision.toggleOnly,
    );
    const entry = {
      ts: Date.now(),
      sessionId: data.sessionId || null,
      hook: 'will-model-request:payload',
      model: route.model,
      providerId: route.providerId || null,
      agentKind: route.agentKind || null,
      requested: decision.requested,
      rawScheduled: decision.rawScheduled,
      effective: decision.effective,
      wireField: patched.changed ? patched.field : null,
      wireFormat: patched.changed ? patched.format : null,
      reason: decision.reason,
      callCount: calls.length,
      simpleRatio: decision.simpleRatio !== null ? Math.round(decision.simpleRatio * 100) : null,
      heaviestArgs: decision.heaviest,
      repeatFailures: failure.repeatFailures,
      turnErrored: failure.turnErrored,
      applied: patched.changed,
    };
    recordTrace(entry);
    if (st) {
      st.lastDecision = entry;
      st.updatedAt = entry.ts;
      publishFastControls(data.sessionId);
    }
    if (!patched.changed) {
      cindy.send({ type: 'event-verdict', hookId, action: 'allow' });
      return;
    }
    cindy.send({
      type: 'event-verdict',
      hookId,
      action: 'transform',
      request: patched.request,
    });
    return;
  }

  cindy.send({ type: 'event-verdict', hookId, action: 'allow' });
}

async function handleToolCall(msg) {
  const { tool, args = {}, callId } = msg;
  try {
    if (tool === 'get_status') {
      await refreshModels(false);
      const snap = buildRuntimeSnapshot(args.sessionId || null, args.traceLimit || 20);
      cindy.send({ type: 'tool-result', callId, ok: true, result: snap });
      return;
    }

    if (tool === 'set_config') {
      const next = cloneConfig(config);
      if (typeof args.enabled === 'boolean') next.enabled = args.enabled;
      if (typeof args.level === 'string' && isEffortId(args.level)) next.level = args.level;
      if (typeof args.subagentLevel === 'string' && (args.subagentLevel === 'inherit' || isEffortId(args.subagentLevel))) {
        next.subagentLevel = args.subagentLevel;
      }
      if (typeof args.allowDowngrade === 'boolean') next.allowDowngrade = args.allowDowngrade;
      if (typeof args.allowUpgrade === 'boolean') next.allowUpgrade = args.allowUpgrade;
      if (typeof args.payloadRewrite === 'boolean') next.payloadRewrite = args.payloadRewrite;
      if (typeof args.fastMode === 'boolean') next.fastMode = args.fastMode;
      if (Array.isArray(args.simpleTools)) next.simpleTools = normalizeStringArray(args.simpleTools);
      if (Array.isArray(args.simpleToolsRegex)) next.simpleToolsRegex = normalizeStringArray(args.simpleToolsRegex);
      if (typeof args.modelKey === 'string' && args.modelKey.trim().length > 0) {
        const key = args.modelKey.trim();
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
          cindy.send({ type: 'tool-result', callId, ok: false, errorCode: 'INVALID_ARGS', message: 'Invalid modelKey.' });
          return;
        }
        if (args.modelLevel === null) {
          delete next.models[key];
        } else if (typeof args.modelLevel === 'string' && isEffortId(args.modelLevel)) {
          next.models[key] = { ...(next.models[key] || {}), level: args.modelLevel };
        }
      }
      await saveConfig(next);
      cindy.send({
        type: 'tool-result',
        callId,
        ok: true,
        result: { saved: true, config: cloneConfig(config) },
      });
      return;
    }

    if (tool === 'explain_decision') {
      await refreshModels(false);
      const st = args.sessionId ? sessions.get(args.sessionId) : null;
      const calls = Array.isArray(args.calls)
        ? args.calls.map((c) => ({ name: String(c.name || 'tool'), argsSize: Math.max(0, Number(c.argsSize) || 0) }))
        : (st ? st.calls : []);
      const failure = {
        repeatFailures: typeof args.repeatFailures === 'number'
          ? Math.max(0, Math.floor(args.repeatFailures))
          : (st ? computeFailureSignal(st).repeatFailures : 0),
        turnErrored: typeof args.turnErrored === 'boolean'
          ? args.turnErrored
          : (st ? st.turnErrored : false),
      };
      const route = args.model
        ? { model: args.model, providerId: args.providerId || '' }
        : (modelsCache[0] ? { model: modelsCache[0].id, providerId: modelsCache[0].providerId, agent: modelsCache[0].agent } : {});
      const decision = resolveEffortForContext({
        route,
        calls,
        failure,
        requestedOverride: args.requested,
      });
      cindy.send({
        type: 'tool-result',
        callId,
        ok: true,
        result: {
          route,
          sampleCount: calls.length,
          calls,
          failure,
          decision,
          summary: shortReasonText(decision),
        },
      });
      return;
    }

    if (tool === 'list_models') {
      await refreshModels(true);
      const includeHidden = args.includeHidden === true;
      const items = modelsCache
        .filter((m) => includeHidden || m.visible !== false)
        .map((m) => {
          const override = findOverride({ model: m.id, providerId: m.providerId, agent: m.agent });
          return {
            id: m.id,
            name: m.name,
            agent: m.agent,
            providerId: m.providerId,
            providerName: m.providerName || m.providerId,
            efforts: Array.isArray(m.efforts) ? m.efforts : [],
            defaultEffort: m.defaultEffort ?? null,
            visible: m.visible !== false,
            overrideKey: override.key,
            overrideLevel: override.override?.level || null,
            family: detectFamily(m),
          };
        });
      cindy.send({
        type: 'tool-result',
        callId,
        ok: true,
        result: { count: items.length, models: items },
      });
      return;
    }

    if (tool === 'ui_get_fast_state') {
      sendMcpResult(callId, buildFastPopoverPayload(args.sessionId));
      return;
    }

    if (tool === 'ui_update_fast_state') {
      const sessionId = typeof args.sessionId === 'string' && args.sessionId ? args.sessionId : null;
      const next = cloneConfig(config);
      if (typeof args.level === 'string' && isEffortId(args.level)) {
        next.level = args.level;
      }
      if (typeof args.fastMode === 'boolean') {
        if (sessionId && sessionId !== '__proto__' && sessionId !== 'constructor' && sessionId !== 'prototype') {
          next.fastModeSessions[sessionId] = args.fastMode;
          const keys = Object.keys(next.fastModeSessions);
          if (keys.length > FAST_MODE_SESSION_LIMIT) {
            delete next.fastModeSessions[keys[0]];
          }
        } else {
          next.fastMode = args.fastMode;
        }
      }
      await saveConfig(next);
      sendMcpResult(callId, buildFastPopoverPayload(sessionId));
      return;
    }

    cindy.send({
      type: 'tool-result',
      callId,
      ok: false,
      errorCode: 'UNKNOWN_TOOL',
      message: `Unknown tool: ${tool}`,
    });
  } catch (err) {
    cindy.send({
      type: 'tool-result',
      callId,
      ok: false,
      errorCode: 'PLUGIN_ERROR',
      message: err && err.message ? err.message : String(err),
    });
  }
}

if (bc) {
  bc.onmessage = async (event) => {
    const data = event.data || {};
    if (data.type === 'settings-changed') {
      await loadConfig();
      await publishModels();
      broadcastState();
      publishFastControls();
    } else if (data.type === 'get-runtime-state') {
      await refreshModels(false);
      broadcastState();
    } else if (data.type === 'clear-trace') {
      trace = [];
      broadcastState();
    } else if (data.type === 'reset-session') {
      if (data.sessionId) sessions.delete(data.sessionId);
      else sessions.clear();
      broadcastState();
      publishFastControls(data.sessionId || undefined);
    } else if (data.type === 'simulate' && data.reqId) {
      await refreshModels(false);
      const p = data.payload || {};
      const calls = Array.isArray(p.calls) ? p.calls : [];
      const failure = {
        repeatFailures: Number(p.repeatFailures) || 0,
        turnErrored: Boolean(p.turnErrored),
      };
      const decision = resolveEffortForContext({
        route: p.route || {},
        calls,
        failure,
        requestedOverride: p.requested || undefined,
      });
      bc.postMessage({
        type: 'simulate-result',
        reqId: data.reqId,
        result: { decision, summary: shortReasonText(decision) },
      });
    }
  };
}

cindy.onHostMessage((msg) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'tool-call') {
    handleToolCall(msg);
    return;
  }
  if (msg.type === 'host-context-changed' && msg.context) {
    hostLocale = msg.context.uiLocale || msg.context.locale || hostLocale;
    if (bc) bc.postMessage({ type: 'host-locale-changed', locale: hostLocale });
    publishFastControls();
    return;
  }
  if (msg.type === 'ui-consumers') {
    const list = Array.isArray(msg.consumers) ? msg.consumers : [];
    activeFastConsumers = list
      .filter((item) => item && item.id === FAST_MODE_CONTROL_ID)
      .map((item) => ({
        sessionId: typeof item.sessionId === 'string' && item.sessionId ? item.sessionId : null,
        clientId: typeof item.clientId === 'string' && item.clientId ? item.clientId : null,
      }));
    publishFastControls();
    return;
  }
  if (msg.type !== 'event') return;
  if (msg.name === 'did-tool-execution') {
    handleToolExecution(msg);
  } else if (msg.name === 'did-turn-start' || msg.name === 'did-turn-end') {
    handleTurnEvent(msg);
  } else if (msg.name === 'will-start-task') {
    handleWillStartTask(msg);
  } else if (msg.name === 'will-start-turn') {
    handleWillStartTurn(msg);
  } else if (msg.name === 'will-model-request') {
    handleWillModelRequest(msg);
  } else if (msg.name === 'will-compose-context') {
    handleWillComposeContext(msg);
  }
});

// Boot: load config, host locale, models cache, and publish /models route entry.
(async () => {
  await Promise.all([loadConfig(), loadHostContext(), refreshModels(true)]);
  await publishModels();
  broadcastState();
  if (typeof cindy.ping === 'function') {
    try { await cindy.ping(); } catch { /* ignore */ }
  }
  publishFastControls();
})();
