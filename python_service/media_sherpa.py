"""Line-delimited, private pipe protocol. The model is shared; each stream is isolated."""

import base64
import json
from pathlib import Path
import sys
import numpy as np
import sherpa_onnx

root = Path(sys.argv[1])
model = sherpa_onnx.OnlineRecognizer.from_transducer(
    tokens=str(root / "tokens.txt"),
    encoder=str(root / "encoder-epoch-99-avg-1.int8.onnx"),
    decoder=str(root / "decoder-epoch-99-avg-1.int8.onnx"),
    joiner=str(root / "joiner-epoch-99-avg-1.int8.onnx"),
    sample_rate=16000,
    feature_dim=80,
    num_threads=2,
    provider="cpu",
    decoding_method="greedy_search",
)
sessions = {}
for line in sys.stdin:
    msg = json.loads(line)
    key = msg["id"]
    try:
        if msg.get("cancel"):
            sessions.pop(key, None)
            continue
        if key not in sessions:
            sessions[key] = model.create_stream()
        stream = sessions[key]
        if "audio" in msg:
            raw = base64.b64decode(msg["audio"], validate=True)
            stream.accept_waveform(
                16000, np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
            )
        if msg.get("end"):
            stream.accept_waveform(16000, np.zeros(8000, dtype=np.float32))
            stream.input_finished()
        while model.is_ready(stream):
            model.decode_stream(stream)
        print(
            json.dumps(
                {
                    "id": key,
                    "text": model.get_result(stream),
                    "end": bool(msg.get("end")),
                }
            ),
            flush=True,
        )
        if msg.get("end"):
            del sessions[key]
    except Exception:
        sessions.pop(key, None)
        print(json.dumps({"id": key, "error": True}), flush=True)
