# RC7 native media qualification

Only the Linux x86-64 SDXS CPU image profile and the Linux FFmpeg worker have executable application evidence. The image worker has a 4.5 GiB address-space ceiling, 100 CPU seconds and a 90-second deadline. Deterministic processing has a 1.5 GiB ceiling, 40 CPU seconds and a 30-second deadline. Both use the existing managed worker. Video generation remains a required open gate. This revision rejects it before inference. Enabling generation in Settings selects the CPU image profile.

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
3. On native Windows/macOS this revision lacks a qualified worker. Record that blocker after device enumeration. Before evaluating a new platform profile, require an enforceable memory/process budget, deadline, process-tree termination, cancellation, disk quota and staging cleanup in the shared engine. Require separate consent for model downloads and expensive CPU inference. Qualify the exact three-component set against the pinned backend before making it selectable.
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

The November 30 preflight ends after verifying the archive, recording the host/driver, and enumerating the physical Vulkan device. Use a fresh output folder. Record the commit, UTC start/end, backend archive SHA-256 and command exit code beside the unedited device list. Archive consent is separate from consent for model acquisition and inference. Leave inference blocked until the selected profile has an enforceable budget and the implementation below can be exercised.

| Native test after worker implementation | Evidence required |
| --- | --- |
| Job configuration and creation | Record job flags and read-back limits in bytes, CPU time units, process count and elapsed seconds. Verify membership with IsProcessInJob before resuming. Test setup failure and controller exit while suspended. |
| Cancellation and controller failure | Use a test worker with a child in the same job. Cancel during staging, inference and output validation. In a separate disposable run terminate the controller. Confirm both PIDs exit, job active-process count reaches zero when observable, the project contains no partial output and staging is empty after restart. |
| Limits and cleanup | Exercise each configured limit with a small native test fixture under a reduced test budget before running a model. Record the limit, observed termination reason, elapsed time, peak memory, exit status and remaining files. A fixture qualifies containment only. |
| Device and artifact | Run an approved real model with fixed parameters through the assistant. Record component hashes and selected device, check per-component placement, independently decode and hash the downloaded result as above. Check isolation, revocation and cleanup. |

For a controller-death test, an observer must not retain a duplicate job handle that would keep the job alive. Record process identities and exit using process handles. Keep acceptance open if a limit cannot be enforced, counters cannot distinguish the selected device or the native application execution is unavailable.
