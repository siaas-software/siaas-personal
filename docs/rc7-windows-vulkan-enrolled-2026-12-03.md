# RC7 enrolled Windows Vulkan candidate · December 3, 2026

**Native enrollment accepted.** Continue with the [exact desktop build and bounded image preparation](rc7-windows-sdxs-desktop.md). The preparation record below identifies the enrolled candidate.

## Backend acceptance and enrollment decision

The maintainer ran the verified stable-diffusion.cpp Vulkan backend in read-only enumeration mode on Windows driver 32.0.101.6737. Its archive SHA-256 matched `f1a0363afae20dbf9926575b82fabbd9cbabf8f547d084002b4b832fcfaf0604`. Exit 0 listed exactly one Vulkan device as Vulkan0, Intel(R) Iris(R) Xe Graphics (Intel Corporation). The CPU backend also appeared in inventory. The reported capabilities were UMA 1, FP16 1, BF16 0, FP4 0, warp size 32, shared memory 32768, integer dot product 1 and no matrix cores. The enumeration loaded no model and ran no inference.

This matches the [accepted native discovery, capability probe and prior exit 41](rc7-vulkan-native-acceptance-2026-12-03.md). The maintainer explicitly approved the one-row enrollment patch. The shared table now contains both exact driver/API/backend tuples. Driver 31.0.101.4953 retains its original bounded-trial status. Driver 32.0.101.6737 is enrolled for a bounded trial, pending native verification of the new binary and separate execution authorization. Successful GPU image generation remains open for both. The algorithm, explicit adapter boundary, execution binding, resource limits and process containment are unchanged.

## Candidate and validation

| Item | Exact identity or result |
| --- | --- |
| Application commit | `028ce3d6efb12d20a2e8c35e814949d0532b8c34` |
| Git tree | `feccc0e87ebaafc661130a545bd53cafdf8ea2fc` |
| GitHub source ZIP SHA-256 | `8149fcdf58eea3264b984c3c8937f38d7d94c06c9dfa3fd94887e59c99178375`. All 804 members matched the Git tree. |
| Windows amd64 worker SHA-256 | `d7de668f784ede6599aa733e202ae73970da3fb70229e0b2e0b34e4de08ffc86`. Go 1.25.6, CGO disabled, same bytes for normal and forced rebuilds. |
| Worker L1 | Five Go tests passed on Linux. Both exact rows, mixed components, foreign backend and stale device/driver bindings exercised. Windows-target go vet and native test cross-compilation passed. |
| Application L1 | Node 24.22.0 / npm 11.19.1. Targeted media/gateway tests 30/30, full npm test 255/255, npm run typecheck passed. |
| Application L2 | npm run desktop:build and node --import tsx tests/project-chat-api.mjs --media passed. Includes scoped HTTP approval, cancellation, controller death, deterministic FFmpeg, restart and cleanup. |
| Remaining native evidence | New worker tests, build hashes, discovery, capability probe and matching profile exit 0 on the identified Windows host. Historical native PASS and exit 41 apply to the prior candidate. |

## Windows preparation only

Use a fresh non-elevated native PowerShell 7.6.10 x64 session on the accepted host. Reuse the previously verified portable Go executable and local backend and SDXS files. This block retrieves only the new source ZIP if absent. It rechecks admission and stops after the profile receipt. Keep generated JSON, UUIDs, full test output and paths local. Share only the sanitized receipt and native test disposition. Exit 41 on this exact tuple is a failed enrollment check.

~~~powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if (!$IsWindows -or [Runtime.InteropServices.RuntimeInformation]::ProcessArchitecture -ne 'X64' -or
    $PSVersionTable.PSVersion.ToString() -ne '7.6.10') { throw 'Native x64 PowerShell 7.6.10 required' }
