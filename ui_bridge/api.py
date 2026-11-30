"""
ui_bridge/api.py — FastAPI + WebSocket bridge for the SyncBridge 3D PDC Client-Server UI.

Wraps the existing, untouched PDC codebase without modifying core benchmark fairness:
  - servers/sequential_server.py
  - servers/parallel_server.py
  - client/load_generator.py
  - tests/test_correctness.py
  - analysis/analyze.py
  - benchmarks/results/benchmark_results.csv
  - analysis/results_table.csv

100% Windows-safe: uses psutil process-tree teardown for ProcessPoolExecutor workers
and probes TCP port availability before every server launch.
"""

from __future__ import annotations

import asyncio
import csv
import hashlib
import io
import os
import platform
import re
import socket
import statistics
import subprocess
import sys
import time
from collections import defaultdict
from pathlib import Path
from typing import Any

import psutil
from fastapi import FastAPI, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field

# ---------------------------------------------------------------------------
# Project root & core imports (do NOT modify core PDC modules)
# ---------------------------------------------------------------------------
PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from client.load_generator import run_load_test  # noqa: E402

SEQ_SERVER_SCRIPT = PROJECT_ROOT / "servers" / "sequential_server.py"
PAR_SERVER_SCRIPT = PROJECT_ROOT / "servers" / "parallel_server.py"
TEST_CORRECTNESS_SCRIPT = PROJECT_ROOT / "tests" / "test_correctness.py"
ANALYZE_SCRIPT = PROJECT_ROOT / "analysis" / "analyze.py"
RESULTS_DIR = PROJECT_ROOT / "benchmarks" / "results"
RAW_CSV_PATH = RESULTS_DIR / "benchmark_results.csv"
SUMMARY_CSV_PATH = PROJECT_ROOT / "analysis" / "results_table.csv"
CHARTS_DIR = PROJECT_ROOT / "analysis" / "charts"
UI_SERVER_LOG = RESULTS_DIR / "ui_bridge_server.log"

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

