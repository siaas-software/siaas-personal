# RC7 Wan engineering checkpoint · December 3, 2026

> December 4 consolidation supersedes the pending RC7 decisions below. Wan2.1 is a final NO-GO on all hardware. Manual English Narrator is NOT RUN and deferred until before stable promotion. See the [candidate report](releases/1.1.0-rc.7-readiness.md).


**Fixture acceptance PASS. Runtime qualification OPEN.** The desktop continues to reject `generate-video` before launch on every hardware profile. The qualified SDXS candidate remains 028ce3d6efb12d20a2e8c35e814949d0532b8c34. Its worker, archive, qualification data and limits have no changes in this checkpoint.

## What was exercised

The engineering build uses stable-diffusion.cpp 241518b35decc6e7042037c1e224142f7c42aee3 and its GGML submodule 4bf5f6000653b7881d00963cd6ddb665ccd62a8d. The source generator checks the four upstream file digests and writes into a new directory. Its changes apply only to a separate video build of the same backend. A binary made from these sources would have a new identity and requires independent review. The existing SDXS archive cannot satisfy that binding.

| Boundary | Implementation and evidence |
| --- | --- |
| Operation | The video-only CLI accepts a fixed argument vector, names three staged components and one prompt file, sets Vulkan0 for graphs and parameters, disables auto-fit, and requests five 256×256 frames, 4 fps, one step, seed 41. The source pin defaults to batch one. The profile contains the publisher hashes. The fixture has no inference library or weights. |
| GPU memory | Both explicit GGML Vulkan allocation sites charge the exact request before dispatch. Ordinary and host-imported allocations share one atomic counter. The process exits at a single allocation over 512 MiB or a total over 1.5 GiB. Successful device frees release their actual charge. A failed Vulkan allocation can leave a conservative charge until exit. Driver-private memory and OS residency still require independent containment evidence. |
| Placement | Both GGML graph dispatch entry points reject foreign device names before calling the backend. Tagged weight buffers require Vulkan0, including leaves of multi-buffers. An unexpected host buffer condition stops the process. Mock graph and graph-plan dispatch each accepted Vulkan0 and rejected CPU and Vulkan1. Device names alone establish neither physical device identity nor complete component placement. |
| Process | Linux x64 fixtures use the existing Media Engine staging lease, parent-death signal, 4.5 GiB address-space and 100 s CPU limits. The controller adds a 90 s deadline and 64 KiB combined diagnostic limit. Seccomp denies subprocess creation and permits threads. The harness observed a running fixture PID before cancellation, waited for process exit and verified empty staging. Native Windows GPU interruption remains a separate final L3 gate. |
| Output | The fixed CLI rejects the image/sequence fallback. The pinned writer accepts only five RGB frames at the fixed dimensions/rate, a single output name, and no audio or metadata. It tests encoded size before the first file write. The fixture process also has a 4 MiB kernel file-size limit. The bounded decoder verified the actual upstream MJPEG/AVI writer with synthetic RGB frames. |
| Authorization | A disposable project used the existing media.generate Ask decision, approval and scoped Execution Trace. The trace contained permission check, request, approval, start and completion. The synthetic receipt was returned to the test and the media table stayed empty. The production media entry rejected the same operation. |

The linked Linux fixture ran 17 process cases, plus excess diagnostic output, synchronized cancellation, the Ask trace and closed production entry. Tests covered exact, concurrent, oversized and reused allocation budgets, foreign dispatch, wrong frame count, unexpected output path, kernel file and process address limits, and fork refusal. Synthetic AVI receipt: 74,356 bytes, SHA-256 `f3e0adc5df7be43900c5d9a163f09aee61a51d8183557e0d6403f203d5d517c5`. It carries no Wan performance or image-quality evidence. The offline decoder regression also passed its changing, repeated, uniform, short, long and wrong-rate cases.

## Reproduce without a model

Use the locked consumer dependencies, a Linux x64 C++17 compiler, Python 3, libseccomp.so.2, setpriv/prlimit, FFmpeg and ffprobe. Supply two clean local source checkouts at the commits above. The test compiles the fixed CLI translation unit for syntax and links the real GGML dispatcher and backend AVI implementation against inert graph callbacks and generated pixel buffers.

```sh
python3 tests/wan-engineering.py "$SD_SOURCE" "$GGML_SOURCE"
node --test tests/rc7-video-probe.test.mjs
```

The modified Vulkan translation unit also compiled to a Linux x64 object using the pinned GGML shader-header generator, Vulkan-Headers 952f776f6573aafbb62ea717d871cd1d6816c387 and SPIRV-Headers 09913f088a1197aba4aefd300a876b2ebbaa3391. This was an object compilation without GPU creation, shader execution or a linked release backend.

## Runtime decision and next native gate

The first target must provide enforceable host and device bounds, exact device/driver identity, private staged inputs, and positive placement for the encoder, denoiser and VAE. Iris Xe remains unqualified for video. The 3,655,145,312-byte encoder file alone exceeds the 1.5 GiB device allocation ceiling on disk. File size does not establish resident allocation, and no evidence currently shows that this profile can fit while keeping its required parameters and compute on Vulkan0. A larger GPU would still be subject to the same worker ceiling. Keep this envelope closed unless static placement evidence establishes a fit or a separately reviewed resource profile is approved.

Before any weights or inference, build and hash a video-only native candidate on the target platform. Use inert frame and allocation fixtures in its actual containment envelope. Verify suspended Job membership and limits on Windows, process-tree termination on control loss, guarded Vulkan allocation refusal, the exact output quota, and that only the reviewed GGML modules can load. Bind the new binary, adapter/driver, three locally verified component hashes, prompt and fixed operation to Ask. Revalidate before launch and before artifact commit. Record the native placement and scoped receipt only after separate authorizations for acquisition and execution. This checkpoint supplies no runnable desktop video enrollment.

## Independent consolidation

- **Templates.** The new read-only rehearsal reads the catalog from an exact Git object, runs the existing consumer sync in a temporary directory, compares all prior definitions, and checks eleven IDs and the reviewed output hash. PASS on #8 at 4832a2a972c6e21d4495d6cb108810258b079138. After protected #7 integration, retarget and integrate #8 under its own review. Run `node scripts/prepare-rc7-catalog.mjs "$TEMPLATES_CHECKOUT" "$INTEGRATED_SHA"` with the actual integrated commit before updating the consumer pin. Changed catalog bytes require review.
- **Private Skills.** Both sample archives from the reviewed private PR head passed the actual Personal archive importer, including the referenced Markdown. Only aggregate results belong here. The static catalog validator and archive importer have different coverage. Private review, ownership and protected integration remain pending.
- **Security.** After a trusted locked install, `node scripts/check-rc7-compiler.mjs` directly loads the host-native SWC binding and checks the inventoried compiled-tar bytes and compiler override variables. Linux x64 GNU passed with Next 16.4.6. A synthetic native-directory override was rejected. The result is a build-host preflight. The [existing security dispositions](rc7-security-correction-2026-12-02.md) still require final cache provenance, packaged offline verification and maintainer disposition. No advisory was closed by this fixture.
- **Final L3.** Native GPU cancellation and permission revocation remain mandatory before publication. The accepted Windows SDXS image and unrelated native UI evidence retain their recorded scope.
