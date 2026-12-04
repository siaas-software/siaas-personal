# RC7 corrective validation — December 2, 2026

This checkpoint continues c220f85, preserving successful Windows UI acceptance on f67fa74 and its original archive/source identities. It does not claim final L3 or Windows GPU acceptance. Security checkpoint: c6681d9df087ddd41253e599dea4146aba074516. The subsequent implementation commit containing this report is the corrective application candidate; the exact commit/tree/ZIP are pinned by the following documentation-only [Windows handoff](rc7-windows-corrective-handoff.md).

## Active authorization lifecycle

The existing native Gateway now supplies each media operation its own combined AbortSignal. While active, a 25 ms observer revalidates effective permission, assistant/project ownership and membership, relevant media configuration and resource identity. SQLite schema 11 adds persistent scoped monotonic epochs, including changes made through a second connection; deny/allow and membership removal/restoration cannot resurrect an active grant or pending approval. This is operation-local observation, not a second executor, scheduler service or new process manager.

Unrelated project/assistant labels, document permissions and workspace names do not revoke a media grant. Relevant enabled/thread settings affect media; generation opt-in affects generation. The original process wrapper and Windows Job Object containment/limits remain unchanged. Abort closes/kills only the owned child; the worker's existing containment terminates its backend. Atomic authorization and ownership checks remain inside the artifact transaction. Revocation before commit prevents publication; a completed transaction before later revocation remains a completed operation. No retroactive deletion of an already authorized artifact is claimed.

Trace distinguishes `tool.revoked` / `media-revoked`, ordinary cancellation, timeout and backend errors. Bounded numeric worker/backend receipts are retained when available, including through phase error classification. Missing receipts after forced termination remain missing, not fabricated exit codes.

## Executable evidence on the corrective source

Linux x64, portable Node **24.22.0**, npm **11.19.1**. Logs were inspected locally; only sanitized results are committed.

| Command / scope | Result |
| --- | --- |
| `npm test` | **252 PASS**, 0 failures/skips |
| `npm run typecheck` | exit 0 |
| `npm run desktop:build` | exit 0 |
| `node --import tsx tests/project-chat-api.mjs --media` | exit 0: production HTTP/SQLite, direct/project parity, membership, concurrent execution, cancellation, artifacts/restart/cascade; real PDF/DOCX/TXT; FFmpeg resize/overlay/compose/transition/transcode/join; controlling-process death |
| `node tests/actions-api.mjs` | exit 0 |
| Revocation + media diagnostics targeted tests | **17 PASS**, included in full unit results |
| Installer/extraction, distribution, staged/unpacked helper, Linux packaging | PASS as detailed in the security checkpoint |
| PowerShell runner AST parse, PowerShell 7.6.10 | PASS; native execution pending |
| Chromium/Electron/package GUI | NOT RUN on corrective source in restricted environment; native retest required |
| Real Windows GPU | NOT RUN / NOT AUTHORIZED |

Five measured executable revocations (permission, membership, configuration, transient deny/allow and another SQLite connection) closed their Linux bounded subprocess in **14.49–29.85 ms**, each below the asserted **750 ms fixture bound**. This measures permission write to subprocess close, not GPU driver release or a universal latency guarantee. Additional fixtures cover concurrent jobs in two projects in the same database, user-cancel/revoke ordering, stale Ask reuse, foreign tenant rejection, cross-project rejection, irrelevant edits and both artifact-commit orderings. No unauthorized output or fixture staging remains. Non-Linux fixture execution uses a bounded Node child; it does not purport to exercise native Windows Job Objects or GPU termination. Existing native worker evidence/pin remains historical and unchanged.

During test development, one negative tenant fixture was rejected by the database's own ownership/FK guard before reaching the Gateway; the fixture now verifies that rejection and constructs a valid foreign workspace record for an independent Gateway check. An initial project-API invocation omitted `--import tsx`; the corrected documented invocation passed. These were harness/setup failures, not waived application failures.

## Product and accessibility disposition

RC7 officially supports an **English-only interface**. Manual Italian acceptance: **NOT APPLICABLE**, removed as a release blocker by explicit maintainer scope. Existing automated English/Italian tests remain. AI response language remains independent; no language selector or multilingual settings system is introduced.

Built-in `builtin:list-sources` now displays **List sources**, retaining its identity, capability and permissions. No user-defined/stored Action content is rewritten. The interrupted empty-response fallback distinguishes cancellation, expired/rejected approval, authorization change, transport interruption and failure; it directs the user to reopen history/trace instead of automatically retrying a possibly completed non-idempotent operation. Existing partial response content is preserved. Pure status tests and HTTP cancellation/history coverage pass; affected native UI coverage remains pending.

Historical maintainer-reported English approval visibility, controls, keyboard/focus, response, zoom and 125%/150% display scaling remain PASS on f67fa74. **English screen-reader acceptance NOT RUN**; manual accessibility remains partial. On the changed candidate check the new status/label and English screen-reader behavior; no broad layout redesign occurred.

## Remaining mandatory gates / independent work

- Current-candidate affected Windows UI, helper/packaging and revocation fixture retest; supported-platform installation/package smoke and final L3 remain open.
- Security: direct helper patched, full audit still 8 moderate/1 high/0 critical; production 2 moderate. Nested build-tool tar and Next internally compiled tar require explicit maintainer disposition or supported remediation. See the security report; no silent risk acceptance.
- Native SDXS Vulkan output, in-flight cancellation/revocation, resource admission, cleanup and backend receipt remain unqualified. GPU inference needs separate authorization. Video generation remains a real generative gate; FFmpeg evidence is not a substitute. No Wan acquisition.
- WP05: retain Templates #7 → #8 protected integration sequence and current immutable RC6 catalog pin; private Skills #1 validation and distribution boundary are unchanged. No catalog integration or public/private content transfer occurred.
- WP06: exact-source handoff and bounded SDXS procedure are prepared separately. No final release candidate or L3 pass is claimed. PR stays Draft; mergeability is reported at the PR checkpoint, never resolved by automatic rebase/merge. No Actions activation, publication, RC8 or historical release changes.

## Exact-source handoff receipt

Corrective application candidate **e152763cb8389daa1170deac45f0a5d8a942984e**, tree **88bb2118371e524dc005c85edcdbb7f2fa1eaf73**, GitHub ZIP SHA-256 **6057d5ae6a1c350c00cf60cb4262fec14cecc90987818093d8be8aa2dc3ae343**. ZIP CRC and all 795 Git blob identities verified. The follow-up handoff commit changes documentation only; qualify this pinned application source rather than an unverified moving HEAD. Seven PowerShell instruction blocks parse successfully under PowerShell 7.6.10. Worker source diff against f67fa74 is empty, so its native pin and historical tests remain applicable to the unchanged worker.

GitHub's inspected PR state at this application candidate: open Draft, base `develop` at `c44e74ecdc24d177fdf9989760343585b8386b79`, `mergeable:null`, `mergeable_state:unknown`. Mergeability is therefore **not confirmed**, not a reported clean merge or a diagnosed conflict. No merge/rebase/protected integration was attempted. Recheck at integration time after all gates and applicable authorization.
