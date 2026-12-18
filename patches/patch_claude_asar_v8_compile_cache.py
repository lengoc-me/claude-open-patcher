#!/usr/bin/env python3
"""Patch A — Disable stale V8 .jsc compile-cache override in .vite/build/index.pre.js.

Claude Desktop bundles precompiled V8 bytecode (.jsc) inside `compile-cache/`.
Because Node's `vm.Script(..., { cachedData })` validates only the source byte length
(not SHA256), any same-length or modified JS chunk in `.vite/build/` could be shadowed
by stale V8 bytecode unless `compile-cache` lookup is redirected to `compile-nocac`.
"""
from __future__ import annotations

import argparse
from pathlib import Path

from asar_integrity import packed_entries, read_header, repack_with_changes

TARGET_FILE = ".vite/build/index.pre.js"
OLD_TOKEN = b'"compile-cache"'
NEW_TOKEN = b'"compile-nocac"'


def apply_patch_bytes(data: bytes) -> tuple[bytes, str]:
    if NEW_TOKEN in data and OLD_TOKEN not in data:
        return data, "already-patched"
    if OLD_TOKEN not in data:
        raise RuntimeError(f"Patch A anchor {OLD_TOKEN!r} not found in {TARGET_FILE}")
    patched = data.replace(OLD_TOKEN, NEW_TOKEN)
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
    status = "not-found"

    for path, meta, offset in packed_entries(header):
        if path == TARGET_FILE:
            size = int(meta["size"])
            chunk = raw[payload_start + offset : payload_start + offset + size]
            new_chunk, status = apply_patch_bytes(chunk)
            if status == "patched":
                changes[path] = new_chunk
            break

    if status == "not-found":
        raise SystemExit(f"Missing {TARGET_FILE} in {asar}")
    if changes:
        repack_with_changes(asar, changes)
    print(f"  {TARGET_FILE}: {status}")


if __name__ == "__main__":
    main()
