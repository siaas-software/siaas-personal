# Independent review of RC7 installer correction

**HOLD.** A separate read-only reviewer examined Personal PR #56 at bfc36651314fbe5a8e9d5ea3c2648c03865150e0. The installed Linux runtime selected by current.json independently identifies Node 24.22.0, npm 11.19.1, pacote 21.5.1 and tar 7.5.22. All 22 lockfile tar advisory ranges and one further advisory from the Next inventory match this third tar implementation (23 npm tar range matches). The review used source, lock data and existing executable receipts. No hostile archive or vulnerability reproduction was needed.

The managed Next fallback is blocked before cache access, network access or extraction. Both downloader module bodies are authenticated before replacement and the actual Linux server inventory confirms the exclusion. The corrected manager excludes dependency install hooks and its configured builder skips node-gyp rebuilding. Historical managers retain their own npm arguments. The lockfile and vendored inventory remain as previously recorded.

**Additional installation exposure.** In npm’s bundled pacote/lib/fetcher.js, tarballStream selects a cache or resolved stream (lines 292–335), extract passes it to #extract (line 360), and the stream is piped into tar.x (lines 384–405). The filter rejects Link and SymbolicLink entries (lines 427–431). In bundled ssri/lib/index.js, write passes chunks downstream as it updates the digest; end finalizes the check (lines 85–125). Lock integrity and rollback protect against activation of an invalid installation. Neither prevents the parser from consuming unauthenticated chunks. The concern applies during ordinary managed source installation, including upgrades that build dependencies. Application workbook inputs have no identified route to this npm operation.

The installed ASAR inventory and brace-directory test constrain the glob assessment to the measured path. All original Next downloader dispositions remain valid for the corrected managed route. Platform deferrals keep their separate acceptance scope.

