# RC7 executable corrective checkpoint

Application source validated at `67108cd41e171254b074690669604cd7739c9e0f`, tree `30bb6c8306bd66ef7d8592fc6a15ae2e8f069112`. This checkpoint changes only the acceptance fixture, the runtime preflight in the Windows instructions, and evidence. Application and worker source remain the validated tree's versions. Earlier native and November results remain historical.

## Corrections and environment

The existing head already preserves unsigned backend exit status, distinguishes worker phases and accepts direct Vulkan graphs only with positive component placement evidence. Two clean Windows cross-builds produced the existing pinned SHA-256 `4ec90a855b06c6dea378e013eb91b4bf014bed0e76606cb80602f3e3fb4e1bea`. No worker pin change was necessary.

The combined media/MCP HTTP suite exhausted the workspace's real minute budget before its final direct-chat assertion. Its fixture now honors a validated, bounded Retry-After once. The application admission policy is unchanged. The separate rate-limit suite still verifies rejection, localized guidance, no added turn, released lease and concurrent admission. The Windows runbook now checks the exact runtime.json Node version.

Linux x64 execution used official checksum-verified Node 24.22.0, bundled npm 11.19.1, Go 1.25.6 and PowerShell 7.6.10. Application and Morphic dependencies were installed with their existing lockfiles using npm ci. Template pin is `6c9513e86425c299088ed1730566cf377530da59`. No model was downloaded.

## Current execution

Logs are in [the evidence directory](evidence/rc7-2026-12-01). All PASS commands below completed successfully. Initial failures are retained alongside corrected runs.

| Command or gate | Result | Log |
| --- | --- | --- |
| npm ci | PASS | npm-ci.log |
| npm test | PASS, 225 tests | unit.log |
| npm run typecheck | PASS | typecheck.log |
| npm run build; npm run desktop:build | PASS | web-build.log, desktop-build.log |
| npm run templates:check; npm run icons:check | PASS | templates.log, icons.log |
| node tests/chat-api.mjs | PASS | regression-0.log |
| node tests/knowledge-api.mjs | PASS | regression-1.log |
| node tests/actions-api.mjs | PASS | regression-2.log |
| node tests/structured-api.mjs | PASS | regression-3.log |
| node tests/template-api.mjs | PASS | regression-4.log |
| node tests/structured-bundle.test.mjs | PASS | regression-5.log |
| node tests/media-worker-lifecycle.mjs | PASS, Linux controller death | regression-6.log |
| npm run test:distribution | PASS | regression-7.log |
| npm run test:installer | PASS | regression-8.log |
| npm run test:research | PASS, 31 tests after installing services/morphic dependencies | research.log; initial missing-dependency failure in regression-9.log |
| npm run test:experimental | PASS | experimental.log |
| node --import tsx tests/experimental-api.mjs | PASS | experimental-api.log |
| node --import tsx --test tests/cli-quiescence.test.mjs tests/source-manager-characterization.test.mjs | PASS, 17 tests | extra-regressions.log |
| node --import tsx tests/project-chat-api.mjs --media --mcp | PASS after fixture pacing correction | combined-current.log; initial 429 in project-http.log |
| node --import tsx tests/project-chat-api.mjs --rate-limit | PASS | rate-limit-current.log |
| node --import tsx tests/missing-docker-e2e.mjs | PASS, real HTTP without Docker/Ollama, restart and persistence | docker-free-current.log |
| pwsh -NoProfile -File tests/windows-media-monitor.ps1 | PASS, Linux deterministic sampling fixtures; native Windows branch not executed | monitor.log |
| Windows runbook source ZIP block, pinned to application SHA/tree above | PASS, download, streamed blob verification, extraction | source-zip.log, source-sha256.log |
| Exact Node runbook preflight | PASS | runtime-check.log |

Worker commands ran in scripts/windows-media-worker with CGO_ENABLED=0, GOOS=windows, GOARCH=amd64 and GOTOOLCHAIN=local. Both `go build -buildvcs=false -trimpath -ldflags='-s -w -buildid=' -o <output> .` and a second build with `-a` succeeded and matched. `go test -c` compiled the native tests. `go vet .` passed. These establish reproducibility and compilation, with hashes in worker-sha256.log. Windows native test execution remains open.

## Remaining acceptance

Chromium 153.0.8010.12, matching the pinned Playwright browser revision, and Electron 44.9.3 both fail during process-singleton socket creation with `Operation not permitted`. The initial system Chromium launcher also lacked its binary; downloading the matching browser resolved that prerequisite but exposed the socket restriction. The UI command `node --import tsx tests/project-chat-api.mjs --ui --media-ui --media --mcp` and `SIAAS_HEADLESS=1 node tests/actions-ui.mjs` are BLOCKED before UI assertions. See project-acceptance-current.log and actions-ui.log. Approval countdown, keyboard behavior, accessibility and Media Engine layout therefore require executable validation on a capable host.

Windows Job Object tests, native image inference, in-flight cancellation/revocation, device placement and resource receipts remain NOT RUN here. Linux generative inference was not repeated because this fresh host has no qualified installed backend/model. Current media acceptance covers real FFmpeg decoding/encoding and authorization. MCP uses a real HTTP fixture server. Model responses in chat tests are simulated. Packaged native launch and independent final review remain open.

No new Windows inference trial is qualified by this checkpoint. Wan acquisition and generative video remain blocked on successful Windows image qualification and their separate resource gates. Official catalog integration retains its protected upstream PR dependencies. RC7 remains Draft and its full release gate is incomplete.
