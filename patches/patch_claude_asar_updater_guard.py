#!/usr/bin/env python3
"""Patch E — Guard patched portable build against silent unpatched background auto-updates.

Patches `function qY(){if(DY.forceInstalled)return!0;` in `.vite/build/index.chunk-*.js`
so background auto-updates do not overwrite the patched build unless `DY.forceInstalled`
is explicitly enabled, while keeping `Update-Claude.ps1` and CI auto-repatch active.
"""
from __future__ import annotations

import argparse
import re
from pathlib import Path

from asar_integrity import packed_entries, read_header, repack_with_changes

ANCHOR = b"desktop_update_disabled"
PATCHED_MARKER = b'/*lnc-no-autoupdate*/'

UPDATER_CHECK_RE = re.compile(
    rb"function\s+([A-Za-z0-9_$]+)\(\)\{if\(([A-Za-z0-9_$]+)\.forceInstalled\)return!0;if\(process\.platform!==\"win32\"\)"
)


def apply_patch_bytes(data: bytes) -> tuple[bytes, str]:
    if PATCHED_MARKER in data:
        return data, "already-patched"
    m = UPDATER_CHECK_RE.search(data)
    if not m:
        raise RuntimeError("Patch E updater check matcher did not match")
    fn_name = m.group(1).decode("ascii")
    cfg_var = m.group(2).decode("ascii")
    replacement = (
        f'function {fn_name}(){{/*lnc-no-autoupdate*/if(!{cfg_var}.forceInstalled)return!1;if(process.platform!=="win32")'
    ).encode("utf-8")
    patched = data[: m.start()] + replacement + data[m.end() :]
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
    matched = False

    for path, meta, offset in packed_entries(header):
        if not path.startswith(".vite/build/") or not path.endswith(".js"):
            continue
        size = int(meta["size"])
        chunk = raw[payload_start + offset : payload_start + offset + size]
        if ANCHOR not in chunk and PATCHED_MARKER not in chunk:
            continue
        if not UPDATER_CHECK_RE.search(chunk) and PATCHED_MARKER not in chunk:
            continue
        matched = True
        new_chunk, status = apply_patch_bytes(chunk)
        print(f"  {path}: {status}")
        if status == "patched":
            changes[path] = new_chunk

    if not matched:
        raise SystemExit("Patch E: updater check function not found in any .vite/build/*.js chunk")
    if changes:
        repack_with_changes(asar, changes)


if __name__ == "__main__":
    main()
