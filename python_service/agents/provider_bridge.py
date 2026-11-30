"""Reuse the Node gateway in the separately launched Python orchestrator."""
import atexit
import json
from pathlib import Path
import subprocess
import threading

_root = Path(__file__).resolve().parents[2]
_lock = threading.Lock()
_worker = None


def _close(process):
    if process and process.poll() is None:
        process.kill()
        process.wait()


@atexit.register
def _finish():
    _close(_worker)


def classify(request, schema):
    global _worker
    if len(request) + len(schema) > 15000 or not _lock.acquire(blocking=False):
        return None
    timer = None
    try:
        if _worker is None or _worker.poll() is not None:
            _worker = subprocess.Popen(
                ["node", "--import", "tsx", "server/providers/pythonClassifier.ts"],
                cwd=_root, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL, text=True, encoding="utf-8",
            )
        # Release a wedged worker and degrade to local intent rules.
        timer = threading.Timer(60, _close, args=(_worker,))
        timer.daemon = True
        timer.start()
        _worker.stdin.write(json.dumps({"request": request, "schema": schema}) + "\n")
        _worker.stdin.flush()
        value = json.loads(_worker.stdout.readline(65536))
        return value if isinstance(value, dict) else None
    except (OSError, ValueError, UnicodeError):
        _close(_worker)
        return None
    finally:
        if timer:
            timer.cancel()
        _lock.release()
