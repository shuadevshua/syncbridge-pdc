# Sequential vs. Parallel Multi-Core Client-Server Processing

**Course:** Parallel and Distributed Computing (PDC) Laboratory, DLSU-Dasmariñas  
**Topic:** 9 – Client-Server Processing System  
**Team:** David Russell O. Thomas (Project Leader), Joshua S. Catabay, Andrew B. Valenzuela, Genenis Makabenta

---

## Overview

This project builds and benchmarks two TCP servers that run the same CPU-heavy jobs:

1. **Sequential Server** — single process, single thread (baseline).
2. **Parallel Server** — master-worker design with a `ProcessPoolExecutor` spread across CPU cores.

A concurrent **load generator** drives both servers with identical workloads to measure **Execution Time (T)**, **Speedup (S)**, and **Efficiency (E)**.

## Architecture

```
          ┌────────────────────┐
          │  Load Generator    │  N client threads, each opens a TCP
          │  (client.py)       │  connection and sends one job
          └─────────┬──────────┘
                    │ TCP
        ┌───────────┴────────────┐
        ▼                        ▼
┌───────────────┐     ┌──────────────────────────────┐
│ Sequential    │     │ Parallel Master Server       │
│ Server        │     │ accept() → hand off to pool  │
│ handles 1 job │     │ (never computes itself)      │
│ at a time     │     └──────────────┬───────────────┘
└───────────────┘                    ▼
                     ┌──────────────────────────────┐
                     │ ProcessPoolExecutor (p workers)│
                     │ W1  W2  W3 ... Wp (own cores) │
                     └──────────────────────────────┘
```

## Project Structure

```
pdc-client-server/
├── README.md                  # this file
├── requirements.txt           # matplotlib, pandas (analysis only)
├── common/
│   ├── protocol.py            # length-prefixed JSON send/recv helpers
│   └── workloads.py           # CPU-bound job functions (shared)
├── servers/
│   ├── sequential_server.py   # baseline server
│   └── parallel_server.py     # master + ProcessPoolExecutor
├── client/
│   └── load_generator.py      # N concurrent clients, times the batch
├── benchmarks/
│   ├── run_benchmarks.py      # automates all configurations
│   └── results/               # raw CSVs (generated)
├── analysis/
│   └── analyze.py             # computes S and E, generates charts
└── tests/
    └── test_correctness.py    # correctness verification
```

## Installation

```bash
# Python 3.10+ required
pip install -r requirements.txt
```

The servers and client only use Python standard library modules. `matplotlib` and `pandas` are needed only for the analysis step.

## Usage

### 1. Start the Sequential Server

```bash
cd pdc-client-server
python servers/sequential_server.py --host 127.0.0.1 --port 65432
```

### 2. Start the Parallel Server

```bash
python servers/parallel_server.py --host 127.0.0.1 --port 65432 --workers 4
```

The `--workers` flag sets the number of worker processes (defaults to CPU count).

### 3. Run the Load Generator

With a server running:

```bash
# 25 concurrent clients, prime_count job
python client/load_generator.py --clients 25 --job prime_count --port 65432

# 50 clients, matrix multiplication
python client/load_generator.py --clients 50 --job matrix_mult --port 65432

# 100 clients, hash chain
python client/load_generator.py --clients 100 --job hash_chain --port 65432
```

### 4. Run the Full Benchmark Suite

This automates starting/stopping servers and running all configurations:

```bash
python benchmarks/run_benchmarks.py --job prime_count --repeats 5
```

Covers:
- Sequential × {10, 25, 50, 100} clients
- Parallel (2, 4, 8 workers) × {10, 25, 50, 100} clients
- 5 timed repetitions per config (+ 1 warm-up, discarded)

Results are saved to `benchmarks/results/benchmark_results.csv`.

### 5. Analyze Results and Generate Charts

```bash
python analysis/analyze.py
```

Generates:
- `analysis/charts/time_vs_clients.png`
- `analysis/charts/speedup_vs_workers.png`
- `analysis/charts/efficiency_vs_workers.png`
- `analysis/charts/throughput_vs_clients.png`
- `analysis/results_table.csv`

### 6. Run Correctness Tests

```bash
python -m pytest tests/test_correctness.py -v
# or
python tests/test_correctness.py
```

## Protocol

Wire format: **4-byte big-endian length prefix + UTF-8 JSON payload**.

**Request:**
```json
{"job": "prime_count", "params": {"n": 200000}, "id": 17}
```

**Response:**
```json
{"id": 17, "result": 17984, "server_time": 0.84}
```

## Workloads

| Job | Description | Default Parameter |
|---|---|---|
| `prime_count` | Count primes below `n` (trial division) | `n = 200000` |
| `matrix_mult` | Multiply two square matrices in pure Python | `size = 150` |
| `hash_chain` | Repeated SHA-256 hashing | `rounds = 500000` |

Each job is calibrated to take roughly **0.5–2 seconds** per call on a single core.

## Metrics

| Metric | Formula |
|---|---|
| Execution Time | `T = t_end − t_start` (wall-clock for the whole batch) |
| Speedup | `S = T_seq / T_par` (same N, same job) |
| Efficiency | `E = S / p` (1.0 = perfect scaling) |
| Throughput | `N / T` requests per second |

## Expected Results

- **Speedup (S)** grows with worker count but stays below the ideal `S = p` due to IPC and dispatch overhead.
- **Efficiency (E)** drops as `p` increases because of serialization overhead and OS scheduling costs.
- Small `N` on many workers (e.g., 10 clients on 8 workers) should show lower efficiency because some workers sit idle.
- The sequential server exhibits **head-of-line (HoL) blocking**: total time grows linearly with N.

## Benchmark Methodology

- Run on the **same machine** with nothing heavy in the background.
- Server and client on `localhost`.
- Same job, same parameters, same seed in every run.
- First run per config discarded as warm-up; report median of 5 timed runs.
- Cool-down between runs to avoid thermal throttling.
