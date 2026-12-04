# RC7 native Windows UI operator procedure

Run in a new, non-elevated native PowerShell 7 window on Windows x64, in the signed-in desktop session. Close existing SIAAS windows normally first. Keep this shell open through evidence collection. Network is needed for official toolchains, npm dependencies and the pinned browser. Cache downloads can consume several GB. The procedure builds a disposable source checkout and temporary profiles and preserves evidence in Documents.

## Exact source

Candidate `adaaddc7461128547b3c2d97812835ac007cb718`, tree `1f6501cddb07121c897685e4b6f7b8b80751a9e5`.

The codeload ZIP below was downloaded and every regular file verified using Git blob hashes against this exact tree. Archive SHA-256 is `a9be79f82addc6ab074771ef5ee7ec17745175450faa3f5ed5503c6517b8c10b`. Stop on any mismatch. Later PR documentation commits do not change this operator source pin.

Paste this complete block. The archive is verified before extraction or execution.

```powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
if (!$IsWindows -or [Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') { throw 'Windows x64 required' }
$candidate = 'adaaddc7461128547b3c2d97812835ac007cb718'
$tree = '1f6501cddb07121c897685e4b6f7b8b80751a9e5'
$expected = 'a9be79f82addc6ab074771ef5ee7ec17745175450faa3f5ed5503c6517b8c10b'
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
    & (Join-Path $root 'scripts/qualify-windows-ui.ps1') -EvidenceDir $evidence -CacheDir $cache
} finally {
    if (Test-Path -LiteralPath $evidence) {
        @("candidate=$candidate", "tree=$tree", "zipSha256=$expected") | Set-Content (Join-Path $evidence 'source.txt')
    }
    Write-Host "Source: $root"
    Write-Host "Evidence: $evidence"
}
```

A script-execution policy restriction must be handled under the host's normal policy. Preserve the error if execution is prohibited. Do not disable application sandboxing, singleton checks or system protections.

## What the runner executes

The script verifies the official Node ZIP checksum and extracts Node **24.22.0** privately. It uses that runtime's bundled npm, records both versions, and installs the candidate's exact lockfile with `npm ci`. It reuses cached Node/Go ZIPs only after checking their official SHA-256. An already installed `go.exe` is reused only when it reports `go1.25.6 windows/amd64`; otherwise the official Go ZIP is verified and extracted privately. PATH and temporary-directory changes apply to the script's process and are restored on exit.

Electron is installed from the locked package using its install script. `npm run desktop:build` creates the Windows standalone server required by these tests. This native build is necessary even though the earlier Linux build passed.

From scripts/windows-media-worker the runner executes `go test -count=1 -timeout 60s -v .`, followed by two builds using `-buildvcs=false -trimpath -ldflags='-s -w -buildid='`, with `-a` on the second build. Both hashes must match `4ec90a855b06c6dea378e013eb91b4bf014bed0e76606cb80602f3e3fb4e1bea`. The native tests cover containment, cancellation, child limits, output validation and preservation of backend exit 73. Three child-fixture tests skip at top level by design and execute through their parent tests. The runner also executes tests/windows-media-monitor.ps1. These steps require no model and do not invoke the Vulkan probe or sd-cli.

The runner invokes the installed Playwright CLI's `install chromium`. The locked Playwright 1.63.0 uses Chromium revision 1243, browser 153.0.8010.12. Its dedicated cache under `$cache\playwright` is reused on subsequent runs. Browser pins are copied to evidence. An existing arbitrary Chrome installation is not selected.

The automated UI commands are exactly:

```powershell
# Executed by the runner with its verified runtime and isolated environment.
node --import tsx tests/project-chat-api.mjs --ui --media-ui
node tests/actions-ui.mjs
```

The first command launches the production HTTP/SQLite server and pinned headless Chromium, with a temporary profile and synthetic local model responses. It checks project and assistant approvals, EN/IT accessible names, keyboard expansion/rejection/cancellation, countdown and real 60-second expiration, conversation isolation, project history/cancellation, 390-pixel Media Engine layout and checkbox dimensions. Windows-specific labels are selected from the real settings response. It explicitly requires a verified Windows helper, absent model/backend files and disabled generation. The Windows settings flag exposes the controls for this UI check; it supplies no observed GPU/device qualification.