$candidate = '028ce3d6efb12d20a2e8c35e814949d0532b8c34'
$workerHash = 'd7de668f784ede6599aa733e202ae73970da3fb70229e0b2e0b34e4de08ffc86'
$trial = New-Item -ItemType Directory -Path (Join-Path ([Environment]::GetFolderPath('MyDocuments')) ('SIAAS-RC7-VK-' + [guid]::NewGuid()))
$cache = Join-Path $env:LOCALAPPDATA 'SIAAS-RC7-qualification-cache'
New-Item -ItemType Directory -Force $cache | Out-Null
$zip = Join-Path $cache "$candidate.zip"
if (!(Test-Path -LiteralPath $zip)) { Invoke-WebRequest "https://codeload.github.com/siaas-software/siaas-personal/zip/$candidate" -OutFile $zip }
if ((Get-FileHash $zip).Hash -ine '8149fcdf58eea3264b984c3c8937f38d7d94c06c9dfa3fd94887e59c99178375') { throw 'Source ZIP mismatch' }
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
$go = (Get-Item -LiteralPath (Read-Host 'Previously verified portable go.exe')).FullName
if ((& $go version) -cne 'go version go1.25.6 windows/amd64') { throw 'Pinned Go toolchain required' }
$helper = Join-Path $trial.FullName 'windows-media-worker.exe'
$second = Join-Path $trial.FullName 'rebuilt.exe'
Push-Location (Join-Path $root 'scripts/windows-media-worker')
try {
  & $go test -count=1 -timeout 60s -v . | Tee-Object (Join-Path $trial.FullName 'native-tests.txt')
  & $go build -buildvcs=false -trimpath '-ldflags=-s -w -buildid=' -o $helper .
  & $go build -a -buildvcs=false -trimpath '-ldflags=-s -w -buildid=' -o $second .
} finally { Pop-Location }
foreach ($f in @($helper,$second)) { if ((Get-FileHash $f).Hash -ine $workerHash) { throw 'Worker digest mismatch' } }
function Read-Vulkan([string]$mode) {
  $json = & $helper $mode
  if ($LASTEXITCODE -ne 0) { throw "$mode failed with exit $LASTEXITCODE" }
  $json | Set-Content (Join-Path $trial.FullName ($mode.Substring(2)+'.json'))
  return ($json | ConvertFrom-Json)
}
$identity = Read-Vulkan '--discover'

if (!$identity.windowsDriver -or $identity.windowsDriver -ne $adapter[0].DriverVersion) { throw 'SetupAPI/CIM driver identity mismatch' }
$probe = Read-Vulkan '--probe'
if ($probe.availableLocalHeapBytes -lt 2GB) { throw 'Heap below 2 GiB' }
$reviewedDevice = Read-Vulkan '--check-profile'
foreach ($result in @($probe,$reviewedDevice)) {
  foreach ($field in @('device','vendorId','deviceId','deviceType','driverId','windowsDriver','vulkanApiVersion','driverVersion','deviceUUID','driverUUID')) {
    if ($result.$field -cne $identity.$field) { throw "Identity changed: $field" }
  }
  if ($result.windowsDriver -cne '32.0.101.6737' -or $result.vulkanApiVersion -ne 4210997 -or
      $result.driverVersion -ne 1661521 -or $result.vendorId -ne 32902 -or $result.deviceId -ne 42913 -or
      $result.deviceType -ne 1 -or $result.driverId -ne 5 -or $result.device -cne 'Intel(R) Iris(R) Xe Graphics' -or
      !$result.deviceUUID -or !$result.driverUUID -or $result.availableLocalHeapBytes -lt 2GB) { throw 'Enrolled tuple or heap mismatch' }
}
"candidate=$candidate worker=$workerHash windowsDriver=$($reviewedDevice.windowsDriver) rawDriver=$($reviewedDevice.driverVersion) api=$($reviewedDevice.vulkanApiVersion) heap=$($reviewedDevice.availableLocalHeapBytes) profileExit=0 inference=NOT_RUN" |
    Tee-Object -FilePath (Join-Path $trial.FullName 'receipt.txt')
~~~

## Bounded image procedure held for separate authorization

A successful preparation receipt completes native enrollment verification. Keep the existing [bounded image launch and monitoring procedure](rc7-windows-vulkan-admission.md#driver-requalification-and-the-bounded-image-procedure) for a separately authorized case. Use the candidate, source ZIP, verified worker and fresh binding from this handoff. Reuse the verified portable Node 24.22.0, npm 11.19.1 and existing local backend/model. Preserve the fresh disposable profile, explicit generation opt-in, per-request Ask, one Vulkan0-only SDXS image at 256×256, one step and seed 41. Preserve all job and memory limits, GPU placement, monitoring, decoded PNG and scoped receipt checks. Enrollment grants no permission to execute this procedure. The current native check requires no UI or packaging retest.
