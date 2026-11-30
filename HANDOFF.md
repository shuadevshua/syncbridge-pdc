# 🤝 Project Handoff Document

**Project:** Sequential vs. Parallel Multi-Core Client-Server Processing  
**Course:** Parallel and Distributed Computing (PDC) Laboratory, DLSU-Dasmariñas  
**Handed off by:** David Russell O. Thomas (Project Leader)  
**Date:** November 22, 2026

---

## 1. What This Project Is

A benchmarking system that compares two TCP servers running CPU-heavy jobs:

- **Sequential server** — handles one request at a time (baseline)
- **Parallel server** — master-worker design using `ProcessPoolExecutor` across CPU cores

A load generator fires simultaneous requests at each server. We measure Execution Time (T), Speedup (S = T_seq / T_par), and Efficiency (E = S / p) to show the benefit (and cost) of multi-core parallelism.

> Refer to the full plan at the original [`plan.md`](file:///c:/Users/david/Downloads/plan.md) for all design rationale and methodology.

---

## 2. Current Status — What's Done ✅

All **core code** (Phases 1–5 from the plan) is implemented and **verified working**:

| Component | File | Status |
|---|---|---|
| Protocol helpers | `common/protocol.py` | ✅ Done — 4-byte length-prefixed JSON framing |
| Workload functions | `common/workloads.py` | ✅ Done — `prime_count`, `matrix_mult`, `hash_chain` |
| Sequential server | `servers/sequential_server.py` | ✅ Done & tested |
| Parallel server | `servers/parallel_server.py` | ✅ Done & tested — `--workers p` flag, warm-up phase |
| Load generator | `client/load_generator.py` | ✅ Done — barrier sync, latency stats, correctness verification |
| Benchmark runner | `benchmarks/run_benchmarks.py` | ✅ Done — automates all 16 configs × 5 reps |
| Analysis & charts | `analysis/analyze.py` | ✅ Done — computes S, E, generates 4 PNG charts |
| Correctness tests | `tests/test_correctness.py` | ✅ Done — cross-server consistency checks |
| README | `README.md` | ✅ Done |
| Dependencies | `requirements.txt` | ✅ Done (`matplotlib`, `pandas`) |

**End-to-end test results (Nov 12):**
- Sequential server: 5/5 requests correct ✓
- Parallel server (2 workers): 5/5 requests correct ✓
- Load generator barrier sync, latency stats, result verification: all working ✓

---

## 3. What's Left To Do ❌

### Phase 6: Run the Benchmarks (Priority: HIGH)
Benchmarks have **NOT been run yet**. The automation script is ready — just execute it.

```bash
cd "c:\Users\david\Desktop\pp final project\pdc-client-server"
pip install -r requirements.txt
python benchmarks/run_benchmarks.py --job prime_count --repeats 5
```

This will:
- Run 16 configs (Sequential + Parallel 2/4/8 workers × 10/25/50/100 clients)
- 6 runs each (1 warm-up discarded + 5 timed)
- Save results to `benchmarks/results/benchmark_results.csv`
- **Takes a long time** (~80+ minutes with default params since each job ≈ 1s)

> ⚠️ **Important:** Close other heavy apps, plug in laptop, set power plan to "High Performance". See Section 7 of `plan.md` for full methodology.

### Phase 7: Analysis & Reporting (Priority: HIGH)
After benchmarks finish:

```bash
python analysis/analyze.py
```

This generates:
- `analysis/charts/time_vs_clients.png`
- `analysis/charts/speedup_vs_workers.png`
- `analysis/charts/efficiency_vs_workers.png`
- `analysis/charts/throughput_vs_clients.png`
- `analysis/results_table.csv`

### Deliverables Still Needed
- [ ] **Run benchmarks** — `python benchmarks/run_benchmarks.py`
- [ ] **Generate charts** — `python analysis/analyze.py`
- [ ] **Written analysis** — HoL blocking evidence, core utilization, overhead discussion, GIL vs multiprocessing explanation, limits of scaling
- [ ] **Final project report / presentation**
- [ ] **Live demo script** — start sequential → run 25 clients → start parallel → run again → compare

---

## 4. Project Structure

```
pdc-client-server/
├── README.md                        # Full usage instructions
├── requirements.txt                 # pip install -r requirements.txt
├── common/
│   ├── protocol.py                  # 4-byte length-prefixed JSON send/recv
│   └── workloads.py                 # 3 CPU-bound jobs (shared by both servers)
├── servers/
│   ├── sequential_server.py         # Baseline — single process, single thread
│   └── parallel_server.py           # Master + ProcessPoolExecutor(--workers p)
├── client/
│   └── load_generator.py            # N concurrent clients with barrier sync
├── benchmarks/
│   ├── run_benchmarks.py            # Automates all 16 configs × 5 reps
│   └── results/                     # CSV output goes here (empty for now)
├── analysis/
│   └── analyze.py                   # Computes S & E, makes 4 charts
└── tests/
    └── test_correctness.py          # Same input → same output on both servers
```

---

## 5. How To Run Each Component

### Prerequisites
```bash
# Python 3.10+ required
pip install -r requirements.txt
```

### Sequential Server
```bash
python servers/sequential_server.py --host 127.0.0.1 --port 65432
```

### Parallel Server
```bash
python servers/parallel_server.py --host 127.0.0.1 --port 65432 --workers 4
```

### Load Generator (with a server already running)
```bash
python client/load_generator.py --clients 25 --job prime_count --port 65432
```

### Full Benchmark Suite
```bash
python benchmarks/run_benchmarks.py --job prime_count --repeats 5
```

### Analysis
```bash
python analysis/analyze.py
```

### Correctness Tests
```bash
python -m pytest tests/test_correctness.py -v
```

---

## 6. Task Assignment (from plan)

| Member | Responsibilities |
|---|---|
| **David Russell O. Thomas** (Leader) | Overall architecture, parallel server, integration, final report |
| **Joshua S. Catabay** | Sequential server, protocol and workload modules, correctness tests |
| **Andrew B. Valenzuela** | Load generator, benchmark automation, analysis and charts |
| **Genenis Makabenta** | UI & visualization, 3D hardware stage, telemetry interface, and QA testing |

---

## 7. Key Design Decisions To Know

1. **Master never computes.** The parallel server accepts connections and dispatches via threads. CPU work runs in separate worker *processes* to bypass the GIL.

2. **Same job function for both servers.** Both import from `common/workloads.py` so comparisons are fair.

3. **Barrier-synced burst traffic.** The load generator uses `threading.Barrier` so all N clients fire at the same instant.

4. **Windows-safe.** All multiprocessing code uses `if __name__ == "__main__"` guards and top-level picklable functions.

5. **Deterministic results.** Fixed random seed (42) for `matrix_mult`, fixed seed string for `hash_chain`. Same params always produce the same result — this is how correctness verification works.

---

## 8. Known Issues / Watch Out For

- **Port conflicts** — If a previous server didn't shut down cleanly, the port may still be in use. Wait a few seconds or use a different `--port`.
- **Windows firewall** — May prompt on first run. Allow it for `localhost` connections.
- **Benchmark duration** — With default `prime_count(n=200000)` taking ~1s per job, 100-client runs take ~100s on sequential. Full suite is 80+ runs.
- **Physical cores** — If your machine has fewer than 8 physical cores, the `--workers 8` benchmark is "oversubscribed". Note this in the analysis.
- **`__pycache__`** — Can be deleted safely; Python recreates it.

---

## 9. Quick Verification Test

To confirm everything works on your machine:

```bash
cd "c:\Users\david\Desktop\pp final project\pdc-client-server"

# Terminal 1: Start a server
python servers/sequential_server.py --port 55555

# Terminal 2: Send a quick load test
python client/load_generator.py --clients 5 --job prime_count --param-n 100 --port 55555
```

You should see: `Correct Responses: 5 / 5 (100.0%)` and `Verification Status: PASSED`.

---

Good luck! 🚀
