/*lnc-cpa-renderer-v20*/
;(function(){
  if (typeof window === "undefined" || typeof document === "undefined") return;
  let electron = null;
  try {
    electron = require("electron");
  } catch (_e) {}

  window.__lncPendingQueue = window.__lncPendingQueue || [];
  window.__lncPendingCallbacks = window.__lncPendingCallbacks || {};
  window.__lncResolvePending = function(id, res) {
    const cb = window.__lncPendingCallbacks[id];
    if (cb) {
      delete window.__lncPendingCallbacks[id];
      cb(res);
    }
  };

  const ipcInvoke = async (action, payload = {}) => {
    if (electron && electron.ipcRenderer) {
      return await electron.ipcRenderer.invoke("lnc-llm-harness", action, payload);
    }
    if (window.__lncHarnessBridge && typeof window.__lncHarnessBridge.invoke === "function") {
      return await window.__lncHarnessBridge.invoke(action, payload);
    }
    return await new Promise((resolve) => {
      const id = "req_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);
      window.__lncPendingCallbacks[id] = resolve;
      window.__lncPendingQueue.push({ id, action, payload });
    });
  };

  try {
    if (electron && electron.contextBridge && electron.ipcRenderer) {
      electron.contextBridge.exposeInMainWorld("__lncHarnessBridge", {
        invoke: (action, payload) => electron.ipcRenderer.invoke("lnc-llm-harness", action, payload)
      });
    }
  } catch (_e) {}

  const EFFORT_LABELS = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra", max: "Max" };

  function inferContextAndCompactFromSpec(rawModelObj) {
    const m = typeof rawModelObj === "string" ? { id: rawModelObj } : (rawModelObj || {});
    const id = String(m.id || "").toLowerCase();
    const explicitCtx = Number(
      m.inputTokenLimit ||
      m.contextWindow ||
      m.context_window ||
      m.context_length ||
      m.max_context_length ||
      m.max_input_tokens ||
      m.runtime?.max_input_tokens ||
      0
    );
    const explicitCompact = Number(
      m.autoCompactLimit ||
      m.auto_compact_token_limit ||
      m.runtime?.auto_compact_token_limit ||
      0
    );

    let ctx = explicitCtx > 0 ? explicitCtx : 272000;
    if (explicitCtx <= 0) {
      if ((id.includes("deepseek") && id.includes("flash")) && (id.includes("free") || id.startsWith("opencode/"))) {
        ctx = 200000;
      } else if (id.includes("gpt-6.1-terra") || id.includes("gpt-6-1-terra") || id.includes("gpt-6.1-sol") || id.includes("gpt-6-luna") || id.includes("gpt-5.6-luna") || id.includes("gpt-5.5") || id.includes("gpt-5.4") || id.includes("chatgpt/")) {
        ctx = 272000;
      } else if (id.includes("deepseek-v4") || id.includes("deepseek-flash") || id.includes("qwen3.8") || id.includes("qwen3.7") || id.includes("kimi-k3") || id.includes("kimi-k2.8") || id.includes("muse-spark") || id.includes("muse-wonder") || id.includes("gemini-")) {
        ctx = 1048576;
      } else if (id.includes("glm-5.3-flash") && (id.includes("free") || id.startsWith("opencode/"))) {
        ctx = 200000;
      } else if (id.includes("glm-5.3") || id.includes("glm5.3") || id.includes("glm-5.2-1m")) {
        ctx = 1048576;
      } else if (id.includes("claude-haiku-5-5") || id.includes("claude-haiku-5.5")) {
        ctx = 200000;
      } else if (id.includes("claude-opus-5") || id.includes("claude-sonnet-5") || id.includes("claude-fable-5") || id.includes("claude-opus-4.8") || id.includes("claude-opus-4-8") || id.includes("claude-opus-4.7") || id.includes("claude-opus-4-7") || id.includes("gpt-6-astra") || id.includes("gpt-6-sol") || id.includes("gpt-5.6-sol") || id.includes("gpt-5.6-terra") || id.includes("nemotron-3")) {
        ctx = 1000000;
      } else if (id.includes("grok-4") || id.includes("longcat-2.0") || id.includes("dots-3-note")) {
        ctx = 500000;
      } else if (id.includes("kimi-k2") || id.includes("mimo-v2") || id.includes("minimax-m") || id.includes("qwen4") || id.includes("qwen3.6") || id.includes("swe-2") || id.includes("swe-1.7") || id.includes("hy3") || id.includes("hy4") || id.includes("step-") || id.includes("solar-pro4") || id.includes("laguna-") || id.includes("flint-40b")) {
        ctx = 262144;
      } else if (id.includes("claude-") || id.includes("glm-5") || id.includes("swe-") || id.includes("big-pickle") || id.includes("omen-alpha")) {
        ctx = 200000;
      } else if (id.includes("deepseek-chat-v3") || id.includes("gpt-oss-") || id.includes("ling-3.0") || id.includes("agnes-")) {
        ctx = 131072;
      } else {
        ctx = 272000;
      }
    }
    const compact = explicitCompact > 0
      ? explicitCompact
      : Math.round(ctx * 0.9);
    return { contextWindow: ctx, autoCompactLimit: compact };
  }

  function formatTokenShort(n) {
    const num = Number(n) || 0;
    if (num >= 1000000) {
      const m = num / 1000000;
      return (Number.isInteger(m) ? m : m.toFixed(1).replace(/\.0$/, "")) + "M";
    }
    if (num >= 1000) {
      return Math.round(num / 1000) + "k";
    }
    return String(num);
  }

  function buildThinkingFromSpec(cm) {
    const levels = Array.isArray(cm.effortLevels) ? cm.effortLevels.filter(Boolean) : [];
    if (cm.reasoningType === "none" || levels.length === 0) {
      return { type: "none" };
    }
    const defEffort = levels.includes(cm.defaultEffort) ? cm.defaultEffort : (levels.includes("medium") ? "medium" : levels[0]);
    return {
      type: "effort",
      description: cm.sourceNote || "Source reasoning levels from LLM Provider.",
      effort_options: levels.map(lvl => {
        const o = { id: lvl, name: EFFORT_LABELS[lvl] || lvl };
        if (lvl === defEffort) {
          o.recommended = true;
          o.badge = { message: "Recommended", variant: "neutral" };
        }
        return o;
      })
    };
  }

  function transformModelsArrayWithConfig(origModels, cfg) {
    if (!Array.isArray(origModels)) return origModels;
    if (!cfg || cfg.standaloneEnabled === false) return origModels;

    const nativeOnly = origModels.filter(m => m && !m._claudePatchedCpa && !m._lncPinned);
    const tmplMap = {};
    for (const m of nativeOnly) {
      if (m && m.id) tmplMap[m.id] = m;
    }

    const nativeOrder = Array.isArray(cfg.nativeModelOrder) ? cfg.nativeModelOrder : [];
    const sortedNative = nativeOnly.slice().sort((a, b) => {
      const ia = nativeOrder.indexOf(a?.id);
      const ib = nativeOrder.indexOf(b?.id);
      return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
    });

    const placementMap = cfg.nativeModelPlacement || {};
    const seenMap = cfg.subModelSeenAt || {};
    const ackMap = cfg.subModelAcked || {};
    const nowTs = Date.now();
    const nativeOut = [];

    for (const m of sortedNative) {
      if (!m || !m.id) continue;
      const clone = JSON.parse(JSON.stringify(m));
      if (clone.badge && clone.badge.message === "Requires usage credits") delete clone.badge;
      const seenAt = Number(seenMap[clone.id] || 0);
      if (seenAt > 0 && nowTs - seenAt <= 72 * 3600 * 1000 && !ackMap[clone.id] && !clone.badge) {
        clone.badge = { message: "NEW", variant: "neutral" };
      }
      const rule = placementMap[clone.id];
      if (rule === "hidden") continue;
      if (rule === "main") {
        clone.section = "main";
        clone.quick_select = true;
      } else if (rule === "overflow") {
        clone.section = "overflow";
        delete clone.quick_select;
      }
      nativeOut.push(clone);
    }

    const enabledCustom = (cfg.customModels || []).filter(
      cm => cm && cm.id && cm.enabled !== false && cm.placement !== "hidden"
    );
    const customOut = [];
    for (const cm of enabledCustom) {
      const behavesAs = cm.behavesAs || cfg.defaultBehavesAs || "claude-opus-5-5";
      const base = tmplMap[behavesAs] || tmplMap["claude-opus-5-5"] || nativeOnly[0] || {};
      const clone = JSON.parse(JSON.stringify(base));
      const levels = Array.isArray(cm.effortLevels) && cm.reasoningType !== "none" ? cm.effortLevels : [];
      const defEffort = levels.includes(cm.defaultEffort) ? cm.defaultEffort : (levels[0] || "medium");
      const displayName = cm.name || cm.id;
      clone.id = cm.id;
      clone.name = displayName;
      clone.short_name = displayName;
      delete clone.description;
      clone.section = cm.placement === "overflow" ? "overflow" : "main";
      if (clone.section === "main") {
        clone.quick_select = true;
      } else {
        delete clone.quick_select;
      }
      clone.behaves_as = behavesAs;
      clone.thinking = buildThinkingFromSpec(cm);
      const ctxSpec = inferContextAndCompactFromSpec(cm);
      const ctxWin = Number(cm.contextWindow) > 0 ? Number(cm.contextWindow) : ctxSpec.contextWindow;
      const compactLim = Number(cm.autoCompactLimit) > 0 ? Number(cm.autoCompactLimit) : ctxSpec.autoCompactLimit;
      clone.context_window = ctxWin;
      clone.auto_compact_token_limit = compactLim;
      clone.runtime = Object.assign({}, clone.runtime || {}, {
        max_input_tokens: ctxWin,
        auto_compact_token_limit: compactLim,
        effort_levels: levels,
        default_effort: defEffort
      });
      delete clone.badge;
      delete clone.disabled;
      delete clone.disabled_reason;
      delete clone.min_claude_code_version;
      clone._claudePatchedCpa = true;
      const idx = customOut.findIndex(x => x && x.id === cm.id);
      if (idx >= 0) customOut[idx] = clone;
      else customOut.push(clone);
    }

    const customIds = new Set(customOut.map(x => x.id));
    const dedupedNative = nativeOut.filter(x => !customIds.has(x.id));
    const out = cfg.customModelsFirst !== false
      ? [...customOut, ...dedupedNative]
      : [...dedupedNative, ...customOut];

    const uOrder = Array.isArray(cfg.unifiedModelOrder) ? cfg.unifiedModelOrder : [];
    if (uOrder.length > 0) {
      out.sort((a, b) => {
        const ia = uOrder.indexOf(a?.id);
        const ib = uOrder.indexOf(b?.id);
        return (ia === -1 ? 9999 : ia) - (ib === -1 ? 9999 : ib);
      });
    }

    // Also include any custom model currently assigned to an existing local session as an overflow entry (skip retired upstream Sub models)
    try {
      const knownSessModels = Array.isArray(window.__lncKnownSessionModels) ? window.__lncKnownSessionModels : [];
      const retiredMap = cfg.retiredSubPrefs || {};
      for (const sm of knownSessModels) {
        const cleanSm = String(sm || "").replace(/\[(1|2)m\]$/i, "").trim();
        if (!cleanSm || cleanSm === "default" || out.some(x => x && x.id === cleanSm)) continue;
        const isKnownCustom =
          (cfg.customModels || []).some(c => c && c.id === cleanSm) ||
          (cfg.cachedCatalogModels || []).some(c => c && c.id === cleanSm);
        if (!isKnownCustom && (retiredMap[cleanSm] || /^claude-(opus|sonnet|haiku|fable)-/i.test(cleanSm))) continue;
        const base = tmplMap[cfg.defaultBehavesAs || "claude-opus-5-5"] || tmplMap["claude-opus-5-5"] || nativeOnly[0] || {};
        const clone = JSON.parse(JSON.stringify(base));
        const ctxSpec = inferContextAndCompactFromSpec(cleanSm);
        clone.id = cleanSm;
        clone.name = cleanSm;
        clone.short_name = cleanSm;
        delete clone.description;
        clone.section = "overflow";
        delete clone.quick_select;
        clone.context_window = ctxSpec.contextWindow;
        clone.auto_compact_token_limit = ctxSpec.autoCompactLimit;
        clone.runtime = Object.assign({}, clone.runtime || {}, {
          max_input_tokens: ctxSpec.contextWindow,
          auto_compact_token_limit: ctxSpec.autoCompactLimit
        });
        delete clone.badge;
        delete clone.disabled;
        delete clone.disabled_reason;
        delete clone.min_claude_code_version;
        clone._claudePatchedCpa = true;
        out.push(clone);
      }
    } catch (_ksmErr) {}

    if (out.length === 0 && nativeOnly.length > 0) out.push(nativeOnly[0]);
    return out;
  }

  function getConfigFromDom() {
    try {
      const rawAttr = document.documentElement?.getAttribute("data-lnc-catalog-config");
      if (rawAttr) return JSON.parse(rawAttr);
    } catch (_e) {}
    return null;
  }

  function findLiveQueryClient() {
    try {
      const els = document.querySelectorAll("button, div, main, nav");
      for (const el of els) {
        const fk = Object.keys(el).find(k => k.startsWith("__reactFiber$"));
        if (!fk) continue;
        let anc = el[fk];
        while (anc) {
          if (anc.memoizedProps?.client && typeof anc.memoizedProps.client.getQueryCache === "function") {
            return anc.memoizedProps.client;
          }
          anc = anc.return;
        }
      }
    } catch (_e) {}
    return null;
  }

  let stateCache = null;
  let cachedCustomAgents = Array.isArray(window.__lncInitialState?.agentInfo?.agents)
    ? window.__lncInitialState.agentInfo.agents
    : [];
  const sessionAgentsMap = Object.assign({}, window.__lncInitialState?.agentInfo?.sessionAgents || {});
  let activeAgentPickerMenu = null;

  function syncDraftLocalStorageAgent(sessionId, agentName) {
    if (!sessionId) return;
    try {
      const key = "composer-draft:epitaxy-" + sessionId;
      const raw = window.localStorage.getItem(key);
      let parsed = {};
      if (raw) {
        try { parsed = JSON.parse(raw) || {}; } catch (_e) { parsed = {}; }
      }
      const nextAgent = agentName ? String(agentName).trim() : undefined;
      if ((parsed.agent || undefined) === nextAgent) return;
      if (nextAgent) {
        parsed.agent = nextAgent;
        if (!Array.isArray(parsed.files)) parsed.files = [];
        if (!Array.isArray(parsed.snippets)) parsed.snippets = [];
        if (typeof parsed.text !== "string") parsed.text = "";
        window.localStorage.setItem(key, JSON.stringify(parsed));
      } else if (raw) {
        delete parsed.agent;
        window.localStorage.setItem(key, JSON.stringify(parsed));
      }
    } catch (_e) {}
  }

  function syncAllKnownSessionAgentsToLocalStorage() {
    try {
      for (const [sid, agName] of Object.entries(sessionAgentsMap)) {
        if (sid && agName) {
          syncDraftLocalStorageAgent(sid, agName);
        }
      }
    } catch (_e) {}
  }

  function findActiveAgentReactBinding() {
    let setSelectedAgentFn = null;
    let scopeStoreObj = null;
    let sessionId = null;
    let currentAgent = null;
    let cwd = null;
    try {
      const tb = document.querySelector(".epitaxy-titlebar-end");
      const seeds = tb
        ? [tb, ...Array.from(tb.querySelectorAll("button")), ...Array.from(document.querySelectorAll("main, [data-testid], textarea"))]
        : Array.from(document.querySelectorAll("button, main, div"));
      for (const node of seeds) {
        if (!node) continue;
        const k = Object.keys(node).find(x => x.startsWith("__reactFiber$"));
        let curr = k ? node[k] : null;
        let d = 0;
        while (curr && d < 35) {
          const p = curr.memoizedProps;
          if (p && typeof p === "object") {
            if (!setSelectedAgentFn && typeof p.setSelectedAgent === "function") {
              setSelectedAgentFn = p.setSelectedAgent;
            }
            if (!scopeStoreObj && p.scopeStore && typeof p.scopeStore.getState === "function") {
              scopeStoreObj = p.scopeStore;
            }
            if (!sessionId && typeof p.sessionId === "string" && p.sessionId) {
              sessionId = p.sessionId;
            }
            if (!cwd && typeof p.cwd === "string" && p.cwd) {
              cwd = p.cwd;
            }
            if (currentAgent === null && typeof p.selectedAgent === "string" && p.selectedAgent) {
              currentAgent = p.selectedAgent;
            }
          }
          curr = curr.return;
          d++;
        }
        if (setSelectedAgentFn && scopeStoreObj && sessionId) break;
      }
      if (scopeStoreObj && typeof scopeStoreObj.getState === "function") {
        const st = scopeStoreObj.getState() || {};
        if (!sessionId && typeof st.sessionId === "string" && st.sessionId) sessionId = st.sessionId;
        if (!setSelectedAgentFn && typeof st.setSelectedAgent === "function") setSelectedAgentFn = st.setSelectedAgent;
        if (!cwd && typeof st.cwd === "string" && st.cwd) cwd = st.cwd;
        if (!currentAgent && typeof st.selectedAgent === "string" && st.selectedAgent) currentAgent = st.selectedAgent;
      }
    } catch (_e) {}
    return { setSelectedAgentFn, scopeStoreObj, sessionId, currentAgent, cwd };
  }

  function closeAgentRolePickerMenu() {
    if (activeAgentPickerMenu) {
      try { activeAgentPickerMenu.menu.remove(); } catch (_e) {}
      activeAgentPickerMenu = null;
    }
    const existing = document.getElementById("lnc-agent-role-picker-menu");
    if (existing) {
      try { existing.remove(); } catch (_e) {}
    }
  }

  async function applySessionAgentSelection(agentName) {
    const cleanAgent = agentName ? String(agentName).trim() : null;
    const binding = findActiveAgentReactBinding();
    const sid = binding.sessionId;
    if (sid) {
      if (cleanAgent) {
        sessionAgentsMap[sid] = cleanAgent;
      } else {
        delete sessionAgentsMap[sid];
      }
      syncDraftLocalStorageAgent(sid, cleanAgent);
    }
    try {
      if (binding.setSelectedAgentFn) {
        binding.setSelectedAgentFn(cleanAgent || undefined);
      }
      if (binding.scopeStoreObj && typeof binding.scopeStoreObj.setState === "function") {
        binding.scopeStoreObj.setState({ selectedAgent: cleanAgent || undefined });
      }
    } catch (_e) {}
    if (sid && sid.startsWith("local_")) {
      try {
        const res = await ipcInvoke("setSessionAgent", { sessionId: sid, agentName: cleanAgent });
        if (res && res.sessionAgents) {
          Object.assign(sessionAgentsMap, res.sessionAgents);
          if (!cleanAgent) delete sessionAgentsMap[sid];
        }
      } catch (_ipcErr) {}
    }
    setTimeout(() => {
      try { syncTopBarAgentRolePlay(); } catch (_e) {}
    }, 60);
  }

  async function refreshFullAgentsCatalog(cwdHint) {
    const byName = {};
    const addAgent = (ag, fallbackOrigin) => {
      if (!ag || !ag.name) return;
      const nm = String(ag.name).trim();
      if (!nm) return;
      const existing = byName[nm];
      const orig = ag.origin || (existing && existing.origin) || (nm.includes(":") ? nm.split(":")[0] : (ag.source || fallbackOrigin || "user"));
      byName[nm] = {
        name: nm,
        description: ag.description || (existing && existing.description) || `Agent (${nm})`,
        model: ag.model || (existing && existing.model) || undefined,
        source: "user",
        origin: orig
      };
    };

    for (const a of cachedCustomAgents) addAgent(a, a?.origin || a?.source || "user");

    try {
      const ls = window["claude.web"]?.LocalSessions;
      if (ls && typeof ls.getAgents === "function") {
        const sdkList = await ls.getAgents(cwdHint ? { cwd: cwdHint } : undefined);
        if (Array.isArray(sdkList)) {
          for (const a of sdkList) {
            const orig = a.origin || (a.source === "user" && !String(a.name || "").includes(":") ? "user" : (String(a.name || "").includes(":") ? String(a.name).split(":")[0] : (a.source || "builtin")));
            addAgent(Object.assign({}, a, { origin: orig }), orig);
          }
        }
      }
    } catch (_sdkErr) {}

    try {
      const info = await ipcInvoke("getSessionAgents", { cwd: cwdHint || null });
      if (info && Array.isArray(info.agents)) {
        for (const a of info.agents) {
          addAgent(a, a.origin || a.source || "user");
        }
      }
      if (info && info.sessionAgents) {
        Object.assign(sessionAgentsMap, info.sessionAgents);
      }
    } catch (_ipcErr) {}

    const merged = Object.values(byName).sort((a, b) => {
      const ua = (a.origin === "user" || a.origin === "project") ? 0 : 1;
      const ub = (b.origin === "user" || b.origin === "project") ? 0 : 1;
      return (ua - ub) || a.name.localeCompare(b.name);
    });

    if (merged.length > 0) {
      cachedCustomAgents = merged;
      try {
        const qc = findLiveQueryClient();
        if (qc) {
          for (const q of qc.getQueryCache().getAll()) {
            const qk = q.queryKey;
            if (Array.isArray(qk) && qk[0] === "epitaxy" && qk[1] === "agents") {
              qc.setQueryData(qk, merged);
            }
          }
        }
      } catch (_qcAgErr) {}
    }
    return cachedCustomAgents;
  }

  async function toggleAgentRolePickerMenu(anchorBtn) {
    if (!anchorBtn) return;
    if (activeAgentPickerMenu && activeAgentPickerMenu.anchorBtn === anchorBtn) {
      closeAgentRolePickerMenu();
      return;
    }
    closeAgentRolePickerMenu();

    if (!window.__lncAgentPickerGlobalBound) {
      window.__lncAgentPickerGlobalBound = true;
      document.addEventListener("mousedown", (e) => {
        if (!activeAgentPickerMenu) return;
        const menu = document.getElementById("lnc-agent-role-picker-menu");
        if (menu && menu.contains(e.target)) return;
        if (activeAgentPickerMenu.anchorBtn && activeAgentPickerMenu.anchorBtn.contains(e.target)) return;
        closeAgentRolePickerMenu();
      }, true);
      window.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && activeAgentPickerMenu) closeAgentRolePickerMenu();
      }, true);
    }

    const binding = findActiveAgentReactBinding();
    const currentAgent = binding.currentAgent || (binding.sessionId ? sessionAgentsMap[binding.sessionId] : null) || null;

    if (cachedCustomAgents.length <= 20) {
      try {
        await refreshFullAgentsCatalog(binding.cwd || null);
      } catch (_e) {}
    }

    let dark = true;
    try {
      const bg = window.getComputedStyle(document.body).backgroundColor || "";
      const m = bg.match(/\d+/g);
      if (m && m.length >= 3) {
        const lum = (0.299 * Number(m[0]) + 0.587 * Number(m[1]) + 0.114 * Number(m[2])) / 255;
        dark = lum < 0.55;
      }
    } catch (_e) {}

    // Prefer native frameless child BrowserWindow popup so it always renders ABOVE embedded Browser/Preview WebContentsViews
    try {
      const anchorRect = anchorBtn.getBoundingClientRect();
      const popRes = await ipcInvoke("openAgentRolePickerPopup", {
        anchor: {
          left: anchorRect.left,
          top: anchorRect.top,
          right: anchorRect.right,
          bottom: anchorRect.bottom,
          width: anchorRect.width,
          height: anchorRect.height
        },
        dark,
        currentAgent,
        agents: cachedCustomAgents
      });
      if (popRes && popRes.ok && !popRes.fallbackDom) {
        if (popRes.selected) {
          await applySessionAgentSelection(popRes.agent ?? null);
        }
        return;
      }
    } catch (_popErr) {}

    const menu = document.createElement("div");
    menu.id = "lnc-agent-role-picker-menu";
    menu.style.cssText = [
      "position:fixed",
      "z-index:2147483646",
      "width:340px",
      "max-height:440px",
      "display:flex",
      "flex-direction:column",
      "border-radius:12px",
      "box-shadow:0 12px 32px rgba(0,0,0,0.28), 0 2px 8px rgba(0,0,0,0.16)",
      "font-family:inherit",
      "overflow:hidden",
      dark ? "background:#212124;color:#f4f4f5;border:1px solid rgba(255,255,255,0.14)" : "background:#ffffff;color:#18181b;border:1px solid rgba(31,30,29,0.14)"
    ].join(";");

    const header = document.createElement("div");
    header.style.cssText = "padding:10px 12px 8px 12px;border-bottom:1px solid " + (dark ? "rgba(255,255,255,0.09)" : "rgba(0,0,0,0.08)");
    header.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
        <div style="display:flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600;">
          <span data-cds="Icon" aria-hidden="true" style="font-size:14px;color:#2563eb;">\uE003</span>
          <span>Agent Role-Play</span>
        </div>
        <span id="lnc-agent-picker-count" style="font-size:11px;opacity:0.6;">${cachedCustomAgents.length} agents</span>
      </div>
      <input type="text" id="lnc-agent-picker-search" placeholder="Filter agent role (@name or description)..." style="width:100%;box-sizing:border-box;padding:5px 9px;border-radius:7px;font-size:12px;outline:none;border:1px solid ${dark ? "rgba(255,255,255,0.16)" : "rgba(0,0,0,0.15)"};background:${dark ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.03)"};color:inherit;" />
    `;
    menu.appendChild(header);

    const listWrap = document.createElement("div");
    listWrap.style.cssText = "flex:1 1 auto;overflow-y:auto;padding:5px;";
    menu.appendChild(listWrap);

    const hoverBg = dark ? "rgba(255,255,255,0.08)" : "rgba(31,30,29,0.06)";
    const activeBg = dark ? "rgba(37,99,235,0.18)" : "rgba(37,99,235,0.10)";

    function renderAgentItems(filterText) {
      const q = String(filterText || "").toLowerCase().trim();
      listWrap.innerHTML = "";
      const countEl = menu.querySelector("#lnc-agent-picker-count");
      if (countEl) countEl.textContent = `${cachedCustomAgents.length} agents`;

      const clearRow = document.createElement("div");
      const isNoneSelected = !currentAgent;
      clearRow.style.cssText = [
        "display:flex",
        "align-items:center",
        "justify-content:space-between",
        "gap:8px",
        "padding:7px 9px",
        "border-radius:8px",
        "cursor:pointer",
        "margin-bottom:3px",
        isNoneSelected ? `background:${activeBg}` : "background:transparent"
      ].join(";");
      clearRow.innerHTML = `
        <div style="display:flex;align-items:center;gap:8px;min-width:0;">
          <span data-cds="Icon" aria-hidden="true" style="font-size:14px;opacity:0.65;">\uE003</span>
          <div style="min-width:0;">
            <div style="font-size:12.5px;font-weight:500;">Default Claude (No agent role)</div>
            <div style="font-size:11px;opacity:0.6;">Standard session without --agent override</div>
          </div>
        </div>
        ${isNoneSelected ? '<span style="color:#2563eb;font-size:13px;font-weight:700;">✓</span>' : ""}
      `;
      clearRow.addEventListener("mouseenter", () => { clearRow.style.background = hoverBg; });
      clearRow.addEventListener("mouseleave", () => { clearRow.style.background = isNoneSelected ? activeBg : "transparent"; });
      clearRow.addEventListener("click", async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        closeAgentRolePickerMenu();
        await applySessionAgentSelection(null);
      });
      if (!q || "default claude no agent role".includes(q)) {
        listWrap.appendChild(clearRow);
      }

      const filtered = cachedCustomAgents.filter(a => {
        if (!q) return true;
        return String(a.name || "").toLowerCase().includes(q) ||
               String(a.description || "").toLowerCase().includes(q) ||
               String(a.origin || a.source || "").toLowerCase().includes(q);
      });

      for (const ag of filtered) {
        const isSel = currentAgent === ag.name;
        const row = document.createElement("div");
        row.style.cssText = [
          "display:flex",
          "align-items:flex-start",
          "justify-content:space-between",
          "gap:8px",
          "padding:7px 9px",
          "border-radius:8px",
          "cursor:pointer",
          "margin-bottom:2px",
          isSel ? `background:${activeBg}` : "background:transparent"
        ].join(";");

        const titleWrap = document.createElement("div");
        titleWrap.style.cssText = "display:flex;align-items:flex-start;gap:8px;min-width:0;flex:1;";

        const iconSpan = document.createElement("span");
        iconSpan.setAttribute("data-cds", "Icon");
        iconSpan.setAttribute("aria-hidden", "true");
        iconSpan.style.cssText = "font-size:14px;margin-top:2px;flex-shrink:0;color:" + (isSel ? "#2563eb" : "inherit") + ";opacity:" + (isSel ? "1" : "0.78") + ";";
        iconSpan.textContent = "\uE003";

        const textCol = document.createElement("div");
        textCol.style.cssText = "min-width:0;flex:1;";

        const nameLine = document.createElement("div");
        nameLine.style.cssText = "display:flex;align-items:center;gap:6px;flex-wrap:wrap;";
        const nameSpan = document.createElement("span");
        nameSpan.style.cssText = "font-size:12.5px;font-weight:500;" + (isSel ? "color:#3b82f6;" : "");
        nameSpan.textContent = ag.name;
        nameLine.appendChild(nameSpan);

        const badgeLabel = ag.origin || ag.source;
        if (badgeLabel) {
          const badge = document.createElement("span");
          badge.style.cssText = "font-size:10px;padding:0 5px;border-radius:999px;opacity:0.65;border:1px solid rgba(128,128,135,0.3);";
          badge.textContent = badgeLabel;
          nameLine.appendChild(badge);
        }
        textCol.appendChild(nameLine);

        if (ag.description) {
          const descDiv = document.createElement("div");
          descDiv.style.cssText = "font-size:11px;opacity:0.62;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:1px;";
          descDiv.textContent = ag.description;
          textCol.appendChild(descDiv);
        }

        titleWrap.appendChild(iconSpan);
        titleWrap.appendChild(textCol);
        row.appendChild(titleWrap);

        if (isSel) {
          const chk = document.createElement("span");
          chk.style.cssText = "color:#2563eb;font-size:13px;font-weight:700;flex-shrink:0;margin-top:2px;";
          chk.textContent = "✓";
          row.appendChild(chk);
        }

        row.addEventListener("mouseenter", () => { row.style.background = hoverBg; });
        row.addEventListener("mouseleave", () => { row.style.background = isSel ? activeBg : "transparent"; });
        row.addEventListener("click", async (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          closeAgentRolePickerMenu();
          await applySessionAgentSelection(ag.name);
        });
        listWrap.appendChild(row);
      }
    }

    renderAgentItems("");
    document.body.appendChild(menu);

    refreshFullAgentsCatalog(binding.cwd || null).then(() => {
      if (activeAgentPickerMenu && activeAgentPickerMenu.menu === menu) {
        const si = menu.querySelector("#lnc-agent-picker-search");
        renderAgentItems(si ? si.value : "");
      }
    }).catch(() => {});

    const rect = anchorBtn.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    let top = rect.bottom + 6;
    if (top + menuRect.height > window.innerHeight - 12) {
      top = Math.max(12, window.innerHeight - menuRect.height - 12);
    }
    let left = rect.right - menuRect.width;
    if (left < 12) left = Math.max(12, rect.left);
    if (left + menuRect.width > window.innerWidth - 12) {
      left = Math.max(12, window.innerWidth - menuRect.width - 12);
    }
    menu.style.top = `${Math.round(top)}px`;
    menu.style.left = `${Math.round(left)}px`;

    const searchInput = menu.querySelector("#lnc-agent-picker-search");
    if (searchInput) {
      searchInput.addEventListener("input", () => {
        renderAgentItems(searchInput.value);
      });
      setTimeout(() => {
        try { searchInput.focus(); } catch (_e) {}
      }, 20);
    }

    activeAgentPickerMenu = { anchorBtn, menu };
  }

  let hasWarmedSdkAgents = false;
  function syncTopBarAgentRolePlay() {
    syncAllKnownSessionAgentsToLocalStorage();
    const tb = document.querySelector(".epitaxy-titlebar-end");
    if (!tb) return;

    const binding = findActiveAgentReactBinding();
    if (!hasWarmedSdkAgents && window["claude.web"]?.LocalSessions?.getAgents) {
      hasWarmedSdkAgents = true;
      refreshFullAgentsCatalog(binding.cwd || null).catch(() => {});
    }
    const sid = binding.sessionId;
    if (sid && Object.prototype.hasOwnProperty.call(sessionAgentsMap, sid)) {
      const expectedAgent = sessionAgentsMap[sid] || "";
      if ((binding.currentAgent || "") !== expectedAgent) {
        syncDraftLocalStorageAgent(sid, expectedAgent || null);
        try {
          if (binding.setSelectedAgentFn) {
            binding.setSelectedAgentFn(expectedAgent || undefined);
          }
          if (binding.scopeStoreObj && typeof binding.scopeStoreObj.setState === "function") {
            binding.scopeStoreObj.setState({ selectedAgent: expectedAgent || undefined });
          }
        } catch (_e) {}
      }
    } else if (sid && binding.currentAgent) {
      sessionAgentsMap[sid] = binding.currentAgent;
      syncDraftLocalStorageAgent(sid, binding.currentAgent);
    }

    const nativeBtn = tb.querySelector('button[aria-label^="Running as agent:"]');
    const fallbackBtn = tb.querySelector("#lnc-topbar-agent-btn");

    if (nativeBtn) {
      if (fallbackBtn) {
        try { fallbackBtn.remove(); } catch (_e) {}
      }
      nativeBtn.style.cursor = "pointer";
      const aria = nativeBtn.getAttribute("aria-label") || "Running as agent";
      nativeBtn.title = aria + " — Click to switch or clear agent role";
      if (!nativeBtn.__lncAgentClickBound) {
        nativeBtn.__lncAgentClickBound = true;
        nativeBtn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          toggleAgentRolePickerMenu(nativeBtn);
        }, true);
      }
      return;
    }

    const refBtn =
      tb.querySelector('button[aria-label="Terminal"]') ||
      tb.querySelector('button[aria-label="Session rail"]') ||
      tb.querySelector("button");
    if (!refBtn) return;

    let btn = fallbackBtn;
    if (!btn) {
      btn = document.createElement("button");
      btn.id = "lnc-topbar-agent-btn";
      btn.type = "button";
      btn.className = refBtn.className || "";
      btn.setAttribute("aria-label", "Select agent role");
      btn.title = "Select agent role";
      btn.style.cssText = "cursor:pointer;opacity:0.75;transition:opacity 0.12s ease, color 0.12s ease;";
      btn.innerHTML = `<span data-cds="Icon" aria-hidden="true" style="font-size: calc(1rem * var(--cds-rem-scale, 1)); font-weight: 533.3;">\uE003</span>`;
      btn.addEventListener("mouseenter", () => {
        btn.style.opacity = "1";
        btn.style.color = "#2563eb";
      });
      btn.addEventListener("mouseleave", () => {
        btn.style.opacity = "0.75";
        btn.style.color = "";
      });
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleAgentRolePickerMenu(btn);
      });

      const railBtn = tb.querySelector('button[aria-label="Session rail"]');
      const termBtn = tb.querySelector('button[aria-label="Terminal"]');
      if (termBtn && termBtn.parentElement === tb) {
        tb.insertBefore(btn, termBtn);
      } else if (railBtn && railBtn.nextSibling) {
        tb.insertBefore(btn, railBtn.nextSibling);
      } else {
        tb.insertBefore(btn, tb.firstChild);
      }
    }
  }

  function getStickyCodeModel() {
    try {
      const m = window.localStorage.getItem("lnc_sticky_code_model");
      if (m && typeof m === "string") {
        const clean = m.replace(/\[(1|2)m\]$/i, "").trim();
        if (clean && clean !== "default") return clean;
      }
    } catch (_e) {}
    return null;
  }

  function setStickyCodeModel(modelId) {
    try {
      const clean = String(modelId || "").replace(/\[(1|2)m\]$/i, "").trim();
      if (clean && clean !== "default") {
        window.localStorage.setItem("lnc_sticky_code_model", clean);
      }
    } catch (_e) {}
  }

  function syncCodeSessionPillModel(sessionId, modelId) {
    if (!sessionId || !modelId) return;
    try {
      const clean = String(modelId || "").replace(/\[(1|2)m\]$/i, "").trim();
      if (!clean || clean === "default") return;
      const raw = window.localStorage.getItem("code-session-pills");
      if (!raw) return;
      const val = JSON.parse(raw);
      if (val && val.state && val.state.sessions && val.state.sessions[sessionId]) {
        if (val.state.sessions[sessionId].model !== clean) {
          val.state.sessions[sessionId].model = clean;
          window.localStorage.setItem("code-session-pills", JSON.stringify(val));
        }
      }
    } catch (_e) {}
  }

  function transformSurfaceStateWithConfig(st, surfModels) {
    if (!st || typeof st !== "object" || !Array.isArray(surfModels)) return st;
    const validIds = surfModels.map(m => m.id);
    const nextSt = Object.assign({}, st);
    const stickyMod = getStickyCodeModel();
    if ((!st.id || st.id === "code" || st.id === "ccd" || st.id === "cc" || st.id === "ccr") && stickyMod && validIds.includes(stickyMod)) {
      nextSt.model = stickyMod;
    }
    if (nextSt.model && !validIds.includes(nextSt.model) && validIds.length > 0) {
      const retiredMap = (getConfigFromDom() || stateCache?.config || {})?.retiredSubPrefs || {};
      const isRetiredSub = Boolean(retiredMap[nextSt.model] || /^claude-(opus|sonnet|haiku|fable)-/i.test(nextSt.model));
      if (isRetiredSub) {
        nextSt.model = surfModels[0]?.id || validIds[0];
      } else {
        const baseTmpl = surfModels[0] || {};
        const ctxSpec = inferContextAndCompactFromSpec(nextSt.model);
        const synth = Object.assign({}, JSON.parse(JSON.stringify(baseTmpl)), {
          id: nextSt.model,
          name: nextSt.model,
          short_name: nextSt.model,
          section: "overflow",
          context_window: ctxSpec.contextWindow,
          auto_compact_token_limit: ctxSpec.autoCompactLimit,
          _claudePatchedCpa: true
        });
        delete synth.quick_select;
        surfModels.push(synth);
        validIds.push(nextSt.model);
      }
    }
    if (Array.isArray(nextSt.thinking_by_model)) {
      const nextTbm = nextSt.thinking_by_model.slice();
      for (const m of surfModels) {
        if (!nextTbm.some(t => t.id === m.id)) {
          const defEff = m.thinking?.effort_options?.find(o => o.recommended)?.id || m.thinking?.effort_options?.[0]?.id || "medium";
          nextTbm.push({
            id: m.id,
            thinking: m.thinking?.type === "none" ? { type: "none" } : { type: "effort", effort: defEff }
          });
        }
      }
      nextSt.thinking_by_model = nextTbm;
    }
    return nextSt;
  }

  function neutralizeAutoModelSwitchComponents() {
    try {
      const rootEl = document.querySelector("#root") || document.body?.firstElementChild;
      if (!rootEl) return;
      const rk = Object.keys(rootEl).find(k => k.startsWith("__reactContainer$") || k.startsWith("__reactFiber$"));
      if (!rk) return;
      const start = rootEl[rk];
      const stack = [start];
      const seen = new Set();
      const noopComponent = window.__lncNoopAutoSwitchComponent || (window.__lncNoopAutoSwitchComponent = function LncNoopAutoSwitch() { return null; });
      while (stack.length > 0) {
        const f = stack.pop();
        if (!f || seen.has(f)) continue;
        seen.add(f);
        const p = f.memoizedProps;
        if (p && typeof p === "object" && ("setModelIpc" in p)) {
          if (f.elementType && typeof f.elementType === "object" && typeof f.elementType.type === "function" && f.elementType.type !== noopComponent) {
            f.elementType.type = noopComponent;
          }
          if (typeof f.type === "function" && f.type !== noopComponent) {
            f.type = noopComponent;
          }
          if (f.alternate) {
            if (f.alternate.elementType && typeof f.alternate.elementType === "object") {
              f.alternate.elementType.type = noopComponent;
            }
            if (typeof f.alternate.type === "function") {
              f.alternate.type = noopComponent;
            }
          }
          p.enabled = false;
          p.setModelIpc = undefined;
        }
        if (f.child) stack.push(f.child);
        if (f.sibling) stack.push(f.sibling);
      }
    } catch (_e) {}
  }

  function ensureLocalSessionsModelGuard() {
    neutralizeAutoModelSwitchComponents();
    window.__lncSessionModelById = window.__lncSessionModelById || {};
    if (!window.__lncSessionModelPillsSeeded) {
      window.__lncSessionModelPillsSeeded = true;
      try {
        const raw = window.localStorage.getItem("code-session-pills");
        if (raw) {
          const val = JSON.parse(raw);
          const sessions = val?.state?.sessions || {};
          for (const [sid, sObj] of Object.entries(sessions)) {
            const cm = String(sObj?.model || "").replace(/\[(1|2)m\]$/i, "").trim();
            if (sid && cm && cm !== "default" && !window.__lncSessionModelById[sid]) {
              window.__lncSessionModelById[sid] = cm;
            }
          }
        }
      } catch (_e) {}
    }

    if (!window.__lncUserModelGestureBound) {
      window.__lncUserModelGestureBound = true;
      const markIfModelSelectorEvent = (ev) => {
        try {
          const t = ev && ev.target;
          if (!t || typeof t.closest !== "function") return;
          if (
            t.closest('[data-testid="epitaxy-cds-model-selector"]') ||
            t.closest('[role="menu"]') ||
            t.closest('[role="menuitem"]') ||
            t.closest('[role="menuitemradio"]') ||
            t.closest('[role="option"]') ||
            t.closest('[data-radix-popper-content-wrapper]')
          ) {
            window.__lncUserPickingModelUntil = Date.now() + 15000;
            try { ipcInvoke("allowModelSwitchGesture", { durationMs: 15000 }).catch(() => {}); } catch (_ipcE) {}
          }
        } catch (_e) {}
      };
      document.addEventListener("pointerdown", markIfModelSelectorEvent, true);
      document.addEventListener("mousedown", markIfModelSelectorEvent, true);
      document.addEventListener("click", markIfModelSelectorEvent, true);
      document.addEventListener("keydown", (ev) => {
        if (ev && (ev.key === "Enter" || ev.key === " " || ev.key === "ArrowDown" || ev.key === "ArrowUp")) {
          markIfModelSelectorEvent(ev);
        }
      }, true);
    }

    try {
      const cw = window["claude.web"];
      const ls = cw && cw.LocalSessions;
      if (!ls || typeof ls.setModel !== "function" || ls.setModel.__lncWrappedV19) return;
      const origSetModel = ls.setModel.bind(ls);
      const wrappedSetModel = function(sessionId, model) {
        const cleanModel = String(model || "").replace(/\[(1|2)m\]$/i, "").trim();
        const prevModel = window.__lncSessionModelById[sessionId] || "";
        const stickyModel = getStickyCodeModel() || "";
        const isUserAction = Date.now() <= (window.__lncUserPickingModelUntil || 0);
        const isDefaultOpusReset = (cleanModel === "claude-opus-5-5" || cleanModel === "default");
        const activeCustom = (prevModel && prevModel !== "claude-opus-5-5" && prevModel !== "default")
          ? prevModel
          : ((stickyModel && stickyModel !== "claude-opus-5-5" && stickyModel !== "default") ? stickyModel : "");

        if (isDefaultOpusReset && !isUserAction && activeCustom) {
          console.info(`[LNC-CPA] Blocked auto-fallback setModel(${sessionId}, ${cleanModel}) -> preserving ${activeCustom}`);
          window.__lncSessionModelById[sessionId] = activeCustom;
          syncCodeSessionPillModel(sessionId, activeCustom);
          return Promise.resolve();
        }

        if (sessionId && cleanModel && cleanModel !== "default") {
          window.__lncSessionModelById[sessionId] = cleanModel;
          if (!isDefaultOpusReset || isUserAction) {
            setStickyCodeModel(cleanModel);
          }
          syncCodeSessionPillModel(sessionId, cleanModel);
          if (!Array.isArray(window.__lncKnownSessionModels)) window.__lncKnownSessionModels = [];
          if (!window.__lncKnownSessionModels.includes(cleanModel)) {
            window.__lncKnownSessionModels.push(cleanModel);
          }
        }
        return origSetModel(sessionId, model);
      };
      wrappedSetModel.__lncWrappedV19 = true;
      wrappedSetModel.__lncOrigSetModel = origSetModel;
      try {
        ls.setModel = wrappedSetModel;
      } catch (_roErr) {
        try {
          const cloneLs = Object.assign({}, ls, { setModel: wrappedSetModel });
          Object.defineProperty(cw, "LocalSessions", { value: cloneLs, configurable: true, writable: true });
        } catch (_defErr) {}
      }
    } catch (_guardErr) {}
  }

  function reportLiveUpstreamBuiltins(origModels) {
    try {
      if (!Array.isArray(origModels) || origModels.length === 0) return;
      const clean = origModels.filter(m => m && m.id && !m._claudePatchedCpa && !m._lncPinned);
      if (clean.length === 0) return;
      const sig = clean.map(m => `${m.id}:${m.section || ""}:${m.short_name || m.name || ""}`).join("|");
      if (window.__lncLastSyncedUpstreamSig === sig) return;
      window.__lncLastSyncedUpstreamSig = sig;
      ipcInvoke("syncUpstreamBuiltins", { models: clean }).then(res => {
        if (res && res.ok && res.config) {
          if (!stateCache) stateCache = {};
          stateCache.config = res.config;
          if (Array.isArray(res.builtinModels)) stateCache.builtinModels = res.builtinModels;
          publishConfigToDom(res.config);
          if (activeCustomTab === "catalog") {
            const host = document.getElementById("lnc-settings-pane-host");
            if (host && host.style.display !== "none") {
              renderModelCatalogTab(host, stateCache.config, stateCache.builtinModels);
            }
          }
        }
      }).catch(() => {});
    } catch (_e) {}
  }

  function patchAccountQueryDataInPlace(data, cfg, sig) {
    if (!data || !Array.isArray(data.model_selector_config) || !cfg || cfg.standaloneEnabled === false) return false;
    let codeModelIds = [];
    for (const surf of data.model_selector_config) {
      if (!surf || !Array.isArray(surf.models)) continue;
      const orig = Array.isArray(surf._lncOrigModels) && surf._lncOrigModels.length > 0
        ? surf._lncOrigModels
        : surf.models.filter(m => m && !m._claudePatchedCpa);
      if ((surf.id === "code" || surf.id === "ccd") && orig.length > 0) {
        reportLiveUpstreamBuiltins(orig);
      }
      try {
        Object.defineProperty(surf, "_lncOrigModels", {
          value: orig,
          enumerable: false,
          configurable: true,
          writable: true
        });
      } catch (_e) {}
      const transformed = transformModelsArrayWithConfig(orig, cfg);
      surf.models = transformed;
      if (surf.id === "code" || surf.id === "ccd") {
        codeModelIds = transformed.map(m => m.id);
      }
    }
    if (Array.isArray(data.model_selector_state)) {
      data.model_selector_state = data.model_selector_state.map(st => {
        const surfObj = data.model_selector_config.find(s => s.id === st.id) ||
                        data.model_selector_config.find(s => s.id === "ccd" || s.id === "code");
        if (!surfObj || !Array.isArray(surfObj.models)) return st;
        const nextSt = transformSurfaceStateWithConfig(st, surfObj.models);
        if (nextSt.model && !codeModelIds.includes(nextSt.model)) {
          codeModelIds.push(nextSt.model);
        }
        return nextSt;
      });
    }
    if (sig) {
      try {
        Object.defineProperty(data, "_lncAppliedSig", {
          value: sig,
          enumerable: false,
          configurable: true,
          writable: true
        });
      } catch (_e) {}
    }
    if (codeModelIds.length > 0) {
      try {
        window["claude.web"]?.LocalSessions?.setAvailableCodeModels?.(codeModelIds);
      } catch (_lsErr) {}
    }
    return true;
  }

  // Live in-memory TanStack QueryClient + IndexedDB synchronizer so model picker updates in 0ms without needing page reloads
  async function syncLiveModelSelectorCatalog(cfgInput, force = false) {
    ensureLocalSessionsModelGuard();
    const cfg = cfgInput || getConfigFromDom() || stateCache?.config;
    if (!cfg) return false;

    try {
      const ls = window["claude.web"]?.LocalSessions;
      if (ls && typeof ls.getAll === "function" && (!window.__lncKnownSessionModelsAt || Date.now() - window.__lncKnownSessionModelsAt > 5000)) {
        window.__lncKnownSessionModelsAt = Date.now();
        ls.getAll().then((allSess) => {
          if (Array.isArray(allSess)) {
            window.__lncSessionModelById = window.__lncSessionModelById || {};
            for (const s of allSess) {
              if (s && s.sessionId && s.model) {
                const cm = String(s.model).replace(/\[(1|2)m\]$/i, "").trim();
                if (cm && cm !== "default") {
                  if (!window.__lncSessionModelById[s.sessionId] || cm !== "claude-opus-5-5") {
                    window.__lncSessionModelById[s.sessionId] = cm;
                  }
                }
              }
            }
            const mods = Array.from(new Set(allSess.map(s => s && s.model ? String(s.model).replace(/\[(1|2)m\]$/i, "").trim() : "").filter(m => m && m !== "default")));
            const prev = JSON.stringify(window.__lncKnownSessionModels || []);
            if (JSON.stringify(mods) !== prev) {
              window.__lncKnownSessionModels = mods;
              syncLiveModelSelectorCatalog(cfg, true);
            }
          }
        }).catch(() => {});
      }
    } catch (_lsModErr) {}

    const sig = JSON.stringify({
      en: cfg.standaloneEnabled !== false,
      first: cfg.customModelsFirst !== false,
      uniOrd: cfg.unifiedModelOrder || [],
      nat: cfg.nativeModelPlacement || {},
      natOrd: cfg.nativeModelOrder || [],
      sessMods: window.__lncKnownSessionModels || [],
      sticky: getStickyCodeModel() || "",
      cus: (cfg.customModels || []).map(c => ({
        id: c.id,
        name: c.name,
        placement: c.placement,
        behavesAs: c.behavesAs,
        contextWindow: c.contextWindow,
        autoCompactLimit: c.autoCompactLimit,
        reasoningType: c.reasoningType,
        effortLevels: c.effortLevels,
        defaultEffort: c.defaultEffort,
        enabled: c.enabled
      }))
    });

    let updatedLive = false;
    let codeModelIds = [];

    try {
      const qc = findLiveQueryClient();
      if (qc) {
        if (!qc.__lncCacheSubscribedV19) {
          qc.__lncCacheSubscribedV19 = true;
          try {
            qc.getQueryCache().subscribe((event) => {
              try {
                const q = event && event.query;
                const d = q && q.state && q.state.data;
                if (d && Array.isArray(d.model_selector_config)) {
                  const latestCfg = getConfigFromDom() || stateCache?.config || cfg;
                  if (!latestCfg || latestCfg.standaloneEnabled === false) return;
                  const codeSurf = d.model_selector_config.find(s => s && (s.id === "code" || s.id === "ccd"));
                  const hasPatched = codeSurf && Array.isArray(codeSurf.models) && codeSurf.models.some(m => m && m._claudePatchedCpa);
                  if (!hasPatched) {
                    patchAccountQueryDataInPlace(d, latestCfg, null);
                  }
                }
              } catch (_subErr) {}
            });
          } catch (_subInitErr) {}
        }

        for (const q of qc.getQueryCache().getAll()) {
          const data = q.state?.data;
          if (data && Array.isArray(data.model_selector_config)) {
            const codeSurf = data.model_selector_config.find(s => s && (s.id === "code" || s.id === "ccd"));
            const hasPatched = codeSurf && Array.isArray(codeSurf.models) && codeSurf.models.some(m => m && m._claudePatchedCpa);
            if (!force && data._lncAppliedSig === sig && hasPatched) continue;
            qc.setQueryData(q.queryKey, (oldData) => {
              if (!oldData || !Array.isArray(oldData.model_selector_config)) return oldData;
              const nextData = Object.assign({}, oldData);
              nextData.model_selector_config = oldData.model_selector_config.map(surf => {
                if (!surf || !Array.isArray(surf.models)) return surf;
                const orig = Array.isArray(surf._lncOrigModels) && surf._lncOrigModels.length > 0
                  ? surf._lncOrigModels
                  : surf.models.filter(m => m && !m._claudePatchedCpa);
                if ((surf.id === "code" || surf.id === "ccd") && orig.length > 0) {
                  reportLiveUpstreamBuiltins(orig);
                }
                const transformed = transformModelsArrayWithConfig(orig, cfg);
                if (surf.id === "code" || surf.id === "ccd") {
                  codeModelIds = transformed.map(m => m.id);
                }
                const nextSurf = Object.assign({}, surf, { models: transformed });
                delete nextSurf._lncOrigModels;
                try {
                  Object.defineProperty(nextSurf, "_lncOrigModels", {
                    value: orig,
                    enumerable: false,
                    configurable: true,
                    writable: true
                  });
                } catch (_e) {}
                return nextSurf;
              });
              if (Array.isArray(oldData.model_selector_state)) {
                nextData.model_selector_state = oldData.model_selector_state.map(st => {
                  const surfObj = nextData.model_selector_config.find(s => s.id === st.id) ||
                                  nextData.model_selector_config.find(s => s.id === "ccd" || s.id === "code");
                  if (!surfObj || !Array.isArray(surfObj.models)) return st;
                  const nextSt = transformSurfaceStateWithConfig(st, surfObj.models);
                  if (nextSt.model && !codeModelIds.includes(nextSt.model)) {
                    codeModelIds.push(nextSt.model);
                  }
                  return nextSt;
                });
              }
              delete nextData._lncAppliedSig;
              try {
                Object.defineProperty(nextData, "_lncAppliedSig", {
                  value: sig,
                  enumerable: false,
                  configurable: true,
                  writable: true
                });
              } catch (_e) {}
              return nextData;
            });
            updatedLive = true;
          }
        }

        // Also live-update any cached context usage queries in TanStack QueryClient so the right-rail Context meter updates in 0ms
        for (const q of qc.getQueryCache().getAll()) {
          const d = q.state?.data;
          if (d && typeof d === "object" && typeof d.maxTokens === "number" && typeof d.totalTokens === "number") {
            const mId = String(d.model || "").replace(/\[(1|2)m\]$/i, "").trim().toLowerCase();
            const cm = (cfg.customModels || []).find(c => c && c.id && String(c.id).trim().toLowerCase() === mId) ||
                       (cfg.cachedCatalogModels || []).find(c => c && c.id && String(c.id).trim().toLowerCase() === mId);
            if (cm) {
              const ctxSpec = inferContextAndCompactFromSpec(cm);
              const ctxWin = Number(cm.contextWindow) > 0 ? Number(cm.contextWindow) : ctxSpec.contextWindow;
              const compactLim = Number(cm.autoCompactLimit) > 0 ? Math.min(ctxWin, Number(cm.autoCompactLimit)) : ctxSpec.autoCompactLimit;
              if (force || d.maxTokens !== ctxWin || d.autoCompactThreshold !== compactLim) {
                qc.setQueryData(q.queryKey, (oldUsage) => {
                  if (!oldUsage || typeof oldUsage !== "object") return oldUsage;
                  const bufTok = Math.max(0, ctxWin - compactLim);
                  const usedTok = Number(oldUsage.totalTokens) || 0;
                  const freeTok = Math.max(0, ctxWin - usedTok - bufTok);
                  const nextU = Object.assign({}, oldUsage, {
                    maxTokens: ctxWin,
                    rawMaxTokens: ctxWin,
                    autoCompactThreshold: compactLim,
                    autocompactSource: "settings",
                    percentage: Math.min(100, Math.max(0, Math.round((usedTok / ctxWin) * 100)))
                  });
                  if (Array.isArray(oldUsage.categories)) {
                    nextU.categories = oldUsage.categories.map(cat => {
                      if (!cat || typeof cat !== "object") return cat;
                      const c = Object.assign({}, cat);
                      if (c.id === "autocompact_buffer" || c.id === "compact_buffer") {
                        c.tokens = bufTok;
                        c.percentageOfTotal = Math.round((bufTok / ctxWin) * 100);
                      } else if (c.id === "free_space") {
                        c.tokens = freeTok;
                        c.percentageOfTotal = Math.round((freeTok / ctxWin) * 100);
                      } else {
                        c.percentageOfTotal = Math.round(((Number(c.tokens) || 0) / ctxWin) * 100);
                      }
                      return c;
                    });
                  }
                  return nextU;
                });
                updatedLive = true;
              }
            }
          }
          const kStr = JSON.stringify(q.queryKey || "").toLowerCase();
          if (force && (kStr.includes("context") || kStr.includes("usage"))) {
            try { qc.invalidateQueries({ queryKey: q.queryKey }); } catch (_e) {}
          }
        }
      }
    } catch (_qcErr) {}

    // Live-patch the right-rail Context DOM card immediately if visible and showing a stale denominator
    try {
      const railCard = document.querySelector('[data-rail-card="context"]');
      const ls = window["claude.web"]?.LocalSessions;
      if (railCard && ls && typeof ls.getContextUsageSummary === "function") {
        (async () => {
          try {
            const allSess = typeof ls.getAll === "function" ? await ls.getAll() : [];
            const m = location.pathname.match(/(local_[0-9a-f-]+)/i);
            const activeId = (m && m[1]) || (Array.isArray(allSess) && allSess[0]?.sessionId);
            if (!activeId) return;
            const summary = await ls.getContextUsageSummary(activeId);
            if (!summary || !(summary.maxTokens > 0)) return;
            const maxLabel = formatTokenShort(summary.maxTokens);
            const usedK = summary.totalTokens >= 1000
              ? (summary.totalTokens / 1000).toFixed(1).replace(/\.0$/, "") + "k"
              : String(summary.totalTokens || 0);
            const pctStr = `${summary.percentage}% used`;
            const ratioStr = `${usedK} / ${maxLabel}`;
            const walker = document.createTreeWalker(railCard, NodeFilter.SHOW_TEXT);
            let node;
            while ((node = walker.nextNode())) {
              const t = (node.nodeValue || "").trim();
              if (/^\d+%\s+used$/i.test(t) && t !== pctStr) {
                node.nodeValue = pctStr;
              } else if (/^[\d.]+[km]?\s*\/\s*[\d.]+[km]$/i.test(t) && t !== ratioStr) {
                node.nodeValue = ratioStr;
              }
            }
          } catch (_domErr) {}
        })();
      }
    } catch (_railErr) {}

    if (codeModelIds.length > 0) {
      try {
        window["claude.web"]?.LocalSessions?.setAvailableCodeModels?.(codeModelIds);
      } catch (_lsErr) {}
    }

    // Also persist to IndexedDB keyval-store -> react-query-cache when forced or updated
    if (force || updatedLive) {
      try {
        await new Promise((resolve) => {
          const req = indexedDB.open("keyval-store");
          req.onerror = () => resolve(false);
          req.onsuccess = () => {
            try {
              const db = req.result;
              if (!db.objectStoreNames.contains("keyval")) return resolve(false);
              const tx = db.transaction("keyval", "readwrite");
              const store = tx.objectStore("keyval");
              const g = store.get("react-query-cache");
              g.onerror = () => resolve(false);
              g.onsuccess = () => {
                const val = g.result;
                const queries = val?.clientState?.queries || [];
                let changed = false;
                for (const q of queries) {
                  const d = q?.state?.data;
                  if (d && Array.isArray(d.model_selector_config)) {
                    delete d._lncAppliedSig;
                    for (const surf of d.model_selector_config) {
                      if (!surf || !Array.isArray(surf.models)) continue;
                      const orig = Array.isArray(surf._lncOrigModels) && surf._lncOrigModels.length > 0
                        ? surf._lncOrigModels
                        : surf.models.filter(m => m && !m._claudePatchedCpa);
                      delete surf._lncOrigModels;
                      surf.models = transformModelsArrayWithConfig(orig, cfg);
                    }
                    if (Array.isArray(d.model_selector_state)) {
                      d.model_selector_state = d.model_selector_state.map(st => {
                        const surfObj = d.model_selector_config.find(s => s.id === st.id) ||
                                        d.model_selector_config.find(s => s.id === "ccd" || s.id === "code");
                        if (!surfObj || !Array.isArray(surfObj.models)) return st;
                        return transformSurfaceStateWithConfig(st, surfObj.models);
                      });
                    }
                    changed = true;
                  }
                }
                if (changed) {
                  const p = store.put(val, "react-query-cache");
                  p.onsuccess = () => resolve(true);
                  p.onerror = () => resolve(false);
                } else {
                  resolve(false);
                }
              };
            } catch (_inner) {
              resolve(false);
            }
          };
        });
      } catch (_idbErr) {}
    }
    return updatedLive;
  }

  function publishConfigToDom(cfg) {
    try {
      if (!cfg || !document.documentElement) return;
      document.documentElement.setAttribute("data-lnc-catalog-config", JSON.stringify(cfg));
      syncLiveModelSelectorCatalog(cfg, false);
    } catch (_e) {}
  }

  window.__lncApplyExternalState = function(newState) {
    if (!newState || !newState.config) return;
    stateCache = newState;
    if (window.__lncInitialState) {
      window.__lncInitialState = newState;
    }
    if (newState.agentInfo) {
      if (Array.isArray(newState.agentInfo.agents) && newState.agentInfo.agents.length > 0) {
        cachedCustomAgents = newState.agentInfo.agents;
      }
      if (newState.agentInfo.sessionAgents && typeof newState.agentInfo.sessionAgents === "object") {
        Object.assign(sessionAgentsMap, newState.agentInfo.sessionAgents);
      }
    }
    publishConfigToDom(newState.config);
    syncLiveModelSelectorCatalog(newState.config, true);
    try { syncTopBarAgentRolePlay(); } catch (_agErr) {}
    try {
      const liveBar = document.getElementById("lnc-live-gateway-bar");
      if (liveBar && typeof window.__lncRenderGatewayBarHtml === "function") {
        liveBar.innerHTML = window.__lncRenderGatewayBarHtml(newState.logs || []);
      }
    } catch (_e) {}
  };

  function transformJsonPayloadWithHelpers(data) {
    if (!data || typeof data !== "object") return data;
    const cfg = getConfigFromDom() || stateCache?.config;
    if (!cfg || cfg.standaloneEnabled === false) return data;
    if (Array.isArray(data.models)) {
      data.models = transformModelsArrayWithConfig(data.models, cfg);
    }
    if (data.config && Array.isArray(data.config.models)) {
      const orig = data.config.models.filter(m => m && !m._claudePatchedCpa);
      data.config.models = transformModelsArrayWithConfig(orig, cfg);
      if (data.state && typeof data.state === "object") {
        data.state = transformSurfaceStateWithConfig(data.state, data.config.models);
      }
    }
    if (Array.isArray(data.model_selector_config)) {
      patchAccountQueryDataInPlace(data, cfg, null);
    }
    if (data.surfaces && typeof data.surfaces === "object") {
      for (const s of Object.values(data.surfaces)) {
        if (s && Array.isArray(s.model_selector_config)) {
          patchAccountQueryDataInPlace(s, cfg, null);
        }
      }
    }
    return data;
  }

  function setupDirectFetchHook() {
    if (typeof transformJsonPayloadWithHelpers === "function") {
      window.__lncTransformJsonPayload = transformJsonPayloadWithHelpers;
    }
    if (typeof setStickyCodeModel === "function") {
      window.__lncSetStickyCodeModel = setStickyCodeModel;
    }
    if (typeof getStickyCodeModel === "function") {
      window.__lncGetStickyCodeModel = getStickyCodeModel;
    }
    if (window.__lncFetchHookV19Installed) return;
    window.__lncFetchHookV19Installed = true;
    window.__lncFetchHookInstalled = true;

    const baseFetch = window.__lncOrigNativeFetch || window.fetch;
    window.__lncOrigNativeFetch = baseFetch;

    window.fetch = async function(...args) {
      const reqUrl = typeof args[0] === "string" ? args[0] : (args[0]?.url || "");
      const method = String(args[1]?.method || args[0]?.method || "GET").toUpperCase();

      let parsedBody = null;
      if ((method === "PUT" || method === "POST" || method === "PATCH") && reqUrl.includes("model_selector_state")) {
        try {
          const rawBody = args[1]?.body;
          if (typeof rawBody === "string" && rawBody.trim().startsWith("{")) {
            parsedBody = JSON.parse(rawBody);
          }
        } catch (_bErr) {}
        if (parsedBody && parsedBody.model) {
          const pickedMod = String(parsedBody.model).replace(/\[(1|2)m\]$/i, "").trim();
          if (pickedMod && pickedMod !== "default") {
            try {
              window.localStorage.setItem("lnc_sticky_code_model", pickedMod);
            } catch (_lsErr) {}
          }
          // Short-circuit custom non-Anthropic models locally with 200 OK so Anthropic's API never returns 400 and rolls back TanStack Query state
          if (pickedMod && !pickedMod.startsWith("claude-")) {
            const surfMatch = reqUrl.match(/model_selector_state\/([A-Za-z0-9_-]+)/);
            const surfId = (surfMatch && surfMatch[1]) || "code";
            return new Response(JSON.stringify({
              id: surfId,
              model: pickedMod,
              selection_source: "user_setting",
              thinking: parsedBody.thinking || { type: "effort", effort: "max" }
            }), {
              status: 200,
              statusText: "OK",
              headers: { "content-type": "application/json" }
            });
          }
        }
      }

      const res = await baseFetch.apply(this, args);
      try {
        if (
          reqUrl.includes("model_selector") ||
          reqUrl.includes("model-catalog") ||
          reqUrl.includes("/api/bootstrap") ||
          reqUrl.includes("/app_start")
        ) {
          if ((method === "PUT" || method === "POST" || method === "PATCH") && res.status >= 400) {
            const surfMatch = reqUrl.match(/model_selector_state\/([A-Za-z0-9_-]+)/);
            const surfId = (surfMatch && surfMatch[1]) || "code";
            const pickedMod = parsedBody?.model || window.localStorage.getItem("lnc_sticky_code_model") || "claude-opus-5-5";
            return new Response(JSON.stringify({
              id: surfId,
              model: pickedMod,
              selection_source: "user_setting",
              thinking: parsedBody?.thinking || { type: "effort", effort: "max" }
            }), {
              status: 200,
              statusText: "OK",
              headers: { "content-type": "application/json" }
            });
          }
          const txFn = window.__lncTransformJsonPayload;
          if (typeof txFn === "function") {
            const clone = res.clone();
            const json = await clone.json();
            const modified = txFn(json);
            return new Response(JSON.stringify(modified), {
              status: res.status,
              statusText: res.statusText,
              headers: res.headers
            });
          }
        }
      } catch (_e) {}
      return res;
    };
  }

  function installMainWorldFetchHook() {
    setupDirectFetchHook();
    if (!electron || !electron.contextBridge || typeof electron.contextBridge.executeInMainWorld !== "function") return;
    try {
      electron.contextBridge.executeInMainWorld({
        func: setupDirectFetchHook
      });
    } catch (_err) {}
  }

  // If executing in the Preload Isolated World (mainView.js), only expose the bridge and fetch hook; let the Main World run the UI so React Fiber & QueryClient are directly accessible.
  if (electron && electron.contextBridge) {
    installMainWorldFetchHook();
    return;
  }

  const BEHAVES_AS_OPTIONS = [
    { id: "claude-opus-5-5", label: "Opus 5.5" },
    { id: "claude-sonnet-5-5", label: "Sonnet 5.5" },
    { id: "claude-fable-5-1", label: "Fable 5.1" },
    { id: "claude-haiku-5-5", label: "Haiku 5.5" }
  ];

  const ALL_EFFORT_LEVELS = [
    { id: "low", label: "Low" },
    { id: "medium", label: "Medium" },
    { id: "high", label: "High" },
    { id: "xhigh", label: "Extra" },
    { id: "max", label: "Max" }
  ];

  let activeCustomTab = null; // "providers" | "catalog" | null
  let catalogSearch = "";
  let catalogProviderFilter = "all";
  let activePlacementFilter = "all"; // "all" | "main" | "overflow" | "hidden"
  const expandedModelIds = new Set();
  let liveInputTimer = null;

  window.__lncRenderGatewayBarHtml = function(logs) {
    const arr = Array.isArray(logs) ? logs : [];
    const latest = arr[0];
    if (!latest) {
      return `
        <div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1;">
          <span style="width:7px;height:7px;border-radius:999px;background:#22c55e;flex-shrink:0;"></span>
          <span style="font-size:12px;opacity:0.78;">CPA Gateway active on <code style="font-size:11.5px;">127.0.0.1:18319</code> — waiting for next model call</span>
        </div>
      `;
    }
    const ok = Number(latest.status) >= 200 && Number(latest.status) < 400;
    const dotColor = ok ? "#22c55e" : "#ef4444";
    return `
      <div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1;flex-wrap:wrap;">
        <span style="width:7px;height:7px;border-radius:999px;background:${dotColor};flex-shrink:0;"></span>
        <span style="font-size:12px;opacity:0.78;">Last gateway call (${latest.time || "now"}):</span>
        <code style="font-size:12px;padding:1px 6px;border-radius:5px;background:rgba(128,128,135,0.1);">${latest.model || "unknown"}</code>
        <span style="font-size:12px;opacity:0.65;">→</span>
        <span class="lnc-source-pill ${latest.route === "Provider" ? "custom" : "builtin"}">${latest.provider || latest.route || "CPA"}</span>
        <span style="font-size:11.5px;opacity:0.75;">HTTP ${latest.status || 200} · ${latest.ms || 0}ms</span>
      </div>
    `;
  };

  function ensureStyles() {
    const existing = document.getElementById("lnc-custom-settings-styles");
    if (existing && existing.getAttribute("data-ver") === "21") return;
    if (existing) existing.remove();
    const st = document.createElement("style");
    st.id = "lnc-custom-settings-styles";
    st.setAttribute("data-ver", "21");
    st.textContent = `
      /* Native Claude Settings Sidebar Item Style */
      .lnc-sidebar-tab {
        display: flex !important;
        width: 100% !important;
        box-sizing: border-box !important;
        border: none !important;
        background: transparent !important;
        text-align: left !important;
        font-family: inherit !important;
        align-items: center !important;
        justify-content: space-between !important;
        gap: 6px !important;
        height: 32px !important;
        padding: 0 8px !important;
        margin: 1px 0 !important;
        border-radius: 8px !important;
        cursor: pointer !important;
        font-size: 14px !important;
        line-height: 20px !important;
        font-weight: 400 !important;
        color: inherit !important;
        white-space: nowrap !important;
        user-select: none !important;
        transition: background-color 0.12s ease !important;
      }
      .lnc-sidebar-tab * {
        font-weight: 400 !important;
        white-space: nowrap !important;
      }
      .lnc-sidebar-tab:hover {
        background: rgba(128, 128, 135, 0.09) !important;
      }
      .lnc-sidebar-tab.active {
        background: rgba(128, 128, 135, 0.15) !important;
        font-weight: 400 !important;
      }
      .lnc-sidebar-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 18px;
        height: 18px;
        opacity: 0.78;
        flex-shrink: 0;
      }
      .lnc-sidebar-tab.active .lnc-sidebar-icon {
        opacity: 0.95;
      }
      /* Compact neutral "C" badge matching Claude's "Local only" / "Default" pill */
      .lnc-c-badge {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 10.5px !important;
        font-weight: 400 !important;
        line-height: 15px !important;
        padding: 0 5px !important;
        border-radius: 999px !important;
        border: 1px solid rgba(128, 128, 135, 0.28) !important;
        background: rgba(128, 128, 135, 0.06) !important;
        color: inherit !important;
        opacity: 0.68;
        flex-shrink: 0;
      }
      #lnc-settings-pane-host {
        display: block;
        flex: 1 1 0% !important;
        grid-row: 2;
        grid-column: 2;
        width: 100%;
        height: 100%;
        min-width: 0 !important;
        min-height: 0 !important;
        max-height: 100%;
        box-sizing: border-box;
        overflow-y: auto !important;
        overflow-x: hidden;
        padding: 0 28px 42px 28px;
        background-color: var(--lnc-claude-pane-bg, transparent);
        color: inherit;
        font-family: inherit;
      }
      .lnc-cmp-wrap {
        max-width: 56rem;
        margin: 0 auto;
        display: flex;
        flex-direction: column;
      }
      .lnc-cmp-sticky-hdr {
        position: sticky;
        top: 0;
        z-index: 35;
        background-color: var(--lnc-claude-pane-bg, #ffffff);
        padding: 20px 0 14px 0;
        margin-bottom: 14px;
        border-bottom: 1px solid rgba(128, 128, 135, 0.16);
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 12px;
        flex-wrap: wrap;
      }
      :root[data-mode="dark"] .lnc-cmp-sticky-hdr,
      :root[data-theme="dark"] .lnc-cmp-sticky-hdr,
      .dark .lnc-cmp-sticky-hdr {
        background-color: var(--lnc-claude-pane-bg, #1e1e20);
      }
      .lnc-pane-title {
        font-size: 17px;
        font-weight: 500;
        display: flex;
        align-items: center;
        gap: 8px;
        margin-bottom: 3px;
      }
      .lnc-pane-sub {
        font-size: 13px;
        font-weight: 400;
        opacity: 0.65;
        margin-bottom: 0;
        line-height: 1.45;
      }
      .lnc-section {
        border-top: 1px solid rgba(128, 128, 135, 0.16);
        padding: 16px 0;
      }
      .lnc-section-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 12px;
        margin-bottom: 10px;
        flex-wrap: wrap;
      }
      .lnc-section-title {
        font-size: 13.5px;
        font-weight: 500;
      }
      .lnc-section-desc {
        font-size: 12.5px;
        opacity: 0.62;
        margin-top: 2px;
      }
      .lnc-card {
        border: 1px solid rgba(128, 128, 135, 0.2);
        border-radius: 10px;
        padding: 12px 14px;
        margin-bottom: 10px;
        background: transparent;
      }
      /* Native Claude Input & Select Droplist */
      .lnc-input {
        width: 100%;
        padding: 6px 10px;
        border-radius: 8px;
        border: 1px solid rgba(128, 128, 135, 0.26);
        background: transparent;
        color: inherit;
        font-family: inherit;
        font-size: 13px;
        font-weight: 400;
        outline: none;
        box-sizing: border-box;
        transition: border-color 0.12s ease;
      }
      .lnc-input:focus {
        border-color: rgba(128, 128, 135, 0.55);
      }
      select.lnc-select {
        appearance: none;
        -webkit-appearance: none;
        padding: 5px 28px 5px 10px;
        border-radius: 8px;
        border: 1px solid rgba(128, 128, 135, 0.26);
        background-color: transparent;
        background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 16 16' fill='none' stroke='%23888890' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M4 6l4 4 4-4'/%3E%3C/svg%3E");
        background-repeat: no-repeat;
        background-position: right 9px center;
        background-size: 12px 12px;
        color: inherit;
        font-family: inherit;
        font-size: 13px;
        font-weight: 400;
        line-height: 18px;
        outline: none;
        cursor: pointer;
        box-sizing: border-box;
        transition: border-color 0.12s ease, background-color 0.12s ease;
      }
      select.lnc-select:hover {
        background-color: rgba(128, 128, 135, 0.05);
        border-color: rgba(128, 128, 135, 0.38);
      }
      select.lnc-select:focus {
        border-color: rgba(128, 128, 135, 0.55);
      }
      select.lnc-select option {
        background: #ffffff;
        color: #18181b;
        font-weight: 400;
      }
      @media (prefers-color-scheme: dark) {
        select.lnc-select option {
          background: #1e1e22;
          color: #f4f4f5;
        }
      }
      /* Native Claude Button Style */
      .lnc-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        padding: 5px 12px;
        border-radius: 8px;
        border: 1px solid rgba(128, 128, 135, 0.26);
        background: transparent;
        color: inherit;
        font-family: inherit;
        font-size: 12.5px;
        font-weight: 400;
        line-height: 18px;
        cursor: pointer;
        transition: background-color 0.12s ease, border-color 0.12s ease;
        white-space: nowrap;
      }
      .lnc-btn:hover {
        background: rgba(128, 128, 135, 0.09);
      }
      .lnc-btn.primary {
        background: rgba(128, 128, 135, 0.15);
        border-color: rgba(128, 128, 135, 0.36);
      }
      .lnc-btn.primary:hover {
        background: rgba(128, 128, 135, 0.22);
      }
      .lnc-btn.sm {
        padding: 3px 9px;
        font-size: 12px;
        border-radius: 7px;
      }
      /* Native Claude Segmented Control (like Normal | Thinking | Verbose) */
      .lnc-seg {
        display: inline-flex;
        background: rgba(128, 128, 135, 0.06);
        border: 1px solid rgba(128, 128, 135, 0.2);
        border-radius: 8px;
        padding: 2px;
        gap: 2px;
      }
      .lnc-seg button {
        border: none;
        background: transparent;
        color: inherit;
        font-family: inherit;
        padding: 3px 9px;
        border-radius: 6px;
        font-size: 12px;
        font-weight: 400;
        cursor: pointer;
        opacity: 0.65;
        transition: background-color 0.12s ease, opacity 0.12s ease;
      }
      .lnc-seg button:hover {
        opacity: 0.9;
      }
      .lnc-seg button.active {
        background: rgba(128, 128, 135, 0.18);
        color: inherit;
        opacity: 1;
        font-weight: 400;
      }
      .lnc-effort-chip {
        display: inline-flex;
        align-items: center;
        padding: 2px 8px;
        border-radius: 6px;
        font-size: 11.5px;
        font-weight: 400;
        border: 1px solid rgba(128, 128, 135, 0.22);
        cursor: pointer;
        opacity: 0.5;
        user-select: none;
        transition: all 0.12s ease;
      }
      .lnc-effort-chip.on {
        background: rgba(128, 128, 135, 0.14);
        border-color: rgba(128, 128, 135, 0.42);
        opacity: 1;
      }
      /* Horizontal Single-Line List for Section 3 (Provider Model Repository) */
      .lnc-catalog-list {
        display: flex;
        flex-direction: column;
        max-height: 360px;
        overflow-y: auto;
        border: 1px solid rgba(128, 128, 135, 0.2);
        border-radius: 9px;
      }
      .lnc-catalog-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 6px 12px;
        border-bottom: 1px solid rgba(128, 128, 135, 0.1);
        min-height: 34px;
        box-sizing: border-box;
      }
      .lnc-catalog-row:last-child {
        border-bottom: none;
      }
      .lnc-catalog-row:hover {
        background: rgba(128, 128, 135, 0.04);
      }
      .lnc-native-list {
        display: flex;
        flex-direction: column;
        border: 1px solid rgba(128, 128, 135, 0.2);
        border-radius: 9px;
        overflow: hidden;
      }
      .lnc-native-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 7px 12px;
        border-bottom: 1px solid rgba(128, 128, 135, 0.1);
      }
      .lnc-native-row:last-child {
        border-bottom: none;
      }
      .lnc-drag-handle {
        cursor: grab;
        opacity: 0.45;
        font-size: 13px;
        user-select: none;
        padding: 2px 4px;
        line-height: 1;
      }
      .lnc-drag-handle:hover {
        opacity: 0.85;
      }
      .lnc-order-badge {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 22px;
        height: 20px;
        padding: 0 5px;
        border-radius: 6px;
        font-size: 11px;
        font-weight: 400;
        border: 1px solid rgba(128, 128, 135, 0.24);
        background: rgba(128, 128, 135, 0.06);
        opacity: 0.75;
        user-select: none;
      }
      .lnc-custom-model-row.dragging, .lnc-unified-row.dragging, .lnc-master-row.dragging {
        opacity: 0.45;
      }
      .lnc-custom-model-row.drag-over, .lnc-unified-row.drag-over, .lnc-master-row.drag-over {
        border-color: rgba(128, 128, 135, 0.65);
        background: rgba(128, 128, 135, 0.08);
      }
      .lnc-btn:disabled {
        opacity: 0.3;
        cursor: default;
        pointer-events: none;
      }
      /* Unified Master Horizontal List (Merged Built-in Claude & Custom Provider Models) */
      .lnc-master-list {
        display: flex;
        flex-direction: column;
        border: 1px solid rgba(128, 128, 135, 0.22);
        border-radius: 10px;
        overflow: hidden;
      }
      .lnc-master-row {
        display: flex;
        flex-direction: column;
        border-bottom: 1px solid rgba(128, 128, 135, 0.12);
        transition: background-color 0.1s ease;
      }
      .lnc-master-row:last-child {
        border-bottom: none;
      }
      .lnc-master-row-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 7px 12px;
        min-height: 38px;
        box-sizing: border-box;
      }
      .lnc-master-row-head:hover {
        background: rgba(128, 128, 135, 0.04);
      }
      .lnc-master-row.expanded .lnc-master-row-head {
        background: rgba(128, 128, 135, 0.05);
      }
      .lnc-master-row-drawer {
        padding: 10px 14px 12px 36px;
        border-top: 1px dashed rgba(128, 128, 135, 0.16);
        background: rgba(128, 128, 135, 0.03);
      }
      .lnc-gateway-live-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 7px 12px;
        margin-bottom: 12px;
        border-radius: 8px;
        border: 1px solid rgba(128, 128, 135, 0.2);
        background: rgba(128, 128, 135, 0.04);
      }
      .lnc-source-pill {
        display: inline-flex;
        align-items: center;
        padding: 0 7px;
        height: 18px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 400;
        border: 1px solid rgba(128, 128, 135, 0.28);
        background: rgba(128, 128, 135, 0.07);
        opacity: 0.85;
        flex-shrink: 0;
        white-space: nowrap;
      }
      .lnc-source-pill.builtin {
        border-color: rgba(217, 119, 87, 0.42);
        background: rgba(217, 119, 87, 0.1);
      }
      .lnc-source-pill.custom {
        border-color: rgba(59, 130, 246, 0.38);
        background: rgba(59, 130, 246, 0.09);
      }
      .lnc-source-pill.new-tag {
        border-color: rgba(22, 163, 74, 0.36);
        background: rgba(22, 163, 74, 0.13);
        color: #16a34a;
        font-weight: 600;
        font-size: 10px;
        letter-spacing: 0.03em;
      }
      /* Claude-Native Custom Popover Dropdown (Replaces Windows OS <select> popup) */
      .lnc-claude-dd {
        position: relative;
        display: inline-flex;
        vertical-align: middle;
        box-sizing: border-box;
      }
      .lnc-dd-trigger {
        width: 100%;
        display: inline-flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 5px 10px;
        border-radius: 8px;
        border: 1px solid rgba(128, 128, 135, 0.26);
        background: transparent;
        color: inherit;
        font-family: inherit;
        font-size: 13px;
        font-weight: 400;
        line-height: 18px;
        cursor: pointer;
        outline: none;
        box-sizing: border-box;
        text-align: left;
        transition: border-color 0.12s ease, background-color 0.12s ease;
      }
      .lnc-dd-trigger:hover {
        background-color: rgba(128, 128, 135, 0.05);
        border-color: rgba(128, 128, 135, 0.38);
      }
      .lnc-dd-trigger.open {
        border-color: rgba(128, 128, 135, 0.55);
        background-color: rgba(128, 128, 135, 0.06);
      }
      .lnc-dd-label {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        flex: 1;
      }
      .lnc-dd-chevron {
        flex-shrink: 0;
        opacity: 0.65;
        transition: transform 0.14s ease;
      }
      .lnc-dd-trigger.open .lnc-dd-chevron {
        transform: rotate(180deg);
      }
      #lnc-floating-dd-menu {
        position: fixed;
        z-index: 2147483646;
        border-radius: 10px;
        padding: 4px;
        box-sizing: border-box;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.14), 0 2px 6px rgba(0, 0, 0, 0.08);
        max-height: 260px;
        overflow-y: auto;
        font-family: inherit;
        user-select: none;
      }
      .lnc-dd-option {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 6px 10px;
        border-radius: 7px;
        font-size: 13px;
        font-weight: 400;
        line-height: 18px;
        cursor: pointer;
        transition: background-color 0.1s ease;
      }
      .lnc-dd-check {
        flex-shrink: 0;
        color: #2563eb;
      }
    `;
    document.head.appendChild(st);
  }

  let activeFloatingDropdown = null;

  function closeFloatingDropdown() {
    const existing = document.getElementById("lnc-floating-dd-menu");
    if (existing) existing.remove();
    if (activeFloatingDropdown && activeFloatingDropdown.trigger) {
      activeFloatingDropdown.trigger.classList.remove("open");
    }
    activeFloatingDropdown = null;
  }

  function isDarkThemeActive(refEl) {
    try {
      const htmlMode = document.documentElement?.getAttribute("data-mode") || document.documentElement?.getAttribute("data-theme") || "";
      if (htmlMode.toLowerCase().includes("dark") || document.documentElement?.classList.contains("dark")) return true;
      if (htmlMode.toLowerCase().includes("light") || document.documentElement?.classList.contains("light")) return false;
      const sampleEl = refEl || document.body;
      const colorStr = window.getComputedStyle(sampleEl).color || "";
      const m = colorStr.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (m) {
        const lum = (Number(m[1]) * 299 + Number(m[2]) * 587 + Number(m[3]) * 114) / 1000;
        return lum > 150; // light text => dark theme
      }
    } catch (_e) {}
    return false;
  }

  function upgradeSelectsToClaudeDropdowns(root) {
    if (!root) return;
    if (!window.__lncDdGlobalListenersBound) {
      window.__lncDdGlobalListenersBound = true;
      document.addEventListener("mousedown", (e) => {
        if (!activeFloatingDropdown) return;
        const menu = document.getElementById("lnc-floating-dd-menu");
        if (menu && menu.contains(e.target)) return;
        if (activeFloatingDropdown.trigger && activeFloatingDropdown.trigger.contains(e.target)) return;
        closeFloatingDropdown();
      }, true);
      window.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && activeFloatingDropdown) closeFloatingDropdown();
      }, true);
      window.addEventListener("scroll", (e) => {
        const menu = document.getElementById("lnc-floating-dd-menu");
        if (menu && e.target && menu.contains(e.target)) return;
        if (activeFloatingDropdown) closeFloatingDropdown();
      }, true);
    }

    const selects = Array.from(root.querySelectorAll("select.lnc-select"));
    for (const sel of selects) {
      if (sel.getAttribute("data-lnc-upgraded") === "1") continue;
      sel.setAttribute("data-lnc-upgraded", "1");

      const wrapper = document.createElement("div");
      wrapper.className = "lnc-claude-dd";
      wrapper.style.minWidth = "0";
      if (sel.style.width) {
        wrapper.style.width = sel.style.width;
      } else {
        wrapper.style.minWidth = "148px";
      }

      const trigger = document.createElement("button");
      trigger.type = "button";
      trigger.className = "lnc-dd-trigger";
      if (sel.style.fontSize) trigger.style.fontSize = sel.style.fontSize;
      if (sel.style.paddingTop) trigger.style.paddingTop = sel.style.paddingTop;
      if (sel.style.paddingBottom) trigger.style.paddingBottom = sel.style.paddingBottom;

      const getSelectedLabel = () => {
        const opt = sel.options[sel.selectedIndex] || sel.options[0];
        return opt ? opt.textContent : "";
      };

      const renderTriggerContent = () => {
        trigger.innerHTML = `
          <span class="lnc-dd-label"></span>
          <svg class="lnc-dd-chevron" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
            <path d="M4 6l4 4 4-4"/>
          </svg>
        `;
        const lbl = trigger.querySelector(".lnc-dd-label");
        if (lbl) lbl.textContent = getSelectedLabel();
      };
      renderTriggerContent();

      sel.style.display = "none";
      sel.insertAdjacentElement("afterend", wrapper);
      wrapper.appendChild(trigger);

      trigger.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (activeFloatingDropdown && activeFloatingDropdown.trigger === trigger) {
          closeFloatingDropdown();
          return;
        }
        closeFloatingDropdown();

        const dark = isDarkThemeActive(trigger);
        const menu = document.createElement("div");
        menu.id = "lnc-floating-dd-menu";
        menu.style.background = dark ? "#212124" : "#ffffff";
        menu.style.color = dark ? "#f4f4f5" : "#18181b";
        menu.style.border = dark ? "1px solid rgba(255, 255, 255, 0.14)" : "1px solid rgba(31, 30, 29, 0.12)";

        const hoverBg = dark ? "rgba(255, 255, 255, 0.08)" : "rgba(31, 30, 29, 0.06)";
        const activeBg = dark ? "rgba(255, 255, 255, 0.05)" : "rgba(31, 30, 29, 0.04)";

        Array.from(sel.options).forEach((opt) => {
          const item = document.createElement("div");
          item.className = "lnc-dd-option";
          const isSel = opt.value === sel.value;
          if (isSel) item.style.background = activeBg;

          const textSpan = document.createElement("span");
          textSpan.textContent = opt.textContent;
          item.appendChild(textSpan);

          if (isSel) {
            const checkWrap = document.createElement("span");
            checkWrap.className = "lnc-dd-check";
            checkWrap.innerHTML = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#2563eb" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3.5 8.5 6.5 11.5 12.5 4.5"></polyline></svg>`;
            item.appendChild(checkWrap);
          }

          item.addEventListener("mouseenter", () => {
            item.style.background = hoverBg;
          });
          item.addEventListener("mouseleave", () => {
            item.style.background = isSel ? activeBg : "transparent";
          });
          item.addEventListener("click", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            const changed = sel.value !== opt.value;
            sel.value = opt.value;
            renderTriggerContent();
            closeFloatingDropdown();
            if (changed) {
              sel.dispatchEvent(new Event("change", { bubbles: true }));
            }
          });
          menu.appendChild(item);
        });

        document.body.appendChild(menu);
        const rect = trigger.getBoundingClientRect();
        const menuWidth = Math.max(rect.width, 148);
        menu.style.minWidth = `${ Math.round(menuWidth) }px`;

        const menuRect = menu.getBoundingClientRect();
        let top = rect.bottom + 4;
        if (top + menuRect.height > window.innerHeight - 12 && rect.top - menuRect.height - 4 > 12) {
          top = rect.top - menuRect.height - 4;
        }
        let left = rect.left;
        if (left + menuRect.width > window.innerWidth - 12) {
          left = Math.max(12, window.innerWidth - menuRect.width - 12);
        }
        menu.style.top = `${Math.round(top)}px`;
        menu.style.left = `${Math.round(left)}px`;

        trigger.classList.add("open");
        activeFloatingDropdown = { trigger, sel, menu };
      });
    }
  }

  function findSidebarRowByText(targetTexts) {
    const candidates = Array.from(document.querySelectorAll("button, a, [role='tab'], [role='button'], [role='menuitem']"));
    for (const el of candidates) {
      if (el.closest("#lnc-settings-pane-host") || el.classList.contains("lnc-sidebar-tab")) continue;
      const cleanTxt = (el.textContent || "").replace(/[\uE000-\uF8FF]/g, "").replace(/\s+/g, " ").trim();
      if (!targetTexts.includes(cleanTxt)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 40 || rect.width > 320 || rect.height < 16 || rect.height > 60) continue;
      return el;
    }
    return null;
  }

  function measureElementOrContents(el) {
    if (!el) return { width: 0, height: 0 };
    try {
      const cs = window.getComputedStyle(el);
      if (cs.display !== "contents") {
        const r = el.getBoundingClientRect();
        return { width: r.width, height: r.height };
      }
      let maxW = 0;
      let maxH = 0;
      for (const ch of Array.from(el.children || [])) {
        if (ch.tagName === "STYLE" || ch.tagName === "SCRIPT") continue;
        const cr = measureElementOrContents(ch);
        if (cr.width > maxW) maxW = cr.width;
        maxH += cr.height;
      }
      return { width: maxW, height: maxH };
    } catch (_) {
      return { width: 0, height: 0 };
    }
  }

  function unwrapSettingsContentPane(candidate, leftCol) {
    if (!candidate || candidate === leftCol || candidate.id === "lnc-settings-pane-host") return null;
    if (candidate.tagName === "STYLE" || candidate.tagName === "SCRIPT") return null;
    if (candidate.getAttribute && candidate.getAttribute("data-testid") === "settings-top-row") return null;
    if (candidate.getAttribute && candidate.getAttribute("data-lnc-native-pane") === "1") return candidate;
    try {
      const cs = window.getComputedStyle(candidate);
      if (cs.display === "contents") {
        for (const ch of Array.from(candidate.children || [])) {
          const inner = unwrapSettingsContentPane(ch, leftCol);
          if (inner) return inner;
        }
        return null;
      }
      const r = candidate.getBoundingClientRect();
      if (r.width >= 260 && r.height >= 160) return candidate;
    } catch (_) {}
    return null;
  }

  function findSettingsLayout() {
    const bodyTxt = document.body?.innerText || "";
    const isSettingsOpen =
      (bodyTxt.includes("Account") && bodyTxt.includes("Capabilities")) ||
      (bodyTxt.includes("Appearance") && bodyTxt.includes("Desktop app")) ||
      (bodyTxt.includes("Customize") && bodyTxt.includes("Desktop app")) ||
      Boolean(document.querySelector('[data-testid="settings-top-row"]'));
    if (!isSettingsOpen) return null;

    const desktopAppBtn = findSidebarRowByText(["Desktop app"]);
    const codeBtn = findSidebarRowByText(["Code", "</> Code"]);
    const customizeBtn = findSidebarRowByText(["Customize"]);
    const capabilitiesBtn = findSidebarRowByText(["Capabilities"]);
    const anchorBtn = desktopAppBtn || codeBtn || customizeBtn || capabilitiesBtn;
    if (!anchorBtn) return null;

    let splitContainer = anchorBtn.parentElement;
    for (let i = 0; i < 12 && splitContainer; i++) {
      const children = Array.from(splitContainer.children || []).filter(
        c => c.tagName !== "STYLE" && c.tagName !== "SCRIPT" && c.id !== "lnc-settings-pane-host"
      );
      if (children.length >= 2) {
        const leftCol = children.find(c => c.contains(anchorBtn));
        let rightCol = null;
        for (const c of children) {
          if (c === leftCol) continue;
          const foundPane = unwrapSettingsContentPane(c, leftCol);
          if (foundPane) {
            rightCol = foundPane;
            break;
          }
        }
        if (leftCol && rightCol) {
          const leftRect = measureElementOrContents(leftCol);
          if (leftRect.width >= 110 && leftRect.width <= 360) {
            return {
              anchorBtn,
              desktopAppBtn,
              codeBtn,
              navContainer: leftCol,
              nativeContentPane: rightCol,
              splitContainer: rightCol.parentElement || splitContainer
            };
          }
        }
      }
      splitContainer = splitContainer.parentElement;
    }
    return { anchorBtn, desktopAppBtn, codeBtn, navContainer: anchorBtn.parentElement, nativeContentPane: null, splitContainer: null };
  }

  window.__lncDebugFindSettings = function() {
    const l = findSettingsLayout();
    if (!l) return { found: false };
    return {
      found: true,
      anchorTag: l.anchorBtn?.tagName,
      anchorText: l.anchorBtn?.textContent?.trim(),
      hasNav: !!l.navContainer,
      hasContentPane: !!l.nativeContentPane
    };
  };

  function resolveClaudeHostOpaqueBg(hostEl, nativePaneEl) {
    const candidates = [];
    if (nativePaneEl) candidates.push(nativePaneEl);
    let cur = hostEl ? hostEl.parentElement : null;
    while (cur && cur !== document.documentElement) {
      candidates.push(cur);
      cur = cur.parentElement;
    }
    if (document.body) candidates.push(document.body);
    for (const el of candidates) {
      try {
        const bg = window.getComputedStyle(el).backgroundColor || "";
        const m = bg.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/);
        if (m) {
          const alpha = m[4] === undefined ? 1 : Number(m[4]);
          if (alpha >= 0.92) return `rgb(${m[1]}, ${m[2]}, ${m[3]})`;
        }
      } catch (_) {}
    }
    return isDarkThemeActive(hostEl) ? "#1e1e20" : "#ffffff";
  }
  window.__lncResolveClaudeHostOpaqueBg = resolveClaudeHostOpaqueBg;

  const CUSTOM_TAB_TITLES = {
    providers: "LLM Providers",
    catalog: "Model Catalog",
    "lnc-orchestrator": "LNC Thread Orchestrator",
    "lnc-mods": "LNC Plugins & Mods",
    "lnc-claude-meter": "Claude Meter"
  };

  function deactivateNativeSidebarHighlights(navContainer, tabSlug) {
    if (navContainer) {
      navContainer.querySelectorAll("button, a").forEach(btn => {
        if (btn.classList.contains("lnc-sidebar-tab")) return;
        if (btn.getAttribute("data-selected") === "focused") {
          btn.setAttribute("data-lnc-prev-selected", "focused");
          btn.removeAttribute("data-selected");
        }
        if (btn.getAttribute("aria-current") === "page") {
          btn.setAttribute("data-lnc-prev-aria-current", "page");
          btn.removeAttribute("aria-current");
        }
        if (btn.classList.contains("bg-fill-ghost-selected") || btn.classList.contains("current-nav-row")) {
          const stashed = [];
          if (btn.classList.contains("bg-fill-ghost-selected")) {
            stashed.push("bg-fill-ghost-selected");
            btn.classList.remove("bg-fill-ghost-selected");
          }
          if (btn.classList.contains("current-nav-row")) {
            stashed.push("current-nav-row");
            btn.classList.remove("current-nav-row");
          }
          if (btn.classList.contains("font-medium")) {
            stashed.push("font-medium");
            btn.classList.remove("font-medium");
          }
          btn.setAttribute("data-lnc-prev-classes", stashed.join(" "));
        }
      });
    }
    const topHeading = document.querySelector('[data-testid="settings-top-row"] .text-heading');
    if (topHeading && CUSTOM_TAB_TITLES[tabSlug]) {
      if (!topHeading.hasAttribute("data-lnc-orig-heading")) {
        topHeading.setAttribute("data-lnc-orig-heading", topHeading.textContent || "");
      }
      topHeading.textContent = CUSTOM_TAB_TITLES[tabSlug];
    }
  }

  function mountOrReuseSettingsHost(layout) {
    let host = document.getElementById("lnc-settings-pane-host");
    if (!host) {
      host = document.createElement("div");
      host.id = "lnc-settings-pane-host";
      layout.splitContainer.appendChild(host);
    } else if (host.parentElement !== layout.splitContainer) {
      layout.splitContainer.appendChild(host);
    }
    const exactBg = resolveClaudeHostOpaqueBg(host, layout.nativeContentPane);
    host.style.setProperty("--lnc-claude-pane-bg", exactBg);
    layout.nativeContentPane.setAttribute("data-lnc-native-pane", "1");
    layout.nativeContentPane.style.display = "none";
    host.style.display = "block";
    return host;
  }

  window.__lncOpenClaudeCustomHost = function(tabSlug) {
    activeCustomTab = tabSlug;
    const layout = findSettingsLayout();
    if (!layout || !layout.nativeContentPane || !layout.splitContainer) return null;
    deactivateNativeSidebarHighlights(layout.navContainer, tabSlug);
    document.querySelectorAll(".lnc-sidebar-tab").forEach(el => {
      el.classList.toggle("active", el.getAttribute("data-lnc-tab") === tabSlug);
    });
    return mountOrReuseSettingsHost(layout);
  };
  window.__lncGetActiveCustomTab = () => activeCustomTab;
  window.__lncSwitchCustomSettingsTab = switchCustomTab;

  async function switchCustomTab(tabName) {
    activeCustomTab = tabName;
    const layout = findSettingsLayout();
    if (!layout) return;

    deactivateNativeSidebarHighlights(layout.navContainer, tabName);

    document.querySelectorAll(".lnc-sidebar-tab").forEach(el => {
      el.classList.toggle("active", el.getAttribute("data-lnc-tab") === tabName);
    });

    if (!stateCache) {
      try {
        stateCache = await ipcInvoke("getState");
        if (stateCache?.config) publishConfigToDom(stateCache.config);
      } catch (_e) {}
    }

    if (layout.nativeContentPane && layout.splitContainer) {
      const host = mountOrReuseSettingsHost(layout);
      renderCustomTabPane(host, tabName);
    }
  }

  function restoreNativePane() {
    activeCustomTab = null;
    document.querySelectorAll(".lnc-sidebar-tab").forEach(el => el.classList.remove("active"));
    document.querySelectorAll("[data-lnc-prev-selected]").forEach(btn => {
      btn.setAttribute("data-selected", btn.getAttribute("data-lnc-prev-selected") || "focused");
      btn.removeAttribute("data-lnc-prev-selected");
    });
    document.querySelectorAll("[data-lnc-prev-aria-current]").forEach(btn => {
      btn.setAttribute("aria-current", btn.getAttribute("data-lnc-prev-aria-current") || "page");
      btn.removeAttribute("data-lnc-prev-aria-current");
    });
    document.querySelectorAll("[data-lnc-prev-classes]").forEach(btn => {
      const cls = (btn.getAttribute("data-lnc-prev-classes") || "").split(/\s+/).filter(Boolean);
      cls.forEach(c => btn.classList.add(c));
      btn.removeAttribute("data-lnc-prev-classes");
    });
    const topHeading = document.querySelector('[data-testid="settings-top-row"] .text-heading[data-lnc-orig-heading]');
    if (topHeading) {
      topHeading.textContent = topHeading.getAttribute("data-lnc-orig-heading") || "";
      topHeading.removeAttribute("data-lnc-orig-heading");
    }
    const host = document.getElementById("lnc-settings-pane-host");
    if (host) host.style.display = "none";
    document.querySelectorAll("[data-lnc-native-pane='1']").forEach(el => {
      el.style.display = "";
    });
  }

  function renderCustomTabPane(host, tabName) {
    const cfg = stateCache?.config || {};
    const builtinModels = stateCache?.builtinModels || [];
    if (tabName === "providers") {
      renderProvidersTab(host, cfg);
    } else {
      renderModelCatalogTab(host, cfg, builtinModels);
    }
  }

  function renderProvidersTab(host, cfg) {
    const providers = Array.isArray(cfg.providers) ? cfg.providers : [];
    const totalCached = Array.isArray(cfg.cachedCatalogModels) ? cfg.cachedCatalogModels.length : 0;

    host.innerHTML = `
      <div class="lnc-cmp-wrap">
        <div class="lnc-cmp-sticky-hdr">
          <div>
            <div class="lnc-pane-title">
              <span>LLM Providers</span>
              <span class="lnc-source-pill custom">v1.3.0</span>
            </div>
            <div class="lnc-pane-sub">
              Configure external LLM API providers (such as CPA, OpenRouter, or custom gateways). Multiple providers can be enabled simultaneously.
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="lnc-btn" id="lnc-prov-add">+ Add provider</button>
            <button class="lnc-btn" id="lnc-prov-fetch-all">Fetch models (${totalCached})</button>
            <button class="lnc-btn primary" id="lnc-prov-save">Save</button>
          </div>
        </div>

        <div id="lnc-prov-status" style="display:none;margin-bottom:14px;padding:8px 12px;border-radius:8px;font-size:12.5px;border:1px solid rgba(128,128,135,0.28);background:rgba(128,128,135,0.06);"></div>

        <div class="lnc-section" style="display:flex;justify-content:space-between;align-items:center;">
          <div>
            <div class="lnc-section-title">Enable built-in LLM provider gateway</div>
            <div class="lnc-section-desc">Routes custom provider models through Claude Desktop's embedded local gateway (127.0.0.1:18319).</div>
          </div>
          <input type="checkbox" id="lnc-standalone-enabled" ${cfg.standaloneEnabled !== false ? "checked" : ""} style="width:16px;height:16px;cursor:pointer;" />
        </div>

        <div id="lnc-prov-list" style="margin-top:8px;">
          ${providers.map((p, idx) => {
            const provCount = (cfg.cachedCatalogModels || []).filter(m => m.providerId === p.id).length;
            return `
              <div class="lnc-card lnc-prov-row" data-idx="${idx}" data-id="${(p.id || `prov-${idx}`).replace(/"/g, "&quot;")}">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
                  <div style="display:flex;align-items:center;gap:10px;">
                    <input type="checkbox" class="prov-enabled" ${p.enabled !== false ? "checked" : ""} style="width:15px;height:15px;cursor:pointer;" title="Enable this provider" />
                    <input class="lnc-input prov-name" value="${(p.name || "LLM Provider").replace(/"/g, "&quot;")}" style="width:220px;" placeholder="Provider Name (e.g. CPA Gateway)" />
                    <span class="lnc-c-badge">${provCount} models</span>
                  </div>
                  <div style="display:flex;gap:6px;">
                    <button class="lnc-btn sm prov-fetch-one" data-id="${(p.id || "").replace(/"/g, "&quot;")}">Fetch models</button>
                    ${providers.length > 1 ? `<button class="lnc-btn sm prov-del-one" data-idx="${idx}">Remove</button>` : ""}
                  </div>
                </div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
                  <div>
                    <div style="font-size:12px;opacity:0.65;margin-bottom:4px;">Base URL</div>
                    <input class="lnc-input prov-url" value="${(p.baseUrl || "").replace(/"/g, "&quot;")}" placeholder="http://127.0.0.1:8317/" style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px;" />
                  </div>
                  <div>
                    <div style="font-size:12px;opacity:0.65;margin-bottom:4px;">API Key</div>
                    <div style="display:flex;gap:6px;">
                      <input class="lnc-input prov-key" type="password" value="${(p.apiKey || "").replace(/"/g, "&quot;")}" placeholder="Enter API key..." style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px;" />
                      <button class="lnc-btn sm prov-toggle-key" type="button">Show</button>
                    </div>
                  </div>
                </div>
              </div>
            `;
          }).join("")}
        </div>
      </div>
    `;

    const statusEl = host.querySelector("#lnc-prov-status");
    const showMsg = (txt) => {
      if (!statusEl) return;
      statusEl.style.display = "block";
      statusEl.textContent = txt;
    };

    const collectProviders = () => {
      const standaloneEnabled = !!host.querySelector("#lnc-standalone-enabled")?.checked;
      const rows = Array.from(host.querySelectorAll(".lnc-prov-row"));
      const nextProviders = rows.map((r, i) => ({
        id: r.getAttribute("data-id") || `prov-${i + 1}`,
        name: r.querySelector(".prov-name")?.value?.trim() || `Provider ${i + 1}`,
        baseUrl: r.querySelector(".prov-url")?.value?.trim() || "",
        apiKey: r.querySelector(".prov-key")?.value?.trim() || "",
        enabled: !!r.querySelector(".prov-enabled")?.checked
      }));
      return { standaloneEnabled, providers: nextProviders };
    };

    host.querySelectorAll(".prov-toggle-key").forEach(btn => {
      btn.addEventListener("click", () => {
        const inp = btn.parentElement?.querySelector(".prov-key");
        if (inp) {
          inp.type = inp.type === "password" ? "text" : "password";
          btn.textContent = inp.type === "password" ? "Show" : "Hide";
        }
      });
    });

    host.querySelector("#lnc-prov-add")?.addEventListener("click", async () => {
      const next = collectProviders();
      next.providers.push({
        id: "prov-" + Date.now().toString(36),
        name: "New LLM Provider",
        baseUrl: "https://",
        apiKey: "",
        enabled: true
      });
      stateCache = await ipcInvoke("saveConfig", next);
      publishConfigToDom(stateCache.config);
      renderProvidersTab(host, stateCache.config);
    });

    host.querySelectorAll(".prov-del-one").forEach(btn => {
      btn.addEventListener("click", async () => {
        const idx = Number(btn.getAttribute("data-idx"));
        const next = collectProviders();
        next.providers.splice(idx, 1);
        stateCache = await ipcInvoke("saveConfig", next);
        publishConfigToDom(stateCache.config);
        renderProvidersTab(host, stateCache.config);
      });
    });

    host.querySelector("#lnc-prov-save")?.addEventListener("click", async () => {
      const next = collectProviders();
      stateCache = await ipcInvoke("saveConfig", next);
      publishConfigToDom(stateCache.config);
      await syncLiveModelSelectorCatalog(stateCache.config, true);
      showMsg("Saved LLM Providers configuration.");
    });

    host.querySelector("#lnc-prov-fetch-all")?.addEventListener("click", async () => {
      const next = collectProviders();
      showMsg("Fetching models and source reasoning capabilities from enabled providers...");
      const res = await ipcInvoke("fetchModels", { providers: next.providers });
      if (res?.config) {
        stateCache.config = res.config;
        publishConfigToDom(res.config);
      }
      renderProvidersTab(host, stateCache.config);
      showMsg(res.ok ? `Fetched ${res.count} models across enabled providers.` : `Could not fetch models (HTTP ${res.status}). Check URL and API Key.`);
    });

    host.querySelectorAll(".prov-fetch-one").forEach(btn => {
      btn.addEventListener("click", async () => {
        const provId = btn.getAttribute("data-id");
        const next = collectProviders();
        showMsg("Fetching models from provider...");
        const res = await ipcInvoke("fetchModels", { providers: next.providers, providerId: provId });
        if (res?.config) {
          stateCache.config = res.config;
          publishConfigToDom(res.config);
        }
        renderProvidersTab(host, stateCache.config);
        showMsg(res.ok ? `Fetched ${res.count} models from provider.` : `Fetch failed (HTTP ${res.status}).`);
      });
    });
  }

  function renderCatalogRowsHtml(modelsList, customModels) {
    if (!modelsList || modelsList.length === 0) {
      return `<div style="font-size:12.5px;opacity:0.65;padding:12px;">No matching models. Open LLM Providers and click Fetch models.</div>`;
    }
    return modelsList.map(m => {
      const existing = customModels.find(x => x.id === m.id);
      const ctxSpec = inferContextAndCompactFromSpec(m);
      const rBadge = m.reasoningType === "none" || !m.effortLevels?.length
        ? "No reasoning"
        : m.effortLevels.join(" / ");
      return `
        <div class="lnc-catalog-row">
          <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1;">
            <span style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${m.id}</span>
            <span style="font-size:11.5px;opacity:0.55;white-space:nowrap;flex-shrink:0;">${m.providerName || "CPA"} · Context: ${formatTokenShort(ctxSpec.contextWindow)} (Compact: ${formatTokenShort(ctxSpec.autoCompactLimit)}) · ${rBadge}</span>
          </div>
          <div style="display:flex;gap:6px;align-items:center;flex-shrink:0;">
            ${existing
              ? `<span class="lnc-c-badge">Added (${existing.placement === "overflow" ? "More models" : "Main List"})</span>`
              : `
                <button class="lnc-btn sm cat-add-btn" data-id="${String(m.id).replace(/"/g, "&quot;")}" data-place="main">+ Main List</button>
                <button class="lnc-btn sm cat-add-btn" data-id="${String(m.id).replace(/"/g, "&quot;")}" data-place="overflow">+ More models</button>
              `
            }
          </div>
        </div>
      `;
    }).join("");
  }

  function renderModelCatalogTab(host, cfg, builtinModels) {
    const customModels = Array.isArray(cfg.customModels) ? cfg.customModels : [];
    const catalogModels = Array.isArray(cfg.cachedCatalogModels) ? cfg.cachedCatalogModels : [];
    const providers = Array.isArray(cfg.providers) ? cfg.providers : [];
    const placementMap = cfg.nativeModelPlacement || {};
    const customFirst = cfg.customModelsFirst !== false;

    const nativeOrder = Array.isArray(cfg.nativeModelOrder) && cfg.nativeModelOrder.length > 0
      ? cfg.nativeModelOrder
      : builtinModels.map(b => b.id);
    const orderedBuiltinModels = builtinModels.slice().sort((a, b) => {
      const ia = nativeOrder.indexOf(a.id);
      const ib = nativeOrder.indexOf(b.id);
      return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
    });

    // Build normalized unifiedModelOrder containing all custom + built-in model IDs
    const customIds = customModels.map(c => c.id).filter(Boolean);
    const nativeIds = orderedBuiltinModels.map(b => b.id).filter(Boolean);
    const defaultGroupedPool = customFirst ? [...customIds, ...nativeIds] : [...nativeIds, ...customIds];
    const savedUnified = Array.isArray(cfg.unifiedModelOrder) ? cfg.unifiedModelOrder.filter(Boolean) : [];
    const unifiedOrder = [];
    const seenUni = new Set();
    for (const id of [...savedUnified, ...defaultGroupedPool]) {
      if (id && !seenUni.has(id)) {
        seenUni.add(id);
        unifiedOrder.push(id);
      }
    }

    const customById = {};
    customModels.forEach((cm, cIdx) => {
      if (cm && cm.id) customById[cm.id] = { cm, cIdx };
    });
    const builtinById = {};
    builtinModels.forEach((bm, bIdx) => {
      if (bm && bm.id) builtinById[bm.id] = { bm, bIdx };
    });

    const PLACE_RANK = { main: 0, overflow: 1, hidden: 2 };
    const rawPool = [];
    for (const id of unifiedOrder) {
      if (customById[id]) {
        const { cm, cIdx } = customById[id];
        const place = cm.placement || "main";
        rawPool.push({
          id: cm.id,
          name: cm.name || cm.id,
          isCustom: true,
          customIdx: cIdx,
          cm,
          sourceLabel: cm.providerName || "CPA",
          placement: place,
          placeRank: PLACE_RANK[place] ?? 0
        });
      } else if (builtinById[id]) {
        const { bm } = builtinById[id];
        const place = placementMap[bm.id] || bm.defaultPlacement || "overflow";
        rawPool.push({
          id: bm.id,
          name: bm.name || bm.id,
          isCustom: false,
          bm,
          sourceLabel: "Claude",
          placement: place,
          placeRank: PLACE_RANK[place] ?? 1
        });
      }
    }

    // Sort by placement group (Main -> More -> Hidden) while preserving exact unifiedOrder within each group
    const interleavedPool = rawPool.slice().sort((a, b) => {
      if (a.placeRank !== b.placeRank) return a.placeRank - b.placeRank;
      return unifiedOrder.indexOf(a.id) - unifiedOrder.indexOf(b.id);
    });

    const mainItems = interleavedPool.filter(x => x.placement === "main");
    const overflowItems = interleavedPool.filter(x => x.placement === "overflow");
    const hiddenItems = interleavedPool.filter(x => x.placement === "hidden");

    const filteredCatalog = catalogModels.filter(m => {
      if (catalogProviderFilter !== "all" && m.providerId !== catalogProviderFilter) return false;
      if (catalogSearch && !String(m.id).toLowerCase().includes(catalogSearch.toLowerCase()) && !String(m.owned_by || "").toLowerCase().includes(catalogSearch.toLowerCase())) {
        return false;
      }
      return true;
    });

    const renderMasterRowHtml = (item, idx) => {
      const groupList = item.placement === "main" ? mainItems : (item.placement === "overflow" ? overflowItems : hiddenItems);
      const posInGroup = groupList.findIndex(x => x.id === item.id);
      const isFirstInGroup = posInGroup <= 0;
      const isLastInGroup = posInGroup === -1 || posInGroup >= groupList.length - 1;

      let badgeText = "–";
      let badgeTitle = "Hidden from model picker";
      if (item.placement === "main") {
        badgeText = posInGroup < 9 ? String(posInGroup + 1) : "#" + (posInGroup + 1);
        badgeTitle = posInGroup < 9 ? `Main List shortcut ${posInGroup + 1}` : `Main List position #${posInGroup + 1}`;
      } else if (item.placement === "overflow") {
        badgeText = "M" + (posInGroup + 1);
        badgeTitle = `More models submenu #${posInGroup + 1}`;
      }

      const filteredOut = activePlacementFilter !== "all" && item.placement !== activePlacementFilter;
      const isExpanded = item.isCustom && expandedModelIds.has(item.id);
      const rowOpacity = item.placement === "hidden" ? "0.48" : "1";

      let leftContentHtml = "";
      let drawerHtml = "";
      if (item.isCustom && item.cm) {
        const cm = item.cm;
        const levels = Array.isArray(cm.effortLevels) && cm.reasoningType !== "none" ? cm.effortLevels : [];
        const harnessObj = BEHAVES_AS_OPTIONS.find(o => o.id === (cm.behavesAs || "claude-opus-5-5")) || BEHAVES_AS_OPTIONS[0];
        const effortSummary = levels.length === 0
          ? "No reasoning"
          : (levels.length === ALL_EFFORT_LEVELS.length ? "Low–Max" : levels.map(l => EFFORT_LABELS[l] || l).join("/"));
        const ctxSpec = inferContextAndCompactFromSpec(cm);
        const ctxWin = Number(cm.contextWindow) > 0 ? Number(cm.contextWindow) : ctxSpec.contextWindow;
        const compactLim = Number(cm.autoCompactLimit) > 0 ? Number(cm.autoCompactLimit) : ctxSpec.autoCompactLimit;

        leftContentHtml = `
          <div style="display:flex;flex-direction:column;gap:2px;min-width:0;flex:1;overflow:hidden;">
            <div style="display:flex;align-items:center;gap:8px;min-width:0;">
              <span class="master-row-title" style="font-size:13.5px;font-weight:400;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${item.name}</span>
              <span class="lnc-source-pill custom">Custom · ${item.sourceLabel}</span>
            </div>
            <div class="master-row-subline" style="font-size:11.5px;opacity:0.55;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:15px;">
              <span class="master-row-id" style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;">${item.id}</span>
              <span class="master-row-summary"> · Context: ${formatTokenShort(ctxWin)} (Compact: ${formatTokenShort(compactLim)}) · Reasoning: ${effortSummary} · Harness: ${harnessObj.label}</span>
            </div>
          </div>
        `;

        drawerHtml = `
          <div class="lnc-master-row-drawer" style="display:${isExpanded ? "block" : "none"};">
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:10px;align-items:end;">
              <div style="min-width:0;">
                <div style="font-size:11px;opacity:0.62;margin-bottom:3px;">Model ID (${cm.providerName || "CPA"})</div>
                <input class="lnc-input cm-id" value="${(cm.id || "").replace(/"/g, "&quot;")}" style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px;" />
              </div>
              <div style="min-width:0;">
                <div style="font-size:11px;opacity:0.62;margin-bottom:3px;">Display name</div>
                <input class="lnc-input cm-name" value="${(cm.name || cm.id || "").replace(/"/g, "&quot;")}" placeholder="Display name..." />
              </div>
              <div style="min-width:0;">
                <div style="font-size:11px;opacity:0.62;margin-bottom:3px;">Claude harness</div>
                <select class="lnc-select cm-behaves" style="width:100%;">
                  ${BEHAVES_AS_OPTIONS.map(o => `<option value="${o.id}" ${(cm.behavesAs || "claude-opus-5-5") === o.id ? "selected" : ""}>${o.label}</option>`).join("")}
                </select>
              </div>
              <div style="min-width:0;">
                <div style="font-size:11px;opacity:0.62;margin-bottom:3px;" title="Max input context window in tokens (e.g. 200000, 272000, 372000, 1000000)">Context window</div>
                <input type="number" step="1000" min="8000" class="lnc-input cm-context-win" value="${ctxWin}" style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;" />
              </div>
              <div style="min-width:0;">
                <div style="font-size:11px;opacity:0.62;margin-bottom:3px;" title="Token threshold where conversation auto-compacts (~90% of context window)">Auto-compact</div>
                <input type="number" step="1000" min="4000" class="lnc-input cm-compact-lim" value="${compactLim}" style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;" />
              </div>
              <div style="display:flex;gap:6px;align-items:center;justify-content:flex-start;">
                <button type="button" class="lnc-btn sm cm-test" data-id="${(cm.id || "").replace(/"/g, "&quot;")}">Test</button>
                <button type="button" class="lnc-btn sm cm-remove" data-id="${(cm.id || "").replace(/"/g, "&quot;")}">Remove</button>
              </div>
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;margin-top:9px;padding-top:8px;border-top:1px solid rgba(128,128,135,0.12);flex-wrap:wrap;gap:8px;">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span style="font-size:11.5px;opacity:0.68;">Reasoning levels:</span>
                <span class="lnc-effort-chip cm-effort-none ${levels.length === 0 ? "on" : ""}">None</span>
                ${ALL_EFFORT_LEVELS.map(el => `
                  <span class="lnc-effort-chip cm-effort-lvl ${levels.includes(el.id) ? "on" : ""}" data-lvl="${el.id}">${el.label}</span>
                `).join("")}
              </div>
              <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
                <span style="font-size:11px;opacity:0.58;">Token presets:</span>
                <span class="lnc-effort-chip cm-ctx-preset" data-ctx="131072" data-compact="117965" title="128k (131,072) context / 118k auto-compact">128k</span>
                <span class="lnc-effort-chip cm-ctx-preset" data-ctx="200000" data-compact="180000" title="200k context / 180k auto-compact">200k</span>
                <span class="lnc-effort-chip cm-ctx-preset" data-ctx="262144" data-compact="235930" title="256k (262,144) context / 236k auto-compact">262k</span>
                <span class="lnc-effort-chip cm-ctx-preset" data-ctx="272000" data-compact="244800" title="272k context / 244.8k auto-compact (GPT-6.1 Sol/Terra)">272k</span>
                <span class="lnc-effort-chip cm-ctx-preset" data-ctx="500000" data-compact="450000" title="500k context / 450k auto-compact (Grok 4.7)">500k</span>
                <span class="lnc-effort-chip cm-ctx-preset" data-ctx="1000000" data-compact="900000" title="1M (1,000,000) context / 900k auto-compact">1M</span>
                <span class="lnc-effort-chip cm-ctx-preset" data-ctx="1048576" data-compact="943718" title="1M (1,048,576) context / 943.7k auto-compact (DeepSeek V4 / Qwen 3.8 / GLM 5.3)">1.05M</span>
              </div>
            </div>
          </div>
        `;
      } else {
        leftContentHtml = `
          <div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1;overflow:hidden;">
            <span class="master-row-title" style="font-size:13.5px;font-weight:400;white-space:nowrap;">${item.name}</span>
            <span class="lnc-source-pill builtin">Sub · Claude</span>
            ${item.bm?.isNew ? '<span class="lnc-source-pill new-tag" title="Newly discovered in your Claude subscription">NEW</span>' : ""}
            <span class="master-row-id" style="font-size:11.5px;opacity:0.52;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${item.id}</span>
          </div>
        `;
      }

      return `
        <div class="lnc-master-row ${isExpanded ? "expanded" : ""}" draggable="true"
             data-master-idx="${idx}"
             data-id="${item.id.replace(/"/g, "&quot;")}"
             data-custom="${item.isCustom ? "1" : "0"}"
             data-placement="${item.placement}"
             data-filtered-out="${filteredOut ? "1" : "0"}"
             style="opacity:${rowOpacity};${filteredOut ? "display:none;" : ""}">
          <div class="lnc-master-row-head">
            <div class="lnc-master-row-left" style="display:flex;align-items:center;gap:8px;min-width:0;flex:1;overflow:hidden;padding-right:8px;cursor:${item.isCustom ? "pointer" : "default"};" title="${item.isCustom ? "Click to expand/collapse model configuration" : "Built-in Claude model"}">
              <span class="lnc-drag-handle" title="Drag to reorder">⋮⋮</span>
              <span class="lnc-order-badge" title="${badgeTitle}">${badgeText}</span>
              ${leftContentHtml}
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
              ${item.isCustom ? `<button type="button" class="lnc-btn sm master-toggle-cfg" data-id="${item.id.replace(/"/g, "&quot;")}">${isExpanded ? "Close ▴" : "Configure ▾"}</button>` : ""}
              <div style="display:flex;gap:3px;">
                <button type="button" class="lnc-btn sm master-move-top" data-idx="${idx}" ${isFirstInGroup ? "disabled" : ""} title="Move to #1 top of ${item.placement === "main" ? "Main List" : (item.placement === "overflow" ? "More models" : "Hidden")}">⤒</button>
                <button type="button" class="lnc-btn sm master-move-up" data-idx="${idx}" ${isFirstInGroup ? "disabled" : ""} title="Move up">↑</button>
                <button type="button" class="lnc-btn sm master-move-down" data-idx="${idx}" ${isLastInGroup ? "disabled" : ""} title="Move down">↓</button>
              </div>
              <div class="lnc-seg master-place-seg" data-id="${item.id.replace(/"/g, "&quot;")}" data-custom="${item.isCustom ? "1" : "0"}">
                <button type="button" data-val="main" class="${item.placement === "main" ? "active" : ""}">Main</button>
                <button type="button" data-val="overflow" class="${item.placement === "overflow" ? "active" : ""}">More</button>
                <button type="button" data-val="hidden" class="${item.placement === "hidden" ? "active" : ""}">Hide</button>
              </div>
            </div>
          </div>
          ${drawerHtml}
        </div>
      `;
    };

    host.innerHTML = `
      <div class="lnc-cmp-wrap">
        <div class="lnc-cmp-sticky-hdr">
          <div>
            <div class="lnc-pane-title">
              <span>Model Catalog</span>
              <span class="lnc-source-pill custom">v1.3.0</span>
            </div>
            <div class="lnc-pane-sub">
              One unified horizontal list for all Built-in Claude & Custom Provider models. Drag (⋮⋮) to interleave in any order, switch between Main / More / Hide, or click a Custom model to expand its settings.
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="lnc-btn primary" id="lnc-cat-save">Save & apply</button>
          </div>
        </div>

        <div class="lnc-gateway-live-bar">
          <div id="lnc-live-gateway-bar" style="min-width:0;flex:1;">
            ${window.__lncRenderGatewayBarHtml ? window.__lncRenderGatewayBarHtml(stateCache?.logs || []) : ""}
          </div>
          <button type="button" class="lnc-btn sm" id="lnc-refresh-gateway-logs">Refresh log</button>
        </div>

        <div id="lnc-cat-status" style="display:none;margin-bottom:14px;padding:8px 12px;border-radius:8px;font-size:12.5px;border:1px solid rgba(128,128,135,0.28);background:rgba(128,128,135,0.06);"></div>

        <!-- 1. Unified Horizontal List (Built-in Claude & Custom Provider Models) -->
        <div class="lnc-section" style="padding-top:10px;">
          <div class="lnc-section-header" style="margin-bottom:10px;">
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
              <div class="lnc-seg" id="lnc-master-filter-seg">
                <button type="button" data-filter="all" class="${activePlacementFilter === "all" ? "active" : ""}">All (${interleavedPool.length})</button>
                <button type="button" data-filter="main" class="${activePlacementFilter === "main" ? "active" : ""}">Main List (${mainItems.length})</button>
                <button type="button" data-filter="overflow" class="${activePlacementFilter === "overflow" ? "active" : ""}">More models (${overflowItems.length})</button>
                <button type="button" data-filter="hidden" class="${activePlacementFilter === "hidden" ? "active" : ""}">Hidden (${hiddenItems.length})</button>
              </div>
            </div>
            <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
              <button type="button" class="lnc-btn sm" id="lnc-cat-add-custom">+ Add custom model</button>
              <button type="button" class="lnc-btn sm" id="lnc-uni-preset-custom-first" title="Put Custom provider models before Sub · Claude models">Custom first</button>
              <button type="button" class="lnc-btn sm" id="lnc-uni-preset-builtin-first" title="Put Sub · Claude models before Custom provider models">Sub first</button>
              <button type="button" class="lnc-btn sm" id="lnc-keep-only-first" title="Hide all Sub · Claude models except 1">Keep 1 Sub</button>
              <button type="button" class="lnc-btn sm" id="lnc-restore-all-builtin" title="Restore default placement for Sub · Claude models">Restore Sub</button>
            </div>
          </div>

          <div class="lnc-master-list" id="lnc-unified-master-list">
            ${interleavedPool.map((item, idx) => renderMasterRowHtml(item, idx)).join("")}
          </div>
        </div>

        <!-- 2. Provider Model Repository (Horizontal Single-Line List) -->
        <div class="lnc-section">
          <div class="lnc-section-header">
            <div>
              <div class="lnc-section-title">Provider model repository (${filteredCatalog.length} / ${catalogModels.length} models)</div>
              <div class="lnc-section-desc">Add any fetched model from CPA / providers directly into the unified list above.</div>
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
              <select class="lnc-select" id="lnc-cat-prov-filter" style="width:170px;">
                <option value="all" ${catalogProviderFilter === "all" ? "selected" : ""}>All providers (${catalogModels.length})</option>
                ${providers.map(p => `<option value="${p.id}" ${catalogProviderFilter === p.id ? "selected" : ""}>${p.name}</option>`).join("")}
              </select>
              <input class="lnc-input" id="lnc-cat-search" value="${catalogSearch.replace(/"/g, "&quot;")}" placeholder="Search models (devin, gpt, sonnet)..." style="width:225px;" />
            </div>
          </div>

          <div class="lnc-catalog-list" id="lnc-cat-repo-grid">
            ${renderCatalogRowsHtml(filteredCatalog, customModels)}
          </div>
        </div>
      </div>
    `;

    // Upgrade all <select class="lnc-select"> inside host into Claude-native custom popover dropdowns
    upgradeSelectsToClaudeDropdowns(host);

    const statusEl = host.querySelector("#lnc-cat-status");
    const showMsg = (txt) => {
      if (!statusEl) return;
      statusEl.style.display = "block";
      statusEl.textContent = txt;
    };

    host.querySelector("#lnc-refresh-gateway-logs")?.addEventListener("click", async () => {
      try {
        const st = await ipcInvoke("getState");
        if (st) {
          stateCache = st;
          const liveBar = host.querySelector("#lnc-live-gateway-bar");
          if (liveBar && window.__lncRenderGatewayBarHtml) {
            liveBar.innerHTML = window.__lncRenderGatewayBarHtml(st.logs || []);
          }
        }
      } catch (_e) {}
    });

    // Filter tabs (All | Main List | More models | Hidden)
    host.querySelectorAll("#lnc-master-filter-seg button").forEach(btn => {
      btn.addEventListener("click", () => {
        activePlacementFilter = btn.getAttribute("data-filter") || "all";
        renderModelCatalogTab(host, Object.assign({}, cfg, collectCatalogState()), builtinModels);
      });
    });

    // Collect full state from the unified master list in DOM order
    const collectCatalogState = () => {
      const nextNativePlacement = Object.assign({}, cfg.nativeModelPlacement || {});
      const nextNativeOrder = [];
      const nextUnified = [];
      const nextCustom = [];

      const rows = Array.from(host.querySelectorAll(".lnc-master-row"));
      for (const r of rows) {
        const isCustom = r.getAttribute("data-custom") === "1";
        const origId = r.getAttribute("data-id") || "";
        const segActive = r.querySelector(".master-place-seg button.active");
        const place = segActive ? (segActive.getAttribute("data-val") || "main") : (r.getAttribute("data-placement") || "main");

        if (isCustom) {
          const origEntry = customById[origId]?.cm || {};
          const newId = r.querySelector(".cm-id")?.value?.trim() || origId;
          const newName = r.querySelector(".cm-name")?.value?.trim() || newId;
          const behaves = r.querySelector(".cm-behaves")?.value || origEntry.behavesAs || "claude-opus-5-5";
          const ctxSpec = inferContextAndCompactFromSpec({ id: newId, contextWindow: origEntry.contextWindow, autoCompactLimit: origEntry.autoCompactLimit });
          const rawCtxWin = Number(r.querySelector(".cm-context-win")?.value);
          const rawCompactLim = Number(r.querySelector(".cm-compact-lim")?.value);
          const ctxWin = rawCtxWin > 0 ? rawCtxWin : ctxSpec.contextWindow;
          const compactLim = rawCompactLim > 0 ? rawCompactLim : ctxSpec.autoCompactLimit;
          const enabledLvls = Array.from(r.querySelectorAll(".cm-effort-lvl.on")).map(el => el.getAttribute("data-lvl")).filter(Boolean);
          if (newId) {
            nextUnified.push(newId);
            nextCustom.push(Object.assign({}, origEntry, {
              id: newId,
              name: newName,
              placement: place,
              behavesAs: behaves,
              contextWindow: ctxWin,
              autoCompactLimit: compactLim,
              reasoningType: enabledLvls.length > 0 ? "effort" : "none",
              effortLevels: enabledLvls,
              defaultEffort: enabledLvls.includes(origEntry.defaultEffort) ? origEntry.defaultEffort : (enabledLvls.includes("medium") ? "medium" : (enabledLvls[0] || "medium")),
              enabled: true
            }));
          }
        } else if (origId) {
          nextUnified.push(origId);
          nextNativeOrder.push(origId);
          nextNativePlacement[origId] = place;
        }
      }

      return {
        nativeModelPlacement: nextNativePlacement,
        nativeModelOrder: nextNativeOrder.length > 0 ? nextNativeOrder : nativeOrder,
        customModelsFirst: customFirst,
        unifiedModelOrder: nextUnified,
        customModels: nextCustom
      };
    };

    const persistAndApplyLive = async (next, msgText, rerender = true) => {
      stateCache = await ipcInvoke("saveConfig", next);
      publishConfigToDom(stateCache.config);
      await syncLiveModelSelectorCatalog(stateCache.config, true);
      if (rerender) {
        renderModelCatalogTab(host, stateCache.config, stateCache.builtinModels || builtinModels);
      }
      if (msgText) showMsg(msgText);
    };

    const scheduleLiveInputSync = (msgText) => {
      if (liveInputTimer) clearTimeout(liveInputTimer);
      liveInputTimer = setTimeout(async () => {
        await persistAndApplyLive(collectCatalogState(), msgText, false);
      }, 220);
    };

    // Expand / Collapse inline configuration drawer when clicking a custom model row or its "Configure ▾" button
    const toggleRowExpand = (row) => {
      if (!row || row.getAttribute("data-custom") !== "1") return;
      const id = row.getAttribute("data-id");
      const drawer = row.querySelector(".lnc-master-row-drawer");
      const btn = row.querySelector(".master-toggle-cfg");
      if (!id || !drawer) return;
      const willExpand = drawer.style.display === "none";
      if (willExpand) {
        expandedModelIds.add(id);
        drawer.style.display = "block";
        row.classList.add("expanded");
        if (btn) btn.textContent = "Close ▴";
      } else {
        expandedModelIds.delete(id);
        drawer.style.display = "none";
        row.classList.remove("expanded");
        if (btn) btn.textContent = "Configure ▾";
      }
    };

    host.querySelectorAll(".master-toggle-cfg").forEach(btn => {
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleRowExpand(btn.closest(".lnc-master-row"));
      });
    });

    host.querySelectorAll(".lnc-master-row-left").forEach(leftEl => {
      leftEl.addEventListener("click", (e) => {
        if (e.target && e.target.classList?.contains("lnc-drag-handle")) return;
        const row = leftEl.closest(".lnc-master-row");
        if (row && row.getAttribute("data-custom") === "1") {
          toggleRowExpand(row);
        }
      });
    });

    // Reorder helper for moving a row at master index `fromIdx` to `toIdx` (and optionally adopting placement)
    const moveMasterRow = async (fromIdx, toIdx, adoptPlacement = null, labelMsg = "") => {
      const rows = Array.from(host.querySelectorAll(".lnc-master-row"));
      if (fromIdx < 0 || fromIdx >= rows.length || toIdx < 0 || toIdx >= rows.length || fromIdx === toIdx) return;
      const movedRow = rows[fromIdx];
      if (adoptPlacement) {
        movedRow.setAttribute("data-placement", adoptPlacement);
        const seg = movedRow.querySelector(".master-place-seg");
        if (seg) {
          seg.querySelectorAll("button").forEach(b => b.classList.toggle("active", b.getAttribute("data-val") === adoptPlacement));
        }
      }
      const listContainer = host.querySelector("#lnc-unified-master-list");
      if (listContainer) {
        const targetRow = rows[toIdx];
        if (fromIdx < toIdx) {
          targetRow.insertAdjacentElement("afterend", movedRow);
        } else {
          targetRow.insertAdjacentElement("beforebegin", movedRow);
        }
      }
      const next = collectCatalogState();
      await persistAndApplyLive(next, labelMsg || "Updated model order in picker.", true);
    };

    // ⤒ Move to #1 top of its placement section
    host.querySelectorAll(".master-move-top").forEach(btn => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const idx = Number(btn.getAttribute("data-idx"));
        const item = interleavedPool[idx];
        if (!item) return;
        const firstIdxInPlace = interleavedPool.findIndex(x => x.placement === item.placement);
        if (firstIdxInPlace !== -1 && firstIdxInPlace < idx) {
          await moveMasterRow(idx, firstIdxInPlace, null, `Moved "${item.name}" to #1 top.`);
        }
      });
    });

    // ↑ Move up 1 spot within placement section
    host.querySelectorAll(".master-move-up").forEach(btn => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const idx = Number(btn.getAttribute("data-idx"));
        const item = interleavedPool[idx];
        if (!item || idx <= 0) return;
        const prevItem = interleavedPool[idx - 1];
        if (prevItem && prevItem.placement === item.placement) {
          await moveMasterRow(idx, idx - 1, null, `Moved "${item.name}" up.`);
        }
      });
    });

    // ↓ Move down 1 spot within placement section
    host.querySelectorAll(".master-move-down").forEach(btn => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const idx = Number(btn.getAttribute("data-idx"));
        const item = interleavedPool[idx];
        if (!item || idx >= interleavedPool.length - 1) return;
        const nextItem = interleavedPool[idx + 1];
        if (nextItem && nextItem.placement === item.placement) {
          await moveMasterRow(idx, idx + 1, null, `Moved "${item.name}" down.`);
        }
      });
    });

    // Drag-and-drop on unified master rows (reorders and even lets you drag across Main / More / Hide)
    let draggedMasterIdx = null;
    host.querySelectorAll(".lnc-master-row").forEach(row => {
      row.addEventListener("dragstart", (e) => {
        if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "SELECT" || e.target.closest(".lnc-claude-dd") || e.target.closest(".lnc-master-row-drawer"))) {
          e.preventDefault();
          return;
        }
        draggedMasterIdx = Number(row.getAttribute("data-master-idx"));
        row.classList.add("dragging");
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = "move";
          try { e.dataTransfer.setData("text/plain", String(draggedMasterIdx)); } catch (_e) {}
        }
      });
      row.addEventListener("dragend", () => {
        row.classList.remove("dragging");
        host.querySelectorAll(".lnc-master-row").forEach(r => r.classList.remove("drag-over"));
      });
      row.addEventListener("dragover", (e) => {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        row.classList.add("drag-over");
      });
      row.addEventListener("dragleave", () => {
        row.classList.remove("drag-over");
      });
      row.addEventListener("drop", async (e) => {
        e.preventDefault();
        row.classList.remove("drag-over");
        const targetIdx = Number(row.getAttribute("data-master-idx"));
        if (draggedMasterIdx === null || isNaN(targetIdx) || draggedMasterIdx === targetIdx) return;
        const fromIdx = draggedMasterIdx;
        draggedMasterIdx = null;
        const targetPlace = row.getAttribute("data-placement") || "main";
        const movedItem = interleavedPool[fromIdx];
        await moveMasterRow(fromIdx, targetIdx, targetPlace, `Moved "${movedItem?.name || "model"}" to #${targetIdx + 1}.`);
      });
    });

    // Placement segmented buttons (Main | More | Hide) for every row (both Built-in & Custom)
    host.querySelectorAll(".master-place-seg button").forEach(btn => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const seg = btn.parentElement;
        if (!seg) return;
        const newPlace = btn.getAttribute("data-val") || "main";
        seg.querySelectorAll("button").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        const row = seg.closest(".lnc-master-row");
        if (row) row.setAttribute("data-placement", newPlace);
        const id = seg.getAttribute("data-id") || "model";
        const collected = collectCatalogState();
        if (seg.getAttribute("data-custom") !== "1") {
          collected.subModelAcked = Object.assign({}, cfg.subModelAcked || {}, { [id]: true });
        }
        await persistAndApplyLive(collected, `Set "${id}" to ${newPlace === "main" ? "Main List" : (newPlace === "overflow" ? "More models" : "Hidden")}.`, true);
      });
    });

    // Live editing inside expanded custom model drawers
    host.querySelectorAll(".lnc-master-row[data-custom='1']").forEach(row => {
      const idInp = row.querySelector(".cm-id");
      const nameInp = row.querySelector(".cm-name");
      const titleSpan = row.querySelector(".master-row-title");
      const idSpan = row.querySelector(".master-row-id");

      if (nameInp) {
        const onNameChange = () => {
          if (titleSpan) titleSpan.textContent = nameInp.value.trim() || idInp?.value?.trim() || "";
          scheduleLiveInputSync("Updated model display name in picker.");
        };
        nameInp.addEventListener("input", onNameChange);
        nameInp.addEventListener("change", onNameChange);
      }
      if (idInp) {
        const onIdChange = () => {
          const newId = idInp.value.trim();
          const oldId = row.getAttribute("data-id");
          if (newId && oldId && newId !== oldId) {
            if (expandedModelIds.has(oldId)) {
              expandedModelIds.delete(oldId);
              expandedModelIds.add(newId);
            }
            row.setAttribute("data-id", newId);
          }
          if (idSpan) idSpan.textContent = newId;
          scheduleLiveInputSync("Updated model ID in picker.");
        };
        idInp.addEventListener("input", onIdChange);
        idInp.addEventListener("change", onIdChange);
      }

      const ctxInp = row.querySelector(".cm-context-win");
      const compactInp = row.querySelector(".cm-compact-lim");
      const summarySpan = row.querySelector(".master-row-summary");
      const updateRowSublineLive = () => {
        if (!summarySpan) return;
        const cVal = Number(ctxInp?.value) || 272000;
        const mVal = Number(compactInp?.value) || Math.round(cVal * 0.9);
        const behavesVal = row.querySelector(".cm-behaves")?.value || "claude-opus-5-5";
        const hObj = BEHAVES_AS_OPTIONS.find(o => o.id === behavesVal) || BEHAVES_AS_OPTIONS[0];
        const lvls = Array.from(row.querySelectorAll(".cm-effort-lvl.on")).map(el => el.getAttribute("data-lvl")).filter(Boolean);
        const effSum = lvls.length === 0
          ? "No reasoning"
          : (lvls.length === ALL_EFFORT_LEVELS.length ? "Low–Max" : lvls.map(l => EFFORT_LABELS[l] || l).join("/"));
        summarySpan.textContent = ` · Context: ${formatTokenShort(cVal)} (Compact: ${formatTokenShort(mVal)}) · Reasoning: ${effSum} · Harness: ${hObj.label}`;
      };

      if (ctxInp) {
        const onCtxChange = () => {
          const cVal = Number(ctxInp.value) || 0;
          if (cVal > 0 && compactInp) {
            compactInp.value = String(cVal === 372000 ? 353400 : Math.round(cVal * 0.9));
          }
          updateRowSublineLive();
          scheduleLiveInputSync("Updated context window and auto-compact token limit.");
        };
        ctxInp.addEventListener("input", onCtxChange);
        ctxInp.addEventListener("change", onCtxChange);
      }

      if (compactInp) {
        const onCompactChange = () => {
          updateRowSublineLive();
          scheduleLiveInputSync("Updated auto-compact token limit.");
        };
        compactInp.addEventListener("input", onCompactChange);
        compactInp.addEventListener("change", onCompactChange);
      }

      row.querySelectorAll(".cm-ctx-preset").forEach(chip => {
        chip.addEventListener("click", async () => {
          const pCtx = Number(chip.getAttribute("data-ctx")) || 272000;
          const pCompact = Number(chip.getAttribute("data-compact")) || Math.round(pCtx * 0.9);
          if (ctxInp) ctxInp.value = String(pCtx);
          if (compactInp) compactInp.value = String(pCompact);
          updateRowSublineLive();
          await persistAndApplyLive(collectCatalogState(), `Set token preset: ${formatTokenShort(pCtx)} context / ${formatTokenShort(pCompact)} auto-compact.`, true);
        });
      });
    });

    host.querySelectorAll(".cm-behaves").forEach(sel => {
      sel.addEventListener("change", async () => {
        await persistAndApplyLive(collectCatalogState(), "Updated Claude harness behavior.", true);
      });
    });

    host.querySelectorAll(".cm-effort-none").forEach(chip => {
      chip.addEventListener("click", async () => {
        const row = chip.closest(".lnc-master-row");
        if (!row) return;
        row.querySelectorAll(".cm-effort-lvl").forEach(c => c.classList.remove("on"));
        chip.classList.add("on");
        await persistAndApplyLive(collectCatalogState(), "Updated reasoning levels in picker.", true);
      });
    });

    host.querySelectorAll(".cm-effort-lvl").forEach(chip => {
      chip.addEventListener("click", async () => {
        const row = chip.closest(".lnc-master-row");
        if (!row) return;
        chip.classList.toggle("on");
        const anyOn = row.querySelectorAll(".cm-effort-lvl.on").length > 0;
        row.querySelector(".cm-effort-none")?.classList.toggle("on", !anyOn);
        await persistAndApplyLive(collectCatalogState(), "Updated reasoning levels in picker.", true);
      });
    });

    // Quick preset buttons
    host.querySelector("#lnc-uni-preset-custom-first")?.addEventListener("click", async () => {
      const next = collectCatalogState();
      next.customModelsFirst = true;
      next.unifiedModelOrder = [...next.customModels.map(c => c.id), ...next.nativeModelOrder];
      await persistAndApplyLive(next, "Grouped custom provider models before built-in Claude models.", true);
    });

    host.querySelector("#lnc-uni-preset-builtin-first")?.addEventListener("click", async () => {
      const next = collectCatalogState();
      next.customModelsFirst = false;
      next.unifiedModelOrder = [...next.nativeModelOrder, ...next.customModels.map(c => c.id)];
      await persistAndApplyLive(next, "Grouped built-in Claude models before custom provider models.", true);
    });

    host.querySelector("#lnc-keep-only-first")?.addEventListener("click", async () => {
      const next = collectCatalogState();
      let keptOne = false;
      for (const bm of orderedBuiltinModels) {
        if (!keptOne && next.nativeModelPlacement[bm.id] !== "hidden") {
          next.nativeModelPlacement[bm.id] = "main";
          keptOne = true;
        } else {
          next.nativeModelPlacement[bm.id] = "hidden";
        }
      }
      if (!keptOne && orderedBuiltinModels[0]) {
        next.nativeModelPlacement[orderedBuiltinModels[0].id] = "main";
      }
      await persistAndApplyLive(next, "Hid all built-in Claude models except 1.", true);
    });

    host.querySelector("#lnc-restore-all-builtin")?.addEventListener("click", async () => {
      const next = collectCatalogState();
      for (const bm of builtinModels) {
        next.nativeModelPlacement[bm.id] = bm.defaultPlacement;
      }
      next.nativeModelOrder = builtinModels.map(b => b.id);
      await persistAndApplyLive(next, "Restored default built-in Claude models.", true);
    });

    host.querySelector("#lnc-cat-add-custom")?.addEventListener("click", async () => {
      const next = collectCatalogState();
      let newId = "custom/new-model";
      let suffix = 1;
      while (next.customModels.some(x => x.id === newId)) {
        suffix++;
        newId = `custom/new-model-${suffix}`;
      }
      next.customModels.unshift({
        id: newId,
        name: "New Custom Model",
        providerId: providers[0]?.id || "cpa-main",
        providerName: providers[0]?.name || "CPA Gateway",
        placement: "main",
        behavesAs: "claude-opus-5-5",
        contextWindow: 272000,
        autoCompactLimit: 244800,
        reasoningType: "effort",
        effortLevels: ["low", "medium", "high", "xhigh", "max"],
        defaultEffort: "medium",
        sourceNote: "All levels enabled",
        enabled: true
      });
      next.unifiedModelOrder = [newId, ...next.unifiedModelOrder.filter(x => x !== newId)];
      expandedModelIds.add(newId);
      await persistAndApplyLive(next, "Added new custom model at #1 and expanded configuration.", true);
    });

    host.querySelectorAll(".cm-remove").forEach(btn => {
      btn.addEventListener("click", async () => {
        const rmId = btn.getAttribute("data-id");
        const next = collectCatalogState();
        next.customModels = next.customModels.filter(x => x.id !== rmId);
        next.unifiedModelOrder = next.unifiedModelOrder.filter(x => x !== rmId);
        expandedModelIds.delete(rmId);
        await persistAndApplyLive(next, `Removed "${rmId}" from picker.`, true);
      });
    });

    host.querySelectorAll(".cm-test").forEach(btn => {
      btn.addEventListener("click", async () => {
        const row = btn.closest(".lnc-master-row");
        const modelId = row?.querySelector(".cm-id")?.value?.trim() || btn.getAttribute("data-id");
        const next = collectCatalogState();
        await persistAndApplyLive(next, `Testing ${modelId} via CPA Gateway...`, false);
        const r = await ipcInvoke("testModel", { model: modelId });
        const liveBar = host.querySelector("#lnc-live-gateway-bar");
        if (liveBar && window.__lncRenderGatewayBarHtml) {
          const st = await ipcInvoke("getState");
          if (st) {
            stateCache = st;
            liveBar.innerHTML = window.__lncRenderGatewayBarHtml(st.logs || []);
          }
        }
        showMsg(
          r.ok
            ? `[${modelId}] 200 OK via ${r.providerName} (${r.latencyMs}ms): ${r.reply}`
            : `[${modelId}] HTTP ${r.status}: ${r.reply}`
        );
      });
    });

    const bindRepoAddButtons = (container) => {
      container.querySelectorAll(".cat-add-btn").forEach(btn => {
        btn.addEventListener("click", async () => {
          const id = btn.getAttribute("data-id");
          const place = btn.getAttribute("data-place") || "main";
          const catItem = catalogModels.find(m => m.id === id) || { id };
          const ctxSpec = inferContextAndCompactFromSpec(catItem);
          const next = collectCatalogState();
          if (!next.customModels.some(x => x.id === id)) {
            next.customModels.push({
              id,
              name: id,
              providerId: catItem.providerId || "cpa-main",
              providerName: catItem.providerName || "CPA Gateway",
              placement: place,
              behavesAs: "claude-opus-5-5",
              contextWindow: Number(catItem.contextWindow) > 0 ? Number(catItem.contextWindow) : ctxSpec.contextWindow,
              autoCompactLimit: Number(catItem.autoCompactLimit) > 0 ? Number(catItem.autoCompactLimit) : ctxSpec.autoCompactLimit,
              reasoningType: catItem.reasoningType || "effort",
              effortLevels: Array.isArray(catItem.effortLevels) && catItem.effortLevels.length > 0 ? catItem.effortLevels : ["low", "medium", "high", "xhigh", "max"],
              defaultEffort: catItem.defaultEffort || "medium",
              sourceNote: catItem.sourceNote || "From provider catalog",
              enabled: true
            });
            if (!next.unifiedModelOrder.includes(id)) {
              next.unifiedModelOrder.push(id);
            }
            expandedModelIds.add(id);
            await persistAndApplyLive(next, `Added "${id}" to ${place === "overflow" ? "More models" : "Main List"} (click Configure ▾ to rename).`, true);
          }
        });
      });
    };
    bindRepoAddButtons(host);

    host.querySelector("#lnc-cat-prov-filter")?.addEventListener("change", (e) => {
      catalogProviderFilter = e.target.value || "all";
      renderModelCatalogTab(host, Object.assign({}, cfg, collectCatalogState()), builtinModels);
    });

    const searchInp = host.querySelector("#lnc-cat-search");
    if (searchInp) {
      searchInp.addEventListener("input", () => {
        catalogSearch = searchInp.value || "";
        const grid = host.querySelector("#lnc-cat-repo-grid");
        if (!grid) return;
        const matches = catalogModels.filter(m => {
          if (catalogProviderFilter !== "all" && m.providerId !== catalogProviderFilter) return false;
          if (catalogSearch && !String(m.id).toLowerCase().includes(catalogSearch.toLowerCase()) && !String(m.owned_by || "").toLowerCase().includes(catalogSearch.toLowerCase())) {
            return false;
          }
          return true;
        });
        grid.innerHTML = renderCatalogRowsHtml(matches, customModels);
        bindRepoAddButtons(grid);
      });
    }

    host.querySelector("#lnc-cat-save")?.addEventListener("click", async () => {
      const next = collectCatalogState();
      await persistAndApplyLive(next, "Saved and applied to Claude's model selector immediately.", true);
    });
  }

  function injectCustomSettingsTabs() {
    ensureStyles();
    // Always remove legacy inline settings banner if present
    document.getElementById("lnc-inline-settings-banner")?.remove();

    const layout = findSettingsLayout();
    if (!layout || !layout.anchorBtn || !layout.anchorBtn.parentElement) return;

    const navRoot = layout.navContainer || layout.anchorBtn.parentElement;
    if (!navRoot.querySelector(".lnc-sidebar-tab")) {
      const tabProviders = document.createElement("button");
      tabProviders.type = "button";
      tabProviders.className = "lnc-sidebar-tab";
      tabProviders.setAttribute("data-lnc-tab", "providers");
      tabProviders.innerHTML = `
        <span style="display:flex;align-items:center;gap:8px;min-width:0;overflow:hidden;">
          <span class="lnc-sidebar-icon">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
              <rect x="2" y="3" width="20" height="7" rx="2"></rect>
              <rect x="2" y="14" width="20" height="7" rx="2"></rect>
              <circle cx="6" cy="6.5" r="1"></circle>
              <circle cx="6" cy="17.5" r="1"></circle>
            </svg>
          </span>
          <span style="overflow:hidden;text-overflow:ellipsis;">LLM Providers</span>
        </span>
        <span class="lnc-c-badge" title="Custom Patched Setting">C</span>
      `;
      tabProviders.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        (window.__lncSwitchCustomSettingsTab || switchCustomTab)("providers");
      });

      const tabCatalog = document.createElement("button");
      tabCatalog.type = "button";
      tabCatalog.className = "lnc-sidebar-tab";
      tabCatalog.setAttribute("data-lnc-tab", "catalog");
      tabCatalog.innerHTML = `
        <span style="display:flex;align-items:center;gap:8px;min-width:0;overflow:hidden;">
          <span class="lnc-sidebar-icon">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
              <line x1="4" y1="6" x2="20" y2="6"></line>
              <line x1="4" y1="12" x2="20" y2="12"></line>
              <line x1="4" y1="18" x2="20" y2="18"></line>
              <circle cx="9" cy="6" r="2"></circle>
              <circle cx="15" cy="12" r="2"></circle>
              <circle cx="10" cy="18" r="2"></circle>
            </svg>
          </span>
          <span style="overflow:hidden;text-overflow:ellipsis;">Model Catalog</span>
        </span>
        <span class="lnc-c-badge" title="Custom Patched Setting">C</span>
      `;
      tabCatalog.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        (window.__lncSwitchCustomSettingsTab || switchCustomTab)("catalog");
      });

      layout.anchorBtn.insertAdjacentElement("afterend", tabProviders);
      tabProviders.insertAdjacentElement("afterend", tabCatalog);
    }

    if (layout.navContainer && !layout.navContainer.__lncNativeClickBound) {
      layout.navContainer.__lncNativeClickBound = true;
      layout.navContainer.addEventListener("click", (e) => {
        const clickedCustom = e.target?.closest?.(".lnc-sidebar-tab");
        if (!clickedCustom && activeCustomTab) {
          restoreNativePane();
        }
      });
    }
  }

  async function boot() {
    if (window.__lncSettingsUiBootedV21) return;
    const wasBootedEarlier = !!window.__lncSettingsUiBooted;
    window.__lncSettingsUiBootedV21 = true;
    window.__lncSettingsUiBootedV19 = true;
    window.__lncSettingsUiBooted = true;
    ensureStyles();
    if (wasBootedEarlier) {
      document.querySelectorAll('.lnc-sidebar-tab[data-lnc-tab="providers"], .lnc-sidebar-tab[data-lnc-tab="catalog"]').forEach(btn => {
        const slug = btn.getAttribute("data-lnc-tab");
        const clone = btn.cloneNode(true);
        clone.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          (window.__lncSwitchCustomSettingsTab || switchCustomTab)(slug);
        });
        btn.replaceWith(clone);
      });
      injectCustomSettingsTabs();
      return;
    }
    installMainWorldFetchHook();
    ensureLocalSessionsModelGuard();
    if (window.__lncInitialState && window.__lncInitialState.config) {
      stateCache = window.__lncInitialState;
      publishConfigToDom(stateCache.config);
    } else {
      try {
        stateCache = await ipcInvoke("getState");
        if (stateCache?.config) {
          publishConfigToDom(stateCache.config);
        }
      } catch (_e) {}
    }

    if (stateCache?.agentInfo) {
      if (Array.isArray(stateCache.agentInfo.agents) && stateCache.agentInfo.agents.length > 0) {
        cachedCustomAgents = stateCache.agentInfo.agents;
      }
      if (stateCache.agentInfo.sessionAgents && typeof stateCache.agentInfo.sessionAgents === "object") {
        Object.assign(sessionAgentsMap, stateCache.agentInfo.sessionAgents);
      }
    }

    injectCustomSettingsTabs();
    try { syncTopBarAgentRolePlay(); } catch (_e) {}
    if (stateCache?.config) {
      syncLiveModelSelectorCatalog(stateCache.config, false);
    }
    const obs = new MutationObserver(() => {
      ensureLocalSessionsModelGuard();
      injectCustomSettingsTabs();
      try { syncTopBarAgentRolePlay(); } catch (_e) {}
    });
    const rootNode = document.documentElement || document.body;
    if (rootNode) {
      obs.observe(rootNode, { childList: true, subtree: true });
    }
    setInterval(() => {
      ensureLocalSessionsModelGuard();
      injectCustomSettingsTabs();
      try { syncTopBarAgentRolePlay(); } catch (_e) {}
      const latestCfg = getConfigFromDom() || stateCache?.config;
      if (latestCfg) {
        syncLiveModelSelectorCatalog(latestCfg, false);
      }
    }, 600);
  }

  if (document.readyState === "loading") {
    window.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();

