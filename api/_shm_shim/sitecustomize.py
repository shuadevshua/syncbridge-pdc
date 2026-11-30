"""
Pipe-backed ProcessPoolExecutor fallback ONLY for serverless Linux microVMs
(like Vercel / AWS Lambda) where /dev/shm is absent and POSIX SemLock fails.

Spawns real separate OS Python worker subprocesses communicating via length-prefixed
pickle frames over stdin/stdout pipes so CPU-bound workloads still bypass the GIL
across real OS worker processes without requiring /dev/shm or modifying core PDC files.
"""

from __future__ import annotations

import os
import sys

if os.name != "nt" and not os.path.isdir("/dev/shm"):
    import concurrent.futures
    import pickle
    import queue
    import struct
    import subprocess
    import threading
    from concurrent.futures import Future, ThreadPoolExecutor

    _WORKER_CODE = r"""
import os, pickle, struct, sys

def _read_exact(stream, n):
    buf = bytearray()
    while len(buf) < n:
        chunk = stream.read(n - len(buf))
        if not chunk:
            return None
        buf.extend(chunk)
    return bytes(buf)

stdin = sys.stdin.buffer
stdout = sys.stdout.buffer
while True:
    hdr = _read_exact(stdin, 4)
    if not hdr:
        break
    (length,) = struct.unpack(">I", hdr)
    payload = _read_exact(stdin, length)
    if payload is None:
        break
    try:
        fn, args, kwargs = pickle.loads(payload)
        res = fn(*args, **kwargs)
        out = pickle.dumps((True, res), protocol=pickle.HIGHEST_PROTOCOL)
    except Exception as exc:
        out = pickle.dumps((False, exc), protocol=pickle.HIGHEST_PROTOCOL)
    stdout.write(struct.pack(">I", len(out)) + out)
    stdout.flush()
"""

    def _read_exact(stream, n: int):
        buf = bytearray()
        while len(buf) < n:
            chunk = stream.read(n - len(buf))
            if not chunk:
                return None
            buf.extend(chunk)
        return bytes(buf)

    class _PipeWorker:
        def __init__(self) -> None:
            env = os.environ.copy()
            # Prevent nested worker processes from re-patching recursively
            env["PDC_PIPE_WORKER_CHILD"] = "1"
            self.proc = subprocess.Popen(
                [sys.executable, "-u", "-c", _WORKER_CODE],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                env=env,
            )

        def call(self, fn, args, kwargs):
            assert self.proc.stdin is not None and self.proc.stdout is not None
            data = pickle.dumps((fn, args, kwargs), protocol=pickle.HIGHEST_PROTOCOL)
            self.proc.stdin.write(struct.pack(">I", len(data)) + data)
            self.proc.stdin.flush()
            hdr = _read_exact(self.proc.stdout, 4)
            if not hdr:
                raise RuntimeError("Worker subprocess exited unexpectedly")
            (length,) = struct.unpack(">I", hdr)
            raw = _read_exact(self.proc.stdout, length)
            if raw is None:
                raise RuntimeError("Truncated response from worker subprocess")
            ok, val = pickle.loads(raw)
            if not ok:
                raise val
            return val

        def close(self) -> None:
            try:
                if self.proc.stdin:
                    self.proc.stdin.close()
            except Exception:
                pass
            try:
                if self.proc.poll() is None:
                    self.proc.terminate()
                    self.proc.wait(timeout=1.5)
            except Exception:
                try:
                    self.proc.kill()
                except Exception:
                    pass

    class _PipeProcessPoolExecutor(concurrent.futures.Executor):
        def __init__(self, max_workers: int | None = None, **kwargs) -> None:
            self._max_workers = max(1, int(max_workers or (os.cpu_count() or 2)))
            self._workers: list[_PipeWorker] = []
            self._idle: queue.Queue[_PipeWorker] = queue.Queue()
            for _ in range(self._max_workers):
                w = _PipeWorker()
                self._workers.append(w)
                self._idle.put(w)
            self._dispatcher = ThreadPoolExecutor(max_workers=self._max_workers)
            self._shutdown = False
            self._lock = threading.Lock()

        def submit(self, fn, /, *args, **kwargs) -> Future:
            with self._lock:
                if self._shutdown:
                    raise RuntimeError("Cannot schedule new futures after shutdown")
            fut: Future = Future()

            def _run() -> None:
                if not fut.set_running_or_notify_cancel():
                    return
                worker = self._idle.get()
                try:
                    result = worker.call(fn, args, kwargs)
                    fut.set_result(result)
                except BaseException as exc:
                    fut.set_exception(exc)
                finally:
                    self._idle.put(worker)

            self._dispatcher.submit(_run)
            return fut

        def shutdown(self, wait: bool = True, *, cancel_futures: bool = False) -> None:
            with self._lock:
                self._shutdown = True
            self._dispatcher.shutdown(wait=wait, cancel_futures=cancel_futures)
            for w in self._workers:
                w.close()
            self._workers.clear()

    if not os.environ.get("PDC_PIPE_WORKER_CHILD"):
        concurrent.futures.ProcessPoolExecutor = _PipeProcessPoolExecutor  # type: ignore[misc]
        import concurrent.futures.process as _cfp

        _cfp.ProcessPoolExecutor = _PipeProcessPoolExecutor  # type: ignore[misc]
