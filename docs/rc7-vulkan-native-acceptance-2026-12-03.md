# RC7 native Windows Vulkan admission acceptance · December 3, 2026

**Enrollment update.** Use the [enrolled candidate and native Windows preparation procedure](rc7-windows-vulkan-enrolled-2026-12-03.md) for the approved driver. The record below describes the preceding candidate.

**Decision.** Accept the maintainer's native preparation evidence for application commit `88aa6f92a2855e02cde63d84a179c07b9b04c223`, tree `6de25974c533b18400d722603c1001059a62db96`, from PR #45 checkpoint `814314d79ce49849d85a80d6f3b4e1a239d198cd`. The current driver passed technical admission and received the expected `VK_PROFILE_UNQUALIFIED` (41). Enrollment is proposed. Image execution qualification is open. This checkpoint carries a documentation-only change.

## Native results reported by the maintainer

| Check | Result |
| --- | --- |
| Host, environment, exact source ZIP, backend archive and SDXS Q8_0 digest checks | PASS on native Windows x64, PowerShell 7.6.10 and verified portable Go 1.25.6 |
| Native worker tests | PASS in 1.055 seconds. Three subprocess fixtures skipped at top level as designed. AMD64 Vulkan ABI, Job Object membership and limits, suspended termination, deadline and running-process termination, and native backend exit receipt passed. |
| Two independent Windows worker builds | Both matched SHA-256 `6c43ce8281129d4d983ada4f2c78e41b3264c4a1ba3882b7e5b4a3f314c31d9f` |
| Discovery | Intel(R) Iris(R) Xe Graphics, vendor 32902 (0x8086), device 42913 (0xA7A1), integrated type 1, Intel Windows driver ID 5 |
| Identity | Instance API 4210992 (1.4.304), device API 4210997 (1.4.309), raw driver 1661521, Windows driver 32.0.101.6737. Both UUIDs present. SetupAPI and CIM agreed. Discovery and probe identities matched. |
| Technical admission | Required API, features, extensions and compute queue passed. Available local heap 16,208,594,944 bytes, minimum 2,147,483,648 bytes. |
| Profile decision | Exit 41, VK_PROFILE_UNQUALIFIED. Inference NOT_RUN. |

## Proposed enrollment

The [one-row review patch](evidence/rc7-2026-12-03/proposed-profile.patch) is stored outside the build inputs. It targets the shared Go/TypeScript profile table. The application candidate and worker digest above still apply.

| Windows driver | Device API | Raw driver | Backend archive SHA-256 | Disposition |
| --- | ---: | ---: | --- | --- |
| 31.0.101.4953 | 4206856 | 1659737 | f1a0363afae20dbf9926575b82fabbd9cbabf8f547d084002b4b832fcfaf0604 | Existing bounded-trial enrollment retained. Image qualification open. |
| 32.0.101.6737 | 4210997 | 1661521 | f1a0363afae20dbf9926575b82fabbd9cbabf8f547d084002b4b832fcfaf0604 | Proposed for one bounded SDXS trial, pending backend enumeration and explicit maintainer approval. |

**Permanent admission principle.** Use observed hardware capabilities and resource limits to determine technical eligibility. Use reviewed qualification data to decide which exact compatible tuples may enter an authorized trial. Bind execution to the observed identity and recheck admission at launch. Ordinary compatible driver updates follow this data review process. RC7 embeds its table in the pinned worker, so changing a row entails a reproducible rebuild and checksum update. The embedding is an RC7 distribution detail. A completed execution qualification requires observed placement, validated output and the applicable acceptance receipts.

## Next operator check on this driver

