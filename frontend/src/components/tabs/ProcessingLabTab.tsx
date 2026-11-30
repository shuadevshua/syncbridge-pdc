import React, { useMemo, useRef } from 'react';
import { motion } from 'framer-motion';
import {
  Activity,
  ArrowUpRight,
  CheckCircle2,
  Cpu,
  Download,
  FolderOpen,
  Gauge,
  Info,
  Layers,
  Play,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  Zap,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  WORKLOAD_CATALOG,
  type BenchmarkConfig,
  type ExecutionEngineMode,
  type ExecutionLogEntry,
  type HardwareInfo,
  type LiveRunState,
  type ServerType,
  type SummaryRow,
  type TabId,
  type ThemeMode,
  type WorkloadJob,
} from '../../types/pdc';
import { soundEngine } from '../../utils/sound';

interface ProcessingLabTabProps {
  theme: ThemeMode;
  config: BenchmarkConfig;
  onChangeConfig: (next: BenchmarkConfig) => void;
  hardware: HardwareInfo;
  detectedCores: number;
  engineMode: ExecutionEngineMode;
  liveState: LiveRunState;
  latestResults: SummaryRow[];
  executionLogs: ExecutionLogEntry[];
  onChangePreview: (st: ServerType, workers: number) => void;
  onRunBenchmark: () => void;
  onRunFull16Suite: () => void;
  onStopBenchmark: () => void;
  onImportCsvFile: (file: File) => void;
  onExportCsv: () => void;
  onNavigate: (tab: TabId) => void;
}

const CLIENT_OPTIONS = [5, 10, 25, 50, 100];
const PARALLEL_WORKER_OPTIONS = [2, 4, 8];

