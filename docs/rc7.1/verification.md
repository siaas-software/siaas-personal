# RC7.1 verification record

The product and packaging revision exercised on 10 December 2026 was e647bdc8efca0d9e5a05d75781f16ecd69b7734a. [Baseline and disposition register](consolidation.md) · [License matrix](licensing.md) · [Before/after lock inventory](lock-inventory.tsv).

| Area | Observed result |
| --- | --- |
| Application | 242 unit tests passed. TypeScript, the compiled desktop service and Linux desktop staging built. All eleven pinned project templates validated. |
| Integration | Real temporary SQLite profiles and compiled routes exercised zero-model routing, local document preparation and retrieval, website consent, project and assistant isolation, cancellation, membership revocation, restart, structured CSV/XLSX processing, Actions and artifacts. The MCP client exercised a real fixture server. FFmpeg and ffprobe verified actual frames, dimensions and codecs. The project-chat suite timed out once under concurrent load and passed when rerun separately. |
| Browser | Chromium rendered the compiled service at 320, 390, 768 and desktop widths. Checks covered closed panels, keyboard focus return, independent Shortcuts, persisted resource preferences and metadata selection without reading file contents. The guest, project and workbench smoke suites passed. |
| Accessibility | Axe-core 4.14.1 reported zero WCAG 2.0/2.1 A/AA violations across Projects, Overview, Actions, Templates, Settings, Inspector and project configuration. Two rule evaluations require manual inspection: table-header associations in Overview and contrast in Inspector. |
| Distribution | All eleven distribution checks passed on pinned Node 24.22.0. Linux x64 AppImage and Debian package built. Source rehearsal verified twelve files, their checksums, the source commit and six official runtime hashes. Archive and staging inspections excluded the removed services and engineering-only Wan worker. The Linux package inspection checked 61 notice files. |
| Installed upgrade and rollback | Installed immutable RC7 using the source manager into a new Linux x64 root, activated its Electron package and created a project, assistant, configured website with consent off, text document, conversation and a separate user file. Installed RC7.1 into the same root. Reopened the same SQLite profile with the installed service. The original IDs, document metadata, URL, consent and user file contents matched. Rolled back to RC7, switched forward, and repeated the checks. |
| Website and CLI | The EN/IT site prelaunch build, TypeScript, HTTP routes, installer and diagram checks passed. Site tests recorded 29 passes and two skips. The CLI Go suite passed. Published CLI 0.2.1 lacks explicit maintenance-candidate selection. Profile-identity and upgrade safeguards still apply. |

## Follow-up on 11 December 2026

At [product revision 05b57be](https://github.com/siaas-software/siaas-personal/commit/05b57be1dd31ea47c1abbc723519c25cb0633aef), Overview hides the header-only table when there are no model rows. With data present it exposes scoped column headers. The project statistics and assistant dates use the shared muted text token. The Overview end-to-end suite passed populated, filtered, offline, recovery and empty states. TypeScript, the desktop build and all 242 unit tests passed.

The [expanded axe report](accessibility.json) covers ten rendered states. All recorded zero violations. Whole-page contrast evaluation was inconclusive for clipped text in the Knowledge panel with Inspector or Shortcuts open. Each of the four Inspector targets passed a separate contrast check when scrolled into view. Native assistive technology still requires manual review.

The [Linux package receipt](linux-packages.json) records the managed build with the pinned Node runtime. Both the extracted AppImage and Debian package matched the staged digests for [106 license and attribution files](linux-packaged-notices.tsv), the private Node executable, application ASAR and Electron multimedia library. Node's bundled LICENSE matched the Node 24.22.0 upstream file byte for byte. The managed package checks confirmed the disabled compiler downloader and absence of the Next compiler archive parser and build tools. A developer build without the managed flag retained the vendored parser and passed the separate developer-build inventory. Sign-off must use evidence from the intended distribution path.

The packaged Linux smoke test was attempted again on the product revision. Electron terminated at its singleton socket with EPERM before the window opened.

## Independent acceptance required

The host denied the native Electron singleton socket and Xvfb's display socket. Native Electron interaction, Windows and macOS installations and upgrades, Linux arm64 execution, assistive technology and complete visual review remain open. No new GPU experiment ran. Review the current dependency audits, platform-specific notices, multimedia obligations and any proposed model redistribution. The protected release commit requires a fresh build and checksums, followed by maintainer authorization and verification of anonymous downloads upon publication.

[Measured design mapping](https://github.com/siaas-software/siaas-design-system/blob/a54061608e449b724f8f53f4a273a112a8a96a14/implementation/rc7-1-adoption.md) · [Ten actual application screenshots](https://github.com/siaas-software/siaas-assets/tree/6428f231ce2b2b9a39b9dc463e8a5d274ded8b4c/application/rc7.1) · [Candidate release notes](../releases/1.1.0-rc.7.1.md).

## Machine-readable receipts

The refreshed [full audit](audit-full.json) contains 14 moderate package findings and one high finding for the node-gyp build dependency on tar. The [production audit](audit-production.json) contains five moderate findings in the glob/archiver/ExcelJS chain, with zero high or critical findings. The [targeted dependency review](../evidence/rc7-2026-12-09/targeted-remediation/review.md) documents incompatible replacement APIs and the separate provenance question for Next's vendored tar. The [source rehearsal](rehearsal.json) records SHA-256 and size for all twelve locally generated files at the tested product revision.
