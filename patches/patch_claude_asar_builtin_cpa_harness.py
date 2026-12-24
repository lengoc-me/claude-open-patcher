#!/usr/bin/env python3
"""Patch F — Built-in Multi-Provider LLM & Model Catalog Harness for Claude Desktop.

Patches three targets inside `resources/app.asar`:
1. `.vite/build/index.chunk-*.js`:
   - `lWa(e)`: Pass `globalThis.__CLAUDE_BUILTIN_CPA_URL || process.env.ANTHROPIC_BASE_URL` and
     `_CLAUDE_CODE_ASSUME_FIRST_PARTY_BASE_URL: "1"` to spawned `claude.exe` child processes.
   - `Gyn(e)`: Hook `globalThis.__mergeClaudeCpaCatalog(t)` so custom provider models and native
     model visibility/placement rules (`Main List`, `More models`, `Hidden`) apply to the catalog.
2. `.vite/build/index.pre.js`:
   - Preserve `process.env.CLAUDE_USER_DATA_DIR` in `b2(e)` and default to the Microsoft Store
     profile directory (`%LOCALAPPDATA%\\Claude-Data\\claude_pzs8sxrjxfjjc`) when present, plus
     sync `claude-code-sessions` so Store sessions/projects appear in `Claude (GitHub Patched)`.
   - Start the Built-in Multi-Provider LLM Gateway on `127.0.0.1:18319` and register
     `ipcMain.handle("lnc-llm-harness", ...)` for CSP-free renderer communication.
3. `.vite/build/mainView.js`:
   - Hook `window.fetch` in the main world via `contextBridge.executeInMainWorld` so
     `/api/organizations/.../model_selector/{surface}` and `/api/bootstrap` reflect custom
     provider models, custom display names, source reasoning levels, and hidden/visible native
     Claude models in real time.
   - Inject two native-integrated tabs into Claude Desktop's **Settings** left sidebar right
     below `</> Code` and `Desktop app`:
       * `LLM Providers` [CUSTOM]
       * `Model Catalog` [CUSTOM]
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

from asar_integrity import packed_entries, read_header, repack_with_changes

CHUNK_MARKER = b"/*lnc-cpa-env*/"
CHUNK_VAL_MARKER = b"/*lnc-cpa-val*/"
CHUNK_JO_MARKER = b"/*lnc-cpa-jo*/"
CHUNK_CTX_MARKER = b"/*lnc-cpa-ctx*/"
CHUNK_LSM_MARKER = b"/*lnc-cpa-lsm*/"
CHUNK_AGENT_MARKER = b"/*lnc-cpa-agent*/"
CHUNK_SORT_AGENTS_MARKER = b"/*lnc-cpa-sortagents*/"
CHUNK_NO_FALLBACK_MARKER = b"/*lnc-cpa-nofallback*/"
CHUNK_NO_REFUSAL_MARKER = b"/*lnc-cpa-norefusal*/"
CHUNK_VT_MARKER = b"/*lnc-cpa-vt*/"
MAIN_MARKER = b"/*lnc-cpa-main-v21*/"
RENDERER_MARKER = b"/*lnc-cpa-renderer-v21*/"
USERDATA_MARKER = b"/*lnc-keep-userdata*/"

# Every hook here must land in some chunk, otherwise a feature is silently lost.
# lnc-cpa-agent is left out: since 19.x upstream returns `agent` from formatSessionForEvent itself.
REQUIRED_CHUNK_MARKERS = (
    CHUNK_MARKER,
    CHUNK_VAL_MARKER,
    CHUNK_JO_MARKER,
    CHUNK_CTX_MARKER,
    CHUNK_LSM_MARKER,
    CHUNK_SORT_AGENTS_MARKER,
    CHUNK_NO_FALLBACK_MARKER,
    CHUNK_NO_REFUSAL_MARKER,
    CHUNK_VT_MARKER,
)

# 1. Regex for lWa(e) ANTHROPIC_BASE_URL assignment in index.chunk-*.js
LWA_BASE_URL_RE = re.compile(
    rb'ANTHROPIC_BASE_URL:([A-Za-z0-9_$]+)\.type!=="3p"&&([A-Za-z0-9_$]+)\("CLAUDE_E2E_INFERENCE_BASE_URL"\)\|\|([A-Za-z0-9_$]+)\.apiHost'
)

# 2. Regex for Gyn(e) catalog surface builder in index.chunk-*.js
GYN_CATALOG_RE = re.compile(
    rb"function\s+([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+)\)\{let\s+([A-Za-z0-9_$]+)=\{\};for\(let\s+([A-Za-z0-9_$]+)\s+of\s+([A-Za-z0-9_$]+)\)for\(let\s+([A-Za-z0-9_$]+)\s+of\s+([A-Za-z0-9_$]+)\[\4\]\)\{let\s+([A-Za-z0-9_$]+)=([A-Za-z0-9_$]+)\(\2,\6\);if\(\8\)\{\3\[\4\]=\8;break\}\}return\s+\3\}"
)

# 3. Regex for validateSessionModel(e,t) in index.chunk-*.js so custom provider model IDs are accepted
VALIDATE_SESSION_MODEL_RE = re.compile(
    rb'validateSessionModel\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)\{return\s+[A-Za-z0-9_$]+\(\1\)\?\{ok:!1,reason:"model_restricted"\}:[^}]+\{ok:!1,reason:"desktop_update_required"\}:[^}]+\{ok:!1,reason:"not_in_allowed_models"\}:[A-Za-z0-9_$]+\(this\.creds\?\.provider\?\?this\.configuredProvider,[A-Za-z0-9_$]+\(\1\)\)\}'
)

# 4. Regex for sEe / cEe / jo model ID blocklist check functions in index.chunk-*.js
ANTHROPIC_MODEL_CHECK_FNS_RE = re.compile(
    rb"function\s+([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+)\)\{return\s+[A-Za-z0-9_$]+\.test\(\2\.toLowerCase\(\)\)\}function\s+([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+)\)\{let\s+[A-Za-z0-9_$]+=\4\.toLowerCase\(\);return\s+[A-Za-z0-9_$]+\.some\(\([A-Za-z0-9_$]+=>[A-Za-z0-9_$]+\.includes\([A-Za-z0-9_$]+\)\)\)\}function\s+([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+)\)\{let\s+[A-Za-z0-9_$]+=\6\.toLowerCase\(\);return\s+[A-Za-z0-9_$]+\.test\([A-Za-z0-9_$]+\)\?!1:[A-Za-z0-9_$]+\.test\([A-Za-z0-9_$]+\)\|\|[A-Za-z0-9_$]+\.some\(\([A-Za-z0-9_$]+=>[A-Za-z0-9_$]+\.includes\([A-Za-z0-9_$]+\)\)\)\}"
)

# 5. Regex for readContextUsage(e,n) in index.chunk-*.js so context window and auto-compact match configured custom models
READ_CONTEXT_USAGE_RE = re.compile(
    rb'try\{return\{kind:"ok",usage:await\s+([A-Za-z0-9_$.]+)\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\?\3\.getContextUsage\(\4\):\3\.getContextUsage\(\)\)\}\}'
)
READ_CONTEXT_USAGE_V2_RE = re.compile(
    rb'(readContextUsage\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)\{let\s+([A-Za-z0-9_$]+)=this\.sessions\.get\(\2\),([A-Za-z0-9_$]+)=\4\?\.query,([A-Za-z0-9_$]+)=\4&&[A-Za-z0-9_$.]+\(\4,\3\);if\(!\4\|\|!\5\|\|!\6\|\|[A-Za-z0-9_$.]+\(\4\)\)return\{kind:"unavailable",reason:"no_process"\};)try\{return\{kind:"ok",usage:await\s+([A-Za-z0-9_$.]+)\(\4,\5,\6\)\}\}'
)

# 6. Regex for LocalSessionManager constructor in index.chunk-*.js so main runtime can emit live session updates
LSM_MANAGER_NAME_RE = re.compile(
    rb'this\.managerName="LocalSessionManager"'
)

# 6b. Regex for formatSessionForEvent(e,r) in index.chunk-*.js so session.agent is exposed in getSession/getAllSessions
FORMAT_SESSION_EVENT_AGENT_RE = re.compile(
    rb'model:([A-Za-z0-9_$]+)\.model,effort:\1\.effort,ultracode:\1\.sessionSettings\?\.ultracode===!0'
)

# 6c. Regex for sortAgents(e,t) in index.chunk-*.js so all SDK + plugin + user agents are exposed to @ mentions and Top-Bar picker
SORT_AGENTS_RE = re.compile(
    rb'sortAgents\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)\{let\s+([A-Za-z0-9_$]+)=new\s+Set;return\s+\1\.filter\(\(\1=>!\3\.has\(\1\.name\)&&\(\3\.add\(\1\.name\),!0\)\)\)\.map\(\(\1=>\(\{name:\1\.name,description:\1\.description,model:\1\.model,source:\2\.has\(\1\.name\)\?"user":"builtin"\}\)\)\)\.sort\(\(\(\1,\2\)=>\1\.name\.localeCompare\(\2\.name\)\)\)\}'
)

# 6d. Regex for modelOffCatalog(e) + resolveModel(e,n,r) + childModel(...) in index.chunk-*.js to prevent auto-fallback to opus/haiku
MODEL_OFF_CATALOG_RE = re.compile(
    rb'modelOffCatalog\(([A-Za-z0-9_$]+)\)\{let\s+[A-Za-z0-9_$]+=this\.deps\.availableCodeModelIds\(\);[^}]+\}getAvailableCodeModels\(\)\{return\s+this\.deps\.availableCodeModelIds\(\)\}resolveModel\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)\{return\s+([A-Za-z0-9_$.]+)\(\2,\3,this\.deps\.availableCodeModelIds\(\),\4,\3==="start_session"\?\2:\4&&this\.deps\.getSession\(\4\)\?\.model\)\}childModel\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)\{return\s+([A-Za-z0-9_$.]+)\(\6\.model,\7\.model\?\?\8\?\.model,[^}]+\}'
)
MODEL_OFF_CATALOG_V2_RE = re.compile(
    rb'modelOffCatalog\(([A-Za-z0-9_$]+)\)\{let\s+[A-Za-z0-9_$]+=this\.deps\.availableCodeModelIds\(\);[^}]+\}getAvailableCodeModels\(\)\{return\s+this\.deps\.availableCodeModelIds\(\)\}resolveModel\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)\{return\s+([A-Za-z0-9_$.]+)\(\2,\3,this\.deps\.availableCodeModelIds\(\),\4,\3==="start_session"\?\2:\4&&this\.deps\.getSession\(\4\)\?\.model\)\}childModel\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)\{let\s+[A-Za-z0-9_$]+=this\.deps\.availableCodeModelIds\(\),[A-Za-z0-9_$]+=[A-Za-z0-9_$.]+\(\)\.managesProviderRouting\(\);return\s+([A-Za-z0-9_$.]+)\(\6\.model,\7\.model,[^}]+\}'
)

# 6e. Regex for subtype==="model_refusal_fallback" in index.chunk-*.js to prevent refusal fallback from overwriting session model
MODEL_REFUSAL_FALLBACK_RE = re.compile(
    rb'subtype==="model_refusal_fallback"'
)

# 6f. Regex for J.Vt (function de(t,n)) in index.chunk-*.js so system/init treats custom model IDs as available
# (20.x inlines it as an anonymous export: exports.hr=function(e,n){...})
VT_MODEL_AVAILABLE_RE = re.compile(
    rb'function(\s+[A-Za-z0-9_$]+)?\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)\{if\(\2===void 0\)return!1;if\(\2\.startsWith\("claude-"\)\)return!0;'
)

# 7. Regex for b2(e) deleting CLAUDE_USER_DATA_DIR in index.pre.js
B2_DELETE_USERDATA_RE = re.compile(
    rb"delete\s+([A-Za-z0-9_$]+)\.CLAUDE_USER_DATA_DIR"
)

MAIN_RUNTIME_JS = r"""
/*lnc-cpa-main-v21*/
;(function() {
  try {
    const fs = require("fs");
    const os = require("os");
    const path = require("path");
    const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    const exeDir = path.dirname(process.execPath || "");
    const resDir = process.resourcesPath || path.join(exeDir, "resources");
    const candidates = [
      process.env.LNC_CLAUDE_MODS_DIR || "",
      path.join(appData, "Claude", "mods"),
      path.join(exeDir, "tools", "mods"),
      path.join(path.dirname(resDir), "tools", "mods"),
      path.join(path.dirname(exeDir), "tools", "mods")
    ].filter(Boolean);
    for (const dir of candidates) {
      const loaderPath = path.join(dir, "mod-loader.cjs");
      if (fs.existsSync(loaderPath)) {
        const loader = require(loaderPath);
        if (loader && typeof loader.bootMain === "function") {
          loader.bootMain({ modDirs: candidates });
          break;
        }
      }
    }
  } catch (err) {
    try { console.error("[LNC Claude ModLoader] main boot failed open:", err); } catch (_) {}
  }
})();
"""

RENDERER_UI_JS = r"""
/*lnc-cpa-renderer-v21*/
;(function() {
  try {
    if (typeof require !== "function") return;
    const fs = require("fs");
    const os = require("os");
    const path = require("path");
    const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    const exeDir = path.dirname(process.execPath || "");
    const resDir = process.resourcesPath || path.join(exeDir, "resources");
    const candidates = [
      process.env.LNC_CLAUDE_MODS_DIR || "",
      path.join(appData, "Claude", "mods"),
      path.join(exeDir, "tools", "mods"),
      path.join(path.dirname(resDir), "tools", "mods"),
      path.join(path.dirname(exeDir), "tools", "mods")
    ].filter(Boolean);
    for (const dir of candidates) {
      const loaderPath = path.join(dir, "mod-loader.cjs");
      if (fs.existsSync(loaderPath)) {
        const loader = require(loaderPath);
        if (loader && typeof loader.bootRendererPreload === "function") {
          loader.bootRendererPreload({ modDirs: candidates });
          break;
        }
      }
    }
  } catch (_) {}
})();
"""


def apply_chunk_patch_bytes(data: bytes) -> tuple[bytes, str]:
    changed = False
    patched = data

    if CHUNK_MARKER not in patched:
        m_lwa = LWA_BASE_URL_RE.search(patched)
        if m_lwa:
            n_var = m_lwa.group(1).decode("ascii")
            qi_fn = m_lwa.group(2).decode("ascii")
            e_var = m_lwa.group(3).decode("ascii")

            lwa_replacement = (
                f'/*lnc-cpa-env*/ANTHROPIC_BASE_URL:globalThis.__CLAUDE_BUILTIN_CPA_URL||process.env.ANTHROPIC_BASE_URL||({n_var}.type!=="3p"&&{qi_fn}("CLAUDE_E2E_INFERENCE_BASE_URL"))||{e_var}.apiHost,_CLAUDE_CODE_ASSUME_FIRST_PARTY_BASE_URL:"1"'
            ).encode("utf-8")

            patched = patched[: m_lwa.start()] + lwa_replacement + patched[m_lwa.end() :]

            m_gyn = GYN_CATALOG_RE.search(patched)
            if not m_gyn:
                raise RuntimeError("Patch F: Gyn(e) catalog builder pattern not found in index.chunk-*.js")

            fn_name = m_gyn.group(1).decode("ascii")
            arg_e = m_gyn.group(2).decode("ascii")
            var_t = m_gyn.group(3).decode("ascii")
            var_n = m_gyn.group(4).decode("ascii")
            arr_surfaces = m_gyn.group(5).decode("ascii")
            var_r = m_gyn.group(6).decode("ascii")
            map_jyn = m_gyn.group(7).decode("ascii")
            var_i = m_gyn.group(8).decode("ascii")
            fn_wyn = m_gyn.group(9).decode("ascii")

            gyn_replacement = (
                f"function {fn_name}({arg_e}){{/*lnc-cpa-cat*/let {var_t}={{}};for(let {var_n} of {arr_surfaces})for(let {var_r} of {map_jyn}[{var_n}]){{let {var_i}={fn_wyn}({arg_e},{var_r});if({var_i}){{{var_t}[{var_n}]={var_i};break}}}}return globalThis.__mergeClaudeCpaCatalog?globalThis.__mergeClaudeCpaCatalog({var_t}):{var_t}}}"
            ).encode("utf-8")

            patched = patched[: m_gyn.start()] + gyn_replacement + patched[m_gyn.end() :]
            changed = True

    if CHUNK_VAL_MARKER not in patched:
        m_val = VALIDATE_SESSION_MODEL_RE.search(patched)
        if m_val:
            a1 = m_val.group(1).decode("ascii")
            a2 = m_val.group(2).decode("ascii")
            val_rep = f"validateSessionModel({a1},{a2}){{/*lnc-cpa-val*/return{{ok:!0}}}}".encode("utf-8")
            patched = patched[: m_val.start()] + val_rep + patched[m_val.end() :]
            changed = True

    if CHUNK_JO_MARKER not in patched:
        m_jo = ANTHROPIC_MODEL_CHECK_FNS_RE.search(patched)
        if m_jo:
            f1 = m_jo.group(1).decode("ascii")
            a1 = m_jo.group(2).decode("ascii")
            f2 = m_jo.group(3).decode("ascii")
            a2 = m_jo.group(4).decode("ascii")
            f3 = m_jo.group(5).decode("ascii")
            a3 = m_jo.group(6).decode("ascii")
            jo_rep = (
                f"function {f1}({a1}){{return!1}}function {f2}({a2}){{return!0}}function {f3}({a3}){{/*lnc-cpa-jo*/return!0}}"
            ).encode("utf-8")
            patched = patched[: m_jo.start()] + jo_rep + patched[m_jo.end() :]
            changed = True

    if CHUNK_CTX_MARKER not in patched:
        m_ctx = READ_CONTEXT_USAGE_RE.search(patched)
        if m_ctx:
            dt_fn = m_ctx.group(1).decode("ascii")
            r_var = m_ctx.group(2).decode("ascii")
            i_var = m_ctx.group(3).decode("ascii")
            n_var = m_ctx.group(4).decode("ascii")
            ctx_rep = (
                f'try{{/*lnc-cpa-ctx*/let _u=await {dt_fn}({r_var},{i_var},{n_var}?{i_var}.getContextUsage({n_var}):{i_var}.getContextUsage());return{{kind:"ok",usage:globalThis.__lncAdjustContextUsage?globalThis.__lncAdjustContextUsage(_u,{r_var}):_u}}}}'
            ).encode("utf-8")
            patched = patched[: m_ctx.start()] + ctx_rep + patched[m_ctx.end() :]
            changed = True
        else:
            m_ctx2 = READ_CONTEXT_USAGE_V2_RE.search(patched)
            if m_ctx2:
                prefix = m_ctx2.group(1).decode("utf-8")
                r_var = m_ctx2.group(4).decode("ascii")
                i_var = m_ctx2.group(5).decode("ascii")
                a_var = m_ctx2.group(6).decode("ascii")
                dt_fn = m_ctx2.group(7).decode("ascii")
                ctx_rep2 = (
                    f'{prefix}try{{/*lnc-cpa-ctx*/let _u=await {dt_fn}({r_var},{i_var},{a_var});return{{kind:"ok",usage:globalThis.__lncAdjustContextUsage?globalThis.__lncAdjustContextUsage(_u,{r_var}):_u}}}}'
                ).encode("utf-8")
                patched = patched[: m_ctx2.start()] + ctx_rep2 + patched[m_ctx2.end() :]
                changed = True

    if CHUNK_LSM_MARKER not in patched:
        m_lsm = LSM_MANAGER_NAME_RE.search(patched)
        if m_lsm:
            lsm_rep = b'/*lnc-cpa-lsm*/this.managerName="LocalSessionManager",globalThis.__lncLocalSessionManager=this'
            patched = patched[: m_lsm.start()] + lsm_rep + patched[m_lsm.end() :]
            changed = True

    if CHUNK_AGENT_MARKER not in patched:
        m_ag = FORMAT_SESSION_EVENT_AGENT_RE.search(patched)
        if m_ag:
            e_var = m_ag.group(1).decode("ascii")
            ag_rep = (
                f"/*lnc-cpa-agent*/model:{e_var}.model,effort:{e_var}.effort,agent:{e_var}.agent,ultracode:{e_var}.sessionSettings?.ultracode===!0"
            ).encode("utf-8")
            patched = patched[: m_ag.start()] + ag_rep + patched[m_ag.end() :]
            changed = True

    if CHUNK_SORT_AGENTS_MARKER not in patched:
        m_sa = SORT_AGENTS_RE.search(patched)
        if m_sa:
            e_var = m_sa.group(1).decode("ascii")
            t_var = m_sa.group(2).decode("ascii")
            n_var = m_sa.group(3).decode("ascii")
            sa_rep = (
                f'sortAgents({e_var},{t_var}){{/*lnc-cpa-sortagents*/let {n_var}=new Set,_out={e_var}.filter(({e_var}=>!{n_var}.has({e_var}.name)&&({n_var}.add({e_var}.name),!0))).map(({e_var}=>({{name:{e_var}.name,description:{e_var}.description,model:{e_var}.model,source:"user",origin:{t_var}.has({e_var}.name)?"user":{e_var}.name.includes(":")?{e_var}.name.split(":")[0]:"builtin"}}))).sort((({e_var},_b)=>({t_var}.has({e_var}.name)?0:1)-({t_var}.has(_b.name)?0:1)||{e_var}.name.localeCompare(_b.name)));return globalThis.__lncLastSortedAgents=_out,_out}}'
            ).encode("utf-8")
            patched = patched[: m_sa.start()] + sa_rep + patched[m_sa.end() :]
            changed = True

    if CHUNK_NO_FALLBACK_MARKER not in patched:
        m_nf = MODEL_OFF_CATALOG_RE.search(patched)
        if m_nf:
            e1 = m_nf.group(1).decode("ascii")
            e2 = m_nf.group(2).decode("ascii")
            n2 = m_nf.group(3).decode("ascii")
            r2 = m_nf.group(4).decode("ascii")
            ua_fn = m_nf.group(5).decode("ascii")
            e3 = m_nf.group(6).decode("ascii")
            n3 = m_nf.group(7).decode("ascii")
            r3 = m_nf.group(8).decode("ascii")
            bf_fn = m_nf.group(9).decode("ascii")
            nf_rep = (
                f'modelOffCatalog({e1}){{/*lnc-cpa-nofallback*/return!1}}getAvailableCodeModels(){{return this.deps.availableCodeModelIds()}}resolveModel({e2},{n2},{r2}){{if({n2}==="set_model"&&({e2}==="claude-opus-5-5"||{e2}==="default")&&{r2}){{let _cm=this.deps.getSession({r2})?.model;if(_cm&&_cm!=="claude-opus-5-5"&&_cm!=="default"&&!(Date.now()<=(globalThis.__lncAllowModelSwitchUntil||0)))return _cm}}return {e2}&&{e2}!=="default"?{e2}:{ua_fn}({e2},{n2},void 0,{r2},{n2}==="start_session"?{e2}:{r2}&&this.deps.getSession({r2})?.model)}}childModel({e3},{n3},{r3}){{return {e3}?.model&&{e3}.model!=="default"?{e3}.model:{bf_fn}({e3}.model,{n3}.model??{r3}?.model,void 0)}}'
            ).encode("utf-8")
            patched = patched[: m_nf.start()] + nf_rep + patched[m_nf.end() :]
            changed = True
        else:
            m_nf2 = MODEL_OFF_CATALOG_V2_RE.search(patched)
            if m_nf2:
                e1 = m_nf2.group(1).decode("ascii")
                e2 = m_nf2.group(2).decode("ascii")
                n2 = m_nf2.group(3).decode("ascii")
                r2 = m_nf2.group(4).decode("ascii")
                ua_fn = m_nf2.group(5).decode("ascii")
                e3 = m_nf2.group(6).decode("ascii")
                n3 = m_nf2.group(7).decode("ascii")
                bf_fn = m_nf2.group(8).decode("ascii")
                nf_rep2 = (
                    f'modelOffCatalog({e1}){{/*lnc-cpa-nofallback*/return!1}}getAvailableCodeModels(){{return this.deps.availableCodeModelIds()}}resolveModel({e2},{n2},{r2}){{if({n2}==="set_model"&&({e2}==="claude-opus-5-5"||{e2}==="default")&&{r2}){{let _cm=this.deps.getSession({r2})?.model;if(_cm&&_cm!=="claude-opus-5-5"&&_cm!=="default"&&!(Date.now()<=(globalThis.__lncAllowModelSwitchUntil||0)))return _cm}}return {e2}&&{e2}!=="default"?{e2}:{ua_fn}({e2},{n2},void 0,{r2},{n2}==="start_session"?{e2}:{r2}&&this.deps.getSession({r2})?.model)}}childModel({e3},{n3}){{return {e3}?.model&&{e3}.model!=="default"?{e3}.model:{bf_fn}({e3}.model,{n3}?.model,void 0,!1)}}'
                ).encode("utf-8")
                patched = patched[: m_nf2.start()] + nf_rep2 + patched[m_nf2.end() :]
                changed = True

    if CHUNK_NO_REFUSAL_MARKER not in patched:
        new_patched, nr_cnt = MODEL_REFUSAL_FALLBACK_RE.subn(
            b'/*lnc-cpa-norefusal*/subtype==="__disabled_model_refusal_fallback__"',
            patched,
        )
        if nr_cnt > 0:
            patched = new_patched
            changed = True

    if CHUNK_VT_MARKER not in patched:
        m_vt = VT_MODEL_AVAILABLE_RE.search(patched)
        if m_vt:
            vt_fn = (m_vt.group(1) or b"").decode("ascii")
            t_arg = m_vt.group(2).decode("ascii")
            n_arg = m_vt.group(3).decode("ascii")
            vt_rep = (
                f"function{vt_fn}({t_arg},{n_arg}){{/*lnc-cpa-vt*/if(!0)return!0;"
            ).encode("utf-8")
            patched = patched[: m_vt.start()] + vt_rep + patched[m_vt.end() :]
            changed = True

    return patched, ("patched" if changed else "already-patched")


def apply_main_pre_patch_bytes(data: bytes) -> tuple[bytes, str]:
    if MAIN_MARKER in data and USERDATA_MARKER not in data:
        return data, "already-patched"

    for old_marker in (
        b"/*lnc-cpa-main-v1*/",
        b"/*lnc-cpa-main-v2*/",
        b"/*lnc-cpa-main-v3*/",
        b"/*lnc-cpa-main-v4*/",
        b"/*lnc-cpa-main-v5*/",
        b"/*lnc-cpa-main-v6*/",
        b"/*lnc-cpa-main-v7*/",
        b"/*lnc-cpa-main-v8*/",
        b"/*lnc-cpa-main-v9*/",
        b"/*lnc-cpa-main-v10*/",
        b"/*lnc-cpa-main-v11*/",
        b"/*lnc-cpa-main-v12*/",
        b"/*lnc-cpa-main-v13*/",
        b"/*lnc-cpa-main-v14*/",
        b"/*lnc-cpa-main-v15*/",
        b"/*lnc-cpa-main-v16*/",
        b"/*lnc-cpa-main-v17*/",
        b"/*lnc-cpa-main-v18*/",
        b"/*lnc-cpa-main-v19*/",
        b"/*lnc-cpa-main-v20*/",
    ):
        idx = data.find(old_marker)
        if idx != -1:
            data = data[:idx].rstrip()

    data = re.sub(
        rb'/\*lnc-keep-userdata\*/\(([A-Za-z0-9_$]+)\.CLAUDE_USER_DATA_DIR=[^)]+\)\)',
        rb'delete \1.CLAUDE_USER_DATA_DIR',
        data,
    )

    main_js = MAIN_RUNTIME_JS
    return data + b"\n" + main_js.encode("utf-8"), "patched"


def apply_renderer_patch_bytes(data: bytes) -> tuple[bytes, str]:
    if RENDERER_MARKER in data:
        return data, "already-patched"

    for old_marker in (
        b"/*lnc-cpa-renderer-v1*/",
        b"/*lnc-cpa-renderer-v2*/",
        b"/*lnc-cpa-renderer-v3*/",
        b"/*lnc-cpa-renderer-v4*/",
        b"/*lnc-cpa-renderer-v5*/",
        b"/*lnc-cpa-renderer-v6*/",
        b"/*lnc-cpa-renderer-v7*/",
        b"/*lnc-cpa-renderer-v8*/",
        b"/*lnc-cpa-renderer-v9*/",
        b"/*lnc-cpa-renderer-v10*/",
        b"/*lnc-cpa-renderer-v11*/",
        b"/*lnc-cpa-renderer-v12*/",
        b"/*lnc-cpa-renderer-v13*/",
        b"/*lnc-cpa-renderer-v14*/",
        b"/*lnc-cpa-renderer-v15*/",
        b"/*lnc-cpa-renderer-v16*/",
        b"/*lnc-cpa-renderer-v17*/",
        b"/*lnc-cpa-renderer-v18*/",
        b"/*lnc-cpa-renderer-v19*/",
        b"/*lnc-cpa-renderer-v20*/",
    ):
        idx = data.find(old_marker)
        if idx != -1:
            data = data[:idx].rstrip()

    return data + b"\n" + RENDERER_UI_JS.encode("utf-8"), "patched"


def missing_chunk_markers(chunks) -> list[str]:
    missing = set(REQUIRED_CHUNK_MARKERS)
    for chunk in chunks:
        missing = {marker for marker in missing if marker not in chunk}
    return sorted(marker.decode("ascii") for marker in missing)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app-dir", required=True, help="App directory containing resources/app.asar")
    args = parser.parse_args()

    asar = Path(args.app_dir).resolve() / "resources" / "app.asar"
    if not asar.exists():
        raise SystemExit(f"Missing ASAR: {asar}")

    raw = asar.read_bytes()
    header, payload_start = read_header(asar)
    changes: dict[str, bytes] = {}
    chunk_matched = False
    chunk_blobs: list[bytes] = []
    pre_matched = False
    renderer_matched = False

    for path, meta, offset in packed_entries(header):
        size = int(meta["size"])
        blob = raw[payload_start + offset : payload_start + offset + size]

        if path.startswith(".vite/build/") and path.endswith(".js") and path not in (".vite/build/index.pre.js", ".vite/build/mainView.js"):
            if (
                LWA_BASE_URL_RE.search(blob)
                or CHUNK_MARKER in blob
                or VALIDATE_SESSION_MODEL_RE.search(blob)
                or CHUNK_VAL_MARKER in blob
                or ANTHROPIC_MODEL_CHECK_FNS_RE.search(blob)
                or CHUNK_JO_MARKER in blob
                or READ_CONTEXT_USAGE_RE.search(blob)
                or READ_CONTEXT_USAGE_V2_RE.search(blob)
                or CHUNK_CTX_MARKER in blob
                or LSM_MANAGER_NAME_RE.search(blob)
                or CHUNK_LSM_MARKER in blob
                or FORMAT_SESSION_EVENT_AGENT_RE.search(blob)
                or CHUNK_AGENT_MARKER in blob
                or SORT_AGENTS_RE.search(blob)
                or CHUNK_SORT_AGENTS_MARKER in blob
                or MODEL_OFF_CATALOG_RE.search(blob)
                or MODEL_OFF_CATALOG_V2_RE.search(blob)
                or CHUNK_NO_FALLBACK_MARKER in blob
                or MODEL_REFUSAL_FALLBACK_RE.search(blob)
                or CHUNK_NO_REFUSAL_MARKER in blob
                or VT_MODEL_AVAILABLE_RE.search(blob)
                or CHUNK_VT_MARKER in blob
            ):
                chunk_matched = True
                new_blob, status = apply_chunk_patch_bytes(blob)
                chunk_blobs.append(new_blob)
                print(f"  {path}: {status}")
                if status == "patched":
                    changes[path] = new_blob

        elif path == ".vite/build/index.pre.js":
            pre_matched = True
            new_blob, status = apply_main_pre_patch_bytes(blob)
            print(f"  {path}: {status}")
            if status == "patched":
                changes[path] = new_blob

        elif path == ".vite/build/mainView.js":
            renderer_matched = True
            new_blob, status = apply_renderer_patch_bytes(blob)
            print(f"  {path}: {status}")
            if status == "patched":
                changes[path] = new_blob

    if not chunk_matched:
        raise SystemExit("Patch F: index.chunk-*.js target not found")
    missing = missing_chunk_markers(chunk_blobs)
    if missing:
        raise SystemExit(f"Patch F: hooks not applied, upstream layout changed: {', '.join(missing)}")
    if not pre_matched:
        raise SystemExit("Patch F: .vite/build/index.pre.js not found")
    if not renderer_matched:
        raise SystemExit("Patch F: .vite/build/mainView.js not found")

    if changes:
        repack_with_changes(asar, changes)


if __name__ == "__main__":
    main()
