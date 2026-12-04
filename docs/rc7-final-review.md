# RC7 independent review and candidate handoff

> The [RC7 consolidation report](releases/1.1.0-rc.7-readiness.md) records the current catalog, scope, accessibility decision and outstanding gates. Earlier entries below are historical.

## Installed Skills capacity

Linux Work, Node 24.22.3, headless Chromium 158, production standalone server, fresh SQLite profile for each count. The fixture validates one ZIP and uses the application's local copy-install and assignment paths. Each copy contains instructions plus a reference, with 58,285 bytes of persisted package JSON. Every installed copy was enabled for one assistant. Each configuration open and selection is a single measured interaction. HTTP columns give medians of five subsequent requests to the assistant-filtered settings endpoint. VmHWM is the server's lifetime peak resident memory, including startup. Renderer memory and native Windows latency were outside this measurement.

| Installed | SQLite bytes after checkpoint | Open ms before / after | Select and display assignments ms before / after | HTTP ms before / after | Peak server RSS KiB before / after |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 323,584 | 168 / 301 | 37 / 46 | 4 / 6 | 116,616 / 124,016 |
| 100 | 6,176,768 | 156 / 190 | 68 / 96 | 24 / 9 | 171,744 / 124,684 |
| 400 | 23,879,680 | 291 / 287 | 105 / 86 | 53 / 23 | 254,852 / 130,668 |

At 400 copies the package data alone occupies 23,314,000 bytes. The settings list now projects metadata and assignment identities. Model guidance reads ordered instructions only to the existing 12,000-character prompt boundary. Storage and export formats are unchanged. The smaller runs show UI timing variability. These are observations for this workload, not guaranteed capacity or latency.

Reproduce on Linux after npm run desktop:build, with CHROMIUM_EXECUTABLE_PATH pointing to a compatible Chromium or Playwright's installed browser. Run node --import tsx tests/skills-capacity.mjs separately with 1, 100 and 400 as its last argument. For the baseline use the same benchmark script with application code and a build from c33a885a09953bc7907eec817a1873043fe9087a.

## Dependency disposition

The November 29 npm audit of the locked application tree returned eight moderate package entries and no high or critical entries. The production-only audit on the same lockfile returned two moderate entries. There are two underlying advisories. No application input path reaching either reported condition was identified in this review.

