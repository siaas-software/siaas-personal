# RC7 native media qualification

Only the Linux x86-64 SDXS CPU image profile and the Linux FFmpeg worker have executable application evidence. The image worker has a 4.5 GiB address-space ceiling, 100 CPU seconds and a 90-second deadline. Deterministic processing has a 1.5 GiB ceiling, 40 CPU seconds and a 30-second deadline. Both use the existing managed worker. Video generation remains a required open gate. This revision rejects it before inference. Linux Settings selects the CPU image profile. The Windows x64 source checkout has a separately enabled SDXS Vulkan qualification profile.

In a real approved AI Image Studio run on the Work Linux host, SDXS Q8_0 produced a decoded 256×256 PNG using seed 41, one step and two threads. Sampling the sd-cli process status every 50 ms observed VmPeak of 1,220,100 KiB and VmHWM of 834,892 KiB. These measurements cover this job only.

## Identify the host before acquiring models

On Windows 11, use PowerShell in the native desktop session. These commands only inspect the host. The expected maintainer configuration is an i7-1355U, Intel Iris Xe and approximately 32 GB installed RAM. Record actual results alongside the tested Git SHA.

~~~powershell
git rev-parse HEAD
Get-CimInstance Win32_Processor | Select-Object Name,NumberOfLogicalProcessors
Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,FreePhysicalMemory,FreeVirtualMemory,TotalVisibleMemorySize
Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion,PNPDeviceID
Get-CimInstance Win32_PerfFormattedData_PerfOS_Memory | Select-Object AvailableMBytes,CommittedBytes,CommitLimit
vulkaninfo --summary
~~~

On Linux record uname -sm, free -b, /proc/self/limits, the effective cgroup memory limit and current usage if available, and vulkaninfo --summary or nvidia-smi for the requested hardware. On macOS run sw_vers, uname -m, system_profiler SPDisplaysDataType, sysctl hw.memsize, vm_stat and ulimit -a. Record disk space for the download, verified installation, job staging and outputs. If a utility or counter is unavailable, record its absence. Shared memory and installed RAM alone cannot establish a GPU allocation budget.

## Verify a native backend

Use release [master-901-241518b](https://github.com/leejet/stable-diffusion.cpp/releases/tag/master-901-241518b). The following upstream archive digests identify candidates. Hardware execution outside the Linux CPU image profile remains unqualified.

| Platform | Archive | SHA-256 |
| --- | --- | --- |
| Windows Vulkan | sd-master-241518b-bin-win-vulkan-x64.zip | f1a0363afae20dbf9926575b82fabbd9cbabf8f547d084002b4b832fcfaf0604 |
| Windows CPU | sd-master-241518b-bin-win-cpu-x64.zip | 6e35d8782192074115c83da4f437de45da1bad5980abb9bbbc4f4ae60352f12c |
| Linux Vulkan | sd-master-241518b-bin-Linux-Ubuntu-24.04-x86_64-vulkan.zip | 667524da8e42ad2f0a60007d2a8864f0da742f3555809002f8b9368d4532d529 |
| Windows CUDA 12 | sd-master-241518b-bin-win-cuda12-x64.zip | d86f3b17c0839c331c2afd6d46c857a9af614b5e04669ea479c35ef8170ce496 |
| Windows CUDA runtime | cudart-sd-bin-win-cu12-x64.zip | fe20366827d357c00797eebb58244dddab7fd9a348d70090c3871004c320f38d |
| macOS arm64 | sd-master-241518b-bin-Darwin-macOS-26.6.2-arm64.zip | 8e506a59f242bc291385c36ff5f033ad2e8caa24e58cf6ec320edd2002d58e7f |

For Iris Xe choose only the Vulkan binary for GPU qualification. After consent to the binary download, set $archive to its path and run the following in PowerShell. Use a fresh destination. Stop on any digest mismatch. Inspect the listed backend device and driver together. A software Vulkan device does not qualify Iris Xe.

~~~powershell
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $archive).Hash -ne 'f1a0363afae20dbf9926575b82fabbd9cbabf8f547d084002b4b832fcfaf0604') { throw 'Vulkan archive digest mismatch' }
if (Test-Path .\rc7-vulkan) { throw 'Select a fresh directory' }
Expand-Archive -LiteralPath $archive -DestinationPath .\rc7-vulkan -ErrorAction Stop
$cli = (Get-ChildItem .\rc7-vulkan -Recurse -Filter sd-cli.exe -File -ErrorAction Stop).FullName
& $cli --list-devices
if ($LASTEXITCODE -ne 0) { throw 'Backend enumeration failed' }
~~~

For Linux or macOS verify archives using sha256sum or shasum -a 256, extract privately, and run the extracted sd-cli --list-devices. Record the exact accelerator ID. For CUDA require an NVIDIA driver/device, and for Metal require a compatible native Apple build with a Metal device reported by the backend. Prove compute and parameter placement on the requested device throughout inference with auto-fit off. Reject software rendering, automatic fallback and unmeasured mixed placement.

## Wan candidate manifest

