#!/bin/sh
# Builds src/engine/intent.wasm from intent.c, with clang and wasm-ld.
cd "$(dirname "$0")" || exit 1
clang --target=wasm32 -O3 -msimd128 -nostdlib -fno-math-errno \
	-Wl,--no-entry,--import-memory,--export=__heap_base,--strip-all \
	-o ../../src/engine/intent.wasm intent.c
