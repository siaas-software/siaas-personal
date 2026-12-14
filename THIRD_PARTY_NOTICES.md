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
both are retained there. Sharp/libvips native distributions carry additional
LGPL and component-specific obligations. AI model weights retain their own terms.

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
the Sharp vendor inventory, optional backend and ggml notices, WebP and WebM
license and patent texts, and reference terms. Electron includes a separate
FFmpeg library. Its third-party terms are in LICENSES.chromium.html.

The build modifies the two Next.js 16.4.6 download-swc.js modules under
dist/lib and dist/esm/lib to refuse compiler downloads. It uses the pinned
platform binary instead. The original Next.js MIT notices are retained.

The desktop server retains the original LICENSE files supplied under Next.js
`dist/compiled` in `licenses/next-compiled`, including nested packages.
This set also covers components that Next.js can inline during compilation.
The presence of a license does not indicate that its component runs in the app.

The desktop build copies upstream notices beside traced packages. The server’s licenses directory also carries notices from installed production dependencies that the bundler can inline. The bundled Ollama installer helper carries its tar notice in helpers/tar-LICENSE.md. The platform-specific libvips package provides a component list and versions. See its README and versions.json under the packaged server's node_modules/@img directory. The Electron distribution includes LICENSE.electron.txt and LICENSES.chromium.html on Linux. The private Node runtime has its own LICENSE.

SDXS model weights and the stable-diffusion.cpp executable are acquired separately. The application does not relicense these components. FFmpeg and ffprobe used for deterministic media operations are system executables. The license of an FFmpeg build depends on its configuration. The application team must review the specific artifact and applicable terms before redistribution. See the [RC7.1 component register](docs/rc7.1/licensing.md).

## Fluent UI React v9 and styling dependencies

The desktop UI uses Microsoft Fluent UI React Components 9.75.3 and Griffel
React 1.7.8 (MIT). Installed upstream license texts accompany the desktop
server, including notices for JavaScript incorporated into Next.js chunks.
The application keeps its existing local fonts and Lucide icons. The Fluent UI dependency graph also includes Fluent System Icons.
Tabster 8.9.0 uses tslib 2.9.1 (0BSD).

Four installed MIT packages omit the license file from their npm archives.
The following original notices are included under `docs/licensing/notices/`.

| Package and version | Included notice | Upstream source |
| --- | --- | --- |
| @fluentui/react-icons 2.0.348 | fluent-system-icons-2.0.348-LICENSE | [Microsoft Fluent System Icons](https://github.com/microsoft/fluentui-system-icons/blob/953b27cf2619d09f10a700ab48f11f423140e1aa/LICENSE) |
| embla-carousel, embla-carousel-autoplay and embla-carousel-fade 8.6.0 | embla-carousel-8.6.0-LICENSE | [Embla Carousel](https://github.com/davidjerleke/embla-carousel/blob/0fe65834136f1aa35e4c1a4a477e5ccb4bb5ee54/LICENSE) |
