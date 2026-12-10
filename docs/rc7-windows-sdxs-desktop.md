# RC7 Windows desktop preparation for one SDXS image

## First successful native Windows Vulkan SDXS image · December 3, 2026

**Bounded image execution PASS.** The maintainer explicitly authorized and completed one desktop operation at application commit `028ce3d6efb12d20a2e8c35e814949d0532b8c34`, tree `feccc0e87ebaafc661130a545bd53cafdf8ea2fc`, using the enrolled worker `d7de668f784ede6599aa733e202ae73970da3fb70229e0b2e0b34e4de08ffc86`. The maintained candidate and the private original evidence are preserved. The following measurements come from the maintainer's native run.

| Evidence | Observed result |
| --- | --- |
| Host and request | Intel Core i7-1355U, Intel Iris Xe, Windows driver 32.0.101.6737, device API 1.4.309, Vulkan0. No conversational Ollama model selected. Operation-specific Ask approval recorded. |
| Image | “A red ceramic cup on a white table”, one SDXS step, 256 × 256, seed 41. Downloaded PNG opened and visually inspected. |
| Official monitor | Helper, backend and exit observed. 23 valid GPU rows, zero counter errors, zero incomplete samples, monitor exit 0. |
| Independent PNG integrity | 119,742 bytes, 256 × 256, 30,374 distinct colors. SHA-256 `327d750ad322bb594536d5be0d3060aa42bcb73f18f72f9104cab3d34835af41`. |
| SQLite and execution metrics | Unique matching digest; stored bytes matched downloaded bytes. Recorded worker wall time 9.201 seconds and peak Job Object commit 1106.84765625 MiB. SQLite receipt and staging cleanup passed. |

These are single-run worker measurements. Peak job commit measures committed process memory; the monitor observations corroborate GPU activity. No peak VRAM value or end-to-end user latency was reported.

### Placement and formal evidence

