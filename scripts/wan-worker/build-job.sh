#!/usr/bin/env bash
# Build the Windows fixture controller with only the existing Job Object implementation.
set -euo pipefail
test "$#" -eq 2 || { echo "Usage: build-job.sh candidate.exe output-directory" >&2; exit 1; }
goexe=$(command -v go)
[[ "$("$goexe" version)" == "go version go1.25.6 "* ]] || { echo "Go 1.25.6 required" >&2; exit 1; }
base=$(cd "$(dirname "$0")" && pwd)
sha=$(sha256sum "$1" | cut -d' ' -f1)
mkdir -p "$2"
out=$(cd "$2" && pwd)
src=$(mktemp -d)
trap 'rm -rf "$src"' EXIT
cp "$base/../windows-media-worker/"{go.mod,job_windows.go} "$base/windows/main_windows.go" "$src/"
(cd "$src" && GOENV=off GOWORK=off GOTOOLCHAIN=local GOFLAGS= GOOS=windows GOARCH=amd64 GOAMD64=v1 CGO_ENABLED=0 \
 "$goexe" build -trimpath -buildvcs=false -ldflags "-s -w -buildid= -X main.candidateSHA=$sha" -o "$out/wan-fixture-job.exe" .)
