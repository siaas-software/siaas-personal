# RC7.1 distribution inventory

The [lock inventory](lock-inventory.tsv) compares each RC7 root and nested npm lock entry with its disposition. A package path can occur in both locks. Deleting the service lock removes its installation path, even when a separately retained root dependency shares a name. The root lock includes build tools and platform alternatives. Exact installed file inventories remain necessary for each platform.

| Component | RC7 acquisition and obligations | RC7.1 disposition and checks |
| --- | --- | --- |
| Morphic adaptation and nested JS packages | Source, Apache-2.0 adaptation notice and separate lock, installed only for optional research | Removed with package, service runner and packaging paths. Historical license and modification notice remain in the immutable RC7 archive. |
| Laya 0.4.6 and checkpoint | Docker build fetched Python dependencies and first start could fetch model weights; RC7 notice identifies Apache-2.0 | Removed Dockerfile, Python integration and lifecycle. Existing external images, volumes, checkpoints and user records stay on the user's system. |
| SearXNG | RC7 compose referenced a separately acquired image; RC7 records AGPL obligations | Removed compose and service config. No SearXNG image is an RC7.1 release asset. Existing distributions retain their own obligations. |
| Wan2.1 / UMT5 / VAE | Engineering recipes and fixtures, no qualified video generation | Keep in Git for engineering; exclude worker sources, fixtures and dedicated recipes from ZIP and standalone tracing. Retain the application's refusal and existing media artifacts. |
| Native image generation | Optional in RC7 | Removed from RC7.1, including component import and dedicated worker notices. Historical receipts and terms remain at the RC7 tag. No user files are removed. |
| Electron multimedia library | Embedded in the pinned Electron runtime | Preserve Chromium notices and the [native source guide](../licensing/notices/native/SOURCES.md). Keep the standard upstream runtime on the source-only RC route. Reassess before Stable or any change to the runtime, codec exposure or distribution channel. |
| Electron, Node, Ollama, models, npm dependencies, bundled parser, fonts, icons | Multiple independent licenses; root MIT covers original SIAAS code. Node runtime license, bundled notices and managed-download attribution are required | Retain source notices, verify offline viewer and actual staged licenses. Keep Electron’s licenses and its Chromium attributions. |

This technical register records package metadata, acquisition boundaries and remaining review. The previous release and its redistribution record remain available at the RC7 tag.

The managed installer omits Next.js’s optional Sharp dependency, including the native libvips packages, before acquisition. The published lock retains the upstream optional metadata and integrity values. The checked-in SVG, PNG, ICO, ICNS and provenance are unchanged. The original conversion recipe remains in Git for maintainers with a separate Sharp 0.35.5 tool environment. It is excluded from the source ZIP. The website has a separate dependency installation.
