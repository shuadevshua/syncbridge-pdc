"""
load_generator.py — Concurrent client load generator for PDC Client-Server.

This module generates burst traffic against a PDC server by synchronizing
N concurrent client threads using `threading.Barrier`. Each client connects
over TCP, sends a workload request formatted with `common.protocol`,
receives the response, measures latency, and verifies correctness against a
locally computed ground truth from `common.workloads`.

Metrics calculated:
- Total batch time T (from barrier release to last response received)
- Throughput (N / T requests/second)
- Per-request latency statistics: min, mean, max, and p95
- End-to-end correctness verification of all returned answers
"""

from __future__ import annotations

import argparse
import math
import os
import socket
import statistics
import sys
import threading
import time
from typing import Any

# Ensure project root is on sys.path so 'common' package can be imported
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from common.protocol import recv_msg, send_msg
from common.workloads import execute_job


def compute_percentile(data: list[float], percentile: float) -> float:
    """Calculate the given percentile (0-100) using linear interpolation.

    Parameters
    ----------
    data : list[float]
        List of numeric values.
    percentile : float
        Percentile rank between 0 and 100 inclusive.

    Returns
    -------
    float
        The interpolated percentile value, or 0.0 if data is empty.
    """
    if not data:
        return 0.0
    sorted_data = sorted(data)
    n = len(sorted_data)
    if n == 1:
        return float(sorted_data[0])

    # Linear interpolation between adjacent ranks (standard method)
    index = (n - 1) * (percentile / 100.0)
    lower = int(math.floor(index))
    upper = int(math.ceil(index))
    if lower == upper:
        return float(sorted_data[lower])
    weight = index - lower
    return float(sorted_data[lower] * (1.0 - weight) + sorted_data[upper] * weight)


def verify_result(actual: Any, expected: Any) -> bool:
    """Verify whether the actual response result matches the expected result.

    Handles exact equality for primitives and structures, as well as
    floating-point tolerance for nested matrix structures.

    Parameters
    ----------
    actual : Any
        Result unpacked from server response.
    expected : Any
        Expected ground truth result computed locally.

    Returns
    -------
    bool
        True if actual matches expected, False otherwise.
    """
    if actual == expected:
        return True

    # Handle float matrix tolerance (matrix_mult)
    if isinstance(actual, list) and isinstance(expected, list):
        if len(actual) != len(expected):
            return False
        for row_a, row_e in zip(actual, expected):
            if isinstance(row_a, list) and isinstance(row_e, list):
                if len(row_a) != len(row_e):
                    return False
                for val_a, val_e in zip(row_a, row_e):
                    if isinstance(val_a, (int, float)) and isinstance(val_e, (int, float)):
                        if not math.isclose(val_a, val_e, rel_tol=1e-7, abs_tol=1e-7):
                            return False
                    elif val_a != val_e:
                        return False
            elif row_a != row_e:
                return False
        return True

    return False


def extract_result(response: dict[str, Any] | None) -> Any:
    """Extract the workload return value from the server's response dictionary.

    Parameters
    ----------
    response : dict or None
        Decoded JSON message from the server.

    Returns
    -------
    Any
        The workload calculation result.
    """
    if response is None:
        return None
    if isinstance(response, dict):
        if "result" in response:
            return response["result"]
        if "data" in response:
            return response["data"]
        if "output" in response:
            return response["output"]
    return response


def build_job_params(
    job: str,
    param_n: int = 200_000,
    param_size: int = 150,
    param_rounds: int = 500_000,
) -> dict[str, Any]:
    """Construct default parameters dictionary for a given workload type.

    Parameters
    ----------
    job : str
        Workload identifier ('prime_count', 'matrix_mult', or 'hash_chain').
    param_n : int
        Candidate ceiling for prime_count.
    param_size : int
        Square matrix dimension for matrix_mult.
    param_rounds : int
        Number of SHA-256 rounds for hash_chain.

    Returns
    -------
    dict[str, Any]
        Dictionary of keyword arguments for the workload.
    """
    if job == "prime_count":
        return {"n": param_n}
    if job == "matrix_mult":
        return {"size": param_size}
    if job == "hash_chain":
        return {"rounds": param_rounds}
    return {}