The pinned [backend instructions](https://github.com/leejet/stable-diffusion.cpp/blob/241518b/docs/wan.md) use vid_gen, a diffusion model, UMT5-XXL and a Wan VAE. The following smaller T2V candidate has published LFS metadata. Both derivative repositories declare Apache-2.0. Retain original notices and review provenance for the specific revisions before distribution. No model files are bundled. A trusted model-file digest must match the metadata before use.

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| Wan2.1-T2V-1.3B-Q4_K_S.gguf | 816061024 | 65181afff758fba25cf311399ccb0638a746f8e0e6533e07a84a5a23e0c12318 |
| umt5-xxl-encoder-Q4_K_M.gguf | 3655145312 | 17cf97a5bbbc60a646d6105b832b6f657ce904a8a1ad970e4b59df0c67584a40 |
| wan_2.1_vae.safetensors | 253815318 | 2fc39d31359a4b0a64f55876d8ff7fa8d780956ae2cb13463b0223e15148976b |

[Diffusion checkpoint and conversion notices](https://huggingface.co/off-grid-ai/Wan2.1-T2V-1.3B-GGUF/tree/1ba777b2426d5717dd0fddb1100078604a9d4667) · [VAE and text encoder](https://huggingface.co/off-grid-ai/Video-Companions-GGUF/tree/18b5ae5e93799acd6cd20819f898ff60f4b822d1)

Complete weights total 4,725,021,654 bytes. The publisher reports 8.479 GiB peak GPU allocation and 1.403 GiB peak host RAM for plain Q4 on RTX PRO 6000 Blackwell, 832×480, 65 frames, 20 steps. That binary has a different identity from the SIAAS CPU backend. These figures establish neither a CPU virtual-memory bound nor an Iris Xe shared-memory bound. The Work executor exposes 10,451,427,328 bytes of RAM, zero swap and no graphics device. Peak memory and a safe execution budget for these exact quantizations on its CPU are unknown. Keep downloads and inference disabled pending evidence on a compatible qualification host. [Matched benchmark](https://huggingface.co/off-grid-ai/Wan2.1-T2V-1.3B-GGUF/blob/1ba777b2426d5717dd0fddb1100078604a9d4667/BENCHMARKS.md)

## Native application gates

1. In a disposable checkout with the pinned dependencies installed, run npm run desktop:build and node tests/actions-ui.mjs in the signed-in graphical session. Preserve the Electron singleton and sandbox controls. Record startup errors verbatim. A Linux Work run previously stopped at process-singleton socket creation.
2. On Linux x86-64 with the verified SDXS archive and model already available, set SIAAS_TEST_SD_ZIP and SIAAS_TEST_SD_MODEL to their absolute paths. Set SIAAS_TEST_RC7_TEMPLATES to a checkout of Templates commit 4832a2a972c6e21d4495d6cb108810258b079138. Run node --import tsx tests/project-chat-api.mjs --media --generate-image. The test imports the studio, requests approval, decodes the resulting PNG and exercises deterministic video. This is production desktop HTTP acceptance.
3. For the Windows Iris Xe image trial, follow the qualification procedure below. Windows video and macOS workers still lack qualification. Before evaluating a new platform profile, require an enforceable memory/process budget, deadline, process-tree termination, cancellation, disk quota and staging cleanup in the shared engine. Require separate consent for model downloads and expensive CPU inference. Qualify the exact three-component set against the pinned backend before making it selectable.
4. Once a video profile is implemented and independently qualified, import AI Video Studio in a fresh project, enable the verified profile, choose Ask for media generation, submit a supported multi-frame video prompt with a fixed seed, and explicitly approve the displayed operation. Retain component hashes, device placement, dimensions, frame count, FPS, steps, seed, consent and execution IDs. Sample peak committed/virtual memory and peak RSS plus GPU usage by process; on Windows use Process Private Bytes, Working Set Peak, and GPU Process Memory dedicated/shared counters during the entire job. Record sampling interval and any missing counters. Run a second request and cancel it. Check for stopped children, an empty staging area, no cancelled artifact and one completion for the approved job.
5. Download the approved artifact. Run the command below and independently decode the full video. Compare dimensions, decoded frame count and duration against the approved profile. Hash the file with Get-FileHash, sha256sum or shasum -a 256 and compare with the stored artifact digest. Verify job and artifact provenance in the same assistant and project. Confirm a second assistant cannot retrieve it. Keep generative acceptance open until all of these observations exist.

~~~sh
ffprobe -v error -count_frames -show_entries stream=codec_name,width,height,r_frame_rate,nb_read_frames:format=format_name,duration -of json result.mp4
ffmpeg -v error -xerror -i result.mp4 -map 0:v:0 -f null -
~~~

## Windows worker implementation requirements

Use the existing Media Engine execution path and bind the selected adapter, profile revision, backend and component digests to the approved operation. Treat a driver, component or device change as requiring requalification. Keep the capability disabled until real model execution and artifact verification succeed on that combination.

On Windows 11, configure the Job Object before creating the backend. Supply it through PROC_THREAD_ATTRIBUTE_JOB_LIST in STARTUPINFOEX at process creation, create the backend suspended and verify membership before resuming. This covers controller death between process creation and a later assignment. [Windows process creation attributes](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-updateprocthreadattribute) Configure the job with kill-on-close, a bounded process count, job memory and CPU time limits, and no child breakaway. The controlling process must retain the only job handle, without inheritance by children. If assignment or limit setup fails, terminate the suspended process. Enforce elapsed time separately. Exercise cancellation, timeout and controller termination on the native host and verify that every descendant exits before cleanup. [Windows Job Objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects)

A Job Object's system-memory limit does not establish a GPU allocation limit. Identify the same physical adapter in Vulkan and the OS, record the driver and observe the current dedicated/shared budget throughout loading, sampling and decode. Require an enforceable resource envelope for the chosen backend and bounded input dimensions, frames and steps. A budget sample alone cannot qualify a profile. Stage only verified files in a private directory, reject reparse-point escapes, and publish only a decoded, validated artifact after checking the current project, assistant, approval and configuration. Exercise revocation during processing and verify cleanup without publication. [DXGI video memory budgeting](https://learn.microsoft.com/en-us/windows/win32/api/dxgi1_4/ns-dxgi1_4-dxgi_query_video_memory_info)

### Native qualification record

The maintainer verified device enumeration on November 30, 2026. Windows 11 Enterprise build 26300, PowerShell 7.6.10, i7-1355U (12 logical processors), Iris Xe driver 31.0.101.4953. Total usable RAM was approximately 31.7 GiB and available RAM approximately 14 GiB. Vulkan instance 1.3.301, device API 1.3.264. The Windows Vulkan archive in the table above passed SHA-256 verification. The Vulkan and Alder Lake CPU backend DLLs loaded. The backend returned exit code 0.

```text
ggml_vulkan: Found 1 Vulkan devices:
ggml_vulkan: 0 = Intel(R) Iris(R) Xe Graphics (Intel Corporation) | uma: 1 | fp16: 1 | bf16: 0 | fp4: 0 | warp size: 32 | shared memory: 32768 | int dot: 1 | matrix cores: none
Vulkan0 Intel(R) Iris(R) Xe Graphics
CPU 13th Gen Intel(R) Core(TM) i7-1355U
```

On November 30 the maintainer built 8a31e014d99d3bbaa3162f5fb0519c71d0c7a6c6 from its source ZIP with Go 1.25.6 windows/amd64, Node 24.21.0 and npm 11.19.0. Desktop installation, native containment tests (five passed, two subprocess fixtures skipped at top level), worker digest, heap admission, both component digests and Settings installation passed. The probe returned deviceId 42913, API 4206856, driverVersion 1659737 and availableLocalHeapBytes 16208594944.

At 15:57:11 the first request reached Ask. The operator could not see the card above the assistant title. It expired at 15:58:11. The second request was explicitly approved at 16:03:44. The trace recorded tool.started followed by tool.failed and execution.failed at 16:03:57. No valid GPU samples or artifact were available. No helper or backend processes remained. Staging was empty and its ACL was protected with the current user as owner and FullControl. The historical monitor tracked sightings independently of usable GPU counters and could create placeholder rows. The absent CSV and the completion message establish neither backend startup nor GPU incompatibility.

Review of pinned stable-diffusion.cpp commit 241518b35decc6e7042037c1e224142f7c42aee3 identified two execution paths. ComputeWorkspace::needs_scheduler can select direct single-device graph execution when all operators are supported. That path need not emit a scheduler SPLIT line. The existing qualification verifier requires positive placement evidence and fails closed if it is missing. This is a potential explanation for a future evidence failure, not a diagnosis of the November 30 run. The old application also replaced worker, receipt and placement exceptions with one generic message. The native helper in this checkpoint can return its own numeric exit code but maps a nonzero sd-cli status to “backend failed”; the underlying numeric backend status cannot be reconstructed from that message.

Image qualification remains open. In-flight native cancellation and revocation await execution. The next trial repeats the same bounded operation. It uses the normal Electron application, the assistant's operation-specific Ask approval, and the shared Media Engine. A device listing or a standalone generator run cannot close this gate.

| Native test after worker implementation | Evidence required |
| --- | --- |
| Job configuration and creation | Record job flags and read-back limits in bytes, CPU time units, process count and elapsed seconds. Verify membership with IsProcessInJob before resuming. Test setup failure and controller exit while suspended. |
| Cancellation and controller failure | Use a test worker with a child in the same job. Cancel during staging, inference and output validation. In a separate disposable run terminate the controller. Confirm both PIDs exit, job active-process count reaches zero when observable, the project contains no partial output and staging is empty after restart. |
| Limits and cleanup | Exercise each configured limit with a small native test fixture under a reduced test budget before running a model. Record the limit, observed termination reason, elapsed time, peak memory, exit status and remaining files. A fixture qualifies containment only. |
| Device and artifact | Run an approved real model with fixed parameters through the assistant. Record component hashes and selected device, check per-component placement, independently decode and hash the downloaded result as above. Check isolation, revocation and cleanup. |

For a controller-death test, an observer must not retain a duplicate job handle that would keep the job alive. Record process identities and exit using process handles. Keep acceptance open if a limit cannot be enforced, counters cannot distinguish the selected device or the native application execution is unavailable.

### Run the first Windows image trial

Use the verified source ZIP of the exact candidate SHA in the PR checkpoint. Run these blocks in order in native, non-elevated PowerShell 7. Use the official Go 1.25.6 windows/amd64 toolchain and the project's Node 24 runtime. Keep the disposable profile separate from existing projects. Run the native Job Object tests and heap admission before acquiring the model.

~~~powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$candidate = (Read-Host 'Exact candidate commit from the qualification checkpoint').Trim()
$tree = (Read-Host 'Expected full source tree SHA from the same checkpoint').Trim()
if ($candidate -cnotmatch '^[a-f0-9]{40}
if ((go version) -ne 'go version go1.25.6 windows/amd64') { throw 'Go 1.25.6 windows/amd64 required' }
if ((node -p "process.versions.node.split('.')[0]") -ne '24') { throw 'Node 24 required' }
$adapter = @(Get-CimInstance Win32_VideoController | Where-Object Name -eq 'Intel(R) Iris(R) Xe Graphics')
if ($adapter.Count -ne 1 -or $adapter[0].DriverVersion -ne '31.0.101.4953') { throw 'Adapter or Windows driver changed' }
$trial = New-Item -Type Directory -Path (Join-Path $env:TEMP ("siaas-rc7-image-" + [guid]::NewGuid()))
$profileDir = Join-Path $trial.FullName 'profile'
npm run desktop:install
$helper = Join-Path $root '.next\standalone\scripts\windows-media-worker.exe'
New-Item -ItemType Directory -Force (Split-Path $helper) | Out-Null
$env:CGO_ENABLED='0'
$env:GO111MODULE='on'
$env:GOTOOLCHAIN='local'
Push-Location scripts/windows-media-worker
try {
    go test -count=1 -timeout 60s -v . | Tee-Object (Join-Path $trial.FullName 'containment.txt')
    go build -buildvcs=false -trimpath -ldflags='-s -w -buildid=' -o $helper .
} finally { Pop-Location }
$expected = 'c701b183ad352c603a5adc8d52fd05c2c6e1da624c30638192da3f759b4a12f5'
if ((Get-FileHash $helper).Hash -ne $expected) { throw 'Worker digest differs. Stop here.' }
$raw = & $helper --probe
$probe = $raw | ConvertFrom-Json
$raw | Set-Content (Join-Path $trial.FullName 'vulkan-budget.json')
if ($probe.availableLocalHeapBytes -lt 2GB -or !$probe.driverVersion) { throw 'Vulkan heap or driver admission failed' }
$env:SIAAS_RC7_WORKER_SHA256 = $expected
$env:SIAAS_RC7_VK_DRIVER_VERSION = [string]$probe.driverVersion
$env:SIAAS_RC7_VULKAN_QUALIFICATION = '1'
~~~

Reuse the verified backend ZIP and SDXS file from the first trial. The prior disposable profile also retains the two installed files under media-components, with their SHA-256 as filenames. Select their absolute paths below and install them in the fresh disposable profile after verification.

~~~powershell
$archive = (Get-Item -LiteralPath (Read-Host 'Existing verified backend ZIP or digest-named installed file')).FullName
$model = (Get-Item -LiteralPath (Read-Host 'Existing verified SDXS model or digest-named installed file')).FullName
$repo = 'concedo/sdxs-512-tinySDdistilled-GGUF'
$rev = '3144d898d61492f8382ffcabec055733fc5b2a0e'
$digest = '409ab23582ee074c6b9d5395784fc0741b0599fb9d138686c69087c71678eb6a'
if ((Get-FileHash $archive).Hash -ne 'f1a0363afae20dbf9926575b82fabbd9cbabf8f547d084002b4b832fcfaf0604') { throw 'Backend digest differs' }
if ((Get-FileHash $model).Hash -ne $digest) { throw 'Model digest differs' }
$env:SIAAS_NODE_EXECUTABLE = (Get-Command node.exe).Source
Write-Host "Profile: $profileDir`nBackend: $archive`nModel: $model"
& .\node_modules\.bin\electron.cmd .\desktop\main.cjs "--user-data-dir=$profileDir"
~~~

1. Enable the Windows qualification in Media Engine Settings. Install the two absolute local paths printed above. Enable the 256 × 256 test. In a fresh project and assistant, set media generation to **Ask**. Before submitting, start the measurement block below in a second PowerShell window.
2. Submit `/media {"kind":"generate-image","prompt":"A red ceramic cup on a white table","width":256,"seed":41}` in that assistant's chat. Verify the Vulkan0 qualification profile and the displayed operation, then explicitly approve once. The worker uses one step, one thread, auto-fit off, a single active backend process, 4.5 GiB job commit, 100 seconds job CPU time, a 90-second wall deadline, and a 512 MiB single Vulkan allocation setting. The backend's 1.5 GiB buffer setting and 2 GiB free heap admission are distinct from total memory used by Windows or the graphics driver. Mixed placement, unavailable placement evidence or missing receipt fails qualification.
3. Download the result. Retain the execution ID, scoped artifact ID, trace outcome, worker SHA, heap probe, counter samples and decoded dimensions. Repeat with a fresh approval, cancel during execution, then verify the backend exited and no second artifact was published. Exercise revocation during a separate job and the controller-close tests above. A run with missing counters, fallback, setup failure, or incomplete cleanup remains open.
4. Keep Wan Q4 blocked pending successful image qualification and a separate video-specific enforceable resource envelope. The image profile does not authorize any video download.

Start the monitor in a second native PowerShell 7 window before submitting the request. Use the extracted candidate's source directory and the absolute disposable profile directory. Exit 0 requires a scoped backend sighting, a valid GPU sample and observed exit. Exit 2 means incomplete observations. Exit 1 indicates an input or monitoring error. A header-only CSV contains zero samples. Sampling can miss short-lived processes.

~~~powershell
$root = (Get-Item -LiteralPath (Read-Host 'Candidate source directory')).FullName
$profileDir = (Get-Item -LiteralPath (Read-Host 'Disposable profile directory')).FullName
$PSNativeCommandUseErrorActionPreference = $false
pwsh -NoProfile -File (Join-Path $root 'tests/windows-media-monitor.ps1')
if ($LASTEXITCODE -ne 0) { throw 'Monitor regression failed' }
pwsh -NoProfile -File (Join-Path $root 'scripts/monitor-windows-media.ps1') -ProfileDir $profileDir
Write-Host "Monitor exit code $LASTEXITCODE"
~~~

After the run, close the disposable app normally and independently decode the downloaded PNG and verify the receipt from its SQLite database. Use the artifact ID from this assistant. Compare the reported project and assistant IDs with the approved operation.

~~~powershell
$png = (Resolve-Path (Read-Host 'Path to downloaded PNG')).Path
$id = Read-Host 'Approved artifact ID'
Add-Type -AssemblyName System.Drawing
$bmp = [System.Drawing.Bitmap]::new($png)
try {
    if ($bmp.RawFormat.Guid -ne [System.Drawing.Imaging.ImageFormat]::Png.Guid -or $bmp.Width -ne 256 -or $bmp.Height -ne 256) { throw 'Image format or dimensions differ' }
    $colors = [System.Collections.Generic.HashSet[int]]::new()
    for ($y=0; $y -lt 256; $y++) { for ($x=0; $x -lt 256; $x++) { [void]$colors.Add($bmp.GetPixel($x,$y).ToArgb()) } }
    if ($colors.Count -lt 2) { throw 'Uniform image' }
} finally { $bmp.Dispose() }
$sha = (Get-FileHash $png).Hash.ToLowerInvariant()
node --input-type=module -e 'import {DatabaseSync} from "node:sqlite"; const [db,id,sha]=process.argv.slice(1); const r=new DatabaseSync(db,{readOnly:true}).prepare("SELECT project_id,assistant_id,digest,peak_job_commit_bytes,wall_ms FROM media_files JOIN media_qualification ON file_id=id WHERE id=?").get(id); if(!r||r.digest!==sha||!r.peak_job_commit_bytes||!r.wall_ms)process.exit(1); console.log(JSON.stringify(r))' (Join-Path $profileDir 'siaas.sqlite') $id $sha
if (@(Get-ChildItem -Force -LiteralPath (Join-Path $profileDir 'media-staging-windows')).Count) { throw 'Staging still occupied' }
~~~
 -or $zipHash -notmatch '^[a-f0-9]{64}
if ((go version) -ne 'go version go1.25.6 windows/amd64') { throw 'Go 1.25.6 windows/amd64 required' }
if ((node -p "process.versions.node.split('.')[0]") -ne '24') { throw 'Node 24 required' }
$adapter = @(Get-CimInstance Win32_VideoController | Where-Object Name -eq 'Intel(R) Iris(R) Xe Graphics')
if ($adapter.Count -ne 1 -or $adapter[0].DriverVersion -ne '31.0.101.4953') { throw 'Adapter or Windows driver changed' }
$trial = New-Item -Type Directory -Path (Join-Path $env:TEMP ("siaas-rc7-image-" + [guid]::NewGuid()))
$profileDir = Join-Path $trial.FullName 'profile'
npm run desktop:install
$helper = Join-Path $root '.next\standalone\scripts\windows-media-worker.exe'
New-Item -ItemType Directory -Force (Split-Path $helper) | Out-Null
$env:CGO_ENABLED='0'
$env:GO111MODULE='on'
$env:GOTOOLCHAIN='local'
Push-Location scripts/windows-media-worker
try {
    go test -count=1 -timeout 60s -v . | Tee-Object (Join-Path $trial.FullName 'containment.txt')
    go build -buildvcs=false -trimpath -ldflags='-s -w -buildid=' -o $helper .
} finally { Pop-Location }
$expected = 'c701b183ad352c603a5adc8d52fd05c2c6e1da624c30638192da3f759b4a12f5'
if ((Get-FileHash $helper).Hash -ne $expected) { throw 'Worker digest differs. Stop here.' }
$raw = & $helper --probe
$probe = $raw | ConvertFrom-Json
$raw | Set-Content (Join-Path $trial.FullName 'vulkan-budget.json')
if ($probe.availableLocalHeapBytes -lt 2GB -or !$probe.driverVersion) { throw 'Vulkan heap or driver admission failed' }
$env:SIAAS_RC7_WORKER_SHA256 = $expected
$env:SIAAS_RC7_VK_DRIVER_VERSION = [string]$probe.driverVersion
$env:SIAAS_RC7_VULKAN_QUALIFICATION = '1'
~~~

With explicit consent to acquire the MIT backend (31,950,469 bytes) and OpenRAIL++ model (682,847,200 bytes), run the block below. The model is the combined SDXS Q8_0 GGUF with text encoder and tiny decoder. Keep several GiB of local disk available for imports, staging and build products. The commands select the model by immutable revision and verify its LFS digest.

~~~powershell
$archive = Join-Path $trial.FullName 'backend.zip'
$model = Join-Path $trial.FullName 'sdxs.gguf'
$repo = 'concedo/sdxs-512-tinySDdistilled-GGUF'
$rev = '3144d898d61492f8382ffcabec055733fc5b2a0e'
$digest = '409ab23582ee074c6b9d5395784fc0741b0599fb9d138686c69087c71678eb6a'
if ((Get-FileHash $archive).Hash -ne 'f1a0363afae20dbf9926575b82fabbd9cbabf8f547d084002b4b832fcfaf0604') { throw 'Backend digest differs' }
if ((Get-FileHash $model).Hash -ne $digest) { throw 'Model digest differs' }
$env:SIAAS_NODE_EXECUTABLE = (Get-Command node.exe).Source
Write-Host "Profile: $profileDir`nBackend: $archive`nModel: $model"
& .\node_modules\.bin\electron.cmd .\desktop\main.cjs "--user-data-dir=$profileDir"
~~~

1. Enable the Windows qualification in Media Engine Settings. Install the two absolute local paths printed above. Enable the 256 × 256 test. In a fresh project and assistant, set media generation to **Ask**. Before submitting, start the measurement block below in a second PowerShell window.
2. Submit `/media {"kind":"generate-image","prompt":"A red ceramic cup on a white table","width":256,"seed":41}` in that assistant's chat. Verify the Vulkan0 qualification profile and the displayed operation, then explicitly approve once. The worker uses one step, one thread, auto-fit off, a single active backend process, 4.5 GiB job commit, 100 seconds job CPU time, a 90-second wall deadline, and a 512 MiB single Vulkan allocation setting. The backend's 1.5 GiB buffer setting and 2 GiB free heap admission are distinct from total memory used by Windows or the graphics driver. Mixed placement, unavailable placement evidence or missing receipt fails qualification.
3. Download the result. Retain the execution ID, scoped artifact ID, trace outcome, worker SHA, heap probe, counter samples and decoded dimensions. Repeat with a fresh approval, cancel during execution, then verify the backend exited and no second artifact was published. Exercise revocation during a separate job and the controller-close tests above. A run with missing counters, fallback, setup failure, or incomplete cleanup remains open.
4. Keep Wan Q4 blocked pending successful image qualification and a separate video-specific enforceable resource envelope. The image profile does not authorize any video download.

Start the monitor in a second native PowerShell 7 window before submitting the request. Use the extracted candidate's source directory and the absolute disposable profile directory. Exit 0 requires a scoped backend sighting, a valid GPU sample and observed exit. Exit 2 means incomplete observations. Exit 1 indicates an input or monitoring error. A header-only CSV contains zero samples. Sampling can miss short-lived processes.

~~~powershell
$root = (Get-Item -LiteralPath (Read-Host 'Candidate source directory')).FullName
$profileDir = (Get-Item -LiteralPath (Read-Host 'Disposable profile directory')).FullName
pwsh -NoProfile -File (Join-Path $root 'scripts/monitor-windows-media.ps1') -ProfileDir $profileDir
Write-Host "Monitor exit code $LASTEXITCODE"
~~~

After the run, close the disposable app normally and independently decode the downloaded PNG and verify the receipt from its SQLite database. Use the artifact ID from this assistant. Compare the reported project and assistant IDs with the approved operation.

~~~powershell
$png = (Resolve-Path (Read-Host 'Path to downloaded PNG')).Path
$id = Read-Host 'Approved artifact ID'
Add-Type -AssemblyName System.Drawing
$bmp = [System.Drawing.Bitmap]::new($png)
try {
    if ($bmp.RawFormat.Guid -ne [System.Drawing.Imaging.ImageFormat]::Png.Guid -or $bmp.Width -ne 256 -or $bmp.Height -ne 256) { throw 'Image format or dimensions differ' }
    $colors = [System.Collections.Generic.HashSet[int]]::new()
    for ($y=0; $y -lt 256; $y++) { for ($x=0; $x -lt 256; $x++) { [void]$colors.Add($bmp.GetPixel($x,$y).ToArgb()) } }
    if ($colors.Count -lt 2) { throw 'Uniform image' }
} finally { $bmp.Dispose() }
$sha = (Get-FileHash $png).Hash.ToLowerInvariant()
node --input-type=module -e 'import {DatabaseSync} from "node:sqlite"; const [db,id,sha]=process.argv.slice(1); const r=new DatabaseSync(db,{readOnly:true}).prepare("SELECT project_id,assistant_id,digest,peak_job_commit_bytes,wall_ms FROM media_files JOIN media_qualification ON file_id=id WHERE id=?").get(id); if(!r||r.digest!==sha||!r.peak_job_commit_bytes||!r.wall_ms)process.exit(1); console.log(JSON.stringify(r))' (Join-Path $profileDir 'siaas.sqlite') $id $sha
if (@(Get-ChildItem -Force -LiteralPath (Join-Path $profileDir 'media-staging-windows')).Count) { throw 'Staging still occupied' }
~~~
) { throw 'Invalid source pins' }
$source = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ("siaas-src-" + [guid]::NewGuid()))
$zip = Join-Path $source.FullName 'source.zip'
Invoke-WebRequest "https://codeload.github.com/siaas-software/siaas-personal/zip/$candidate" -OutFile $zip
# Verify every ZIP entry before extraction against the immutable repository tree.
$commit = Invoke-RestMethod "https://api.github.com/repos/siaas-software/siaas-personal/git/commits/$candidate"
if ($commit.sha -cne $candidate -or $commit.tree.sha -cne $tree) { throw 'Commit and tree mismatch' }
$manifest = Invoke-RestMethod "https://api.github.com/repos/siaas-software/siaas-personal/git/trees/${tree}?recursive=1"
if ($manifest.truncated -or $manifest.sha -cne $tree) { throw 'Incomplete source manifest' }
$entries = [Collections.Generic.Dictionary[string,string]]::new([StringComparer]::Ordinal)
$directories = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
foreach ($f in $manifest.tree) {
    if ($f.type -eq 'tree') { [void]$directories.Add($f.path); continue }
    if ($f.type -ne 'blob' -or $f.mode -notin '100644','100755') { throw 'Unexpected source entry type' }
    $entries.Add($f.path,$f.sha)
}
$prefix = "siaas-personal-$candidate/"
$z = [IO.Compression.ZipFile]::OpenRead($zip)
try {
    foreach ($entry in $z.Entries) {
        if (!$entry.FullName.StartsWith($prefix,[StringComparison]::Ordinal)) { throw 'Unexpected source root' }
        $path = $entry.FullName.Substring($prefix.Length)
        if ($path.Contains('\') -or $path -match '(^/|(^|/)\.\.(/|$)|:)') { throw 'Unsafe ZIP path' }
        if (!$entry.Name) {
            if ($path -and !$directories.Contains($path.TrimEnd('/'))) { throw 'Unexpected source directory' }
            continue
        }
        if (!$entries.ContainsKey($path)) { throw 'Unexpected or duplicate source file' }
        $hash = [Security.Cryptography.IncrementalHash]::CreateHash([Security.Cryptography.HashAlgorithmName]::SHA1)
        $stream = $entry.Open()
        try {
            $hash.AppendData([Text.Encoding]::ASCII.GetBytes("blob $($entry.Length)`0"))
            $buffer = [byte[]]::new(65536)
            while (($n = $stream.Read($buffer,0,$buffer.Length)) -gt 0) { $hash.AppendData($buffer,0,$n) }
            if ([Convert]::ToHexString($hash.GetHashAndReset()) -ne $entries[$path]) { throw "Source digest mismatch: $path" }
        } finally { $stream.Dispose(); $hash.Dispose() }
        [void]$entries.Remove($path)
    }
} finally { $z.Dispose() }
if ($entries.Count) { throw 'ZIP is missing tracked source files' }
Get-FileHash -LiteralPath $zip -Algorithm SHA256
Expand-Archive -LiteralPath $zip -DestinationPath $source.FullName
$root = Join-Path $source.FullName "siaas-personal-$candidate"
Set-Location -LiteralPath $root
Write-Host "Candidate source directory $root"
if ((go version) -ne 'go version go1.25.6 windows/amd64') { throw 'Go 1.25.6 windows/amd64 required' }
if ((node -p "process.versions.node.split('.')[0]") -ne '24') { throw 'Node 24 required' }
$adapter = @(Get-CimInstance Win32_VideoController | Where-Object Name -eq 'Intel(R) Iris(R) Xe Graphics')
if ($adapter.Count -ne 1 -or $adapter[0].DriverVersion -ne '31.0.101.4953') { throw 'Adapter or Windows driver changed' }
$trial = New-Item -Type Directory -Path (Join-Path $env:TEMP ("siaas-rc7-image-" + [guid]::NewGuid()))
$profileDir = Join-Path $trial.FullName 'profile'
npm run desktop:install
$helper = Join-Path $root '.next\standalone\scripts\windows-media-worker.exe'
New-Item -ItemType Directory -Force (Split-Path $helper) | Out-Null
$env:CGO_ENABLED='0'
$env:GO111MODULE='on'
$env:GOTOOLCHAIN='local'
Push-Location scripts/windows-media-worker
try {
    go test -count=1 -timeout 60s -v . | Tee-Object (Join-Path $trial.FullName 'containment.txt')
    go build -buildvcs=false -trimpath -ldflags='-s -w -buildid=' -o $helper .
} finally { Pop-Location }
$expected = 'c701b183ad352c603a5adc8d52fd05c2c6e1da624c30638192da3f759b4a12f5'
if ((Get-FileHash $helper).Hash -ne $expected) { throw 'Worker digest differs. Stop here.' }
$raw = & $helper --probe
$probe = $raw | ConvertFrom-Json
$raw | Set-Content (Join-Path $trial.FullName 'vulkan-budget.json')
if ($probe.availableLocalHeapBytes -lt 2GB -or !$probe.driverVersion) { throw 'Vulkan heap or driver admission failed' }
$env:SIAAS_RC7_WORKER_SHA256 = $expected
$env:SIAAS_RC7_VK_DRIVER_VERSION = [string]$probe.driverVersion
$env:SIAAS_RC7_VULKAN_QUALIFICATION = '1'
~~~

With explicit consent to acquire the MIT backend (31,950,469 bytes) and OpenRAIL++ model (682,847,200 bytes), run the block below. The model is the combined SDXS Q8_0 GGUF with text encoder and tiny decoder. Keep several GiB of local disk available for imports, staging and build products. The commands select the model by immutable revision and verify its LFS digest.

~~~powershell
$archive = Join-Path $trial.FullName 'backend.zip'
$model = Join-Path $trial.FullName 'sdxs.gguf'
$repo = 'concedo/sdxs-512-tinySDdistilled-GGUF'
$rev = '3144d898d61492f8382ffcabec055733fc5b2a0e'
$digest = '409ab23582ee074c6b9d5395784fc0741b0599fb9d138686c69087c71678eb6a'
if ((Get-FileHash $archive).Hash -ne 'f1a0363afae20dbf9926575b82fabbd9cbabf8f547d084002b4b832fcfaf0604') { throw 'Backend digest differs' }
if ((Get-FileHash $model).Hash -ne $digest) { throw 'Model digest differs' }
$env:SIAAS_NODE_EXECUTABLE = (Get-Command node.exe).Source
Write-Host "Profile: $profileDir`nBackend: $archive`nModel: $model"
& .\node_modules\.bin\electron.cmd .\desktop\main.cjs "--user-data-dir=$profileDir"
~~~

1. Enable the Windows qualification in Media Engine Settings. Install the two absolute local paths printed above. Enable the 256 × 256 test. In a fresh project and assistant, set media generation to **Ask**. Before submitting, start the measurement block below in a second PowerShell window.
2. Submit `/media {"kind":"generate-image","prompt":"A red ceramic cup on a white table","width":256,"seed":41}` in that assistant's chat. Verify the Vulkan0 qualification profile and the displayed operation, then explicitly approve once. The worker uses one step, one thread, auto-fit off, a single active backend process, 4.5 GiB job commit, 100 seconds job CPU time, a 90-second wall deadline, and a 512 MiB single Vulkan allocation setting. The backend's 1.5 GiB buffer setting and 2 GiB free heap admission are distinct from total memory used by Windows or the graphics driver. Mixed placement, unavailable placement evidence or missing receipt fails qualification.
3. Download the result. Retain the execution ID, scoped artifact ID, trace outcome, worker SHA, heap probe, counter samples and decoded dimensions. Repeat with a fresh approval, cancel during execution, then verify the backend exited and no second artifact was published. Exercise revocation during a separate job and the controller-close tests above. A run with missing counters, fallback, setup failure, or incomplete cleanup remains open.
4. Keep Wan Q4 blocked pending successful image qualification and a separate video-specific enforceable resource envelope. The image profile does not authorize any video download.

Start the monitor in a second native PowerShell 7 window before submitting the request. Use the extracted candidate's source directory and the absolute disposable profile directory. Exit 0 requires a scoped backend sighting, a valid GPU sample and observed exit. Exit 2 means incomplete observations. Exit 1 indicates an input or monitoring error. A header-only CSV contains zero samples. Sampling can miss short-lived processes.

~~~powershell
$root = (Get-Item -LiteralPath (Read-Host 'Candidate source directory')).FullName
$profileDir = (Get-Item -LiteralPath (Read-Host 'Disposable profile directory')).FullName
pwsh -NoProfile -File (Join-Path $root 'scripts/monitor-windows-media.ps1') -ProfileDir $profileDir
Write-Host "Monitor exit code $LASTEXITCODE"
~~~

After the run, close the disposable app normally and independently decode the downloaded PNG and verify the receipt from its SQLite database. Use the artifact ID from this assistant. Compare the reported project and assistant IDs with the approved operation.

~~~powershell
$png = (Resolve-Path (Read-Host 'Path to downloaded PNG')).Path
$id = Read-Host 'Approved artifact ID'
Add-Type -AssemblyName System.Drawing
$bmp = [System.Drawing.Bitmap]::new($png)
try {
    if ($bmp.RawFormat.Guid -ne [System.Drawing.Imaging.ImageFormat]::Png.Guid -or $bmp.Width -ne 256 -or $bmp.Height -ne 256) { throw 'Image format or dimensions differ' }
    $colors = [System.Collections.Generic.HashSet[int]]::new()
    for ($y=0; $y -lt 256; $y++) { for ($x=0; $x -lt 256; $x++) { [void]$colors.Add($bmp.GetPixel($x,$y).ToArgb()) } }
    if ($colors.Count -lt 2) { throw 'Uniform image' }
} finally { $bmp.Dispose() }
$sha = (Get-FileHash $png).Hash.ToLowerInvariant()
node --input-type=module -e 'import {DatabaseSync} from "node:sqlite"; const [db,id,sha]=process.argv.slice(1); const r=new DatabaseSync(db,{readOnly:true}).prepare("SELECT project_id,assistant_id,digest,peak_job_commit_bytes,wall_ms FROM media_files JOIN media_qualification ON file_id=id WHERE id=?").get(id); if(!r||r.digest!==sha||!r.peak_job_commit_bytes||!r.wall_ms)process.exit(1); console.log(JSON.stringify(r))' (Join-Path $profileDir 'siaas.sqlite') $id $sha
if (@(Get-ChildItem -Force -LiteralPath (Join-Path $profileDir 'media-staging-windows')).Count) { throw 'Staging still occupied' }
~~~