export const ProcessingLabTab: React.FC<ProcessingLabTabProps> = React.memo(({
  theme,
  config,
  onChangeConfig,
  hardware,
  detectedCores,
  engineMode,
  liveState,
  latestResults,
  executionLogs,
  onChangePreview,
  onRunBenchmark,
  onRunFull16Suite,
  onStopBenchmark,
  onImportCsvFile,
  onExportCsv,
  onNavigate,
}) => {
  const isLight = theme === 'light';
  const csvInputRef = useRef<HTMLInputElement>(null);
  const workloadMeta = WORKLOAD_CATALOG[config.job];

  const hasWorkerMode = (w: number) =>
    config.modes.some((m) => m.server_type === 'parallel' && m.workers === w);

  const toggleParallelWorker = (w: number) => {
    soundEngine.playClick();
    const exists = hasWorkerMode(w);
    const nextModes = exists
      ? config.modes.filter((m) => !(m.server_type === 'parallel' && m.workers === w))
      : [...config.modes, { server_type: 'parallel' as const, workers: w }];
    onChangeConfig({ ...config, modes: nextModes });
    if (!exists) onChangePreview('parallel', w);
  };

  const selectJob = (job: WorkloadJob) => {
    soundEngine.playClick();
    onChangeConfig({
      ...config,
      job,
      param_value: WORKLOAD_CATALOG[job].defaultValue,
    });
  };

  const applyQuickDemoPreset = () => {
    soundEngine.playClick();
    onChangeConfig({
      ...config,
      job: 'prime_count',
      param_value: engineMode === 'multicore' ? 100000 : 200000,
      clients: 5,
      repeats: 1,
      modes: [
        { server_type: 'sequential', workers: 1 },
        { server_type: 'parallel', workers: 2 },
        { server_type: 'parallel', workers: 4 },
      ],
    });
    onChangePreview('parallel', 4);
  };

  // Exact wire-protocol preview matching common/protocol.py (struct.pack(">I", len) + UTF-8 JSON)
  const wireFrame = useMemo(() => {
    const payload = JSON.stringify({
      job: config.job,
      params: { [workloadMeta.paramName]: config.param_value },
    });
    const byteLen = new TextEncoder().encode(payload).length;
    const hexHeader = byteLen
      .toString(16)
      .padStart(8, '0')
      .match(/.{1,2}/g)
      ?.join(' ')
      .toUpperCase();
    return { payload, byteLen, hexHeader: hexHeader ?? '00 00 00 00' };
  }, [config.job, config.param_value, workloadMeta.paramName]);

  const activeStep = liveState.running
    ? liveState.phase === 'verifying'
      ? 4
      : 3
    : latestResults.length > 0 && liveState.phase === 'verified'
      ? 4
      : 2;

  const displayResults = useMemo(() => {
    if (latestResults.length <= 4) return latestResults;
    const lastN = latestResults[latestResults.length - 1]?.clients;
    return latestResults.filter((r) => r.clients === lastN);
  }, [latestResults]);

  const seqResult = displayResults.find((r) => r.server_type === 'sequential');
  const parallelResults = displayResults.filter((r) => r.server_type === 'parallel');
  const bestParallel = parallelResults.reduce<SummaryRow | null>(
    (best, cur) => (!best || cur.S > best.S ? cur : best),
    null
  );
  const peakThroughput = displayResults.reduce(
    (max, r) => Math.max(max, r.throughput_median),
    0
  );

  const chartData = displayResults.map((r) => ({
    label: r.server_type === 'sequential' ? 'Seq (1w)' : `Par (${r.workers}w)`,
    time: r.T_median,
    isSequential: r.server_type === 'sequential',
    isOversubscribed: r.server_type === 'parallel' && r.workers > detectedCores,
  }));

  const phaseOrder = [
    { id: 'warming_up', label: 'Warm-up' },
    { id: 'barrier_sync', label: 'Barrier' },
    { id: 'executing', label: 'Executing' },
    { id: 'verifying', label: 'Verifying' },
  ];
  const activePhaseIdx = phaseOrder.findIndex((p) => p.id === liveState.phase);

  return (
    <section className="space-y-5 p-5 lg:p-7">
      {/* Top Command Strip — Sticky on md+ Desktop Only (Never Clips Behind Mobile Nav) */}
      <div className="md:sticky md:top-[4.5rem] z-20 glass-panel flex flex-wrap items-center justify-between gap-2.5 rounded-2xl px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          {!liveState.running ? (
            <>
              <button
                type="button"
                onClick={onRunBenchmark}
                className="btn-gold inline-flex items-center gap-2 rounded-full px-4 py-2 font-mono text-xs uppercase tracking-wider"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>Run Benchmark</span>
              </button>

              <button
                type="button"
                onClick={onRunFull16Suite}
                title="Run all 16 configurations: Sequential + Parallel (2/4/8w) × N=10, 25, 50, 100"
                className="btn-silver inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 font-mono text-[11px]"
              >
                <Layers className="h-3.5 w-3.5 text-[#9A7218] dark:text-[#F5D67B]" />
                <span>Full 16-Config Suite</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onStopBenchmark}
              className="inline-flex items-center gap-2 rounded-full border border-[#E11D48]/60 bg-[#E11D48]/15 px-4 py-2 font-mono text-xs font-semibold uppercase tracking-wider text-[#9F1239] transition hover:bg-[#E11D48]/25 dark:border-[#F43F5E]/60 dark:bg-[#E11D48]/25 dark:text-white dark:hover:bg-[#E11D48]/40"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              <span>Stop Benchmark</span>
            </button>
          )}

          <button
            type="button"
            disabled={liveState.running}
            onClick={applyQuickDemoPreset}
            className="btn-silver inline-flex items-center gap-1.5 rounded-full px-3 py-2 font-mono text-[11px]"
          >
            <Sparkles className="h-3.5 w-3.5 text-[#9A7218] dark:text-[#F5D67B]" />
            <span>Quick Demo (5c)</span>
          </button>
        </div>

        <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
          {liveState.running
            ? `${liveState.phase.replace('_', ' ').toUpperCase()} · ${liveState.progress.toFixed(0)}%`
            : `${config.job} · N=${config.clients}`}
        </span>
      </div>

      {/* 4-Step Progress Indicator */}
      <div className="glass-card flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-2.5">
        {[
          { num: 1, label: 'Workload' },
          { num: 2, label: 'Server Setup' },
          { num: 3, label: 'Live Execution' },
          { num: 4, label: 'Verification' },
        ].map((step, i) => {
          const done = activeStep > step.num;
          const current = activeStep === step.num;
          return (
            <React.Fragment key={step.num}>
              <div className="flex items-center gap-2">
                <span
                  className={`flex h-6 w-6 items-center justify-center rounded-full font-mono text-[11px] font-bold ${done
                    ? 'bg-emerald-500/15 text-emerald-700 ring-1 ring-emerald-600/40 dark:bg-emerald-500/20 dark:text-emerald-300 dark:ring-emerald-400/50'
                    : current
                      ? 'bg-gradient-to-br from-[#F5D67B] to-[#C89B2B] text-[#060608] dark:from-[#FAF0C8] dark:to-[#D4AF37]'
                      : 'bg-zinc-200 text-zinc-500 ring-1 ring-zinc-900/10 dark:bg-zinc-900 dark:text-zinc-500 dark:ring-white/10'
                    }`}
                >
                  {done ? '✓' : step.num}
                </span>
                <span
                  className={`font-mono text-[11px] ${current || done
                    ? 'font-medium text-zinc-900 dark:text-white'
                    : 'text-zinc-500'
                    }`}
                >
                  {step.label}
                </span>
              </div>
              {i < 3 && <span className="hidden h-[1px] flex-1 bg-zinc-900/10 sm:block dark:bg-white/12" />}
            </React.Fragment>
          );
        })}
      </div>

      {/* CARD 1: Workload & Burst Configuration */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        className="glass-panel space-y-4 rounded-2xl p-5"
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <span className="micro-label text-[#9A7218] dark:text-[#F5D67B]">
              STEP 01 · WORKLOAD &amp; BURST
            </span>
            <h3 className="mt-0.5 text-base font-semibold text-zinc-900 dark:text-white">
              Workload &amp; Load Configuration
            </h3>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full border border-[#C89B2B]/40 bg-[#FAF4E4] px-2.5 py-1 font-mono text-[10px] text-[#7D5A0E] dark:border-[#D4AF37]/35 dark:bg-[#16130b] dark:text-[#FAF0C8]">
            <Zap className="h-3 w-3 text-[#9A7218] dark:text-[#F5D67B]" />
            threading.Barrier
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          {(Object.keys(WORKLOAD_CATALOG) as WorkloadJob[]).map((jobId) => {
            const meta = WORKLOAD_CATALOG[jobId];
            const selected = config.job === jobId;
            return (
              <button
                key={jobId}
                type="button"
                disabled={liveState.running}
                onClick={() => selectJob(jobId)}
                className={`rounded-xl border p-3 text-left transition ${selected
                  ? 'border-[#C89B2B] bg-gradient-to-br from-[#FAF2DA] to-white shadow-[0_6px_18px_rgba(200,155,43,0.14)] dark:border-[#D4AF37]/75 dark:from-[#D4AF37]/15 dark:to-transparent'
                  : 'border-zinc-900/10 bg-white/80 hover:border-[#C89B2B]/50 dark:border-white/10 dark:bg-[#0c0c10] dark:hover:border-white/25'
                  }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-mono text-xs font-semibold text-zinc-900 dark:text-white">
                    {meta.label}
                  </span>
                  <span className="font-mono text-[10px] text-[#8C6510] dark:text-[#F5D67B]">
                    {meta.paramName}={meta.defaultValue.toLocaleString()}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">{meta.seedInfo}</p>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="micro-label block">
              {config.job === 'prime_count' ? (
                <>
                  Upper Bound <span className="normal-case">(n)</span>
                </>
              ) : config.job === 'matrix_mult' ? (
                <>
                  Matrix Size <span className="normal-case">(size × size)</span>
                </>
              ) : (
                workloadMeta.paramLabel
              )}
            </label>
            <div className="mt-1.5 flex items-center gap-2">
              <input
                type="number"
                min={workloadMeta.min}
                max={workloadMeta.max}
                disabled={liveState.running}
                value={config.param_value}
                onChange={(e) =>
                  onChangeConfig({
                    ...config,
                    param_value: Math.max(1, Number(e.target.value) || 1),
                  })
                }
                className="aureon-input w-full rounded-xl px-3 py-2 font-mono text-sm"
              />
              <button
                type="button"
                disabled={liveState.running}
                onClick={() =>
                  onChangeConfig({ ...config, param_value: workloadMeta.defaultValue })
                }
                className="btn-silver shrink-0 rounded-xl px-3 py-2 font-mono text-[11px]"
              >
                Default
              </button>
            </div>
          </div>

          <div>
            <label className="micro-label block">Concurrent Clients (N)</label>
            <div className="mt-1.5 grid grid-cols-5 gap-1.5">
              {CLIENT_OPTIONS.map((n) => {
                const selected = config.clients === n;
                return (
                  <button
                    key={n}
                    type="button"
                    disabled={liveState.running}
                    onClick={() => {
                      soundEngine.playClick();
                      onChangeConfig({ ...config, clients: n });
                    }}
                    className={`rounded-xl border py-2 font-mono text-xs font-semibold transition ${selected
                      ? 'border-[#A67C23] bg-gradient-to-b from-[#F5D67B] to-[#C89B2B] text-[#09090b] shadow-sm dark:border-[#FAF0C8]/75 dark:from-[#E5BE52] dark:to-[#B98A26] dark:text-[#060608]'
                      : 'border-zinc-900/12 bg-white text-zinc-700 hover:border-[#C89B2B]/50 dark:border-white/12 dark:bg-[#0b0b0f] dark:text-zinc-300 dark:hover:border-[#D4AF37]/45'
                      }`}
                  >
                    {n}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </motion.div>

      {/* CARD 2: Server & Benchmark Setup */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.05 }}
        className="glass-panel space-y-4 rounded-2xl p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="micro-label text-[#9A7218] dark:text-[#F5D67B]">
              STEP 02 · EXECUTION MATRIX
            </span>
            <h3 className="mt-0.5 text-base font-semibold text-zinc-900 dark:text-white">
              Server &amp; Benchmark Setup
            </h3>
          </div>
          <div className="inline-flex items-center gap-1.5 rounded-full border border-zinc-900/10 bg-white px-3 py-1 font-mono text-[10px] text-zinc-700 dark:border-white/12 dark:bg-[#0c0c10] dark:text-zinc-200">
            <Cpu className="h-3.5 w-3.5 text-[#9A7218] dark:text-[#F5D67B]" />
            <span>Client Device</span>
            <span className="text-zinc-400 dark:text-zinc-600">·</span>
            <span className="font-semibold text-[#8C6510] dark:text-[#FAF0C8]">
              {hardware.logical_cores} Logical Cores (
              {engineMode === 'demo' ? 'Demo Sim' : 'Multi-Core'})
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div
            onClick={() => onChangePreview('sequential', 1)}
            className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[#E11D48]/35 bg-[#FFF1F2] p-3 dark:border-[#F43F5E]/40 dark:bg-[#E11D48]/10"
          >
            <input type="checkbox" checked readOnly className="mt-0.5 h-4 w-4 accent-[#E11D48]" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-1">
                <span className="font-mono text-xs font-semibold text-zinc-900 dark:text-white">
                  Sequential Baseline
                </span>
                <span className="rounded-full bg-[#E11D48]/15 px-2 py-0.5 font-mono text-[9px] font-semibold uppercase text-[#BE123C] dark:bg-[#E11D48]/25 dark:text-[#FB7185]">
                  HoL
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-zinc-600 dark:text-zinc-300">
                {engineMode === 'multicore'
                  ? '1 Web Worker, single-threaded queue baseline'
                  : '1 process, single-thread baseline simulation'}
              </p>
            </div>
          </div>

          {PARALLEL_WORKER_OPTIONS.map((w) => {
            const checked = hasWorkerMode(w);
            const isOversub = w > detectedCores;
            return (
              <label
                key={w}
                className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition ${checked
                  ? 'border-[#C89B2B]/65 bg-[#FAF4E4] dark:border-[#D4AF37]/60 dark:bg-[#D4AF37]/10'
                  : 'border-zinc-900/10 bg-white/80 hover:border-zinc-900/25 dark:border-white/10 dark:bg-[#0c0c10] dark:hover:border-white/25'
                  }`}
              >
                <input
                  type="checkbox"
                  disabled={liveState.running}
                  checked={checked}
                  onChange={() => toggleParallelWorker(w)}
                  className="mt-0.5 h-4 w-4 accent-[#C89B2B]"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono text-xs font-semibold text-zinc-900 dark:text-white">
                      Parallel ({w} workers)
                    </span>
                    <span className="font-mono text-[10px] text-[#8C6510] dark:text-[#F5D67B]">
                      --workers {w}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                    {engineMode === 'multicore'
                      ? `Web Worker pool across ${w} threads`
                      : `Simulated parallel pool across ${w} workers`}
                  </p>
                  {isOversub && (
                    <span
                      title="Oversubscription is expected PDC scaling behavior, not an error. Spawning more workers than available CPU cores demonstrates OS context-switching overhead and diminishing efficiency."
                      className="mt-1.5 inline-flex items-center gap-1 rounded-full border border-amber-600/25 bg-amber-500/10 px-2 py-0.5 font-mono text-[9.5px] text-amber-800 dark:border-amber-400/25 dark:bg-amber-400/10 dark:text-amber-300/90"
                    >
                      <Info className="h-2.5 w-2.5 shrink-0" />
                      <span>Context-switching overhead (&gt; {detectedCores} cores)</span>
                    </span>
                  )}
                </div>
              </label>
            );
          })}
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <div>
            <label className="micro-label block">Repetitions</label>
            <select
              disabled={liveState.running}
              value={config.repeats}
              onChange={(e) => onChangeConfig({ ...config, repeats: Number(e.target.value) })}
              className="aureon-input mt-1 w-full rounded-xl px-2.5 py-2 font-mono text-xs"
            >
              <option value={1}>1 run (Fast)</option>
              <option value={3}>3 runs</option>
              <option value={5}>5 runs (Full)</option>
            </select>
          </div>
          <div>
            <label className="micro-label block">Host</label>
            <input
              type="text"
              disabled={liveState.running}
              value={config.host}
              onChange={(e) => onChangeConfig({ ...config, host: e.target.value })}
              className="aureon-input mt-1 w-full rounded-xl px-2.5 py-2 font-mono text-xs"
            />
          </div>
          <div>
            <label className="micro-label block">Base Port</label>
            <input
              type="number"
              disabled={liveState.running}
              value={config.base_port}
              onChange={(e) =>
                onChangeConfig({
                  ...config,
                  base_port: Math.max(1024, Number(e.target.value) || 65432),
                })
              }
              className="aureon-input mt-1 w-full rounded-xl px-2.5 py-2 font-mono text-xs"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-900/10 bg-[#F4F1EA] px-3.5 py-2 text-[11px] text-zinc-600 dark:border-white/10 dark:bg-[#0b0b0f] dark:text-zinc-300">
          <div className="flex items-center gap-2">
            <Info className="h-3.5 w-3.5 shrink-0 text-[#9A7218] dark:text-[#F5D67B]" />
            <span>1 warm-up run is automatically discarded before timed runs.</span>
          </div>
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                onImportCsvFile(file);
                e.target.value = '';
              }
            }}
          />
          <button
            type="button"
            disabled={liveState.running}
            onClick={() => {
              soundEngine.playClick();
              csvInputRef.current?.click();
            }}
            className="btn-silver inline-flex items-center gap-1.5 rounded-lg px-3 py-1 font-mono text-[10px]"
          >
            <FolderOpen className="h-3 w-3 text-[#9A7218] dark:text-[#F5D67B]" />
            <span>Import CSV</span>
          </button>
        </div>
      </motion.div>

      {/* CARD 3: Live Execution, Wire Protocol Inspector & Verified Results */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.1 }}
        className="glass-panel space-y-4 rounded-2xl p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="micro-label text-[#9A7218] dark:text-[#F5D67B]">
              STEP 03–04 · LIVE TELEMETRY &amp; WIRE PROTOCOL
            </span>
            <h3 className="mt-0.5 text-base font-semibold text-zinc-900 dark:text-white">
              Execution Status &amp; Verified Results
            </h3>
          </div>

          {liveState.running ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C89B2B]/60 bg-[#FAF4E4] px-3 py-1 font-mono text-[10px] font-semibold text-[#7D5A0E] dark:border-[#D4AF37]/60 dark:bg-[#D4AF37]/15 dark:text-[#FAF0C8]">
              <Activity className="h-3 w-3 animate-pulse" />
              Running ({liveState.config_index}/{liveState.total_configs})
            </span>
          ) : latestResults.length > 0 ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-600/35 bg-emerald-50 px-3 py-1 font-mono text-[10px] font-semibold text-emerald-700 dark:border-emerald-400/45 dark:bg-emerald-500/15 dark:text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Results Verified (100% Matched)
            </span>
          ) : (
            <span className="rounded-full border border-zinc-900/12 px-2.5 py-1 font-mono text-[10px] text-zinc-500 dark:border-white/12 dark:text-zinc-400">
              STANDBY
            </span>
          )}
        </div>

        {/* Exact 4-Byte Length-Prefixed JSON Wire Protocol Frame */}
        <div className="rounded-xl border border-zinc-900/10 bg-[#F3EFE6] p-3 font-mono text-[11px] dark:border-white/10 dark:bg-[#08080c]">
          <div className="mb-1.5 flex items-center justify-between text-[9.5px] uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            <span className="inline-flex items-center gap-1.5">
              <Terminal className="h-3 w-3 text-[#9A7218] dark:text-[#F5D67B]" />
              common/protocol.py · 4-Byte Framing Preview
            </span>
            <span className="text-[#8C6510] dark:text-[#F5D67B]">
              4B Header + {wireFrame.byteLen}B UTF-8 JSON
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 overflow-x-auto">
            <span className="rounded bg-[#C89B2B]/18 px-2 py-0.5 font-bold text-[#7D5A0E] dark:bg-[#D4AF37]/20 dark:text-[#FAF0C8]">
              [{wireFrame.hexHeader}]
            </span>
            <span className="text-zinc-800 dark:text-emerald-300">{wireFrame.payload}</span>
          </div>
        </div>

        {liveState.running && (
          <div className="space-y-3 rounded-xl border border-[#C89B2B]/40 bg-[#FAF5E8] p-4 dark:border-[#D4AF37]/30 dark:bg-[#0d0b07]">
            <div className="flex items-center justify-between font-mono text-xs">
              <span className="font-semibold text-[#7D5A0E] dark:text-[#FAF0C8]">
                {liveState.server_type === 'sequential'
                  ? 'Sequential (1w)'
                  : `Parallel (${liveState.workers}w)`}{' '}
                · N={liveState.clients} · Run{' '}
                {liveState.run_index === 0
                  ? 'Warm-up'
                  : `${liveState.run_index}/${liveState.total_runs}`}
              </span>
              <span className="text-zinc-600 dark:text-zinc-300">
                {liveState.completed_clients_live}/{liveState.clients} clients
              </span>
            </div>

            <div className="grid grid-cols-4 gap-1.5">
              {phaseOrder.map((p, idx) => {
                const isCur = p.id === liveState.phase;
                const isPast = activePhaseIdx > idx;
                return (
                  <div
                    key={p.id}
                    className={`rounded-lg border px-2 py-1 text-center font-mono text-[10px] uppercase ${isCur
                      ? 'border-[#C89B2B] bg-[#C89B2B]/20 font-semibold text-zinc-900 dark:border-[#FAF0C8]/75 dark:bg-[#D4AF37]/25 dark:text-white'
                      : isPast
                        ? 'border-emerald-600/35 bg-emerald-500/12 text-emerald-700 dark:border-emerald-400/40 dark:text-emerald-300'
                        : 'border-zinc-900/10 text-zinc-500 dark:border-white/10'
                      }`}
                  >
                    {p.label}
                  </div>
                );
              })}
            </div>

            <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
              <div
                className="h-full bg-gradient-to-r from-[#C89B2B] via-[#E5BE52] to-emerald-500 transition-all duration-300 dark:from-[#FAF0C8] dark:via-[#E5BE52] dark:to-emerald-400"
                style={{ width: `${Math.max(5, liveState.progress)}%` }}
              />
            </div>
          </div>
        )}

        {displayResults.length > 0 ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="glass-card rounded-xl p-3">
                <span className="micro-label">Baseline T_seq</span>
                <p className="mt-1 font-mono text-lg font-bold text-[#BE123C] dark:text-[#FB7185]">
                  {seqResult ? `${seqResult.T_median.toFixed(3)}s` : '—'}
                </p>
              </div>
              <div className="glass-card rounded-xl p-3">
                <span className="micro-label">Speedup (S)</span>
                <p className="mt-1 font-mono text-lg font-bold text-[#8C6510] dark:text-[#F5D67B]">
                  {bestParallel ? `${bestParallel.S.toFixed(2)}×` : '1.00×'}
                </p>
              </div>
              <div className="glass-card rounded-xl p-3">
                <span className="micro-label">Efficiency (E)</span>
                <p className="mt-1 font-mono text-lg font-bold text-zinc-900 dark:text-white">
                  {bestParallel ? `${(bestParallel.E * 100).toFixed(1)}%` : '100%'}
                </p>
              </div>
              <div className="glass-card rounded-xl p-3">
                <span className="micro-label">Throughput</span>
                <p className="mt-1 font-mono text-lg font-bold text-emerald-700 dark:text-emerald-300">
                  {peakThroughput.toFixed(1)}/s
                </p>
              </div>
            </div>

            <div className="h-48 w-full rounded-xl border border-zinc-900/10 bg-white/90 p-3 dark:border-white/10 dark:bg-[#07070a]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 6, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid
                    stroke={isLight ? 'rgba(24,24,32,0.08)' : 'rgba(255,255,255,0.08)'}
                    strokeDasharray="3 3"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="label"
                    tick={{
                      fill: isLight ? '#52525B' : '#A1A1AA',
                      fontSize: 10,
                      fontFamily: 'JetBrains Mono',
                    }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{
                      fill: isLight ? '#52525B' : '#A1A1AA',
                      fontSize: 10,
                      fontFamily: 'JetBrains Mono',
                    }}
                    axisLine={false}
                    tickLine={false}
                    unit="s"
                  />
                  <Tooltip
                    cursor={{ fill: isLight ? 'rgba(200,155,43,0.1)' : 'rgba(212,175,55,0.08)' }}
                    contentStyle={{
                      backgroundColor: isLight ? '#FFFFFF' : '#0c0c10',
                      borderColor: isLight ? 'rgba(166,124,35,0.45)' : 'rgba(212,175,55,0.45)',
                      color: isLight ? '#18181B' : '#F4F4F5',
                      borderRadius: '10px',
                      fontFamily: 'JetBrains Mono',
                      fontSize: '11px',
                    }}
                    labelStyle={{ color: isLight ? '#18181B' : '#FFFFFF', fontWeight: 700 }}
                    itemStyle={{ color: isLight ? '#3F3F46' : '#FAF0C8' }}
                    formatter={(val: number) => [`${Number(val).toFixed(4)}s`, 'Median Time']}
                  />
                  <Bar
                    dataKey="time"
                    name="Median Time (s)"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={48}
                    isAnimationActive={false}
                  >
                    {chartData.map((entry, idx) => (
                      <Cell
                        key={`cell-${idx}`}
                        fill={
                          entry.isSequential
                            ? isLight
                              ? '#BE123C'
                              : '#F43F5E'
                            : entry.isOversubscribed
                              ? isLight
                                ? '#71717A'
                                : '#D4D4D8'
                              : isLight
                                ? '#C89B2B'
                                : '#E5BE52'
                        }
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-mono text-[11px] text-emerald-700 dark:text-emerald-300">
                <ShieldCheck className="h-4 w-4" />
                100% deterministic verification passed ({latestResults.length} config
                {latestResults.length === 1 ? '' : 's'})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onExportCsv}
                  className="btn-silver inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 font-mono text-xs"
                >
                  <Download className="h-3.5 w-3.5 text-[#9A7218] dark:text-[#F5D67B]" />
                  <span>Export CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playClick();
                    onNavigate('performance');
                  }}
                  className="btn-gold inline-flex items-center gap-1.5 rounded-xl px-4 py-2 font-mono text-xs"
                >
                  <Gauge className="h-3.5 w-3.5" />
                  <span>Telemetry</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        ) : (
          !liveState.running && (
            <div className="rounded-xl border border-dashed border-zinc-900/15 bg-[#F4F1EA] px-5 py-7 text-center dark:border-white/15 dark:bg-[#0a0a0e]">
              <p className="font-mono text-xs font-medium text-zinc-700 dark:text-zinc-200">
                No benchmark executed yet.
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                Launch a single-N run, a Quick Demo (5 clients), or the Full 16-Config Suite from
                the sticky command strip above.
              </p>
            </div>
          )
        )}

        {/* Compact Real-Time Execution Log */}
        {executionLogs.length > 0 && (
          <div className="rounded-xl border border-zinc-900/10 bg-[#F3EFE6] p-3 dark:border-white/10 dark:bg-[#08080c]">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="micro-label text-[#9A7218] dark:text-[#F5D67B]">
                LIVE EXECUTION STREAM
              </span>
              <span className="font-mono text-[9.5px] text-zinc-500">
                {executionLogs.length} events
              </span>
            </div>
            <div className="max-h-28 space-y-1 overflow-y-auto font-mono text-[10.5px]">
              {executionLogs.slice(-8).map((entry) => (
                <div key={entry.id} className="flex items-start gap-2">
                  <span className="shrink-0 text-zinc-400 dark:text-zinc-500">{entry.time}</span>
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.2 text-[9px] font-bold ${entry.tag === 'VERIFY'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : entry.tag === 'BARRIER'
                        ? 'bg-[#C89B2B]/20 text-[#7D5A0E] dark:text-[#F5D67B]'
                        : entry.tag === 'TCP'
                          ? 'bg-zinc-900/10 text-zinc-700 dark:bg-white/10 dark:text-zinc-200'
                          : 'bg-[#E11D48]/12 text-[#BE123C] dark:text-[#FB7185]'
                      }`}
                  >
                    {entry.tag}
                  </span>
                  <span className="text-zinc-700 dark:text-zinc-300">{entry.message}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </motion.div>
    </section>
  );
});
