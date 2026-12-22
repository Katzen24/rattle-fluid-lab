#!/usr/bin/env bash
set -euo pipefail

if [ $# -lt 1 ] || [ $# -gt 3 ]; then
  echo "usage: engine/build.sh PATH/TO/rattle/rattle [OUTPUT] [COMPILER]" >&2
  exit 2
fi

toolchain=$(realpath "$1")
here=$(dirname "$(realpath "$0")")
output=$(realpath -m "${2:-$here/../bin/fluidlab}")
compiler=$(realpath "${3:-$toolchain/build/rattle}")
library=$toolchain/library
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$(dirname "$output")"

"$compiler" build --unproved -O3 --crate-name fluidlab --output "$work/fluidlab" \
  --library-crates core,os,access,heap,global,alloc,std \
  "core=$library/core/src/lib.rt" \
  "os=$library/os/src/lib.rt,core" \
  "access=$library/access/src/lib.rt,core,os" \
  "global=$library/global/src/lib.rt,core" \
  "alloc=$library/alloc/src/lib.rt,core,global" \
  "heap=$library/heap/src/lib.rt,core,access,os" \
  "std=$library/std/src/lib.rt,core,access,alloc,global,heap,os" \
  "fluidlab=$here/src/main.rt,core,std"
install -m 755 "$work/fluidlab" "$output"
sha256sum "$output"
