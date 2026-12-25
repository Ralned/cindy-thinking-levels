'use strict';

(() => {
  const UI = window.ThinkingLevelsUI;
  const bc = typeof BroadcastChannel === 'function' ? new BroadcastChannel('thinking-levels') : null;
  const $ = (s) => document.querySelector(s);

  let locale = 'zh-CN';
  let strings = UI.getStrings(locale);
  let activeTab = 'models';
  let expandedModelKey = null;
  let models = [];
  let state = {
    config: {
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
    },
    sessions: [],
    trace: [],
  };

  function setStatus(text, kind) {
    const el = $('#panel-status');
    el.textContent = text || '';
    el.className = `tl-status-line${kind ? ` is-${kind}` : ''}`;
  }

  function applyI18n() {
    strings = UI.getStrings(locale);
    const { t, levelLabels } = strings;
    $('#page-title').textContent = t.title;
    $('#page-subtitle').textContent = t.subtitle;
    $('#btn-refresh').textContent = t.refresh;
    $('#lbl-p-downgrade').textContent = t.allowDowngrade;
    $('#lbl-p-upgrade').textContent = t.allowUpgrade;
    $('#lbl-p-payload').textContent = t.payloadRewrite;
    $('#lbl-p-fast-mode').textContent = t.fastMode;
    $('#tab-models').textContent = t.tabModels;
    $('#tab-sessions').textContent = t.tabSessions;
    $('#tab-trace').textContent = t.tabTrace;
    $('#tab-sim').textContent = t.tabSim;
    $('#model-search').placeholder = t.searchModels;
    $('#lbl-show-hidden').textContent = t.showHidden;
    $('#sessions-title').textContent = t.tabSessions;
    $('#btn-reset-sessions').textContent = t.resetSessions;
    $('#trace-title').textContent = t.tabTrace;
    $('#btn-clear-trace').textContent = t.clearTrace;
    $('#lbl-sim-model').textContent = t.colModel;
    $('#lbl-sim-level').textContent = t.defaultLevel;
    $('#lbl-sim-calls').textContent = t.simCallsLabel;
    $('#lbl-sim-failures').textContent = t.simRepeatFailures;
    $('#lbl-sim-errored').textContent = t.simTurnErrored;
    $('#btn-sim-run').textContent = t.simRun;

    const simLvl = $('#sim-level');
    const prevLvl = simLvl.value || 'auto';
    simLvl.innerHTML = '';
    UI.ALL_LEVELS.forEach((v) => {
      const opt = document.createElement('option');
      opt.value = v;
      opt.textContent = levelLabels[v] || v;
      simLvl.appendChild(opt);
    });
    simLvl.value = prevLvl;

    renderAll();
  }

  function modelOverrideKey(m) {
    return `${m.providerId}/${m.id}`;
  }

  function lookupOverride(m) {
    const map = state.config.models || {};
    const keys = [
      `${m.providerId}/${m.id}`,
      `${m.agent}/${m.id}`,
      m.id,
    ];
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(map, k)) {
        const val = map[k];
        return { key: k, level: typeof val === 'string' ? val : val?.level || null };
      }
    }
    return { key: null, level: null };
  }

  async function saveConfig(nextCfg) {
    state.config = nextCfg;
    try {
      const res = await fetch('/kv', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextCfg),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setStatus(strings.t.saved, 'ok');
      if (bc) bc.postMessage({ type: 'settings-changed' });
      setTimeout(() => {
        if ($('#panel-status').textContent === strings.t.saved) setStatus('', '');
      }, 2000);
    } catch (err) {
      setStatus(`${strings.t.saveError}: ${err.message}`, 'err');
    }
    renderAll();
  }

  function renderHeader() {
    const { t } = strings;
    const cfg = state.config;
    const statusBadge = $('#status-badge');
    statusBadge.textContent = cfg.enabled !== false ? t.statusOn : t.statusOff;
    statusBadge.className = `tl-badge ${cfg.enabled !== false ? 'tl-badge-ok' : 'tl-badge-warn'}`;

    const summary = $('#summary-badges');
    summary.innerHTML = '';
    const overrideCount = Object.keys(cfg.models || {}).length;
    [
      `${overrideCount} ${t.modelOverrideCount}`,
      `${(state.sessions || []).length} ${t.sessionCount}`,
      `${(state.trace || []).length} ${t.traceCount}`,
    ].forEach((text) => {
      const b = document.createElement('span');
      b.className = 'tl-badge';
      b.textContent = text;
      summary.appendChild(b);
    });
  }

  function renderGlobalControls() {
    const cfg = state.config;
    $('#p-downgrade').checked = cfg.allowDowngrade !== false;
    $('#p-upgrade').checked = cfg.allowUpgrade === true;
    $('#p-payload').checked = cfg.payloadRewrite !== false;
    $('#p-fast-mode').checked = cfg.fastMode === true;
    UI.createSegmentedSlider($('#global-slider'), {
      stops: UI.ALL_LEVELS,
      value: cfg.level || 'auto',
      labels: strings.levelLabels,
      title: strings.t.defaultLevel,
      onChange: (nextLevel) => {
        saveConfig({ ...state.config, level: nextLevel });
      },
    });
  }

  function renderModels() {
    const { t, levelLabels } = strings;
    const q = ($('#model-search').value || '').trim().toLowerCase();
    const showHidden = $('#show-hidden').checked;
    const listEl = $('#model-list');
    listEl.innerHTML = '';

    const simSel = $('#sim-model');
    const prevSim = simSel.value;
    simSel.innerHTML = '';

    const filtered = models.filter((m) => {
      if (!showHidden && m.visible === false) return false;
      if (!q) return true;
      const hay = `${m.name || ''} ${m.id || ''} ${m.providerName || ''} ${m.providerId || ''} ${m.agent || ''}`.toLowerCase();
      return hay.includes(q);
    });

    models.forEach((m) => {
      const opt = document.createElement('option');
      opt.value = `${m.providerId}||${m.id}||${m.agent}`;
      opt.textContent = `${m.name || m.id} (${m.providerName || m.providerId})`;
      simSel.appendChild(opt);
    });
    if (prevSim && [...simSel.options].some((o) => o.value === prevSim)) {
      simSel.value = prevSim;
    }

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'tl-muted';
      empty.textContent = t.noModels;
      listEl.appendChild(empty);
      return;
    }

    filtered.forEach((m) => {
      const key = modelOverrideKey(m);
      const ov = lookupOverride(m);
      const efforts = Array.isArray(m.efforts) ? m.efforts : [];
      const fam = UI.detectFamilyLabel(m);
      const item = document.createElement('div');
      item.className = 'tl-model-item';

      const main = document.createElement('div');
      main.className = 'tl-model-main';

      const meta = document.createElement('div');
      meta.className = 'tl-model-meta';
      const nameRow = document.createElement('div');
      nameRow.className = 'tl-model-name';
      const nameText = document.createElement('span');
      nameText.textContent = m.name || m.id;
      nameRow.appendChild(nameText);

      if (fam) {
        const famBadge = document.createElement('span');
        famBadge.className = 'tl-badge';
        famBadge.textContent = fam;
        nameRow.appendChild(famBadge);
      }

      const subRow = document.createElement('div');
      subRow.className = 'tl-muted tl-mono';
      const effortText = efforts.length > 0 ? efforts.join(' / ') : t.noReasoning;
      subRow.textContent = `${m.providerName || m.providerId} · ${m.agent} · ${effortText}`;

      meta.appendChild(nameRow);
      meta.appendChild(subRow);

      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `tl-chip${ov.level ? ' tl-chip-active' : ''}`;
      chip.textContent = ov.level ? (levelLabels[ov.level] || ov.level) : `${t.followDefault} (${levelLabels[state.config.level] || state.config.level})`;
      chip.onclick = () => {
        expandedModelKey = expandedModelKey === key ? null : key;
        renderModels();
      };

      main.appendChild(meta);
      main.appendChild(chip);
      item.appendChild(main);

      if (expandedModelKey === key) {
        const box = document.createElement('div');
        box.className = 'tl-model-slider-box';
        const stops = efforts.length > 0 ? ['auto', ...efforts] : UI.ALL_LEVELS;
        UI.createSegmentedSlider(box, {
          stops,
          value: ov.level || state.config.level || 'auto',
          labels: levelLabels,
          title: m.name || m.id,
          resetLabel: t.resetDefault,
          onChange: (nextLevel) => {
            const nextModels = { ...(state.config.models || {}) };
            nextModels[key] = { ...(nextModels[key] || {}), level: nextLevel };
            saveConfig({ ...state.config, models: nextModels });
          },
          onReset: () => {
            const nextModels = { ...(state.config.models || {}) };
            delete nextModels[key];
            if (ov.key && ov.key !== key) delete nextModels[ov.key];
            saveConfig({ ...state.config, models: nextModels });
          },
        });
        item.appendChild(box);
      }

      listEl.appendChild(item);
    });
  }

  function renderSessions() {
    const { t } = strings;
    const container = $('#sessions-list');
    container.innerHTML = '';
    const list = state.sessions || [];
    if (list.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'tl-muted';
      empty.textContent = t.noSessions;
      container.appendChild(empty);
      return;
    }

    list.forEach((s) => {
      const card = document.createElement('div');
      card.className = 'tl-card-flat';
      const head = document.createElement('div');
      head.className = 'tl-row';
      const idEl = document.createElement('span');
      idEl.className = 'tl-mono';
      idEl.textContent = s.sessionId.length > 18 ? `${s.sessionId.slice(0, 8)}…${s.sessionId.slice(-6)}` : s.sessionId;
      idEl.title = s.sessionId;

      const badges = document.createElement('div');
      badges.className = 'tl-row-tight';
      const proj = document.createElement('span');
      proj.className = 'tl-badge tl-badge-accent';
      proj.textContent = `auto → ${s.projectedAutoLevel}`;
      badges.appendChild(proj);
      if (s.fastMode) {
        const fastBadge = document.createElement('span');
        fastBadge.className = 'tl-badge tl-badge-fast';
        fastBadge.textContent = 'Fast';
        badges.appendChild(fastBadge);
      }
      if (s.repeatFailures > 0) {
        const fb = document.createElement('span');
        fb.className = 'tl-badge tl-badge-warn';
        fb.textContent = `fail×${s.repeatFailures}`;
        badges.appendChild(fb);
      }
      if (s.turnErrored) {
        const eb = document.createElement('span');
        eb.className = 'tl-badge tl-badge-err';
        eb.textContent = 'turn error';
        badges.appendChild(eb);
      }
      head.appendChild(idEl);
      head.appendChild(badges);

      const meta = document.createElement('div');
      meta.className = 'tl-muted';
      meta.style.marginTop = '4px';
      meta.textContent = `${t.colTools}: ${s.callCount} / ${s.simpleRatio}% / ${s.heaviestArgs}B · ${UI.formatReason(s.projectedReason, t)}`;

      card.appendChild(head);
      card.appendChild(meta);

      if (Array.isArray(s.recentCalls) && s.recentCalls.length > 0) {
        const toolsRow = document.createElement('div');
        toolsRow.className = 'tl-row-tight';
        toolsRow.style.marginTop = '6px';
        s.recentCalls.forEach((c) => {
          const pill = document.createElement('span');
          pill.className = 'tl-badge tl-mono';
          pill.textContent = `${c.name}(${c.argsSize})`;
          toolsRow.appendChild(pill);
        });
        card.appendChild(toolsRow);
      }

      container.appendChild(card);
    });
  }

  function renderTrace() {
    const { t } = strings;
    const container = $('#trace-container');
    container.innerHTML = '';
    const list = state.trace || [];
    if (list.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'tl-muted';
      empty.textContent = t.noTrace;
      container.appendChild(empty);
      return;
    }

    const wrap = document.createElement('div');
    wrap.className = 'tl-table-wrap';
    const table = document.createElement('table');
    table.className = 'tl-table';
    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    [t.colTime, t.colHook, t.colModel, t.colIntent, t.colReason].forEach((label) => {
      const th = document.createElement('th');
      th.textContent = label;
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);
    table.appendChild(thead);
    const tbody = document.createElement('tbody');
    list.forEach((row) => {
      const tr = document.createElement('tr');
      const timeStr = new Date(row.ts).toLocaleTimeString([], { hour12: false });
      const intentEff = `${row.requested} → ${row.effective || 'default'}`;
      const cells = [
        timeStr,
        row.hook,
        row.model || '-',
        intentEff + (row.applied ? ' ✓' : ''),
        UI.formatReason(row.reason, t),
      ];
      cells.forEach((text, idx) => {
        const td = document.createElement('td');
        td.textContent = text;
        if (idx === 0 || idx === 1 || idx === 3) td.className = 'tl-mono';
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    wrap.appendChild(table);
    container.appendChild(wrap);
  }

  function renderAll() {
    renderHeader();
    renderGlobalControls();
    renderModels();
    renderSessions();
    renderTrace();
  }

  function switchTab(tab) {
    activeTab = tab;
    document.querySelectorAll('.tl-tab').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.tab === tab);
    });
    ['models', 'sessions', 'trace', 'sim'].forEach((id) => {
      $(`#view-${id}`).classList.toggle('tl-hidden', id !== tab);
    });
  }

  async function refreshAll() {
    try {
      const ctxRes = await fetch('/app-context');
      if (ctxRes.ok) {
        const body = await ctxRes.json();
        locale = body?.context?.uiLocale || body?.context?.locale || locale;
      }
    } catch {
      // Ignore.
    }
    try {
      const mRes = await fetch('/agent-models');
      if (mRes.ok) {
        const body = await mRes.json();
        if (Array.isArray(body?.models)) models = body.models;
      }
    } catch {
      // Ignore.
    }
    try {
      const kvRes = await fetch('/kv');
      if (kvRes.ok) {
        const raw = await kvRes.json();
        state.config = { ...state.config, ...(raw || {}) };
        if (!raw || typeof raw.models !== 'object' || raw.models === null) state.config.models = {};
      }
    } catch {
      // Ignore.
    }
    await fetch('/wake').catch(() => {});
    if (bc) bc.postMessage({ type: 'get-runtime-state' });
    applyI18n();
  }

  function runSimulation() {
    const rawLines = UI.parseLinesInput($('#sim-calls').value);
    const calls = rawLines.map((line) => {
      const parts = line.split(/\s+/);
      const name = parts[0] || 'tool';
      const argsSize = Math.max(0, Number(parts[1]) || 0);
      return { name, argsSize };
    });
    const sel = $('#sim-model').value || '';
    const [providerId = '', model = '', agentKind = ''] = sel.split('||');
    const reqId = `sim-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    if (!bc) return;
    bc.postMessage({
      type: 'simulate',
      reqId,
      payload: {
        route: { providerId, model, agentKind },
        calls,
        requested: $('#sim-level').value || 'auto',
        repeatFailures: Number($('#sim-failures').value) || 0,
        turnErrored: $('#sim-errored').checked,
      },
    });
  }

  document.querySelectorAll('.tl-tab').forEach((btn) => {
    btn.onclick = () => switchTab(btn.dataset.tab);
  });

  $('#btn-refresh').onclick = () => refreshAll();
  $('#model-search').oninput = () => renderModels();
  $('#show-hidden').onchange = () => renderModels();
  $('#p-downgrade').onchange = () => saveConfig({ ...state.config, allowDowngrade: $('#p-downgrade').checked });
  $('#p-upgrade').onchange = () => saveConfig({ ...state.config, allowUpgrade: $('#p-upgrade').checked });
  $('#p-payload').onchange = () => saveConfig({ ...state.config, payloadRewrite: $('#p-payload').checked });
  $('#p-fast-mode').onchange = () => saveConfig({ ...state.config, fastMode: $('#p-fast-mode').checked });
  $('#btn-clear-trace').onclick = () => {
    if (bc) bc.postMessage({ type: 'clear-trace' });
  };
  $('#btn-reset-sessions').onclick = () => {
    if (bc) bc.postMessage({ type: 'reset-session' });
  };
  $('#btn-sim-run').onclick = () => runSimulation();

  if (bc) {
    bc.onmessage = (event) => {
      const msg = event.data || {};
      if (msg.type === 'runtime-state' && msg.state) {
        state = {
          ...state,
          ...msg.state,
        };
        if (msg.state.hostLocale) locale = msg.state.hostLocale;
        applyI18n();
      } else if (msg.type === 'host-locale-changed' && msg.locale) {
        locale = msg.locale;
        applyI18n();
      } else if (msg.type === 'simulate-result' && msg.result) {
        const out = $('#sim-output');
        const { decision } = msg.result;
        out.classList.remove('tl-hidden');
        out.innerHTML = '';
        const row = document.createElement('div');
        row.className = 'tl-row-tight';
        const lbl = document.createElement('strong');
        lbl.textContent = `${strings.t.simResult}: `;
        const badge = document.createElement('span');
        badge.className = 'tl-badge tl-badge-accent';
        badge.textContent = decision.effective || 'strip / default';
        const reason = document.createElement('span');
        reason.className = 'tl-muted';
        reason.textContent = UI.formatReason(decision.reason, strings.t);
        row.appendChild(lbl);
        row.appendChild(badge);
        row.appendChild(reason);
        out.appendChild(row);
      }
    };
  }

  refreshAll();
})();
