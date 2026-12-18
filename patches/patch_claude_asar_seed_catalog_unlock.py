#!/usr/bin/env python3
"""Patch D — Unlock Fable 5.1 & Fable 5 'Requires usage credits' badge in embedded seed catalog.

Ensures that even before external `published.json` is loaded, the built-in seed catalog
inside `.vite/build/index.chunk-*.js` has `"Requires usage credits"` badges removed on
Fable 5.1 and Fable 5.
"""
from __future__ import annotations

import argparse
from pathlib import Path

from asar_integrity import packed_entries, read_header, repack_with_changes

SEED_ANCHOR = b'surfaces:JSON.parse(\'{"cc":{"model_selector_state"'
CREDITS_BADGE = b',"badge":{"message":"Requires usage credits","variant":"neutral"}'


def apply_patch_bytes(data: bytes) -> tuple[bytes, str]:
    if SEED_ANCHOR not in data:
        return data, "skip"
    if CREDITS_BADGE not in data:
        return data, "already-patched"
    patched = data.replace(CREDITS_BADGE, b"")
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
        if SEED_ANCHOR not in chunk:
            continue
        matched = True
        new_chunk, status = apply_patch_bytes(chunk)
        print(f"  {path}: {status}")
        if status == "patched":
            changes[path] = new_chunk

    if not matched:
        raise SystemExit("Patch D: seed catalog anchor not found in any .vite/build/*.js chunk")
    if changes:
        repack_with_changes(asar, changes)


if __name__ == "__main__":
    main()
