#!/usr/bin/env bash
# Prepopulate the same Hugging Face cache as dghs-imgutils-rs. A cold
# download must not consume a job lease or a browser assertion timeout.
set -euo pipefail
tests=${1:?Expected the Playwright test list}
test -s "$tests"
python3 -m venv "$RUNNER_TEMP/hf"
"$RUNNER_TEMP/hf/bin/pip" install -q huggingface-hub==0.36.0
# The native addon dynamically loads the CPU runtime. Only its shared
# library is needed, not the Python inference stack.
"$RUNNER_TEMP/hf/bin/pip" install -q --no-deps onnxruntime==1.29.0
runtime=("$RUNNER_TEMP"/hf/lib/python*/site-packages/onnxruntime/capi/libonnxruntime.so.*)
test -f "${runtime[0]}"
export ORT_DYLIB_PATH="${runtime[0]}"
hf="$RUNNER_TEMP/hf/bin/hf"
export HF_HUB_DOWNLOAD_TIMEOUT=120
if grep -Eq '(ccip-flow|media-regions|mcp|video-ai)\.spec\.ts:' "$tests"; then
  "$hf" download deepghs/ccip_onnx ccip-caformer-24-randaug-pruned/{model_feat.onnx,model_metrics.onnx,metrics.json}
fi
if grep -q 'video-ai.spec.ts:' "$tests"; then
  "$hf" download deepghs/pixai-tagger-v0.9-onnx model.onnx selected_tags.csv thresholds.csv
fi
if grep -Eq '(embedding-search\.responsive|video-ai)\.spec\.ts:' "$tests"; then
  "$hf" download onnx-community/embeddinggemma-2-ONNX tokenizer.json \
    onnx/{model,vision_encoder}_quantized.onnx{,_data}
fi
