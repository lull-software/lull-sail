#!/usr/bin/env python3
"""Writes engine/sherpa/src/abi.rs from sherpa-onnx's own header, so the structs match the
library of that version field by field.

Usage: curl -sL https://raw.githubusercontent.com/k2-fsa/sherpa-onnx/v2.0.4/sherpa-onnx/c-api/c-api.h |
           scripts/sherpa-abi.py > engine/sherpa/src/abi.rs
"""
import re
import sys

WANTED = [
    "VadModelConfig",
    "SpeechSegment",
    "OfflineRecognizerConfig",
    "OfflineRecognizerResult",
    "SpeakerEmbeddingExtractorConfig",
    "OfflineTtsConfig",
    "GenerationConfig",
    "GeneratedAudio",
]
TYPES = {"int32_t": "i32", "int64_t": "i64", "float": "f32", "const char *": "*const c_char", "float *": "*const f32", "const float *": "*const f32"}

source = re.sub(r"/\*.*?\*/|//[^\n]*", "", sys.stdin.read(), flags=re.S)
structs = {m[1]: m[2] for m in re.finditer(r"typedef struct SherpaOnnx(\w+) \{(.*?)\} SherpaOnnx\1;", source, re.S)}
done = []


def rust(kind):
    kind = kind.strip()
    if kind in TYPES:
        return TYPES[kind]
    if kind.endswith("*"):
        return "*const c_void"
    write(kind.removeprefix("SherpaOnnx"))
    return kind.removeprefix("SherpaOnnx")


def write(name):
    if name in done:
        return
    done.append(name)
    fields = []
    for field in structs[name].split(";"):
        if field := " ".join(field.split()):
            kind, called = re.match(r"(.*?[ *])(\w+)$", field).groups()
            fields.append(f"    pub {called}: {rust(kind)},\n")
    print(f"#[repr(C)]\npub struct {name} {{\n{''.join(fields)}}}")


print("// Made by scripts/sherpa-abi.py from sherpa-onnx's c-api.h. Do not change it by hand.")
print("use core::ffi::{c_char, c_void};\n")
for name in WANTED:
    write(name)
