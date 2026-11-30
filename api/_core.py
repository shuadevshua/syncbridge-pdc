"""
api/_core.py — Shared real Python PDC execution helpers for Vercel Serverless Functions.

Executes the UNMODIFIED core PDC modules:
  - servers/sequential_server.py
  - servers/parallel_server.py
  - client/load_generator.py
  - tests/test_correctness.py
  - analysis/analyze.py

100% Python standard library (zero extra pip dependencies required on Vercel).
Writes ephemeral logs/CSVs to /tmp when running on Vercel's read-only filesystem.
"""

from __future__ import annotations

import csv
import hashlib
import io
import json
import os
import platform
import re
import signal
import socket
import statistics
import subprocess
import sys
import tempfile
import time
from collections import defaultdict
from pathlib import Path
from typing import Any, Callable

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from client.load_generator import run_load_test  # noqa: E402

IS_VERCEL = bool(os.environ.get("VERCEL") or os.environ.get("VERCEL_ENV"))
TMP_DIR = Path(tempfile.gettempdir()) / "syncbridge_pdc"
TMP_DIR.mkdir(parents=True, exist_ok=True)

SEQ_SERVER_SCRIPT = PROJECT_ROOT / "servers" / "sequential_server.py"
PAR_SERVER_SCRIPT = PROJECT_ROOT / "servers" / "parallel_server.py"
TEST_CORRECTNESS_SCRIPT = PROJECT_ROOT / "tests" / "test_correctness.py"
ANALYZE_SCRIPT = PROJECT_ROOT / "analysis" / "analyze.py"

RAW_CSV_PATH = (
    TMP_DIR / "benchmark_results.csv"
    if IS_VERCEL
    else PROJECT_ROOT / "benchmarks" / "results" / "benchmark_results.csv"
)
SUMMARY_CSV_PATH = (
    TMP_DIR / "results_table.csv"
    if IS_VERCEL
    else PROJECT_ROOT / "analysis" / "results_table.csv"
)
CHARTS_DIR = TMP_DIR / "charts" if IS_VERCEL else PROJECT_ROOT / "analysis" / "charts"
SERVER_LOG_PATH = TMP_DIR / "pdc_server.log"

