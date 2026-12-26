#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ "${SIAAS_RELEASE_TAG:-}" == v1.1.0-rc.9.1 ]] || { echo 'Set SIAAS_RELEASE_TAG to v1.1.0-rc.9.1.' >&2; exit 1; }
fail() { printf 'SIAAS: %s\n' "$*" >&2; exit 1; }
for tool in curl tar unzip; do command -v "$tool" >/dev/null || fail "Install $tool using your operating system package manager, then retry."; done
if command -v sha256sum >/dev/null; then hash() { sha256sum "$1" | cut -d ' ' -f1; }; elif command -v shasum >/dev/null; then hash() { shasum -a 256 "$1" | cut -d ' ' -f1; }; else fail 'SHA-256 verification requires sha256sum or shasum.'; fi
[[ "$(uname -s)" == Linux && "$(uname -m)" == x86_64 ]] || fail 'RC9.1 Bash requires Linux x64.'
# Read the fixed OS identity as data; never source os-release or accept an override.
awk -F= '
  $1 == "ID" { ids++; id=$2; if (NF != 2) bad=1 }
  $1 == "VERSION_ID" { versions++; version=$2; if (NF != 2) bad=1 }
  END {
    if (bad || ids != 1 || versions != 1 ||
        (id != "ubuntu" && id != "\"ubuntu\"") ||
        (version != "22.04" && version != "\"22.04\"")) exit 1
  }
' /etc/os-release || fail 'RC9.1 Linux desktop requires Ubuntu 22.04 x64 with a working Chromium sandbox.'
platform=linux
arch=x64
[[ "$SIAAS_RELEASE_TAG" == v1.1.0-rc.9.1 && -z "${SIAAS_INSTALL_DIR:-}" && -z "${SIAAS_DATA_DIR:-}" ]] || fail 'Use the matching RC9.1 installer without path overrides.'
install_root="$HOME/.siaas-personal-1.1.0-rc.9.1"
if [[ $# == 1 && $1 == --choose-instance ]]; then
  printf '%s' 'Instance / Istanza [1 Primary / Principale, 2 Secondary / Secondaria]: ' >/dev/tty
  read -r choice </dev/tty || fail 'Cancelled.'
  case "$choice" in
    1) set -- --instance primary ;;
    2) set -- --instance secondary ;;
    *) fail 'Cancelled.' ;;
  esac
fi
if (( $# )); then
  [[ $# == 2 && $1 == --instance ]] || fail 'Expected --instance primary or secondary.'
  case "$2" in
    primary) ;;
    secondary) install_root+="-secondary" ;;
    *) fail 'Unknown instance.' ;;
  esac
fi
[[ "$HOME" == "$(getent passwd "$(id -u)" | cut -d: -f6)" ]] || fail 'Use the original account home.'
[[ "$(cd "$HOME" && pwd -P)" == "$HOME" && ! -L "$install_root" && ! -L "$install_root/.downloads" && ( ! -e "$install_root" || -f "$install_root/.install.json" ) ]] || fail 'Unrecognized or linked RC9.1 root. Preserve existing files.'
case "$install_root" in /*) ;; *) fail 'SIAAS_INSTALL_DIR must be an absolute path.';; esac
stage="$(mktemp -d)"; trap 'rm -rf "$stage"' EXIT
get() { curl --fail --show-error --silent --location --proto '=https' --proto-redir '=https' --tlsv1.2 --max-redirs 5 --connect-timeout 20 --max-time 180 "$1" -o "$2"; }
archive() {
  local file="$install_root/.downloads/${2##*/}"
  if [[ -e "$file" || -L "$file" ]]; then
    [[ -f "$file" && ! -L "$file" && "$(hash "$file")" == "$3" ]] || fail 'Unsafe or corrupt cached archive. Preserve the installation for review.'
    cp -- "$file" "$2"
  else
    get "$1" "$2"
  fi
}
printf 'Checking the explicitly selected SIAAS Personal release candidate…\n'
get "https://github.com/siaas-software/siaas-personal/releases/download/$SIAAS_RELEASE_TAG/rc-manifests.tsv" "$stage/all.tsv"
awk -F '\t' '
  NF != 11 || $2 != "x64" || ($1 != "win32" && $1 != "linux") || seen[$1]++ {exit 1}
  $1 == "linux" {sub(/^[^\t]*\t[^\t]*\t/, ""); print}
  END {if (NR != 2 || !seen["linux"] || !seen["win32"]) exit 1}
