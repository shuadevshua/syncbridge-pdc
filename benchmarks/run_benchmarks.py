"""Automated benchmark runner for PDC client-server performance evaluation.

This module automates the execution of benchmark test suites against both
sequential and parallel server implementations across various concurrency
levels and worker thread/process counts.

Test Matrix:
    - Sequential server: clients N in [10, 25, 50, 100]
    - Parallel server: workers p in [2, 4, 8], clients N in [10, 25, 50, 100]
    - Repetitions: 5 measured runs per configuration, preceded by 1 discarded
      warm-up run (6 total executions per configuration).
    - Cool-down period: 2 seconds between runs.

Results are appended incrementally to CSV file:
    benchmarks/results/benchmark_results.csv
Columns:
    server_type, workers, clients, run, total_time, throughput,
    latency_min, latency_mean, latency_max, latency_p95
"""

from __future__ import annotations

import argparse
import csv
import inspect
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import time
from typing import Any

# ============================================================================
# Path Setup: Ensure project root is on sys.path for common and client packages
# ============================================================================
PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

# Attempt imports from common and client packages
try:
    from common.workloads import WORKLOAD_REGISTRY
except ImportError:
    WORKLOAD_REGISTRY = {}

try:
    from client.load_generator import run_load_test
except ImportError:
    run_load_test = None


# ============================================================================
# CSV Configuration and Constants
# ============================================================================
DEFAULT_RESULTS_DIR = PROJECT_ROOT / "benchmarks" / "results"
DEFAULT_RESULTS_CSV = DEFAULT_RESULTS_DIR / "benchmark_results.csv"
SERVER_LOG_FILE = DEFAULT_RESULTS_DIR / "server_output.log"

CSV_FIELDNAMES = [
    "server_type",
    "workers",
    "clients",
    "run",
    "total_time",
    "throughput",
    "latency_min",
    "latency_mean",
    "latency_max",
    "latency_p95",
]

DEFAULT_CLIENTS = [10, 25, 50, 100]
DEFAULT_WORKERS = [2, 4, 8]
DEFAULT_COOLDOWN_SECONDS = 2.0


# ============================================================================
# Server Process Management & Socket Helpers
# ============================================================================
def resolve_server_script(server_type: str) -> Path | str:
    """Find the path or module name for the specified server type.

    Args:
        server_type: 'sequential' or 'parallel'.

    Returns:
        Path to the script or module string if script file not directly found.
    """
    server_dir = PROJECT_ROOT / "server"
    if server_type == "sequential":
        candidates = [
            server_dir / "sequential_server.py",
            server_dir / "sequential.py",
            server_dir / "server_sequential.py",
        ]
    elif server_type == "parallel":
        candidates = [
            server_dir / "parallel_server.py",
            server_dir / "parallel.py",
            server_dir / "server_parallel.py",
        ]
    else:
        raise ValueError(f"Unsupported server_type: '{server_type}'")

    for candidate in candidates:
        if candidate.exists():
            return candidate

    # Return module string fallback
    return f"server.{server_type}_server"


def start_server(
    server_type: str,
    workers: int,
    host: str,
    port: int,
    log_file_handle: Any,
) -> subprocess.Popen:
    """Launch the server as a background subprocess.

    Args:
        server_type: 'sequential' or 'parallel'.
        workers: Worker count (used for parallel server).
        host: Host IP to bind.
        port: Port to bind.
        log_file_handle: File handle for redirecting server stdout/stderr.

    Returns:
        subprocess.Popen object for the running server.
    """
    target = resolve_server_script(server_type)

    cmd = [sys.executable]
    if isinstance(target, Path):
        cmd.append(str(target))
    else:
        cmd.extend(["-m", target])

    cmd.extend(["--host", host, "--port", str(port)])
    if server_type == "parallel":
        cmd.extend(["--workers", str(workers)])

    env = os.environ.copy()
    env["PYTHONPATH"] = str(PROJECT_ROOT) + os.pathsep + env.get("PYTHONPATH", "")

    proc = subprocess.Popen(
        cmd,
        cwd=str(PROJECT_ROOT),
        env=env,
        stdout=log_file_handle,
        stderr=subprocess.STDOUT,
        text=True,
    )
    return proc


