"""
analyze.py — Compute metrics and generate charts from benchmark results.

Reads the CSV produced by ``run_benchmarks.py``, computes median Execution
Time (T), Speedup (S), and Efficiency (E) for every configuration, and
produces four publication-quality charts plus a summary table.

Usage
-----
    python analyze.py [--csv PATH]
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

# -- path setup --------------------------------------------------------------
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import pandas as pd
import matplotlib
matplotlib.use("Agg")                           # non-interactive backend
import matplotlib.pyplot as plt

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------

DEFAULT_CSV = ROOT / "benchmarks" / "results" / "benchmark_results.csv"
CHARTS_DIR = ROOT / "analysis" / "charts"
SUMMARY_CSV = ROOT / "analysis" / "results_table.csv"


# ---------------------------------------------------------------------------
# Compute summary table
# ---------------------------------------------------------------------------

def compute_summary(df: pd.DataFrame) -> pd.DataFrame:
    """Group by (server_type, workers, clients) and compute median metrics.

    Adds Speedup (S) and Efficiency (E) columns by comparing each parallel
    configuration to the sequential baseline with the same number of clients.
    """
    grouped = (
        df.groupby(["server_type", "workers", "clients"])
        .agg(
            T_median=("total_time", "median"),
            T_std=("total_time", "std"),
            throughput_median=("throughput", "median"),
            latency_min=("latency_min", "median"),
            latency_mean=("latency_mean", "median"),
            latency_max=("latency_max", "median"),
            latency_p95=("latency_p95", "median"),
        )
        .reset_index()
    )

    # Build a lookup from N -> median sequential T
    seq = grouped[grouped["server_type"] == "sequential"].set_index("clients")["T_median"]

    def _speedup(row):
        if row["server_type"] == "sequential":
            return 1.0
        t_seq = seq.get(row["clients"])
        if t_seq is None or row["T_median"] == 0:
            return float("nan")
        return round(t_seq / row["T_median"], 4)

    def _efficiency(row):
        s = row["S"]
        p = row["workers"]
        if p == 0 or p == 1:
            return 1.0
        return round(s / p, 4)

    grouped["S"] = grouped.apply(_speedup, axis=1)
    grouped["E"] = grouped.apply(_efficiency, axis=1)

    return grouped


# ---------------------------------------------------------------------------
# Charts
# ---------------------------------------------------------------------------

def _config_label(server_type: str, workers: int) -> str:
    if server_type == "sequential":
        return "Sequential"
    return f"Parallel (p={workers})"


def chart_time_vs_clients(summary: pd.DataFrame, out_dir: Path) -> None:
    """Line chart: Execution Time (T) vs Number of Clients (N)."""
    fig, ax = plt.subplots(figsize=(8, 5))

    for (st, w), grp in summary.groupby(["server_type", "workers"]):
        grp = grp.sort_values("clients")
        ax.plot(grp["clients"], grp["T_median"],
                marker="o", label=_config_label(st, w))

    ax.set_xlabel("Number of Clients (N)")
    ax.set_ylabel("Median Execution Time T (s)")
    ax.set_title("Execution Time vs. Clients")
    ax.legend()
    ax.grid(True, alpha=0.3)
    fig.tight_layout()
    fig.savefig(out_dir / "time_vs_clients.png", dpi=150)
    plt.close(fig)
    print(f"  ✓ time_vs_clients.png")


def chart_speedup_vs_workers(summary: pd.DataFrame, out_dir: Path) -> None:
    """Bar chart: Speedup (S) vs Workers (p) — grouped by N, with ideal S=p."""
    par = summary[summary["server_type"] == "parallel"].copy()
    if par.empty:
        return

    client_counts = sorted(par["clients"].unique())
    worker_counts = sorted(par["workers"].unique())

    fig, ax = plt.subplots(figsize=(9, 5))

    bar_width = 0.18
    x_positions = range(len(worker_counts))

    for i, n in enumerate(client_counts):
        subset = par[par["clients"] == n].sort_values("workers")
        offsets = [x + i * bar_width for x in x_positions]
        ax.bar(offsets, subset["S"], width=bar_width, label=f"N={n}")

    # Ideal speedup line
    ax.plot(
        [x + bar_width * (len(client_counts) - 1) / 2 for x in x_positions],
        worker_counts,
        "k--", linewidth=1.5, label="Ideal S = p",
    )

    ax.set_xticks([x + bar_width * (len(client_counts) - 1) / 2 for x in x_positions])
    ax.set_xticklabels([str(w) for w in worker_counts])
    ax.set_xlabel("Number of Workers (p)")
    ax.set_ylabel("Speedup (S = T_seq / T_par)")
    ax.set_title("Speedup vs. Workers")
    ax.legend()
    ax.grid(True, axis="y", alpha=0.3)
    fig.tight_layout()
    fig.savefig(out_dir / "speedup_vs_workers.png", dpi=150)
    plt.close(fig)
    print(f"  ✓ speedup_vs_workers.png")


def chart_efficiency_vs_workers(summary: pd.DataFrame, out_dir: Path) -> None:
    """Bar chart: Efficiency (E) vs Workers (p) — grouped by N."""
    par = summary[summary["server_type"] == "parallel"].copy()
    if par.empty:
        return

    client_counts = sorted(par["clients"].unique())
    worker_counts = sorted(par["workers"].unique())

    fig, ax = plt.subplots(figsize=(9, 5))

    bar_width = 0.18
    x_positions = range(len(worker_counts))

    for i, n in enumerate(client_counts):
        subset = par[par["clients"] == n].sort_values("workers")
        offsets = [x + i * bar_width for x in x_positions]
        ax.bar(offsets, subset["E"], width=bar_width, label=f"N={n}")

    # Perfect efficiency line
    ax.axhline(y=1.0, color="k", linestyle="--", linewidth=1, label="E = 1.0 (ideal)")

    ax.set_xticks([x + bar_width * (len(client_counts) - 1) / 2 for x in x_positions])
    ax.set_xticklabels([str(w) for w in worker_counts])
    ax.set_xlabel("Number of Workers (p)")
    ax.set_ylabel("Efficiency (E = S / p)")
    ax.set_title("Efficiency vs. Workers")
    ax.legend()
    ax.grid(True, axis="y", alpha=0.3)
    fig.tight_layout()
    fig.savefig(out_dir / "efficiency_vs_workers.png", dpi=150)
    plt.close(fig)
    print(f"  ✓ efficiency_vs_workers.png")


def chart_throughput_vs_clients(summary: pd.DataFrame, out_dir: Path) -> None:
    """Line chart: Throughput (req/s) vs Number of Clients (N)."""
    fig, ax = plt.subplots(figsize=(8, 5))

    for (st, w), grp in summary.groupby(["server_type", "workers"]):
        grp = grp.sort_values("clients")
        ax.plot(grp["clients"], grp["throughput_median"],
                marker="s", label=_config_label(st, w))

    ax.set_xlabel("Number of Clients (N)")
    ax.set_ylabel("Throughput (requests / s)")
    ax.set_title("Throughput vs. Clients")
    ax.legend()
    ax.grid(True, alpha=0.3)
    fig.tight_layout()
    fig.savefig(out_dir / "throughput_vs_clients.png", dpi=150)
    plt.close(fig)
    print(f"  ✓ throughput_vs_clients.png")


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def analyze(csv_path: Path) -> None:
    """Run the full analysis pipeline."""
    print(f"\nReading {csv_path} …")
    df = pd.read_csv(csv_path)
    print(f"  {len(df)} rows loaded.\n")

    summary = compute_summary(df)

    # Print table
    print("=" * 90)
    print("  RESULTS SUMMARY (medians)")
    print("=" * 90)
    cols = ["server_type", "workers", "clients", "T_median", "T_std",
            "throughput_median", "S", "E"]
    print(summary[cols].to_string(index=False))
    print("=" * 90)

    # Save summary CSV
    summary.to_csv(SUMMARY_CSV, index=False)
    print(f"\n✓ Summary table saved to {SUMMARY_CSV}")

    # Generate charts
    CHARTS_DIR.mkdir(parents=True, exist_ok=True)
    print(f"\nGenerating charts in {CHARTS_DIR} …")
    chart_time_vs_clients(summary, CHARTS_DIR)
    chart_speedup_vs_workers(summary, CHARTS_DIR)
    chart_efficiency_vs_workers(summary, CHARTS_DIR)
    chart_throughput_vs_clients(summary, CHARTS_DIR)
    print("\n✓ All charts generated.")


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Analyse benchmark results and generate charts."
    )
    parser.add_argument(
        "--csv", type=Path, default=DEFAULT_CSV,
        help="Path to benchmark_results.csv",
    )
    args = parser.parse_args()

    if not args.csv.exists():
        print(f"ERROR: CSV not found at {args.csv}")
        print("Run benchmarks first:  python benchmarks/run_benchmarks.py")
        sys.exit(1)

    analyze(args.csv)


if __name__ == "__main__":
    main()
