#!/usr/bin/env python3
"""Integrity-aware ASAR reader, repacker, and read-only integrity gate for Claude Desktop."""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import struct
from pathlib import Path

DEFAULT_BLOCK_SIZE = 4 * 1024 * 1024  # 4 MiB standard Electron ASAR block size


def walk(node: dict, prefix: str = ""):
    for name, meta in node.get("files", {}).items():
        path = f"{prefix}/{name}" if prefix else name
        if "files" in meta:
            yield from walk(meta, path)
        else:
            yield path, meta


def read_header(asar: Path) -> tuple[dict, int]:
    with asar.open("rb") as f:
        prefix = f.read(16)
        if len(prefix) != 16:
            raise ValueError(f"Truncated ASAR prefix in {asar}")
        first, header_size, pickle_size, json_size = struct.unpack("<IIII", prefix)
        if first != 4 or json_size <= 0:
            raise ValueError(f"Invalid ASAR header prefix in {asar}")
        header_bytes = f.read(json_size)
        header = json.loads(header_bytes.decode("utf-8"))
        payload_start = 8 + header_size
        return header, payload_start


def packed_entries(header: dict):
    entries = []
    for path, meta in walk(header):
        if meta.get("unpacked") or "link" in meta:
            continue
        entries.append((path, meta, int(meta["offset"])))
    entries.sort(key=lambda item: item[2])
    return entries


def compute_integrity(data: bytes, block_size: int = DEFAULT_BLOCK_SIZE) -> dict:
    file_hash = hashlib.sha256(data).hexdigest()
    blocks = []
    if len(data) == 0:
        blocks.append(hashlib.sha256(b"").hexdigest())
    else:
        for i in range(0, len(data), block_size):
            blocks.append(hashlib.sha256(data[i : i + block_size]).hexdigest())
    return {
        "algorithm": "SHA256",
        "hash": file_hash,
        "blockSize": block_size,
        "blocks": blocks,
    }


def repack_with_changes(asar: Path, changes: dict[str, bytes]) -> list[str]:
    """Repack ASAR with updated entry bytes (supports both same-length and variable-length changes)
    and recomputes per-file and per-block SHA256 hashes + offsets."""
    if not changes:
        return []

    raw = asar.read_bytes()
    header, payload_start = read_header(asar)
    ordered = packed_entries(header)

    new_payload_parts = []
    current_offset = 0
    modified_paths = []

    for path, meta, old_offset in ordered:
        old_size = int(meta["size"])
        if path in changes:
            data = changes[path]
            modified_paths.append(path)
        else:
            data = raw[payload_start + old_offset : payload_start + old_offset + old_size]

        meta["offset"] = str(current_offset)
        meta["size"] = len(data)
        if "integrity" in meta:
            bs = int(meta["integrity"].get("blockSize", DEFAULT_BLOCK_SIZE))
            meta["integrity"] = compute_integrity(data, bs)

        new_payload_parts.append(data)
        current_offset += len(data)

    header_json = json.dumps(header, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    json_size = len(header_json)
    pad_len = (-json_size) % 4
    pickle_size = 4 + json_size + pad_len
    header_size = pickle_size + 4

    prefix = struct.pack("<IIII", 4, header_size, pickle_size, json_size)
    tmp = asar.with_suffix(".asar.tmp")
    with tmp.open("wb") as out:
        out.write(prefix)
        out.write(header_json)
        if pad_len:
            out.write(b"\x00" * pad_len)
        for part in new_payload_parts:
            out.write(part)

    tmp.replace(asar)
    return sorted(modified_paths)


def scan_integrity(asar: Path) -> dict:
    result = {
        "checked": 0,
        "without_integrity": 0,
        "unpacked": 0,
        "mismatch_count": 0,
        "mismatched": [],
    }

    def fail(path: str, problem: str):
        result["mismatch_count"] += 1
        if len(result["mismatched"]) < 100:
            result["mismatched"].append(f"{path}: {problem}")

    try:
        with asar.open("rb") as stream:
            length = asar.stat().st_size
            prefix = stream.read(16)
            if len(prefix) != 16:
                raise ValueError("truncated ASAR prefix")
            first, header_size, pickle_size, json_size = struct.unpack("<IIII", prefix)
            if (
                first != 4
                or json_size <= 0
                or json_size > 64 * 1024 * 1024
                or header_size != pickle_size + 4
                or pickle_size != 4 + json_size + (-json_size % 4)
                or 8 + header_size > length
            ):
                raise ValueError("invalid ASAR header sizes")
            header = json.loads(stream.read(json_size))
            payload_start = 8 + header_size
            for path, meta in walk(header):
                if meta.get("unpacked"):
                    result["unpacked"] += 1
                    continue
                if "link" in meta:
                    continue
                offset = int(meta["offset"])
                size = int(meta["size"])
                if payload_start + offset + size > length:
                    fail(path, "packed extent exceeds archive")
                    continue
                integrity = meta.get("integrity")
                if integrity is None:
                    result["without_integrity"] += 1
                    continue
                block_size = int(integrity.get("blockSize", DEFAULT_BLOCK_SIZE))
                blocks = integrity.get("blocks", [])
                digest = integrity.get("hash", "")
                result["checked"] += 1
                count = max(1, (size + block_size - 1) // block_size)
                problems = []
                if len(blocks) != count:
                    problems.append(f"block-count ({len(blocks)} vs {count})")
                file_hash = hashlib.sha256()
                stream.seek(payload_start + offset)
                remaining = size
                for index in range(count):
                    block_hash = hashlib.sha256()
                    in_block = min(block_size, remaining)
                    while in_block:
                        chunk = stream.read(min(in_block, 1024 * 1024))
                        if not chunk:
                            raise ValueError("unexpected EOF in packed payload")
                        file_hash.update(chunk)
                        block_hash.update(chunk)
                        remaining -= len(chunk)
                        in_block -= len(chunk)
                    if index < len(blocks) and block_hash.hexdigest() != blocks[index]:
                        if "block-hash" not in problems:
                            problems.append("block-hash")
                if file_hash.hexdigest() != digest:
                    problems.append("file-hash")
                if problems:
                    fail(path, ", ".join(problems))
    except Exception as exc:
        fail("(archive)", str(exc))
    return result


def require_integrity(asar: Path) -> dict:
    result = scan_integrity(asar)
    print(
        f"ASAR entry integrity: checked {result['checked']} files; "
        f"mismatched {result['mismatch_count']}; unpacked {result['unpacked']}; "
        f"without integrity {result['without_integrity']}"
    )
    if result["mismatch_count"]:
        for problem in result["mismatched"]:
            print(f"  FAIL: {problem}")
        raise SystemExit(1)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("asar", type=Path)
    args = parser.parse_args()
    require_integrity(args.asar)


if __name__ == "__main__":
    main()
