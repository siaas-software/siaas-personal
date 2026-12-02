# Windows SDXS Vulkan qualification plan — not authorization

For the current Windows Vulkan worker, use the [capability admission checkpoint](rc7-windows-vulkan-admission.md). Earlier worker pins and launch blocks below apply only to their historical sources.

This is the next bounded native image trial plan, separate from the accepted UI run. **Do not execute the inference section without explicit maintainer authorization.** The [reviewed Windows receipt](rc7-windows-corrective-acceptance.md) closes the targeted native regression. Screen-reader disposition, final installer and security sign-off remain open. Active revocation now passes bounded subprocess fixtures, but native GPU revocation termination is not established. Preparation and review do not waive those gates. No Wan/video model acquisition is included.

Use corrective candidate `e152763cb8389daa1170deac45f0a5d8a942984e`, tree `88bb2118371e524dc005c85edcdbb7f2fa1eaf73`, source ZIP SHA-256 `6057d5ae6a1c350c00cf60cb4262fec14cecc90987818093d8be8aa2dc3ae343`, using the retained source and desktop build from the 13-stage native corrective run. Keep the prior Windows UI evidence and worker results attached to their original sources. Do not silently substitute branch HEAD. A change to worker, media, permission, runtime or dependency inputs requires an impact review and affected validation before using this plan.

## Exact prerequisites and resource envelope

| Input / bound | Required value |
| --- | --- |
| Host | Native non-elevated Windows x64, PowerShell 7.6.10; disposable profile; existing SIAAS windows closed normally |
| Runtime | Portable Node 24.22.0, npm 11.19.1 from verified official ZIP |
| Source/build | Corrective source rebuilt and targeted native tests passed/reviewed; locked dependencies and Electron 44.9.3 retained |
| Worker | SHA-256 4ec90a855b06c6dea378e013eb91b4bf014bed0e76606cb80602f3e3fb4e1bea; reuse, do not rebuild or rerun native fixtures without a relevant change |
| Backend ZIP | sd-master-241518b-bin-win-vulkan-x64.zip; SHA-256 f1a0363afae20dbf9926575b82fabbd9cbabf8f547d084002b4b832fcfaf0604 |
| Model | Existing SDXS Q8_0, revision 3144d898d61492f8382ffcabec055733fc5b2a0e; SHA-256 409ab23582ee074c6b9d5395784fc0741b0599fb9d138686c69087c71678eb6a |
| Device/driver | Intel Iris Xe, deviceId 42913, Vulkan API 4206856 (1.3.264), driverVersion 1659737, Windows driver 31.0.101.4953 |
| Admission | Available local Vulkan heap at least 2 GiB at probe AND worker admission; no software device/CPU fallback |
| Operation | Exactly 256 × 256, one step, CFG 1, one thread, seed 41, one active backend process, auto-fit off |
| Job Object | 4,831,838,208-byte (4.5 GiB) job committed-memory ceiling; 100 CPU seconds; 90-second wall deadline; kill-on-close; membership verified before resume |
| Vulkan settings | 536,870,912-byte single-allocation setting; backend --max-vram Vulkan0=1.5; neither is a total OS/driver GPU memory hard cap |
| Output | Decoded nonuniform 256 × 256 PNG, at most 4 MiB; stored digest matches downloaded bytes; positive bounded job metrics |
| Operational margin | At least 6 GiB free system RAM and 4 GiB free volume space before trial (conservative operator checks, not additional application-enforced limits) |

Prior hardware/backend enumeration and November 30 failure are historical, not successful image inference. A changed driver/device invalidates this exact combination; stop for requalification rather than editing pins. If previously downloaded backend/model files are missing, stop; this plan grants no new acquisition consent. The Windows profile supports image qualification only; deterministic Windows media processing is still unavailable in this source.

## Preparation only — no inference

Run in a new PowerShell window. Reuse the new corrective source directory AFTER its targeted native qualification, its verified source ZIP and the existing download cache. Do not reuse the historical f67fa74 build. Verify tracked source files against the already independently verified ZIP. Do not copy raw traces into the repository.

```powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
if (!$IsWindows -or [Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') { throw 'Windows x64 required' }
$candidate = 'e152763cb8389daa1170deac45f0a5d8a942984e'
$root = (Get-Item -LiteralPath (Read-Host 'Unchanged UI-qualified source directory')).FullName
$cache = Join-Path $env:LOCALAPPDATA 'SIAAS-RC7-qualification-cache'
if ($PSVersionTable.PSVersion.ToString() -ne '7.6.10') { throw 'PowerShell version changed' }
$sourceZip = Join-Path $cache "$candidate.zip"
if ((Get-FileHash -LiteralPath $sourceZip).Hash -ine '6057d5ae6a1c350c00cf60cb4262fec14cecc90987818093d8be8aa2dc3ae343') { throw 'Source ZIP mismatch' }
$z = [IO.Compression.ZipFile]::OpenRead($sourceZip)
try {
    foreach ($entry in $z.Entries) {
        if (!$entry.Name) { continue }
        $prefix = "siaas-personal-$candidate/"
        if (!$entry.FullName.StartsWith($prefix,[StringComparison]::Ordinal)) { throw 'Unexpected source root' }
        $relative = $entry.FullName.Substring($prefix.Length)
        $file = Join-Path $root $relative
        $stream = $entry.Open()
        try { $expectedFile = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream)) } finally { $stream.Dispose() }
        if ((Get-FileHash -LiteralPath $file).Hash -ine $expectedFile) { throw "Changed source: $relative" }
    }
} finally { $z.Dispose() }
$helper = Join-Path $root '.next/standalone/scripts/windows-media-worker.exe'
$workerHash = '4ec90a855b06c6dea378e013eb91b4bf014bed0e76606cb80602f3e3fb4e1bea'
if ((Get-FileHash -LiteralPath $helper).Hash -ine $workerHash) { throw 'Worker mismatch' }
foreach ($path in @('.next/standalone/server.js','node_modules/electron/dist/electron.exe')) {
    if (!(Test-Path -LiteralPath (Join-Path $root $path))) { throw 'Qualified build missing; restore pinned setup before proceeding' }
}
$archive = (Get-Item -LiteralPath (Read-Host 'Existing backend ZIP or digest-named installed archive')).FullName
$model = (Get-Item -LiteralPath (Read-Host 'Existing SDXS model or digest-named installed model')).FullName
if ((Get-FileHash -LiteralPath $archive).Hash -ine 'f1a0363afae20dbf9926575b82fabbd9cbabf8f547d084002b4b832fcfaf0604') { throw 'Backend mismatch' }
if ((Get-FileHash -LiteralPath $model).Hash -ine '409ab23582ee074c6b9d5395784fc0741b0599fb9d138686c69087c71678eb6a') { throw 'Model mismatch' }
$trial = New-Item -ItemType Directory -Path (Join-Path ([Environment]::GetFolderPath('MyDocuments')) ('SIAAS-RC7-IMAGE-' + (Get-Date -Format 'yyyyMMdd-HHmmss')))
$runtimeDir = Join-Path $trial.FullName 'portable-runtime'
$nodeZip = Join-Path $cache 'node-v24.22.0-win-x64.zip'
# Official v24.22.0 SHASUMS256.txt, verified when preparing this handoff.
$nodeHash = 'f9683a19877e12a9b167305c8db71040d812876359de21f0d2e97c3f321f80c3'
if ((Get-FileHash -LiteralPath $nodeZip).Hash -ine $nodeHash) { throw 'Portable Node checksum mismatch' }
Expand-Archive -LiteralPath $nodeZip -DestinationPath $runtimeDir
$node = Join-Path $runtimeDir 'node-v24.22.0-win-x64/node.exe'
if ((& $node -p 'process.versions.node') -ne '24.22.0') { throw 'Wrong Node' }
$npm = Join-Path $runtimeDir 'node-v24.22.0-win-x64/node_modules/npm/bin/npm-cli.js'
if ((& $node $npm --version) -ne '11.19.1') { throw 'Wrong npm' }
$adapter = @(Get-CimInstance Win32_VideoController | Where-Object Name -eq 'Intel(R) Iris(R) Xe Graphics')
if ($adapter.Count -ne 1 -or $adapter[0].DriverVersion -ne '31.0.101.4953') { throw 'Hardware/driver changed' }
$os = Get-CimInstance Win32_OperatingSystem
$cpu = @(Get-CimInstance Win32_Processor)
if ($os.BuildNumber -ne '26300' -or $cpu.Count -ne 1 -or $cpu[0].Name -notmatch 'i7-1355U' -or $cpu[0].NumberOfLogicalProcessors -ne 12) { throw 'Host identity changed' }
if ([long]$os.FreePhysicalMemory * 1KB -lt 6GB) { throw 'Insufficient free RAM margin' }
$drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($trial.FullName))
if ($drive.AvailableFreeSpace -lt 4GB) { throw 'Insufficient free disk margin' }
[pscustomobject]@{ measuredUtc=[datetime]::UtcNow.ToString('o'); build=$os.BuildNumber; driver=$adapter[0].DriverVersion; freeRamBytes=[long]$os.FreePhysicalMemory * 1KB; freeDiskBytes=$drive.AvailableFreeSpace } | ConvertTo-Json | Set-Content (Join-Path $trial.FullName 'host.json')
$raw = & $helper --probe
if ($LASTEXITCODE -ne 0) { throw 'Worker probe failed' }
$raw | Set-Content (Join-Path $trial.FullName 'vulkan-budget.json')
$probe = $raw | ConvertFrom-Json
if ($probe.availableLocalHeapBytes -lt 2GB -or $probe.driverVersion -ne 1659737 -or $probe.deviceId -ne 42913 -or $probe.vulkanApiVersion -ne 4206856) { throw 'Vulkan admission mismatch' }
@("candidate=$candidate",'tree=88bb2118371e524dc005c85edcdbb7f2fa1eaf73',"workerSha256=$workerHash",'Node=24.22.0','npm=11.19.1',"PowerShell=$($PSVersionTable.PSVersion)",'inference=NOT AUTHORIZED') | Set-Content (Join-Path $trial.FullName 'source-runtime.txt')
$profileDir = Join-Path $trial.FullName 'profile'
```

