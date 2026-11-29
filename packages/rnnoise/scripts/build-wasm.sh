#!/bin/sh
# Builds wasm/rnnoise.wasm from the RNNoise release, with Emscripten in Docker.
#
# The output is a standalone module with no JavaScript glue: any runtime with
# WebAssembly SIMD instantiates it (Node 18+, Bun, Deno, browsers). The AVX2
# code paths of RNNoise compile to WebAssembly SIMD, since its plain C path
# does not build in this release.
set -eu

RNNOISE_VERSION=0.2
RNNOISE_SHA256=90fce4b00b9ff24c08dbfe31b82ffd43bae383d85c5535676d28b0a2b11c0d37
EMSDK_IMAGE=emscripten/emsdk:4.0.10

cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

curl -sSL -o "$work/rnnoise.tar.gz" \
  "https://github.com/xiph/rnnoise/releases/download/v$RNNOISE_VERSION/rnnoise-$RNNOISE_VERSION.tar.gz"
echo "$RNNOISE_SHA256  $work/rnnoise.tar.gz" | shasum -a 256 -c -
tar xzf "$work/rnnoise.tar.gz" -C "$work"
src="$work/rnnoise-$RNNOISE_VERSION"

docker run --rm --platform linux/amd64 -v "$src:/src" -w /src "$EMSDK_IMAGE" \
  emcc -O3 -msimd128 -mavx2 -flto \
  -DNDEBUG -DDISABLE_DEBUG_FLOAT -DRNNOISE_BUILD -Iinclude -Isrc \
  src/denoise.c src/rnn.c src/pitch.c src/kiss_fft.c src/celt_lpc.c \
  src/nnet.c src/nnet_default.c src/parse_lpcnet_weights.c \
  src/rnnoise_data.c src/rnnoise_tables.c \
  -sSTANDALONE_WASM -sFILESYSTEM=0 -sALLOW_MEMORY_GROWTH=1 \
  -sINITIAL_MEMORY=4MB -sSTACK_SIZE=128KB --no-entry \
  -sEXPORTED_FUNCTIONS=_rnnoise_create,_rnnoise_destroy,_rnnoise_process_frame,_malloc,_free \
  -o /src/rnnoise.wasm

mkdir -p wasm
cp "$src/rnnoise.wasm" wasm/rnnoise.wasm
cp "$src/COPYING" wasm/COPYING
ls -l wasm/rnnoise.wasm
