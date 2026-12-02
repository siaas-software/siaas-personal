# RC7 packaged-helper security correction — December 2, 2026

Disposition: the directly bundled Ollama helper is patched to tar **8.0.5**. The aggregate high-severity finding is **not fully resolved**: maintainer review remains required before release. No risk acceptance is implied by this implementation checkpoint.

## Compatibility and extraction

The prior helper piped a Zstandard decoder into tar 7's writable extractor. Tar 8's async extractor takes `input` as an async iterable and returns a Promise, so a version-only substitution is incompatible. The adapter now explicitly supplies that iterable, settles the decompression pipeline, and drains trailing bytes under the same bound. Early tar end markers must not implicitly destroy the input iterator. Extraction remains inside private installation staging, with `preservePaths:false`, strict parsing and existing traversal/link filtering. Download source, official SHA-256 verification, platform selection, ZIP extraction, reuse/update and final installation paths are unchanged.

Enforced tar bounds: 8 GiB expanded/declared bytes, 100,000 entries, 4,096-character paths/link targets and depth 64. Synthetic known-good ustar/Zstandard fixtures cover content, relative links and hard links; hostile fixtures cover traversal, absolute/backslash paths, escaping and nested links, oversized declarations, decompression/entry exhaustion, corrupt checksum and truncated compressed input. These are executable fixture results, not a download/install of every official multi-gigabyte Ollama archive. Native Windows does not require symlink creation privileges for the known-good fixture; its malicious-link rejection checks remain active.

## Actual package inspection and residual exposure

`prepare-package.mjs` emits the helper's esbuild dependency-input inventory. Unpacked Linux resources contain the helper built from `node_modules/tar/dist/commonjs/server/index.min.js` at 8.0.5. Both staged and actual unpacked helpers pass extraction regressions. Build-time tar copies are absent from this helper and unpacked dependency directories.

Actual inspection also found **Next's internally compiled tar**, shipped under `server/node_modules/next/dist/compiled/tar`. Its package metadata omits a version; npm audit does not independently enumerate it. The package inventory test verifies its bytes against locked Next 16.4.6 and records its SHA-256. Inspected callers are Next's `lib/download-swc.js` (and ESM equivalent), compiler acquisition tooling; no application archive-import route uses this copy. Do not equate omission from the production audit with proof that this embedded implementation is patched. This residual inventory/possible exposure requires final release security review; replacing/removing Next internals without compatibility validation is not part of this narrowly scoped patch.

Refreshed lockfile audits: full **8 moderate, 1 high, 0 critical**; production **2 moderate, 0 high, 0 critical**. The remaining high tar nodes are `app-builder-lib/node_modules/tar` and `node-gyp/node_modules/tar`, both 7.5.24. Builder tooling extracts acquired toolsets; node-gyp extracts downloaded headers and includes a streaming extraction path incompatible with tar 8. Inputs are build/toolchain archives rather than runtime user archive uploads, but malicious substituted archives or compromised tool/cache inputs remain a build-host risk. Use trusted pinned toolsets and verified caches; do not build arbitrary/untrusted branches or archive overrides on a release host. This reduces exposure and is **not a waiver**. A supported upstream update or separately tested adapter is preferable to a global major override. No `audit fix --force`, downgrade or unrelated update was applied.

The existing moderate findings remain: minimatch/build-tool aggregation and ExcelJS/uuid. The previously inspected ExcelJS caller uses uuid v4 without attacker-provided output buffers; build matchers use repository-owned patterns rather than untrusted level-2 optimization patterns. Recheck these assumptions at final L3; production audit alone is insufficient.

## Executable evidence

Node 24.22.0 / npm 11.19.1, Linux x64. Installer plus extraction: 15 PASS. Distribution: 16 PASS. Desktop build, desktop preparation, electron-builder Linux unpacked packaging: exit 0. Staged and unpacked helper extraction: 11 PASS each. Actual packaged dependency inspection: PASS, including explicit Next compiled-tar inventory. Full audit exits nonzero because findings remain; production audit likewise reflects two moderate entries.

Native Windows/macOS install/update and packaged GUI smoke remain pending. The known restricted Chromium/Electron singleton environment is not bypassed or retried. Linux unpacked packaging is not native Windows installer qualification. Preserve prior UI acceptance on f67fa74; the changed helper/dependencies and application changes require affected native regressions before candidate sign-off.
