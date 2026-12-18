# Apply all Claude Desktop patches to an extracted app directory.
#
# Usage:
#   .\apply-all-patches.ps1 -AppDir 'C:\path\to\extracted\app'
#
# Expects the AppDir to contain:
#   <AppDir>\claude.exe
#   <AppDir>\resources\app.asar

[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)]
    [string]$AppDir,

    [switch]$SkipA,
    [switch]$SkipC,
    [switch]$SkipD,
    [switch]$SkipE,
    [switch]$SkipF,

    [string]$UpstreamTag,
    [string]$ModsSourceDir = ''
)

$ErrorActionPreference = 'Stop'

$AppDir = (Resolve-Path -LiteralPath $AppDir).Path
$asar = Join-Path $AppDir 'resources\app.asar'
$exe  = Join-Path $AppDir 'claude.exe'

if (-not (Test-Path -LiteralPath $asar)) { throw "Missing asar: $asar" }
if (-not (Test-Path -LiteralPath $exe))  { throw "Missing claude.exe: $exe" }

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$patchesDir = Join-Path $scriptDir 'patches'

function Run-Patch($pyName, $argList, $label) {
    $py = Join-Path $patchesDir $pyName
    if (-not (Test-Path -LiteralPath $py)) { throw "Missing patcher: $py" }
    Write-Host ""
    Write-Host "==> $label ($pyName)" -ForegroundColor Cyan
    & python $py @argList
    if ($LASTEXITCODE -ne 0) { throw "$label FAILED (exit $LASTEXITCODE)" }
}

if (-not $SkipA) {
    Run-Patch 'patch_claude_asar_v8_compile_cache.py' @('--app-dir', $AppDir) 'Patch A — Disable stale V8 .jsc compile-cache override'
}

if (-not $SkipC) {
    Run-Patch 'patch_claude_asar_catalog_signature_bypass.py' @('--app-dir', $AppDir) 'Patch C — Bypass Ed25519 signature & version floor on published.json catalog'
}

if (-not $SkipD) {
    Run-Patch 'patch_claude_asar_seed_catalog_unlock.py' @('--app-dir', $AppDir) 'Patch D — Unlock Fable 5.1 & Fable 5 credits badge in seed catalog'
}

if (-not $SkipE) {
    Run-Patch 'patch_claude_asar_updater_guard.py' @('--app-dir', $AppDir) 'Patch E — Guard patched build against silent unpatched background overwrite'
}

if (-not $SkipF) {
    Run-Patch 'patch_claude_asar_builtin_cpa_harness.py' @('--app-dir', $AppDir) 'Patch F — Built-in CPA / External API Harness & Proxy Env Passthrough'
}

# Verify ASAR entry & block SHA256 integrity
Run-Patch 'asar_integrity.py' @($asar) 'ASAR packed file/block integrity gate'

# Patch B2 — Rewrite embedded resources\app.asar header SHA256 in claude.exe
# Must run AFTER all ASAR-mutating patches (A..E) so the hash matches the final ASAR.
Run-Patch 'patch_claude_exe_asar_integrity_hash.py' @('--exe', $exe, '--app-dir', $AppDir, '--no-backup') 'Patch B2 — Rewrite embedded app.asar header SHA256 in claude.exe'

Write-Host ""
Write-Host "All requested Claude Desktop patches applied successfully." -ForegroundColor Green
Write-Host "Asar: $asar"
Write-Host "Exe : $exe"

$repoModsDir = if ($ModsSourceDir) { $ModsSourceDir } else { Join-Path $scriptDir 'runtime\mods' }
if (Test-Path -LiteralPath $repoModsDir) {
    $targetModsDir = Join-Path $AppDir 'tools\mods'
    if (Test-Path -LiteralPath $targetModsDir) { Remove-Item -Recurse -Force -LiteralPath $targetModsDir }
    New-Item -ItemType Directory -Force -Path $targetModsDir | Out-Null
    Copy-Item -Recurse -Force -Path (Join-Path $repoModsDir '*') -Destination $targetModsDir
    Write-Host "==> Bundled external plugin mods -> $targetModsDir" -ForegroundColor Cyan
}