A separate read-only enumeration **is required for this tuple**. The worker queried the system Vulkan loader. The verified sd-cli package loads its own ggml backend and selects a backend device by name. Its documented enumeration on November 30 used the previous driver. The December 3 backend hash and worker probe leave the new driver's mapping to the backend's Vulkan0 unobserved. [Historical backend enumeration](rc7-native-media.md#native-qualification-record)

In the same non-elevated Windows environment as the accepted probe, run this once using the existing verified archive. Supply the ZIP or its digest-named cache file. The command needs no model path. Keep the full output local.

~~~powershell
$ErrorActionPreference = 'Stop'
if (!$IsWindows -or [Runtime.InteropServices.RuntimeInformation]::ProcessArchitecture -ne 'X64') { throw 'Windows x64 required' }
if (@(Get-ChildItem Env: | Where-Object { $_.Name -match '^(VK_|VULKAN_|GGML_)' -and !($_.Name -eq 'GGML_SCHED_DEBUG' -and $_.Value -ceq '1') }).Count) { throw 'Driver override detected' }
$gpu = @(Get-CimInstance Win32_VideoController | Where-Object Name -eq 'Intel(R) Iris(R) Xe Graphics')
if ($gpu.Count -ne 1 -or $gpu[0].DriverVersion -ne '32.0.101.6737' -or $gpu[0].Status -ne 'OK') { throw 'Review changed adapter or driver' }
$archive = (Get-Item -LiteralPath (Read-Host 'Existing verified Vulkan backend archive')).FullName
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ine 'f1a0363afae20dbf9926575b82fabbd9cbabf8f547d084002b4b832fcfaf0604') { throw 'Backend hash mismatch' }
$work = New-Item -ItemType Directory -Path (Join-Path ([Environment]::GetFolderPath('MyDocuments')) ('SIAAS-enumeration-' + [guid]::NewGuid()))
[IO.Compression.ZipFile]::ExtractToDirectory($archive,$work.FullName)
$cli = @(Get-ChildItem -LiteralPath $work.FullName -Recurse -File -Filter sd-cli.exe)
if ($cli.Count -ne 1) { throw 'Unexpected backend layout' }
Push-Location $cli[0].DirectoryName
try {
    & $cli[0].FullName --list-devices
    if ($LASTEXITCODE -ne 0) { throw "Backend enumeration failed ($LASTEXITCODE)" }
} finally { Pop-Location }
~~~

Report only exit status, Vulkan device count, Vulkan0 adapter name, UMA flag if displayed, Windows driver and archive digest match. Require exit 0 and exactly one Vulkan device matching the expected Iris Xe as Vulkan0. A separate CPU inventory line is normal. Stop for review on a loader error, missing or ambiguous identity, software adapter, unexpected GPU, or conflict with the accepted probe. Even successful enumeration grants no generation permission.

## After explicit approval of the row

1. Apply the review patch on the PR branch after verifying its base. Preserve the historical row and keep both profiles at trial status. Add positive tests for both rows and negative tests varying Windows driver, raw Vulkan driver, device API and backend individually, plus stale UUID binding, adapter/capability failures and overrides. Use synthetic UUIDs only.
2. With Go 1.25.6, build the Windows amd64 worker twice using the existing reproducible flags, repin matching digests in affected references and run the affected worker and app L1/L2 suites, typecheck, desktop build and media integration. Scope native regressions to the changed worker, admission and app invocation. Retain the prior UI/accessibility, monitor and packaging evidence.
3. Produce the next handoff pinned to its own Git commit, tree, source ZIP and worker hashes. Repeat native worker verification, containment tests, discovery, capability probe and profile check on the new candidate. Require exit 0 for the exact newly reviewed tuple after all prerequisites pass. Preserve exit 41 for compatible unlisted tuples and rejection for stale launch bindings.
4. Stage the [bounded SDXS image procedure](rc7-windows-vulkan-admission.md#driver-requalification-and-the-bounded-image-procedure) using the new checkpoint's pins and a fresh preflight. The trial remains a separate authorization decision even after profile exit 0. Keep one Vulkan0-only 256×256 one-step image, seed 41, the existing Job Object and memory limits, per-operation approval, placement checks, monitoring, decoded image and scoped receipt. Interruption cases need separate approval.

Raw local evidence, UUID values and filesystem paths remain private. No backend or model download, GPU execution, trial enrollment, merge or publication was performed for this checkpoint.
