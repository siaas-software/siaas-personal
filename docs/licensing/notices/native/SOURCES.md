# Native component sources and replacement

These notes travel in the Personal source tree and in the local server under
`docs/licensing/notices/native`. The adjacent SHA-256 list identifies the
reference texts and component notices. The source ZIP contains no Electron
archive or installed native dependencies. The local build
uses the lockfile's registry URLs and SHA-512 digests. Preserve the installation's
own notices as well as this supplement. An upstream reference alone is not a
corresponding-source offer.

## Electron multimedia

The [Electron 44.12.2 release](https://github.com/electron/electron/releases/tag/v44.12.2)
uses [Chromium 152.0.7977.169](https://github.com/chromium/chromium/blob/152.0.7977.169/DEPS)
and [FFmpeg 2b68d2babae73714846961fb0ee47e3b3d2e39a9](https://chromium.googlesource.com/chromium/third_party/ffmpeg/+/2b68d2babae73714846961fb0ee47e3b3d2e39a9/).
Use the [Electron source](https://github.com/electron/electron/tree/v44.12.2),
[dependency pins](https://github.com/electron/electron/blob/v44.12.2/DEPS),
[five ordered patches](https://github.com/electron/electron/blob/v44.12.2/patches/ffmpeg/.patches),
[release arguments](https://github.com/electron/electron/blob/v44.12.2/build/args/release.gn)
and [shared settings](https://github.com/electron/electron/blob/v44.12.2/build/args/all.gn).
The release configuration enables Chrome branding and proprietary codecs.
The [alternate Chromium build](https://github.com/electron/electron/blob/v44.12.2/build/args/ffmpeg.gn)
is a different library. Keep Electron's LICENSE and LICENSES.chromium.html,
including the ffmpeg entry.

On Linux x64, close the application and work on a disposable copy of the
unpacked runtime. Record the hash of libffmpeg.so beside the executable and
retain a backup outside that directory. Place a trusted ABI-compatible build
at the same filename. Check the ELF dependency and loader path, then verify
the mapped file and required media formats in a fresh test session. Restore
the original and compare its hash. Do not mix builds in an active managed
installation. Other operating systems require their own layout, signature and
installation checks. Never bypass signature or operating system protections.

## Scope of the source distribution

The recipient's installer obtains the pinned runtime and npm packages from their suppliers and assembles the application locally. Keep Electron's own Chromium notices, including its multimedia components. Chromium also lists the WebP image encoder/decoder. Preserve its upstream terms and the supplemental WebP references here.

Do not redistribute the resulting installation as a binary package under this source release procedure. Before conveying native components, establish the applicable source, modification, installation, relinking and codec obligations for the exact builds and destinations. See [FFmpeg licensing](https://ffmpeg.org/legal.html) and the component terms below.

## Reference terms

The GPL-3, LGPL-3, LGPL-2.1 and MPL-1.1 texts are unmodified reference copies
from the build host's common-licenses collection. Consult the supplied component
notices for applicable versions, exceptions and patent terms. Preserve required
modification, installation and debugging rights when supplying modified builds.