The second command opens the actual Electron application in the native desktop session using its own temporary user-data directory and a local model fixture. It checks navigation, built-in protection, Action creation/edit/cancel/delete and chat invocation, then saves an Electron screenshot. It closes the application and removes its disposable profile. Neither command installs a generative model or invokes GPU inference. Existing backend/model downloads from the earlier trial can be retained for later qualification.

## Evidence and accessibility review

On failure, stop and retain the evidence directory. `results.txt` records each native exit code. The failed command's log is the first diagnostic source. A missing `gate.txt` means the automated gate did not complete. The UI trace and screenshots are copied even if a browser assertion fails, when available. They contain synthetic test data; review before sharing.

After an automated PASS, open the screenshots in `$evidence\rc7-ui` and `$evidence\actions`. Review project approvals in both languages, the assistant approval and the narrow Media Engine panel. Check readable text, visible controls, lack of clipping and distinguishable button states. Automated role/name and keyboard assertions cover specific behaviors; this is a targeted accessibility regression, with manual visual review still required.

For focus transitions and the accessible DOM snapshots, open the recorded trace locally using the same portable runtime and pinned Playwright. Close the trace viewer when done.

```powershell
$review = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ('siaas-ui-review-' + [guid]::NewGuid()))
$oldBrowsers = $env:PLAYWRIGHT_BROWSERS_PATH
try {
    Expand-Archive -LiteralPath (Join-Path $cache 'node-v24.22.0-win-x64.zip') -DestinationPath $review.FullName
    $node = Join-Path $review.FullName 'node-v24.22.0-win-x64/node.exe'
    $env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $cache 'playwright'
    & $node (Join-Path $root 'node_modules/playwright/cli.js') show-trace (Join-Path $evidence 'rc7-ui/trace.zip')
    if ($LASTEXITCODE -ne 0) { throw 'Trace viewer failed' }
} finally {
    $env:PLAYWRIGHT_BROWSERS_PATH = $oldBrowsers
    Remove-Item -LiteralPath $review.FullName -Recurse -Force
}
```

Record the actual outcome in a text file. Include Windows build, display scaling, any missing focus indication, clipping, unreadable content or incorrect announced name/role. An observed defect or missing evidence keeps the gate open. Passing UI acceptance is a prerequisite for a separately reviewed image qualification procedure; this procedure grants no GPU inference authorization.

```powershell
$manual = Read-Host 'Manual accessibility result (PASS, FAIL or INCOMPLETE), Windows build/scaling, and observations'
$manual | Set-Content (Join-Path $evidence 'manual-accessibility.txt')
$bundle = "$evidence.zip"
Compress-Archive -LiteralPath $evidence -DestinationPath $bundle
Get-FileHash -LiteralPath $bundle -Algorithm SHA256 | Format-List
Write-Host "Return this evidence archive: $bundle"
```

Preserve the ZIP and original evidence. After all fixture windows and the trace viewer have closed, remove only the extracted source directory created above. Download caches remain reusable. If a failed test leaves a process holding this directory, retain it and report the process details rather than killing unrelated Node/Electron instances.

```powershell
Set-Location ([Environment]::GetFolderPath('MyDocuments'))
Remove-Item -LiteralPath $run.FullName -Recurse -Force
```

## Review status

At preparation, PR #45 was Draft, targeting develop at `c44e74ecdc24d177fdf9989760343585b8386b79`, with GitHub reporting mergeable=true and mergeable_state=clean. This describes conflict calculation at that moment. The Draft and outstanding UI/native/review gates remain open. No merge or rebase is part of this procedure.

The Windows compatibility review covered executable paths, path separators, process-specific environment, separate profile directories, native worker build flags and platform-dependent media labels. PowerShell syntax and JavaScript syntax were checked locally. Windows execution and the new UI assertions await the maintainer's result. The preserved executable evidence at 46e4be6 remains applicable to its original source and commands.
