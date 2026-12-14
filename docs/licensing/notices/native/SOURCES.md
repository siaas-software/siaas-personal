# Native component sources and replacement

These notes travel in the Personal source tree and in the local server under
`docs/licensing/notices/native`. The adjacent SHA-256 list identifies the
reference texts and supplier inventory. The source ZIP contains no Electron
archive, native npm installation, optional backend or weights. The local build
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
including the ffmpeg entry. The separate host ffmpeg and ffprobe programs
remain subject to the terms of their own builds.

On Linux x64, close the application and work on a disposable copy of the
unpacked runtime. Record the hash of libffmpeg.so beside the executable and
retain a backup outside that directory. Place a trusted ABI-compatible build
at the same filename. Check the ELF dependency and loader path, then verify
the mapped file and required media formats in a fresh test session. Restore
the original and compare its hash. Do not mix builds in an active managed
installation. Other operating systems require their own layout, signature and
installation checks. Never bypass signature or operating system protections.

## Sharp, libvips and built-in components

[Sharp 0.35.5](https://github.com/lovell/sharp/tree/51a990faa26ade5586a4934ac9673c98d8893326)
uses [sharp-libvips 1.3.4](https://github.com/lovell/sharp-libvips/tree/ebb95f8add54eee8bed840e3fb587e4cbec857d7)
and [libvips 8.18.7](https://github.com/libvips/libvips/tree/24ad4d042940e6bf99a68871ba886ca8847c9c82).
The adjacent vendor versions and third-party notice identify the components
and terms. Compare the actual package README, versions.json, binding LICENSE,
native imports and file hashes for each target, including inactive files.
The [POSIX recipe](https://github.com/lovell/sharp-libvips/blob/ebb95f8add54eee8bed840e3fb587e4cbec857d7/build/posix.sh)
contains component URLs, patches and static build options. The
[Windows recipe](https://github.com/lovell/sharp-libvips/blob/ebb95f8add54eee8bed840e3fb587e4cbec857d7/build/win.sh)
uses [vips-dev web static inputs](https://github.com/libvips/build-win64-mxe/releases/tag/v8.18.7).
Retain build inputs including fetched patches and the exact texts supplied
at build time. Some recipe URLs point to mutable branches.

For Linux x64 use a separate copy of the server tree. The binding lives under
node_modules/@img/sharp-linux-x64/lib. Back up the sibling
sharp-libvips-linux-x64/lib/libvips-cpp.so.8.18.7 outside the tree. Rebuild
the shared object with compatible ABI and dependencies, including any modified
static components, then put it at that same path. Load the binding with the
matching private Node, check the mapped path, libvips version and a sample
operation. Restore and verify the original. Keep linuxmusl-x64 separate.
Do not infer that individual statically linked components can be swapped
as shared libraries. Windows packages carry two DLLs in the binding package.
Use matching architecture and the supplier's complete build for those files.
For macOS, check the target dylib install names, signing and entitlements.

## Optional user-selected components

The independent [backend release](https://github.com/leejet/stable-diffusion.cpp/releases/tag/master-901-241518b)
has [build instructions and pinned submodules](https://github.com/leejet/stable-diffusion.cpp/tree/241518b35decc6e7042037c1e224142f7c42aee3).
The adjacent files preserve the original engine and
[ggml](https://github.com/leejet/ggml/tree/4bf5f6000653b7881d00963cd6ddb665ccd62a8d)
MIT notices, plus separate license, authors and patent files for
[libwebp including SharpYUV and WebPMux](https://github.com/webmproject/libwebp/tree/0c9546f7efc61eac7f79ae115c3f99c91c21c443)
and [libwebm](https://github.com/webmproject/libwebm/tree/5bf12267eea773a32fcf4949de52b0add158a8d5).
System libraries, OpenMP, C++ runtimes and GPU drivers have independent suppliers.

Before selecting weights, consult the [SDXS Q8_0 conversion](https://huggingface.co/concedo/sdxs-512-tinySDdistilled-GGUF/tree/3144d898d61492f8382ffcabec055733fc5b2a0e),
[reported source](https://huggingface.co/akleine/sdxs-512/tree/17ef024d73ebee1db9b0643f9c90454dae6c5772)
and [base model](https://huggingface.co/IDKiro/sdxs-512-dreamshaper/tree/76f720262bb051da75666b22c902a78c8e16c763).
Their metadata alone does not establish historical derivative terms for
DreamShaper or TAESD. No model permission is granted by this supplement.

## Reference terms

The GPL-3, LGPL-3, LGPL-2.1 and MPL-1.1 texts are unmodified reference copies
from the build host's common-licenses collection. Consult the supplied component
notices for applicable versions, exceptions and patent terms. Preserve required
modification, installation and debugging rights when supplying modified builds.