This preflight does not certify the local generated build bytes, current GPU counters or successful inference. It checks source/worker/components and reuses the maintainer's accepted native build. If the build or dependencies were altered, stop and restore the exact pinned build with its normal install/build steps; determine affected validation before proceeding. No successful UI repetition is required solely for unchanged documentation.

## After explicit authorization only — one operation at a time

Record the authorization and exact permitted cases in the private evidence directory. Do not interpret approval of this document as approval to execute it. Launch uses normal singleton/security behavior; no sandbox flags or private-session-key extraction.

```powershell
# Set true only after explicit maintainer authorization for this bounded trial.
$ImageQualificationAuthorized = $false
if (!$ImageQualificationAuthorized) { throw 'Inference is not authorized. Stop before launching qualification.' }
$keys = @('SIAAS_NODE_EXECUTABLE','SIAAS_RC7_WORKER_SHA256','SIAAS_RC7_VK_DRIVER_VERSION','SIAAS_RC7_VULKAN_QUALIFICATION')
$old = @{}
foreach ($key in $keys) { $old[$key] = [Environment]::GetEnvironmentVariable($key,'Process') }
if (Test-Path -LiteralPath $profileDir) { throw 'Use a fresh disposable profile for the initial launch' }
Push-Location $root
try {
    $env:SIAAS_NODE_EXECUTABLE = $node
    $env:SIAAS_RC7_WORKER_SHA256 = $workerHash
    $env:SIAAS_RC7_VK_DRIVER_VERSION = '1659737'
    $env:SIAAS_RC7_VULKAN_QUALIFICATION = '1'
    & (Join-Path $root 'node_modules/electron/dist/electron.exe') (Join-Path $root 'desktop/main.cjs') "--user-data-dir=$profileDir"
    if ($LASTEXITCODE -ne 0) { throw "Electron exited $LASTEXITCODE" }
} finally {
    Pop-Location
    foreach ($key in $keys) { [Environment]::SetEnvironmentVariable($key,$old[$key],'Process') }
}
```

In the disposable app, install the two verified LOCAL paths through Media Engine Settings. Enable the separate 256 × 256 generation opt-in. Create a fresh project/assistant with no Ollama model selected and set `media.image.generate` to Ask. Start the monitor below before submission. Submit exactly:

```text
/media {"kind":"generate-image","prompt":"A red ceramic cup on a white table","width":256,"seed":41}
```

Check the operation-specific approval and Vulkan0 profile, approve once, then wait. No standalone sd-cli invocation qualifies the application. No automatic retry after a generic error. Retain the execution trace first, including reason_code, worker_exit and backend_exit if present. Worker exit 14 means backend failure; preserve the separate unsigned sd-cli status rather than replacing it with 1 or 14. Other worker codes include admission 11, containment 12, creation 13, controller closure 16, PNG decode 17 and wall timeout 124. Missing numeric backend status remains missing evidence, not success.