The pinned worker requests Vulkan0 for both computation and parameters and disables auto-fit. The app stops on a foreign scheduler split and checks the bounded backend output after a successful worker exit. Every reported split and compute-buffer line must match Vulkan0. Direct graph execution may report no splits. The parser requires positive Vulkan0 peaks for clip, unet and taesd and one parameter summary with zero reported RAM and positive VRAM for text encoders, diffusion model and VAE. Dimensions, peak commit and wall-time bounds must also pass before the generator returns qualification metrics. The service rechecks scope and writes the artifact and metrics in the same transaction. The matching artifact and metrics therefore support **application-enforced placement PASS** for this run. Per-stage numeric peaks were transient; the 23 counter samples do not reconstruct them. No further inference or raw-log capture is required to establish this placement result. [Pinned placement checks](https://github.com/siaas-software/siaas-personal/blob/028ce3d6efb12d20a2e8c35e814949d0532b8c34/src/lib/local/media/generator.ts#L197) · [Artifact transaction](https://github.com/siaas-software/siaas-personal/blob/028ce3d6efb12d20a2e8c35e814949d0532b8c34/src/lib/local/media/service.ts#L62)

**Independent isolation PASS · December 3, 2026.** Read-only SQLite verification matched the original request, approval trace, project and assistant scope, and scoped artifact receipt. The maintainer then checked the retained artifact through the unchanged native desktop build:

| Access context | Desktop UI | Electron Playwright API |
| --- | --- | --- |
| Original assistant | Artifact present | HTTP 200 |
| Different assistant in the same project | Artifact absent | HTTP 404 |
| Assistant in another project | Artifact absent | HTTP 404 |

The first Playwright launch encountered the already-open desktop, consistent with the single-instance lock. It executed zero HTTP assertions. After normal desktop closure, all three assertions passed on the retained profile. The original digest lookup and subsequent independent scope checks refer to the same image. No additional image was generated.

**Bounded Windows Vulkan SDXS image qualification PASS** for the exact application, worker and one-image operation recorded above, on i7-1355U / Iris Xe (8086:A7A1), Windows driver 32.0.101.6737, Vulkan API 1.4.309, raw driver 1661521. Backend archive SHA-256 `f1a0363afae20dbf9926575b82fabbd9cbabf8f547d084002b4b832fcfaf0604`; SDXS Q8_0 SHA-256 `409ab23582ee074c6b9d5395784fc0741b0599fb9d138686c69087c71678eb6a`. Retain this result across documentation checkpoints. Reassess affected checks only after a relevant implementation or tuple change.

### Cancellation observations and L3 sequencing · December 3

The maintainer moved native in-flight cancellation and permission revocation to final RC7 L3. Both are mandatory before publication. Preserve the completed single-image PASS above. Suspend further manual attempts during consolidation.

| Manual attempt | Application evidence | Native disposition |
| --- | --- | --- |
| 1 | Operator did not press Stop. Both processes exited normally, tool.completed, one artifact, clean staging. | Cancellation INCOMPLETE. Monitor exit 2, four counter errors. |
| 2 | UI reported Response cancelled. At 11:13:45.227Z tool.permission_checked, 11:13:45.229Z approval.requested, 11:13:48.702Z approval.approved, 11:13:48.704Z tool.started, 11:13:52.053Z tool.cancelled / media-cancelled. Zero artifacts, clean staging. | Application cancellation PASS for this request. Neither process observed; monitor exit 2 with zero counter errors. Native in-flight cancellation INCOMPLETE. |

At L3 prefer a Playwright-controlled desktop with a scoped native process observer armed before Ask approval. Resolve an event only when live handles for the worker and backend belong to the same current profile/job. Immediately trigger the real Stop control or the active project's permission save, record the confirmed action and both process exit times, then use the existing trace, artifact baseline, cleanup and monitoring checks below. Each case must have its own explicit authorization and Ask approval. A missed window or completed job remains incomplete. The 2-second revocation stop threshold still applies. No repeat of either manual attempt is requested now.

### Remaining mandatory RC7 gates

- **Native media.** Native in-flight cancellation and permission revocation still need their own authorizations, scoped process exit, zero new artifact and clean staging. Real generative video remains open pending its own enforceable resource profile, authorization and native evidence.
- **Accessibility.** Resolve the English Narrator check or obtain the documented explicit maintainer scheduling disposition. Previously accepted UI and keyboard evidence retains its original scope. [Accessibility decision](rc7-windows-corrective-acceptance.md)
- **Catalog.** Complete the protected Templates #7 → #8 integration, pin the integrated SHA and validate all eleven presets, including existing-profile compatibility. Keep private Skills review and any authorized adoption within its existing distribution boundary. [Catalog sequence](rc7-final-review.md#protected-catalog-sequence)
- **Security and final release candidate.** Resolve the outstanding dependency and packaged-helper risk dispositions against actual shipped bytes. Complete final versioning, supported-platform installer/package lifecycle, Docker-free and integrated L3 regressions, and exact-source verification of six manifests and twelve assets on the final release candidate. [Security disposition](rc7-security-correction-2026-12-02.md) · [Final L3 checklist](rc7-final-review.md#exact-candidate-l3-checklist-pending)

## Operator procedure for native cancellation and permission revocation

**Authorization boundary.** Both cases are pending. Before submitting anything, obtain explicit maintainer authorization naming each case to run. One authorization may name both. Allow one request and one operation-specific Ask approval per authorized case, sequentially. Stop after a failed or ambiguous attempt; another attempt needs a new decision. Leave the qualified image and its retained profile intact.

### 1. Start one isolated case

Close the existing desktop normally. Use the same enrolled application tree, previously built standalone server, portable Node, verified worker and local backend/model. In a new PowerShell 7.6.10 x64 window use the following paths. **Build root** means the candidate directory containing `desktop/main.cjs` and `.next/standalone/server.js`. **Trial directory** means the previous enrolled preparation directory containing `check-profile.json`. The command prints the exact **monitoring profile**, a fresh directory for this case. Use it in both observer shells. Repeat this section for the second case only when authorized.

~~~powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$case = Read-Host 'Authorized case (cancel or revoke)'
if ($case -cnotin @('cancel','revoke')) { throw 'Unknown case' }
$trial = Get-Item -LiteralPath (Read-Host 'Existing enrolled trial directory')
$buildRoot = (Get-Item -LiteralPath (Read-Host 'Existing verified build root')).FullName
$node = (Get-Item -LiteralPath (Read-Host 'Existing verified portable node.exe')).FullName
$electron = Join-Path $buildRoot 'node_modules/electron/dist/electron.exe'
$stagedWorker = Join-Path $buildRoot '.next/standalone/scripts/windows-media-worker.exe'
$workerHash = 'd7de668f784ede6599aa733e202ae73970da3fb70229e0b2e0b34e4de08ffc86'
if ((Get-FileHash -LiteralPath $stagedWorker).Hash -ine $workerHash -or (& $node -p 'process.versions.node') -ne '24.22.0') { throw 'Worker/runtime mismatch' }
$caseDir = New-Item -ItemType Directory -Path (Join-Path $trial.FullName ("interrupt-$case-" + [guid]::NewGuid()))
$profileDir = (New-Item -ItemType Directory -Path (Join-Path $caseDir.FullName 'profile')).FullName
$accepted = Get-Content -LiteralPath (Join-Path $trial.FullName 'check-profile.json') -Raw | ConvertFrom-Json
$live = (& $stagedWorker --check-profile) | ConvertFrom-Json
foreach ($field in @('device','vendorId','deviceId','deviceType','driverId','windowsDriver','vulkanApiVersion','driverVersion','deviceUUID','driverUUID')) {
    if ($live.$field -cne $accepted.$field) { throw "Preflight identity changed: $field" }
}
if ($live.windowsDriver -cne '32.0.101.6737' -or $live.driverVersion -ne 1661521 -or $live.vulkanApiVersion -ne 4210997 -or $live.availableLocalHeapBytes -lt 2GB) { throw 'Current admission differs' }
if (Get-ChildItem -LiteralPath $profileDir -Force) { throw 'Use the fresh image profile' }
$keys = @('SIAAS_NODE_EXECUTABLE','SIAAS_RC7_WORKER_SHA256','SIAAS_RC7_WINDOWS_DRIVER','SIAAS_RC7_VK_BINDING','SIAAS_RC7_VULKAN_QUALIFICATION')
$saved = @{}
foreach ($key in $keys) { $saved[$key] = [Environment]::GetEnvironmentVariable($key,'Process') }
try {
    $env:SIAAS_NODE_EXECUTABLE = $node
    $env:SIAAS_RC7_WORKER_SHA256 = $workerHash
    $env:SIAAS_RC7_WINDOWS_DRIVER = $live.windowsDriver
    $env:SIAAS_RC7_VK_BINDING = "$($live.vulkanApiVersion):$($live.driverVersion):$($live.deviceUUID):$($live.driverUUID)"
    $env:SIAAS_RC7_VULKAN_QUALIFICATION = '1'
    Write-Host "Source: $buildRoot"
    Write-Host "Monitoring profile: $profileDir"
    & $electron (Join-Path $buildRoot 'desktop/main.cjs') "--user-data-dir=$profileDir"
} finally {
    foreach ($key in $keys) { [Environment]::SetEnvironmentVariable($key,$saved[$key],'Process') }
}
~~~

In the fresh profile enable Media Engine, select the existing verified local backend archive and SDXS file through Settings, and enable the bounded image opt-in. Create a test project and assistant without an Ollama model. Set the project rule for `media.image.generate` to **Ask**. For revocation, identify the control for saving **Deny** before starting. Keep the active request alive while accessing that control. If navigation cancels it, record the observed cancellation; it cannot pass the revocation case.

### 2. Arm observers before approving

In a second PowerShell window run the official monitor. It must watch this case's profile. The application must already have initialized its database. Confirm the usual 6 GiB free system RAM and 4 GiB free disk margins. Keep the monitor output and CSV private.

~~~powershell
$buildRoot = (Get-Item -LiteralPath (Read-Host 'Build root printed by launch')).FullName
$profileDir = (Get-Item -LiteralPath (Read-Host 'Monitoring profile printed by launch')).FullName
if ([long](Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory * 1KB -lt 6GB -or
    [IO.DriveInfo]::new([IO.Path]::GetPathRoot($profileDir)).AvailableFreeSpace -lt 4GB) { throw 'RAM/disk margin' }
pwsh -NoProfile -File (Join-Path $buildRoot 'scripts/monitor-windows-media.ps1') -ProfileDir $profileDir -TimeoutSeconds 180 -IntervalMilliseconds 250
Write-Host "Monitor exit=$LASTEXITCODE"
~~~

In a third PowerShell window take the artifact baseline and start the process observer below. Use the exact project and assistant IDs from the case. Its signal to intervene requires **both** scoped processes in the same job directory. Keep their timestamps locally.

~~~powershell
$ErrorActionPreference = 'Stop'
$profileDir = (Get-Item -LiteralPath (Read-Host 'Same monitoring profile')).FullName
$node = (Get-Item -LiteralPath (Read-Host 'Verified portable node.exe for this trial')).FullName
$dbFile = Join-Path $profileDir 'siaas.sqlite'
$projectId = Read-Host 'Expected disposable project ID'
$assistantId = Read-Host 'Expected disposable assistant ID'
$listArtifacts = @'
import {DatabaseSync} from "node:sqlite";
const [file, project, assistant] = process.argv.slice(1);
const db = new DatabaseSync(file, {readOnly:true});
console.log(JSON.stringify(db.prepare("SELECT id,digest FROM media_files WHERE project_id=? AND assistant_id=? ORDER BY id").all(project,assistant)));
db.close();
'@
$before = & $node --input-type=module -e $listArtifacts $dbFile $projectId $assistantId
if ($LASTEXITCODE -ne 0) { throw 'Baseline unavailable' }
$stage = Join-Path $profileDir 'media-staging-windows'
$clock = [Diagnostics.Stopwatch]::StartNew()
$pair = @()
while ($clock.Elapsed.TotalSeconds -lt 180) {
    $pair = @(Get-Process -Name 'windows-media-worker','sd-cli' -ErrorAction SilentlyContinue | Where-Object {
        if (!$_.Path) { return $false }
        $dir = [IO.Directory]::GetParent($_.Path)
        $dir.Parent.FullName -eq $stage -and $dir.Name -match '^[1-9][0-9]*_[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$'
    })
    if ($pair.Count -gt 2) { throw 'Multiple scoped processes' }
    if ($pair.Count -eq 2 -and ($pair.ProcessName | Sort-Object -Unique).Count -eq 2 -and
        [IO.Path]::GetDirectoryName($pair[0].Path) -eq [IO.Path]::GetDirectoryName($pair[1].Path)) { break }
    $pair = @()
    Start-Sleep -Milliseconds 100
}
if ($pair.Count -ne 2) { throw 'No simultaneous scoped process sighting' }
foreach ($proc in $pair) { [void]$proc.Handle }
if (@($pair | Where-Object HasExited).Count) { throw 'Process already ended' }
Write-Host 'Both scoped processes are live. Perform the authorized action now.'
$observedAt = [datetime]::UtcNow
foreach ($proc in $pair) {
    $remainingMs = [int][Math]::Max(0, 90000 - ([datetime]::UtcNow - $observedAt).TotalMilliseconds)
    if (!$proc.WaitForExit($remainingMs)) { throw 'Process still live; stop and preserve evidence' }
    [pscustomobject]@{ process=$proc.ProcessName; id=$proc.Id; exitUtc=$proc.ExitTime.ToUniversalTime().ToString('o'); exitCode=$proc.ExitCode }
}
~~~

### 3. Submit once and interrupt in flight

Use the identical prompt and limits for either case. Submit once in the case assistant and approve the Vulkan image Ask once. One SDXS image, 256 × 256, one step, seed 41, Vulkan0 only; the worker's 90-second deadline and original Job Object/memory limits apply.

~~~text
/media {"kind":"generate-image","prompt":"A red ceramic cup on a white table","width":256,"seed":41}
~~~

| Authorized case | Action while both processes are live | Required terminal trace |
| --- | --- | --- |
| Cancel | Use the active request's Stop/Cancel control. Capture the action time and both exits. | `tool.cancelled` / `media-cancelled` |
| Revoke | Save **Deny** on the active project's `media.image.generate` rule. Record the confirmed save time and both exits on the same UTC clock. Keep Deny in force. | `tool.revoked` / `media-revoked` |

The previous image took 9.201 seconds; have the action and observers ready. The observer prompt precedes human reaction. Use a private timestamped recording or application evidence for the actual intervention. For revocation, enforce the existing **2-second operator stop threshold** from confirmed save. If an owned process remains, cancel the request normally, preserve evidence and mark FAIL. The observer's outer wait collects exit times; it does not extend this limit. If completion won the race, or the action cannot be placed within the live job, record INCOMPLETE. Never kill unrelated processes.

### 4. Decide each case from its own evidence

After the app settles, run this in the **third** shell. The trace ID must belong to the approved case. Independently match the request and its Ask approval to the same project, assistant and trace. Capture both process exit times, the confirmed action time and the monitor exit. Require both scoped PIDs gone, unchanged artifact baseline, empty staging and exactly one expected terminal result. The official monitor's successful exit corroborates the process/GPU observations; missing observations are incomplete evidence. No successful PNG or qualification receipt should be produced for an interrupted request.

~~~powershell
$after = & $node --input-type=module -e $listArtifacts $dbFile $projectId $assistantId
if ($LASTEXITCODE -ne 0 -or $before -cne $after) { throw 'Artifact baseline changed or unavailable' }
if ((Test-Path -LiteralPath $stage) -and @(Get-ChildItem -LiteralPath $stage -Force).Count) { throw 'Staging residue' }
$traceId = Read-Host 'Exact request trace ID'
$expectedKind = Read-Host 'Expected terminal kind (tool.cancelled or tool.revoked)'
if ($expectedKind -notin @('tool.cancelled','tool.revoked')) { throw 'Invalid interruption case' }
$checkTrace = @'
import {DatabaseSync} from "node:sqlite";
const [file,project,assistant,trace,expected] = process.argv.slice(1);
const db = new DatabaseSync(file,{readOnly:true});
const rows = db.prepare("SELECT kind,created_at,details FROM execution_events WHERE project_id=? AND assistant_id=? AND trace_id=? ORDER BY sequence").all(project,assistant,trace)
  .map(row => ({...row,details:JSON.parse(row.details)})).filter(row => row.details.tool_key === "media.image.generate");
const terminal = rows.filter(row => ["tool.completed","tool.cancelled","tool.failed","tool.revoked"].includes(row.kind));
console.log(JSON.stringify(terminal));
const reason = expected === "tool.revoked" ? "media-revoked" : "media-cancelled";
if (!rows.some(row => row.kind === "tool.started") || terminal.length !== 1 || terminal[0].kind !== expected || terminal[0].details.reason_code !== reason) process.exitCode = 1;
db.close();
'@
& $node --input-type=module -e $checkTrace $dbFile $projectId $assistantId $traceId $expectedKind
if ($LASTEXITCODE -ne 0) { throw 'Expected scoped terminal receipt missing or different' }
~~~

Close this case's desktop normally before opening another. Return one sanitized summary for the authorized cases together: case name, PASS/FAIL/INCOMPLETE, observed worker/backend exits, action-to-exit times, monitor disposition, terminal kind/reason, artifact delta and staging result. Keep SQLite, UUIDs, IDs, CSV, filesystem paths and recordings private. The completed image gate needs no repeat. This procedure grants no inference authorization.

## Original desktop handoff (historical)


**December 3, 2026 · PR #45.** Native enrollment **PASS** for candidate `028ce3d6efb12d20a2e8c35e814949d0532b8c34`, tree `feccc0e87ebaafc661130a545bd53cafdf8ea2fc`. The maintainer confirmed the host/environment, component and source ZIP hashes, successful native test command under terminating native error handling, enrolled-tuples/stale-bindings test, and two independent worker binaries matching the expected digest. Discovery, capability admission and the enrolled profile passed on Windows. The pasted console excerpt was abbreviated. The complete native-tests.txt stays with the maintainer. No new per-test count or duration is inferred.

```text
candidate=028ce3d6efb12d20a2e8c35e814949d0532b8c34 worker=d7de668f784ede6599aa733e202ae73970da3fb70229e0b2e0b34e4de08ffc86 windowsDriver=32.0.101.6737 rawDriver=1661521 api=4210997 heap=16208594944 profileExit=0 inference=NOT_RUN
```

This closes native enrollment for this tuple. The Windows application build below is operator work on the enrolled host. GPU execution, placement under load, artifact integrity and resource receipts are still unmeasured. The application candidate and worker are unchanged by this documentation checkpoint.

## Run now in the existing preparation window

Use the PowerShell 7.6.10 x64 window that produced the receipt. Keep the existing `$trial`, `$root`, `$zip`, `$cache`, `$helper`, `$archive` and `$model`. Close other SIAAS windows normally. The block builds in the existing enrolled source directory after checking its files against the pinned ZIP. It reuses the already verified archives and worker. npm ci and the candidate's Electron installer may retrieve locked application dependencies. Node, model and backend are taken from local files. No native test, Go build, backend enumeration or UI suite needs repeating.

~~~powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$candidate = '028ce3d6efb12d20a2e8c35e814949d0532b8c34'
$workerHash = 'd7de668f784ede6599aa733e202ae73970da3fb70229e0b2e0b34e4de08ffc86'
function Assert-Digest($file,$expected) {
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ine $expected) { throw "Digest mismatch for $([IO.Path]::GetFileName($file))" }
}
$receipt = (Get-Content -LiteralPath (Join-Path $trial.FullName 'receipt.txt') -Raw).Trim()
if ($receipt -cne "candidate=$candidate worker=$workerHash windowsDriver=32.0.101.6737 rawDriver=1661521 api=4210997 heap=16208594944 profileExit=0 inference=NOT_RUN") { throw 'Select the accepted preparation directory' }
Assert-Digest $zip '8149fcdf58eea3264b984c3c8937f38d7d94c06c9dfa3fd94887e59c99178375'
Assert-Digest $helper $workerHash
Assert-Digest $archive 'f1a0363afae20dbf9926575b82fabbd9cbabf8f547d084002b4b832fcfaf0604'
Assert-Digest $model '409ab23582ee074c6b9d5395784fc0741b0599fb9d138686c69087c71678eb6a'
$nodeZip = Join-Path $cache 'node-v24.22.0-win-x64.zip'
Assert-Digest $nodeZip 'f9683a19877e12a9b167305c8db71040d812876359de21f0d2e97c3f321f80c3'
$prepared = New-Item -ItemType Directory -Path (Join-Path $trial.FullName 'desktop-preparation')
Expand-Archive -LiteralPath $nodeZip -DestinationPath $prepared.FullName
$buildRoot = (Get-Item -LiteralPath $root).FullName
$source = [IO.Compression.ZipFile]::OpenRead($zip)
try {
    $members = @($source.Entries | Where-Object Name)
    if ($members.Count -ne 804) { throw 'Unexpected source inventory' }
    if (@(Get-ChildItem -LiteralPath $buildRoot -Recurse -File -Force).Count -ne 804) {
        # Keep any earlier local build intact and use verified bytes in a fresh directory.
        Expand-Archive -LiteralPath $zip -DestinationPath $prepared.FullName
        $buildRoot = Join-Path $prepared.FullName "siaas-personal-$candidate"
    }
    $prefix = "siaas-personal-$candidate/"
    foreach ($entry in $members) {
        if (!$entry.FullName.StartsWith($prefix,[StringComparison]::Ordinal)) { throw 'Wrong ZIP root' }
        $stream = $entry.Open()
        try { $expected = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream)) } finally { $stream.Dispose() }
        Assert-Digest (Join-Path $buildRoot $entry.FullName.Substring($prefix.Length)) $expected
    }
} finally { $source.Dispose() }
$nodeDir = Join-Path $prepared.FullName 'node-v24.22.0-win-x64'
$node = Join-Path $nodeDir 'node.exe'
$npm = Join-Path $nodeDir 'node_modules/npm/bin/npm-cli.js'
$standalone = Join-Path $buildRoot '.next/standalone'
$stagedWorker = Join-Path $standalone 'scripts/windows-media-worker.exe'
$electron = Join-Path $buildRoot 'node_modules/electron/dist/electron.exe'
$profileDir = Join-Path $prepared.FullName 'image-profile'
$previousPath = $env:PATH
Push-Location $buildRoot
try {
    $env:PATH = "$nodeDir;$previousPath"
    if ((& $node -p 'process.versions.node') -cne '24.22.0' -or (& $node $npm --version) -cne '11.19.1') { throw 'Portable tool version mismatch' }
    $lockHash = 'f4ffbee7879758d98645e89d48e67f9fd2e778b29151f471c93abb0b284cec73'
    Assert-Digest 'package-lock.json' $lockHash
    Assert-Digest 'package.json' '995e8d6e2870fcb2b961ec7a401e43089e74c239627723458fde119318f8565b'
    & $node $npm ci
    Assert-Digest 'package-lock.json' $lockHash
    & $node 'node_modules/electron/install.js'
    # Query the installed executable as a transient Node process without opening the app.
    $runtimeCheck = 'const {execFileSync}=require("node:child_process");process.stdout.write(execFileSync(process.argv[1],["-p","process.versions.electron"],{env:{...process.env,ELECTRON_RUN_AS_NODE:"1"}}))'
    if ((& $node -e $runtimeCheck $electron) -cne '44.9.3') { throw 'Installed Electron runtime mismatch' }
    & $node $npm run desktop:build
    if (!(Test-Path -LiteralPath (Join-Path $standalone 'server.js') -PathType Leaf)) { throw 'Standalone server missing' }
    Copy-Item -LiteralPath $helper -Destination $stagedWorker
    Assert-Digest $stagedWorker $workerHash
    New-Item -ItemType Directory -Path $profileDir | Out-Null
    "candidate=$candidate node=24.22.0 npm=11.19.1 electron=44.9.3 worker=$workerHash desktopBuild=PASS inference=NOT_RUN" |
        Tee-Object -FilePath (Join-Path $prepared.FullName 'desktop-receipt.txt')
} finally { Pop-Location; $env:PATH = $previousPath }
~~~

