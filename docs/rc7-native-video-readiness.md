# RC7 video readiness and release decisions · 4 December 2026

> December 4 consolidation supersedes the pending RC7 decisions below. Wan2.1 is a final NO-GO on all hardware. Manual English Narrator is NOT RUN and deferred until before stable promotion. See the [candidate report](releases/1.1.0-rc.7-readiness.md).


**NO-GO for Wan2.1 T2V 1.3B in the current envelope.** Keep generate-video disabled. No hardware run is required to decide this profile. The independently qualified SDXS desktop image candidate remains 028ce3d6efb12d20a2e8c35e814949d0532b8c34. The video fixture binaries have no desktop registration or execution approval.

## Static decision for the pinned component set

The [engineering profile](../scripts/wan-worker/profile.json) pins diffusion, UMT5 encoder and VAE by SHA-256. One indispensable encoder tensor exceeds the worker's single Vulkan allocation limit. The conclusion holds even if every other component is unloaded.

| Encoder measurement | Value |
|---|---:|
| GGUF v3 descriptors | 242 |
| token_embd.weight shape | 4096 × 256384 |
| Q6_K size per 256 elements | 210 bytes |
| Required contiguous bytes | 861,450,240 |
| Single-allocation cap | 536,870,912 |
| Excess | 324,579,328 |
| Packed encoder tensor bytes | 3,648,778,240 |
| Aggregate guarded allocation cap | 1,610,612,736 |