def _client_thread_worker(
    client_id: int,
    barrier: threading.Barrier,
    host: str,
    port: int,
    request_payload: dict[str, Any],
    expected_result: Any,
    max_retries: int,
    backoff_factor: float,
    timeout: float,
    results: list[dict[str, Any] | None],
) -> None:
    """Worker routine executed by each concurrent client thread.

    Synchronizes at `barrier` before initiating TCP connection to produce
    burst traffic. Retries up to `max_retries` with exponential backoff on
    connection or transmission errors.

    Parameters
    ----------
    client_id : int
        Unique zero-based index of the client thread.
    barrier : threading.Barrier
        Barrier used to coordinate simultaneous release of all clients.
    host : str
        Target server hostname or IP address.
    port : int
        Target server TCP port.
    request_payload : dict[str, Any]
        Request dictionary to send via `send_msg`.
    expected_result : Any
        Ground-truth result for verification.
    max_retries : int
        Maximum number of retries after initial failure.
    backoff_factor : float
        Base sleep duration (seconds) multiplied exponentially per retry.
    timeout : float
        Socket timeout in seconds.
    results : list[dict[str, Any] | None]
        Pre-allocated list to store the thread's result at index `client_id`.
    """
    # 1. Wait for all client threads to be ready at the barrier
    try:
        barrier.wait()
    except threading.BrokenBarrierError:
        results[client_id] = {
            "client_id": client_id,
            "success": False,
            "latency": 0.0,
            "attempts": 0,
            "correct": False,
            "error": "Barrier broken or timed out",
            "t_start": 0.0,
            "t_end": 0.0,
            "response": None,
            "actual_result": None,
        }
        return

    # 2. Release burst: attempt connection and request
    req_start = time.perf_counter()
    success = False
    response: dict[str, Any] | None = None
    last_error: str | None = None
    attempts = 0

    for attempt in range(max_retries + 1):
        attempts = attempt + 1
        sock: socket.socket | None = None
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            sock.settimeout(timeout)
            sock.connect((host, port))

            send_msg(sock, request_payload)
            response = recv_msg(sock)

            if response is None:
                raise ConnectionError(
                    "Connection closed by server before response was received"
                )

            # Check if server replied with an application-level error
            if isinstance(response, dict) and response.get("status") == "error":
                err_detail = response.get("error", "Unknown server error")
                raise RuntimeError(f"Server returned error: {err_detail}")

            success = True
            last_error = None
            break

        except (ConnectionError, socket.error, OSError, TimeoutError, RuntimeError) as exc:
            last_error = f"{type(exc).__name__}: {exc}"
            if attempt < max_retries:
                # Exponential backoff delay
                delay = backoff_factor * (2 ** attempt)
                time.sleep(delay)
        finally:
            if sock is not None:
                try:
                    sock.close()
                except Exception:
                    pass

    req_end = time.perf_counter()
    latency = req_end - req_start

    actual_result = extract_result(response) if success else None
    correct = verify_result(actual_result, expected_result) if success else False

    results[client_id] = {
        "client_id": client_id,
        "success": success,
        "latency": latency,
        "attempts": attempts,
        "correct": correct,
        "error": last_error,
        "t_start": req_start,
        "t_end": req_end,
        "response": response,
        "actual_result": actual_result,
    }