' "$stage/all.tsv" > "$stage/manifest.tsv" || fail 'Invalid RC9.1 platform list.'
[[ "$(wc -l < "$stage/manifest.tsv" | tr -d ' ')" == 1 ]] || fail 'No downloadable public release is available, or the network is unavailable. Verify the requested prerelease tag and retry.'
IFS=$'\t' read -r version name size source_hash source_url node_version node_name node_hash node_url < "$stage/manifest.tsv" || fail 'Invalid download manifest.'
semver='^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$'
[[ "v$version" == "$SIAAS_RELEASE_TAG" && "$node_version" =~ $semver && "$node_version" == 24.24.0 ]] || fail 'Invalid release/runtime version.'
[[ "$source_hash" =~ ^[a-f0-9]{64}$ && "$node_hash" =~ ^[a-f0-9]{64}$ && "$size" =~ ^[1-9][0-9]{0,8}$ ]] || fail 'Invalid integrity metadata.'
[[ "$name" == "SIAAS-Personal-$version-source.zip" && "$source_url" == "https://github.com/siaas-software/siaas-personal/releases/download/v$version/$name" ]] || fail 'Untrusted application download URL.'
[[ "$node_name" == "node-v$node_version-$platform-$arch.tar.gz" && "$node_url" == "https://nodejs.org/dist/v$node_version/$node_name" ]] || fail 'Untrusted runtime download URL.'
printf 'Downloading and verifying application source and Node.js %s…\n' "$node_version"
archive "$source_url" "$stage/source.zip" "$source_hash" || fail 'Application download failed. Check the network and retry.'
[[ "$(hash "$stage/source.zip")" == "$source_hash" && "$(wc -c < "$stage/source.zip" | tr -d ' ')" == "$size" ]] || fail 'Application archive integrity verification failed.'
archive "$node_url" "$stage/node.tar.gz" "$node_hash" || fail 'Runtime download failed.'
get "https://nodejs.org/dist/v$node_version/SHASUMS256.txt" "$stage/checksums" || fail 'Official runtime checksums are unavailable.'
official_hash="$(awk -v name="$node_name" '$2 == name { print $1 }' "$stage/checksums")"
[[ "$official_hash" == "$node_hash" && "$(hash "$stage/node.tar.gz")" == "$node_hash" ]] || fail 'Runtime integrity verification failed.'
tar --no-same-owner -xzf "$stage/node.tar.gz" -C "$stage"
extracted="$stage/${node_name%.tar.gz}"
[[ "$(env -u NODE_OPTIONS -u NODE_PATH "$extracted/bin/node" --version)" == "v$node_version" ]] || fail 'The runtime is incompatible with this computer.'
runtime="$extracted"
node="$runtime/bin/node"
unzip -q "$stage/source.zip" -d "$stage/source"
export SIAAS_INSTALL_DIR="$install_root"
env -u NODE_OPTIONS -u NODE_PATH "$node" --input-type=module - "$stage" "$runtime" "$version" "$platform" "$arch" "$name" "$size" "$source_hash" "$source_url" "$node_version" "$node_name" "$node_hash" "$node_url" <<'JS'
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
const [stage,folder,version,platform,arch,name,size,sha256,downloadUrl,nv,nn,nh,nu]=process.argv.slice(2);
writeFileSync(join(stage,'manifest.json'),JSON.stringify({schemaVersion:1,version,platform,arch,name,size:Number(size),sha256,downloadUrl,runtime:{version:nv,name:nn,sha256:nh,url:nu}}));
JS
env -u NODE_OPTIONS -u NODE_PATH "$node" "$stage/source/scripts/source-manager.mjs" install --prepared "$stage" --manifest "$stage/manifest.json"