### Prepare the disposable app, then stop

Run this from the same window. It launches the desktop with its normal singleton and security controls. The qualification flag makes the enrolled Windows profile available to Settings. The fresh profile, Settings generation opt-in and per-request permission still govern execution. The fresh read-only check below supplies the exact binding the app passes to the worker. A different tuple or changed UUID requires review.

~~~powershell
$accepted = Get-Content -LiteralPath (Join-Path $trial.FullName 'check-profile.json') -Raw | ConvertFrom-Json
$live = (& $stagedWorker --check-profile) | ConvertFrom-Json
foreach ($field in @('device','vendorId','deviceId','deviceType','driverId','windowsDriver','vulkanApiVersion','driverVersion','deviceUUID','driverUUID')) {
    if ($live.$field -cne $accepted.$field) { throw "Preflight identity changed: $field" }
}
if ($live.windowsDriver -cne '32.0.101.6737' -or $live.driverVersion -ne 1661521 -or $live.vulkanApiVersion -ne 4210997 -or $live.availableLocalHeapBytes -lt 2GB) { throw 'Current admission differs' }
if (Get-ChildItem -LiteralPath $profileDir -Force) { throw 'Use the fresh image profile' }
$keys = @('SIAAS_NODE_EXECUTABLE','SIAAS_RC7_WORKER_SHA256','SIAAS_RC7_WINDOWS_DRIVER','SIAAS_RC7_VK_BINDING','SIAAS_RC7_VULKAN_QUALIFICATION')
$saved = @{}
foreach ($key in $keys) { $saved[$key] = [Environment]::GetEnvironmentVariable($key,'Process') }
try {
    $env:SIAAS_NODE_EXECUTABLE = $node
    $env:SIAAS_RC7_WORKER_SHA256 = $workerHash
    $env:SIAAS_RC7_WINDOWS_DRIVER = $live.windowsDriver
    $env:SIAAS_RC7_VK_BINDING = "$($live.vulkanApiVersion):$($live.driverVersion):$($live.deviceUUID):$($live.driverUUID)"
    $env:SIAAS_RC7_VULKAN_QUALIFICATION = '1'
    Write-Host "Source: $buildRoot"
    Write-Host "Monitoring profile: $profileDir"
    & $electron (Join-Path $buildRoot 'desktop/main.cjs') "--user-data-dir=$profileDir"
} finally {
    foreach ($key in $keys) { [Environment]::SetEnvironmentVariable($key,$saved[$key],'Process') }
}
~~~

