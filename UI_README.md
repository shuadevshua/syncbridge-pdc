# SyncBridge - 3D Web UI for PDC Client-Server Processing

**Project:** Sequential vs. Parallel Multi-Core Client-Server Processing  
**Course:** Parallel and Distributed Computing (PDC) Laboratory — DLSU-Dasmariñas  
**Team:** David Russell O. Thomas, Joshua S. Catabay, Andrew B. Valenzuela, Genenis Makabenta

---

## Architecture Guarantee (100% Core Fairness Preserved)

None of the core PDC modules (`common/protocol.py`, `common/workloads.py`, `servers/sequential_server.py`, `servers/parallel_server.py`, `client/load_generator.py`, `benchmarks/run_benchmarks.py`, `analysis/analyze.py`) were modified.

Instead, two clean additive layers wrap the existing codebase:

```
Client-Server/
├── common/                 # Untouched TCP framing & CPU-bound workloads
├── servers/                # Untouched Sequential & Parallel TCP servers
├── client/                 # Untouched barrier-synced Load Generator
├── benchmarks/             # Untouched runner & CSV results folder
├── analysis/               # Untouched pandas + matplotlib scripts
├── ui_bridge/
│   └── api.py              # FastAPI + WebSocket orchestrator (Windows-safe)
├── requirements-ui.txt     # FastAPI, Uvicorn, WebSockets, psutil
└── frontend/               # React + TypeScript + Three.js (R3F) + Tailwind UI
```

---

## Quick Start Guide (Windows PowerShell)

### 1. Install UI Backend Dependencies (once)

```powershell
cd "c:\Users\gigahertz\Documents\Client-Server"
pip install -r requirements.txt
pip install -r requirements-ui.txt
```

### 2. Install Frontend Dependencies (once)

```powershell
cd "c:\Users\gigahertz\Documents\Client-Server\frontend"
npm install
```

### 3. Run Both Servers (2 Terminals)

**Terminal 1 — Start the FastAPI + WebSocket Bridge (`127.0.0.1:8000`):**

```powershell
cd "c:\Users\gigahertz\Documents\Client-Server"
python ui_bridge/api.py
```

**Terminal 2 — Start the Vite 3D Frontend (`http://localhost:5173`):**

```powershell
cd "c:\Users\gigahertz\Documents\Client-Server\frontend"
npm run dev
```

Open **`http://localhost:5173`** in Chrome or Edge.

---

## Dual Execution Modes

Use the top-right header pill to switch at any time:

- **`LIVE PYTHON`**: Communicates with `ui_bridge/api.py` over REST + WebSocket (`/ws/telemetry`), spawning the real `servers/sequential_server.py` and `servers/parallel_server.py --workers p` subprocesses, executing `client/load_generator.py`, streaming live per-core CPU utilization, verifying 100% of responses, and saving directly to `benchmarks/results/benchmark_results.csv`.
- **`DEMO SIM`**: Runs a physics-accurate browser simulation (modeling HoL blocking, IPC serialization overhead, and core oversubscription) so you can present the full 3D WebGL UI instantaneously even without Python running.

---

## Fast Live Presentation Tip

1. Let the 4-second **Cinematic Intro** play (or press `Skip intro →`).
2. Step through the 3 **Overview** slides using scroll or Left/Right arrow keys to showcase the morphing 3D Compute Core.
3. Click **`ENTER PROCESSING LAB`** → click **`Quick Demo Preset (5 clients, n=100)`** → click **`Run Performance Benchmark`** to verify real live TCP execution and 100% deterministic matching in ~5 seconds!
4. Hover rows in **`Request Inspector`** to fire live 3D packet trace beams from individual client nodes into the worker slabs.
5. Open **`Performance`** to explore all 4 interactive scaling charts (or click **`Import CSV`** to load any `benchmark_results.csv` / `results_table.csv`).
6. Open **`Methodology`** and click layers directly on the exploded 3D hardware diagram.
