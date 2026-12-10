# RC7 responsive approval and failure preservation checkpoint

Status: corrective implementation prepared; native responsive and complete Electron acceptance pending. No inference, Wan download, merge or publication authorized. This checkpoint supersedes the pending-evidence statements in the earlier UI report, without changing its historical test results.

## Independently reviewed native evidence

Both supplied ZIPs were read locally, SHA-256 recomputed, and every ZIP member CRC checked successfully. Raw traces, screenshots, paths and session data are deliberately excluded from git.

| Archive | SHA-256 | Source and outcome |
| --- | --- | --- |
| SIAAS-RC7-UI-20261201-170108.zip | 40ed75617bc54b25896b13fb3eccf5841a8477ea5f11bfb948cd0599154f5cc3 | adaaddc7461128547b3c2d97812835ac007cb718: nine stages PASS; Electron radio-selection assertion FAIL |
| SIAAS-RC7-UI-20261201-173856.zip | ed6e0a9efd4d9cded14bbdd6dad902e8db52b35bf4ecd35dfcf34438ed524db5 | ccd130b7c24e5ec02955f14d4670520e0e17be29: dependency install, Electron install, desktop build and Chromium install PASS; approval/media suite FAIL; Electron NOT RUN |

Source records agree with the previously pinned commit/tree/archive identities. Runtime logs show Node 24.22.0, npm 11.19.1, PowerShell 7.6.10 and, in the first run, Go 1.25.6 windows/amd64. The first native Go log contains six executed PASS tests, including TestNativeBackendExitReceipt; three subprocess fixtures skip at top level as designed. Both build hash entries and the second run's reused-worker entries match 4ec90a855b06c6dea378e013eb91b4bf014bed0e76606cb80602f3e3fb4e1bea. These are verified evidence records, not a new local execution of Windows binaries.

The second run's assistant screenshot shows the title, countdown, parameters summary and all three controls without the earlier composer overlap. A full-page screenshot alone does not establish viewport visibility. The maintainer's four-image visual review passed at the captured dimensions; responsive acceptance remains incomplete. The trace enters Italian assistant checks at 1280 × 1050, sets CSS zoom to 2 (call@1004), scrolls the card (call@1006), resolves the evaluation locator (call@1010), then restores zoom/viewport (call@1014/1016). No subsequent approval interaction is recorded. The trace does not expose the element-evaluation return value or primary assertion, so the exact failing rectangle cannot be recovered as a proven fact.

The terminal log reports TypeError: terminated with ECONNRESET. Inspection found directTrial unobserved until after layout checks, while failure cleanup killed its HTTP server. A focused Node 24.22.0 subprocess experiment reproduces this failure mechanism: the unhandled streamed-body rejection replaces a deliberately thrown primary sentinel. This verifies that masking is possible in the old lifecycle; it does not prove which historical geometry assertion fired.

Maintainer-reported manual functional acceptance on ccd130b: native Electron launch; discovery of installed Ollama models; Actions → Models selection of gemma4:e4b-it-q4_K_M; checked radio; Saved model label; close/restart with the same disposable profile preserves selection. PASS, no inference requested. This supports the synchronization diagnosis and does not replace the pending complete automated Electron suite or manual accessibility gate.

## Corrective package

- Track direct and project fixture operations immediately. Cancel owned requests/polling/retry waits and settle them before shutting down the server. Unexpected request failures remain failures; no process-wide unhandled-rejection or ECONNRESET suppression.
- Preserve the primary assertion through screenshot, trace and browser cleanup. Record language, surface, viewport, zoom, device pixel ratio, target rectangles, clipping ancestors and composer intersection. Save the failing viewport before restoring zoom. Save server logs and primary error locally; review before sharing.
- Use container widths to reflow assistant navigation, knowledge, chat and shortcuts under content zoom. At reduced widths, navigation uses its existing menu, knowledge stacks, and shortcuts move below chat. The approval card remains outside message scrolling and above the composer. Existing project and Media Engine rules are unchanged. The English/Italian 100–200% zoom matrix remains mandatory.
- Run Chromium and Electron independently after shared prerequisites. Failure in either produces an incomplete/failed gate, but does not prevent the other suite's evidence collection. Preserve the existing Electron response/state/reload assertions and traces.

## Current executable validation

Pinned Linux runtime Node 24.22.0/npm 11.19.1; PowerShell 7.6.10 parser/control-flow checks. These are current package checks, not native Windows UI acceptance.

| Command | Result |
| --- | --- |
| node --test tests/request-scope.test.mjs | PASS, four tests: pending real HTTP stream cancellation, unexpected reset preservation, polling cancellation, legacy masking reproduction |
| npm run typecheck | PASS |
| npm run desktop:build | PASS |
| node --import tsx tests/project-chat-api.mjs | PASS, production HTTP/SQLite direct/project regression including extraction, cancellation, isolation and persistence |
| pwsh -NoProfile -File tests/windows-ui-orchestration.ps1 | PASS, actual runner block attempts both suites for first/second/both/no failure and preserves aggregate gate |
| PowerShell parser, node --check, git diff --check | PASS |
| Chromium/Electron rendering of this package | NOT RUN; prior singleton socket restriction remains, no repeated attempts or security bypass |

Worker sources, dependency manifests, Electron model-selection correction, gateway and inference controls are unchanged. Reuse earlier worker/monitor validation against its exact source; do not relabel it as current UI validation. The lockfile remains the previously reviewed cross-spawn patch: native audit reported zero critical/eight moderate; exposure and remaining release risks remain in rc7-ui-corrections-2026-12-01.md. No unrelated dependency update or forced audit remediation.

## Resume and gates

Use the updated rc7-windows-ui-retest.md exact-source procedure when the maintainer is available (December 2 or 3 is acceptable). No immediate operator action is needed to preserve this work. Review both independent suite logs, failure JSON/screenshots/server logs/traces locally, then share sanitized findings. UI acceptance, manual accessibility and final-candidate release regression remain open. GPU inference remains unauthorized.

At the start of this package GitHub reported PR #45 OPEN, Draft, mergeable=true, mergeable_state=clean against develop. This is GitHub's conflict calculation, not release readiness or merge authorization. No automatic rebase or merge was performed.
