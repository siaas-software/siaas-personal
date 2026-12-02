# Exact-source Windows corrective retest — no GPU authorization

> Completed for e152763 on December 2. See the [reviewed native receipt](rc7-windows-corrective-acceptance.md). Retain the steps below for reproducibility. Reuse the qualified build for the separate bounded image trial.

This handoff replaces the old UI-only bootstrap for changed source. It preserves the December 2 f67fa74 UI PASS, archive `227084675148f2af849464415ba802d82c7bb5ad055b49b6e4eb320f8a631e83`, and prior native worker evidence. It does not claim that those runs validated the following candidate.

| Identity | Value |
| --- | --- |
| Corrective application commit | `e152763cb8389daa1170deac45f0a5d8a942984e` |
| Tree | `88bb2118371e524dc005c85edcdbb7f2fa1eaf73` |
| GitHub source ZIP SHA-256 | `6057d5ae6a1c350c00cf60cb4262fec14cecc90987818093d8be8aa2dc3ae343` |
| Source verification | ZIP CRC and all 795 Git blob identities independently verified |
| Worker, unchanged Go source | `4ec90a855b06c6dea378e013eb91b4bf014bed0e76606cb80602f3e3fb4e1bea` |
| Runtime | Windows x64; PowerShell 7.6.10; official portable Node 24.22.0 / npm 11.19.1 |
| Locked UI/tooling | Electron 44.9.3; Playwright 1.63.0 and its exact `browsers.json` Chromium revision; tar 8.0.5 direct helper |

Rebuild is mandatory because application/Gateway/schema and helper dependencies changed. Reuse verified download caches, not the old node_modules/build tree. No Go reinstall, worker rebuild, unchanged monitor retest or GPU execution is needed. The runner retains independent Chromium and Electron outcomes and failure screenshots/traces. Full native matrix and final L3 are still separate gates.

## Automated retest — executable now, without inference

Close other SIAAS windows normally; use a non-elevated native PowerShell 7.6.10 window. Keep historical sources/profiles/evidence. This creates a fresh exact-source directory and disposable test profiles. No system Node/Git is required. If a checksum/source/runtime fails, stop rather than substituting a branch tip.

```powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
if (!$IsWindows -or [Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') { throw 'Windows x64 required' }
if ($PSVersionTable.PSVersion.ToString() -ne '7.6.10') { throw 'Use qualified PowerShell 7.6.10' }
$candidate = 'e152763cb8389daa1170deac45f0a5d8a942984e'
$tree = '88bb2118371e524dc005c85edcdbb7f2fa1eaf73'
$expected = '6057d5ae6a1c350c00cf60cb4262fec14cecc90987818093d8be8aa2dc3ae343'
$worker = (Get-Item -LiteralPath (Read-Host 'Previously qualified windows-media-worker.exe')).FullName
if ((Get-FileHash -LiteralPath $worker).Hash -ine '4ec90a855b06c6dea378e013eb91b4bf014bed0e76606cb80602f3e3fb4e1bea') { throw 'Worker mismatch' }
$cache = Join-Path $env:LOCALAPPDATA 'SIAAS-RC7-qualification-cache'
New-Item -ItemType Directory -Force -Path $cache | Out-Null
$zip = Join-Path $cache "$candidate.zip"
if (!(Test-Path -LiteralPath $zip)) { Invoke-WebRequest "https://codeload.github.com/siaas-software/siaas-personal/zip/$candidate" -OutFile $zip }
if ((Get-FileHash -LiteralPath $zip).Hash -ine $expected) { throw 'Source archive mismatch' }
$commit = Invoke-RestMethod "https://api.github.com/repos/siaas-software/siaas-personal/git/commits/$candidate"
if ($commit.sha -cne $candidate -or $commit.tree.sha -cne $tree) { throw 'Commit/tree mismatch' }
$run = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ('siaas-corrective-' + [guid]::NewGuid()))
Expand-Archive -LiteralPath $zip -DestinationPath $run.FullName
$root = Join-Path $run.FullName "siaas-personal-$candidate"
$evidence = Join-Path ([Environment]::GetFolderPath('MyDocuments')) ('SIAAS-RC7-CORRECTIVE-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
try {
    & (Join-Path $root 'scripts/qualify-windows-ui.ps1') -EvidenceDir $evidence -CacheDir $cache -UiRetest -CorrectiveRetest -VerifiedWorkerPath $worker
} finally {
    if (Test-Path -LiteralPath $evidence) {
        @("candidate=$candidate", "tree=$tree", "zipSha256=$expected", 'GPU=NOT AUTHORIZED') | Set-Content (Join-Path $evidence 'source.txt')
    }
    Write-Host "Source: $root"
    Write-Host "Evidence: $evidence"
}
```

