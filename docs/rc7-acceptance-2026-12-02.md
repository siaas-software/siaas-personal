# RC7 native UI acceptance and WP05/WP06 checkpoint — 2026-12-02

> December 4 consolidation supersedes the pending RC7 decisions below. Wan2.1 is a final NO-GO on all hardware. Manual English Narrator is NOT RUN and deferred until before stable promotion. See the [candidate report](releases/1.1.0-rc.7-readiness.md).


Application candidate: `f67fa74c59200cbbacb407034c3b84d5edb4f7a2`, tree `27cb1a2089ee043dd7f99a1356e672d26ace3eb6`. Documentation baseline: `48b7c975314ef1167f880b8845aecd78167eda27`. This package changes documentation/evidence only; application, lockfile, tests, worker and immutable catalog pins remain byte-identical to the accepted candidate. No repeated native UI run is needed for these documentation changes. This is not a final release candidate L3 receipt.

## Evidence independently inspected

Archive `SIAAS-RC7-UI-20261202-101216.zip`: 28,213,426 bytes; SHA-256 `227084675148f2af849464415ba802d82c7bb5ad055b49b6e4eb320f8a631e83`. Independently recomputed size/hash, checked all 19 member CRCs and both nested Playwright ZIP CRCs (186 and 1,080 entries). Read source, runtime, stage, gate and manual-result records; inspected all five saved screenshots privately. Raw files are not committed: the Media Engine screenshot includes a local path, and traces can contain desktop session credentials.

Source receipt matches the candidate/tree above and source ZIP SHA-256 `c5c60ad9ad162d877f93939998c7343bbc0d5c7a72b8d959c0a12e97cb7f7954`. Both recorded reused-worker hashes equal `4ec90a855b06c6dea378e013eb91b4bf014bed0e76606cb80602f3e3fb4e1bea`. These verify the submitted records; they do not represent a new Windows run by this reviewer.

Native Windows x64 runtime recorded: Node 24.22.0, npm 11.19.1, PowerShell 7.6.10. All six stages exited 0: dependencies, electron-install, desktop-build, chromium-install, approval-media-ui, electron-ui. Gate file: AUTOMATED UI PASS.

The Chromium log confirms Media Engine settings and separate generation opt-in; countdown/expiration; keyboard rejection/cancellation; direct/project conversation isolation; English/Italian approvals; project composer/history/server cancellation; real file extraction; production HTTP/SQLite regressions. The accepted test source retains the three viewports and 100/125/150/200% CSS zoom matrix. Electron confirms actual native shell navigation, built-in protection, Action lifecycle and fixture-based chat invocation. Its source includes saved-model radio state and reload persistence assertions. Screenshots corroborate readable approval controls, visible focus, the narrow Media Engine layout and native Actions page at captured dimensions. Screenshots alone do not prove all transitions or viewport/zoom combinations; suite exit codes and retained assertions supply that coverage.

## Acceptance disposition

| Evidence class | Disposition |
| --- | --- |
| Native automated Chromium and Electron on f67fa74 | PASS, independently reviewed archive; not rerun here |
| Maintainer manual English approval visibility, all three controls, keyboard/focus/approval, responsive layout, application zoom | PASS reported on native application |
| Maintainer Windows scaling 125% and 150% | PASS reported; do not infer an unreported 100% manual check |
| Automated English and Italian approval coverage | PASS |
| Manual Italian / English screen-reader acceptance | NOT APPLICABLE (English-only scope) / NOT RUN |
| Manual accessibility overall | PARTIAL PASS; not complete |
| Real installed-model selection and restart persistence | Historical maintainer PASS on ccd130b7c24e5ec02955f14d4670520e0e17be29; no model inference |
| Worker native tests/builds | Preserve adaaddc7461128547b3c2d97812835ac007cb718 evidence: six tests PASS, three top-level fixture skips, matching build hashes |
| Windows GPU image / generative video | NOT RUN on this candidate; unauthorized / required open gate |
| Final integrated L3 | NOT RUN; not replaced by this receipt |

`src/app/layout.tsx` defaults to English. `useInterfaceLanguage` supports selected EN/IT components through the document language and `lang` URL parameter; there is no exposed desktop language selector. This is partial component localization, not a fully bilingual desktop product. Do not add a multilingual settings system to RC7.