- **ExcelJS 4.4.0 and uuid 8.3.2.** The advisory covers v3/v5/v6 with caller-supplied output buffers. The installed ExcelJS lib imports v4 for conditional formatting and calls it without arguments. It does not pass a workbook-supplied buffer or offset. Retain the advisory in the inventory and recheck if this use changes. Downgrading the spreadsheet engine would need separate compatibility evidence. [GitHub advisory](https://github.com/advisories/GHSA-w5hq-g745-h8pq)
- **Build dependencies.** The other six entries are minimatch, @electron/universal, app-builder-lib, dmg-builder, electron-builder and electron-builder-squirrel-windows. The affected installed copies are minimatch 10.2.6 and 9.0.9. The advisory requires an input-controlled pattern and optimization level at least 2. The inspected builder matchers use packaging configuration, with repo-owned patterns in electron-builder.cjs. The inspected options do not request level 2. Runtime ExcelJS paths resolve different minimatch versions (3.1.5 and 5.1.9). Review changes to packaging patterns/configuration under normal branch protection. Refresh both audits and inspect actual packaged contents on the final candidate. [GitHub advisory](https://github.com/advisories/GHSA-g3hv-75wg-m249)

Recheck using npm audit --json, npm audit --omit=dev --json and npm ls uuid minimatch --all. Compare advisory IDs, actual resolved paths, installed caller code and final packaged files. A change in findings requires disposition before sign-off.

## Protected catalog sequence

The steps below preserve the pre-integration review plan. The [candidate readiness report](releases/1.1.0-rc.7-readiness.md) records the integrated Templates and public Skills revisions.

1. Verify approved heads, review conversations, permissions and required checks at integration time. Templates #7 targets published RC6 main at 6c9513e86425c299088ed1730566cf377530da59. Its reviewed head is 4ab4b155ffcc4c2329b7875b00334f8b3b53cc0b. Rebuild and test at the actual merge candidate. Verify nine presets and byte-equivalent data for all eight originals. Integrate through the protected PR only after the applicable gates.
2. Retarget Templates #8 from the #7 branch to main after #7 merges. Compare the new base and diff against reviewed head 4832a2a972c6e21d4495d6cb108810258b079138. Reconcile any changed content through review, rebuild the catalog and run upstream tests. Verify eleven presets, five assistants in Business Launch and two in each Studio, disabled orchestration and result sharing. Record the resulting full integrated commit.
3. Review private Skills #1 separately within its authorized distribution boundary. Record any approved private pin there. Preserve explicit local import and assignment.
4. On Personal, extend the existing templateIds selection by business-launch-plan, ai-image-studio and ai-video-studio. Run npm run templates:sync -- --ref FULL_INTEGRATED_SHA and npm run templates:check. Compare both hashes with the rehearsal (upstream 7317713b944b22aefa7c177d910264e118425b0f04327d04c11b4ef05cb61a67 and generated aa23c0f2673cbbc888bf49109fcc1eabb86cb9beab694a1ff37c576bf474aa70). Investigate any difference. Update catalog-specific assertions for eleven while retaining every original migration, identity and isolation assertion. Re-run template import/export, palette/UI, permissions and inactive MCP dependency tests on that pin. Personal currently pins the RC6 SHA in step 1.

## Exact-candidate L3 checklist (pending)

- [ ] Before publication, complete **both native GPU in-flight cancellation and permission revocation** on the final candidate; prefer Playwright synchronization with the scoped worker/backend observer. The application-level cancellation receipt and its native evidence gap are recorded in the [Windows acceptance record](rc7-windows-sdxs-desktop.md#cancellation-observations-and-l3-sequencing--december-3). Keep the original successful image qualification under its tested identity. The [video feasibility decision](rc7-generative-video-feasibility.md) defines the next independent media gate.

Record the exact release commit and tree, version in both manifests, template commit and hashes, runtime and toolchain versions, platform, test commands, exit codes, sanitized logs and artifact digests. A candidate change invalidates the final receipt. Execute only when the protected prerequisites, native media evidence and release-candidate preparation are complete.

- [ ] Use an isolated checkout, pinned Node from runtime.json, npm ci and npm ci --prefix services/morphic. Verify versions, source pins, licensing inventory and both dependency audits. Run npm test, npm run typecheck, npm run templates:check and npm run desktop:build.
- [ ] Run the full existing chat, Knowledge, Actions, structured data, research, experimental, project, template API and UI suites listed in package.json. Include overview-e2e, structured bundle, offline hybrid UI and benchmark, direct/delegated execution, fresh workspace and supported older profiles. Verify persisted projects, documents, assistant identities and all eleven expected presets after adoption.
- [ ] Run project-chat-api with the real compiled stdio fixture and HTTP/SSE peer, approval UI, revocation, concurrent consumption, restart, scoped trace/privacy, rate-limit, portable Actions/Skills and MCP assignments. Exercise template-api against the final upstream checkout. Keep production rate limits active and use isolated profiles for separate suites.
- [ ] Reuse the RC6 Docker-free environment receipt, verified image digest, non-root user, locked Node, working loopback, absent Docker/Compose/daemon/socket and unreachable Ollama. Run the unchanged prerequisite preflight and node --import tsx tests/missing-docker-e2e.mjs.
- [ ] Preserve the accepted bounded SDXS image under its recorded candidate/tuple. Repeat affected evidence only after a relevant change. For each of native in-flight cancellation and permission revocation, secure independent authorization, synchronize Playwright with the scoped worker and backend PIDs and active GPU samples, trigger the action once and require process termination, correct terminal trace, zero artifacts, clean staging and a valid monitor receipt. No automatic retries. Preserve accepted deterministic FFmpeg evidence.
- [ ] Record the maintainer's release-scope decision for the statically infeasible Wan profile. Shipping RC7 with generate-video disabled requires explicit acceptance. Enabling it requires a separately reviewed viable profile, native containment and placement evidence, authorization and execution qualification.
- [ ] Verify the integrated Skills and eleven-preset pins. Record outstanding security dispositions and the approved pre-stable English Narrator deferral. Exercise native Electron and packaged application on compatible hosts.
- [ ] Run the applicable installer, distribution, icon verification, desktop preparation, platform packaging and package-smoke tests. Check clean install, migration, uninstall/data preservation and CLI 0.2.1 compatibility. Verify candidates use isolated RC profiles and the stable update channel is preserved.
- [ ] Run npm run release:source and npm run release:verify-source on the clean candidate. Record the local 12-asset inventory, six platform manifests, exact source/version, installer integrity and SHA-256. Distinguish local artifact verification from publication and anonymous-download verification. Route the signed-off receipt to the maintainer for the separate publication workflow.
