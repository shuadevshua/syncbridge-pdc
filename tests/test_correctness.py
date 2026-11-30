"""
test_correctness.py — Verify that both servers produce identical, correct results.

Tests cover all three workloads, edge-case inputs, and malformed requests.
Each test starts a server as a subprocess, sends requests via TCP, checks
results against a locally computed expected value, then shuts down the server.

Usage
-----
    python -m pytest tests/test_correctness.py -v
    python tests/test_correctness.py
"""

from __future__ import annotations

import os
import signal
import socket
import subprocess
import sys
import time
import unittest
from pathlib import Path

# -- path setup --------------------------------------------------------------
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from common.protocol import send_msg, recv_msg
from common.workloads import execute_job

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

HOST = "127.0.0.1"
SEQ_PORT = 55001
PAR_PORT = 55002

SEQ_SERVER = str(ROOT / "servers" / "sequential_server.py")
PAR_SERVER = str(ROOT / "servers" / "parallel_server.py")

STARTUP_TIMEOUT = 20  # seconds


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def wait_for_port(host: str, port: int, timeout: float = STARTUP_TIMEOUT) -> bool:
    """Block until *host:port* accepts a connection."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            with socket.create_connection((host, port), timeout=1):
                return True
        except OSError:
            time.sleep(0.3)
    return False


def start_server(script: str, port: int, workers: int | None = None) -> subprocess.Popen:
    """Launch a server subprocess."""
    cmd = [sys.executable, script, "--host", HOST, "--port", str(port)]
    if workers is not None:
        cmd += ["--workers", str(workers)]

    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        creationflags=subprocess.CREATE_NEW_PROCESS_GROUP if sys.platform == "win32" else 0,
    )
    if not wait_for_port(HOST, port):
        proc.kill()
        raise RuntimeError(f"Server did not start on port {port}")
    return proc


def stop_server(proc: subprocess.Popen) -> None:
    """Stop a server subprocess."""
    if proc.poll() is not None:
        return
    try:
        if sys.platform == "win32":
            proc.send_signal(signal.CTRL_BREAK_EVENT)
        else:
            proc.terminate()
        proc.wait(timeout=10)
    except (subprocess.TimeoutExpired, OSError):
        proc.kill()
        proc.wait(timeout=5)


def send_request(port: int, request: dict) -> dict | None:
    """Connect, send one request, receive the response."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.settimeout(60)
    try:
        sock.connect((HOST, port))
        send_msg(sock, request)
        return recv_msg(sock)
    finally:
        sock.close()


# ---------------------------------------------------------------------------
# Tests
# ---------------------------------------------------------------------------

class TestSequentialServer(unittest.TestCase):
    """Tests against the sequential server."""

    proc: subprocess.Popen

    @classmethod
    def setUpClass(cls) -> None:
        cls.proc = start_server(SEQ_SERVER, SEQ_PORT)

    @classmethod
    def tearDownClass(cls) -> None:
        stop_server(cls.proc)
        time.sleep(1)

    def test_prime_count(self) -> None:
        expected = execute_job("prime_count", {"n": 1000})
        resp = send_request(SEQ_PORT, {"job": "prime_count", "params": {"n": 1000}, "id": 1})
        self.assertIsNotNone(resp)
        self.assertEqual(resp["result"], expected)
        self.assertEqual(resp["id"], 1)

    def test_matrix_mult(self) -> None:
        expected = execute_job("matrix_mult", {"size": 20})
        resp = send_request(SEQ_PORT, {"job": "matrix_mult", "params": {"size": 20}, "id": 2})
        self.assertIsNotNone(resp)
        self.assertEqual(resp["result"], expected)

    def test_hash_chain(self) -> None:
        expected = execute_job("hash_chain", {"rounds": 1000})
        resp = send_request(SEQ_PORT, {"job": "hash_chain", "params": {"rounds": 1000}, "id": 3})
        self.assertIsNotNone(resp)
        self.assertEqual(resp["result"], expected)

    def test_small_prime_count(self) -> None:
        """Edge case: very small n."""
        expected = execute_job("prime_count", {"n": 2})
        resp = send_request(SEQ_PORT, {"job": "prime_count", "params": {"n": 2}, "id": 10})
        self.assertIsNotNone(resp)
        self.assertEqual(resp["result"], expected)
        self.assertEqual(resp["result"], 0)

    def test_prime_count_zero(self) -> None:
        """Edge case: n=0."""
        resp = send_request(SEQ_PORT, {"job": "prime_count", "params": {"n": 0}, "id": 11})
        self.assertIsNotNone(resp)
        self.assertEqual(resp["result"], 0)

    def test_unknown_job(self) -> None:
        """Server should return an error for unknown job names."""
        resp = send_request(SEQ_PORT, {"job": "nonexistent_job", "params": {}, "id": 20})
        self.assertIsNotNone(resp)
        self.assertIn("error", resp)

    def test_missing_job_field(self) -> None:
        """Server should handle a request with no 'job' field."""
        resp = send_request(SEQ_PORT, {"params": {"n": 100}, "id": 21})
        self.assertIsNotNone(resp)
        self.assertIn("error", resp)