def run_load_test(
    clients: int = 10,
    host: str = "127.0.0.1",
    port: int = 65432,
    job: str = "prime_count",
    params: dict[str, Any] | None = None,
    param_n: int = 200_000,
    param_size: int = 150,
    param_rounds: int = 500_000,
    max_retries: int = 3,
    backoff_factor: float = 0.1,
    timeout: float = 60.0,
    verbose: bool = True,
) -> dict[str, Any]:
    """Execute a concurrent load test against the server and return metrics.

    Parameters
    ----------
    clients : int
        Number of concurrent client threads (burst size N).
    host : str
        Server host address.
    port : int
        Server TCP port.
    job : str
        Workload name ('prime_count', 'matrix_mult', 'hash_chain').
    params : dict, optional
        Explicit parameters dictionary for the job. If None, resolved from
        `param_n`, `param_size`, or `param_rounds`.
    param_n : int
        Parameter 'n' for prime_count workload.
    param_size : int
        Parameter 'size' for matrix_mult workload.
    param_rounds : int
        Parameter 'rounds' for hash_chain workload.
    max_retries : int
        Maximum retries on connection error (up to 3).
    backoff_factor : float
        Base backoff sleep duration in seconds.
    timeout : float
        Per-request socket timeout in seconds.
    verbose : bool
        Whether to print the summary to stdout.

    Returns
    -------
    dict[str, Any]
        Dictionary containing total batch time T, throughput, latency
        statistics (min, mean, max, p95), correctness flags, and details.
    """
    if clients <= 0:
        raise ValueError(f"Number of clients must be positive, got {clients}")

    # Resolve job parameters
    if params is None:
        job_params = build_job_params(
            job,
            param_n=param_n,
            param_size=param_size,
            param_rounds=param_rounds,
        )
    else:
        job_params = dict(params)

    # 1. Compute expected ground truth once locally and reuse
    if verbose:
        print(f"[*] Pre-computing expected ground truth for job '{job}' locally...")
    exp_t0 = time.perf_counter()
    expected_result = execute_job(job, job_params)
    exp_t1 = time.perf_counter()
    if verbose:
        print(f"[*] Ground truth computed in {exp_t1 - exp_t0:.4f}s.")

    # Prepare standard request payload
    request_payload: dict[str, Any] = {
        "job": job,
        "job_name": job,
        "params": job_params,
    }

    # 2. Setup Barrier so all client threads release simultaneously
    t_start: float = 0.0

    def _on_barrier_release() -> None:
        nonlocal t_start
        t_start = time.perf_counter()

    barrier = threading.Barrier(parties=clients, action=_on_barrier_release)
    results: list[dict[str, Any] | None] = [None] * clients
    threads: list[threading.Thread] = []

    for i in range(clients):
        t = threading.Thread(
            target=_client_thread_worker,
            name=f"ClientThread-{i}",
            kwargs={
                "client_id": i,
                "barrier": barrier,
                "host": host,
                "port": port,
                "request_payload": request_payload,
                "expected_result": expected_result,
                "max_retries": max_retries,
                "backoff_factor": backoff_factor,
                "timeout": timeout,
                "results": results,
            },
        )
        threads.append(t)

    # Start all threads (they will wait at the barrier)
    for t in threads:
        t.start()

    # Join all threads after burst execution
    for t in threads:
        t.join()

    t_join_end = time.perf_counter()

    # Normalize client results
    clean_results: list[dict[str, Any]] = [
        r if r is not None else {
            "client_id": idx,
            "success": False,
            "latency": 0.0,
            "attempts": 0,
            "correct": False,
            "error": "No result recorded",
            "t_start": 0.0,
            "t_end": 0.0,
            "response": None,
            "actual_result": None,
        }
        for idx, r in enumerate(results)
    ]

    # Calculate batch timing T
    # t_end is recorded after the last response is received
    end_timestamps = [r["t_end"] for r in clean_results if r["t_end"] > 0]
    t_end = max(end_timestamps) if end_timestamps else t_join_end
    total_time = max(t_end - t_start, 0.0) if t_start > 0 else (t_join_end - exp_t1)

    # Throughput (N / T)
    throughput = clients / total_time if total_time > 0 else 0.0

    # Latency statistics
    successful_results = [r for r in clean_results if r["success"]]
    latencies = [r["latency"] for r in successful_results]

    if latencies:
        min_latency = min(latencies)
        mean_latency = statistics.mean(latencies)
        max_latency = max(latencies)
        p95_latency = compute_percentile(latencies, 95.0)
    else:
        min_latency = 0.0
        mean_latency = 0.0
        max_latency = 0.0
        p95_latency = 0.0

    # Correctness check
    correct_count = sum(1 for r in clean_results if r["correct"])
    all_correct = (correct_count == clients)
    success_count = len(successful_results)
    failed_count = clients - success_count

    # Structured result dictionary
    result_dict: dict[str, Any] = {
        # Core metrics
        "clients": clients,
        "total_clients": clients,
        "successful_clients": success_count,
        "failed_clients": failed_count,
        "total_time": total_time,
        "batch_time": total_time,
        "T": total_time,
        "throughput": throughput,
        # Latencies in seconds
        "min_latency": min_latency,
        "mean_latency": mean_latency,
        "max_latency": max_latency,
        "p95_latency": p95_latency,
        "min": min_latency,
        "mean": mean_latency,
        "max": max_latency,
        "p95": p95_latency,
        "latencies": latencies,
        # Correctness
        "correct_count": correct_count,
        "all_correct": all_correct,
        "correctness": all_correct,
        # Workload details
        "job": job,
        "params": job_params,
        "expected_result": expected_result,
        "client_results": clean_results,
    }

    if verbose:
        print(format_summary(result_dict))

    return result_dict


def _format_preview(val: Any) -> str:
    """Format expected or actual value preview for clean terminal display."""
    if isinstance(val, list) and val and isinstance(val[0], list):
        rows = len(val)
        cols = len(val[0])
        return f"<matrix {rows}x{cols}>"
    rep = repr(val)
    if len(rep) > 55:
        return rep[:52] + "..."
    return rep