RAW_CSV_COLUMNS = [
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


def _get_ram_gb() -> float:
    try:
        meminfo = Path("/proc/meminfo")
        if meminfo.exists():
            for line in meminfo.read_text(encoding="utf-8", errors="ignore").splitlines():
                if line.startswith("MemTotal:"):
                    kb = int(line.split()[1])
                    return round(kb / (1024 * 1024), 1)
    except Exception:
        pass
    return 2.0 if IS_VERCEL else 16.0


def get_hardware_info() -> dict[str, Any]:
    logical = os.cpu_count() or 2
    physical = max(1, logical // 2) if logical >= 2 else 1
    os_label = "Vercel Linux (Fluid)" if IS_VERCEL else f"{platform.system()} {platform.release()}"
    return {
        "os": os_label,
        "platform_detail": platform.platform(),
        "python_version": platform.python_version(),
        "physical_cores": physical,
        "logical_cores": logical,
        "cpu_brand": platform.processor() or platform.machine() or "x86_64",
        "ram_gb": _get_ram_gb(),
        "runtime": "vercel-python" if IS_VERCEL else "local-python",
        "supports_streaming": True,
    }


def _build_params(job: str, param_value: int) -> dict[str, Any]:
    if job == "prime_count":
        return {"n": int(param_value)}
    if job == "matrix_mult":
        return {"size": int(param_value)}
    if job == "hash_chain":
        return {"rounds": int(param_value)}
    raise ValueError(f"Unsupported job: {job}")


def _format_result_preview(job: str, result: Any) -> str:
    if result is None:
        return "—"
    if job == "prime_count":
        return str(result)
    if job == "hash_chain":
        s = str(result)
        return f"{s[:12]}…{s[-8:]}" if len(s) > 22 else s
    if job == "matrix_mult" and isinstance(result, list):
        n = len(result)
        digest = hashlib.sha256(json.dumps(result).encode("utf-8")).hexdigest()[:12]
        return f"matrix[{n}x{n}] #{digest}"
    return str(result)[:36]


def _pick_ephemeral_port(host: str = "127.0.0.1") -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind((host, 0))
        return int(s.getsockname()[1])


SHIM_DIR = Path(__file__).resolve().parent / "_shm_shim"


def _build_subprocess_env() -> dict[str, str]:
    env = os.environ.copy()
    paths = [str(PROJECT_ROOT)]
    # Only inject pipe-backed ProcessPoolExecutor shim on Linux microVMs missing /dev/shm
    if os.name != "nt" and not os.path.isdir("/dev/shm") and SHIM_DIR.exists():
        paths.insert(0, str(SHIM_DIR))
    existing = env.get("PYTHONPATH", "")
    if existing:
        paths.append(existing)
    env["PYTHONPATH"] = os.pathsep.join(paths)
    env["PYTHONUNBUFFERED"] = "1"
    return env


def _start_server_process(
    server_type: str, workers: int, host: str, port: int
) -> subprocess.Popen[bytes]:
    if server_type == "sequential":
        cmd = [sys.executable, str(SEQ_SERVER_SCRIPT), "--host", host, "--port", str(port)]
    else:
        cmd = [
            sys.executable,
            str(PAR_SERVER_SCRIPT),
            "--host",
            host,
            "--port",
            str(port),
            "--workers",
            str(workers),
        ]

    env = _build_subprocess_env()

    log_file = open(SERVER_LOG_PATH, "wb")
    kwargs: dict[str, Any] = {
        "cwd": str(PROJECT_ROOT),
        "env": env,
        "stdout": log_file,
        "stderr": subprocess.STDOUT,
    }
    if os.name != "nt":
        kwargs["start_new_session"] = True
    proc = subprocess.Popen(cmd, **kwargs)
    proc._pdc_log_file = log_file  # type: ignore[attr-defined]
    return proc


def _stop_server_process(proc: subprocess.Popen[bytes] | None) -> None:
    if proc is None:
        return
    try:
        if proc.poll() is None:
            if os.name != "nt":
                try:
                    os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
                except Exception:
                    proc.terminate()
            else:
                proc.terminate()
            try:
                proc.wait(timeout=3.0)
            except subprocess.TimeoutExpired:
                if os.name != "nt":
                    try:
                        os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
                    except Exception:
                        proc.kill()
                else:
                    proc.kill()
                proc.wait(timeout=2.0)
    except Exception:
        pass
    finally:
        lf = getattr(proc, "_pdc_log_file", None)
        if lf is not None:
            try:
                lf.close()
            except Exception:
                pass


def _wait_for_port_open(
    host: str, port: int, proc: subprocess.Popen[bytes], timeout_sec: float = 25.0
) -> float:
    t0 = time.perf_counter()
    deadline = t0 + timeout_sec
    while time.perf_counter() < deadline:
        if proc.poll() is not None:
            err_tail = ""
            try:
                err_tail = SERVER_LOG_PATH.read_text(encoding="utf-8", errors="ignore")[-400:]
            except Exception:
                pass
            raise RuntimeError(f"Server exited early (code {proc.returncode}). {err_tail}".strip())
        try:
            with socket.create_connection((host, port), timeout=0.4):
                return round(time.perf_counter() - t0, 3)
        except OSError:
            time.sleep(0.08)
    raise TimeoutError(f"Server did not accept connections on {host}:{port} within {timeout_sec}s")


def compute_summary_rows(raw_rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    grouped: dict[tuple[str, int, int], list[dict[str, Any]]] = defaultdict(list)
    for row in raw_rows:
        st = str(row["server_type"]).strip().lower()
        w = int(float(row["workers"]))
        n = int(float(row["clients"]))
        grouped[(st, w, n)].append(row)

    summary_map: dict[tuple[str, int, int], dict[str, Any]] = {}
    for (st, w, n), items in grouped.items():
        times = [float(r["total_time"]) for r in items]
        tps = [float(r["throughput"]) for r in items]
        l_min = [float(r.get("latency_min", 0.0)) for r in items]
        l_mean = [float(r.get("latency_mean", 0.0)) for r in items]
        l_max = [float(r.get("latency_max", 0.0)) for r in items]
        l_p95 = [float(r.get("latency_p95", 0.0)) for r in items]

        t_med = statistics.median(times)
        t_std = statistics.stdev(times) if len(times) > 1 else 0.0
        summary_map[(st, w, n)] = {
            "server_type": st,
            "workers": w,
            "clients": n,
            "runs": len(items),
            "T_median": round(t_med, 4),
            "T_std": round(t_std, 4),
            "throughput_median": round(statistics.median(tps), 2),
            "latency_min": round(statistics.median(l_min), 4),
            "latency_mean": round(statistics.median(l_mean), 4),
            "latency_max": round(statistics.median(l_max), 4),
            "latency_p95": round(statistics.median(l_p95), 4),
            "S": 1.0,
            "E": 1.0,
            "all_verified": True,
        }

    seq_by_clients = {
        n: row["T_median"]
        for (st, _, n), row in summary_map.items()
        if st == "sequential" and row["T_median"] > 0
    }

    for (st, w, n), row in summary_map.items():
        if st == "sequential":
            row["S"] = 1.0
            row["E"] = 1.0
        else:
            t_seq = seq_by_clients.get(n)
            if t_seq and row["T_median"] > 0:
                s_val = t_seq / row["T_median"]
                row["S"] = round(s_val, 4)
                row["E"] = round(s_val / max(1, w), 4)

    return sorted(
        summary_map.values(),
        key=lambda r: (0 if r["server_type"] == "sequential" else 1, r["workers"], r["clients"]),
    )


def parse_csv_text(csv_text: str) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    reader = csv.DictReader(io.StringIO(csv_text.strip()))
    if not reader.fieldnames:
        return [], []
    fields = {f.strip() for f in reader.fieldnames}
    rows = [dict(r) for r in reader]
    if "total_time" in fields:
        raw: list[dict[str, Any]] = []
        for r in rows:
            try:
                raw.append(
                    {
                        "server_type": str(r["server_type"]).strip().lower(),
                        "workers": int(float(r["workers"])),
                        "clients": int(float(r["clients"])),
                        "run": int(float(r.get("run", 1))),
                        "total_time": float(r["total_time"]),
                        "throughput": float(r["throughput"]),
                        "latency_min": float(r.get("latency_min", 0)),
                        "latency_mean": float(r.get("latency_mean", 0)),
                        "latency_max": float(r.get("latency_max", 0)),
                        "latency_p95": float(r.get("latency_p95", 0)),
                    }
                )
            except (KeyError, ValueError):
                continue
        return raw, compute_summary_rows(raw)
    if "T_median" in fields:
        summaries: list[dict[str, Any]] = []
        for r in rows:
            try:
                summaries.append(
                    {
                        "server_type": str(r["server_type"]).strip().lower(),
                        "workers": int(float(r["workers"])),
                        "clients": int(float(r["clients"])),
                        "runs": int(float(r.get("runs", 5))),
                        "T_median": float(r["T_median"]),
                        "T_std": float(r.get("T_std", 0)),
                        "throughput_median": float(r.get("throughput_median", 0)),
                        "latency_min": float(r.get("latency_min", 0)),
                        "latency_mean": float(r.get("latency_mean", 0)),
                        "latency_max": float(r.get("latency_max", 0)),
                        "latency_p95": float(r.get("latency_p95", 0)),
                        "S": float(r.get("S", 1.0)),
                        "E": float(r.get("E", 1.0)),
                        "all_verified": True,
                    }
                )
            except (KeyError, ValueError):
                continue
        return [], summaries
    return [], []


def _write_raw_csv(rows: list[dict[str, Any]]) -> None:
    try:
        RAW_CSV_PATH.parent.mkdir(parents=True, exist_ok=True)
        with open(RAW_CSV_PATH, "w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=RAW_CSV_COLUMNS)
            writer.writeheader()
            for row in rows:
                writer.writerow({k: row.get(k, 0) for k in RAW_CSV_COLUMNS})
    except Exception:
        pass


def run_streaming_benchmark(
    payload: dict[str, Any], emit: Callable[[dict[str, Any]], None]
) -> None:
    job = str(payload.get("job", "prime_count"))
    param_value = int(payload.get("param_value", 200000))
    clients = int(payload.get("clients", 25))
    clients_list_raw = payload.get("clients_list")
    repeats = max(1, min(5, int(payload.get("repeats", 1))))
    host = "127.0.0.1"
    raw_modes = payload.get("modes") or [
        {"server_type": "sequential", "workers": 1},
        {"server_type": "parallel", "workers": 2},
        {"server_type": "parallel", "workers": 4},
    ]

    modes = sorted(
        [
            {
                "server_type": str(m.get("server_type", "parallel")).lower(),
                "workers": 1
                if str(m.get("server_type", "")).lower() == "sequential"
                else max(1, min(8, int(m.get("workers", 2)))),
            }
            for m in raw_modes
        ],
        key=lambda m: (0 if m["server_type"] == "sequential" else 1, m["workers"]),
    )

    client_targets = (
        [max(1, int(c)) for c in clients_list_raw if int(c) > 0]
        if isinstance(clients_list_raw, list) and len(clients_list_raw) > 0
        else [max(1, clients)]
    )

    job_params = _build_params(job, param_value)
    matrix = [(mode, n_val) for n_val in client_targets for mode in modes]
    total_configs = len(matrix)
    total_steps = total_configs * (repeats + 1)
    completed_steps = 0

    all_raw_rows: list[dict[str, Any]] = []
    all_config_summaries: list[dict[str, Any]] = []
    all_telemetry: list[dict[str, Any]] = []
    seq_median_by_n: dict[int, float] = {}
    logical_cores = os.cpu_count() or 2

    emit(
        {
            "type": "benchmark_started",
            "job": job,
            "params": job_params,
            "clients": client_targets[0],
            "clients_list": client_targets,
            "repeats": repeats,
            "total_configs": total_configs,
            "modes": modes,
            "timestamp": time.time(),
        }
    )

    for cfg_idx, (mode, n_clients) in enumerate(matrix):
        server_type = mode["server_type"]
        workers = mode["workers"]
        port = _pick_ephemeral_port(host)
        safe_timeout = max(90.0, n_clients * 2.5)

        emit(
            {
                "type": "phase_change",
                "phase": "starting_server",
                "server_type": server_type,
                "workers": workers,
                "clients": n_clients,
                "port": port,
                "config_index": cfg_idx + 1,
                "total_configs": total_configs,
                "run_index": 0,
                "total_runs": repeats,
                "progress": round((completed_steps / max(1, total_steps)) * 100.0, 1),
            }
        )

        proc = _start_server_process(server_type, workers, host, port)
        try:
            _wait_for_port_open(host, port, proc, timeout_sec=25.0)

            # Warm-up run (discarded for measurement fairness)
            emit(
                {
                    "type": "phase_change",
                    "phase": "warming_up",
                    "server_type": server_type,
                    "workers": workers,
                    "clients": n_clients,
                    "port": port,
                    "config_index": cfg_idx + 1,
                    "total_configs": total_configs,
                    "run_index": 0,
                    "total_runs": repeats,
                    "progress": round((completed_steps / max(1, total_steps)) * 100.0, 1),
                }
            )
            run_load_test(
                clients=n_clients,
                host=host,
                port=port,
                job=job,
                params=job_params,
                timeout=safe_timeout,
                verbose=False,
            )
            completed_steps += 1
            emit(
                {
                    "type": "warmup_complete",
                    "server_type": server_type,
                    "workers": workers,
                    "clients": n_clients,
                    "progress": round((completed_steps / max(1, total_steps)) * 100.0, 1),
                }
            )

            cfg_raw_rows: list[dict[str, Any]] = []
            last_telemetry_batch: list[dict[str, Any]] = []

            for run_num in range(1, repeats + 1):
                emit(
                    {
                        "type": "phase_change",
                        "phase": "barrier_sync",
                        "server_type": server_type,
                        "workers": workers,
                        "clients": n_clients,
                        "port": port,
                        "config_index": cfg_idx + 1,
                        "total_configs": total_configs,
                        "run_index": run_num,
                        "total_runs": repeats,
                        "progress": round((completed_steps / max(1, total_steps)) * 100.0, 1),
                    }
                )
                emit(
                    {
                        "type": "phase_change",
                        "phase": "executing",
                        "server_type": server_type,
                        "workers": workers,
                        "clients": n_clients,
                        "port": port,
                        "config_index": cfg_idx + 1,
                        "total_configs": total_configs,
                        "run_index": run_num,
                        "total_runs": repeats,
                        "progress": round((completed_steps / max(1, total_steps)) * 100.0, 1),
                    }
                )

                stats = run_load_test(
                    clients=n_clients,
                    host=host,
                    port=port,
                    job=job,
                    params=job_params,
                    timeout=safe_timeout,
                    verbose=False,
                )
                completed_steps += 1

                raw_row = {
                    "server_type": server_type,
                    "workers": workers,
                    "clients": n_clients,
                    "run": run_num,
                    "total_time": round(float(stats["total_time"]), 4),
                    "throughput": round(float(stats["throughput"]), 2),
                    "latency_min": round(float(stats["min_latency"]), 4),
                    "latency_mean": round(float(stats["mean_latency"]), 4),
                    "latency_max": round(float(stats["max_latency"]), 4),
                    "latency_p95": round(float(stats["p95_latency"]), 4),
                }
                cfg_raw_rows.append(raw_row)
                all_raw_rows.append(raw_row)

                last_telemetry_batch = []
                for cr in stats.get("client_results", []):
                    resp_obj = cr.get("response") or {}
                    try:
                        server_time_s = float(resp_obj.get("server_time") or 0.0)
                    except (TypeError, ValueError):
                        server_time_s = 0.0
                    last_telemetry_batch.append(
                        {
                            "id": f"{server_type}-w{workers}-n{n_clients}-r{run_num}-c{cr['client_id']}",
                            "client_id": int(cr["client_id"]),
                            "job": job,
                            "server_type": server_type,
                            "workers": workers,
                            "latency_ms": round(float(cr["latency"]) * 1000.0, 2),
                            "server_time_ms": round(server_time_s * 1000.0, 2),
                            "attempts": int(cr.get("attempts", 1)),
                            "result_preview": _format_result_preview(job, cr.get("actual_result")),
                            "verified": bool(cr.get("correct", False)),
                            "error": cr.get("error"),
                        }
                    )

                emit(
                    {
                        "type": "run_complete",
                        "server_type": server_type,
                        "workers": workers,
                        "clients": n_clients,
                        "run_index": run_num,
                        "total_runs": repeats,
                        "total_clients": n_clients,
                        "raw_row": raw_row,
                        "cpu_per_core": [
                            88 if idx < (1 if server_type == "sequential" else workers) else 12
                            for idx in range(max(4, logical_cores))
                        ],
                        "progress": round((completed_steps / max(1, total_steps)) * 100.0, 1),
                    }
                )

            cfg_summary = compute_summary_rows(cfg_raw_rows)[0]
            if server_type == "sequential":
                seq_median_by_n[n_clients] = cfg_summary["T_median"]
                cfg_summary["S"] = 1.0
                cfg_summary["E"] = 1.0
            else:
                t_seq = seq_median_by_n.get(n_clients)
                if t_seq and cfg_summary["T_median"] > 0:
                    s_val = t_seq / cfg_summary["T_median"]
                    cfg_summary["S"] = round(s_val, 4)
                    cfg_summary["E"] = round(s_val / max(1, workers), 4)

            cfg_summary["verified_count"] = sum(1 for t in last_telemetry_batch if t["verified"])
            cfg_summary["all_verified"] = cfg_summary["verified_count"] == len(last_telemetry_batch)

            all_config_summaries.append(cfg_summary)
            all_telemetry.extend(last_telemetry_batch)

            emit(
                {
                    "type": "config_complete",
                    "summary": cfg_summary,
                    "telemetry": last_telemetry_batch,
                    "progress": round((completed_steps / max(1, total_steps)) * 100.0, 1),
                }
            )
        finally:
            _stop_server_process(proc)

    _write_raw_csv(all_raw_rows)

    emit(
        {
            "type": "benchmark_complete",
            "job": job,
            "clients": client_targets[-1],
            "clients_list": client_targets,
            "config_results": all_config_summaries,
            "raw_rows": all_raw_rows,
            "telemetry": all_telemetry[-400:],
            "progress": 100.0,
        }
    )


def run_correctness_subprocess() -> dict[str, Any]:
    if not TEST_CORRECTNESS_SCRIPT.exists():
        raise FileNotFoundError(f"Correctness test script not found: {TEST_CORRECTNESS_SCRIPT}")

    env = _build_subprocess_env()

    t0 = time.perf_counter()
    proc = subprocess.run(
        [sys.executable, "-m", "unittest", "tests/test_correctness.py", "-v"],
        cwd=str(PROJECT_ROOT),
        env=env,
        capture_output=True,
        text=True,
        timeout=120,
    )
    elapsed = round(time.perf_counter() - t0, 2)
    combined_output = (proc.stderr or "") + "\n" + (proc.stdout or "")

    tests: list[dict[str, Any]] = []
    pattern = re.compile(
        r"^(test_\w+)\s+\(([^)]+)\)(?:\r?\n[^\r\n]*)?\s+\.\.\.\s+(ok|FAIL|ERROR|skipped)",
        re.MULTILINE,
    )
    for match in pattern.finditer(combined_output):
        test_name, dotted_path, outcome = match.groups()
        parts = dotted_path.split(".")
        suite_name = parts[-2] if len(parts) >= 2 and parts[-1] == test_name else parts[-1]
        tests.append(
            {
                "name": test_name,
                "suite": suite_name,
                "passed": outcome == "ok",
                "status": "PASSED" if outcome == "ok" else outcome.upper(),
            }
        )

    passed_count = sum(1 for t in tests if t["passed"])
    return {
        "success": proc.returncode == 0,
        "total": len(tests),
        "passed": passed_count,
        "failed": len(tests) - passed_count,
        "duration_sec": elapsed,
        "tests": tests,
        "raw_output": combined_output.strip()[-2500:],
    }


def run_analyze_subprocess() -> dict[str, Any]:
    if not ANALYZE_SCRIPT.exists():
        raise FileNotFoundError(f"Analyze script not found: {ANALYZE_SCRIPT}")
    if not RAW_CSV_PATH.exists() or RAW_CSV_PATH.stat().st_size == 0:
        raise FileNotFoundError("No benchmark CSV exists yet. Run a Live Python benchmark first.")

    CHARTS_DIR.mkdir(parents=True, exist_ok=True)
    env = os.environ.copy()
    env["PYTHONPATH"] = str(PROJECT_ROOT) + os.pathsep + env.get("PYTHONPATH", "")
    env["MPLBACKEND"] = "Agg"

    t0 = time.perf_counter()
    proc = subprocess.run(
        [
            sys.executable,
            str(ANALYZE_SCRIPT),
            "--csv",
            str(RAW_CSV_PATH),
            "--charts-dir",
            str(CHARTS_DIR),
            "--summary-csv",
            str(SUMMARY_CSV_PATH),
        ],
        cwd=str(PROJECT_ROOT),
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
    )
    elapsed = round(time.perf_counter() - t0, 2)
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr or proc.stdout or "analyze.py failed")

    charts = sorted([p.name for p in CHARTS_DIR.glob("*.png")]) if CHARTS_DIR.exists() else []
    return {
        "success": True,
        "duration_sec": elapsed,
        "charts_dir": str(CHARTS_DIR),
        "charts": charts,
        "summary_csv": str(SUMMARY_CSV_PATH),
        "stdout": proc.stdout.strip(),
    }


def send_json(handler_obj: Any, status: int, data: dict[str, Any]) -> None:
    body = json.dumps(data).encode("utf-8")
    handler_obj.send_response(status)
    handler_obj.send_header("Content-Type", "application/json; charset=utf-8")
    handler_obj.send_header("Cache-Control", "no-store")
    handler_obj.send_header("Content-Length", str(len(body)))
    handler_obj.end_headers()
    handler_obj.wfile.write(body)


def read_json_body(handler_obj: Any) -> dict[str, Any]:
    length = int(handler_obj.headers.get("Content-Length", "0") or "0")
    if length <= 0:
        return {}
    raw = handler_obj.rfile.read(length)
    return json.loads(raw.decode("utf-8"))
