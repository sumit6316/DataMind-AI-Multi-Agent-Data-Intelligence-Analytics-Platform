"""Provision CPU speech inference. Run with Python 3.12, CMake and a C++17 compiler."""

import argparse
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import venv

WHISPER_REV = "2eeeba56e9edd762b4b38467bab96c2517163158"
MODEL_REV = "5359861c739e955e79d9a303bcbc70fb988958b1"
SHERPA_REV = "d42f2d9f7ca24806fb667456a18a9f1b60f70d16"
SHERPA_MODEL = "csukuangfj/sherpa-onnx-streaming-zipformer-en-20M-2023-02-17"
SHERPA_FILES = {
    "encoder-epoch-99-avg-1.int8.onnx": "3810755ce7c3ab26b42a8bcf39d191308fa27fb0f53358823ba46141d03b7eb3",
    "decoder-epoch-99-avg-1.int8.onnx": "21e2a2acd961b3ac72f55be2f10f1a285e1b0b0ba010d7c0b6eab141411b163c",
    "joiner-epoch-99-avg-1.int8.onnx": "e085d73b593cf9b0707f370dbd656d58327d3fe36d80d849202ef81df02cb01e",
    "tokens.txt": "49e3c2646595fd907228b3c6787069658f67b17377c60aeb8619c4551b2316fb",
}


def fetch(url, path, checksum=None):
    if path.is_file() and (
        not checksum
        or hashlib.file_digest(path.open("rb"), "sha256").hexdigest() == checksum
    ):
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        tmp = Path(f.name)
        try:
            with urllib.request.urlopen(url, timeout=90) as remote:
                shutil.copyfileobj(remote, f)
            f.flush()
            if (
                checksum
                and hashlib.file_digest(tmp.open("rb"), "sha256").hexdigest()
                != checksum
            ):
                raise ValueError("Checksum failed for " + path.name)
            tmp.replace(path)
        finally:
            tmp.unlink(missing_ok=True)


def whisper(root):
    fetch(
        f"https://huggingface.co/ggerganov/whisper.cpp/resolve/{MODEL_REV}/ggml-tiny.en.bin",
        root / "ggml-tiny.en.bin",
        "921e4cf8686fdd993dcd081a5da5b6c365bfde1162e72b08d75ac75289920b1f",
    )
    with tempfile.TemporaryDirectory() as temp:
        base = Path(temp)
        archive = base / "source.tar.gz"
        fetch(
            f"https://codeload.github.com/ggml-org/whisper.cpp/tar.gz/{WHISPER_REV}",
            archive,
        )
        with tarfile.open(archive) as tar:
            tar.extractall(base, filter="data")
        source = next(base.glob("whisper.cpp-*"))
        build = base / "build"
        subprocess.run(
            [
                "cmake",
                "-S",
                source,
                "-B",
                build,
                "-DCMAKE_BUILD_TYPE=Release",
                "-DBUILD_SHARED_LIBS=OFF",
                "-DGGML_METAL=OFF",
                "-DWHISPER_BUILD_TESTS=OFF",
                "-DWHISPER_BUILD_SERVER=OFF",
            ],
            check=True,
        )
        subprocess.run(
            [
                "cmake",
                "--build",
                build,
                "--config",
                "Release",
                "--target",
                "whisper-cli",
                "--parallel",
                "4",
            ],
            check=True,
        )
        (root / "bin").mkdir(exist_ok=True)
        shutil.copy2(build / "bin/whisper-cli", root / "bin/whisper-cli")
        shutil.copy2(source / "samples/jfk.wav", root / "whisper-sample.wav")


def sherpa(root):
    for filename, checksum in SHERPA_FILES.items():
        fetch(
            f"https://huggingface.co/{SHERPA_MODEL}/resolve/{SHERPA_REV}/{filename}",
            root / "sherpa" / filename,
            checksum,
        )
    venv.EnvBuilder(with_pip=True).create(root / "venv")
    subprocess.run(
        [
            root / "venv/bin/python",
            "-m",
            "pip",
            "install",
            "sherpa-onnx==1.12.39",
            "numpy==2.2.6",
        ],
        check=True,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "provider", choices=["all", "whisper", "sherpa"], default="all", nargs="?"
    )
    parser.add_argument(
        "--dir",
        type=Path,
        default=Path(os.environ.get("DATAMIND_MEDIA_DIR", "data/models/media")),
    )
    args = parser.parse_args()
    root = args.dir.resolve()
    root.mkdir(parents=True, exist_ok=True)
    if args.provider in ("all", "sherpa"):
        sherpa(root)
    if args.provider in ("all", "whisper"):
        whisper(root)
