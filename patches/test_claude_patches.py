#!/usr/bin/env python3
"""Unit tests for Claude Desktop durable patches, idempotence, ASAR integrity, and B2 exe hash."""
from __future__ import annotations

import hashlib
import json
import struct
import tempfile
import unittest
from pathlib import Path

from asar_integrity import compute_integrity, repack_with_changes, scan_integrity
from patch_claude_asar_builtin_cpa_harness import (
    REQUIRED_CHUNK_MARKERS,
    apply_chunk_patch_bytes as apply_patch_f_chunk,
    apply_main_pre_patch_bytes as apply_patch_f_main,
    apply_renderer_patch_bytes as apply_patch_f_renderer,
    missing_chunk_markers,
)
from patch_claude_asar_catalog_signature_bypass import apply_patch_bytes as apply_patch_c
from patch_claude_asar_seed_catalog_unlock import apply_patch_bytes as apply_patch_d
from patch_claude_asar_updater_guard import apply_patch_bytes as apply_patch_e
from patch_claude_asar_v8_compile_cache import apply_patch_bytes as apply_patch_a
from patch_claude_exe_asar_integrity_hash import compute_asar_header_sha256, patch_one_exe


class TestClaudePatches(unittest.TestCase):
    def test_patch_a_v8_compile_cache_idempotent(self):
        sample = b'var Gde="compile-cache",o7=!1;'
        out1, status1 = apply_patch_a(sample)
        self.assertEqual(status1, "patched")
        self.assertIn(b'"compile-nocac"', out1)
        out2, status2 = apply_patch_a(out1)
        self.assertEqual(status2, "already-patched")
        self.assertEqual(out1, out2)

    def test_patch_c_catalog_signature_bypass_idempotent(self):
        sample = (
            b'var i="claude-code-model-catalog-v1\\0";'
            b"function s({documentBytes:t,sidecar:n,roots:r}){"
            b"let a=e.NO({bytes:t,sidecar:n,signingContext:i,roots:r});"
            b"return a.ok?a:{ok:!1,reason:o[a.reason]}}"
        )
        out1, status1 = apply_patch_c(sample)
        self.assertEqual(status1, "patched")
        self.assertIn(b'rootId:"lnc-bypass"', out1)
        out2, status2 = apply_patch_c(out1)
        self.assertEqual(status2, "already-patched")
        self.assertEqual(out1, out2)

    def test_anonymous_export_functions_v20(self):
        c_sample = (
            b'Ut="claude-code-model-catalog-v1\\0";'
            b"exports.ln=function({documentBytes:e,sidecar:n,roots:r}){"
            b"let i=t.P6({bytes:e,sidecar:n,signingContext:Ut,roots:r});"
            b"return i.ok?i:{ok:!1,reason:Gt[i.reason]}},exports.lr=we"
        )
        c_out, c_status = apply_patch_c(c_sample)
        self.assertEqual(c_status, "patched")
        self.assertIn(b"exports.ln=function({documentBytes:t", c_out)
        self.assertTrue(c_out.endswith(b'rootId:"lnc-bypass"}},exports.lr=we'))

        vt_sample = (
            b'exports.hr=function(e,n){if(e===void 0)return!1;if(e.startsWith("claude-"))return!0;'
            b"if(n.length===0)return!1;let r=t.KEn(e);return n.some((n=>n===e||t.KEn(n)===r))},exports.ht=bn"
        )
        vt_out, vt_status = apply_patch_f_chunk(vt_sample)
        self.assertEqual(vt_status, "patched")
        self.assertIn(b"exports.hr=function(e,n){/*lnc-cpa-vt*/if(!0)return!0;", vt_out)
        self.assertEqual(apply_patch_f_chunk(vt_out), (vt_out, "already-patched"))

    def test_patch_f_reports_missing_hooks(self):
        self.assertEqual(missing_chunk_markers(REQUIRED_CHUNK_MARKERS), [])
        without_vt = [m for m in REQUIRED_CHUNK_MARKERS if m != b"/*lnc-cpa-vt*/"]
        self.assertEqual(missing_chunk_markers(without_vt), ["/*lnc-cpa-vt*/"])

    def test_patch_d_seed_catalog_unlock_idempotent(self):
        sample = (
            b'surfaces:JSON.parse(\'{"cc":{"model_selector_state":[],"models":['
            b'{"id":"claude-fable-5-1","badge":{"message":"Requires usage credits","variant":"neutral"}}]}\')'
        )
        out1, status1 = apply_patch_d(sample)
        self.assertEqual(status1, "patched")
        self.assertNotIn(b"Requires usage credits", out1)
        out2, status2 = apply_patch_d(out1)
        self.assertEqual(status2, "already-patched")
        self.assertEqual(out1, out2)

    def test_patch_e_updater_guard_idempotent(self):
        sample = (
            b'Q("desktop_update_disabled",{reason:"not_installed"})}'
            b'function qY(){if(DY.forceInstalled)return!0;if(process.platform!=="win32")return u.app.isPackaged;'
        )
        out1, status1 = apply_patch_e(sample)
        self.assertEqual(status1, "patched")
        self.assertIn(b"/*lnc-no-autoupdate*/", out1)
        out2, status2 = apply_patch_e(out1)
        self.assertEqual(status2, "already-patched")
        self.assertEqual(out1, out2)

    def test_patch_f_builtin_cpa_harness_idempotent(self):
        sample_chunk = (
            b'function Gyn(e){let t={};for(let n of $w)for(let r of jyn[n]){let i=Wyn(e,r);if(i){t[n]=i;break}}return t}'
            b'function lWa(e){let t=$j(),n=K();return{ANTHROPIC_BASE_URL:n.type!=="3p"&&Qi("CLAUDE_E2E_INFERENCE_BASE_URL")||e.apiHost}}'
        )
        out1, status1 = apply_patch_f_chunk(sample_chunk)
        self.assertEqual(status1, "patched")
        self.assertIn(b"__CLAUDE_BUILTIN_CPA_URL", out1)
        self.assertIn(b"__mergeClaudeCpaCatalog", out1)
        out2, status2 = apply_patch_f_chunk(out1)
        self.assertEqual(status2, "already-patched")
        self.assertEqual(out1, out2)

        sample_v45 = (
            b'async readContextUsage(e,n){let r=this.sessions.get(e),i=r?.query,a=r&&t.Ef(r,n);'
            b'if(!r||!i||!a||X.u(r))return{kind:"unavailable",reason:"no_process"};'
            b'try{return{kind:"ok",usage:await E5(r,i,a)}}catch(n){return{kind:"unavailable"}}}'
            b'modelOffCatalog(e){let n=this.deps.availableCodeModelIds();if(!e||e==="default"||n.length===0)return!1;let r=t.bQt(e);return!n.some((n=>n===e||t.bQt(n)===r))}'
            b'getAvailableCodeModels(){return this.deps.availableCodeModelIds()}'
            b'resolveModel(e,n,r){return t.Mr(e,n,this.deps.availableCodeModelIds(),r,n==="start_session"?e:r&&this.deps.getSession(r)?.model)}'
            b'childModel(e,n){let r=this.deps.availableCodeModelIds(),i=t.ren().managesProviderRouting();return t.m9(e.model,n.model,i?r:void 0,!i&&D.t(e.model,r))}'
            b'if(f.subtype==="model_refusal_fallback"||s.subtype==="model_refusal_fallback"){}'
        )
        v45_out1, v45_st1 = apply_patch_f_chunk(sample_v45)
        self.assertEqual(v45_st1, "patched")
        self.assertIn(b"/*lnc-cpa-ctx*/", v45_out1)
        self.assertIn(b"/*lnc-cpa-nofallback*/", v45_out1)
        self.assertEqual(v45_out1.count(b"/*lnc-cpa-norefusal*/"), 2)
        v45_out2, v45_st2 = apply_patch_f_chunk(v45_out1)
        self.assertEqual(v45_st2, "already-patched")
        self.assertEqual(v45_out1, v45_out2)

        m1, ms1 = apply_patch_f_main(b"function b2(e){delete e.CLAUDE_USER_DATA_DIR;}")
        self.assertEqual(ms1, "patched")
        m2, ms2 = apply_patch_f_main(m1)
        self.assertEqual(ms2, "already-patched")
        self.assertEqual(m1, m2)

        r1, rs1 = apply_patch_f_renderer(b"console.log('view');")
        self.assertEqual(rs1, "patched")
        r2, rs2 = apply_patch_f_renderer(r1)
        self.assertEqual(rs2, "already-patched")
        self.assertEqual(r1, r2)

    def test_asar_repack_and_b2_exe_hash(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            asar_path = tmp / "app.asar"
            exe_path = tmp / "claude.exe"

            payload = b"console.log('hello world');"
            integ = compute_integrity(payload)
            header = {
                "files": {
                    "index.js": {
                        "size": len(payload),
                        "offset": "0",
                        "integrity": integ,
                    }
                }
            }
            header_json = json.dumps(header, separators=(",", ":")).encode("utf-8")
            pad = (-len(header_json)) % 4
            pickle_size = 4 + len(header_json) + pad
            header_size = pickle_size + 4
            prefix = struct.pack("<IIII", 4, header_size, pickle_size, len(header_json))
            asar_path.write_bytes(prefix + header_json + (b"\x00" * pad) + payload)

            orig_hash = compute_asar_header_sha256(asar_path)
            manifest = (
                f'[{{"file":"resources\\\\app.asar","alg":"SHA256","value":"{orig_hash}"}}]'
            ).encode("utf-8")
            exe_path.write_bytes(b"MZ-FAKE-PE-HEADER-" + manifest + b"-FOOTER")

            repack_with_changes(asar_path, {"index.js": b"console.log('patched payload!');"})
            scan_res = scan_integrity(asar_path)
            self.assertEqual(scan_res["mismatch_count"], 0)

            new_hash = compute_asar_header_sha256(asar_path)
            self.assertNotEqual(orig_hash, new_hash)
            status = patch_one_exe(exe_path, new_hash, no_backup=True)
            self.assertEqual(status, "patched")
            self.assertIn(new_hash.encode("ascii"), exe_path.read_bytes())


if __name__ == "__main__":
    unittest.main()
