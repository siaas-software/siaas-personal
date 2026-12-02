> Historical f67fa74 procedure below. For changed corrective source use [the corrective Windows handoff](rc7-windows-corrective-handoff.md). Do not rerun f67fa74 merely to validate these documentation changes.

# Targeted native Windows UI retest

> Current checkpoint (December 2): [native UI acceptance and remaining gates](rc7-acceptance-2026-12-02.md). Automated Windows UI passed on f67fa74; manual accessibility remains partial. Earlier results below retain their original source/date. The [new image qualification plan](rc7-windows-image-qualification-2026-12-02.md) supersedes older trial instructions and does not authorize inference.

Run when available on December 2 or 3, 2026, or later. No immediate operator action is required. Use native PowerShell 7, non-elevated, on the same host. Close existing SIAAS windows normally; singleton behavior remains intact. Preserve the previous evidence ZIP. The successful worker, browser installation and HTTP results belong to adaaddc7461128547b3c2d97812835ac007cb718. This retest uses a fresh verified source directory, the previously qualified worker and the existing download/npm caches. Use npm ci with the existing npm cache to validate the unchanged locked dependencies; do not copy an unverified node_modules directory. A Windows desktop rebuild is required for the CSS change.

The corrected candidate is f67fa74c59200cbbacb407034c3b84d5edb4f7a2. Its ZIP was compared file by file with its immutable Git tree. If the previous worker file has been removed, retain the evidence and report that prerequisite before proceeding.

```powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
if (!$IsWindows -or [Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') { throw 'Windows x64 required' }
$candidate = 'f67fa74c59200cbbacb407034c3b84d5edb4f7a2'
$tree = '27cb1a2089ee043dd7f99a1356e672d26ace3eb6'
$expected = 'c5c60ad9ad162d877f93939998c7343bbc0d5c7a72b8d959c0a12e97cb7f7954'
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

The retest skips Go installation/tests/rebuilds and monitor tests. It checks the reused worker hash, installs locked dependencies using npm's cache, rebuilds desktop, verifies the pinned browser installation using its existing cache, then runs the approval/layout and native Electron tests independently. A Chromium suite failure does not skip Electron; both exit codes are recorded and either failure keeps the overall gate failed. Shared setup failures still stop safely. Both use fresh disposable profiles and synthetic model responses. No backend/model is installed and generation remains disabled.

Approval checks cover all three controls simultaneously, actual viewport bounds, clipping ancestors, compositor overlap, hit testing and keyboard focus. Both English and Italian are exercised at 1280×1050, 1024×768 and 390×844, with CSS zoom at 100%, 125%, 150% and 200%. CSS zoom tests content scaling; repeat the retest at Windows display scaling 100%, 125% and 150% where the display supports these settings, using a fresh evidence directory each time. Record actual Windows scaling and resolution. A failed geometry assertion is a failed gate, even if an element exists in the DOM.

Electron waits for the model PUT response and checked state before reload, then verifies persisted selection. Failure screenshots and traces are saved under test-results/actions and copied to evidence. Review traces locally before sharing because they can include local paths and session keys. Return the evidence privately. Publish only a sanitized summary.

Follow the existing operator guide's trace-review and archive steps with the new $root and $evidence variables. Confirm the full assistant title, countdown and Approve/Reject/Cancel controls are readable together above the composer in English. Preserve the project approval and narrow Media Engine results. Record manual accessibility as PASS, FAIL or INCOMPLETE with observations. UI and manual accessibility acceptance remain open until evidence review. GPU inference remains unauthorized; Wan, merge and publication remain outside this retest.


## Independent outcomes and failure evidence

Keep the PowerShell window open after an error and inspect both outcomes. Do not retry a successful suite merely because the other failed. Preserve the full first failure for review before choosing a narrower follow-up.

```powershell
Get-Content -LiteralPath (Join-Path $evidence 'source.txt')
Get-Content -LiteralPath (Join-Path $evidence 'results.txt')
if (Test-Path (Join-Path $evidence 'gate.txt')) { Get-Content (Join-Path $evidence 'gate.txt') }
Get-ChildItem -LiteralPath $evidence -Recurse -File | Select-Object Name, Length
```

Expected independent records: `approval-media-ui exit=0` and `electron-ui exit=0`. An absent record is NOT RUN, never PASS. `gate.txt` must not say PASS if either fails. A successful Electron run does not override responsive/approval failures. Automated PASS does not replace manual accessibility.

For geometry failures, inspect `rc7-ui/approval-layout-failure.json` and `approval-layout-failure.png` first: these preserve the failing language, surface, viewport and zoom before cleanup. JSON includes element/ancestor rectangles, clipping axes, composer geometry and device pixel ratio. `primary-error.txt`, `server.log`, `approval-media-ui.log` and `trace.zip` retain diagnostic context. `failure.png` is a later generic screenshot and may show restored zoom; do not confuse it with the original failing viewport. Electron keeps its own `actions/failure.png`, `actions/trace.zip` and `electron-ui.log` when available.

Only synthetic fixture requests execute. Native installed-model discovery/selection/persistence already passed manually on ccd130b; preserve that result and its source. The automated Electron suite still tests the synthetic fixture model and persistence. Neither constitutes GPU inference.

## Targeted manual accessibility review

RC7 is officially English-only. Manual Italian acceptance is NOT APPLICABLE. Keep automated EN/IT checks; they do not imply multilingual product support. English screen-reader acceptance remains required and NOT RUN until recorded.

Record Windows display resolution/scaling and application zoom separately. CSS zoom in the automated matrix is not a substitute for Windows display scaling. Review at supported Windows scaling 100%, 125%, 150%, and app content zoom through 200%; do not count unsupported display modes as passed.

In the supported English interface, verify that the pending approval's complete title, countdown, parameters summary and Approve/Reject/Cancel controls are visible together immediately above the composer. At reduced widths, verify the existing navigation menu remains keyboard reachable, knowledge configuration stacks instead of squeezing chat, and shortcuts remain available below narrow chat. Check visible focus using Tab/Shift+Tab, Enter/Space activation, parameters disclosure, distinguishable control names, countdown readability and screen-reader labels where available. Confirm that another conversation does not display this approval. Record any unperformed item as INCOMPLETE. Use only a disposable test project and a deterministic list-sources action with documents.read set to Ask; leave assistant model unselected and media generation disabled. Do not invoke a model or change global security settings for this review.

The automated script covers actual request rejection/cancellation and real lease expiration; do not infer those behaviors from a still image. The existing Electron manual PASS remains functional evidence, not accessibility certification. If no interactive review is performed, record manual accessibility INCOMPLETE.

Review raw evidence privately before sharing: traces and logs can contain local paths, desktop session keys and session identifiers even when content is synthetic. Never attach raw archives to public GitHub. Publish only a sanitized outcome summary; retain originals privately for diagnosis. The script's saved diagnostics are evidence for review, not automatically sanitized public artifacts.

```powershell
$manual = Read-Host 'Manual accessibility PASS / FAIL / INCOMPLETE; Windows resolution/scaling, app zoom, language and observations'
$manual | Set-Content (Join-Path $evidence 'manual-accessibility.txt')
$bundle = "$evidence.zip"
if (Test-Path -LiteralPath $bundle) { throw 'Evidence archive already exists; preserve it' }
Compress-Archive -LiteralPath $evidence -DestinationPath $bundle
Get-FileHash -LiteralPath $bundle -Algorithm SHA256
```

Retain source and evidence until review, especially after failures. The runner restores its environment and removes temporary runtime/test profiles; download/npm/Playwright caches remain reusable. After closing fixture processes/trace viewer normally and confirming evidence is retained, optional source cleanup is limited to the fresh directory created by this procedure:

```powershell
Set-Location ([Environment]::GetFolderPath('MyDocuments'))
if ($run.Name -notlike 'siaas-ui-source-*') { throw 'Unexpected source directory; do not remove' }
Remove-Item -LiteralPath $run.FullName -Recurse -Force
```

Do not remove the previous tested worker/source or either historical evidence ZIP. Do not kill unrelated Electron/Node processes. If cleanup is blocked by a handle, preserve it for inspection. GPU inference remains unauthorized even after collecting a PASS; it requires acceptance review and a separate qualification instruction.
