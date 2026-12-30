#!/bin/bash
# Builds TinyASR's WebAssembly into public/tinyasr/. Run it through compose, which pins the
# compiler:
#   podman compose run --rm tinyasr          # rebuild (after changing REVISION)
#   podman compose run --rm tinyasr --check  # rebuild, and compare with the committed files
# The output doesn't depend on the machine: same compiler, same sources, same bytes.
set -euo pipefail
cd "$(dirname "$0")"
OUT=../public/tinyasr

# Apache-2.0 since ded454f (2026-12-29); GPL-3.0 before that, so never go back past it. The speech
# packs in src/ai/speech-packs.ts must be ones this revision reads.
REVISION=c2e03f26442ab2e4b9e14c3919a85eede2f86d84
# Only the code: the repository also holds over a gigabyte of models.
if [ "$(git -C upstream rev-parse HEAD 2>/dev/null)" != "$REVISION" ]; then
  rm -rf upstream
  git init --quiet upstream
  git -C upstream remote add origin https://github.com/dkaraush/tinyasr
  git -C upstream sparse-checkout set --no-cone /src /Cargo.toml /LICENSE
  git -C upstream fetch --quiet --depth 1 --filter=blob:none origin "$REVISION"
  git -C upstream checkout --quiet FETCH_HEAD
fi

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
export CARGO_TARGET_DIR="$WORK/target"

rustup --quiet target add wasm32-unknown-unknown
rustup --quiet component add rust-src

# No build paths in the files.
PATHS="--remap-path-prefix=$CARGO_HOME=/cargo --remap-path-prefix=$PWD=/speqify --remap-path-prefix=$(rustc --print sysroot)=/rust"
wasm() { # <name> <rustflags> [cargo arguments]
  local name=$1 flags=$2
  shift 2
  RUSTFLAGS="$PATHS $flags" cargo build --quiet --locked --release --target wasm32-unknown-unknown "$@"
  cp "$CARGO_TARGET_DIR/wasm32-unknown-unknown/release/speqify_tinyasr.wasm" "$WORK/$name.wasm"
}

# One thread: Firefox, whose extension pages can't share memory between threads, and any browser
# where the threads don't start. The plain one is for browsers without relaxed SIMD.
wasm tinyasr "-C target-feature=+simd128"
wasm tinyasr-relaxed "-C target-feature=+simd128,+relaxed-simd"

# Threads need a standard library built with atomics, which stable Cargo only does when told it may
# (RUSTC_BOOTSTRAP). The page creates the memory, with the same limits (src/ai/speech-engine.ts).
SHARED="-C target-feature=+simd128,+relaxed-simd,+atomics,+bulk-memory,+mutable-globals"
SHARED="$SHARED -C link-arg=--shared-memory -C link-arg=--import-memory"
SHARED="$SHARED -C link-arg=--initial-memory=67108864 -C link-arg=--max-memory=1073741824"
for name in __wasm_init_tls __tls_size __tls_align __stack_pointer; do
  SHARED="$SHARED -C link-arg=--export=$name"
done
RUSTC_BOOTSTRAP=1 wasm tinyasr-threads "$SHARED" -Z build-std=std,panic_abort

if [ "${1:-}" = "--check" ]; then
  for f in "$WORK"/*.wasm; do cmp "$f" "$OUT/$(basename "$f")"; done
  echo "The committed files are what the sources build."
else
  mkdir -p "$OUT"
  install -m 644 "$WORK"/*.wasm upstream/LICENSE "$OUT/"
  ls -l "$OUT"
fi
