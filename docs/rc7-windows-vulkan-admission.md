# RC7 Windows Vulkan admission checkpoint

**Enrollment update.** Use the [enrolled candidate and native Windows preparation procedure](rc7-windows-vulkan-enrolled-2026-12-03.md) for the approved driver. The record below describes the preceding candidate.

Draft PR #45, SIAAS-FLOW-01 v3. Application candidate `88aa6f92a2855e02cde63d84a179c07b9b04c223`, Git tree `6de25974c533b18400d722603c1001059a62db96`. The previous application was `e152763cb8389daa1170deac45f0a5d8a942984e`. Its native UI, accessibility disposition, packaging and corrective fixture records retain their original scope.

**December 3 update.** The maintainer completed native preparation. See the [accepted receipt, proposed profile and next operator check](rc7-vulkan-native-acceptance-2026-12-03.md).

**December 2 baseline.** The maintainer verified the previous ZIP and all 795 members, worker, backend and model hashes, 17.96 GiB available RAM and 93.1 GiB disk. Windows reported Iris Xe 8086:A7A1, driver 32.0.101.6737, device API 1.4.309, instance API 1.4.304, loader file 1.4.304.0 and Intel proprietary driver. The old probe failed generically. The old equality test necessarily rejects this device API. The old result does not identify which check ran first. Environment, Vulkan heap and new worker behavior on this host await native evidence. The registry layer-manifest warning from vulkaninfo is not a worker result. Image qualification remains open for both drivers.

## Implementation and ABI

1. `--discover` loads System32 Vulkan and enumerates one physical device. It reports bounded identity fields including the raw Vulkan version numbers, device and driver UUIDs, and the Windows package version from the present PnP display driver's registry key. The heap field is populated only by the capability probe. An empty Windows version or absent UUID prevents qualification.
2. `--probe` checks the single approved Iris Xe integrated adapter, exact vendor/device, Intel Windows driver ID, variant-zero Vulkan 1.x instance and device API ≥1.2, a compute queue, 16-bit storage feature and named device extensions. It selects a host-visible, device-local memory type on a local heap, checks indices and bounds, and requires at least 2 GiB available in one heap. A saturated heap has zero headroom. The reported snapshot is refreshed before execution.
3. `--check-profile` repeats capability admission and requires the exact API, numeric Vulkan driver, Windows driver and pinned backend in the compiled review table. The sole existing row permits the historical 31.0.101.4953 combination to enter an explicitly approved bounded trial. The current 32.0.101.6737 has no row. These three commands perform no device creation, inference, backend launch or model access. The backend digest in the table identifies the intended backend. The operator verifies the archive during preparation and the application verifies the archive bytes again during staging.
4. Generation binds the reviewed profile, exact preflight device/driver UUIDs, API, driver, worker and component digests to the existing approval. The worker rediscovers the adapter and Windows driver and checks the binding, capability, resources, qualified tuple and explicit qualification flag before backend launch. The app rejects driver overrides before constructing the worker environment. The backend receives the existing minimal child environment. Existing Job Object configuration, creation-time membership, suspended launch, cancellation, revocation, deadline, Vulkan-only placement and output checks still apply.