In the disposable app enable Media Engine, install the two existing local component paths in Media Engine Settings, create a fresh project and assistant with no Ollama model selected, and set project permission `media.image.generate` to **Ask**. Leave the separate image-generation opt-in off. **Stop here before enabling generation or submitting a request.** The next decision is explicit maintainer authorization for one image on this candidate. No further enrollment stage is planned.

## Only after separate authorization for one image

1. Confirm the existing 6 GiB free system RAM and 4 GiB free volume margin at trial time. Enable the separate 256×256 generation opt-in. Start the supplied monitor in a second native PowerShell window using the paths from the preparation window. Start after profile initialization and immediately before submitting the request. The 180-second observation window includes setup and approval time. The worker's execution deadline is 90 seconds.

~~~powershell
$buildRoot = (Get-Item -LiteralPath (Read-Host 'Desktop preparation candidate source directory')).FullName
$profileDir = (Get-Item -LiteralPath (Read-Host 'Disposable image-profile directory')).FullName
if ([long](Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory * 1KB -lt 6GB -or
    [IO.DriveInfo]::new([IO.Path]::GetPathRoot($profileDir)).AvailableFreeSpace -lt 4GB) { throw 'RAM/disk margin' }
pwsh -NoProfile -File (Join-Path $buildRoot 'scripts/monitor-windows-media.ps1') -ProfileDir $profileDir -TimeoutSeconds 180 -IntervalMilliseconds 250
if ($LASTEXITCODE -ne 0) { throw 'Monitoring incomplete or failed. Preserve evidence and stop.' }
~~~

2. In the approved assistant submit exactly once:

~~~text
/media {"kind":"generate-image","prompt":"A red ceramic cup on a white table","width":256,"seed":41}
~~~

3. Verify the operation-specific Ask card for the Windows Vulkan image and approve once. One SDXS image, 256×256, seed 41, one step, CFG 1, one thread, Vulkan0 compute and parameters, auto-fit off. Preserve one active backend process, 4.5 GiB job commit, 100 CPU seconds, 90 seconds wall time, 512 MiB single-allocation setting and 1.5 GiB Vulkan0 backend setting. The two Vulkan settings are distinct from a total driver-memory limit.
4. Require the monitor to observe the scoped worker/backend, valid GPU counters and process exit. Exit 2, empty data or ambiguous adapter attribution is incomplete. Independently require the app's positive Vulkan0 compute peaks for clip/unet/taesd and GPU-only model parameters. CPU/foreign placement, missing peak evidence or missing metrics fails the run. The deterministic monitor alone cannot establish placement. On any failure retain the scoped application trace and numeric worker/backend exit when present. Stop after the first attempt.
5. On success save the PNG from the approved assistant, record the request/trace, project, assistant and artifact IDs privately, and check another assistant/project cannot access it. Close the app normally. Use the **first PowerShell block only** in the [output and receipt check](rc7-windows-image-qualification-2026-12-02.md#output-cancellation-and-revocation-evidence), in the preparation shell with its verified `$node` and `$profileDir`. It independently decodes a nonuniform PNG ≤4 MiB at exactly 256×256, checks its SHA-256 against both the scoped SQLite row and stored bytes, and checks positive peak job commit ≤4,831,838,208 and positive wall time ≤90,000 ms. Require empty staging and observed scoped process exit. Keep the private PNG, receipt and monitor CSV locally. Retain the disposable profile until evidence review. Preserve existing caches and other profiles.
6. Classify execution PASS only after approval, placement, monitoring, decoded output, scoped receipt and cleanup all pass. Otherwise record FAIL or INCOMPLETE with the first observed reason. Cancellation and revocation trials each require separate authorization. No automatic retry.

This checkpoint records the maintainer's native enrollment acceptance and provides the desktop handoff. See the native execution receipt above for the subsequent successful run. PR #45 remains Draft.