The runner verifies/reuses the official portable Node archive, checks npm, runs locked dependency installation, Electron install/build, worker hash reuse and pinned Chromium installation. It runs both UI suites independently, then corrective fixtures, distribution tests, desktop preparation, Windows unpacked packaging, actual packaged dependency inventory and bundled extraction. Every requested stage needs exit 0. A missing stage is NOT RUN. The native fixture subprocess is a bounded Node child; it is **not** a Job Object/GPU qualification. If Windows symlink creation is unavailable, the legitimate symlink subcase is omitted; hostile symlink rejection remains tested. Do not enable Developer Mode or elevate to force this fixture.

After runner success, run the packaged-shell regression below. It uses the package's private Node and fresh profile. It does not install a real model or run inference. Use the already copied, version-verified package runtime; do not locate an arbitrary global Node.

```powershell
Push-Location $root
try {
    $node = Join-Path $root 'dist/win-unpacked/resources/runtime/node.exe'
    if ((& $node -p 'process.versions.node') -ne '24.22.0') { throw 'Packaged runtime mismatch' }
    $oldExe = $env:SIAAS_PACKAGED_EXECUTABLE
    $env:SIAAS_PACKAGED_EXECUTABLE = Join-Path $root 'dist/win-unpacked/SIAAS Personal.exe'
    & $node tests/package-smoke.mjs 2>&1 | Tee-Object -FilePath (Join-Path $evidence 'package-smoke.log')
    $code = $LASTEXITCODE
    "package-smoke exit=$code" | Add-Content (Join-Path $evidence 'results.txt')
    if ($code -ne 0) { throw 'Packaged UI acceptance failed' }
} finally {
    $env:SIAAS_PACKAGED_EXECUTABLE = $oldExe
    Pop-Location
}
```

This unpacked smoke does not replace signed Windows installer clean-install/update/uninstall acceptance. Do not build/publish a release installer or enable Actions as part of this handoff. A failed stage keeps candidate qualification incomplete; do not bypass sandbox, singleton, authorization or integrity controls.

## Targeted manual English acceptance

Use the newly built unpacked application with a NEW disposable profile and no model selected. Record the candidate, Windows scaling, app zoom and screen-reader/version; do not use the historical profile (schema 11 is forward-only for older app builds).

```powershell
$manualProfile = Join-Path $evidence 'manual-profile'
& (Join-Path $root 'dist/win-unpacked/SIAAS Personal.exe') "--user-data-dir=$manualProfile"
```

In a disposable project use `documents.read=Ask` and built-in **List sources**, without Ollama or media generation. Confirm the built-in label is English and existing user-defined Action names remain unchanged. Review the three approval controls with Tab/Shift+Tab and visible focus. Using Windows Narrator or the maintainer's screen reader, verify the region/title, full operation name, parameter disclosure, countdown/expiry information and distinct Approve/Reject/Cancel names; confirm focus remains usable after rejection/cancellation/expiration and another conversation cannot act on the approval. Record each unperformed check NOT RUN. Check the cancellation/expired/rejected/interrupted status and reopening history/trace; never retry a possibly completed operation based only on a transport error.

Existing responsive geometry/layout is unchanged; preserve historical scaling/zoom evidence and run the existing automated matrix. A targeted English visual/focus check is sufficient here unless a failure or changed host configuration requires more. **Manual Italian = NOT APPLICABLE**. Automated EN/IT checks stay enabled; AI response language remains independent of the interface. Complete English screen-reader acceptance remains mandatory and cannot be inferred from automated presence checks.

## Evidence and cleanup

Keep raw logs, screenshots/traces and disposable databases private. Review locally for paths, session tokens, IDs and private content before sharing; publish only sanitized counts/results, source/runtime/digests and timings. Record independent PASS/FAIL/NOT RUN for Chromium, Electron, fixtures, unpacked helper, package smoke, English manual accessibility and installer acceptance. Do not treat `gate.txt` as release approval.

Close the app normally before archiving. Preserve evidence outside disposable profiles. Archive the evidence directory after removing any profile databases/session keys from the shareable copy; retain originals privately. Record ZIP SHA-256 and size. Delete the fresh `$run` and disposable profiles only after successful evidence preservation and process cleanup; do not delete the verified caches, previous worker or historical acceptance archives.

## Separate native media gate — preparation only

The updated [SDXS Vulkan procedure](rc7-windows-image-qualification-2026-12-02.md) uses this exact candidate, unchanged worker/backend/model/hardware pins and original limits. It includes output integrity, process/staging cleanup, separate user cancellation and permission/configuration revocation, with a proposed 2-second Windows observation stop threshold. Its 750 ms executable fixture bound is not native GPU acceptance. Run no GPU operation until affected native UI/accessibility and security gates are reviewed and the maintainer explicitly authorizes specific image cases. No Wan/video weights; the real generative-video gate remains mandatory.
