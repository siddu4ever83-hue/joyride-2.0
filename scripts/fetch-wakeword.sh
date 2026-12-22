#!/usr/bin/env bash
# Downloads the offline "Hey Joy" engine and model (sherpa-onnx, Apache-2.0). Run once before building.
set -euo pipefail
cd "$(dirname "$0")/.."
BASE=https://github.com/k2-fsa/sherpa-onnx/releases/download
MODEL=sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
mkdir -p app/libs app/src/main/assets/kws
curl -fsSL --retry 3 -o "$TMP/sherpa.aar" "$BASE/v1.13.0/sherpa-onnx-1.13.0.aar"
curl -fsSL --retry 3 -o "$TMP/model.tar.bz2" "$BASE/kws-models/$MODEL.tar.bz2"
sha256sum -c - <<SUMS
28e9b348736d84b610361daf161f5904440d6d516531e896bf9ee8b0ad02764e  $TMP/sherpa.aar
f170013b4716e41b62b9bfd809687c207cef798ef9bc6534d524e17af9b6561a  $TMP/model.tar.bz2
SUMS
tar -xjf "$TMP/model.tar.bz2" -C "$TMP"
S=epoch-12-avg-2-chunk-16-left-64
cp "$TMP/$MODEL/encoder-$S.int8.onnx" app/src/main/assets/kws/encoder.onnx
cp "$TMP/$MODEL/decoder-$S.onnx" app/src/main/assets/kws/decoder.onnx
cp "$TMP/$MODEL/joiner-$S.int8.onnx" app/src/main/assets/kws/joiner.onnx
cp "$TMP/$MODEL/tokens.txt" app/src/main/assets/kws/tokens.txt
cp "$TMP/sherpa.aar" app/libs/sherpa-onnx.aar