In a second native PowerShell window, use the same source/profile paths and run the already validated monitor (do not repeat its fixture tests on unchanged source):

```powershell
$root = (Get-Item -LiteralPath (Read-Host 'Exact qualified source directory')).FullName
$profileDir = (Get-Item -LiteralPath (Read-Host 'Disposable image profile directory')).FullName
$PSNativeCommandUseErrorActionPreference = $false
pwsh -NoProfile -File (Join-Path $root 'scripts/monitor-windows-media.ps1') -ProfileDir $profileDir -TimeoutSeconds 180 -IntervalMilliseconds 250
$monitorExit = $LASTEXITCODE
Write-Host "Monitor exit=$monitorExit"
if ($monitorExit -ne 0) { throw 'Incomplete/error monitoring; preserve evidence and stop qualification' }
```

Exit 0 requires a scoped backend sighting, valid GPU sample and observed exit; exit 2 is incomplete; exit 1 is an error. A header-only CSV or process listing is not GPU placement evidence. Record missing/ambiguous adapter counters explicitly. The application's pinned placement parser requires positive Vulkan0 compute peaks for clip/unet/taesd and GPU-only model parameters. Direct graph execution need not emit SPLIT lines. CPU/foreign buffers, missing peaks or receipt fail the run. The app retains bounded success metrics and sanitized failure codes, not a persistent raw backend log; do not fabricate per-stage measurements from the monitor. Independent raw-log inspection would require a separately reviewed diagnostic capture change and affected validation.

Stop on any admission/hash/device mismatch, foreign placement, missing counters/receipt, invalid output, resource limit, unexpected child exit or leftover process/staging. Do not raise limits, change driver pins, select CPU or download another model to obtain PASS. If processes survive the 90-second worker deadline, request normal application cancellation/close, retain exact scoped PIDs and evidence and stop; never kill unrelated processes or start another job.

## Output, cancellation and revocation evidence

After a successful approved job, save its PNG and record the approved project, assistant and artifact IDs. Check the artifact is absent from another assistant/project in the disposable app, then close the app normally. Independently decode/hash it and read its receipt with the same portable Node. Keep IDs and database private.

```powershell
$png = (Get-Item -LiteralPath (Read-Host 'Downloaded approved PNG')).FullName
if ((Get-Item -LiteralPath $png).Length -gt 4MB) { throw 'PNG exceeds output limit' }
$id = Read-Host 'Artifact ID from the approved assistant'
Add-Type -AssemblyName System.Drawing
$bmp = [System.Drawing.Bitmap]::new($png)
try {
    if ($bmp.RawFormat.Guid -ne [System.Drawing.Imaging.ImageFormat]::Png.Guid -or $bmp.Width -ne 256 -or $bmp.Height -ne 256) { throw 'Invalid decoded PNG' }
    $colors = [Collections.Generic.HashSet[int]]::new()
    for ($y=0; $y -lt 256; $y++) { for ($x=0; $x -lt 256; $x++) { [void]$colors.Add($bmp.GetPixel($x,$y).ToArgb()) } }
    if ($colors.Count -lt 2) { throw 'Uniform image' }
} finally { $bmp.Dispose() }
$sha = (Get-FileHash -LiteralPath $png).Hash.ToLowerInvariant()
$projectId = Read-Host 'Project ID from the approved request'
$assistantId = Read-Host 'Assistant ID from the approved request'
$checkReceipt = @'
import {DatabaseSync} from "node:sqlite";
import {createHash} from "node:crypto";
const [file,id,sha,project,assistant] = process.argv.slice(1);
const db = new DatabaseSync(file,{readOnly:true});
const r = db.prepare("SELECT f.digest,f.mime,f.bytes,q.peak_job_commit_bytes AS peak,q.wall_ms AS wall FROM media_files f JOIN media_qualification q ON q.file_id=f.id WHERE f.id=? AND f.project_id=? AND f.assistant_id=?").get(id,project,assistant);
if (!r || r.mime !== "image/png" || r.digest !== sha || createHash("sha256").update(r.bytes).digest("hex") !== sha || r.peak <= 0 || r.peak > 4831838208 || r.wall <= 0 || r.wall > 90000) process.exitCode = 1;
else console.log(JSON.stringify({sha,peakJobCommitBytes:r.peak,wallMs:r.wall}));
db.close();
'@
& $node --input-type=module -e $checkReceipt (Join-Path $profileDir 'siaas.sqlite') $id $sha $projectId $assistantId
if ($LASTEXITCODE -ne 0) { throw 'Qualification receipt mismatch' }
$staging = Join-Path $profileDir 'media-staging-windows'
if (Test-Path -LiteralPath $staging) {
    if (@(Get-ChildItem -LiteralPath $staging -Force).Count) { throw 'Staging not empty' }
}
```