The maintainer's December 2 product-scope clarification supersedes the earlier request for manual bilingual acceptance: RC7 supports English only. Manual Italian is NOT APPLICABLE and is removed as a release blocker. Automated EN/IT coverage remains intact. English screen-reader acceptance is NOT RUN and remains open; it is not silently waived. Existing maintainer-reported English keyboard/focus/zoom/scaling results remain PASS on f67fa74. AI response language is independent of the interface. No language selector is introduced.

Mixed Action labels are confirmed by the native screenshot and the hard-coded `Elenca fonti` built-in name in `src/lib/actions.ts`: low-severity presentation inconsistency, no change to tool identity or permissions. Do not rename stored/user-edited Actions as part of this acceptance checkpoint. Track a scoped display-label correction separately if required for release.

The generic retry message is confirmed as the fallback for an empty response in the `workspace.tsx` catch path, including interruptions. The original error is also reported via `onError`, and nonempty partial text is retained. Classify as medium usability/recovery ambiguity, not evidence that cancellation failed or a reason to retry a potentially completed operation. Reopen the conversation and inspect its execution trace first. Current successful cancellation/isolation tests remain valid. A narrowly scoped message/state correction would need direct-chat abort/interrupted-stream/reload coverage; no broad UI redesign or unsupported security conclusion is justified by this observation. Neither observation is classified as a critical application defect; both remain visible release-review findings.

## WP05: catalogs and private distribution

Read-only GitHub review on December 2: Templates #7 and #8 remain open Draft/mergeable clean. #7 head `4ab4b155ffcc4c2329b7875b00334f8b3b53cc0b` targets main; #8 head `4832a2a972c6e21d4495d6cb108810258b079138` targets #7's branch. Execute integration only with applicable authorization: integrate #7, retarget/review #8 against resulting main, then record the final integrated commit and adopt it in Personal. No automatic merge, rebase or pin substitution was performed.

Current executable upstream review used checksum-verified Node 24.22.0/npm 11.19.1 on Linux. `npm run build` and `npm test` PASS: #7 eight tests; #8 nine tests. #8 rebuild leaves its tracked catalog unchanged. Object comparison confirms all eight RC6 originals unchanged in the eleven-template catalog. Catalog SHA-256 matches the earlier rehearsal: `7317713b944b22aefa7c177d910264e118425b0f04327d04c11b4ef05cb61a67`. Sanitized logs are under `docs/evidence/rc7-2026-12-02/`.

Personal still pins `6c9513e86425c299088ed1730566cf377530da59`, eight presets, catalog hash `e6215dff91ffb5b5dd392457c8b869783e0f16938cd8108923a379891902d827`, generated hash `ac182472358942c2b0725e6b0a2f4d40e0e6cc3e7e78d6cf7acf65e3c046c8fb` (independently recomputed). The final eleven-preset consumer pin/import/UI/migration checks remain pending protected upstream integration; rehearsal hashes are not final integration evidence.

The private Skills source validator was executed on its reviewed current PR head with the pinned runtime: both packages passed the dependency-free structural validator. This validates source structure, not the consumer ZIP importer or authorization runtime. The PR remains Draft. Private source, package bodies, internal links and validator output are not republished here. No private catalog is bundled or distributed publicly; no approved official consumer pin is invented. Explicit local import/assignment remains the supported boundary. Public redistribution or an official bundled catalog requires an authorized distribution decision and consumer pin checks.

## WP06: security, atomicity and containment review

Fresh `npm audit --json` on the unchanged lockfile: exit 1, **8 moderate, 1 high, 0 critical**. `npm audit --omit=dev --json`: exit 1, **2 moderate, 0 high/critical**. These supersede the earlier eight-moderate-only snapshot as current audit observations; historical Windows install output remains intact. Sanitized advisory paths and counts are in `audit-summary.json`.

The newly reported high entry is direct development dependency **tar 7.5.22**, aggregating 18 advisories. Do not dismiss it as build-only: `desktop/install-ollama.cjs` uses async `tar.x`, and `scripts/prepare-package.mjs` bundles that helper into desktop resources. It processes a length/SHA-256-verified pinned official Ollama archive, not arbitrary user archives; existing path filtering and Node 24 Zstandard support narrow some conditions. They do not prove all malformed-archive/symlink/resource-exhaustion advisories unreachable. The production-only audit omits this packaged helper exposure.

