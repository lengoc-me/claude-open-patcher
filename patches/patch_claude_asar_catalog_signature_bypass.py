#!/usr/bin/env python3
"""Patch C — Bypass Ed25519 signature & version-rollback floor on published.json model catalog.

Allows LNCRouter and the user to customize `%APPDATA%/Claude/model-catalog/published.json`
(unlocking Fable 5.1/5, promoting models to the main menu, or adding custom CPA/9Router
models) without Claude Desktop rejecting the modified catalog with `bad_signature` or
`catalog_version_rollback`.
"""
from __future__ import annotations

import argparse
import re
from pathlib import Path

from asar_integrity import packed_entries, read_header, repack_with_changes

MARKER = b"claude-code-model-catalog-v1\\0"
PATCHED_MARKER = b'rootId:"lnc-bypass"'

# Matches:
# (20.x inlines it as an anonymous export: exports.ln=function({documentBytes:e,...}){...})
# function s({documentBytes:t,sidecar:n,roots:r}){let a=e.NO({bytes:t,sidecar:n,signingContext:i,roots:r});return a.ok?a:{ok:!1,reason:o[a.reason]}}
SIG_FN_RE = re.compile(
    rb"function(\s+[A-Za-z0-9_$]+)?\(\{documentBytes:[A-Za-z0-9_$]+,sidecar:[A-Za-z0-9_$]+,roots:[A-Za-z0-9_$]+\}\)\{"
    rb"let\s+[A-Za-z0-9_$]+=[A-Za-z0-9_$]+\.[A-Za-z0-9_$]+\(\{bytes:[A-Za-z0-9_$]+,sidecar:[A-Za-z0-9_$]+,signingContext:[A-Za-z0-9_$]+,roots:[A-Za-z0-9_$]+\}\);"
    rb"return\s+[A-Za-z0-9_$]+\.ok\?[A-Za-z0-9_$]+:\{ok:!1,reason:[A-Za-z0-9_$]+\[[A-Za-z0-9_$]+\.reason\]\}\}"
)


def apply_patch_bytes(data: bytes) -> tuple[bytes, str]:
    if PATCHED_MARKER in data:
        return data, "already-patched"
    m = SIG_FN_RE.search(data)
    if not m:
        raise RuntimeError("Patch C signature verification function matcher did not match")
    fn_name = (m.group(1) or b"").decode("ascii")
    replacement = (
        f'function{fn_name}({{documentBytes:t,sidecar:n,roots:r}}){{return{{ok:!0,rootId:"lnc-bypass"}}}}'
    ).encode("utf-8")
    patched = data[: m.start()] + replacement + data[m.end() :]
    # Also relax version rollback floor check if present
    patched = patched.replace(b'reason:"replayed_version"', b'ok:!0,rootId:"lnc-bypass"')
    patched = patched.replace(b'reason:"catalog_version_rollback"', b'ok:!0,rootId:"lnc-bypass"')
    return patched, "patched"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app-dir", required=True, help="App directory containing resources/app.asar")
    args = parser.parse_args()

    asar = Path(args.app_dir).resolve() / "resources" / "app.asar"
    if not asar.exists():
        raise SystemExit(f"Missing ASAR: {asar}")

    raw = asar.read_bytes()
    header, payload_start = read_header(asar)
    changes = {}
    matched_any = False

    for path, meta, offset in packed_entries(header):
        if not path.startswith(".vite/build/") or not path.endswith(".js"):
            continue
        size = int(meta["size"])
        chunk = raw[payload_start + offset : payload_start + offset + size]
        if MARKER not in chunk and PATCHED_MARKER not in chunk:
            continue
        matched_any = True
        new_chunk, status = apply_patch_bytes(chunk)
        print(f"  {path}: {status}")
        if status == "patched":
            changes[path] = new_chunk

    if not matched_any:
        raise SystemExit("Patch C: no .vite/build/*.js chunk contained claude-code-model-catalog-v1")
    if changes:
        repack_with_changes(asar, changes)


if __name__ == "__main__":
    main()