class TestParallelServer(unittest.TestCase):
    """Tests against the parallel server (2 workers)."""

    proc: subprocess.Popen

    @classmethod
    def setUpClass(cls) -> None:
        cls.proc = start_server(PAR_SERVER, PAR_PORT, workers=2)

    @classmethod
    def tearDownClass(cls) -> None:
        stop_server(cls.proc)
        time.sleep(1)

    def test_prime_count(self) -> None:
        expected = execute_job("prime_count", {"n": 1000})
        resp = send_request(PAR_PORT, {"job": "prime_count", "params": {"n": 1000}, "id": 1})
        self.assertIsNotNone(resp)
        self.assertEqual(resp["result"], expected)

    def test_matrix_mult(self) -> None:
        expected = execute_job("matrix_mult", {"size": 20})
        resp = send_request(PAR_PORT, {"job": "matrix_mult", "params": {"size": 20}, "id": 2})
        self.assertIsNotNone(resp)
        self.assertEqual(resp["result"], expected)

    def test_hash_chain(self) -> None:
        expected = execute_job("hash_chain", {"rounds": 1000})
        resp = send_request(PAR_PORT, {"job": "hash_chain", "params": {"rounds": 1000}, "id": 3})
        self.assertIsNotNone(resp)
        self.assertEqual(resp["result"], expected)

    def test_unknown_job(self) -> None:
        resp = send_request(PAR_PORT, {"job": "bad_job", "params": {}, "id": 20})
        self.assertIsNotNone(resp)
        self.assertIn("error", resp)


class TestCrossServerConsistency(unittest.TestCase):
    """Verify that sequential and parallel servers produce identical results."""

    seq_proc: subprocess.Popen
    par_proc: subprocess.Popen

    @classmethod
    def setUpClass(cls) -> None:
        cls.seq_proc = start_server(SEQ_SERVER, SEQ_PORT + 10)
        cls.par_proc = start_server(PAR_SERVER, PAR_PORT + 10, workers=2)

    @classmethod
    def tearDownClass(cls) -> None:
        stop_server(cls.seq_proc)
        stop_server(cls.par_proc)
        time.sleep(1)

    def _compare(self, job: str, params: dict, req_id: int = 99) -> None:
        request = {"job": job, "params": params, "id": req_id}
        seq_resp = send_request(SEQ_PORT + 10, request)
        par_resp = send_request(PAR_PORT + 10, request)
        self.assertIsNotNone(seq_resp)
        self.assertIsNotNone(par_resp)
        self.assertEqual(seq_resp["result"], par_resp["result"],
                         f"Results differ for {job}({params})")

    def test_prime_count_consistency(self) -> None:
        self._compare("prime_count", {"n": 5000})

    def test_matrix_mult_consistency(self) -> None:
        self._compare("matrix_mult", {"size": 30})

    def test_hash_chain_consistency(self) -> None:
        self._compare("hash_chain", {"rounds": 2000})


if __name__ == "__main__":
    unittest.main()
