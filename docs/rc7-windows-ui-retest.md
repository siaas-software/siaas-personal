# Targeted native Windows UI retest

Use native PowerShell 7, non-elevated, on the same host. Preserve the previous evidence ZIP. The successful worker, browser installation and HTTP results belong to adaaddc7461128547b3c2d97812835ac007cb718. This retest uses a fresh verified source directory, the previously qualified worker and the existing download/npm caches. A new npm ci is required because the lockfile patches cross-spawn. A Windows desktop rebuild is required for the CSS change.

The corrected candidate is ccd130b7c24e5ec02955f14d4670520e0e17be29. Its ZIP was compared file by file with its immutable Git tree. If the previous worker file has been removed, retain the evidence and report that prerequisite before proceeding.

```powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
if (!$IsWindows -or [Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') { throw 'Windows x64 required' }
$candidate = 'ccd130b7c24e5ec02955f14d4670520e0e17be29'
$tree = '7983bee5cdc9a2f84efea6a0c269bde3ad97fbbc'
$expected = '4d4a4fb91b5b1b74b4a5559bfc569ca92919699c657f387d609c45b16a81fca5'
$worker = (Get-Item -LiteralPath (Read-Host 'Full path to the previous tested source .next/standalone/scripts/windows-media-worker.exe')).FullName
if ((Get-FileHash -LiteralPath $worker).Hash -ine '4ec90a855b06c6dea378e013eb91b4bf014bed0e76606cb80602f3e3fb4e1bea') { throw 'Previous worker digest mismatch' }
$cache = Join-Path $env:LOCALAPPDATA 'SIAAS-RC7-qualification-cache'
New-Item -ItemType Directory -Force $cache | Out-Null
$zip = Join-Path $cache "$candidate.zip"
if (!(Test-Path -LiteralPath $zip)) {
    Invoke-WebRequest "https://codeload.github.com/siaas-software/siaas-personal/zip/$candidate" -OutFile $zip
}
if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ine $expected) { throw 'Source ZIP checksum mismatch' }
$commit = Invoke-RestMethod "https://api.github.com/repos/siaas-software/siaas-personal/git/commits/$candidate"
if ($commit.sha -cne $candidate -or $commit.tree.sha -cne $tree) { throw 'Source commit/tree mismatch' }
$run = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ('siaas-ui-source-' + [guid]::NewGuid()))
Expand-Archive -LiteralPath $zip -DestinationPath $run.FullName
$root = Join-Path $run.FullName "siaas-personal-$candidate"
$evidence = Join-Path ([Environment]::GetFolderPath('MyDocuments')) ('SIAAS-RC7-UI-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
try {
    & (Join-Path $root 'scripts/qualify-windows-ui.ps1') -EvidenceDir $evidence -CacheDir $cache -UiRetest -VerifiedWorkerPath $worker
} finally {
    if (Test-Path -LiteralPath $evidence) {
        @("candidate=$candidate", "tree=$tree", "zipSha256=$expected") | Set-Content (Join-Path $evidence 'source.txt')
    }
    Write-Host "Source: $root"
    Write-Host "Evidence: $evidence"
}
```

The retest skips Go installation/tests/rebuilds and monitor tests. It checks the reused worker hash, installs locked dependencies using npm's cache, rebuilds desktop, verifies the pinned browser installation using its existing cache, then runs the approval/layout and native Electron tests. Both use fresh disposable profiles and synthetic model responses. No backend/model is installed and generation remains disabled.

Approval checks cover all three controls simultaneously, actual viewport bounds, clipping ancestors, compositor overlap, hit testing and keyboard focus. Both English and Italian are exercised at 1280×1050, 1024×768 and 390×844, with CSS zoom at 100%, 125%, 150% and 200%. CSS zoom tests content scaling; repeat the retest at Windows display scaling 100%, 125% and 150% where the display supports these settings, using a fresh evidence directory each time. Record actual Windows scaling and resolution. A failed geometry assertion is a failed gate, even if an element exists in the DOM.

Electron waits for the model PUT response and checked state before reload, then verifies persisted selection. Failure screenshots and traces are saved under test-results/actions and copied to evidence. Review traces locally before sharing because they can include local paths and session keys. Return the evidence privately. Publish only a sanitized summary.

Follow the existing operator guide's trace-review and archive steps with the new $root and $evidence variables. Confirm the full assistant title, countdown and Approve/Reject/Cancel controls are readable together above the composer in both languages. Preserve the project approval and narrow Media Engine results. Record manual accessibility as PASS, FAIL or INCOMPLETE with observations. UI and manual accessibility acceptance remain open until evidence review. GPU inference remains unauthorized; Wan, merge and publication remain outside this retest.
