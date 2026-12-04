# RC7 native corrective acceptance · 2 December 2026

The maintainer ran the tests on native Windows. Work independently checked the supplied archive and compared its records with the repository. This receipt covers application commit `e152763cb8389daa1170deac45f0a5d8a942984e`, tree `88bb2118371e524dc005c85edcdbb7f2fa1eaf73`, source ZIP SHA-256 `6057d5ae6a1c350c00cf60cb4262fec14cecc90987818093d8be8aa2dc3ae343`. The branch at intake was `f04db941a636e110ed9cbde3e4f7bf277f4388bd`, with documentation-only changes since the application commit. PR #45 targeted develop at `c44e74ecdc24d177fdf9989760343585b8386b79`, Draft, mergeable, clean.

## Evidence review

Private ZIP length 26,652,080 bytes, SHA-256 `54172d67c4c7a883afaac0d54f54a7ffae9f89ac9d00837575fa0a37baac72f6`. Python zipfile CRC checks passed for all 26 outer entries and both inner archives (Electron 181 members, Chromium 930). Both trace event streams parsed as JSON lines. Five PNGs decoded and visually reviewed. Outer manifest has no disposable profile. Source identity record matches all three pins above. Both recorded worker hashes match `4ec90a855b06c6dea378e013eb91b4bf014bed0e76606cb80602f3e3fb4e1bea`. Source/package/worker binaries are outside this evidence ZIP. Runtime records and packaging log identify Windows x64 build 26300, PowerShell 7.6.10, Node 24.22.0, npm 11.19.1, Electron 44.9.3.

**13/13 automated stages PASS.** The individual results ledger contains the following distinct exits. The manual note's 12/12 is a transcription discrepancy.

| Stage | Exit | Scope |
| --- | ---: | --- |
| dependencies | 0 | Locked install |
| electron-install | 0 | Electron |
| desktop-build | 0 | Desktop build |
| chromium-install | 0 | Browser |
| approval-media-ui | 0 | Approval, media settings, EN/IT regression |
| electron-ui | 0 | Electron Actions UI |
| corrective-fixtures | 0 | 34 PASS, 0 FAIL, 0 SKIP |
| distribution | 0 | 15 PASS, 0 FAIL, 1 SKIP |
| desktop-prepare | 0 | Staging |
| windows-package | 0 | Windows unpacked directory |
| packaged-dependencies | 0 | Actual unpacked resources |
| bundled-extraction | 0 | 11 PASS, 0 FAIL, 0 SKIP |
| package-smoke | 0 | Guest startup, Ollama reuse, local write, account-free settings, retained workspace without system Node/npm/Git |

The skipped managed source install/update/rollback/failed-build test in `tests/source-manager.test.mjs` has the exact guard `skip: process.platform !== 'linux'`. The previous Linux distribution 16 PASS belongs to the [helper correction](rc7-security-correction-2026-12-02.md). Final installer clean install, update and uninstall: **NOT RUN**.

Revocation-to-subprocess-close in milliseconds: permission 19.45, membership 21.53, configuration 21.77, transient deny/allow 19.61, other SQLite connection 14.78. Each meets the executable fixture's 750 ms bound. Native Vulkan inference, cancellation and revocation remain NOT RUN.

Actual helper has one tar input, 8.0.5, SHA-256 `8f792c50e45b40ef19e972a08906e7c8f048d9f8fbb2511ebe25c8ca153ebbe5`. Additional inventory found Next's versionless compiled tar, SHA-256 `afc929b535e65468c4891a31b2243f3e6a24874707135b8e183ddc4e7cabba77`. See the [security decision record](rc7-security-correction-2026-12-02.md).

## Accessibility decision pending

English packaged UI: maintainer confirmed the built-in List sources label, approval controls and keyboard navigation, and rejection/cancellation/expiration messages. Manual accessibility **PARTIAL PASS**. Narrator **NOT RUN** because the maintainer cannot perform the check. No screen-reader outcome was observed. Manual Italian **NOT APPLICABLE** under the English-only interface contract. Automated EN/IT regression PASS. Preserve responsive/zoom/Windows scaling 125% and 150% on f67fa74 and the earlier installed-model choice and restart receipts under their [original identities](rc7-acceptance-2026-12-02.md).

The [publication policy](rc-publication-policy.md) lists specific environmental exceptions. It gives no automatic Narrator exception to the English screen-reader requirement in the [task handoff](rc7-windows-corrective-handoff.md). Proposal awaiting express maintainer approval: track this one manual check against the eventual immutable prerelease as NOT RUN in readiness/release notes, assign a Windows tester with screen-reader access, and record a result before stable promotion. Verify operation name, disclosed parameters, expiry, Approve/Reject/Cancel names, focus restoration and audible terminal status on the English packaged UI. Record candidate, Windows build, Narrator version and each result. A failure goes to a corrective PR and affected retest. Pending an explicit scheduling decision this remains open for RC sign-off. No repeat request to the current operator.

## WP05 and WP06

Both upstream template PRs are open drafts. #7 head `4ab4b155ffcc4c2329b7875b00334f8b3b53cc0b` targets main at the consumer pin `6c9513e86425c299088ed1730566cf377530da59`. #8 head `4832a2a972c6e21d4495d6cb108810258b079138` targets #7. Historical 8 and 9 upstream tests PASS respectively. Current eight-preset consumer snapshot: `npm run templates:check` PASS. After authorized #7 integration, retarget/review #8, integrate, pin the actual integrated commit, regenerate eleven presets, validate old profiles/import/UI. Private Skills validation stays under its existing distribution boundary.

For WP06 use the [final integrated L3 checklist](rc7-final-review.md). Prior 252 unit tests, typecheck, desktop build, production HTTP/FFmpeg and Linux unpacked packaging remain attached to their [corrective record](rc7-corrective-validation-2026-12-02.md). Security disposition, accessibility decision, real bounded image/termination, real generative video, supported-platform/lifecycle and final integrated L3 remain open. On the final release candidate check Docker-free operation, profile isolation, versions, six manifests, exact-source ZIP and all 12 asset checksums, protected GitFlow and release policy. Read-only GitHub inspection showed active branch rules for main/develop and active v* tag restrictions. Recheck mandatory protections and review state at integration. This checkpoint does not change application inputs.

Work also compared the three upstream catalogs by full template object (8 → 9 → 11, all earlier objects retained), read the prior private Skills validation, parsed all seven image-handoff PowerShell blocks with PowerShell 7.6.10 and exercised the receipt, baseline and terminal-trace commands in eight synthetic SQLite cases on Linux. Those checks validate the instructions; the bounded Windows image, cancellation and revocation cases still need separate authorization and native execution.
