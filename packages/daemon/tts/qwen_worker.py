#!/usr/bin/env python3
"""The worker of the Qwen3-TTS engine of ThinnyTT.

One request at a time, one JSON object per line. A request comes on stdin; its answer goes to
the protocol stream: {"id", "ok": true, "result"} or {"id", "ok": false, "error": {"code",
"message"}}. Notices {"event": "log", "level", "message"} go there too. Everything the
libraries print is sent to stderr: the protocol stream is a copy of the standard output made
before the standard output itself was sent to stderr.

Modes:
    qwen_worker.py --out DIR [--max-resident N]   answers the requests until "quit"
    qwen_worker.py --download MODEL               downloads one model and exits (0, 1 on a failed download, 2 unknown)
    qwen_worker.py --selftest                     answers three requests on a fake input and exits
"""
from __future__ import annotations

import argparse
import importlib.metadata
import json
import os
import platform
import re
import signal
import sys
import time
import traceback
import wave
from collections import OrderedDict

MODELS = OrderedDict(
    [
        ("custom_voice", "mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit"),
        ("voice_design", "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit"),
        ("base", "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit"),
    ]
)
REQUIRED_FILES = ("model.safetensors", "config.json", "speech_tokenizer/model.safetensors")
LANGUAGE_CODES = {"French": "french", "English": "english"}
TEXT_MAX = 1000
SEED_MAX = 2**31 - 1
SAFE_ID = re.compile(r"[^A-Za-z0-9_-]")

_protocol = os.fdopen(os.dup(1), "w", buffering=1)
os.dup2(2, 1)
sys.stdout = sys.stderr

mx = None
numpy = None
MAX_RESIDENT = 2
OUT_DIR = "."
# The models in memory, the least recently used first.
_models: "OrderedDict[str, tuple]" = OrderedDict()