def format_summary(res: dict[str, Any]) -> str:
    """Format load test results dictionary into a readable summary report.

    Parameters
    ----------
    res : dict[str, Any]
        Dictionary returned by `run_load_test`.

    Returns
    -------
    str
        Formatted text report.
    """
    total = res.get("total_clients", 0)
    success = res.get("successful_clients", 0)
    failed = res.get("failed_clients", 0)
    correct = res.get("correct_count", 0)
    all_correct = res.get("all_correct", False)
    total_time = res.get("total_time", 0.0)
    throughput = res.get("throughput", 0.0)

    success_pct = (success / total * 100.0) if total > 0 else 0.0
    correct_pct = (correct / total * 100.0) if total > 0 else 0.0

    status_str = "PASSED (All responses correct)" if all_correct else "FAILED"
    expected_preview = _format_preview(res.get("expected_result"))

    lines = [
        "=" * 70,
        f"{'LOAD GENERATOR BENCHMARK SUMMARY':^70}",
        "=" * 70,
        f"  Job Type:               {res.get('job')}",
        f"  Parameters:             {res.get('params')}",
        f"  Concurrent Clients (N): {total}",
        "-" * 70,
        "Timing & Throughput:",
        f"  Total Batch Time (T):   {total_time:.4f} s",
        f"  Throughput (N / T):     {throughput:.2f} req/s",
        f"  Successful Requests:    {success} / {total} ({success_pct:.1f}%)",
        f"  Failed Requests:        {failed} / {total}",
        "-" * 70,
        "Latency Statistics (seconds):",
        f"  Min Latency:            {res.get('min_latency', 0.0):.4f} s",
        f"  Mean Latency:           {res.get('mean_latency', 0.0):.4f} s",
        f"  P95 Latency:            {res.get('p95_latency', 0.0):.4f} s",
        f"  Max Latency:            {res.get('max_latency', 0.0):.4f} s",
        "-" * 70,
        "Correctness Verification:",
        f"  Expected Result:        {expected_preview}",
        f"  Correct Responses:      {correct} / {total} ({correct_pct:.1f}%)",
        f"  Verification Status:    {status_str}",
        "=" * 70,
    ]

    # Include error details if any failures occurred
    if failed > 0:
        lines.append("Errors encountered:")
        seen_errors: set[str] = set()
        for cr in res.get("client_results", []):
            err = cr.get("error")
            if err and err not in seen_errors:
                seen_errors.add(err)
                lines.append(f"  - Client {cr.get('client_id')}: {err}")
        lines.append("=" * 70)

    return "\n".join(lines)


def parse_args(args: list[str] | None = None) -> argparse.Namespace:
    """Parse command line arguments for the load generator.

    Parameters
    ----------
    args : list[str], optional
        List of command-line argument strings (defaults to sys.argv[1:]).

    Returns
    -------
    argparse.Namespace
        Parsed command line arguments.
    """
    parser = argparse.ArgumentParser(
        description="Concurrent TCP client load generator for PDC Client-Server."
    )
    parser.add_argument(
        "--clients",
        "-c",
        type=int,
        default=10,
        help="Number of concurrent client threads (default: 10)",
    )
    parser.add_argument(
        "--host",
        "-H",
        type=str,
        default="127.0.0.1",
        help="Target server host (default: 127.0.0.1)",
    )
    parser.add_argument(
        "--port",
        "-p",
        type=int,
        default=65432,
        help="Target server port (default: 65432)",
    )
    parser.add_argument(
        "--job",
        "-j",
        type=str,
        default="prime_count",
        choices=["prime_count", "matrix_mult", "hash_chain"],
        help="Workload job type (default: prime_count)",
    )
    parser.add_argument(
        "--param-n",
        type=int,
        default=200_000,
        dest="param_n",
        help="Parameter 'n' for prime_count workload (default: 200000)",
    )
    parser.add_argument(
        "--param-size",
        type=int,
        default=150,
        dest="param_size",
        help="Parameter 'size' for matrix_mult workload (default: 150)",
    )
    parser.add_argument(
        "--param-rounds",
        type=int,
        default=500_000,
        dest="param_rounds",
        help="Parameter 'rounds' for hash_chain workload (default: 500000)",
    )
    parser.add_argument(
        "--max-retries",
        type=int,
        default=3,
        help="Max connection retries with backoff (default: 3)",
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=60.0,
        help="Per-request socket timeout in seconds (default: 60.0)",
    )
    return parser.parse_args(args)


def main() -> None:
    """CLI entry point for load_generator."""
    parsed = parse_args()
    run_load_test(
        clients=parsed.clients,
        host=parsed.host,
        port=parsed.port,
        job=parsed.job,
        param_n=parsed.param_n,
        param_size=parsed.param_size,
        param_rounds=parsed.param_rounds,
        max_retries=parsed.max_retries,
        timeout=parsed.timeout,
        verbose=True,
    )


if __name__ == "__main__":
    main()