def wait_for_port(
    host: str,
    port: int,
    timeout: float = 15.0,
    proc: subprocess.Popen | None = None,
    log_path: Path | None = None,
) -> bool:
    """Wait until the server port is open and accepting TCP connections.

    Args:
        host: Host IP or hostname.
        port: Target port.
        timeout: Maximum seconds to wait before giving up.
        proc: Subprocess object to check for premature crash.
        log_path: Path to log file to inspect if process died prematurely.

    Returns:
        bool: True if connection succeeded.

    Raises:
        RuntimeError: If server process exits prematurely with non-zero exit code.
        TimeoutError: If timeout expires before port becomes available.
    """
    start_time = time.perf_counter()
    while time.perf_counter() - start_time < timeout:
        # Check if process died
        if proc is not None and proc.poll() is not None:
            log_tail = ""
            if log_path and log_path.exists():
                try:
                    with open(log_path, "r", encoding="utf-8", errors="replace") as f:
                        lines = f.readlines()
                        log_tail = "".join(lines[-25:])
                except Exception:
                    pass
            raise RuntimeError(
                f"Server process terminated unexpectedly with return code {proc.returncode}."
                + (f"\nServer Log (last lines):\n{log_tail}" if log_tail else "")
            )

        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        s.settimeout(0.3)
        try:
            s.connect((host, port))
            s.close()
            return True
        except (socket.error, ConnectionRefusedError, OSError):
            time.sleep(0.1)
        finally:
            try:
                s.close()
            except Exception:
                pass

    raise TimeoutError(
        f"Server at {host}:{port} failed to start accepting connections within {timeout:.1f}s."
    )


def wait_for_port_closed(host: str, port: int, timeout: float = 5.0) -> bool:
    """Wait until host:port is no longer accepting connections.

    Args:
        host: Host IP.
        port: Target port.
        timeout: Maximum seconds to wait.

    Returns:
        bool: True if port is confirmed closed, False if still open after timeout.
    """
    start_time = time.perf_counter()
    while time.perf_counter() - start_time < timeout:
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        s.settimeout(0.2)
        try:
            s.connect((host, port))
            s.close()
            time.sleep(0.1)
        except (socket.error, ConnectionRefusedError, OSError):
            s.close()
            return True
        finally:
            try:
                s.close()
            except Exception:
                pass
    return False


def stop_server(
    proc: subprocess.Popen | None,
    host: str,
    port: int,
    timeout: float = 5.0,
) -> None:
    """Gracefully terminate a server subprocess and wait for port release.

    Args:
        proc: Subprocess to terminate.
        host: Server host for port checking.
        port: Server port for port checking.
        timeout: Maximum time to wait for graceful exit.
    """
    if proc is None or proc.poll() is not None:
        return

    try:
        proc.terminate()
        try:
            proc.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=2.0)
    except Exception as exc:
        print(f"    [Warning] Exception during server shutdown: {exc}")

    wait_for_port_closed(host, port, timeout=5.0)