class WorkerError(Exception):
    """A request that cannot be answered: its code and one line."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def emit(payload: dict) -> None:
    _protocol.write(json.dumps(payload, ensure_ascii=False) + "\n")


def answer(request_id, result=None, error=None) -> None:
    if result is None:
        emit({"id": request_id, "ok": False, "error": {"code": error[0], "message": error[1][:300]}})
    else:
        emit({"id": request_id, "ok": True, "result": result})


def log(level: str, message: str) -> None:
    emit({"event": "log", "level": level, "message": message[:300]})


def resident() -> list:
    return list(_models.keys())


def text_param(params: dict, name: str, max_len: int, required: bool = True):
    value = params.get(name)
    if value is None or value == "":
        if required:
            raise WorkerError("bad_request", f"{name} is required")
        return None
    if not isinstance(value, str):
        raise WorkerError("bad_request", f"{name} must be a text")
    value = value.strip()
    if not value:
        if required:
            raise WorkerError("bad_request", f"{name} is required")
        return None
    if len(value) > max_len:
        raise WorkerError("bad_request", f"{name} is longer than {max_len} characters")
    return value


def model_key(params: dict) -> str:
    key = text_param(params, "model", 32)
    if key not in MODELS:
        raise WorkerError("unknown_model", f"unknown model {key!r}")
    return key


def seed_param(params: dict) -> int:
    seed = params.get("seed")
    if isinstance(seed, bool) or not isinstance(seed, int) or not 1 <= seed <= SEED_MAX:
        raise WorkerError("bad_request", f"seed must be an integer from 1 to {SEED_MAX}")
    return seed


def hello() -> dict:
    try:
        versions = {
            "python": platform.python_version(),
            "mlxAudio": importlib.metadata.version("mlx-audio"),
            "mlx": importlib.metadata.version("mlx"),
        }
    except importlib.metadata.PackageNotFoundError as err:
        raise WorkerError("import_failed", f"a package of the engine is missing: {err}")
    return dict(versions, resident=resident())


def model_path(key: str) -> str:
    """The folder of the model on the disk: nothing is downloaded here."""
    if key not in MODELS:
        raise WorkerError("unknown_model", f"unknown model {key!r}")
    try:
        from huggingface_hub import snapshot_download
    except Exception as err:  # the environment is broken
        raise WorkerError("import_failed", f"huggingface_hub could not be imported: {err}")
    try:
        path = snapshot_download(MODELS[key], local_files_only=True)
    except Exception as err:
        raise WorkerError("model_missing", f"the model {key} is not on the disk ({type(err).__name__})")
    missing = [name for name in REQUIRED_FILES if not os.path.exists(os.path.join(path, name))]
    if missing:
        raise WorkerError("model_missing", f"the model {key} lacks {', '.join(missing)}")
    return path


def status() -> dict:
    models = {}
    for key in MODELS:
        try:
            models[key] = {"present": True, "path": model_path(key)}
        except WorkerError:
            models[key] = {"present": False, "path": None}
    return {"models": models, "resident": resident()}


def load_model(key: str):
    """The model, from memory or from the disk. The least recently used leaves when two are in."""
    hit = _models.get(key)
    if hit is not None:
        _models.move_to_end(key)
        _models[key] = (hit[0], time.time())
        return hit[0]
    path = model_path(key)
    global mx, numpy
    if mx is None:
        import mlx.core as mx_module
        import numpy as numpy_module

        mx = mx_module
        numpy = numpy_module
    from mlx_audio.tts.utils import load_model as mlx_load_model

    started = time.perf_counter()
    model = mlx_load_model(path)
    _models[key] = (model, time.time())
    log("info", f"model {key} loaded in {round((time.perf_counter() - started) * 1000)} ms")
    while len(_models) > MAX_RESIDENT:
        gone = _models.popitem(last=False)[0]
        mx.clear_cache()
        log("info", f"model {gone} left memory")
    return model


def unload(key) -> None:
    if key is None:
        if not _models:
            return
        for gone in list(_models.keys()):
            _models.pop(gone)
    elif key in _models:
        _models.pop(key)
    else:
        return
    if mx is not None:
        mx.clear_cache()


def write_wav(path: str, audio, sample_rate: int) -> int:
    """A WAV, mono, PCM 16 bits. Returns the number of samples."""
    samples = numpy.clip(numpy.asarray(audio, dtype=numpy.float32).reshape(-1), -1.0, 1.0)
    pcm = (samples * 32767.0).astype(numpy.int16)
    with wave.open(path, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(int(sample_rate))
        out.writeframes(pcm.tobytes())
    return int(samples.shape[0])


def synthesize(params: dict, request_id) -> dict:
    key = model_key(params)
    text = text_param(params, "text", TEXT_MAX)
    language_name = text_param(params, "language", 16)
    code = LANGUAGE_CODES.get(language_name)
    if code is None:
        raise WorkerError("bad_request", "language must be French or English")
    seed = seed_param(params)
    # Everything is checked before a model is loaded.
    speaker = None
    instruct = None
    reference = None
    reference_text = None
    if key == "custom_voice":
        speaker = (text_param(params, "speaker", 32) or "").lower()
        instruct = text_param(params, "instruct", 200, required=False)
    elif key == "voice_design":
        instruct = text_param(params, "instruct", 400)
    else:
        reference = text_param(params, "refAudio", 4096)
        reference_text = text_param(params, "refText", TEXT_MAX)
        if not os.path.isfile(reference):
            raise WorkerError("bad_request", "refAudio is not a file")
    model = load_model(key)
    if speaker is not None:
        known = [name.lower() for name in model.get_supported_speakers()]
        if speaker not in known:
            raise WorkerError("unknown_speaker", f"unknown speaker {speaker!r}")
    mx.random.seed(seed)
    started = time.perf_counter()
    if key == "custom_voice":
        chunks = model.generate_custom_voice(text=text, speaker=speaker, language=code, instruct=instruct)
    elif key == "voice_design":
        chunks = model.generate_voice_design(text=text, instruct=instruct, language=code)
    else:
        chunks = model.generate(text=text, ref_audio=reference, ref_text=reference_text, lang_code=code)
    results = list(chunks)
    if not results:
        raise WorkerError("synthesis_failed", "the model gave no audio")
    audio = numpy.concatenate([numpy.asarray(result.audio, dtype=numpy.float32).reshape(-1) for result in results])
    sample_rate = int(results[0].sample_rate)
    name = SAFE_ID.sub("", str(request_id)) or "out"
    path = os.path.join(OUT_DIR, f"{name}.wav")
    samples = write_wav(path, audio, sample_rate)
    return {
        "path": path,
        "sampleRate": sample_rate,
        "durationMs": round(samples * 1000 / sample_rate),
        "elapsedMs": round((time.perf_counter() - started) * 1000),
        "tokens": int(sum(getattr(result, "token_count", 0) for result in results)),
        "resident": resident(),
    }


def handle(request: dict) -> dict:
    method = request.get("method")
    params = request.get("params")
    if params is None:
        params = {}
    if not isinstance(params, dict):
        raise WorkerError("bad_request", "params must be an object")
    if method == "hello":
        return hello()
    if method == "status":
        return status()
    if method == "load":
        key = model_key(params)
        started = time.perf_counter()
        load_model(key)
        return {"model": key, "loadMs": round((time.perf_counter() - started) * 1000), "resident": resident()}
    if method == "unload":
        unload(text_param(params, "model", 32, required=False))
        return {"resident": resident()}
    if method == "synthesize":
        return synthesize(params, request.get("id"))
    raise WorkerError("unknown_method", f"unknown method {method!r}")


def serve() -> int:
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))

    def on_broken_pipe(*_):
        sys.exit(0)

    signal.signal(signal.SIGPIPE, on_broken_pipe)
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            request = json.loads(line)
        except ValueError:
            answer(None, error=("bad_request", "a line that is not JSON"))
            return 2
        if not isinstance(request, dict) or not isinstance(request.get("method"), str):
            answer(None, error=("bad_request", "a line without a method"))
            return 2
        if request["method"] == "quit":
            return 0
        try:
            answer(request.get("id"), handle(request))
        except WorkerError as err:
            answer(request.get("id"), error=(err.code, str(err)))
        except Exception as err:  # a request that fails never stops the worker
            answer(request.get("id"), error=("internal", f"{type(err).__name__}: {err}"))
    return 0


def download(key: str) -> int:
    if key not in MODELS:
        print(json.dumps({"event": "error", "code": "unknown_model", "message": key}), file=_protocol)
        return 2
    try:
        from huggingface_hub import snapshot_download

        path = snapshot_download(MODELS[key])
    except Exception as err:
        print(json.dumps({"event": "error", "code": "download_failed", "message": str(err)[:300]}), file=_protocol)
        return 1
    print(json.dumps({"event": "downloaded", "model": key, "path": path}), file=_protocol)
    return 0


def selftest() -> int:
    """hello, status, and a text refused: nothing is loaded, nothing is written. The three
    answers go to the protocol stream, where the test reads them."""
    checks = [
        {"id": "1", "method": "hello", "params": {}},
        {"id": "2", "method": "status", "params": {}},
        {
            "id": "3",
            "method": "synthesize",
            "params": {"model": "custom_voice", "text": "", "language": "French", "speaker": "vivian", "seed": 1},
        },
    ]
    for request in checks:
        try:
            answer(request["id"], handle(request))
        except WorkerError as err:
            answer(request["id"], error=(err.code, str(err)))
    return 0


def main(argv) -> int:
    global MAX_RESIDENT, OUT_DIR
    parser = argparse.ArgumentParser(description="The worker of the Qwen3-TTS engine of ThinnyTT")
    parser.add_argument("--out", default=".", help="where the audio is written")
    parser.add_argument("--max-resident", type=int, default=2)
    parser.add_argument("--download", choices=list(MODELS.keys()))
    parser.add_argument("--selftest", action="store_true")
    args = parser.parse_args(argv)
    if args.download:
        return download(args.download)
    if args.selftest:
        return selftest()
    OUT_DIR = args.out
    MAX_RESIDENT = max(1, args.max_resident)
    os.makedirs(OUT_DIR, exist_ok=True)
    return serve()


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except KeyboardInterrupt:
        sys.exit(0)
    except Exception:  # an exception nobody caught: the engine reads the code and starts a worker again
        traceback.print_exc()
        sys.exit(3)
