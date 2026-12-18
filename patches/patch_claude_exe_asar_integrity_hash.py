#!/usr/bin/env python3
"""Patch B2 — Rewrite the embedded app.asar / ion-dist.asar header SHA256 inside claude.exe.

Claude Desktop embeds an ElectronAsarIntegrity manifest inside claude.exe:
  [{"file":"resources\\\\app.asar","alg":"SHA256","value":"<64-hex>"},
   {"file":"resources\\\\ion-dist.asar","alg":"SHA256","value":"<64-hex>"}]

The value validated by Electron at startup is the SHA256 of the ASAR *header JSON*
(at byte offset 16, length `json_len`).
This script must run AFTER all ASAR-mutating patches so `claude.exe` carries the
exact header hash of the final `resources/app.asar`.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import struct
from pathlib import Path

ANCHOR_VARIANTS = [
    b'[{"file":"resources\\\\app.asar"',
    b'[{"file":"resources\\app.asar"',
    b'[{"file":"resources/app.asar"',
]


def compute_asar_header_sha256(asar_path: Path) -> str:
    with asar_path.open("rb") as f:
        head = f.read(16)
    if len(head) != 16:
        raise SystemExit(f"ASAR too small to hold a header: {asar_path}")
    _u0, _header_size, _payload_size, json_len = struct.unpack_from("<4I", head, 0)
    if json_len <= 0 or json_len > (1 << 30):
        raise SystemExit(f"Implausible ASAR header json_len={json_len} in {asar_path}")
    h = hashlib.sha256()
    with asar_path.open("rb") as f:
        f.seek(16)
        remaining = json_len
        while remaining:
            chunk = f.read(min(1 << 20, remaining))
            if not chunk:
                raise SystemExit("ASAR truncated while reading header JSON")
            h.update(chunk)
            remaining -= len(chunk)
    return h.hexdigest()


def find_manifest_anchor(data: bytes) -> int:
    for variant in ANCHOR_VARIANTS:
        p = data.find(variant)
        if p >= 0:
            return p
    return -1


def patch_one_exe(exe_path: Path, new_hash: str, no_backup: bool = True) -> str:
    data = bytearray(exe_path.read_bytes())
    anchor_pos = find_manifest_anchor(bytes(data))
    if anchor_pos < 0:
        return "no-manifest"

    tail = data[anchor_pos : anchor_pos + 1024]
    try:
        end_bracket = tail.index(b"]")
        manifest_bytes = bytes(tail[: end_bracket + 1])
        manifest = json.loads(manifest_bytes.decode("utf-8", errors="strict"))
    except Exception as exc:
        raise SystemExit(f"{exe_path.name}: could not parse embedded manifest near {anchor_pos}: {exc}")

    target = next((m for m in manifest if "app.asar" in m.get("file", "")), None)
    if target is None:
        raise SystemExit(f"{exe_path.name}: embedded manifest contains no app.asar entry")

    old_hash = target.get("value", "")
    if len(old_hash) != 64 or any(c not in "0123456789abcdef" for c in old_hash):
        raise SystemExit(f"{exe_path.name}: unexpected embedded hash format: {old_hash!r}")

    if old_hash == new_hash:
        return "already-correct"

    old_bytes = old_hash.encode("ascii")
    new_bytes = new_hash.encode("ascii")
    idx = data.find(old_bytes, anchor_pos)
    if idx < 0:
        raise SystemExit(f"{exe_path.name}: embedded hash string not found near manifest anchor")

    if not no_backup:
        backup = exe_path.with_name(exe_path.name + ".bak-before-exe-hash")
        if not backup.exists():
            shutil.copy2(exe_path, backup)

    data[idx : idx + 64] = new_bytes
    exe_path.write_bytes(bytes(data))

    verify = exe_path.read_bytes()
    assert new_bytes in verify[anchor_pos : anchor_pos + 1024], f"{exe_path.name}: verification failed"
    print(f"  {exe_path.name}: {old_hash} -> {new_hash}")
    return "patched"


def main() -> None:
    parser = argparse.ArgumentParser(description="Rewrite embedded app.asar header SHA256 in claude.exe")
    parser.add_argument("--exe", required=True, help="Path to claude.exe")
    parser.add_argument("--app-dir", required=True, help="App directory containing resources/app.asar")
    parser.add_argument("--no-backup", action="store_true", default=True, help="Skip creating .bak-before-exe-hash (default)")
    parser.add_argument("--backup", action="store_false", dest="no_backup", help="Create .bak-before-exe-hash before modifying exe")
    args = parser.parse_args()

    exe_path = Path(args.exe).resolve()
    app_dir = Path(args.app_dir).resolve()
    asar_path = app_dir / "resources" / "app.asar"

    if not exe_path.exists():
        raise SystemExit(f"Missing exe: {exe_path}")
    if not asar_path.exists():
        raise SystemExit(f"Missing asar: {asar_path}")

    new_hash = compute_asar_header_sha256(asar_path)
    status = patch_one_exe(exe_path, new_hash, args.no_backup)
    print(f"Target app.asar header hash: {new_hash} ({status})")


if __name__ == "__main__":
    main()