Compare receipt project/assistant IDs with the approved request. Verify the artifact is not accessible from a different assistant/project through normal app/API scope tests. An independent PNG decode and stored digest plus enforced placement/metrics are all required; no single screenshot closes the gate.

Only if separately covered by the authorization, run subsequent cases one at a time with a new Ask approval and separate monitor output:

1. **Explicit cancellation:** cancel during observed backend execution, then verify both scoped PIDs exit, no new artifact is committed, staging is empty, and trace records cancellation. A cancellation before the backend starts does not prove in-flight termination.
2. **Revocation:** during an observed owned backend job change the project's `media.image.generate` permission to Deny. If separately authorized, repeat once for disabling generation, with a new approval and independent monitor. Record the permission-save completion timestamp and both owned process exit timestamps. Require `tool.revoked` / `media-revoked`, no newly committed artifact and empty staging. The Gateway observes scoped changes every 25 ms and fixture tests assert termination below 750 ms on Linux and Windows executable fixtures; neither is a proven Windows GPU bound. For this proposed Windows trial use **2 seconds** after confirmed revocation as an operator stop threshold (250 ms monitoring resolution), not a guaranteed performance claim: if either owned process remains, cancel explicitly, preserve evidence and mark FAIL. Never kill unrelated processes. Deny then Allow must not resurrect the original run; a new request requires fresh Ask approval. Changing another project's permissions must not stop this job. A completion/commit that demonstrably preceded revocation is classified completed-before-revocation, not a revocation PASS; do not silently relabel an ambiguous timing result. Do not attempt two GPU jobs concurrently to test isolation: same-database bounded executable fixtures cover that case without added GPU load.
3. **Controller death/limits:** reuse historical native Job Object fixtures as containment evidence only. Do not deliberately crash the whole desktop or repeat expensive model runs to test each limit. Any new controller-death scenario needs a separate disposable, scoped authorization and process identity checks; no duplicate retained Job handle may keep the job alive.

### Read-only evidence for separately approved interruption cases

Use a fresh disposable profile per case, repeat preflight and launch only for the specifically approved case. In the monitor shell set `$node` to the verified portable node.exe from that trial. Enter the project and assistant IDs from the approved app context. Before submitting the request, establish the scoped artifact baseline:

```powershell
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
```

Start the GPU monitor in its own shell as above. In the baseline shell, run the following observer before approving. It waits for the worker and backend in the same disposable job directory and retains their Process objects. When prompted, use the app to cancel the live request or save Deny, according to the authorized case. Retain the application's timestamp or a private timestamped recording of the confirmed action. The start of the observer prompt precedes human reaction and is not the time of the save. If switching screens itself cancels the request, classify the result by its observed trace.

```powershell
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
```

The operator enforces the 2-second stop threshold for revocation from the confirmed save; the observer's outer wait only collects exit evidence. Missing action time, missing process handle, a completed run, or an intervention after exit cannot establish in-flight revocation. After the app reports its terminal status and cleanup settles, check the exact trace in the baseline shell. Keep numeric values as recorded, including zero and absent values.

```powershell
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
```

Keep the original output, monitor CSV, source/runtime/hash record, bounded trace outcomes, private receipt, case timings, cancellation/revocation observations and cleanup result. Record each as PASS/FAIL/INCOMPLETE/NOT RUN. Review locally and publish only a sanitized summary; never commit profile SQLite, raw traces, desktop keys, paths or private screenshots. Preserve evidence before removing the disposable profile/runtime. Do not delete the verified caches or historical acceptance bundles.

Successful image qualification would still leave real generative video, supported-platform packaging and final L3 open. Wan acquisition and video execution require separate authorization and an enforceable video resource profile; deterministic FFmpeg output is not a substitute. This document authorizes neither image inference nor release operations.
