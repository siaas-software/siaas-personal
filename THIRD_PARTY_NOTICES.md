# Third-party notices

Original SIAAS Personal code is licensed under the [MIT License](LICENSE).
Third-party software, dependencies and model weights retain their own licenses;
the root MIT license does not replace those terms.

- **Ollama model weights:** their respective authors' terms remain applicable.
- **Node.js, Electron, Ollama and package dependencies:** preserve the notices
  provided with their distributions. Desktop packaging includes the official
  Node.js license with the private runtime and retains generated legal comments.

This is a record of the main bundled and optional components, not a replacement
for their license texts or a complete dependency audit.

The independent SIAAS Personal project is not sponsored, endorsed or officially
affiliated with these upstream projects.

Historical RC7 service attributions remain available with the [immutable release source](https://github.com/siaas-software/siaas-personal/tree/v1.1.0-rc.7/services).

See the dated [license verification record](docs/license-verification.md) for
exact revisions, artifact hashes, inspected sources and remaining uncertainty.
Later upstream license changes do not retroactively determine these versions.

## Dependency, font and asset inventory (24 October 2026)

See the [dated audit](docs/licensing/audit-2026-10-24.md),
[application lock inventory](docs/licensing/dependency-inventory.json) and
[historical RC7 Morphic inventory](docs/licensing/morphic-dependency-inventory.json).
These include development tools and platform alternatives; they are not a bill
of materials for every final executable.

DM Sans and Manrope use OFL-1.1; their exact copyright/license texts are retained
in `docs/licensing/notices/`. Lucide 1.49.0 includes ISC and Feather MIT attribution;
both are retained there. AI model weights retain their own terms.

The dated audit flags transitive package provenance and artifact-specific redistribution checks. The application MIT
license neither resolves those findings nor grants rights to third-party assets.

## Structured Data Analysis dependencies

ExcelJS 4.4.0, Papa Parse 5.5.3, Decimal.js 10.6.0 and Yauzl 3.4.0
are used under their MIT licenses. Source installations retain npm package
license files. Desktop builds bundle the parser worker with legal comments and
copy original LICENSE/LICENCE/NOTICE/COPYING files of its bundled dependencies
into `scripts/structured-licenses` beside the standalone server. Other bundled
packages retain their own license terms.

## Release-readiness follow-up (25 October 2026)

See [security and parser distribution](docs/security-readiness-2026-10-25.md) and
[the coordinated release checklist](docs/release-readiness-1.1.0.md). The compiled
parser excludes unused buffers/chainsaw streaming dependencies; the full lockfile
still declares them. This does not grant missing upstream permissions.

## RC7 MCP and procedural Skills

The standalone desktop server includes the original license texts for
@modelcontextprotocol/sdk 1.32.2, remark-parse 11.0.0 and unified 11.0.5
under its licenses directory. All three use MIT. JSZip 3.10.2 is used under
its MIT option. Its original dual-license text accompanies the parser under
scripts/structured-licenses/node_modules_jszip/LICENSE.markdown.

## RC7.1 distribution

[Native sources and replacement instructions](docs/licensing/notices/native/SOURCES.md)
accompany this source and the local desktop server. The same directory contains
WebP references and license texts. Electron includes its own FFmpeg
library. Its third-party terms are in LICENSES.chromium.html.

The build modifies the two Next.js 16.4.6 download-swc.js modules under
dist/lib and dist/esm/lib to refuse compiler downloads. It uses the pinned
platform binary instead. The original Next.js MIT notices are retained.

The desktop server retains the original LICENSE files supplied under Next.js
`dist/compiled` in `licenses/next-compiled`, including nested packages.
This set also covers components that Next.js can inline during compilation.
The presence of a license does not indicate that its component runs in the app.

The desktop build copies upstream notices beside traced packages. The server’s licenses directory also carries notices from installed production dependencies that the bundler can inline. The bundled Ollama installer helper carries its tar notice in helpers/tar-LICENSE.md. The Electron distribution includes LICENSE.electron.txt and LICENSES.chromium.html on Linux. The private Node runtime has its own LICENSE.

See the [RC7.1 component register](docs/rc7.1/licensing.md) for the retained desktop components.

## Fluent UI React v9 and styling dependencies

The desktop UI uses Microsoft Fluent UI React Components 9.75.3 and Griffel
React 1.7.8 (MIT). Installed upstream license texts accompany the desktop
server, including notices for JavaScript incorporated into Next.js chunks.
The application keeps its existing local fonts and Lucide icons. The Fluent UI dependency graph also includes Fluent System Icons.
Tabster 8.9.0 uses tslib 2.9.1 (0BSD).

Four UI packages omit the license file from their npm archives.
The following original notices are included under `docs/licensing/notices/`.

| Package and version | Included notice | Upstream source |
| --- | --- | --- |
| @fluentui/react-icons 2.0.348 | fluent-system-icons-2.0.348-LICENSE | [Microsoft Fluent System Icons](https://github.com/microsoft/fluentui-system-icons/blob/953b27cf2619d09f10a700ab48f11f423140e1aa/LICENSE) |
| embla-carousel, embla-carousel-autoplay and embla-carousel-fade 8.6.0 | embla-carousel-8.6.0-LICENSE | [Embla Carousel](https://github.com/davidjerleke/embla-carousel/blob/0fe65834136f1aa35e4c1a4a477e5ccb4bb5ee54/LICENSE) |

## RC9 inbound MCP engineering branch

The inbound adapter uses @modelcontextprotocol/server and
@modelcontextprotocol/core 2.6.0 and @opentelemetry/api 1.9.1 under
Apache-2.0. The proof verifier uses jose 6.2.18 under MIT. The separate
@modelcontextprotocol/client 2.6.0 reference client is an Apache-2.0
development dependency. Preserve the upstream license files with the
standalone runtime. The outgoing client retains its existing SDK.

## @cfworker/json-schema 4.1.1

Upstream https://github.com/cfworker/cfworker/blob/5409fdc2bd144f68e8b28c61c71fcb16600000a6/LICENSE.md

MIT License

Copyright (c) 2020 Jeremy Danyow

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## js-tiktoken 1.0.21

Upstream https://github.com/dqbd/tiktoken/blob/4c8b748e07992c00386f3180af5c574b27b65139/LICENSE

MIT License

Copyright (c) 2022 OpenAI, Shantanu Jain

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## RC9.5 Linux source candidate

The locally assembled server carries the Next.js MIT notice for Next.js and
@next/env in node_modules/next/license.md. The React MIT notice in
node_modules/react/LICENSE covers React and its client-only and server-only
markers. The structured parser retains the original isarray README and saxes
notice. See docs/licensing/notices/README.md. Keep the Electron and Chromium
notices beside the local executable and the Node license beside the private
runtime. This source distribution does not grant permission to redistribute
a locally assembled binary. Review docs/licensing/notices/native/SOURCES.md.