app = FastAPI(
    title="SyncBridge PDC UI Bridge",
    description="Real-time WebSocket telemetry, benchmark orchestration, correctness runner & analysis bridge.",
    version="2.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def private_network_cors_middleware(request: Request, call_next: Any) -> Response:
    """Allow HTTPS frontends (e.g., Vercel) to connect cleanly to http://127.0.0.1:8000."""
    if request.method == "OPTIONS":
        req_headers = request.headers.get("access-control-request-headers", "*")
        return Response(
            status_code=204,
            headers={
                "Access-Control-Allow-Origin": "*",
                "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
                "Access-Control-Allow-Headers": req_headers or "*",
                "Access-Control-Allow-Private-Network": "true",
                "Access-Control-Max-Age": "86400",
            },
        )
    response = await call_next(request)
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Private-Network"] = "true"
    return response


# ---------------------------------------------------------------------------
# Pydantic Models
# ---------------------------------------------------------------------------
class ServerModeConfig(BaseModel):
    server_type: str = Field(..., pattern="^(sequential|parallel)$")
    workers: int = Field(default=1, ge=1, le=64)


class BenchmarkStartRequest(BaseModel):
    job: str = Field(default="prime_count", pattern="^(prime_count|matrix_mult|hash_chain)$")
    param_value: int | None = Field(default=None, ge=1)
    clients: int = Field(default=25, ge=1, le=500)
    clients_list: list[int] | None = Field(default=None)
    modes: list[ServerModeConfig] = Field(
        default_factory=lambda: [
            ServerModeConfig(server_type="sequential", workers=1),
            ServerModeConfig(server_type="parallel", workers=2),
            ServerModeConfig(server_type="parallel", workers=4),
        ]
    )
    repeats: int = Field(default=3, ge=1, le=10)
    host: str = Field(default="127.0.0.1")
    base_port: int = Field(default=65432, ge=1024, le=65500)
    save_to_csv: bool = Field(default=True)
    overwrite_csv: bool = Field(default=False)


class CsvUploadRequest(BaseModel):
    csv_content: str
    filename: str = "uploaded.csv"


# ---------------------------------------------------------------------------
# WebSocket Connection Manager & Global Run State
# ---------------------------------------------------------------------------
class TelemetryManager:
    def __init__(self) -> None:
        self.active_connections: set[WebSocket] = set()
        self.running: bool = False
        self.cancel_event = asyncio.Event()
        self.active_proc: subprocess.Popen[Any] | None = None
        self.active_task: asyncio.Task[Any] | None = None
        self.last_state: dict[str, Any] = {
            "status": "idle",
            "phase": "idle",
            "progress": 0.0,
        }
        self.latest_telemetry: list[dict[str, Any]] = []
        self.latest_config_results: list[dict[str, Any]] = []
        self.latest_raw_rows: list[dict[str, Any]] = []

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        self.active_connections.add(ws)
        await ws.send_json(
            {
                "type": "snapshot",
                "running": self.running,
                "state": self.last_state,
                "hardware": get_hardware_info(),
                "latest_config_results": self.latest_config_results,
                "latest_telemetry": self.latest_telemetry[-400:],
            }
        )

    def disconnect(self, ws: WebSocket) -> None:
        self.active_connections.discard(ws)

    async def broadcast(self, message: dict[str, Any]) -> None:
        stale: list[WebSocket] = []
        for ws in list(self.active_connections):
            try:
                await ws.send_json(message)
            except Exception:
                stale.append(ws)
        for ws in stale:
            self.active_connections.discard(ws)


manager = TelemetryManager()


# ---------------------------------------------------------------------------
# Hardware, CSV, and Subprocess Helpers
# ---------------------------------------------------------------------------
def get_hardware_info() -> dict[str, Any]:
    logical = os.cpu_count() or 1
    physical = psutil.cpu_count(logical=False) or max(1, logical // 2)
    ram_gb = round(psutil.virtual_memory().total / (1024**3), 1)
    return {
        "os": f"{platform.system()} {platform.release()}",
        "platform_detail": platform.platform(),
        "python_version": platform.python_version(),
        "physical_cores": physical,
        "logical_cores": logical,
        "cpu_brand": platform.processor() or platform.machine(),
        "ram_gb": ram_gb,
        "project_root": str(PROJECT_ROOT),
        "runtime": "local-python",
    }


def _build_params(job: str, param_value: int | None) -> dict[str, Any]:
    if job == "prime_count":
        return {"n": param_value if param_value is not None else 200_000}
    if job == "matrix_mult":
        return {"size": param_value if param_value is not None else 150}
    if job == "hash_chain":
        return {"rounds": param_value if param_value is not None else 500_000}
    return {}


def _format_result_preview(job: str, actual: Any) -> str:
    if actual is None:
        return "—"
    if job == "matrix_mult" and isinstance(actual, list) and actual and isinstance(actual[0], list):
        rows = len(actual)
        cols = len(actual[0])
        sample = f"{actual[0][0]:.6f}:{actual[-1][-1]:.6f}"
        digest = hashlib.sha256(sample.encode("utf-8")).hexdigest()[:10]
        return f"matrix[{rows}x{cols}] #{digest}"
    if isinstance(actual, str) and len(actual) > 24:
        return f"{actual[:14]}…{actual[-8:]}"
    return str(actual)


def _is_port_free(host: str, port: int) -> bool:
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind((host, port))
        return True
    except OSError:
        return False
    finally:
        try:
            sock.close()
        except OSError:
            pass


def _pick_available_port(host: str, preferred_port: int, offset_limit: int = 30) -> int:
    for _ in range(15):
        if _is_port_free(host, preferred_port):
            return preferred_port
        time.sleep(0.1)

    for offset in range(1, offset_limit + 1):
        candidate = preferred_port + offset
        if candidate < 65535 and _is_port_free(host, candidate):
            return candidate
    raise RuntimeError(f"No free TCP port available near {host}:{preferred_port}")


def _wait_for_port_open(
    host: str,
    port: int,
    proc: subprocess.Popen[Any],
    timeout: float = 20.0,
) -> float:
    t0 = time.perf_counter()
    while time.perf_counter() - t0 < timeout:
        if proc.poll() is not None:
            raise RuntimeError(f"Server exited prematurely with code {proc.returncode}")
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        s.settimeout(0.25)
        try:
            s.connect((host, port))
            return round(time.perf_counter() - t0, 3)
        except OSError:
            time.sleep(0.1)
        finally:
            try:
                s.close()
            except OSError:
                pass
    raise TimeoutError(f"Server did not open {host}:{port} within {timeout:.1f}s")


def _stop_server_process(proc: subprocess.Popen[Any] | None) -> None:
    if proc is None:
        return
    try:
        if proc.poll() is None:
            try:
                parent = psutil.Process(proc.pid)
                children = parent.children(recursive=True)
                for child in children:
                    try:
                        child.terminate()
                    except psutil.NoSuchProcess:
                        pass
                parent.terminate()
                _, alive = psutil.wait_procs([parent, *children], timeout=3.0)
                for p in alive:
                    try:
                        p.kill()
                    except psutil.NoSuchProcess:
                        pass
            except psutil.NoSuchProcess:
                pass
        try:
            proc.wait(timeout=2.0)
        except subprocess.TimeoutExpired:
            proc.kill()
    except Exception:
        pass


def _start_server_process(
    server_type: str,
    workers: int,
    host: str,
    port: int,
) -> subprocess.Popen[Any]:
    script = SEQ_SERVER_SCRIPT if server_type == "sequential" else PAR_SERVER_SCRIPT
    if not script.exists():
        raise FileNotFoundError(f"Server script not found: {script}")

    cmd = [sys.executable, str(script), "--host", host, "--port", str(port)]
    if server_type == "parallel":
        cmd.extend(["--workers", str(workers)])

    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    log_handle = open(UI_SERVER_LOG, "a", encoding="utf-8")
    log_handle.write(f"\n=== UI Bridge Launch: {server_type} (workers={workers}) on {host}:{port} ===\n")
    log_handle.flush()

    env = os.environ.copy()
    env["PYTHONPATH"] = str(PROJECT_ROOT) + os.pathsep + env.get("PYTHONPATH", "")

    creationflags = subprocess.CREATE_NEW_PROCESS_GROUP if sys.platform == "win32" else 0
    proc = subprocess.Popen(
        cmd,
        cwd=str(PROJECT_ROOT),
        env=env,
        stdout=log_handle,
        stderr=subprocess.STDOUT,
        creationflags=creationflags,
    )
    log_handle.close()
    return proc


def _safe_float(val: Any, default: float = 0.0) -> float:
    try:
        if val is None or val == "":
            return default
        return float(val)
    except (ValueError, TypeError):
        return default


def _safe_int(val: Any, default: int = 0) -> int:
    try:
        if val is None or val == "":
            return default
        return int(float(val))
    except (ValueError, TypeError):
        return default


def compute_summary_from_raw(raw_rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    if not raw_rows:
        return []

    buckets: dict[tuple[str, int, int], list[dict[str, Any]]] = defaultdict(list)
    for row in raw_rows:
        st = str(row.get("server_type", "sequential")).strip().lower()
        workers = _safe_int(row.get("workers"), 1)
        clients = _safe_int(row.get("clients"), 0)
        if clients <= 0:
            continue
        buckets[(st, workers, clients)].append(row)

    grouped: list[dict[str, Any]] = []
    seq_median_by_clients: dict[int, float] = {}

    for (st, workers, clients), items in sorted(
        buckets.items(), key=lambda x: (0 if x[0][0] == "sequential" else 1, x[0][1], x[0][2])
    ):
        times = [_safe_float(r.get("total_time")) for r in items]
        tps = [_safe_float(r.get("throughput")) for r in items]
        l_min = [_safe_float(r.get("latency_min")) for r in items]
        l_mean = [_safe_float(r.get("latency_mean")) for r in items]
        l_max = [_safe_float(r.get("latency_max")) for r in items]
        l_p95 = [_safe_float(r.get("latency_p95")) for r in items]

        t_med = round(statistics.median(times), 4)
        t_std = round(statistics.stdev(times), 4) if len(times) > 1 else 0.0
        tp_med = round(statistics.median(tps), 2)

        if st == "sequential":
            seq_median_by_clients[clients] = t_med

        grouped.append(
            {
                "server_type": st,
                "workers": workers,
                "clients": clients,
                "runs": len(items),
                "T_median": t_med,
                "T_std": t_std,
                "throughput_median": tp_med,
                "latency_min": round(statistics.median(l_min), 4),
                "latency_mean": round(statistics.median(l_mean), 4),
                "latency_max": round(statistics.median(l_max), 4),
                "latency_p95": round(statistics.median(l_p95), 4),
                "S": 1.0,
                "E": 1.0,
            }
        )

    for row in grouped:
        if row["server_type"] == "sequential":
            row["S"] = 1.0
            row["E"] = 1.0
        else:
            t_seq = seq_median_by_clients.get(row["clients"])
            if t_seq and row["T_median"] > 0:
                s = round(t_seq / row["T_median"], 4)
                e = round(s / row["workers"], 4) if row["workers"] > 0 else 1.0
            else:
                s = 1.0
                e = round(1.0 / max(1, row["workers"]), 4)
            row["S"] = s
            row["E"] = e

    return grouped


def parse_csv_text(text: str) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    reader = csv.DictReader(io.StringIO(text.strip()))
    if not reader.fieldnames:
        return [], []

    fields = {f.strip() for f in reader.fieldnames}
    rows = [dict(r) for r in reader]

    if "T_median" in fields:
        summary_rows: list[dict[str, Any]] = []
        for r in rows:
            summary_rows.append(
                {
                    "server_type": str(r.get("server_type", "sequential")).strip().lower(),
                    "workers": _safe_int(r.get("workers"), 1),
                    "clients": _safe_int(r.get("clients"), 0),
                    "runs": _safe_int(r.get("runs"), 5),
                    "T_median": round(_safe_float(r.get("T_median")), 4),
                    "T_std": round(_safe_float(r.get("T_std")), 4),
                    "throughput_median": round(_safe_float(r.get("throughput_median")), 2),
                    "latency_min": round(_safe_float(r.get("latency_min")), 4),
                    "latency_mean": round(_safe_float(r.get("latency_mean")), 4),
                    "latency_max": round(_safe_float(r.get("latency_max")), 4),
                    "latency_p95": round(_safe_float(r.get("latency_p95")), 4),
                    "S": round(_safe_float(r.get("S"), 1.0), 4),
                    "E": round(_safe_float(r.get("E"), 1.0), 4),
                }
            )
        return [], summary_rows

    raw_rows: list[dict[str, Any]] = []
    for r in rows:
        raw_rows.append(
            {
                "server_type": str(r.get("server_type", "sequential")).strip().lower(),
                "workers": _safe_int(r.get("workers"), 1),
                "clients": _safe_int(r.get("clients"), 0),
                "run": _safe_int(r.get("run"), 1),
                "total_time": round(_safe_float(r.get("total_time")), 4),
                "throughput": round(_safe_float(r.get("throughput")), 2),
                "latency_min": round(_safe_float(r.get("latency_min")), 4),
                "latency_mean": round(_safe_float(r.get("latency_mean")), 4),
                "latency_max": round(_safe_float(r.get("latency_max")), 4),
                "latency_p95": round(_safe_float(r.get("latency_p95")), 4),
            }
        )
    return raw_rows, compute_summary_from_raw(raw_rows)


def _write_raw_csv_rows(rows: list[dict[str, Any]], overwrite: bool = False) -> None:
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    write_header = overwrite or not RAW_CSV_PATH.exists() or RAW_CSV_PATH.stat().st_size == 0
    mode = "w" if overwrite else "a"
    with open(RAW_CSV_PATH, mode, newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=RAW_CSV_COLUMNS)
        if write_header:
            writer.writeheader()
        for row in rows:
            writer.writerow({k: row.get(k, 0) for k in RAW_CSV_COLUMNS})
        f.flush()


# ---------------------------------------------------------------------------
# Benchmark Execution Pipeline (Supports Single-N AND Full 16-Config Matrix!)
# ---------------------------------------------------------------------------
async def _execute_benchmark_pipeline(req: BenchmarkStartRequest) -> None:
    manager.running = True
    manager.cancel_event.clear()
    manager.latest_telemetry = []
    manager.latest_config_results = []
    manager.latest_raw_rows = []

    job_params = _build_params(req.job, req.param_value)
    modes = sorted(
        req.modes,
        key=lambda m: (0 if m.server_type == "sequential" else 1, m.workers),
    )
    client_targets = (
        [c for c in req.clients_list if c > 0]
        if (req.clients_list and len(req.clients_list) > 0)
        else [req.clients]
    )

    # Run all modes per client count so sequential baseline T_seq(N) is ready first for each N
    matrix: list[tuple[ServerModeConfig, int]] = []
    for n_val in client_targets:
        for mode in modes:
            matrix.append((mode, n_val))

    total_configs = len(matrix)
    total_steps = total_configs * (req.repeats + 1)
    completed_steps = 0
    seq_median_by_n: dict[int, float] = {}

    try:
        await manager.broadcast(
            {
                "type": "benchmark_started",
                "job": req.job,
                "params": job_params,
                "clients": client_targets[0],
                "clients_list": client_targets,
                "repeats": req.repeats,
                "total_configs": total_configs,
                "modes": [m.model_dump() for m in modes],
                "timestamp": time.time(),
            }
        )

        if req.save_to_csv and req.overwrite_csv:
            _write_raw_csv_rows([], overwrite=True)

        for cfg_idx, (mode, n_clients) in enumerate(matrix):
            if manager.cancel_event.is_set():
                raise asyncio.CancelledError()

            workers = 1 if mode.server_type == "sequential" else mode.workers
            safe_timeout = max(120.0, n_clients * 3.5)
            active_port = await asyncio.to_thread(_pick_available_port, req.host, req.base_port)

            manager.last_state = {
                "status": "running",
                "phase": "starting_server",
                "server_type": mode.server_type,
                "workers": workers,
                "clients": n_clients,
                "port": active_port,
                "config_index": cfg_idx + 1,
                "total_configs": total_configs,
                "run_index": 0,
                "total_runs": req.repeats,
                "progress": round((completed_steps / max(1, total_steps)) * 100.0, 1),
            }
            await manager.broadcast({"type": "phase_change", **manager.last_state})

            proc = await asyncio.to_thread(
                _start_server_process, mode.server_type, workers, req.host, active_port
            )
            manager.active_proc = proc

            try:
                startup_sec = await asyncio.to_thread(
                    _wait_for_port_open, req.host, active_port, proc, 25.0
                )
                await manager.broadcast(
                    {
                        "type": "server_ready",
                        "server_type": mode.server_type,
                        "workers": workers,
                        "clients": n_clients,
                        "host": req.host,
                        "port": active_port,
                        "startup_time": startup_sec,
                    }
                )

                # --- Warm-up run (discarded) ---
                if manager.cancel_event.is_set():
                    raise asyncio.CancelledError()

                manager.last_state.update(
                    {
                        "phase": "warming_up",
                        "run_index": 0,
                        "progress": round((completed_steps / max(1, total_steps)) * 100.0, 1),
                    }
                )
                await manager.broadcast({"type": "phase_change", **manager.last_state})

                await asyncio.to_thread(
                    run_load_test,
                    clients=n_clients,
                    host=req.host,
                    port=active_port,
                    job=req.job,
                    params=job_params,
                    timeout=safe_timeout,
                    verbose=False,
                )
                completed_steps += 1
                await manager.broadcast(
                    {
                        "type": "warmup_complete",
                        "server_type": mode.server_type,
                        "workers": workers,
                        "clients": n_clients,
                        "progress": round((completed_steps / max(1, total_steps)) * 100.0, 1),
                    }
                )

                # --- Timed repetitions ---
                run_rows: list[dict[str, Any]] = []
                last_run_result: dict[str, Any] | None = None

                for run_num in range(1, req.repeats + 1):
                    if manager.cancel_event.is_set():
                        raise asyncio.CancelledError()

                    manager.last_state.update(
                        {
                            "phase": "barrier_sync",
                            "run_index": run_num,
                            "progress": round((completed_steps / max(1, total_steps)) * 100.0, 1),
                        }
                    )
                    await manager.broadcast({"type": "phase_change", **manager.last_state})
                    await asyncio.sleep(0.15)

                    manager.last_state.update({"phase": "executing"})
                    await manager.broadcast({"type": "phase_change", **manager.last_state})

                    done_flag = asyncio.Event()
                    run_t0 = time.perf_counter()

                    async def _live_ticker() -> None:
                        while not done_flag.is_set():
                            cpu_cores = psutil.cpu_percent(interval=None, percpu=True)
                            elapsed = round(time.perf_counter() - run_t0, 2)
                            await manager.broadcast(
                                {
                                    "type": "execution_tick",
                                    "server_type": mode.server_type,
                                    "workers": workers,
                                    "clients": n_clients,
                                    "run_index": run_num,
                                    "elapsed_sec": elapsed,
                                    "cpu_per_core": cpu_cores,
                                }
                            )
                            await asyncio.sleep(0.35)

                    ticker_task = asyncio.create_task(_live_ticker())
                    try:
                        res = await asyncio.to_thread(
                            run_load_test,
                            clients=n_clients,
                            host=req.host,
                            port=active_port,
                            job=req.job,
                            params=job_params,
                            timeout=safe_timeout,
                            verbose=False,
                        )
                    finally:
                        done_flag.set()
                        ticker_task.cancel()
                        try:
                            await ticker_task
                        except asyncio.CancelledError:
                            pass

                    last_run_result = res
                    completed_steps += 1

                    manager.last_state.update(
                        {
                            "phase": "verifying",
                            "progress": round((completed_steps / max(1, total_steps)) * 100.0, 1),
                        }
                    )
                    await manager.broadcast({"type": "phase_change", **manager.last_state})

                    row = {
                        "server_type": mode.server_type,
                        "workers": workers,
                        "clients": n_clients,
                        "run": run_num,
                        "total_time": round(float(res["total_time"]), 4),
                        "throughput": round(float(res["throughput"]), 2),
                        "latency_min": round(float(res["min_latency"]), 4),
                        "latency_mean": round(float(res["mean_latency"]), 4),
                        "latency_max": round(float(res["max_latency"]), 4),
                        "latency_p95": round(float(res["p95_latency"]), 4),
                    }
                    run_rows.append(row)
                    manager.latest_raw_rows.append(row)

                    if req.save_to_csv:
                        await asyncio.to_thread(_write_raw_csv_rows, [row], False)

                    await manager.broadcast(
                        {
                            "type": "run_complete",
                            "row": row,
                            "all_correct": bool(res["all_correct"]),
                            "correct_count": int(res["correct_count"]),
                            "total_clients": int(res["total_clients"]),
                            "progress": round((completed_steps / max(1, total_steps)) * 100.0, 1),
                        }
                    )

                    if run_num < req.repeats:
                        await asyncio.sleep(0.3)

                telemetry_batch: list[dict[str, Any]] = []
                if last_run_result:
                    for cr in last_run_result.get("client_results", []):
                        resp_obj = cr.get("response") or {}
                        server_time_s = _safe_float(resp_obj.get("server_time"), 0.0)
                        telemetry_batch.append(
                            {
                                "id": f"{mode.server_type}-w{workers}-n{n_clients}-c{cr['client_id']}",
                                "client_id": int(cr["client_id"]),
                                "job": req.job,
                                "server_type": mode.server_type,
                                "workers": workers,
                                "latency_ms": round(float(cr["latency"]) * 1000.0, 2),
                                "server_time_ms": round(server_time_s * 1000.0, 2),
                                "attempts": int(cr.get("attempts", 1)),
                                "result_preview": _format_result_preview(
                                    req.job, cr.get("actual_result")
                                ),
                                "verified": bool(cr.get("correct", False)),
                                "error": cr.get("error"),
                            }
                        )
                    manager.latest_telemetry.extend(telemetry_batch)
                    if len(manager.latest_telemetry) > 600:
                        manager.latest_telemetry = manager.latest_telemetry[-600:]

                times = [r["total_time"] for r in run_rows]
                t_med = round(statistics.median(times), 4)
                t_std = round(statistics.stdev(times), 4) if len(times) > 1 else 0.0
                tp_med = round(statistics.median([r["throughput"] for r in run_rows]), 2)
                lat_min_med = round(statistics.median([r["latency_min"] for r in run_rows]), 4)
                lat_mean_med = round(statistics.median([r["latency_mean"] for r in run_rows]), 4)
                lat_max_med = round(statistics.median([r["latency_max"] for r in run_rows]), 4)
                lat_p95_med = round(statistics.median([r["latency_p95"] for r in run_rows]), 4)

                if mode.server_type == "sequential":
                    seq_median_by_n[n_clients] = t_med
                    speedup = 1.0
                    efficiency = 1.0
                else:
                    seq_t = seq_median_by_n.get(n_clients)
                    speedup = round(seq_t / t_med, 4) if (seq_t and t_med > 0) else 1.0
                    efficiency = round(speedup / workers, 4) if workers > 0 else 1.0

                verified_count = (
                    int(last_run_result["correct_count"]) if last_run_result else n_clients
                )
                all_verified = (
                    bool(last_run_result["all_correct"]) if last_run_result else True
                )

                cfg_summary = {
                    "server_type": mode.server_type,
                    "workers": workers,
                    "clients": n_clients,
                    "runs": len(run_rows),
                    "T_median": t_med,
                    "T_std": t_std,
                    "throughput_median": tp_med,
                    "latency_min": lat_min_med,
                    "latency_mean": lat_mean_med,
                    "latency_max": lat_max_med,
                    "latency_p95": lat_p95_med,
                    "S": speedup,
                    "E": efficiency,
                    "verified_count": verified_count,
                    "all_verified": all_verified,
                }
                manager.latest_config_results.append(cfg_summary)

                await manager.broadcast(
                    {
                        "type": "config_complete",
                        "summary": cfg_summary,
                        "telemetry": telemetry_batch,
                        "progress": round((completed_steps / max(1, total_steps)) * 100.0, 1),
                    }
                )
            finally:
                await asyncio.to_thread(_stop_server_process, proc)
                manager.active_proc = None
                await asyncio.sleep(0.3)

        manager.last_state = {
            "status": "completed",
            "phase": "verified",
            "progress": 100.0,
        }
        await manager.broadcast(
            {
                "type": "benchmark_complete",
                "job": req.job,
                "params": job_params,
                "clients": client_targets[-1],
                "clients_list": client_targets,
                "config_results": manager.latest_config_results,
                "telemetry": manager.latest_telemetry,
                "raw_rows": manager.latest_raw_rows,
                "all_verified": all(c["all_verified"] for c in manager.latest_config_results),
            }
        )

    except asyncio.CancelledError:
        manager.last_state = {"status": "cancelled", "phase": "idle", "progress": 0.0}
        await manager.broadcast({"type": "benchmark_cancelled"})
    except Exception as exc:
        manager.last_state = {
            "status": "error",
            "phase": "error",
            "error": str(exc),
            "progress": 0.0,
        }
        await manager.broadcast({"type": "benchmark_error", "error": str(exc)})
    finally:
        if manager.active_proc is not None:
            await asyncio.to_thread(_stop_server_process, manager.active_proc)
            manager.active_proc = None
        manager.running = False


# ---------------------------------------------------------------------------
# Correctness Test Suite & Analysis Chart Generator Helpers
# ---------------------------------------------------------------------------
def _run_correctness_subprocess() -> dict[str, Any]:
    if not TEST_CORRECTNESS_SCRIPT.exists():
        raise FileNotFoundError(f"Correctness test script not found: {TEST_CORRECTNESS_SCRIPT}")

    env = os.environ.copy()
    env["PYTHONPATH"] = str(PROJECT_ROOT) + os.pathsep + env.get("PYTHONPATH", "")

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

    # Parse verbose unittest output (handles both single-line and multi-line docstring entries in Python 3.10-3.12+)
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


def _run_analyze_subprocess() -> dict[str, Any]:
    if not ANALYZE_SCRIPT.exists():
        raise FileNotFoundError(f"Analyze script not found: {ANALYZE_SCRIPT}")
    if not RAW_CSV_PATH.exists() or RAW_CSV_PATH.stat().st_size == 0:
        raise FileNotFoundError("No benchmark_results.csv exists yet. Run a benchmark first.")

    env = os.environ.copy()
    env["PYTHONPATH"] = str(PROJECT_ROOT) + os.pathsep + env.get("PYTHONPATH", "")

    t0 = time.perf_counter()
    proc = subprocess.run(
        [sys.executable, str(ANALYZE_SCRIPT), "--csv", str(RAW_CSV_PATH)],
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


# ---------------------------------------------------------------------------
# REST & WebSocket Endpoints
# ---------------------------------------------------------------------------
@app.get("/api/health")
async def health_check() -> dict[str, Any]:
    return {
        "status": "ok",
        "running": manager.running,
        "hardware": get_hardware_info(),
        "has_raw_csv": RAW_CSV_PATH.exists() and RAW_CSV_PATH.stat().st_size > 0,
        "has_summary_csv": SUMMARY_CSV_PATH.exists() and SUMMARY_CSV_PATH.stat().st_size > 0,
    }


@app.get("/api/results")
async def get_results() -> dict[str, Any]:
    raw_rows: list[dict[str, Any]] = []
    summary_rows: list[dict[str, Any]] = []
    source = "none"

    if RAW_CSV_PATH.exists() and RAW_CSV_PATH.stat().st_size > 0:
        text = RAW_CSV_PATH.read_text(encoding="utf-8")
        raw_rows, summary_rows = parse_csv_text(text)
        source = "benchmarks/results/benchmark_results.csv"
    elif SUMMARY_CSV_PATH.exists() and SUMMARY_CSV_PATH.stat().st_size > 0:
        text = SUMMARY_CSV_PATH.read_text(encoding="utf-8")
        _, summary_rows = parse_csv_text(text)
        source = "analysis/results_table.csv"

    return {
        "source": source,
        "has_data": len(summary_rows) > 0,
        "raw_rows": raw_rows,
        "summary_rows": summary_rows,
    }


@app.post("/api/results/upload-csv")
async def upload_csv(req: CsvUploadRequest) -> dict[str, Any]:
    raw_rows, summary_rows = parse_csv_text(req.csv_content)
    if not summary_rows:
        raise HTTPException(
            status_code=400,
            detail="Could not parse valid benchmark rows from CSV.",
        )
    return {
        "source": req.filename,
        "has_data": True,
        "raw_rows": raw_rows,
        "summary_rows": summary_rows,
    }


@app.get("/api/results/export")
async def export_csv() -> PlainTextResponse:
    if RAW_CSV_PATH.exists() and RAW_CSV_PATH.stat().st_size > 0:
        content = RAW_CSV_PATH.read_text(encoding="utf-8")
        return PlainTextResponse(
            content=content,
            media_type="text/csv",
            headers={"Content-Disposition": 'attachment; filename="benchmark_results.csv"'},
        )

    if manager.latest_raw_rows:
        buf = io.StringIO()
        writer = csv.DictWriter(buf, fieldnames=RAW_CSV_COLUMNS)
        writer.writeheader()
        for r in manager.latest_raw_rows:
            writer.writerow({k: r.get(k, 0) for k in RAW_CSV_COLUMNS})
        return PlainTextResponse(
            content=buf.getvalue(),
            media_type="text/csv",
            headers={"Content-Disposition": 'attachment; filename="benchmark_results.csv"'},
        )

    raise HTTPException(status_code=404, detail="No benchmark CSV results available yet.")


@app.post("/api/benchmark/start")
async def start_benchmark(req: BenchmarkStartRequest) -> dict[str, Any]:
    if manager.running:
        raise HTTPException(status_code=409, detail="A benchmark is already running.")
    if not req.modes:
        raise HTTPException(status_code=400, detail="At least one server mode must be selected.")

    manager.active_task = asyncio.create_task(_execute_benchmark_pipeline(req))
    return {
        "status": "started",
        "modes": len(req.modes),
        "clients": req.clients,
        "clients_list": req.clients_list,
    }


@app.post("/api/benchmark/stop")
async def stop_benchmark() -> dict[str, Any]:
    if not manager.running:
        return {"status": "idle"}

    manager.cancel_event.set()
    if manager.active_proc is not None:
        await asyncio.to_thread(_stop_server_process, manager.active_proc)
        manager.active_proc = None
    if manager.active_task is not None and not manager.active_task.done():
        manager.active_task.cancel()
    return {"status": "stopping"}


@app.post("/api/tests/run-correctness")
async def run_correctness_suite() -> dict[str, Any]:
    if manager.running:
        raise HTTPException(status_code=409, detail="Wait for active benchmark to finish first.")
    try:
        return await asyncio.to_thread(_run_correctness_subprocess)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/analysis/generate-charts")
async def generate_analysis_charts() -> dict[str, Any]:
    try:
        return await asyncio.to_thread(_run_analyze_subprocess)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.websocket("/ws/telemetry")
async def telemetry_websocket(ws: WebSocket) -> None:
    await manager.connect(ws)
    try:
        while True:
            msg = await ws.receive_text()
            if msg == "ping":
                await ws.send_text("pong")
    except WebSocketDisconnect:
        manager.disconnect(ws)
    except Exception:
        manager.disconnect(ws)


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "ui_bridge.api:app",
        host="127.0.0.1",
        port=8000,
        reload=False,
        log_level="info",
    )