The pinned stable-diffusion.cpp revision selects ggml `4bf5f6000653b7881d00963cd6ddb665ccd62a8d`. Its instance initializer requires Vulkan 1.2. Device setup rejects absent `storageBuffer16BitAccess`, explicitly enables `VK_KHR_16bit_storage`, and selects a compute queue. Its transfer path can reuse that queue. Shader float16 is conditional. The worker also requires `VK_EXT_memory_budget` for pre-execution headroom. Compare [backend initialization and device setup](https://github.com/leejet/ggml/blob/4bf5f6000653b7881d00963cd6ddb665ccd62a8d/src/ggml-vulkan/ggml-vulkan.cpp) and [the pinned submodule](https://github.com/leejet/stable-diffusion.cpp/tree/241518b35decc6e7042037c1e224142f7c42aee3).

The Windows amd64 declarations use fixed-width Vulkan integers, 8-byte dispatch handles/pointers and pinned output chains. The worker requests at most Vulkan 1.2. A compiled x64 C check against Khronos v1.4.309 headers gave 48/64 bytes for application/instance create info, 824/840 for properties/properties2, 240/32 for features2/storage16, 64/536 for ID/driver properties, 536/272 for memory properties2/budget and 24 for each queue family. Heap count and heap array offsets were 276 and 280. The Windows Go suite checks these values. The native validation below covers the actual loader, driver, Windows SetupAPI lookup and Job Object behavior. [Khronos ABI declarations](https://github.com/KhronosGroup/Vulkan-Headers/blob/v1.4.309/include/vulkan/vulkan_core.h)

## Run now on Windows — preparation only

Use a fresh non-elevated native PowerShell 7.6.10 x64 process. Keep the existing backend ZIP and SDXS file. Supply their absolute paths when prompted. Keep evidence private. This block downloads only the exact application source if absent. It builds and tests the worker in a new directory. Its last operation is a read-only qualification check. Stop at any unexpected result.

~~~powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if (!$IsWindows -or [Runtime.InteropServices.RuntimeInformation]::ProcessArchitecture -ne 'X64' -or
    $PSVersionTable.PSVersion.ToString() -ne '7.6.10') { throw 'Native x64 PowerShell 7.6.10 required' }
$candidate = '88aa6f92a2855e02cde63d84a179c07b9b04c223'
$workerHash = '6c43ce8281129d4d983ada4f2c78e41b3264c4a1ba3882b7e5b4a3f314c31d9f'
$trial = New-Item -ItemType Directory -Path (Join-Path ([Environment]::GetFolderPath('MyDocuments')) ('SIAAS-RC7-VK-' + [guid]::NewGuid()))
$cache = Join-Path $env:LOCALAPPDATA 'SIAAS-RC7-qualification-cache'
New-Item -ItemType Directory -Force $cache | Out-Null
$zip = Join-Path $cache "$candidate.zip"
if (!(Test-Path -LiteralPath $zip)) { Invoke-WebRequest "https://codeload.github.com/siaas-software/siaas-personal/zip/$candidate" -OutFile $zip }
if ((Get-FileHash $zip).Hash -ine '9d6c9b375b61086c66defe5c23480e3afcd574cf1ac7d6541570b9403ed7c8a9') { throw 'Source ZIP mismatch' }
Expand-Archive -LiteralPath $zip -DestinationPath $trial.FullName
$root = Join-Path $trial.FullName "siaas-personal-$candidate"
$archive = (Get-Item -LiteralPath (Read-Host 'Existing backend ZIP')).FullName
$model = (Get-Item -LiteralPath (Read-Host 'Existing SDXS Q8_0 model')).FullName
if ((Get-FileHash $archive).Hash -ine 'f1a0363afae20dbf9926575b82fabbd9cbabf8f547d084002b4b832fcfaf0604') { throw 'Backend mismatch' }
if ((Get-FileHash $model).Hash -ine '409ab23582ee074c6b9d5395784fc0741b0599fb9d138686c69087c71678eb6a') { throw 'Model mismatch' }
$os = Get-CimInstance Win32_OperatingSystem
$cpu = @(Get-CimInstance Win32_Processor)
$drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($trial.FullName))
if ($os.BuildNumber -ne '26300' -or $cpu.Count -ne 1 -or $cpu[0].Name -notmatch 'i7-1355U' -or $cpu[0].NumberOfLogicalProcessors -ne 12) { throw 'Review changed qualification host' }
if ([long]$os.FreePhysicalMemory * 1KB -lt 6GB -or $drive.AvailableFreeSpace -lt 4GB) { throw 'RAM/disk margin' }
$adapter = @(Get-CimInstance Win32_VideoController | Where-Object Name -eq 'Intel(R) Iris(R) Xe Graphics')
if ($adapter.Count -ne 1 -or $adapter[0].Status -ne 'OK') { throw 'Review adapter status' }
$overrides = @(Get-ChildItem Env: | Where-Object { $_.Name -match '^(VK_|VULKAN_|GGML_)' -and !($_.Name -eq 'GGML_SCHED_DEBUG' -and $_.Value -ceq '1') })
if ($overrides.Count) { $overrides.Name; throw 'VK_DRIVER_OVERRIDE. Preserve names only and stop.' }
$env:GOTOOLCHAIN='local'; $env:GOENV='off'; $env:GOWORK='off'; $env:CGO_ENABLED='0'
$env:GOOS='windows'; $env:GOARCH='amd64'; $env:GOAMD64='v1'; $env:GOFLAGS=''
if ((go version) -cne 'go version go1.25.6 windows/amd64') { throw 'Pinned Go toolchain required' }
$helper = Join-Path $trial.FullName 'windows-media-worker.exe'
$second = Join-Path $trial.FullName 'rebuilt.exe'
Push-Location (Join-Path $root 'scripts/windows-media-worker')
try {
  go test -count=1 -timeout 60s -v . | Tee-Object (Join-Path $trial.FullName 'native-tests.txt')
  go build -buildvcs=false -trimpath '-ldflags=-s -w -buildid=' -o $helper .
  go build -a -buildvcs=false -trimpath '-ldflags=-s -w -buildid=' -o $second .
} finally { Pop-Location }
foreach ($f in @($helper,$second)) { if ((Get-FileHash $f).Hash -ine $workerHash) { throw 'Worker digest mismatch' } }
function Read-Vulkan([string]$mode) {
  $json = & $helper $mode
  $json | Set-Content (Join-Path $trial.FullName ($mode.Substring(2)+'.json'))
  return ($json | ConvertFrom-Json)
}
$identity = Read-Vulkan '--discover'
$identity | Format-List
if (!$identity.windowsDriver -or $identity.windowsDriver -ne $adapter[0].DriverVersion) { throw 'SetupAPI/CIM driver identity mismatch' }
$probe = Read-Vulkan '--probe'
if ($probe.availableLocalHeapBytes -lt 2GB) { throw 'Heap below 2 GiB' }
foreach ($field in @('device','vendorId','deviceId','deviceType','driverId','windowsDriver','vulkanApiVersion','driverVersion','deviceUUID','driverUUID')) {
  if ($probe.$field -cne $identity.$field) { throw "Identity changed: $field" }
}
$PSNativeCommandUseErrorActionPreference = $false
& $helper --check-profile
$profileExit = $LASTEXITCODE
$PSNativeCommandUseErrorActionPreference = $true
"candidate=$candidate worker=$workerHash windowsDriver=$($probe.windowsDriver) heap=$($probe.availableLocalHeapBytes) profileExit=$profileExit inference=NOT_RUN" |
    Set-Content (Join-Path $trial.FullName 'receipt.txt')
if ($profileExit -eq 41) { Write-Host 'VK_PROFILE_UNQUALIFIED. Submit the preparation receipt for review. Stop here.' }
elseif ($profileExit -ne 0) { throw "Profile check failed with exit $profileExit" }
else { Write-Host 'Reviewed tuple matched. Preparation complete. Execution requires separate authorization.' }
~~~

### Driver requalification and the bounded image procedure

For 32.0.101.6737, first review the discovery, positive capability admission, PnP/CIM agreement, native containment suite, component/worker hashes and diagnostic 41. Retain the raw Vulkan driver value returned by the worker. The displayed string 101.6737 is insufficient. Verify exact backend enumeration using only the verified backend's read-only list-devices procedure if needed. Record the single Intel Vulkan adapter, UMA and expected capabilities. A maintainer can then approve **adding that exact tuple for a bounded trial** in the version-controlled profiles.json, rebuild and repin the worker, rerun affected tests and issue a new exact-source checkpoint. Local edits or environment values cannot enroll hardware. Completion of actual image, placement, receipt and interruption acceptance is a separate decision.

**Future execution only on an enrolled candidate with explicit authorization.** Repeat the whole preparation on that candidate with its own hashes. Require a zero profile exit. Build its app using locked dependencies and the verified Node 24.22.0 / npm 11.19.1 from the existing corrective handoff. Run npm ci, install the pinned Electron runtime and run npm run desktop:build, then copy the independently verified worker to `.next/standalone/scripts/windows-media-worker.exe` and recheck its digest. Start with a new disposable profile and approved case. Use the existing [bounded image, monitoring and receipt procedure](rc7-windows-image-qualification-2026-12-02.md#after-explicit-authorization-only--one-operation-at-a-time) **from the in-app local component installation step onward**. Replace the historical preflight and launch block. In a fresh shell with the verified candidate variables, obtain a fresh `$probe = Read-Vulkan '--check-profile'` immediately before launch. Set these values only for the authorized launch and discard the process environment afterwards:

~~~powershell
# Only after independent maintainer authorization for an enrolled candidate.
$env:SIAAS_RC7_WORKER_SHA256 = $workerHash
$env:SIAAS_RC7_VK_BINDING = "$($probe.vulkanApiVersion):$($probe.driverVersion):$($probe.deviceUUID):$($probe.driverUUID)"
$env:SIAAS_RC7_WINDOWS_DRIVER = $probe.windowsDriver
$env:SIAAS_RC7_VULKAN_QUALIFICATION = '1'
$env:SIAAS_NODE_EXECUTABLE = $node  # verified portable Node from the corrective handoff
$profileDir = Join-Path $trial.FullName 'profile'
if (Test-Path -LiteralPath $profileDir) { throw 'Fresh disposable profile required' }
Push-Location $root
try { & (Join-Path $root 'node_modules/electron/dist/electron.exe') (Join-Path $root 'desktop/main.cjs') "--user-data-dir=$profileDir" } finally { Pop-Location }
~~~

The separate image opt-in and project Ask approval apply per request. Preserve one 256×256, seed 41, one-step SDXS operation, Vulkan0-only parameters and compute, 1.5 GiB backend setting, 512 MiB single-allocation setting, 4.5 GiB job commit, one backend process, 100 CPU seconds and 90 seconds wall time. Monitor real GPU samples, verify the decoded nonuniform PNG, scoped digest and receipt, and stop on any missing evidence. Cancellation and revocation trials each require their own authorization. No automatic retry.

### Diagnostic lookup

| Worker exit | Bounded diagnostic |
| --- | --- |
| 30 | VK_LOADER_MISSING |
| 31 | VK_INSTANCE_FAILED |
| 32 | VK_ADAPTER_ENUMERATION |
| 33 | VK_ADAPTER_UNSUPPORTED |
| 34 | VK_API_UNSUPPORTED |
| 35 | VK_EXTENSION_MISSING |
| 36 | VK_FEATURE_MISSING |
| 37 | VK_BUDGET_INVALID |
| 38 | VK_HEAP_INSUFFICIENT |
| 39 | VK_DRIVER_OVERRIDE |
| 40 | VK_DRIVER_MISMATCH |
| 41 | VK_PROFILE_UNQUALIFIED |

The app retains media-admission and the numeric worker exit. Worker exits 12–17 and 124 retain their previous meanings. Raw driver strings, local paths and backend stderr are excluded from the failure trace.

## Executed evidence and native scope

| Gate | Candidate result |
| --- | --- |
| SHA-verified Go 1.25.6 linux/amd64, Windows amd64 target, CGO disabled | Reproduced historical digest, then built new worker normally and with forced recompilation. Both new binaries SHA-256 `6c43ce8281129d4d983ada4f2c78e41b3264c4a1ba3882b7e5b4a3f314c31d9f`. |
| Go policy suites | Four suites passed on Linux, including version/adapter, feature/extension, heap, identity, enrollment, overrides and distinct codes. |
| Windows target go vet and go test -c | Passed. Native ABI, Job Object and controller fixtures compiled. Their execution on the new binary requires Windows. |
| Pinned Node 24.22.0, npm 11.19.1 | npm test passed 254/254. npm run typecheck and npm run desktop:build passed. Targeted media/gateway tests also passed. |
| Production HTTP media L2 | node --import tsx tests/project-chat-api.mjs --media passed. Covered real deterministic FFmpeg, approval/scope, lifecycle, cancellation, restart and cleanup using local fixtures. |
| Exact source ZIP | 801 members checked byte-for-byte against Git blob identities. ZIP SHA-256 `9d6c9b375b61086c66defe5c23480e3afcd574cf1ac7d6541570b9403ed7c8a9`. |
| Native Windows | Pending new worker build, native worker fixtures, discovery, capability probe, profile decision and exact identity agreement. Previous UI/accessibility, monitor and packaging evidence stays attached to its original candidate. The changed boundary is worker admission and its app invocation. No UI, packaging or monitor behavior changed. |
| GPU image, Wan/video, release L3 | Not run. No model acquisition, inference, protected merge or publication. |