| Advisory | Additional reviewed disposition |
| --- | --- |
| [GHSA-c6wh-w8c3-cv3g](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g) | Bounded workbook reader has no ignore argument. Corrected Linux archive inventory passed in a brace-containing directory. Windows native receipt deferred. |
| [GHSA-25mm-r35j-6hgm](https://github.com/advisories/GHSA-25mm-r35j-6hgm) | Pacote uses asynchronous extraction. The synchronous-operation prerequisite is excluded. |
| [GHSA-mhqm-9wj8-w7r4](https://github.com/advisories/GHSA-mhqm-9wj8-w7r4) | Pacote filters link entries before file creation. The link-creation prerequisite is excluded on this extraction path. |
| [GHSA-jmj2-9c5q-vw73](https://github.com/advisories/GHSA-jmj2-9c5q-vw73) | Pacote filters link entries before file creation. The link-creation prerequisite is excluded on this extraction path. |
| [GHSA-hqgx-p3r3-2cfg](https://github.com/advisories/GHSA-hqgx-p3r3-2cfg) | Pacote filters link entries before file creation. The link-creation prerequisite is excluded on this extraction path. |
| [GHSA-gvrf-jx37-rjv5](https://github.com/advisories/GHSA-gvrf-jx37-rjv5) | Pacote filters link entries before file creation. The link-creation prerequisite is excluded on this extraction path. |
| [GHSA-6wwr-g865-f46r](https://github.com/advisories/GHSA-6wwr-g865-f46r) | Pacote filters link entries before file creation. The link-creation prerequisite is excluded on this extraction path. |
| [GHSA-4pf9-5fpx-xmr6](https://github.com/advisories/GHSA-4pf9-5fpx-xmr6) | Pacote filters link entries before file creation. The link-creation prerequisite is excluded on this extraction path. |
| [GHSA-3wwj-8j6r-q339](https://github.com/advisories/GHSA-3wwj-8j6r-q339) | Pacote filters link entries before file creation. The link-creation prerequisite is excluded on this extraction path. |
| [GHSA-98v3-7xjr-fg83](https://github.com/advisories/GHSA-98v3-7xjr-fg83) | Direct link entries are filtered. Conditional exposure remains in asynchronous reservations for malformed metadata on accepted entries. |
| [GHSA-wpwg-r92p-fjjh](https://github.com/advisories/GHSA-wpwg-r92p-fjjh) | Parser or metadata processing precedes full archive authentication. Its prerequisites have not been excluded. |
| [GHSA-rgjp-p5j7-w36x](https://github.com/advisories/GHSA-rgjp-p5j7-w36x) | Parser or metadata processing precedes full archive authentication. Its prerequisites have not been excluded. |
| [GHSA-qv2w-fc3h-pm27](https://github.com/advisories/GHSA-qv2w-fc3h-pm27) | Parser or metadata processing precedes full archive authentication. Its prerequisites have not been excluded. |
| [GHSA-p96f-8xj2-g85p](https://github.com/advisories/GHSA-p96f-8xj2-g85p) | Parser or metadata processing precedes full archive authentication. Its prerequisites have not been excluded. |
| [GHSA-mpg7-vg3p-wc3m](https://github.com/advisories/GHSA-mpg7-vg3p-wc3m) | PAX processing precedes full authentication. The corrected manager disables dependency postinstall; historical managers retain their own flags. |
| [GHSA-ffhw-4r4q-5cwv](https://github.com/advisories/GHSA-ffhw-4r4q-5cwv) | Parser or metadata processing precedes full archive authentication. Its prerequisites have not been excluded. |
| [GHSA-7c32-79xj-j3jp](https://github.com/advisories/GHSA-7c32-79xj-j3jp) | Asynchronous path reservation can consume resources before complete authentication. Conditional exposure remains. |
| [GHSA-72fp-85cc-g945](https://github.com/advisories/GHSA-72fp-85cc-g945) | The private Node runtime provides zstd. The missing-zstd prerequisite is excluded. |
| [GHSA-xm6h-2993-3ch9](https://github.com/advisories/GHSA-xm6h-2993-3ch9) | Direct link entries are filtered. Conditional exposure remains in asynchronous reservations for malformed metadata on accepted entries. |
| [GHSA-9hmx-4f52-v64x](https://github.com/advisories/GHSA-9hmx-4f52-v64x) | Decompression and buffering precede complete authentication. Resource-exhaustion exposure remains. |
| [GHSA-9239-v992-p74f](https://github.com/advisories/GHSA-9239-v992-p74f) | Decompression and buffering precede complete authentication. Resource-exhaustion exposure remains. |
| [GHSA-5qxq-cgm8-6j7r](https://github.com/advisories/GHSA-5qxq-cgm8-6j7r) | Direct link entries are filtered. Conditional exposure remains in asynchronous reservations for malformed metadata on accepted entries. |
| [GHSA-343g-5v7x-x325](https://github.com/advisories/GHSA-343g-5v7x-x325) | Direct link entries are filtered. Conditional exposure remains in asynchronous reservations for malformed metadata on accepted entries. |
| [GHSA-vmf3-w455-68vh](https://github.com/advisories/GHSA-vmf3-w455-68vh) | Vendored-only range in the existing register. The managed Next downloader throws before archive I/O. |
| [GHSA-w8wr-v893-vjvp](https://github.com/advisories/GHSA-w8wr-v893-vjvp) | Vendored-only range in the existing register. The managed Next downloader throws before archive I/O. |
| [GHSA-23hp-3jrh-7fpw](https://github.com/advisories/GHSA-23hp-3jrh-7fpw) | Vendored-only range in the existing register. The managed Next downloader throws before archive I/O. |
| [GHSA-8x88-c5mf-7j5w](https://github.com/advisories/GHSA-8x88-c5mf-7j5w) | Vendored-only range in the existing register. The managed Next downloader throws before archive I/O. |
| [GHSA-gvwx-54wh-qm9j](https://github.com/advisories/GHSA-gvwx-54wh-qm9j) | Vendored-only range in the existing register. The managed Next downloader throws before archive I/O. |
| [GHSA-r292-9mhp-454m](https://github.com/advisories/GHSA-r292-9mhp-454m) | Vendored-only range in the existing register. The managed Next downloader throws before archive I/O. |
| [GHSA-ph3c-p786-j4rp](https://github.com/advisories/GHSA-ph3c-p786-j4rp) | Both Next 7.5.11 and npm tar 7.5.22 match. Next acquisition is blocked. Pacote processes PAX metadata before complete authentication; repacking is outside this call. |

**Requested disposition.** Prefer complete lock-digest verification of every package archive before extraction, including cache hits, with private verified inputs and no network fallback during installation. A compatible runtime or package manager with a verified corrected parser is also eligible for review. Otherwise RC7 needs an explicit maintainer decision accepting this identified pre-authentication parsing exposure on end-user install and upgrade hosts. No risk was accepted by the reviewer.
