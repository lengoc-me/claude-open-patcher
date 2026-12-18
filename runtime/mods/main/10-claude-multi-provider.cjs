/*lnc-cpa-main-v20*/
;(function(){
  try {
    const http = require("http");
    const https = require("https");
    const fs = require("fs");
    const path = require("path");
    const os = require("os");
    const electron = require("electron");

    const PORT = 18319;
    const HOST = "127.0.0.1";
    globalThis.__CLAUDE_BUILTIN_CPA_URL = `http://${HOST}:${PORT}`;

    const homeDir = os.homedir();
    const claudeDir = path.join(homeDir, ".claude");
    const harnessConfigPath = path.join(claudeDir, "cpa-harness.json");
    const claudeSettingsPath = path.join(claudeDir, "settings.json");
    const catalogCacheDir = path.join(claudeDir, "cache", "model-catalog");
    const liveSubSnapshotPath = path.join(claudeDir, "live_upstream_sub_models.json");
    const lncRouterConfigPath = "D:\\projects\\lnc-router\\router-config.json";
    const NEW_BADGE_TTL_MS = 72 * 3600 * 1000;

    // Sync claude-code-sessions between Store Claude-Data and Roaming\Claude so projects/sessions are always shared
    function syncStoreSessions() {
      try {
        const localAppData = process.env.LOCALAPPDATA || path.join(homeDir, "AppData", "Local");
        const appData = process.env.APPDATA || path.join(homeDir, "AppData", "Roaming");
        const storeRoot = path.join(localAppData, "Claude-Data", "claude_pzs8sxrjxfjjc");
        const roamingRoot = path.join(appData, "Claude");
        if (!fs.existsSync(storeRoot) || !fs.existsSync(roamingRoot)) return;

        for (const sub of ["claude-code-sessions", "local-agent-mode-sessions"]) {
          const srcDir = path.join(storeRoot, sub);
          const dstDir = path.join(roamingRoot, sub);
          if (!fs.existsSync(srcDir)) continue;
          const copyRecursive = (s, d) => {
            const st = fs.statSync(s);
            if (st.isDirectory()) {
              if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
              for (const item of fs.readdirSync(s)) {
                copyRecursive(path.join(s, item), path.join(d, item));
              }
            } else {
              if (!fs.existsSync(d) || fs.statSync(s).mtimeMs > fs.statSync(d).mtimeMs) {
                fs.copyFileSync(s, d);
              }
            }
          };
          copyRecursive(srcDir, dstDir);
        }
      } catch (_e) {}
    }
    syncStoreSessions();

    const BUILTIN_CLAUDE_MODELS = [
      { id: "claude-opus-5-5", name: "Opus 5.5", defaultPlacement: "main" },
      { id: "claude-sonnet-5-5", name: "Sonnet 5.5", defaultPlacement: "main" },
      { id: "claude-fable-5-1", name: "Fable 5.1", defaultPlacement: "main" },
      { id: "claude-haiku-5-5", name: "Haiku 5.5", defaultPlacement: "main" },
      { id: "claude-haiku-4-5-20251001", name: "Haiku 4.5", defaultPlacement: "overflow" },
      { id: "claude-sonnet-4-6", name: "Sonnet 4.6", defaultPlacement: "overflow" },
      { id: "claude-opus-4-6", name: "Opus 4.6", defaultPlacement: "overflow" },
      { id: "claude-sonnet-5", name: "Sonnet 5", defaultPlacement: "overflow" },
      { id: "claude-opus-5", name: "Opus 5", defaultPlacement: "overflow" },
      { id: "claude-fable-5", name: "Fable 5", defaultPlacement: "overflow" },
      { id: "claude-opus-4-8", name: "Opus 4.8", defaultPlacement: "overflow" },
      { id: "claude-opus-4-7", name: "Opus 4.7", defaultPlacement: "overflow" }
    ];

    function formatClaudeBuiltinName(rawId, rawName) {
      const n = String(rawName || "").trim();
      if (n && n !== rawId) return n;
      const found = BUILTIN_CLAUDE_MODELS.find(b => b.id === rawId);
      if (found) return found.name;
      return String(rawId || "")
        .replace(/^claude-/i, "")
        .replace(/-(\d+)-(\d+)(?=-|$)/g, " $1.$2")
        .replace(/-\d{8}$/, "")
        .split(/[-_]+/)
        .filter(Boolean)
        .map(w => w.charAt(0).toUpperCase() + w.slice(1))
        .join(" ");
    }

    function inferDefaultClaudeSubPlacement(rawModel, idx = 0) {
      if (!rawModel) return "overflow";
      if (rawModel.section === "overflow") return "overflow";
      if (rawModel.section === "main" || rawModel.quick_select === true) return "main";
      if (rawModel.defaultPlacement === "main" || rawModel.defaultPlacement === "overflow" || rawModel.defaultPlacement === "hidden") {
        return rawModel.defaultPlacement;
      }
      const id = String(rawModel.id || "").toLowerCase();
      if (/-\d{8}$/.test(id) || /claude-(opus|sonnet|haiku)-4/i.test(id)) return "overflow";
      return idx < 4 ? "main" : "overflow";
    }

    function readLiveClaudeSubSnapshot() {
      try {
        if (fs.existsSync(liveSubSnapshotPath)) {
          const snap = JSON.parse(fs.readFileSync(liveSubSnapshotPath, "utf8"));
          if (snap && Array.isArray(snap.models) && snap.models.length > 0) {
            return snap.models.filter(m => m && typeof m.id === "string" && m.id.trim());
          }
        }
      } catch (_e) {}
      // Check unmutated upstream backup inside catalogCacheDir if present
      try {
        if (fs.existsSync(catalogCacheDir)) {
          const files = fs.readdirSync(catalogCacheDir).filter(f => f.endsWith("-ccd.json") || f === "published.json");
          for (const file of files) {
            const raw = JSON.parse(fs.readFileSync(path.join(catalogCacheDir, file), "utf8"));
            const orig = Array.isArray(raw?._lncUpstreamOrigModels) ? raw._lncUpstreamOrigModels : null;
            if (orig && orig.length > 0) {
              const mapped = orig
                .filter(m => m && m.id && !m._claudePatchedCpa)
                .map((m, i) => ({
                  id: String(m.id).trim(),
                  name: formatClaudeBuiltinName(m.id, m.short_name || m.name),
                  defaultPlacement: inferDefaultClaudeSubPlacement(m, i),
                  contextWindow: Number(m.context_window || m.runtime?.max_input_tokens || 0) || undefined
                }));
              if (mapped.length > 0) return mapped;
            }
          }
        }
      } catch (_e2) {}
      return BUILTIN_CLAUDE_MODELS.map(b => ({ ...b }));
    }

    function writeLiveClaudeSubSnapshot(rawModelsList, sourceTag = "claude-live-api") {
      if (!Array.isArray(rawModelsList) || rawModelsList.length === 0) return null;
      const seen = new Set();
      const normalized = [];
      for (let i = 0; i < rawModelsList.length; i++) {
        const m = rawModelsList[i];
        if (!m || m._claudePatchedCpa || m._lncPinned) continue;
        const id = String(m.id || "").trim();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        normalized.push({
          id,
          name: formatClaudeBuiltinName(id, m.short_name || m.name),
          defaultPlacement: inferDefaultClaudeSubPlacement(m, normalized.length),
          contextWindow: Number(m.contextWindow || m.context_window || m.runtime?.max_input_tokens || 0) || undefined
        });
      }
      if (normalized.length === 0) return null;
      try {
        fs.mkdirSync(claudeDir, { recursive: true });
        fs.writeFileSync(
          liveSubSnapshotPath,
          JSON.stringify({ source: sourceTag, updatedAt: new Date().toISOString(), models: normalized }, null, 2),
          "utf8"
        );
      } catch (_e) {}
      return normalized;
    }

    function buildBuiltinModelsForClient(cfg, baseList) {
      const list = Array.isArray(baseList) && baseList.length > 0 ? baseList : readLiveClaudeSubSnapshot();
      const now = Date.now();
      const seenMap = (cfg && cfg.subModelSeenAt) || {};
      const ackMap = (cfg && cfg.subModelAcked) || {};
      return list.map(bm => {
        const seenAt = Number(seenMap[bm.id] || 0);
        const isNew = Boolean(seenAt > 0 && now - seenAt <= NEW_BADGE_TTL_MS && !ackMap[bm.id]);
        return {
          ...bm,
          isNew,
          firstSeenAt: seenAt || undefined
        };
      });
    }

    // Detect reasoning / effort levels from the provider source model metadata & ID
    function inferSourceReasoningSpec(rawModelObj) {
      const m = typeof rawModelObj === "string" ? { id: rawModelObj } : (rawModelObj || {});

      // 1. If the provider's /v1/models explicitly disables reasoning
      if (m.reasoning === false || m.supports_reasoning === false || m.reasoning_type === "none") {
        return {
          reasoningType: "none",
          effortLevels: [],
          defaultEffort: "medium",
          sourceNote: "Disabled by provider API metadata"
        };
      }

      // 2. If the provider's /v1/models explicitly returns effort_levels / reasoning_efforts / supported_effort_levels
      const explicitLevels = m.effort_levels || m.reasoning_efforts || m.supported_effort_levels || m.capabilities?.effort_levels;
      if (Array.isArray(explicitLevels) && explicitLevels.length > 0) {
        const clean = explicitLevels.map(x => String(x).toLowerCase());
        return {
          reasoningType: "effort",
          effortLevels: clean,
          defaultEffort: m.default_effort || (clean.includes("medium") ? "medium" : clean[0]),
          sourceNote: "From provider API metadata"
        };
      }

      // 3. When the provider's /v1/models does not specify effort levels explicitly, enable all 5 levels by default so the user can toggle off any unneeded level
      return {
        reasoningType: "effort",
        effortLevels: ["low", "medium", "high", "xhigh", "max"],
        defaultEffort: "medium",
        sourceNote: "All levels enabled (uncheck any level you don't need)"
      };
    }

    // Infer default Context Window and Auto-Compact Token Limit from CPA / provider metadata or model ID
    function inferContextAndCompactSpec(rawModelObj) {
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

    function loadLncRouterSeed() {
      let existingKey = "";
      let existingUrl = "http://127.0.0.1:8317/";
      try {
        if (fs.existsSync(harnessConfigPath)) {
          const prev = JSON.parse(fs.readFileSync(harnessConfigPath, "utf8"));
          if (prev.cpaApiKey) existingKey = prev.cpaApiKey;
          if (prev.cpaBaseUrl) existingUrl = prev.cpaBaseUrl;
        }
      } catch (_e) {}
      try {
        if (!existingKey && fs.existsSync(lncRouterConfigPath)) {
          const raw = JSON.parse(fs.readFileSync(lncRouterConfigPath, "utf8"));
          if (raw.cpaApiKey) existingKey = raw.cpaApiKey;
          if (raw.cpaBaseUrl) existingUrl = raw.cpaBaseUrl;
        }
      } catch (_e) {}
      return { cpaBaseUrl: existingUrl, cpaApiKey: existingKey };
    }

    function reconcileClaudeSubLifecycle(cfg, activeBuiltinsInput, isInitialSeed = false) {
      const activeBuiltins = Array.isArray(activeBuiltinsInput) && activeBuiltinsInput.length > 0
        ? activeBuiltinsInput
        : readLiveClaudeSubSnapshot();
      const activeIds = new Set(activeBuiltins.map(b => b && b.id).filter(Boolean));
      const now = Date.now();
      const placementMap = Object.assign({}, cfg.nativeModelPlacement || {});
      const retiredSubPrefs = Object.assign({}, cfg.retiredSubPrefs || {});
      const subModelSeenAt = Object.assign({}, cfg.subModelSeenAt || {});
      const subModelAcked = Object.assign({}, cfg.subModelAcked || {});
      const hadPriorBaseline = Object.keys(placementMap).length > 0 || Object.keys(subModelSeenAt).length > 0;

      // 1. Prune retired upstream subscription models
      for (const oldId of Object.keys(placementMap)) {
        if (!activeIds.has(oldId)) {
          retiredSubPrefs[oldId] = { placement: placementMap[oldId], retiredAt: now };
          delete placementMap[oldId];
        }
      }

      // 2. Auto-discover new upstream subscription models & assign smart tier default
      const newSubIds = new Set();
      for (const bm of activeBuiltins) {
        if (!bm || !bm.id) continue;
        if (!Object.prototype.hasOwnProperty.call(placementMap, bm.id)) {
          if (retiredSubPrefs[bm.id] && retiredSubPrefs[bm.id].placement) {
            placementMap[bm.id] = retiredSubPrefs[bm.id].placement;
            delete retiredSubPrefs[bm.id];
          } else {
            placementMap[bm.id] = bm.defaultPlacement || "main";
          }
          if (hadPriorBaseline && !isInitialSeed) {
            if (!subModelSeenAt[bm.id]) subModelSeenAt[bm.id] = now;
            newSubIds.add(bm.id);
          } else {
            subModelSeenAt[bm.id] = now - NEW_BADGE_TTL_MS - 1000;
          }
        } else if (!subModelSeenAt[bm.id]) {
          subModelSeenAt[bm.id] = now - NEW_BADGE_TTL_MS - 1000;
        }
      }

      // 3. Reconcile nativeModelOrder & unifiedModelOrder without dead Sub IDs
      const prevNativeOrder = Array.isArray(cfg.nativeModelOrder) ? cfg.nativeModelOrder.filter(id => activeIds.has(id)) : [];
      const seenNat = new Set(prevNativeOrder);
      const addedNativeIds = activeBuiltins.map(b => b.id).filter(id => id && !seenNat.has(id));
      const nextNativeOrder = [...addedNativeIds, ...prevNativeOrder];

      const customIds = (cfg.customModels || []).map(c => c && c.id).filter(Boolean);
      const validIds = new Set([...customIds, ...activeIds]);
      const customFirst = cfg.customModelsFirst !== false;
      const existingUni = (Array.isArray(cfg.unifiedModelOrder) ? cfg.unifiedModelOrder : []).filter(id => id && validIds.has(id));
      const seenUni = new Set();
      const outUni = [];
      for (const id of existingUni) {
        if (!seenUni.has(id)) {
          seenUni.add(id);
          outUni.push(id);
        }
      }

      const unseenSubs = nextNativeOrder.filter(id => !seenUni.has(id));
      if (unseenSubs.length > 0) {
        for (const id of unseenSubs) seenUni.add(id);
        if (!customFirst) {
          outUni.unshift(...unseenSubs);
        } else {
          const firstSubIdx = outUni.findIndex(id => activeIds.has(id) && !customIds.includes(id));
          if (firstSubIdx !== -1 && unseenSubs.some(id => newSubIds.has(id))) {
            outUni.splice(firstSubIdx, 0, ...unseenSubs);
          } else {
            outUni.push(...unseenSubs);
          }
        }
      }
      for (const cid of customIds) {
        if (!seenUni.has(cid)) {
          seenUni.add(cid);
          if (customFirst) {
            const firstSubIdx = outUni.findIndex(id => activeIds.has(id) && !customIds.includes(id));
            if (firstSubIdx !== -1) outUni.splice(firstSubIdx, 0, cid);
            else outUni.push(cid);
          } else {
            outUni.push(cid);
          }
        }
      }

      cfg.nativeModelPlacement = placementMap;
      cfg.nativeModelOrder = nextNativeOrder;
      cfg.retiredSubPrefs = retiredSubPrefs;
      cfg.subModelSeenAt = subModelSeenAt;
      cfg.subModelAcked = subModelAcked;
      cfg.unifiedModelOrder = outUni;
      return cfg;
    }

    function normalizeUnifiedModelOrder(cfg) {
      reconcileClaudeSubLifecycle(cfg, readLiveClaudeSubSnapshot(), false);
      return cfg.unifiedModelOrder;
    }

    function loadHarnessConfig() {
      const seed = loadLncRouterSeed();
      const defaultNativeVisibility = {};
      for (const bm of BUILTIN_CLAUDE_MODELS) {
        defaultNativeVisibility[bm.id] = bm.defaultPlacement; // "main" | "overflow" | "hidden"
      }

      const baseCfg = {
        standaloneEnabled: true,
        forwardToLncRouterWhenEnabled: false,
        cpaBaseUrl: seed.cpaBaseUrl,
        cpaApiKey: seed.cpaApiKey,
        defaultBehavesAs: "claude-opus-5-5",
        providers: [
          {
            id: "cpa-main",
            name: "CPA Gateway",
            baseUrl: seed.cpaBaseUrl,
            apiKey: seed.cpaApiKey,
            enabled: true
          }
        ],
        nativeModelPlacement: defaultNativeVisibility,
        nativeModelOrder: BUILTIN_CLAUDE_MODELS.map(b => b.id),
        customModelsFirst: true,
        nativeRoutes: {},
        customModels: [
          {
            id: "devin/swe-2-flash",
            name: "devin/swe-2-flash",
            providerId: "cpa-main",
            providerName: "CPA Gateway",
            placement: "main",
            behavesAs: "claude-opus-5-5",
            contextWindow: 200000,
            autoCompactLimit: 180000,
            reasoningType: "effort",
            effortLevels: ["low", "medium", "high", "xhigh", "max"],
            defaultEffort: "medium",
            sourceNote: "All levels enabled (uncheck any level you don't need)",
            enabled: true
          },
          {
            id: "devin/claude-sonnet-5-5",
            name: "devin/claude-sonnet-5-5",
            providerId: "cpa-main",
            providerName: "CPA Gateway",
            placement: "main",
            behavesAs: "claude-sonnet-5-5",
            contextWindow: 1000000,
            autoCompactLimit: 900000,
            reasoningType: "effort",
            effortLevels: ["low", "medium", "high", "xhigh", "max"],
            defaultEffort: "medium",
            sourceNote: "All levels enabled (uncheck any level you don't need)",
            enabled: true
          }
        ],
        cachedCatalogModels: []
      };
      baseCfg.unifiedModelOrder = normalizeUnifiedModelOrder(baseCfg);

      try {
        if (fs.existsSync(harnessConfigPath)) {
          const saved = JSON.parse(fs.readFileSync(harnessConfigPath, "utf8"));
          const merged = Object.assign({}, baseCfg, saved);
          if (!merged.cpaApiKey && seed.cpaApiKey) merged.cpaApiKey = seed.cpaApiKey;
          if (!merged.cpaBaseUrl && seed.cpaBaseUrl) merged.cpaBaseUrl = seed.cpaBaseUrl;

          if (!Array.isArray(merged.providers) || merged.providers.length === 0) {
            merged.providers = [
              {
                id: "cpa-main",
                name: "CPA Gateway",
                baseUrl: merged.cpaBaseUrl || seed.cpaBaseUrl,
                apiKey: merged.cpaApiKey || seed.cpaApiKey,
                enabled: true
              }
            ];
          } else {
            // Ensure first CPA provider has the seeded key if empty
            if (!merged.providers[0].apiKey && (merged.cpaApiKey || seed.cpaApiKey)) {
              merged.providers[0].apiKey = merged.cpaApiKey || seed.cpaApiKey;
            }
          }

          merged.nativeModelPlacement = Object.assign({}, defaultNativeVisibility, saved.nativeModelPlacement || {});
          if (!Array.isArray(merged.nativeModelOrder) || merged.nativeModelOrder.length === 0) {
            merged.nativeModelOrder = BUILTIN_CLAUDE_MODELS.map(b => b.id);
          }
          if (typeof merged.customModelsFirst !== "boolean") {
            merged.customModelsFirst = true;
          }
          if (!Array.isArray(merged.customModels)) {
            merged.customModels = baseCfg.customModels;
          } else {
            merged.customModels = merged.customModels.map(cm => {
              const spec = inferSourceReasoningSpec(cm);
              const ctxSpec = inferContextAndCompactSpec(cm);
              const obj = Object.assign({
                providerId: "cpa-main",
                providerName: "CPA Gateway",
                placement: cm.placement || "main",
                behavesAs: cm.behavesAs || "claude-opus-5-5",
                contextWindow: Number(cm.contextWindow) > 0 ? Number(cm.contextWindow) : ctxSpec.contextWindow,
                autoCompactLimit: Number(cm.autoCompactLimit) > 0 ? Number(cm.autoCompactLimit) : ctxSpec.autoCompactLimit,
                reasoningType: cm.reasoningType || spec.reasoningType,
                effortLevels: Array.isArray(cm.effortLevels) ? cm.effortLevels : spec.effortLevels,
                defaultEffort: cm.defaultEffort || spec.defaultEffort,
                sourceNote: cm.sourceNote || spec.sourceNote,
                enabled: cm.enabled !== false
              }, cm);
              obj.contextWindow = Number(obj.contextWindow) > 0 ? Number(obj.contextWindow) : ctxSpec.contextWindow;
              obj.autoCompactLimit = Number(obj.autoCompactLimit) > 0 ? Number(obj.autoCompactLimit) : ctxSpec.autoCompactLimit;
              delete obj.description;
              return obj;
            });
          }
          merged.unifiedModelOrder = normalizeUnifiedModelOrder(merged);
          if (Array.isArray(merged.cachedCatalogModels)) {
            merged.cachedCatalogModels = merged.cachedCatalogModels.map(m => {
              const spec = inferSourceReasoningSpec(m);
              const ctxSpec = inferContextAndCompactSpec(m);
              return Object.assign({}, m, spec, ctxSpec, {
                providerId: m.providerId || "cpa-main",
                providerName: m.providerName || "CPA Gateway"
              });
            });
          }
          return merged;
        }
      } catch (_e) {}

      try {
        fs.mkdirSync(claudeDir, { recursive: true });
        fs.writeFileSync(harnessConfigPath, JSON.stringify(baseCfg, null, 2), "utf8");
      } catch (_e) {}
      return baseCfg;
    }

    const recentLogs = [];

    function broadcastStateToRenderers(cfg) {
      try {
        const wcs = (electron && electron.webContents) ? electron.webContents.getAllWebContents() : [];
        const builtinModels = buildBuiltinModelsForClient(cfg, readLiveClaudeSubSnapshot());
        const statePayload = { ok: true, config: cfg, builtinModels, logs: recentLogs };
        for (const wc of wcs) {
          if (!wc || wc.isDestroyed()) continue;
          const url = wc.getURL() || "";
          if (!url.startsWith("https://claude.ai")) continue;
          wc.executeJavaScript(
            `window.__lncApplyExternalState && window.__lncApplyExternalState(${JSON.stringify(statePayload)});`
          ).catch(() => {});
        }
      } catch (_e) {}
    }

    function saveHarnessConfig(nextCfg) {
      const current = loadHarnessConfig();
      const merged = Object.assign({}, current, nextCfg || {});
      merged.unifiedModelOrder = normalizeUnifiedModelOrder(merged);
      if (Array.isArray(merged.providers) && merged.providers.length > 0) {
        const primary = merged.providers.find(p => p && p.enabled !== false) || merged.providers[0];
        if (primary) {
          merged.cpaBaseUrl = primary.baseUrl || merged.cpaBaseUrl;
          merged.cpaApiKey = primary.apiKey || merged.cpaApiKey;
        }
      }
      fs.mkdirSync(claudeDir, { recursive: true });
      fs.writeFileSync(harnessConfigPath, JSON.stringify(merged, null, 2), "utf8");
      syncDiskModelCatalogCache(merged);
      syncClaudeCliSettings(merged);
      notifyLiveLocalSessionsRefresh(merged);
      broadcastStateToRenderers(merged);
      return merged;
    }

    function syncClaudeCliSettings(cfg) {
      try {
        const activeCfg = cfg || loadHarnessConfig();
        if (activeCfg.standaloneEnabled === false) return;
        fs.mkdirSync(claudeDir, { recursive: true });
        let currentSettings = {};
        if (fs.existsSync(claudeSettingsPath)) {
          try {
            currentSettings = JSON.parse(fs.readFileSync(claudeSettingsPath, "utf8")) || {};
          } catch (_e) {
            currentSettings = {};
          }
        }
        const customModels = Array.isArray(activeCfg.customModels) ? activeCfg.customModels : [];
        const catalogModels = Array.isArray(activeCfg.cachedCatalogModels) ? activeCfg.cachedCatalogModels : [];
        const pickerOptions = [];
        const seenModels = new Set();
        const nextModelSettings = Object.assign({}, currentSettings.modelSettings || {});

        for (const cm of customModels) {
          if (!cm || !cm.id || cm.enabled === false) continue;
          const id = String(cm.id).trim();
          if (!id || seenModels.has(id.toLowerCase())) continue;
          seenModels.add(id.toLowerCase());
          const ctxSpec = inferContextAndCompactSpec(cm);
          const ctxWin = Number(cm.contextWindow) > 0 ? Number(cm.contextWindow) : ctxSpec.contextWindow;
          const compactLim = Number(cm.autoCompactLimit) > 0 ? Number(cm.autoCompactLimit) : ctxSpec.autoCompactLimit;
          pickerOptions.push({
            model: id,
            label: String(cm.name || id).trim(),
            behavesAs: String(cm.behavesAs || activeCfg.defaultBehavesAs || "claude-opus-5-5").trim()
          });
          // claude.exe subtracts 33,000 tokens (20k max_output + 13k buffer) from autoCompactWindow to compute autoCompactThreshold
          const cliAutoCompactWin = Math.min(1000000, Math.max(100000, compactLim + 33000));
          nextModelSettings[id] = Object.assign({}, nextModelSettings[id] || {}, {
            autoCompactWindow: cliAutoCompactWin
          });
        }

        for (const cat of catalogModels) {
          if (!cat || !cat.id) continue;
          const id = String(cat.id).trim();
          if (!id || seenModels.has(id.toLowerCase())) continue;
          seenModels.add(id.toLowerCase());
          const ctxSpec = inferContextAndCompactSpec(cat);
          const ctxWin = Number(cat.contextWindow) > 0 ? Number(cat.contextWindow) : ctxSpec.contextWindow;
          const compactLim = Number(cat.autoCompactLimit) > 0 ? Number(cat.autoCompactLimit) : ctxSpec.autoCompactLimit;
          pickerOptions.push({
            model: id,
            label: id,
            behavesAs: String(activeCfg.defaultBehavesAs || "claude-opus-5-5").trim()
          });
          const cliAutoCompactWin = Math.min(1000000, Math.max(100000, compactLim + 33000));
          nextModelSettings[id] = Object.assign({}, nextModelSettings[id] || {}, {
            autoCompactWindow: cliAutoCompactWin
          });
        }

        currentSettings.modelPicker = {
          options: pickerOptions,
          replaceBuiltInOptions: false
        };
        currentSettings.modelSettings = nextModelSettings;
        fs.writeFileSync(claudeSettingsPath, JSON.stringify(currentSettings, null, 2), "utf8");
      } catch (_err) {}
    }

    function resolveModelContextSpecFromConfig(modelId, cfgInput) {
      const id = String(modelId || "").replace(/\[(1|2)m\]$/i, "").trim();
      if (!id) return null;
      const cfg = cfgInput || loadHarnessConfig();
      const idLower = id.toLowerCase();
      const customMatch = (cfg.customModels || []).find(
        m => m && m.id && String(m.id).trim().toLowerCase() === idLower
      );
      if (customMatch) {
        const spec = inferContextAndCompactSpec(customMatch);
        const ctxWin = Number(customMatch.contextWindow) > 0 ? Number(customMatch.contextWindow) : spec.contextWindow;
        const compactLim = Number(customMatch.autoCompactLimit) > 0 ? Number(customMatch.autoCompactLimit) : spec.autoCompactLimit;
        return { modelId: customMatch.id, contextWindow: ctxWin, autoCompactLimit: compactLim, isCustom: true };
      }
      const catMatch = (cfg.cachedCatalogModels || []).find(
        m => m && m.id && String(m.id).trim().toLowerCase() === idLower
      );
      if (catMatch) {
        const spec = inferContextAndCompactSpec(catMatch);
        const ctxWin = Number(catMatch.contextWindow) > 0 ? Number(catMatch.contextWindow) : spec.contextWindow;
        const compactLim = Number(catMatch.autoCompactLimit) > 0 ? Number(catMatch.autoCompactLimit) : spec.autoCompactLimit;
        return { modelId: catMatch.id, contextWindow: ctxWin, autoCompactLimit: compactLim, isCustom: true };
      }
      const isBuiltin = BUILTIN_CLAUDE_MODELS.some(b => b.id.toLowerCase() === idLower) || /^claude-(opus|sonnet|haiku|fable)-/i.test(idLower);
      if (!isBuiltin) {
        const spec = inferContextAndCompactSpec({ id });
        return { modelId: id, contextWindow: spec.contextWindow, autoCompactLimit: spec.autoCompactLimit, isCustom: true };
      }
      return null;
    }

    globalThis.__lncAdjustContextUsage = function(usage, sessionObj) {
      try {
        if (!usage || typeof usage !== "object") return usage;
        const cfg = loadHarnessConfig();
        if (cfg.standaloneEnabled === false) return usage;
        const activeModel = String((sessionObj && sessionObj.model) || usage.model || "").trim();
        const spec = resolveModelContextSpecFromConfig(activeModel, cfg);
        if (!spec || !(spec.contextWindow > 0)) return usage;

        const ctxWin = Number(spec.contextWindow);
        const compactLim = Number(spec.autoCompactLimit) > 0
          ? Math.min(ctxWin, Number(spec.autoCompactLimit))
          : Math.round(ctxWin * 0.9);
        const bufferTokens = Math.max(0, ctxWin - compactLim);

        const out = Object.assign({}, usage);
        out.model = spec.modelId || activeModel;
        out.maxTokens = ctxWin;
        out.rawMaxTokens = ctxWin;
        out.autoCompactThreshold = compactLim;
        out.autocompactSource = "settings";

        let usedTokens = Number(out.totalTokens) || 0;
        if (Array.isArray(out.categories)) {
          let nonFreeSum = 0;
          const nextCats = out.categories.map(cat => {
            if (!cat || typeof cat !== "object") return cat;
            const c = Object.assign({}, cat);
            if (c.id === "autocompact_buffer" || c.id === "compact_buffer") {
              c.tokens = bufferTokens;
              c.percentageOfTotal = Math.round((bufferTokens / ctxWin) * 100);
            } else if (c.id !== "free_space") {
              if (!c.isDeferred) {
                nonFreeSum += Number(c.tokens) || 0;
              }
              c.percentageOfTotal = Math.round(((Number(c.tokens) || 0) / ctxWin) * 100);
            }
            return c;
          });
          if (!(usedTokens > 0) && nonFreeSum > 0) {
            usedTokens = nonFreeSum;
          }
          const freeTokens = Math.max(0, ctxWin - usedTokens - bufferTokens);
          for (const c of nextCats) {
            if (c && c.id === "free_space") {
              c.tokens = freeTokens;
              c.percentageOfTotal = Math.round((freeTokens / ctxWin) * 100);
            }
          }
          out.categories = nextCats;
        }
        out.totalTokens = usedTokens;
        out.percentage = Math.min(100, Math.max(0, Math.round((usedTokens / ctxWin) * 100)));
        return out;
      } catch (_e) {
        return usage;
      }
    };

    function ensureMainSessionModelGuard() {
      try {
        const lsm = globalThis.__lncLocalSessionManager;
        if (!lsm) return;
        const sms = lsm.sessionModelSettings;
        if (sms && typeof sms.setModel === "function" && !sms.setModel.__lncMainGuardV19) {
          const origSmsSetModel = sms.setModel.bind(sms);
          const guardedSmsSetModel = async function(sessionId, model) {
            const cleanReq = String(model || "").replace(/\[(1|2)m\]$/i, "").trim();
            const sess = (typeof lsm.getSession === "function" ? lsm.getSession(sessionId) : null) ||
                         (lsm.sessions && typeof lsm.sessions.get === "function" ? lsm.sessions.get(sessionId) : null);
            const curMod = String(sess?.model || "").replace(/\[(1|2)m\]$/i, "").trim();
            const isDefaultOpusReset = (cleanReq === "claude-opus-5-5" || cleanReq === "default");
            const hasCustomModel = curMod && curMod !== "claude-opus-5-5" && curMod !== "default";
            if (isDefaultOpusReset && hasCustomModel) {
              let userAllowed = Date.now() <= (globalThis.__lncAllowModelSwitchUntil || 0);
              if (!userAllowed && electron && electron.webContents) {
                try {
                  const wcs = electron.webContents.getAllWebContents();
                  const targetWc = wcs.find(w => w.getURL().startsWith("https://claude.ai"));
                  if (targetWc) {
                    const rendererUntil = await targetWc.executeJavaScript("Number(window.__lncUserPickingModelUntil || 0)");
                    if (Date.now() <= rendererUntil) userAllowed = true;
                  }
                } catch (_e) {}
              }
              if (!userAllowed) {
                try {
                  if (sess && typeof lsm.emitSessionUpdated === "function") {
                    lsm.emitSessionUpdated(sess);
                  }
                } catch (_e) {}
                return;
              }
            }
            return await origSmsSetModel(sessionId, model);
          };
          guardedSmsSetModel.__lncMainGuardV19 = true;
          sms.setModel = guardedSmsSetModel;
        }
        if (typeof lsm.setModel === "function" && !lsm.setModel.__lncMainGuardV19 && sms && sms.setModel?.__lncMainGuardV19) {
          const guardedLsmSetModel = async function(sessionId, model) {
            return await sms.setModel(sessionId, model);
          };
          guardedLsmSetModel.__lncMainGuardV19 = true;
          lsm.setModel = guardedLsmSetModel;
        }
      } catch (_e) {}
    }

    function notifyLiveLocalSessionsRefresh(cfg) {
      ensureMainSessionModelGuard();
      try {
        const lsm = globalThis.__lncLocalSessionManager;
        if (!lsm || !lsm.sessions) return;
        const activeCfg = cfg || loadHarnessConfig();
        const iter = typeof lsm.sessions.values === "function" ? lsm.sessions.values() : [];
        for (const sess of iter) {
          if (!sess || !sess.sessionId) continue;
          try {
            const spec = resolveModelContextSpecFromConfig(sess.model, activeCfg);
            if (spec && sess.query && typeof sess.query.applyFlagSettings === "function") {
              const cliAutoCompactWin = Math.min(1000000, Math.max(100000, spec.autoCompactLimit + 33000));
              sess.query.applyFlagSettings({ autoCompactWindow: cliAutoCompactWin }).catch(() => {});
            }
            if (typeof lsm.emitSessionUpdated === "function") {
              lsm.emitSessionUpdated(sess);
            }
            if (typeof lsm.emit === "function") {
              lsm.emit("event", {
                type: "session_updated",
                sessionId: sess.sessionId,
                session: Object.assign({}, sess.sessionUpdates?.deps?.format ? lsm.sessionUpdates.deps.format(sess) : { sessionId: sess.sessionId, model: sess.model }, {
                  _lncCtxRefreshAt: Date.now()
                })
              });
            }
          } catch (_inner) {}
        }
      } catch (_e) {}
    }

    const EFFORT_LABELS = {
      low: "Low",
      medium: "Medium",
      high: "High",
      xhigh: "Extra",
      max: "Max"
    };

    function buildThinkingObjectForModel(cm) {
      const rType = cm.reasoningType || "effort";
      const levels = Array.isArray(cm.effortLevels) ? cm.effortLevels.filter(Boolean) : [];
      if (rType === "none" || levels.length === 0) {
        return { type: "none" };
      }
      const defEffort = levels.includes(cm.defaultEffort) ? cm.defaultEffort : (levels.includes("medium") ? "medium" : levels[0]);
      return {
        type: "effort",
        description: cm.sourceNote || "Source reasoning levels supported by this provider model.",
        effort_options: levels.map(lvl => {
          const opt = { id: lvl, name: EFFORT_LABELS[lvl] || lvl };
          if (lvl === defEffort) {
            opt.badge = { message: "Recommended", variant: "neutral" };
          }
          return opt;
        })
      };
    }

    function buildCustomModelEntry(item, templateMap, defaultBehavesAs) {
      const id = String(item.id || "").trim();
      const name = String(item.name || id).trim();
      const placement = item.placement === "overflow" ? "overflow" : "main";
      const behavesAs = String(item.behavesAs || defaultBehavesAs || "claude-opus-5-5").trim();
      const tmpl = (templateMap && templateMap[behavesAs]) || (templateMap && templateMap["claude-opus-5-5"]) || null;
      const thinkingObj = buildThinkingObjectForModel(item);
      const levels = Array.isArray(item.effortLevels) && item.reasoningType !== "none" ? item.effortLevels : [];
      const defEffort = levels.includes(item.defaultEffort) ? item.defaultEffort : (levels[0] || "medium");

      const base = tmpl ? JSON.parse(JSON.stringify(tmpl)) : {
        capabilities: {
          compass: true,
          gsuite_tools: true,
          mm_images: true,
          mm_pdf: true,
          web_search: true
        },
        runtime: {
          max_input_tokens: 1000000,
          max_output_tokens: 128000,
          capabilities: ["compass", "gsuite_tools", "mm_images", "mm_pdf", "web_search"],
          family: "opus"
        }
      };

      base.id = id;
      base.name = name;
      base.short_name = name;
      delete base.description;
      base.section = placement;
      if (placement === "main") {
        base.quick_select = true;
      } else {
        delete base.quick_select;
      }
      base.behaves_as = behavesAs;
      base.thinking = thinkingObj;
      const ctxSpec = inferContextAndCompactSpec(item);
      const ctxWin = Number(item.contextWindow) > 0 ? Number(item.contextWindow) : ctxSpec.contextWindow;
      const compactLim = Number(item.autoCompactLimit) > 0 ? Number(item.autoCompactLimit) : ctxSpec.autoCompactLimit;
      base.context_window = ctxWin;
      base.auto_compact_token_limit = compactLim;
      base.runtime = Object.assign({}, base.runtime || {}, {
        max_input_tokens: ctxWin,
        auto_compact_token_limit: compactLim,
        effort_levels: levels,
        default_effort: defEffort
      });
      delete base.badge;
      delete base.disabled;
      delete base.disabled_reason;
      base._claudePatchedCpa = true;
      base._providerId = item.providerId || "cpa-main";
      return base;
    }

    function applyCatalogRulesToModelsArray(rawModels, cfg) {
      const activeCfg = cfg || loadHarnessConfig();
      if (activeCfg.standaloneEnabled === false) return rawModels;

      const cleanNative = (Array.isArray(rawModels) ? rawModels : []).filter(
        m => m && !m._claudePatchedCpa && !m._lncPinned
      );
      const templateMap = {};
      for (const m of cleanNative) {
        if (m && m.id) templateMap[m.id] = m;
      }

      const nativeOrder = Array.isArray(activeCfg.nativeModelOrder) ? activeCfg.nativeModelOrder : [];
      const sortedNative = cleanNative.slice().sort((a, b) => {
        const ia = nativeOrder.indexOf(a?.id);
        const ib = nativeOrder.indexOf(b?.id);
        return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
      });

      const placementMap = activeCfg.nativeModelPlacement || {};
      const nativeModelsOut = [];

      // 1. Filter & place built-in Claude models in configured order
      for (const m of sortedNative) {
        if (!m || !m.id) continue;
        const clone = JSON.parse(JSON.stringify(m));
        if (clone.badge && clone.badge.message === "Requires usage credits") {
          delete clone.badge;
        }
        const rule = placementMap[clone.id];
        if (rule === "hidden") {
          continue;
        }
        if (rule === "main") {
          clone.section = "main";
          clone.quick_select = true;
        } else if (rule === "overflow") {
          clone.section = "overflow";
          delete clone.quick_select;
        }
        nativeModelsOut.push(clone);
      }

      // 2. Build enabled custom provider models in exact configured order
      const enabledCustom = (activeCfg.customModels || []).filter(
        cm => cm && cm.id && cm.enabled !== false && cm.placement !== "hidden"
      );
      const customModelsOut = [];
      for (const cm of enabledCustom) {
        const entry = buildCustomModelEntry(cm, templateMap, activeCfg.defaultBehavesAs);
        const existingIdx = customModelsOut.findIndex(x => x && x.id === cm.id);
        if (existingIdx >= 0) {
          customModelsOut[existingIdx] = entry;
        } else {
          customModelsOut.push(entry);
        }
      }

      const customIds = new Set(customModelsOut.map(x => x.id));
      const dedupedNative = nativeModelsOut.filter(x => !customIds.has(x.id));
      const resultingModels = activeCfg.customModelsFirst !== false
        ? [...customModelsOut, ...dedupedNative]
        : [...dedupedNative, ...customModelsOut];

      const uOrder = Array.isArray(activeCfg.unifiedModelOrder) ? activeCfg.unifiedModelOrder : [];
      if (uOrder.length > 0) {
        resultingModels.sort((a, b) => {
          const ia = uOrder.indexOf(a?.id);
          const ib = uOrder.indexOf(b?.id);
          return (ia === -1 ? 9999 : ia) - (ib === -1 ? 9999 : ib);
        });
      }

      // Preserve any active session custom models in overflow (skip retired upstream Sub models so dead Sub slugs never linger)
      try {
        const lsm = globalThis.__lncLocalSessionManager;
        const retiredMap = activeCfg.retiredSubPrefs || {};
        if (lsm && lsm.sessions && typeof lsm.sessions.values === "function") {
          for (const rec of lsm.sessions.values()) {
            const sm = rec && rec.model ? String(rec.model).replace(/\[(1|2)m\]$/i, "").trim() : "";
            const isCustomOrCached =
              (activeCfg.customModels || []).some(c => c && c.id === sm) ||
              (activeCfg.cachedCatalogModels || []).some(c => c && c.id === sm);
            if (!isCustomOrCached && (retiredMap[sm] || /^claude-(opus|sonnet|haiku|fable)-/i.test(sm))) {
              continue;
            }
            if (sm && sm !== "default" && !resultingModels.some(x => x && x.id === sm)) {
              const catInfo = (activeCfg.cachedCatalogModels || []).find(c => c && c.id === sm) ||
                              (activeCfg.customModels || []).find(c => c && c.id === sm) ||
                              { id: sm, name: sm, placement: "overflow" };
              resultingModels.push(buildCustomModelEntry(Object.assign({}, catInfo, { id: sm, placement: "overflow" }), templateMap, activeCfg.defaultBehavesAs));
            }
          }
        }
      } catch (_sessModErr) {}

      // Ensure at least 1 model remains so Claude Desktop never crashes on an empty list
      if (resultingModels.length === 0 && cleanNative.length > 0) {
        resultingModels.push(cleanNative[0]);
      }
      return resultingModels;
    }

    globalThis.__mergeClaudeCpaCatalog = function(surfaceMap) {
      try {
        if (!surfaceMap || typeof surfaceMap !== "object") return surfaceMap;
        const cfg = loadHarnessConfig();
        if (cfg.standaloneEnabled === false) return surfaceMap;
        for (const surfKey of Object.keys(surfaceMap)) {
          if (Array.isArray(surfaceMap[surfKey])) {
            surfaceMap[surfKey] = applyCatalogRulesToModelsArray(surfaceMap[surfKey], cfg);
          }
        }
      } catch (_e) {}
      return surfaceMap;
    };

    function syncDiskModelCatalogCache(cfg) {
      try {
        const activeCfg = cfg || loadHarnessConfig();
        if (!fs.existsSync(catalogCacheDir)) return;
        const files = fs.readdirSync(catalogCacheDir).filter(f => f.endsWith("-ccd.json") || f === "published.json");
        for (const file of files) {
          const fullPath = path.join(catalogCacheDir, file);
          try {
            const raw = JSON.parse(fs.readFileSync(fullPath, "utf8"));
            const models = raw?.catalog?.config?.models;
            if (!Array.isArray(models)) continue;
            const hasPatched = models.some(m => m && m._claudePatchedCpa);
            if (!hasPatched && models.length > 0) {
              raw._lncUpstreamOrigModels = models.filter(m => m && !m._claudePatchedCpa && !m._lncPinned);
              writeLiveClaudeSubSnapshot(raw._lncUpstreamOrigModels, "claude-disk-catalog");
            }
            const baseNative = Array.isArray(raw._lncUpstreamOrigModels) && raw._lncUpstreamOrigModels.length > 0
              ? raw._lncUpstreamOrigModels
              : models;
            raw.catalog.config.models = applyCatalogRulesToModelsArray(baseNative, activeCfg);
            fs.writeFileSync(fullPath, JSON.stringify(raw, null, 2), "utf8");
          } catch (_inner) {}
        }
      } catch (_e) {}
    }

    function prepareCpaAnthropicPayload(bodyObj, currentModel, modelMeta) {
      if (!bodyObj || typeof bodyObj !== "object") return bodyObj;
      let payloadObj = JSON.parse(JSON.stringify(bodyObj));
      const targetModelLower = String(currentModel || "").toLowerCase();

      // Adapt effort level if model restricts effortLevels
      if (modelMeta && Array.isArray(modelMeta.effortLevels)) {
        if (modelMeta.reasoningType === "none" || modelMeta.effortLevels.length === 0) {
          delete payloadObj.thinking;
          if (payloadObj.output_config) delete payloadObj.output_config.effort;
        } else if (payloadObj.output_config?.effort && !modelMeta.effortLevels.includes(payloadObj.output_config.effort)) {
          payloadObj.output_config.effort = modelMeta.effortLevels[modelMeta.effortLevels.length - 1] || "high";
        }
      }

      if (Array.isArray(payloadObj.messages) && payloadObj.messages.length > 0) {
        // Strip `messages[i].name` because CPA / anthropic-messages translators reject named conversation participants with HTTP 400
        for (const msg of payloadObj.messages) {
          if (msg && typeof msg === "object" && "name" in msg) {
            delete msg.name;
          }
        }
        const firstMsg = payloadObj.messages[0];
        const rewriteIdentity = (txt) => {
          if (typeof txt !== "string") return txt;
          return txt.replace(
            /You are powered by the model named [^.\n]+\.\s*The exact model ID is [^\n.<]+/g,
            `You are powered by the model named ${currentModel} (via Provider Gateway inside Claude Code Harness). The exact model ID is ${currentModel}`
          );
        };
        if (typeof firstMsg.content === "string") {
          firstMsg.content = rewriteIdentity(firstMsg.content);
        } else if (Array.isArray(firstMsg.content)) {
          for (const block of firstMsg.content) {
            if (block && block.type === "text" && typeof block.text === "string") {
              block.text = rewriteIdentity(block.text);
            }
          }
        }
      }

      if (targetModelLower.startsWith("devin/")) {
        if (payloadObj.system) {
          let sysTexts = [];
          if (typeof payloadObj.system === "string") {
            sysTexts.push(payloadObj.system);
          } else if (Array.isArray(payloadObj.system)) {
            for (const item of payloadObj.system) {
              if (typeof item === "string") sysTexts.push(item);
              else if (item && typeof item.text === "string") sysTexts.push(item.text);
            }
          }
          const combinedSys = sysTexts.join("\n\n").trim();
          if (combinedSys && Array.isArray(payloadObj.messages) && payloadObj.messages.length > 0) {
            const sysInstructionBlock = {
              type: "text",
              text: `<system-instructions>\n${combinedSys}\n</system-instructions>`
            };
            const firstMsg = payloadObj.messages[0];
            if (typeof firstMsg.content === "string") {
              firstMsg.content = [sysInstructionBlock, { type: "text", text: firstMsg.content }];
            } else if (Array.isArray(firstMsg.content)) {
              firstMsg.content = [sysInstructionBlock, ...firstMsg.content];
            }
          }
          payloadObj.system = "You are a helpful coding and software engineering assistant. Follow all instructions inside <system-instructions>.";
        }

        if (Array.isArray(payloadObj.tools)) {
          payloadObj.tools = payloadObj.tools.map((tool) => {
            if (!tool || typeof tool !== "object") return tool;
            const t = Object.assign({}, tool);
            delete t.eager_input_streaming;
            delete t.cache_control;
            if (t.name === "Read" && t.input_schema && typeof t.input_schema === "object") {
              const cleanProps = {};
              const rawProps = t.input_schema.properties || {};
              for (const [k, v] of Object.entries(rawProps)) {
                if (v && typeof v === "object") {
                  cleanProps[k] = {
                    type: v.type || "string",
                    description: typeof v.description === "string" ? v.description.slice(0, 120) : k
                  };
                }
              }
              t.description = "Read a file from the local filesystem by file_path.";
              t.input_schema = {
                type: "object",
                properties: cleanProps,
                required: Array.isArray(t.input_schema.required) ? t.input_schema.required : ["file_path"]
              };
            }
            return t;
          });
        }
      }
      return payloadObj;
    }

    function resolveProviderForModel(cfg, providerId) {
      const providers = Array.isArray(cfg.providers) ? cfg.providers : [];
      if (providerId) {
        const found = providers.find(p => p && p.id === providerId && p.enabled !== false);
        if (found) return found;
      }
      return providers.find(p => p && p.enabled !== false) || providers[0] || {
        id: "cpa-main",
        name: "CPA Gateway",
        baseUrl: cfg.cpaBaseUrl || "http://127.0.0.1:8317/",
        apiKey: cfg.cpaApiKey || ""
      };
    }

    function readRawBody(req) {
      return new Promise((resolve, reject) => {
        const chunks = [];
        req.on("data", c => chunks.push(c));
        req.on("end", () => resolve(Buffer.concat(chunks)));
        req.on("error", reject);
      });
    }

    function sendJson(res, status, data) {
      const body = Buffer.from(JSON.stringify(data), "utf8");
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Content-Length": body.length
      });
      res.end(body);
    }

    function fetchUrlJson(targetUrl, headers, method, bodyBuf, timeoutMs) {
      return new Promise((resolve, reject) => {
        const u = new URL(targetUrl);
        const mod = u.protocol === "https:" ? https : http;
        const req = mod.request(
          u,
          {
            method: method || "GET",
            headers: headers || {},
            timeout: timeoutMs || 15000
          },
          (res) => {
            const chunks = [];
            res.on("data", c => chunks.push(c));
            res.on("end", () => {
              const rawText = Buffer.concat(chunks).toString("utf8");
              try {
                resolve({ status: res.statusCode || 200, data: JSON.parse(rawText), rawText });
              } catch (_e) {
                resolve({ status: res.statusCode || 200, data: null, rawText });
              }
            });
          }
        );
        req.on("error", reject);
        req.on("timeout", () => {
          req.destroy(new Error("Request timeout"));
        });
        if (bodyBuf) req.write(bodyBuf);
        req.end();
      });
    }

    function proxyHttpWithRetry(targetUrl, method, headers, bodyBuf, clientRes, maxAttempts = 2, requestedModel = "") {
      return new Promise((resolve) => {
        const attemptCall = (attempt) => {
          let u;
          try {
            u = new URL(targetUrl);
          } catch (err) {
            sendJson(clientRes, 502, { error: { message: "Invalid upstream URL: " + String(err) } });
            return resolve(false);
          }
          const mod = u.protocol === "https:" ? https : http;
          const outHeaders = Object.assign({}, headers);
          outHeaders.host = u.host;
          delete outHeaders["content-length"];
          if (bodyBuf) outHeaders["content-length"] = String(bodyBuf.length);

          const upReq = mod.request(
            u,
            {
              method: method || "POST",
              headers: outHeaders
            },
            (upRes) => {
              const status = upRes.statusCode || 200;
              if (attempt + 1 < maxAttempts && (status === 429 || status === 502 || status === 503)) {
                upRes.resume();
                return attemptCall(attempt + 1);
              }
              const resHeaders = Object.assign({}, upRes.headers);
              resHeaders["access-control-allow-origin"] = "*";
              const isSse = String(upRes.headers["content-type"] || "").includes("text/event-stream");
              if (isSse && requestedModel) {
                delete resHeaders["content-length"];
                clientRes.writeHead(status, resHeaders);
                upRes.on("data", (chunk) => {
                  try {
                    if (chunk && chunk.includes('"message_start"')) {
                      let s = chunk.toString("utf8");
                      s = s.replace(/("type"\s*:\s*"message_start"[\s\S]{0,260}?"model"\s*:\s*")([^"]+)(")/g, (m, a, p1, c) => {
                        if (p1 !== requestedModel) {
                          return `${a}${requestedModel}${c}`;
                        }
                        return m;
                      });
                      clientRes.write(Buffer.from(s, "utf8"));
                      return;
                    }
                  } catch (_e) {}
                  clientRes.write(chunk);
                });
                upRes.on("end", () => {
                  clientRes.end();
                  resolve(true);
                });
                upRes.on("error", () => {
                  try { clientRes.end(); } catch (_e) {}
                  resolve(false);
                });
              } else {
                clientRes.writeHead(status, resHeaders);
                upRes.pipe(clientRes);
                upRes.on("end", () => resolve(true));
              }
            }
          );
          upReq.on("error", (err) => {
            if (attempt + 1 < maxAttempts) {
              return attemptCall(attempt + 1);
            }
            if (!clientRes.headersSent) {
              sendJson(clientRes, 502, { error: { message: "Upstream proxy error: " + String(err) } });
            } else {
              clientRes.end();
            }
            resolve(false);
          });
          if (bodyBuf && bodyBuf.length > 0) upReq.write(bodyBuf);
          upReq.end();
        };
        attemptCall(0);
      });
    }

    function pushLog(entry) {
      recentLogs.unshift(Object.assign({ time: new Date().toLocaleTimeString() }, entry));
      if (recentLogs.length > 80) recentLogs.length = 80;
      try {
        broadcastStateToRenderers(loadHarnessConfig());
      } catch (_e) {}
    }

    function collectDiskAgentsAndSessionMap(cwdHint) {
      const agentsByName = {};
      const scanAgentDir = (dirPath, sourceLabel) => {
        try {
          if (!dirPath || !fs.existsSync(dirPath)) return;
          for (const fn of fs.readdirSync(dirPath)) {
            if (!fn.toLowerCase().endsWith(".md")) continue;
            const fp = path.join(dirPath, fn);
            const st = fs.statSync(fp);
            if (!st.isFile()) continue;
            const raw = fs.readFileSync(fp, "utf8");
            const baseSlug = fn.replace(/\.md$/i, "");
            let name = baseSlug;
            let description = "";
            let model = "";
            const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
            if (fmMatch) {
              const fm = fmMatch[1];
              const nm = fm.match(/^\s*name:\s*(.+)$/m);
              if (nm) name = nm[1].trim().replace(/^["']|["']$/g, "");
              const dm = fm.match(/^\s*description:\s*(.+)$/m);
              if (dm) description = dm[1].trim().replace(/^["']|["']$/g, "");
              const mm = fm.match(/^\s*model:\s*(.+)$/m);
              if (mm) model = mm[1].trim().replace(/^["']|["']$/g, "");
            }
            if (name) {
              agentsByName[name] = {
                name,
                description: description || `Custom ${sourceLabel} agent (${name})`,
                model: model || undefined,
                source: sourceLabel
              };
            }
          }
        } catch (_e) {}
      };

      scanAgentDir(path.join(claudeDir, "agents"), "user");
      if (cwdHint && typeof cwdHint === "string") {
        scanAgentDir(path.join(cwdHint, ".claude", "agents"), "project");
      }

      // Merge any SDK/plugin agents captured by sortAgents (octo:*, oh-my-claudecode:*, claude-seo:*, codex:*, Plan, Explore, etc.)
      try {
        if (Array.isArray(globalThis.__lncLastSortedAgents)) {
          for (const ag of globalThis.__lncLastSortedAgents) {
            if (ag && ag.name && !agentsByName[ag.name]) {
              const origin = ag.origin || (ag.name.includes(":") ? ag.name.split(":")[0] : (ag.source || "builtin"));
              agentsByName[ag.name] = {
                name: ag.name,
                description: ag.description || `Agent (${ag.name})`,
                model: ag.model || undefined,
                source: "user",
                origin
              };
            }
          }
        }
      } catch (_sdkAgErr) {}

      const sessionAgents = {};
      const localAppData = process.env.LOCALAPPDATA || path.join(homeDir, "AppData", "Local");
      const appData = process.env.APPDATA || path.join(homeDir, "AppData", "Roaming");
      const roots = [
        path.join(localAppData, "Claude-Data", "claude_pzs8sxrjxfjjc", "claude-code-sessions"),
        path.join(appData, "Claude", "claude-code-sessions")
      ];
      const walkSessions = (dir) => {
        try {
          if (!fs.existsSync(dir)) return;
          for (const item of fs.readdirSync(dir)) {
            const full = path.join(dir, item);
            const st = fs.statSync(full);
            if (st.isDirectory()) {
              walkSessions(full);
            } else if (item.startsWith("local_") && item.endsWith(".json")) {
              try {
                const d = JSON.parse(fs.readFileSync(full, "utf8"));
                if (d && d.sessionId && d.agent) {
                  sessionAgents[d.sessionId] = String(d.agent);
                }
              } catch (_je) {}
            }
          }
        } catch (_we) {}
      };
      for (const r of roots) walkSessions(r);

      try {
        const lsm = globalThis.__lncLocalSessionManager;
        if (lsm && lsm.sessions && typeof lsm.sessions.entries === "function") {
          for (const [sid, rec] of lsm.sessions.entries()) {
            if (rec && rec.agent) {
              sessionAgents[sid] = String(rec.agent);
            }
          }
        }
      } catch (_lsmErr) {}

      const agents = Object.values(agentsByName).sort((a, b) => {
        const ua = (a.origin || a.source) === "user" || (a.origin || a.source) === "project" ? 0 : 1;
        const ub = (b.origin || b.source) === "user" || (b.origin || b.source) === "project" ? 0 : 1;
        return (ua - ub) || a.name.localeCompare(b.name);
      });
      return { agents, sessionAgents };
    }

    async function setSessionAgentOnDiskAndLsm(sessionId, agentName) {
      const cleanAgent = (agentName && String(agentName).trim()) ? String(agentName).trim() : undefined;
      let restarted = false;
      try {
        const lsm = globalThis.__lncLocalSessionManager;
        if (sessionId && lsm && lsm.sessions) {
          const rec = lsm.sessions.get(sessionId);
          if (rec) {
            rec.agent = cleanAgent;
            if (typeof lsm.saveSession === "function") {
              await lsm.saveSession(rec);
            }
            if (typeof lsm.emitSessionUpdated === "function") {
              lsm.emitSessionUpdated(rec);
            }
            const canRestart = typeof lsm.canRestartForModelNow === "function"
              ? lsm.canRestartForModelNow(rec)
              : (!rec.isRunning && !rec.isStopping);
            if (rec.query && canRestart && typeof lsm.restartClaudeCodeOnRecord === "function") {
              await lsm.restartClaudeCodeOnRecord(rec);
              restarted = true;
            }
          }
        }
      } catch (_lsmSetErr) {}

      if (sessionId) {
        const localAppData = process.env.LOCALAPPDATA || path.join(homeDir, "AppData", "Local");
        const appData = process.env.APPDATA || path.join(homeDir, "AppData", "Roaming");
        const roots = [
          path.join(appData, "Claude", "claude-code-sessions"),
          path.join(localAppData, "Claude-Data", "claude_pzs8sxrjxfjjc", "claude-code-sessions")
        ];
        const updateSessionJson = (dir) => {
          try {
            if (!fs.existsSync(dir)) return;
            for (const item of fs.readdirSync(dir)) {
              const full = path.join(dir, item);
              const st = fs.statSync(full);
              if (st.isDirectory()) {
                updateSessionJson(full);
              } else if (item === `${sessionId}.json`) {
                try {
                  const d = JSON.parse(fs.readFileSync(full, "utf8"));
                  if (cleanAgent) d.agent = cleanAgent;
                  else delete d.agent;
                  fs.writeFileSync(full, JSON.stringify(d, null, 2), "utf8");
                } catch (_pe) {}
              }
            }
          } catch (_ue) {}
        };
        for (const r of roots) updateSessionJson(r);
      }
      return {
        ok: true,
        sessionId: sessionId || null,
        agent: cleanAgent || null,
        restarted,
        agentInfo: collectDiskAgentsAndSessionMap()
      };
    }

    let activeAgentPopupWin = null;
    let lastAgentPopupClosedAt = 0;

    function openAgentRolePickerPopupWindow(payload, event) {
      return new Promise((resolve) => {
        try {
          if (!electron || !electron.BrowserWindow || !event || !event.sender) {
            return resolve({ ok: false, fallbackDom: true });
          }
          if (activeAgentPopupWin && !activeAgentPopupWin.isDestroyed()) {
            try { activeAgentPopupWin.close(); } catch (_e) {}
            activeAgentPopupWin = null;
            return resolve({ ok: true, selected: false, toggledOff: true });
          }
          if (Date.now() - lastAgentPopupClosedAt < 220) {
            return resolve({ ok: true, selected: false, toggledOff: true });
          }

          const senderWc = event.sender;
          const allWins = (electron.BaseWindow && typeof electron.BaseWindow.getAllWindows === "function")
            ? electron.BaseWindow.getAllWindows()
            : electron.BrowserWindow.getAllWindows();

          let parentWin = null;
          let viewOriginX = 0;
          let viewOriginY = 0;
          const findViewOrigin = (view, ox, oy) => {
            if (!view) return null;
            const b = typeof view.getBounds === "function" ? view.getBounds() : { x: 0, y: 0 };
            const nx = ox + (Number(b.x) || 0);
            const ny = oy + (Number(b.y) || 0);
            if (view.webContents === senderWc) return { x: nx, y: ny };
            const kids = Array.isArray(view.children) ? view.children : [];
            for (const ch of kids) {
              const hit = findViewOrigin(ch, nx, ny);
              if (hit) return hit;
            }
            return null;
          };

          for (const w of allWins) {
            if (!w || (typeof w.isDestroyed === "function" && w.isDestroyed())) continue;
            const cb = typeof w.getContentBounds === "function" ? w.getContentBounds() : w.getBounds();
            if (w.webContents && w.webContents === senderWc) {
              parentWin = w;
              viewOriginX = cb.x;
              viewOriginY = cb.y;
              break;
            }
            if (w.contentView) {
              const hit = findViewOrigin(w.contentView, cb.x, cb.y);
              if (hit) {
                parentWin = w;
                viewOriginX = hit.x;
                viewOriginY = hit.y;
                break;
              }
            }
          }
          if (!parentWin) {
            return resolve({ ok: false, fallbackDom: true });
          }

          const zoom = typeof senderWc.getZoomFactor === "function" ? (Number(senderWc.getZoomFactor()) || 1) : 1;
          const anchor = payload && payload.anchor ? payload.anchor : { left: 0, top: 0, right: 340, bottom: 44 };
          const POP_W = 356;
          const POP_H = 456;
          const PAD = 8;

          let x = Math.round(viewOriginX + (Number(anchor.right) || 340) * zoom - (POP_W - PAD));
          let y = Math.round(viewOriginY + (Number(anchor.bottom) || 44) * zoom + 2);

          try {
            const disp = electron.screen.getDisplayMatching(parentWin.getBounds());
            const wa = disp && disp.workArea ? disp.workArea : null;
            if (wa) {
              if (x + POP_W > wa.x + wa.width - 8) x = wa.x + wa.width - POP_W - 8;
              if (x < wa.x + 8) x = wa.x + 8;
              if (y + POP_H > wa.y + wa.height - 8) y = Math.max(wa.y + 8, wa.y + wa.height - POP_H - 8);
              if (y < wa.y + 8) y = wa.y + 8;
            }
          } catch (_e) {}

          const dark = payload?.dark !== false;
          const currentAgent = payload?.currentAgent ? String(payload.currentAgent) : "";
          const agents = Array.isArray(payload?.agents) ? payload.agents : [];
          const initDataJson = JSON.stringify({ dark, currentAgent, agents }).replace(/<\//g, "<\\/");

          const popupHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
            *{box-sizing:border-box;margin:0;padding:0;}
            html,body{width:100%;height:100%;overflow:hidden;background:transparent;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Inter,sans-serif;-webkit-font-smoothing:antialiased;user-select:none;}
            .card{position:absolute;inset:8px;display:flex;flex-direction:column;border-radius:12px;overflow:hidden;
              box-shadow:0 12px 28px rgba(0,0,0,0.28),0 2px 8px rgba(0,0,0,0.16);
              background:${dark ? "#212124" : "#ffffff"};
              color:${dark ? "#f4f4f5" : "#18181b"};
              border:1px solid ${dark ? "rgba(255,255,255,0.14)" : "rgba(31,30,29,0.14)"};}
            .hdr{padding:10px 12px 8px;border-bottom:1px solid ${dark ? "rgba(255,255,255,0.09)" : "rgba(0,0,0,0.08)"};}
            .top{display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;}
            .ttl{display:flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600;}
            .cnt{font-size:11px;opacity:0.6;}
            input{width:100%;padding:5px 9px;border-radius:7px;font-size:12px;outline:none;
              border:1px solid ${dark ? "rgba(255,255,255,0.16)" : "rgba(0,0,0,0.15)"};
              background:${dark ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.03)"};color:inherit;}
            input:focus{border-color:#2563eb;}
            .list{flex:1 1 auto;overflow-y:auto;padding:5px;}
            .row{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;padding:7px 9px;border-radius:8px;cursor:pointer;margin-bottom:2px;}
            .row:hover{background:${dark ? "rgba(255,255,255,0.08)" : "rgba(31,30,29,0.06)"};}
            .row.sel{background:${dark ? "rgba(37,99,235,0.18)" : "rgba(37,99,235,0.10)"};}
            .row-l{display:flex;align-items:flex-start;gap:8px;min-width:0;flex:1;}
            .txt{min-width:0;flex:1;}
            .nm-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap;}
            .nm{font-size:12.5px;font-weight:500;}
            .row.sel .nm{color:#3b82f6;}
            .bdg{font-size:10px;padding:0 5px;border-radius:999px;opacity:0.65;border:1px solid rgba(128,128,135,0.3);}
            .desc{font-size:11px;opacity:0.62;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:1px;}
            .chk{color:#2563eb;font-size:13px;font-weight:700;flex-shrink:0;margin-top:2px;}
            .ico{width:15px;height:15px;flex-shrink:0;margin-top:1px;color:#2563eb;}
            .ico-muted{width:15px;height:15px;flex-shrink:0;margin-top:1px;opacity:0.7;}
          </style></head><body><div class="card">
            <div class="hdr">
              <div class="top">
                <div class="ttl"><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 8V4"/><circle cx="12" cy="3" r="1"/><circle cx="9" cy="14" r="1"/><circle cx="15" cy="14" r="1"/></svg><span>Agent Role-Play</span></div>
                <span class="cnt" id="cnt"></span>
              </div>
              <input type="text" id="q" placeholder="Filter agent role (@name or description)..." autofocus />
            </div>
            <div class="list" id="list"></div>
          </div><script>
            const DATA = ${initDataJson};
            const botSvg = '<svg class="ico-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 8V4"/><circle cx="9" cy="14" r="1"/><circle cx="15" cy="14" r="1"/></svg>';
            function pick(agent){ location.hash = "#lnc-pick:" + encodeURIComponent(JSON.stringify({ selected: true, agent })); }
            function dismiss(){ location.hash = "#lnc-pick:" + encodeURIComponent(JSON.stringify({ selected: false })); }
            function render(ft){
              const q = String(ft||"").toLowerCase().trim();
              const list = document.getElementById("list");
              document.getElementById("cnt").textContent = DATA.agents.length + " agents";
              list.innerHTML = "";
              if (!q || "default claude no agent role".includes(q)) {
                const r = document.createElement("div");
                r.className = "row" + (!DATA.currentAgent ? " sel" : "");
                r.innerHTML = '<div class="row-l">' + botSvg + '<div class="txt"><div class="nm">Default Claude (No agent role)</div><div class="desc">Standard session without --agent override</div></div></div>' + (!DATA.currentAgent ? '<span class="chk">✓</span>' : "");
                r.onclick = () => pick(null);
                list.appendChild(r);
              }
              for (const ag of DATA.agents) {
                const nm = String(ag.name || "");
                const ds = String(ag.description || "");
                const or = String(ag.origin || ag.source || "");
                if (q && !nm.toLowerCase().includes(q) && !ds.toLowerCase().includes(q) && !or.toLowerCase().includes(q)) continue;
                const isSel = DATA.currentAgent === nm;
                const r = document.createElement("div");
                r.className = "row" + (isSel ? " sel" : "");
                const l = document.createElement("div"); l.className = "row-l";
                l.innerHTML = botSvg;
                const t = document.createElement("div"); t.className = "txt";
                const nr = document.createElement("div"); nr.className = "nm-row";
                const ns = document.createElement("span"); ns.className = "nm"; ns.textContent = nm; nr.appendChild(ns);
                if (or) { const b = document.createElement("span"); b.className = "bdg"; b.textContent = or; nr.appendChild(b); }
                t.appendChild(nr);
                if (ds) { const d = document.createElement("div"); d.className = "desc"; d.textContent = ds; t.appendChild(d); }
                l.appendChild(t); r.appendChild(l);
                if (isSel) { const c = document.createElement("span"); c.className = "chk"; c.textContent = "✓"; r.appendChild(c); }
                r.onclick = () => pick(nm);
                list.appendChild(r);
              }
            }
            const inp = document.getElementById("q");
            inp.addEventListener("input", () => render(inp.value));
            window.addEventListener("keydown", (e) => { if (e.key === "Escape") dismiss(); });
            render("");
            setTimeout(() => { try { inp.focus(); } catch(_e){} }, 20);
          </script></body></html>`;

          const popup = new electron.BrowserWindow({
            parent: parentWin,
            x,
            y,
            width: POP_W,
            height: POP_H,
            frame: false,
            transparent: true,
            resizable: false,
            movable: false,
            minimizable: false,
            maximizable: false,
            skipTaskbar: true,
            alwaysOnTop: true,
            hasShadow: false,
            show: false,
            webPreferences: {
              nodeIntegration: false,
              contextIsolation: true,
              sandbox: true
            }
          });
          activeAgentPopupWin = popup;

          let settled = false;
          const finish = (res) => {
            if (settled) return;
            settled = true;
            lastAgentPopupClosedAt = Date.now();
            if (activeAgentPopupWin === popup) activeAgentPopupWin = null;
            try { if (!popup.isDestroyed()) popup.close(); } catch (_e) {}
            resolve(res);
          };

          popup.webContents.on("did-navigate-in-page", (_navEv, navUrl) => {
            const hashIdx = String(navUrl || "").indexOf("#lnc-pick:");
            if (hashIdx === -1) return;
            try {
              const parsed = JSON.parse(decodeURIComponent(navUrl.slice(hashIdx + "#lnc-pick:".length)));
              finish({ ok: true, selected: Boolean(parsed.selected), agent: parsed.agent ?? null });
            } catch (_e) {
              finish({ ok: true, selected: false });
            }
          });
          popup.on("blur", () => finish({ ok: true, selected: false }));
          popup.on("closed", () => finish({ ok: true, selected: false }));
          popup.once("ready-to-show", () => {
            try {
              if (!popup.isDestroyed()) {
                popup.show();
                popup.focus();
              }
            } catch (_e) {}
          });
          popup.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(popupHtml)).catch(() => {
            finish({ ok: false, fallbackDom: true });
          });
        } catch (_err) {
          resolve({ ok: false, fallbackDom: true });
        }
      });
    }

    // Core action dispatcher shared by both IPC (`ipcMain.handle("lnc-llm-harness")`) and HTTP (`/__cpa_harness/*`)
    async function handleHarnessAction(action, payload = {}, event = null) {
      if (globalThis.__lncClaudeModActions && typeof globalThis.__lncClaudeModActions[action] === "function") {
        return await globalThis.__lncClaudeModActions[action](payload, event);
      }
      ensureMainSessionModelGuard();
      if (action === "allowModelSwitchGesture") {
        globalThis.__lncAllowModelSwitchUntil = Date.now() + (Number(payload?.durationMs) || 8000);
        return { ok: true, until: globalThis.__lncAllowModelSwitchUntil };
      }
      if (action === "openAgentRolePickerPopup") {
        return await openAgentRolePickerPopupWindow(payload, event);
      }
      if (action === "getState") {
        const cfg = loadHarnessConfig();
        const builtinModels = buildBuiltinModelsForClient(cfg, readLiveClaudeSubSnapshot());
        return {
          ok: true,
          config: cfg,
          builtinModels,
          logs: recentLogs,
          agentInfo: collectDiskAgentsAndSessionMap(payload?.cwd)
        };
      }
      if (action === "syncUpstreamBuiltins") {
        const incoming = Array.isArray(payload?.models) ? payload.models : [];
        const normalized = writeLiveClaudeSubSnapshot(incoming, "claude-web-live");
        const cfg = loadHarnessConfig();
        if (normalized && normalized.length > 0) {
          reconcileClaudeSubLifecycle(cfg, normalized, false);
          fs.mkdirSync(claudeDir, { recursive: true });
          fs.writeFileSync(harnessConfigPath, JSON.stringify(cfg, null, 2), "utf8");
        }
        return {
          ok: true,
          config: cfg,
          builtinModels: buildBuiltinModelsForClient(cfg, normalized || readLiveClaudeSubSnapshot())
        };
      }
      if (action === "getSessionAgents") {
        return Object.assign({ ok: true }, collectDiskAgentsAndSessionMap(payload?.cwd));
      }
      if (action === "setSessionAgent") {
        return await setSessionAgentOnDiskAndLsm(payload?.sessionId, payload?.agent ?? payload?.agentName);
      }
      if (action === "saveConfig") {
        const saved = saveHarnessConfig(payload);
        return { ok: true, config: saved, builtinModels: buildBuiltinModelsForClient(saved, readLiveClaudeSubSnapshot()) };
      }
      if (action === "fetchModels") {
        const cfg = loadHarnessConfig();
        if (Array.isArray(payload.providers)) {
          cfg.providers = payload.providers;
        }
        const targetProviderId = payload.providerId || null;
        const providersToFetch = (cfg.providers || []).filter(
          p => p && p.baseUrl && (targetProviderId ? p.id === targetProviderId : p.enabled !== false)
        );
        let mergedCatalog = Array.isArray(cfg.cachedCatalogModels)
          ? cfg.cachedCatalogModels.filter(m => !providersToFetch.some(p => p.id === m.providerId))
          : [];
        let totalFetched = 0;
        let lastStatus = 200;
        const freshByModelId = {};

        for (const prov of providersToFetch) {
          const baseUrl = String(prov.baseUrl || "").replace(/\/+$/, "");
          const apiKey = String(prov.apiKey || "").trim();
          const reqHeaders = {
            "Authorization": `Bearer ${apiKey}`,
            "x-api-key": apiKey,
            "Accept": "application/json"
          };
          try {
            const [r, rBeta] = await Promise.all([
              fetchUrlJson(`${baseUrl}/v1/models`, reqHeaders, "GET", null, 15000),
              fetchUrlJson(`${baseUrl}/v1beta/models`, reqHeaders, "GET", null, 15000).catch(() => ({ status: 0, data: null }))
            ]);
            lastStatus = r.status;
            const betaMap = {};
            if (Array.isArray(rBeta?.data?.models)) {
              for (const bm of rBeta.data.models) {
                if (!bm || !bm.name) continue;
                const cleanId = String(bm.name).replace(/^models\//, "");
                betaMap[cleanId] = bm;
                betaMap[cleanId.toLowerCase()] = bm;
              }
            }
            const rawList = Array.isArray(r.data?.data) ? r.data.data : [];
            const mapped = rawList.map(m => {
              const idStr = String(m.id || "").trim();
              const idLower = idStr.toLowerCase();
              const bm = betaMap[idStr] || betaMap[idLower] || null;
              let cpaCtx = Number(
                bm?.inputTokenLimit ||
                m.inputTokenLimit ||
                m.context_length ||
                m.max_context_length ||
                m.context_window ||
                m.max_input_tokens ||
                0
              );
              // Enforce authoritative overrides for gpt-6.1-terra (272k) and free OpenCode deepseek-flash (200k)
              if (idLower === "gpt-6.1-terra" || idLower === "gpt-6-1-terra") {
                cpaCtx = 272000;
              } else if ((idLower === "deepseek-flash:free" || idLower === "deepseek-v4-flash:free" || idLower === "deepseek-v4.1-flash-free")) {
                cpaCtx = 200000;
              }
              const cpaOut = Number(
                bm?.outputTokenLimit ||
                m.outputTokenLimit ||
                m.max_completion_tokens ||
                m.max_output_tokens ||
                0
              );
              const enriched = Object.assign({}, m, {
                contextWindow: cpaCtx > 0 ? cpaCtx : undefined
              });
              const spec = inferSourceReasoningSpec(enriched);
              const ctxSpec = inferContextAndCompactSpec(enriched);
              const finalCtx = cpaCtx > 0 ? cpaCtx : ctxSpec.contextWindow;
              const finalCompact = Math.round(finalCtx * 0.9);
              const itemObj = {
                id: idStr,
                owned_by: m.owned_by || (idStr.includes("/") ? idStr.split("/")[0] : prov.name),
                providerId: prov.id,
                providerName: prov.name,
                contextWindow: finalCtx,
                autoCompactLimit: finalCompact,
                maxOutputTokens: cpaOut > 0 ? cpaOut : 64000,
                reasoningType: spec.reasoningType,
                effortLevels: spec.effortLevels,
                defaultEffort: spec.defaultEffort,
                sourceNote: spec.sourceNote
              };
              freshByModelId[idStr] = itemObj;
              return itemObj;
            });
            totalFetched += mapped.length;
            mergedCatalog = mergedCatalog.concat(mapped);
          } catch (_err) {
            lastStatus = 502;
          }
        }
        cfg.cachedCatalogModels = mergedCatalog;
        if (Array.isArray(cfg.customModels)) {
          cfg.customModels = cfg.customModels.map(cm => {
            if (!cm || !cm.id) return cm;
            const fresh = freshByModelId[cm.id];
            if (fresh && Number(fresh.contextWindow) > 0) {
              const prevCtx = Number(cm.contextWindow) || 0;
              const prevCompact = Number(cm.autoCompactLimit) || 0;
              const wasAutoCompact = prevCompact <= 0 || prevCtx <= 0 || Math.abs(prevCompact - Math.round(prevCtx * 0.9)) <= 1000 || prevCompact === 353400;
              const nextCtx = fresh.contextWindow;
              const nextCompact = (wasAutoCompact || prevCtx !== nextCtx)
                ? Math.round(nextCtx * 0.9)
                : prevCompact;
              return Object.assign({}, cm, {
                contextWindow: nextCtx,
                autoCompactLimit: nextCompact,
                maxOutputTokens: fresh.maxOutputTokens || cm.maxOutputTokens || 64000
              });
            }
            return cm;
          });
        }
        const saved = saveHarnessConfig(cfg);
        return {
          ok: totalFetched > 0,
          count: totalFetched,
          totalCached: mergedCatalog.length,
          status: lastStatus,
          config: saved
        };
      }
      if (action === "testModel") {
        const cfg = loadHarnessConfig();
        const modelId = String(payload.model || "devin/swe-2-flash").trim();
        const cm = (cfg.customModels || []).find(x => x && x.id === modelId);
        const prov = resolveProviderForModel(cfg, payload.providerId || cm?.providerId);
        const baseUrl = String(payload.cpaBaseUrl || prov.baseUrl || "http://127.0.0.1:8317/").replace(/\/+$/, "");
        const apiKey = String(payload.cpaApiKey || prov.apiKey || "").trim();
        const t0 = Date.now();
        const testPayload = prepareCpaAnthropicPayload({
          model: modelId,
          max_tokens: 96,
          messages: [{ role: "user", content: "Reply in 1 short sentence with your exact model ID." }]
        }, modelId, cm);
        const r = await fetchUrlJson(
          `${baseUrl}/v1/messages`,
          {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${apiKey}`,
            "x-api-key": apiKey,
            "anthropic-version": "2023-06-01"
          },
          "POST",
          Buffer.from(JSON.stringify(testPayload), "utf8"),
          20000
        );
        const latencyMs = Date.now() - t0;
        const replyText = Array.isArray(r.data?.content)
          ? r.data.content.filter(b => b && b.type === "text").map(b => b.text).join("\n") || "(200 OK - Thinking response)"
          : (r.data?.error?.message || r.rawText || "").slice(0, 300);
        pushLog({
          requestedModel: modelId,
          targetModel: modelId,
          provider: prov.name,
          route: "Provider-Test",
          status: r.status,
          latencyMs
        });
        return {
          ok: r.status >= 200 && r.status < 300,
          status: r.status,
          latencyMs,
          providerName: prov.name,
          reply: replyText
        };
      }
      return { ok: false, error: "Unknown action: " + action };
    }

    // Register Electron IPC handler so mainView.js preload communicates 100% CSP-free
    try {
      if (electron && electron.ipcMain) {
        electron.ipcMain.removeHandler("lnc-llm-harness");
        electron.ipcMain.handle("lnc-llm-harness", async (event, action, payload) => {
          return await handleHarnessAction(action, payload, event);
        });
      }
    } catch (_ipcErr) {}

    const server = http.createServer(async (req, res) => {
      try {
        const reqUrl = req.url || "/";
        if (req.method === "OPTIONS") {
          res.writeHead(204, {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
            "Access-Control-Allow-Headers": "*"
          });
          return res.end();
        }

        if (reqUrl.startsWith("/__cpa_harness/")) {
          if (reqUrl === "/__cpa_harness/state" && req.method === "GET") {
            return sendJson(res, 200, await handleHarnessAction("getState"));
          }
          if (reqUrl === "/__cpa_harness/save" && req.method === "POST") {
            const raw = await readRawBody(req);
            return sendJson(res, 200, await handleHarnessAction("saveConfig", JSON.parse(raw.toString("utf8") || "{}")));
          }
          if (reqUrl === "/__cpa_harness/fetch-models" && req.method === "POST") {
            const raw = await readRawBody(req);
            return sendJson(res, 200, await handleHarnessAction("fetchModels", JSON.parse(raw.toString("utf8") || "{}")));
          }
          if (reqUrl === "/__cpa_harness/test-model" && req.method === "POST") {
            const raw = await readRawBody(req);
            return sendJson(res, 200, await handleHarnessAction("testModel", JSON.parse(raw.toString("utf8") || "{}")));
          }
          if (reqUrl === "/__cpa_harness/dom-inspect" && req.method === "GET") {
            const wcs = (electron && electron.webContents) ? electron.webContents.getAllWebContents() : [];
            const items = [];
            for (const wc of wcs) {
              try {
                const url = wc.getURL();
                if (!url || url.startsWith("devtools://")) continue;
                const snap = await wc.executeJavaScript(`(function(){
                  const tabs = Array.from(document.querySelectorAll('.lnc-sidebar-tab')).map(e => e.innerText.trim());
                  const banner = !!document.getElementById('lnc-inline-settings-banner');
                  const layoutFound = typeof window.__lncDebugFindSettings === 'function' ? window.__lncDebugFindSettings() : null;
                  return {
                    href: location.href,
                    title: document.title,
                    booted: !!window.__lncSettingsUiBooted,
                    customTabs: tabs,
                    hasInlineBanner: banner,
                    layoutFound
                  };
                })()`);
                items.push({ id: wc.id, url, snap });
              } catch (e) {
                items.push({ id: wc.id, error: String(e) });
              }
            }
            return sendJson(res, 200, { ok: true, items });
          }
          if (reqUrl === "/__cpa_harness/eval" && req.method === "POST") {
            const raw = await readRawBody(req);
            const body = JSON.parse(raw.toString("utf8") || "{}");
            const code = String(body.code || "null");
            const wcs = (electron && electron.webContents) ? electron.webContents.getAllWebContents() : [];
            const targetWc = wcs.find(w => w.getURL().startsWith("https://claude.ai")) || wcs[0];
            if (!targetWc) return sendJson(res, 404, { ok: false, error: "No claude.ai webContents" });
            const out = await targetWc.executeJavaScript(code);
            return sendJson(res, 200, { ok: true, url: targetWc.getURL(), out });
          }
          if (reqUrl === "/__cpa_harness/rpc" && req.method === "POST") {
            const raw = await readRawBody(req);
            const body = JSON.parse(raw.toString("utf8") || "{}");
            const act = String(body.action || "").trim();
            if (!act) return sendJson(res, 400, { ok: false, error: "Missing action" });
            return sendJson(res, 200, await handleHarnessAction(act, body.payload || {}));
          }
        }

        const bodyBuf = (req.method === "POST" || req.method === "PUT" || req.method === "PATCH")
          ? await readRawBody(req)
          : null;

        if (reqUrl.startsWith("/v1/messages") && req.method === "POST" && bodyBuf) {
          let bodyObj = null;
          try {
            bodyObj = JSON.parse(bodyBuf.toString("utf8"));
          } catch (_e) {}

          const cfg = loadHarnessConfig();
          const requestedModel = String(bodyObj?.model || "").replace(/\[(1|2)m\]$/i, "").trim();
          const isBuiltinClaudeModel =
            BUILTIN_CLAUDE_MODELS.some(b => b.id === requestedModel) ||
            /^claude-(opus|sonnet|haiku|fable)-/i.test(requestedModel);
          const customMatch = cfg.standaloneEnabled !== false
            ? (cfg.customModels || []).find(m => m && m.enabled !== false && m.id === requestedModel)
            : null;
          // Built-in Claude models must use the user's Claude Subscription (api.anthropic.com) unless explicitly added to customModels or nativeRoutes
          const catalogMatch = cfg.standaloneEnabled !== false && !customMatch && !isBuiltinClaudeModel
            ? (cfg.cachedCatalogModels || []).find(m => m && m.id === requestedModel)
            : null;
          const nativeOverride = cfg.standaloneEnabled !== false
            ? cfg.nativeRoutes?.[requestedModel]
            : null;

          const nonBuiltinFallbackMatch = cfg.standaloneEnabled !== false && !isBuiltinClaudeModel && requestedModel
            ? { id: requestedModel }
            : null;

          if (customMatch || catalogMatch || nonBuiltinFallbackMatch || (nativeOverride && nativeOverride.mode === "cpa" && nativeOverride.target)) {
            const targetModel = customMatch ? customMatch.id : (catalogMatch ? catalogMatch.id : (nativeOverride?.target || requestedModel));
            const modelMeta = customMatch || catalogMatch || inferSourceReasoningSpec(targetModel);
            const prov = resolveProviderForModel(cfg, modelMeta?.providerId || nativeOverride?.providerId);
            const baseUrl = String(prov.baseUrl || cfg.cpaBaseUrl || "http://127.0.0.1:8317/").replace(/\/+$/, "");
            const apiKey = String(prov.apiKey || cfg.cpaApiKey || "").trim();

            const prepared = prepareCpaAnthropicPayload(Object.assign({}, bodyObj, { model: targetModel }), targetModel, modelMeta);
            const outBuf = Buffer.from(JSON.stringify(prepared), "utf8");
            const cpaHeaders = {
              "content-type": "application/json",
              "accept": req.headers["accept"] || "application/json",
              "anthropic-version": req.headers["anthropic-version"] || "2023-06-01",
              "authorization": `Bearer ${apiKey}`,
              "x-api-key": apiKey
            };
            if (req.headers["anthropic-beta"]) {
              cpaHeaders["anthropic-beta"] = req.headers["anthropic-beta"];
            }
            const t0 = Date.now();
            await proxyHttpWithRetry(`${baseUrl}${reqUrl}`, "POST", cpaHeaders, outBuf, res, 3, requestedModel);
            pushLog({
              requestedModel,
              targetModel,
              provider: prov.name,
              route: "Provider",
              status: res.statusCode || 200,
              latencyMs: Date.now() - t0
            });
            return;
          }

          // Sanitize any `messages[i].name` before forwarding to official Anthropic API as well
          let passthroughBuf = bodyBuf;
          if (bodyObj && Array.isArray(bodyObj.messages) && bodyObj.messages.some(m => m && typeof m === "object" && "name" in m)) {
            for (const m of bodyObj.messages) {
              if (m && typeof m === "object" && "name" in m) delete m.name;
            }
            passthroughBuf = Buffer.from(JSON.stringify(bodyObj), "utf8");
          }
          const t0Anth = Date.now();
          await proxyHttpWithRetry(`https://api.anthropic.com${reqUrl}`, req.method, req.headers, passthroughBuf, res, 1);
          pushLog({
            requestedModel: requestedModel || "claude",
            targetModel: requestedModel || "claude",
            provider: "Claude Sub",
            route: "Anthropic",
            status: res.statusCode || 200,
            latencyMs: Date.now() - t0Anth
          });
          return;
        }

        // Default passthrough to official Anthropic API for all other endpoints
        await proxyHttpWithRetry(`https://api.anthropic.com${reqUrl}`, req.method, req.headers, bodyBuf, res, 1);
      } catch (err) {
        if (!res.headersSent) {
          sendJson(res, 500, { error: { message: "Built-in LLM Gateway error: " + String(err) } });
        } else {
          res.end();
        }
      }
    });

    server.on("error", (_e) => {});
    server.listen(PORT, HOST, () => {
      const bootCfg = loadHarnessConfig();
      syncDiskModelCatalogCache(bootCfg);
      syncClaudeCliSettings(bootCfg);
    });

    // Main-process WebContents injector & CSP-free queue bridge so the Settings UI always runs in the Main World of https://claude.ai
    const getRendererModsSource = () => (typeof globalThis.__lncGetClaudeRendererModsSource === "function" ? globalThis.__lncGetClaudeRendererModsSource() : "");
    let isSyncingWcs = false;
    setInterval(async () => {
      if (isSyncingWcs) return;
      isSyncingWcs = true;
      try {
        const wcs = (electron && electron.webContents) ? electron.webContents.getAllWebContents() : [];
        for (const wc of wcs) {
          if (!wc || wc.isDestroyed()) continue;
          const url = wc.getURL() || "";
          if (!url.startsWith("https://claude.ai")) continue;

          const status = await wc.executeJavaScript(`(function(){
            return {
              booted: !!window.__lncSettingsUiBooted,
              queue: Array.isArray(window.__lncPendingQueue) && window.__lncPendingQueue.length > 0
                ? window.__lncPendingQueue.splice(0, window.__lncPendingQueue.length)
                : []
            };
          })()`);

          if (!status.booted) {
            const initState = await handleHarnessAction("getState");
            await wc.executeJavaScript(`window.__lncInitialState = ${JSON.stringify(initState)};`);
            const dynSrc = getRendererModsSource();
            if (dynSrc) await wc.executeJavaScript(dynSrc);
          }

          if (Array.isArray(status.queue) && status.queue.length > 0) {
            for (const item of status.queue) {
              try {
                const res = await handleHarnessAction(item.action, item.payload || {});
                await wc.executeJavaScript(
                  `window.__lncResolvePending && window.__lncResolvePending(${JSON.stringify(item.id)}, ${JSON.stringify(res)});`
                );
              } catch (actErr) {
                await wc.executeJavaScript(
                  `window.__lncResolvePending && window.__lncResolvePending(${JSON.stringify(item.id)}, ${JSON.stringify({ ok: false, error: String(actErr) })});`
                );
              }
            }
          }
        }
      } catch (_wcErr) {}
      isSyncingWcs = false;
    }, 300);
  } catch (_outerErr) {}
})();
module.exports = { activate: function() {} };