The pinned converter maps token_embd to the shared embedding. T5 constructs the full embedding, the GET_ROWS path accepts Q6_K, and the model allocator places each parameter tensor whole in a backend buffer. Chunking between parameters cannot divide this tensor. The Vulkan allocator requests a buffer covering its tensor storage. See [name conversion](https://github.com/leejet/stable-diffusion.cpp/blob/241518b35decc6e7042037c1e224142f7c42aee3/src/name_conversion.cpp), [T5](https://github.com/leejet/stable-diffusion.cpp/blob/241518b35decc6e7042037c1e224142f7c42aee3/src/model/te/t5.hpp), [parameter allocation](https://github.com/leejet/stable-diffusion.cpp/blob/241518b35decc6e7042037c1e224142f7c42aee3/src/model_manager.cpp) and [Vulkan buffers](https://github.com/ggml-org/ggml/blob/4bf5f6000653b7881d00963cd6ddb665ccd62a8d/src/ggml-vulkan/ggml-vulkan.cpp).

Run `python3 scripts/wan-worker/check-encoder.py` to reproduce from immutable metadata. It validates HTTP 206 and the exact range and digest of the 15,299-byte tensor directory, then walks every descriptor. Result reproduced. No tensor payload was acquired. File sizes alone do not measure peak residency. The exact peak, including compute, driver-private memory and overlapping components, is unknown. A higher-capacity adapter with these same limits also fails. Reopening requires a separately reviewed envelope with a demonstrated all-stage peak and enforceable host, device and driver containment, followed by separate native qualification. Iris Xe support is optional for video.

## Separate native fixture candidate

| Windows AMD64 binary | Bytes | SHA-256 |
|---|---:|---|
| wan-readiness.exe | 92589568 | 6fe5f7c8684d388a27f4336e6be5875ec14142bf6ef9906c54c900825c75db73 |
| wan-fixture-job.exe | 2016768 | 2892896cb642787a64560ba19d1ae2c4a9efa6654fbbf46c35759fccc56a51a6 |

Two independent clean Windows-target builds produced identical binaries for each row. Verified by byte comparison of the worker and SHA-256 of both controller outputs. Cross-compilation was performed on Linux. Native execution of this fixture pair is pending. The worker links the guarded GGML Vulkan backend and upstream video writer. Its fixed entry rejects the generation command and generic CLI arguments. Static imports are limited to Windows and the Vulkan loader.

Use clean local checkouts at the four commits enforced by [build-win64.sh](../scripts/wan-worker/build-win64.sh). Set SD_SOURCE, GGML_SOURCE, VULKAN_SOURCE, SPIRV_SOURCE, MINGW_BIN, GLSLC and a fresh absolute BUILD_ROOT. Build using CMake 3.31.6, GNU Make, LLVM-MinGW 20251104 UCRT Ubuntu x86_64 (archive SHA-256 3aed6fa47be909884cb3e5634d6b7254604d7104832d6312f8435fb23d5a9bab) and glslc 2025.2-1 (Debian package e05374965709159303041b104d4a26022d6ac5eb8296450364d66ae864a20367). Use Go 1.25.6 on PATH for the controller.

```sh
bash scripts/wan-worker/build-win64.sh
cp "$BUILD_ROOT/build/bin/sd-cli.exe" wan-readiness.exe
bash scripts/wan-worker/build-job.sh wan-readiness.exe .
sha256sum wan-readiness.exe wan-fixture-job.exe
```

## Model-free Windows procedure for a future native session

The private handoff ZIP SHA-256 is 54a379447517ddc30cc860a8e65a174abb9b154bbe9806fbf1faa385c66e1c9a. Use the existing verified PowerShell 7, portable Node 24, FFmpeg and ffprobe on PATH. On an isolated Windows x64 host with a trusted system Vulkan loader, place the ZIP in the current directory. For the current NO-GO, retain the package without scheduling a hardware run.

```powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$zip = Get-Item -LiteralPath .\rc7-wan-windows-fixtures.zip
if ((Get-FileHash $zip.FullName).Hash -ine '54a379447517ddc30cc860a8e65a174abb9b154bbe9806fbf1faa385c66e1c9a') { throw 'Unexpected ZIP' }
$bundle = Join-Path $PWD ('wan-readiness-' + [guid]::NewGuid().ToString('N'))
Expand-Archive -LiteralPath $zip.FullName -DestinationPath $bundle
& (Join-Path $bundle 'scripts/wan-worker/windows/fixtures.ps1') -Bundle $bundle
```

For a separately scheduled physical-device fixture use the same command with `-DeviceFixture` to include a single 64 KiB Vulkan0 buffer allocation and free. It requires exactly one physical integrated/discrete adapter, checks backend identity and guarded byte accounting, and reports numeric identity locally. It cannot certify an OS driver-private memory ceiling or compute placement for real model stages. Retain the raw receipt privately. Any unexpected result blocks acceptance.

The controller verifies the compiled worker digest, creates the existing limited Job, starts suspended, verifies membership and limits before resume, and checks peak commit. The tests cover generation refusal, single and aggregate guard refusals, charge reuse, CPU refusal, output quota refusal, and five changing synthetic AVI frames. The offline decoder checks dimensions, frame count and rate. Cancellation and deadline fixtures synchronize on the child PID in private staging, terminate the Job and require process exit. The script checks output inventories and removes its staging tree. These observations are separate from final desktop image in-flight cancellation/revocation. Preserve [prior engineering evidence](rc7-wan-engineering.md).

## Independent review and protected handoff

- **Templates.** #7 and #8 remain Draft. Main requires the protected PR route. No outstanding review conversation was identified at review time. An attempted ready transition was reversed. Require maintainer authorization for ready/protected integration. Integrate #7 first, retarget #8 to main, recheck diff, protections and required checks on the actual merge candidates. Record the resulting immutable catalog commit.
- **Eleven presets.** [Consumer adoption patch](evidence/rc7-2026-12-04/eleven-preset-adoption.patch) applies cleanly to the current source. In an isolated adoption checkout synced to the reviewed #8 tree, 23 template source, behavior and presentation tests passed. This includes the existing migration/tombstone coverage. After protected integration run the catalog preparation command against the integrated commit, apply the patch, run templates:sync with that SHA, templates:check, the three suites and final UI/HTTP import checks. Commit the generated catalog and lock metadata together. The live consumer retains its existing eight-preset pin until then.
- **Private Skills.** Technical review complete for both submitted packages. The private validator checks bounded regular files before reading content and rejects unexpected entries, executable content, collisions and quota violations. Private validation passed. Both packages passed Personal import, disabled-by-default installation, assistant assignment/isolation and semantic round-trip checks. Ownership approval and protected integration remain private decisions.
- **Security.** Both refreshed npm audits exited 1. Full tree has eight moderate and one high package entry. Production has two moderate. The [per-advisory inventory](evidence/rc7-2026-12-04/security-dispositions.json) records the affected instances. Two nested tar 7.5.24 copies aggregate 19 advisories. The directly packaged helper uses patched tar 8.0.5. Require pre-extraction verification of build tools and headers, private caches, final offline packaged route smoke, the native compiler and embedded Next tar inventory, plus an explicit disposition of residual risk. The shipped Next compiled tar bytes also require final verification. ExcelJS uses uuid v4 without a caller buffer. Inspected builder and universal matchers use repository-owned patterns. No call to minimatch.escape was identified in their inspected packaging JS. This addresses the additional [escape advisory](https://github.com/advisories/GHSA-c859-jr93-m5j4) separately from optimization-level amplification. Reassess on a lockfile or input change. [Paths, safeguards and release conditions](rc7-security-correction-2026-12-02.md).
- **Accessibility.** English packaged keyboard checks retain PARTIAL PASS. Narrator remains NOT RUN. Assign a Windows screen-reader tester for operation name, parameters, expiry, control names, focus restoration and audible terminal outcome, or obtain the explicit scheduling decision documented in the [Windows acceptance](rc7-windows-corrective-acceptance.md). Record the decision on the release candidate.
- **Final L3.** Use the [integrated checklist](rc7-final-review.md#exact-candidate-l3-checklist-pending). Before publication obtain the video scope decision, the protected catalog pin, security/accessibility dispositions and independent native cancellation and permission-revocation receipts. No repeat of the qualified image for this checkpoint.
