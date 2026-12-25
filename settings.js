'use strict';

(() => {
  const UI = window.ThinkingLevelsUI;
  const bc = typeof BroadcastChannel === 'function' ? new BroadcastChannel('thinking-levels') : null;
  const $ = (s) => document.querySelector(s);

  let locale = 'zh-CN';
  let strings = UI.getStrings(locale);
  let cfg = {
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

  function applyI18n() {
    strings = UI.getStrings(locale);
    const { t, levelLabels } = strings;
    $('#lbl-enabled').textContent = t.enabled;
    $('#lbl-downgrade').textContent = t.allowDowngrade;
    $('#lbl-upgrade').textContent = t.allowUpgrade;
    $('#lbl-payload').textContent = t.payloadRewrite;
    $('#lbl-fast-mode').textContent = t.fastMode;
    $('#lbl-subagent').textContent = t.subagentLevel;
    $('#lbl-fallback').textContent = t.fallbackModel;
    $('#lbl-simple-tools').textContent = t.simpleTools;
    $('#lbl-simple-regex').textContent = t.simpleToolsRegex;
    $('#btn-pick-fallback').textContent = t.pickModel;
    $('#btn-clear-fallback').textContent = t.clear;
    $('#btn-save').textContent = t.save;
    $('#usage-hint').textContent = t.usageHint;

    const sel = $('#cfg-subagent');
    const prev = cfg.subagentLevel || 'inherit';
    sel.innerHTML = '';
    ['inherit', ...UI.ALL_LEVELS].forEach((val) => {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = levelLabels[val] || val;
      sel.appendChild(opt);
    });
    sel.value = prev;

    renderStatusBadge();
    renderFallbackText();
    renderSlider();
  }

  function renderStatusBadge() {
    const badge = $('#status-badge');
    const { t } = strings;
    badge.textContent = cfg.enabled ? t.statusOn : t.statusOff;
    badge.className = `tl-badge ${cfg.enabled ? 'tl-badge-ok' : 'tl-badge-warn'}`;
  }

  function renderFallbackText() {
    const el = $('#fallback-text');
    if (cfg.fallbackRoute && cfg.fallbackRoute.model) {
      const effort = cfg.fallbackRoute.effort ? ` (${cfg.fallbackRoute.effort})` : '';
      el.textContent = `${cfg.fallbackRoute.model}${effort}`;
      el.title = `${cfg.fallbackRoute.providerId}/${cfg.fallbackRoute.model}${effort}`;
    } else {
      el.textContent = strings.t.notSet;
      el.title = '';
    }
  }

  function renderSlider() {
    UI.createSegmentedSlider($('#default-slider'), {
      stops: UI.ALL_LEVELS,
      value: cfg.level || 'auto',
      labels: strings.levelLabels,
      title: strings.t.defaultLevel,
      onChange: (nextLevel) => {
        cfg.level = nextLevel;
        saveConfig();
      },
    });
  }

  function populateForm() {
    $('#cfg-enabled').checked = cfg.enabled !== false;
    $('#cfg-downgrade').checked = cfg.allowDowngrade !== false;
    $('#cfg-upgrade').checked = cfg.allowUpgrade === true;
    $('#cfg-payload').checked = cfg.payloadRewrite !== false;
    $('#cfg-fast-mode').checked = cfg.fastMode === true;
    $('#cfg-subagent').value = cfg.subagentLevel || 'inherit';
    $('#cfg-simple-tools').value = (cfg.simpleTools || []).join('\n');
    $('#cfg-simple-regex').value = (cfg.simpleToolsRegex || []).join('\n');
    renderStatusBadge();
    renderFallbackText();
    renderSlider();
  }

  function setStatus(text, kind) {
    const el = $('#save-status');
    el.textContent = text || '';
    el.className = `tl-status-line${kind ? ` is-${kind}` : ''}`;
  }

  async function saveConfig() {
    cfg.enabled = $('#cfg-enabled').checked;
    cfg.allowDowngrade = $('#cfg-downgrade').checked;
    cfg.allowUpgrade = $('#cfg-upgrade').checked;
    cfg.payloadRewrite = $('#cfg-payload').checked;
    cfg.fastMode = $('#cfg-fast-mode').checked;
    cfg.subagentLevel = $('#cfg-subagent').value || 'inherit';
    cfg.simpleTools = UI.parseListInput($('#cfg-simple-tools').value);
    cfg.simpleToolsRegex = UI.parseLinesInput($('#cfg-simple-regex').value);
    renderStatusBadge();
    try {
      // Merge latest per-session Fast Mode and model overrides to avoid clobbering concurrent popover/panel edits.
      const latestRes = await fetch('/kv').catch(() => null);
      if (latestRes && latestRes.ok) {
        const latest = await latestRes.json().catch(() => null);
        if (latest && typeof latest === 'object') {
          if (latest.fastModeSessions && typeof latest.fastModeSessions === 'object') {
            cfg.fastModeSessions = latest.fastModeSessions;
          }
          if (latest.models && typeof latest.models === 'object') {
            cfg.models = latest.models;
          }
        }
      }
      const res = await fetch('/kv', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cfg),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setStatus(strings.t.saved, 'ok');
      if (bc) bc.postMessage({ type: 'settings-changed' });
      setTimeout(() => {
        if ($('#save-status').textContent === strings.t.saved) setStatus('', '');
      }, 2200);
    } catch (err) {
      setStatus(`${strings.t.saveError}: ${err.message}`, 'err');
    }
  }

  async function loadContextAndConfig() {
    try {
      const ctxRes = await fetch('/app-context');
      if (ctxRes.ok) {
        const ctxBody = await ctxRes.json();
        locale = ctxBody?.context?.uiLocale || ctxBody?.context?.locale || 'zh-CN';
      }
    } catch {
      // Ignore.
    }
    try {
      const kvRes = await fetch('/kv');
      if (kvRes.ok) {
        const raw = await kvRes.json();
        cfg = { ...cfg, ...(raw || {}) };
        if (!raw || typeof raw.models !== 'object' || raw.models === null) cfg.models = {};
      }
    } catch {
      // Ignore.
    }
    applyI18n();
    populateForm();
  }

  $('#btn-save').onclick = () => saveConfig();
  $('#cfg-enabled').onchange = () => saveConfig();
  $('#cfg-downgrade').onchange = () => saveConfig();
  $('#cfg-upgrade').onchange = () => saveConfig();
  $('#cfg-payload').onchange = () => saveConfig();
  $('#cfg-fast-mode').onchange = () => saveConfig();
  $('#cfg-subagent').onchange = () => saveConfig();

  $('#btn-pick-fallback').onclick = async () => {
    const btn = $('#btn-pick-fallback');
    if (typeof window.cindyUI?.pickModel === 'function') {
      const rect = btn.getBoundingClientRect();
      const res = await window.cindyUI.pickModel({
        anchor: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        initial: cfg.fallbackRoute || undefined,
        allowRemote: false,
      });
      if (res && res.ok && res.route) {
        cfg.fallbackRoute = res.route;
        renderFallbackText();
        saveConfig();
      }
      return;
    }
    try {
      const res = await fetch('/model-picker', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initial: cfg.fallbackRoute || undefined, allowRemote: false }),
      });
      const body = await res.json();
      if (body && body.ok && body.route) {
        cfg.fallbackRoute = body.route;
        renderFallbackText();
        saveConfig();
      }
    } catch {
      setStatus(strings.t.pickerUnsupported, 'err');
    }
  };

  $('#btn-clear-fallback').onclick = () => {
    cfg.fallbackRoute = null;
    renderFallbackText();
    saveConfig();
  };

  if (bc) {
    bc.onmessage = (event) => {
      const msg = event.data || {};
      if (msg.type === 'host-locale-changed' && msg.locale) {
        locale = msg.locale;
        applyI18n();
      } else if (msg.type === 'runtime-state' && msg.state?.config) {
        cfg = { ...cfg, ...msg.state.config };
        populateForm();
      }
    };
  }

  fetch('/wake').catch(() => {});
  loadContextAndConfig();
})();