# ============================================================================
# Load Generator Invocation Helper
# ============================================================================
def execute_load_generator(
    clients: int,
    host: str,
    port: int,
    job: str,
    params: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Execute the load generator and return standardized metric dictionary.

    Prefers calling `client.load_generator.run_load_test` directly in-process.
    Falls back to subprocess execution if import is unavailable.

    Args:
        clients: Number of concurrent clients.
        host: Server host.
        port: Server port.
        job: Job name (e.g. 'prime_count').
        params: Optional job parameters dictionary.

    Returns:
        Dictionary containing:
            total_time, throughput, latency_min, latency_mean, latency_max, latency_p95
    """
    if params is None:
        if job == "prime_count":
            params = {"n": 200_000}
        elif job == "matrix_mult":
            params = {"size": 150}
        elif job == "hash_chain":
            params = {"rounds": 500_000}
        else:
            params = {}

    # Preferred approach: in-process invocation of client.load_generator
    if run_load_test is not None:
        try:
            sig = inspect.signature(run_load_test)
            kwargs: dict[str, Any] = {}
            for param_name in sig.parameters:
                if param_name in ("n_clients", "clients", "num_clients"):
                    kwargs[param_name] = clients
                elif param_name == "host":
                    kwargs[param_name] = host
                elif param_name == "port":
                    kwargs[param_name] = port
                elif param_name in ("job_name", "job"):
                    kwargs[param_name] = job
                elif param_name == "params":
                    kwargs[param_name] = params

            raw_summary = run_load_test(**kwargs)
            return _normalize_summary(raw_summary, clients)
        except Exception as exc:
            print(f"    [Warning] Direct load_generator call failed ({exc}), trying CLI fallback...")

    # Fallback: invoke client.load_generator via CLI subprocess
    load_gen_script = PROJECT_ROOT / "client" / "load_generator.py"
    cmd = [
        sys.executable,
        str(load_gen_script) if load_gen_script.exists() else "-m client.load_generator",
        "--clients",
        str(clients),
        "--host",
        host,
        "--port",
        str(port),
        "--job",
        job,
    ]

    env = os.environ.copy()
    env["PYTHONPATH"] = str(PROJECT_ROOT) + os.pathsep + env.get("PYTHONPATH", "")

    result = subprocess.run(
        cmd,
        cwd=str(PROJECT_ROOT),
        env=env,
        capture_output=True,
        text=True,
        timeout=300,
    )

    if result.returncode != 0:
        raise RuntimeError(
            f"Load generator exited with error code {result.returncode}.\n"
            f"Stderr: {result.stderr}\nStdout: {result.stdout}"
        )

    # Parse stdout for summary fields
    return _parse_stdout_metrics(result.stdout, clients)


def _normalize_summary(summary: dict[str, Any], clients: int) -> dict[str, Any]:
    """Ensure standard metric keys exist and are formatted as floats."""
    total_time = float(summary.get("total_time") or 0.0)
    throughput = float(summary.get("throughput") or (clients / total_time if total_time > 0 else 0.0))

    lat_min = summary.get("latency_min")
    lat_mean = summary.get("latency_mean")
    lat_max = summary.get("latency_max")
    lat_p95 = summary.get("latency_p95")

    return {
        "total_time": round(total_time, 4),
        "throughput": round(throughput, 2),
        "latency_min": round(float(lat_min), 4) if lat_min is not None else 0.0,
        "latency_mean": round(float(lat_mean), 4) if lat_mean is not None else 0.0,
        "latency_max": round(float(lat_max), 4) if lat_max is not None else 0.0,
        "latency_p95": round(float(lat_p95), 4) if lat_p95 is not None else 0.0,
    }


def _parse_stdout_metrics(output: str, clients: int) -> dict[str, Any]:
    """Parse text output from client.load_generator if run as subprocess."""
    total_time = 0.0
    throughput = 0.0
    lat_min = 0.0
    lat_mean = 0.0
    lat_max = 0.0
    lat_p95 = 0.0

    match_time = re.search(r"Total time.*?:\s*([0-9.]+)", output, re.IGNORECASE)
    if match_time:
        total_time = float(match_time.group(1))

    match_tp = re.search(r"Throughput.*?:\s*([0-9.]+)", output, re.IGNORECASE)
    if match_tp:
        throughput = float(match_tp.group(1))
    elif total_time > 0:
        throughput = round(clients / total_time, 2)

    match_min = re.search(r"Latency\s+min.*?:\s*([0-9.]+)", output, re.IGNORECASE)
    if match_min:
        lat_min = float(match_min.group(1))

    match_mean = re.search(r"mean.*?:\s*([0-9.]+)", output, re.IGNORECASE)
    if match_mean:
        lat_mean = float(match_mean.group(1))

    match_p95 = re.search(r"p95.*?:\s*([0-9.]+)", output, re.IGNORECASE)
    if match_p95:
        lat_p95 = float(match_p95.group(1))

    match_max = re.search(r"max.*?:\s*([0-9.]+)", output, re.IGNORECASE)
    if match_max:
        lat_max = float(match_max.group(1))

    return {
        "total_time": round(total_time, 4),
        "throughput": round(throughput, 2),
        "latency_min": round(lat_min, 4),
        "latency_mean": round(lat_mean, 4),
        "latency_max": round(lat_max, 4),
        "latency_p95": round(lat_p95, 4),
    }


# ============================================================================
# CSV Output Management
# ============================================================================
def init_results_csv(csv_path: Path, append_mode: bool = False) -> None:
    """Initialize results CSV file and write header if required.

    Args:
        csv_path: Absolute path to benchmark results CSV.
        append_mode: If True and file exists with content, preserve it.
    """
    csv_path.parent.mkdir(parents=True, exist_ok=True)
    if not append_mode or not csv_path.exists() or csv_path.stat().st_size == 0:
        with open(csv_path, "w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=CSV_FIELDNAMES)
            writer.writeheader()


def append_result_row(csv_path: Path, row_data: dict[str, Any]) -> None:
    """Append a single benchmark result row to the CSV and flush immediately.

    Args:
        csv_path: Absolute path to benchmark results CSV.
        row_data: Dictionary mapping field names to values.
    """
    with open(csv_path, "a", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=CSV_FIELDNAMES)
        writer.writerow(row_data)
        f.flush()


# ============================================================================
# Main Benchmark Runner
# ============================================================================
def run_benchmarks(
    job: str = "prime_count",
    host: str = "127.0.0.1",
    port: int = 65432,
    repeats: int = 5,
    clients_list: list[int] | None = None,
    workers_list: list[int] | None = None,
    cooldown: float = DEFAULT_COOLDOWN_SECONDS,
    csv_path: Path = DEFAULT_RESULTS_CSV,
    append_mode: bool = False,
) -> None:
    """Execute complete benchmark suite across the full configuration matrix.

    Args:
        job: Name of workload job to request (default 'prime_count').
        host: Host IP to run server and client on.
        port: TCP port to use for testing.
        repeats: Number of measured repetitions to keep (default 5).
        clients_list: List of concurrency levels (default [10, 25, 50, 100]).
        workers_list: List of worker counts for parallel server (default [2, 4, 8]).
        cooldown: Delay in seconds between runs (default 2.0).
        csv_path: Destination CSV file.
        append_mode: If True, append to existing CSV instead of starting fresh.
    """
    if clients_list is None:
        clients_list = list(DEFAULT_CLIENTS)
    if workers_list is None:
        workers_list = list(DEFAULT_WORKERS)

    # Build configuration matrix:
    # 1. Sequential server: workers = 1, for each client count in clients_list
    # 2. Parallel server: for each worker count in workers_list, for each client count
    configurations: list[tuple[str, int, int]] = []
    for n in clients_list:
        configurations.append(("sequential", 1, n))
    for p in workers_list:
        for n in clients_list:
            configurations.append(("parallel", p, n))

    total_configs = len(configurations)
    total_runs_per_config = repeats + 1  # 1 warm-up + `repeats` measured runs
    total_measured_runs = total_configs * repeats

    print("=" * 78)
    print(" PDC CLIENT-SERVER AUTOMATED BENCHMARK SUITE")
    print("=" * 78)
    print(f" Job:            {job}")
    print(f" Host:Port:      {host}:{port}")
    print(f" Client Counts:  {clients_list}")
    print(f" Worker Counts:  {workers_list}")
    print(f" Measured Runs:  {repeats} (plus 1 discarded warm-up per config)")
    print(f" Cool-down:      {cooldown:.1f} s between runs")
    print(f" Total Configs:  {total_configs}")
    print(f" Total Rows:     {total_measured_runs}")
    print(f" Output CSV:     {csv_path}")
    print("=" * 78)

    init_results_csv(csv_path, append_mode=append_mode)
    SERVER_LOG_FILE.parent.mkdir(parents=True, exist_ok=True)

    suite_start_time = time.perf_counter()
    measured_count = 0

    for idx, (server_type, workers, n_clients) in enumerate(configurations, start=1):
        config_desc = (
            f"Sequential Server (workers=1, clients={n_clients})"
            if server_type == "sequential"
            else f"Parallel Server (workers={workers}, clients={n_clients})"
        )
        print(f"\n[{idx}/{total_configs}] >>> Starting Configuration: {config_desc}")

        server_proc: subprocess.Popen | None = None
        try:
            # 1. Start server as subprocess
            with open(SERVER_LOG_FILE, "a", encoding="utf-8") as server_log:
                server_log.write(
                    f"\n--- Starting {server_type} server (workers={workers}) for clients={n_clients} ---\n"
                )
                server_log.flush()
                t0_start = time.perf_counter()
                server_proc = start_server(
                    server_type=server_type,
                    workers=workers,
                    host=host,
                    port=port,
                    log_file_handle=server_log,
                )

            # 2. Wait robustly for server port to be available
            wait_for_port(host, port, timeout=20.0, proc=server_proc, log_path=SERVER_LOG_FILE)
            startup_elapsed = time.perf_counter() - t0_start
            print(f"  Server listening on {host}:{port} (ready in {startup_elapsed:.2f}s)")

            # 3. Warm-up Run (run index 0, discarded)
            print(f"  [Warm-up] Executing warm-up run with N={n_clients} clients (discarded)...")
            warmup_res = execute_load_generator(
                clients=n_clients,
                host=host,
                port=port,
                job=job,
            )
            print(f"  [Warm-up] Completed in {warmup_res['total_time']:.3f}s. Discarded.")
            time.sleep(cooldown)

            # 4. Measured Repetitions (run index 1..repeats)
            for run_num in range(1, repeats + 1):
                print(f"  [Run {run_num}/{repeats}] Running load generator (N={n_clients})...", end="", flush=True)
                metrics = execute_load_generator(
                    clients=n_clients,
                    host=host,
                    port=port,
                    job=job,
                )

                row_data = {
                    "server_type": server_type,
                    "workers": workers,
                    "clients": n_clients,
                    "run": run_num,
                    "total_time": metrics["total_time"],
                    "throughput": metrics["throughput"],
                    "latency_min": metrics["latency_min"],
                    "latency_mean": metrics["latency_mean"],
                    "latency_max": metrics["latency_max"],
                    "latency_p95": metrics["latency_p95"],
                }

                append_result_row(csv_path, row_data)
                measured_count += 1

                print(
                    f" Done. T={metrics['total_time']:.3f}s | "
                    f"TP={metrics['throughput']:.1f} req/s | "
                    f"Mean Lat={metrics['latency_mean']:.3f}s | "
                    f"P95={metrics['latency_p95']:.3f}s"
                )

                # Cool-down between runs
                if run_num < repeats:
                    time.sleep(cooldown)

        except Exception as exc:
            print(f"  [ERROR] Benchmark failed for {config_desc}: {exc}")
            raise
        finally:
            # 5. Stop server subprocess cleanly
            print("  Stopping server...", end="", flush=True)
            stop_server(server_proc, host=host, port=port, timeout=5.0)
            print(" Stopped.")
            # Cool-down before launching next server
            time.sleep(cooldown)

    suite_elapsed = time.perf_counter() - suite_start_time
    print("\n" + "=" * 78)
    print(f" BENCHMARK SUITE COMPLETED SUCCESSFULLY in {suite_elapsed:.1f} seconds")
    print(f" Saved {measured_count} benchmark records to: {csv_path}")
    print("=" * 78)


# ============================================================================
# CLI Entry Point
# ============================================================================
def parse_arguments() -> argparse.Namespace:
    """Parse and validate command line arguments."""
    parser = argparse.ArgumentParser(
        description="Automated benchmark runner for PDC client-server performance testing.",
        formatter_class=argparse.ArgumentDefaultsHelpFormatter,
    )
    parser.add_argument(
        "--job",
        default="prime_count",
        help="Job workload to benchmark ('prime_count', 'matrix_mult', 'hash_chain').",
    )
    parser.add_argument(
        "--host",
        default="127.0.0.1",
        help="Host IP address for client and server.",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=65432,
        help="Port number for client and server.",
    )
    parser.add_argument(
        "--repeats",
        type=int,
        default=5,
        help="Number of measured repetitions per configuration (plus 1 warm-up run).",
    )
    parser.add_argument(
        "--clients",
        type=int,
        nargs="+",
        default=DEFAULT_CLIENTS,
        help="List of client concurrency levels (N) to test.",
    )
    parser.add_argument(
        "--workers",
        type=int,
        nargs="+",
        default=DEFAULT_WORKERS,
        help="List of worker thread/process counts (p) for parallel server.",
    )
    parser.add_argument(
        "--cooldown",
        type=float,
        default=DEFAULT_COOLDOWN_SECONDS,
        help="Cool-down duration in seconds between test runs.",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=DEFAULT_RESULTS_CSV,
        help="Output CSV file path to store results.",
    )
    parser.add_argument(
        "--append",
        action="store_true",
        help="Append to existing CSV instead of overwriting.",
    )
    return parser.parse_args()


def main() -> None:
    """CLI execution entry point."""
    args = parse_arguments()
    run_benchmarks(
        job=args.job,
        host=args.host,
        port=args.port,
        repeats=args.repeats,
        clients_list=args.clients,
        workers_list=args.workers,
        cooldown=args.cooldown,
        csv_path=args.output,
        append_mode=args.append,
    )


if __name__ == "__main__":
    main()
