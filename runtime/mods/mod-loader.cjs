"use strict";
/**
 * Layer 0/1 External Mod Loader for Claude Desktop (`runtime/mods/mod-loader.cjs`).
 * Resolves mods from `%APPDATA%\Claude\mods` (user overrides) + `<AppDir>\tools\mods` (bundled),
 * respects `mods.local.json` toggles, activates enabled `main/*.cjs` mods, and serves
 * concatenated `renderer/*.js` mods for `mainView.js` and `webContents.executeJavaScript`.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");

function readJsonSafe(fp) {
  try {
    if (fs.existsSync(fp)) {
      const txt = fs.readFileSync(fp, "utf8").replace(/^\uFEFF/, "");
      return JSON.parse(txt);
    }
  } catch (_) {}
  return null;
}

function getUserModsDir() {
  const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
  return path.join(appData, "Claude", "mods");
}

function getHubSettingsPath() {
  return path.join(os.homedir(), ".claude", "lnc-plugin-hub.json");
}

function resolveModFile(roots, relPath) {
  for (const r of roots) {
    const cand = path.join(r, relPath);
    if (fs.existsSync(cand)) return { fullPath: cand, root: r };
  }
  return null;
}

function registerModManagerActions(registry, roots) {
  globalThis.__lncClaudeModActions = globalThis.__lncClaudeModActions || {};
  const userModsDir = getUserModsDir();
  const localCfgPath = path.join(userModsDir, "mods.local.json");
  const hubCfgPath = getHubSettingsPath();

  const maskHub = raw => {
    const tok = String((raw && raw.token) || "");
    return {
      hubUrl: String((raw && raw.hubUrl) || ""),
      appId: String((raw && raw.appId) || "claude-desktop-mods"),
      machineLabel: String((raw && raw.machineLabel) || os.hostname()),
      hasToken: tok.length > 0,
      tokenLast4: tok.length >= 4 ? tok.slice(-4) : ""
    };
  };

  globalThis.__lncClaudeModActions.getModManagerState = async () => {
    const localCfg = readJsonSafe(localCfgPath) || {};
    const rawHub = readJsonSafe(hubCfgPath) || {};
    return {
      ok: true,
      themePreset: localCfg.themePreset || "host-native",
      disabledIds: Array.isArray(localCfg.disabledIds) ? localCfg.disabledIds : [],
      hub: maskHub(rawHub),
      registry
    };
  };

  globalThis.__lncClaudeModActions.saveModManagerState = async payload => {
    fs.mkdirSync(userModsDir, { recursive: true });
    const cur = readJsonSafe(localCfgPath) || {};
    const next = {
      ...cur,
      themePreset: String((payload && payload.themePreset) || cur.themePreset || "host-native"),
      disabledIds: Array.isArray(payload && payload.disabledIds)
        ? payload.disabledIds.filter(id => id && id !== "lnc-mod-manager-ui")
        : (Array.isArray(cur.disabledIds) ? cur.disabledIds : [])
    };
    fs.writeFileSync(localCfgPath, JSON.stringify(next, null, 2) + "\n", "utf8");
    return { ok: true, disabledIds: next.disabledIds, themePreset: next.themePreset };
  };

  globalThis.__lncClaudeModActions.saveHubPluginSettings = async payload => {
    fs.mkdirSync(path.dirname(hubCfgPath), { recursive: true });
    const cur = readJsonSafe(hubCfgPath) || {};
    const incomingTok = String((payload && payload.token) || "").trim();
    const next = {
      hubUrl: String((payload && payload.hubUrl) || cur.hubUrl || "").trim().replace(/\/+$/, ""),
      appId: String((payload && payload.appId) || cur.appId || "claude-desktop-mods").trim(),
      machineLabel: String((payload && payload.machineLabel) || cur.machineLabel || os.hostname()).trim(),
      token: incomingTok ? incomingTok : String(cur.token || "")
    };
    fs.writeFileSync(hubCfgPath, JSON.stringify(next, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
    return { ok: true, hub: maskHub(next) };
  };

  const checkHub = async isUpdate => {
    const cur = readJsonSafe(hubCfgPath) || {};
    const base = String(cur.hubUrl || "").replace(/\/+$/, "");
    const started = Date.now();
    let relInfo = null;
    if (isUpdate && globalThis.__lncClaudeModActions && typeof globalThis.__lncClaudeModActions.checkAppReleaseStatus === "function") {
      try {
        relInfo = await globalThis.__lncClaudeModActions.checkAppReleaseStatus({ force: true });
      } catch (_) {}
    }
    try {
      const headers = { Accept: "application/json" };
      if (cur.token) headers.Authorization = "Bearer " + cur.token;
      if (cur.appId) headers["X-LNC-App-Id"] = cur.appId;
      const resp = await fetch(base + "/v1/client-sync/plugins", { headers });
      const ms = Date.now() - started;
      if (!resp.ok) {
        if (relInfo && relInfo.ok) {
          const relMsg = relInfo.status === "update_available"
            ? `New Claude release ${relInfo.remoteTag} available (installed: ${relInfo.localTag}).`
            : `Claude ${relInfo.localTag || "current"} is up to date (Hub HTTP ${resp.status}).`;
          return { ok: true, releaseStatus: relInfo, message: relMsg };
        }
        return { ok: false, releaseStatus: relInfo, message: `Hub responded HTTP ${resp.status} (${ms}ms)` };
      }
      const data = await resp.json().catch(() => ({}));
      const count = Array.isArray(data && data.plugins) ? data.plugins.length : 0;
      if (!isUpdate) {
        return {
          ok: true,
          message: `Connected to LNC Agent Hub (${ms}ms · ${count} registered bundles).`
        };
      }
      const relMsg = relInfo && relInfo.status === "update_available"
        ? `Update available: ${relInfo.remoteTag} (installed: ${relInfo.localTag}) · ${count} Hub bundle(s).`
        : `Claude ${relInfo && relInfo.localTag ? relInfo.localTag : "v1.3.0"} & LNC Suite v1.3.0 are up to date (${count} Hub bundle(s), ${ms}ms).`;
      return {
        ok: true,
        releaseStatus: relInfo,
        message: relMsg
      };
    } catch (err) {
      if (relInfo && relInfo.ok) {
        const relMsg = relInfo.status === "update_available"
          ? `Update available: ${relInfo.remoteTag} (installed: ${relInfo.localTag}).`
          : `Claude ${relInfo.localTag || "v1.3.0"} is up to date on GitHub Releases.`;
        return { ok: true, releaseStatus: relInfo, message: relMsg };
      }
      return { ok: false, message: "Update check failed: " + String(err && err.message ? err.message : err) };
    }
  };

  globalThis.__lncClaudeModActions.testHubPluginConnection = async () => await checkHub(false);
  globalThis.__lncClaudeModActions.checkHubPluginUpdates = async () => await checkHub(true);
}

function buildRegistry(modDirs) {
  const roots = (modDirs || []).filter(d => d && fs.existsSync(d));
  let manifest = null;
  for (const r of roots) {
    const m = readJsonSafe(path.join(r, "mods.json"));
    if (m && Array.isArray(m.mainMods)) {
      manifest = m;
      break;
    }
  }
  const localCfg = readJsonSafe(path.join(getUserModsDir(), "mods.local.json")) || {};
  const disabledSet = new Set(Array.isArray(localCfg.disabledIds) ? localCfg.disabledIds : []);
  return { roots, manifest: manifest || { mainMods: [], rendererMods: [] }, disabledSet };
}

function bootMain({ modDirs }) {
  if (globalThis.__LNC_CLAUDE_MOD_REGISTRY__) return globalThis.__LNC_CLAUDE_MOD_REGISTRY__;
  const { roots, manifest, disabledSet } = buildRegistry(modDirs);
  const registry = {
    version: manifest.version || "1.1.0",
    roots,
    loadedMainMods: [],
    loadedRendererMods: []
  };
  globalThis.__LNC_CLAUDE_MOD_REGISTRY__ = registry;

  registerModManagerActions(registry, roots);

  globalThis.__lncGetClaudeRendererModsSource = () => {
    const freshLocal = readJsonSafe(path.join(getUserModsDir(), "mods.local.json")) || {};
    const freshDisabled = new Set(Array.isArray(freshLocal.disabledIds) ? freshLocal.disabledIds : []);
    const chunks = [];
    registry.loadedRendererMods = [];
    for (const rMod of manifest.rendererMods || []) {
      if (!rMod || !rMod.file) continue;
      if (rMod.id !== "lnc-mod-manager-ui" && freshDisabled.has(rMod.id)) {
        registry.loadedRendererMods.push({ id: rMod.id, status: "disabled" });
        continue;
      }
      const resolved = resolveModFile(roots, rMod.file);
      if (!resolved) continue;
      try {
        chunks.push(fs.readFileSync(resolved.fullPath, "utf8"));
        registry.loadedRendererMods.push({ id: rMod.id, file: rMod.file, root: resolved.root, status: "loaded" });
      } catch (err) {
        registry.loadedRendererMods.push({ id: rMod.id, status: "error", error: String(err && err.message ? err.message : err) });
      }
    }
    return chunks.join("\n;\n");
  };

  for (const mMod of manifest.mainMods || []) {
    if (!mMod || !mMod.file) continue;
    if (disabledSet.has(mMod.id)) {
      registry.loadedMainMods.push({ id: mMod.id, file: mMod.file, status: "disabled" });
      continue;
    }
    const resolved = resolveModFile(roots, mMod.file);
    if (!resolved) {
      registry.loadedMainMods.push({ id: mMod.id, file: mMod.file, status: "missing" });
      continue;
    }
    try {
      const exported = require(resolved.fullPath);
      if (exported && typeof exported.activate === "function") {
        exported.activate({ registry, roots });
      }
      registry.loadedMainMods.push({ id: mMod.id, file: mMod.file, root: resolved.root, status: "loaded" });
    } catch (err) {
      registry.loadedMainMods.push({
        id: mMod.id,
        file: mMod.file,
        status: "error",
        error: String(err && err.message ? err.message : err)
      });
    }
  }
  return registry;
}

function bootRendererPreload({ modDirs }) {
  const { roots, manifest, disabledSet } = buildRegistry(modDirs);
  for (const rMod of manifest.rendererMods || []) {
    if (!rMod || !rMod.file) continue;
    if (rMod.id !== "lnc-mod-manager-ui" && disabledSet.has(rMod.id)) continue;
    const resolved = resolveModFile(roots, rMod.file);
    if (!resolved) continue;
    try {
      require(resolved.fullPath);
    } catch (_) {}
  }
}

module.exports = { bootMain, bootRendererPreload };
