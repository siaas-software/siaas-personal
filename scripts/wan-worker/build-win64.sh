#!/usr/bin/env bash
# Cross-build the separate Windows readiness candidate from local source/tool pins.
set -euo pipefail
: "${SD_SOURCE:?}" "${GGML_SOURCE:?}" "${MINGW_BIN:?}" "${SPIRV_SOURCE:?}" "${VULKAN_SOURCE:?}" "${GLSLC:?}" "${BUILD_ROOT:?}"
base=$(cd "$(dirname "$0")" && pwd)
check_source() {
  test "$(git -C "$1" rev-parse HEAD)" = "$2" && test -z "$(git -C "$1" status --porcelain)" ||
    { echo "Unreviewed source tree" >&2; exit 1; }
}
check_source "$SD_SOURCE" 241518b35decc6e7042037c1e224142f7c42aee3
check_source "$GGML_SOURCE" 4bf5f6000653b7881d00963cd6ddb665ccd62a8d
check_source "$SPIRV_SOURCE" 09913f088a1197aba4aefd300a876b2ebbaa3391
check_source "$VULKAN_SOURCE" 952f776f6573aafbb62ea717d871cd1d6816c387
mkdir "$BUILD_ROOT"
cd "$BUILD_ROOT"
git clone -q --local "$SD_SOURCE" source
git clone -q --local "$GGML_SOURCE" source/ggml
python3 "$base/prepare.py" "$SD_SOURCE" "$GGML_SOURCE" overlay
cp -r overlay/. source/
cp "$base/readiness.hpp" source/examples/cli/
python3 - <<'PY'
from pathlib import Path
p=Path("source/examples/cli/main.cpp")
s=p.read_text()
entry="int main(int argc, const char* argv[]) {"
assert s.count(entry)==1
p.write_text(s.replace(entry,'#include "readiness.hpp"\n'+entry+'\n    return wan_readiness(argc, argv);'))
PY
export SOURCE_DATE_EPOCH=1780000000
cmake -S "$SPIRV_SOURCE" -B spirv-build -DCMAKE_INSTALL_PREFIX="$PWD/spirv" >/dev/null
cmake --install spirv-build >/dev/null
printf 'LIBRARY vulkan-1.dll\nEXPORTS\nvkGetInstanceProcAddr\nvkGetDeviceProcAddr\nvkGetPhysicalDeviceFeatures2\nvkCmdCopyBuffer\n' >vulkan.def
"$MINGW_BIN/llvm-dlltool" -m i386:x86-64 -d vulkan.def -l libvulkan-1.a
cmake -S source -B build -G 'Unix Makefiles' -DCMAKE_SYSTEM_NAME=Windows -DCMAKE_SYSTEM_PROCESSOR=x86_64 \
  -DCMAKE_BUILD_TYPE=Release -DCMAKE_C_COMPILER="$MINGW_BIN/x86_64-w64-mingw32-clang" \
  -DCMAKE_CXX_COMPILER="$MINGW_BIN/x86_64-w64-mingw32-clang++" -DCMAKE_RC_COMPILER="$MINGW_BIN/x86_64-w64-mingw32-windres" \
  -DCMAKE_CXX_FLAGS="-I$SPIRV_SOURCE/include -I$VULKAN_SOURCE/include -ffile-prefix-map=$PWD=." \
  -DCMAKE_C_FLAGS="-ffile-prefix-map=$PWD=." -DCMAKE_EXE_LINKER_FLAGS="-static -Wl,--no-insert-timestamp" \
  -DCMAKE_PREFIX_PATH="$PWD/spirv" -DSD_VULKAN=ON -DSD_WEBP=OFF -DSD_WEBM=OFF -DGGML_NATIVE=OFF \
  -DGGML_OPENMP=OFF -DGGML_BACKEND_DL=OFF -DGGML_RPC=OFF -DVulkan_INCLUDE_DIR="$VULKAN_SOURCE/include" \
  -DVulkan_LIBRARY="$PWD/libvulkan-1.a" -DVulkan_GLSLC_EXECUTABLE="$GLSLC"
cmake --build build --target sd-cli --parallel 3