Representative authoritative advisories: [path reservation exhaustion](https://github.com/advisories/GHSA-7c32-79xj-j3jp), [symlink containment bypass](https://github.com/advisories/GHSA-mhqm-9wj8-w7r4). npm proposes tar 8.0.5, a semver-major remediation. No forced fix, downgrade or unrelated update was applied. A scoped tar upgrade requires API/packaging compatibility review, malicious archive and known-good extraction tests, installer/distribution and bundled-helper smoke tests, then both audits. Keep final packaging/security sign-off OPEN until remediation or an explicit evidence-based risk disposition; do not treat successful UI acceptance as dependency clearance.

The eight moderate entries retain the prior reviewed paths: ExcelJS → uuid (v4 without caller buffer in inspected caller, versus advisory v3/v5/v6 buffer condition); minimatch/build parents with repo-owned patterns and no observed optimization level 2 selection. Cross-spawn remains patched. Refresh actual packaged-content review at final L3; no zero-risk assertion.

Source review: permission/configuration revisions are checked around Ask and before execution; approval consumption deletes the pending map entry synchronously with no intervening await, so only one caller consumes it. Artifact insertion and qualification metrics share a database transaction with final authorization/ownership checks. This supports single-process one-use approval and fail-closed publication, not a distributed lease guarantee. Native tests include concurrent consumption/revocation and isolation at their recorded sources.

Media containment remains: suspended backend creation with Job Object membership/limits before resume, noninherited kill-on-close handle, one active process, bounded commit/CPU/wall time, private staging and pinned helper/backend/model. Direct Vulkan graph placement requires positive clip/unet/taesd peaks and GPU-only parameters; a device listing alone does not qualify generation. Foreign placement, missing receipt or invalid output fail closed.

Important qualification boundary: generation revalidates before launch and artifact commit, but permission/configuration revision changes do not directly abort an already running backend. Explicit cancellation has an AbortSignal path; **immediate in-flight termination on revocation is not established by this source**. Native revocation must demonstrate no publication and cleanup; do not substitute a cancellation test for revocation termination or claim prompt revocation shutdown. If the required native gate expects immediate stop and the process continues, stop qualification and correct this path before approval of further trials.

## Documentation validation

PowerShell 7.6.10 (official archive checksum verified): all four new procedure blocks parsed successfully without execution. Relative links and git diff --check PASS. Source comparison against f67fa74 confirms only documentation/evidence changes; no application build or already-successful UI suite was rerun. No inference command from the procedure was executed.

## Remaining mandatory gates and next action

- Complete/dispose of the specific manual accessibility limitations without silently waiving them.
- Authorized catalog integration and final immutable pin, eleven-preset consumer compatibility; private Skills distribution decision and reviewed pin if adoption is authorized.
- Scoped tar security/packaged-helper disposition and final dependency inventory.
- Separately authorized Windows image qualification, cancellation, revocation, resource/placement/receipt/output/cleanup evidence; real generative video remains mandatory and currently unsupported/rejected. FFmpeg assembly is not generative video acceptance.
- Final release-branch/version preparation (manifests still say 1.1.0-rc.5), complete L3, Docker-free and all relevant installer/packaging/lifecycle/source-asset checks. No artifacts/tag/release are prepared or published in this checkpoint.

PR #45 remains Draft, targeting develop; GitHub reported mergeable=true, mergeable_state=clean on review. This is conflict status, not gate completion, protections verification or merge authorization. No Actions activation, protected integration, website deployment, RC8 change, historical release modification, GPU inference or Wan download occurred.

Next native procedure: [Windows SDXS Vulkan qualification plan](rc7-windows-image-qualification-2026-12-02.md). It is preparation only; it does not authorize inference and does not close the open manual-accessibility/revocation/security gates. Resume from this report rather than repeating the successful UI qualification.

## Subsequent corrective candidate

The [corrective validation checkpoint](rc7-corrective-validation-2026-12-02.md) supersedes the open implementation findings below without changing the historical evidence above. The List sources built-in label and interrupted-response fallback have scoped corrections; user-defined content is unchanged. Current source has active scoped revocation and schema 11. Changed executable/package inputs require the targeted native retest, not reattribution of f67fa74 PASS to a new tree.
