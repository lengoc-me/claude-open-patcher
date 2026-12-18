<div align="center">
  <img src="./assets/cover-banner.png" alt="Claude Open Patcher" width="100%" />

  <h1>Claude Open Patcher</h1>

  <p>
    <img src="https://img.shields.io/badge/release-v1.0.0-c084fc?style=flat-square" alt="Release v1.0.0" />
    <img src="https://img.shields.io/badge/license-MIT-2563eb?style=flat-square" alt="MIT License" />
    <img src="https://img.shields.io/badge/python-%3E%3D%203.11-0f172a?style=flat-square" alt="Python >= 3.11" />
    <img src="https://img.shields.io/badge/binaries-Zero%20Proprietary%20Binaries-059669?style=flat-square" alt="Zero Binaries" />
  </p>

  <p>
    Open-Core Layer 0/1 ModLoader, ASAR &amp; PE SHA-256 integrity recalculator, V8 compile-cache guard, and external LLM provider gateway patch scripts for your locally unpacked <strong>Claude Desktop</strong> on Windows.
  </p>
</div>

---

## What You Get

- **Portable Layer 0/1 ModLoader** — Loads user-space main and renderer mods from `%APPDATA%\Claude\mods` and `<AppDir>\tools\mods` so customizations persist cleanly across upstream releases.
- **V8 `.jsc` Compile-Cache & Integrity Handling** — Prevents stale bytecode cache mismatches, recomputes ASAR block hashes, and updates the embedded SHA-256 header digest inside `claude.exe`.
- **Silent Background Overwrite Protection** — Guards your patched portable installation from being silently overwritten in the background by unpatched auto-updater tasks.
- **Built-In External LLM Provider Gateway** — Route custom models to OpenAI-compatible or Anthropic-compatible endpoints alongside your native Claude subscription models.
- **100% Pure Source Scripts** — Distributes zero Anthropic executables or `.asar` files; all patching runs locally on your own unpacked official Windows package.

---

## Screenshots

<div align="center">
  <img src="./assets/screenshot-modloader-runtime.png" alt="Claude Desktop on Windows running with Layer 0/1 ModLoader extensions" width="88%" />
  <p><em>Real capture of Claude Desktop on Windows running user-space Layer 1 UI extensions loaded by Claude Open Patcher.</em></p>
</div>

---

## Quick Start

**Prerequisites:** Windows 10/11 (x64), Python `>= 3.11`, PowerShell, and an extracted local copy of your official Claude Desktop app folder (`claude.exe` + `resources\app.asar`).

1. **Clone Claude Open Patcher:**
   ```powershell
   git clone https://github.com/lengoc-me/claude-open-patcher.git
   cd claude-open-patcher
   ```

2. **Run the patch pipeline on your local extracted app directory:**
   ```powershell
   pwsh ./apply-all-patches.ps1 -AppDir "C:\Path\To\Your\Extracted\ClaudeApp"
   ```

3. **Launch `claude.exe` from your portable folder:**
   - Optional user-space mods placed in `%APPDATA%\Claude\mods` load automatically on startup.

---

## Everyday Usage

| Workflow | Command |
| :--- | :--- |
| Apply all Open-Core patches + PE integrity hash | `pwsh ./apply-all-patches.ps1 -AppDir "C:\ClaudePortable"` |
| Bundle a custom downstream `mods/` overlay while patching | `pwsh ./apply-all-patches.ps1 -AppDir "C:\ClaudePortable" -ModsSourceDir "D:\my-claude-mods"` |
| Verify ASAR entry & block SHA-256 integrity | `python patches/asar_integrity.py "C:\ClaudePortable\resources\app.asar"` |
| Run unit tests & public-source hygiene check | `python patches/verify_public_source.py` |

---

## Security & Privacy

- **Zero Redistributed Upstream Binaries** — Pure MIT-licensed Python, PowerShell, and JavaScript patch scripts only.
- **Local-Only Execution** — Optional external LLM routing runs strictly on local loopback inside your own desktop process with zero telemetry.
- **Automated Hygiene Verification** — Checked on every commit by `patches/verify_public_source.py` to guarantee zero secrets, private domains, LAN IPs, or personal user paths.

---

<details>
<summary><strong>Advanced &amp; Developer Reference</strong></summary>

### Architecture & Patch Pipeline

<img src="./assets/architecture-diagram.png" alt="Claude Open Patcher Architecture" width="100%" />

| Patch Stage | Script | Role |
| :--- | :--- | :--- |
| **Patch A** | `patch_claude_asar_v8_compile_cache.py` | Disables stale V8 `.jsc` bytecode cache override on modified JS bundles. |
| **Patch C** | `patch_claude_asar_catalog_signature_bypass.py` | Allows custom & updated model catalog entries past static signature/floor checks. |
| **Patch D** | `patch_claude_asar_seed_catalog_unlock.py` | Unlocks seed catalog capability metadata. |
| **Patch E** | `patch_claude_asar_updater_guard.py` | Prevents silent background auto-updater overwrite of portable builds. |
| **Patch F** | `patch_claude_asar_builtin_cpa_harness.py` | Mounts Layer 0/1 external mod loader and loopback external-provider gateway. |
| **Integrity + B2** | `asar_integrity.py` + `patch_claude_exe_asar_integrity_hash.py` | Verifies ASAR block hashes and rewrites the embedded header SHA-256 in `claude.exe`. |

### Running the Test Suite

```powershell
python patches/verify_public_source.py
python -m unittest discover -s patches -p "test_claude_patches.py" -v
```

</details>

---

## License

Copyright © 2026 lengoc-me. Released under the [MIT License](./LICENSE).
