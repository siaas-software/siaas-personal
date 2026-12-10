# RC7 native UI corrective checkpoint

## Evidence provenance

The maintainer reports nine successful stages and an Electron Actions selection failure on candidate adaaddc7461128547b3c2d97812835ac007cb718. Reported archive is SIAAS-RC7-UI-20261201-170108.zip with SHA-256 40ed75617bc54b25896b13fb3eccf5841a8477ea5f11bfb948cd0599154f5cc3. The archive was unavailable in this session's attachments and filename searches. Its digest, images and raw logs therefore await independent verification. No raw native archive or trace has been published.

The reported successful Windows worker tests, two identical worker builds, Chromium and approval HTTP/UI stages remain attributed to that source. The reported assistant screenshot clipping means UI acceptance and manual accessibility acceptance are incomplete despite that automated stage's exit zero. The project EN/IT approval images and narrow Media Engine image passed the maintainer's visual review.

## Corrective source

Candidate ccd130b7c24e5ec02955f14d4670520e0e17be29 contains the scoped fixes.

ActionsModelsPage stores the selected radio value from the asynchronous PUT response. React restores the controlled input to its saved value while that request is pending. Playwright check() immediately checks the clicked state, so it can fail before the response updates React. Source inspection identifies a synchronization mismatch in the test. The test now clicks normally, requires a successful model PUT response, waits for checked state and retains the reload/persistence assertion. No forced click or arbitrary delay was added. Native execution is still required to confirm this diagnosis and rule out a separate host-specific failure.

Approval cards inherited the generic horizontal notice flex layout, and their outer container could shrink and scroll within the assistant's constrained chat layout. The card now has a single-column intrinsic grid, wrapping controls and a nonshrinking outer container. Pending assistant approval expands the chat layout and bounds only the message area. The approval remains adjacent to the composer and outside message scrolling. Project markup and media path/checkbox styles are preserved.

The shared geometry regression checks title, countdown, summary and all three controls against viewport bounds, clipping ancestors and composer intersection, and checks hit testing and focus. It runs both languages across three viewports and four zoom factors. Windows OS display scaling remains a separately recorded native observation. Electron now records a trace and captures a failure screenshot before closing.

## Dependency review

Initial audit reproduced nine findings, including one critical production entry. The lockfile change is confined to cross-spawn from 7.0.6 to 7.1.2, including its registry URL and integrity hash. No direct dependency or other resolved package changed. No force remediation was used.

| Advisory | Actual dependency paths and exposure | Disposition |
| --- | --- | --- |
| GHSA-ghv9-86vm-4v8m, critical | Production MCP SDK → cross-spawn. Development electron-builder → builder-util and app-builder-lib → @electron/rebuild → @malept/cross-spawn-promise share this copy. Windows batch argument escaping is affected. | Patched to compatible 7.1.2. Current MCP staging names a verified native server.exe and supplies an empty argument array, so the reviewed application path does not pass untrusted batch arguments. Retain Windows MCP/native build validation as a final gate. |
| GHSA-w5hq-g745-h8pq, moderate | Production ExcelJS → uuid 8.3.2. Inspected ExcelJS cf-rule-ext-xform.js calls uuid v4 without a caller buffer. Advisory affects v3/v5/v6 with a supplied output buffer. | Two audit entries remain, including the parent ExcelJS entry. No affected call identified in the inspected path. Suggested audit downgrade is unrelated and was not applied. |
| GHSA-g3hv-75wg-m249, moderate | Development minimatch copies under electron-builder tooling, including @electron/universal. Six audit entries include affected parents. The reviewed use takes repository-owned packaging patterns; existing review found no optimization level 2 selection. | Retained as packaging exposure to review on final artifact preparation. No broad builder downgrade or unrelated update. |

Official advisory for the fixed issue: https://github.com/advisories/GHSA-ghv9-86vm-4v8m

Post-update npm audit reports eight moderate, zero high and zero critical entries. Production-only reports two moderate and zero critical entries. Audit counts describe the dependency graph; final packaged-content and native execution review remain open.

## Executable validation

Node 24.22.0 was retained. Current targeted checks passed typecheck, desktop build, Actions production HTTP regression, six approval/label tests, seven MCP/Gateway tests and production HTTP and native-process stdio MCP acceptance. JavaScript and PowerShell syntax and diff whitespace checks passed. Browser/Electron were not retried in the previously restricted environment. New layout assertions and Electron persistence changes are NOT RUN on Windows here. Earlier successful tests were preserved and were not copied as new-candidate results.

The targeted runner verifies the previous native worker hash, reuses portable-runtime/browser/npm caches, rebuilds Windows desktop with the patched lockfile, and runs approval/layout plus Electron acceptance. It skips unrelated native worker and monitor tests. See [the exact-source Windows retest](rc7-windows-ui-retest.md).

The missing original archive prevents independent evidence sanitization and hash verification. UI, manual accessibility and Windows GPU qualification remain open. No GPU trial is authorized by this checkpoint.
