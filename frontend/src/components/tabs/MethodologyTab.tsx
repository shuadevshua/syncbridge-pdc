import React from 'react';
import { motion } from 'framer-motion';
import {
  CheckCircle2,
  Cpu,
  FlaskConical,
  GitBranch,
  Info,
  Loader2,
  Network,
  Play,
  ShieldCheck,
  XCircle,
  Zap,
} from 'lucide-react';
import type { CorrectnessSuiteReport, MethodologyLayerId } from '../../types/pdc';
import { soundEngine } from '../../utils/sound';

interface MethodologyTabProps {
  selectedLayer: MethodologyLayerId | null;
  onSelectLayer: (layer: MethodologyLayerId) => void;
  correctnessReport: CorrectnessSuiteReport | null;
  runningCorrectness: boolean;
  onRunCorrectnessSuite: () => void;
}

const ARCH_CARDS: Array<{
  id: MethodologyLayerId;
  num: string;
  title: string;
  file: string;
  summary: string;
  details: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'clients',
    num: '01',
    title: 'Synced Burst Traffic',
    file: 'client/load_generator.py',
    summary:
      'All N client threads wait at threading.Barrier and send their requests at the exact same moment.',
    details:
      'This makes sure both servers face the exact same sudden load while recording total time T and client wait times (min, mean, p95, max).',
    icon: Zap,
  },
  {
    id: 'tcp',
    num: '02',
    title: '4-Byte Length-Prefixed JSON TCP',
    file: 'common/protocol.py',
    summary:
      'Every TCP message starts with a 4-byte size header followed by plain JSON text.',
    details:
      'Exact-byte send and receive loops keep every packet complete, from simple prime counts to full 150x150 matrices.',
    icon: Network,
  },
  {
    id: 'master',
    num: '03',
    title: 'Master-Worker Process Pool (Bypassing GIL)',
    file: 'servers/parallel_server.py',
    summary:
      'The main server never runs heavy math. It accepts connections and passes jobs to p worker processes.',
    details:
      'ProcessPoolExecutor bypasses Python’s GIL so separate worker processes can compute in parallel across CPU cores.',
    icon: Cpu,
  },
  {
    id: 'workers',
    num: '04',
    title: 'Automatic Answer Verification',
    file: 'common/workloads.py · tests/test_correctness.py',
    summary:
      'Both servers run the exact same shared workloads with fixed seeds and local answer checks.',
    details:
      'prime_count(n=200000), matrix_mult(size=150, seed=42), and hash_chain(rounds=500000) confirm 100% matching answers across every mode.',
    icon: ShieldCheck,
  },
];

const FORMULAS = [
  {
    label: 'Speedup',
    symbol: 'S',
    equation: 'S = T_sequential / T_parallel',
    note: 'How many times faster p parallel workers finish the same N-client batch vs. sequential.',
  },
  {
    label: 'Parallel Efficiency',
    symbol: 'E',
    equation: 'E = (S / p) × 100%',
    note: 'Per-core utilization. 100% is ideal linear scaling; drops show IPC & oversubscription cost.',
  },
  {
    label: 'Throughput',
    symbol: 'X',
    equation: 'X = N_clients / T_total',
    note: 'Aggregate completed CPU-bound requests per second delivered under simultaneous burst load.',
  },
];

export const MethodologyTab: React.FC<MethodologyTabProps> = React.memo(({
  selectedLayer,
  onSelectLayer,
  correctnessReport,
  runningCorrectness,
  onRunCorrectnessSuite,
}) => {
  return (
    <section className="space-y-5 p-5 lg:p-7">
      <div>
        <span className="micro-label text-[#9A7218] dark:text-[#F5D67B]">SYSTEM BLUEPRINT // 05</span>
        <h2 className="mt-0.5 text-2xl font-bold text-zinc-900 dark:text-white">
          Interactive Architecture, Tests &amp; Formulas
        </h2>
        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
          Click any card below, or any label on the 3D view on the left, to inspect that part.
        </p>
      </div>

      {/* 4 Numbered Interactive Architecture Cards */}
      <div className="space-y-3">
        {ARCH_CARDS.map((card, idx) => {
          const Icon = card.icon;
          const isSelected = selectedLayer === card.id;
          return (
            <motion.button
              key={card.id}
              type="button"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: idx * 0.05 }}
              onClick={() => {
                soundEngine.playClick();
                onSelectLayer(card.id);
              }}
              className={`glass-card w-full rounded-2xl p-4 text-left ${
                isSelected ? 'glass-card-active' : ''
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                      isSelected
                        ? 'border-[#A67C23] bg-gradient-to-br from-[#F5D67B] to-[#C89B2B] text-[#060608] dark:border-[#FAF0C8]/75 dark:from-[#E5BE52] dark:to-[#A67C23]'
                        : 'border-zinc-900/12 bg-[#FAF8F4] text-[#9A7218] dark:border-white/12 dark:bg-[#0c0c10] dark:text-[#F5D67B]'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-[#9A7218] dark:text-[#F5D67B]">
                        {card.num}
                      </span>
                      <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">
                        {card.title}
                      </h3>
                    </div>
                    <p className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                      {card.file}
                    </p>
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-full border px-2.5 py-0.5 font-mono text-[10px] uppercase ${
                    isSelected
                      ? 'border-[#C89B2B] bg-[#FAF4E4] font-semibold text-[#7D5A0E] dark:border-[#D4AF37]/70 dark:bg-[#D4AF37]/20 dark:text-[#FAF0C8]'
                      : 'border-zinc-900/12 text-zinc-500 dark:border-white/10 dark:text-zinc-400'
                  }`}
                >
                  {isSelected ? 'Active' : 'Inspect'}
                </span>
              </div>
              <p className="mt-2.5 text-xs font-medium text-zinc-800 dark:text-zinc-200">
                {card.summary}
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                {card.details}
              </p>
            </motion.button>
          );
        })}
      </div>

      {/* Architecture Clarification Note for Defense Q&A */}
      <div className="flex items-start gap-2.5 rounded-2xl border border-[#C89B2B]/35 bg-[#FAF4E4] p-3.5 text-xs text-zinc-700 dark:border-[#D4AF37]/30 dark:bg-[#14110a] dark:text-zinc-300">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#9A7218] dark:text-[#F5D67B]" />
        <p className="leading-relaxed">
          <strong className="text-zinc-900 dark:text-white">Sequential vs. Parallel Note:</strong>{' '}
          In <code className="font-mono text-[#8C6510] dark:text-[#F5D67B]">sequential_server.py</code>,
          the single server process executes each TCP job directly inside its main thread (no separate
          worker pool). The 3D rack keeps 1 active core illuminated against 7 idle blades so you can
          visually compare 1-core serialization directly against multi-core fan-out.
        </p>
      </div>

      {/* 3 Mathematical Formula Plaques */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
        {FORMULAS.map((f) => (
          <div key={f.symbol} className="glass-panel rounded-2xl p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-900 dark:text-white">{f.label}</span>
              <span className="flex h-6 w-6 items-center justify-center rounded-md border border-[#C89B2B]/50 bg-[#FAF4E4] font-mono text-xs font-bold text-[#7D5A0E] dark:border-[#D4AF37]/50 dark:bg-[#D4AF37]/15 dark:text-[#FAF0C8]">
                {f.symbol}
              </span>
            </div>
            <div className="mt-2.5 rounded-xl border border-zinc-900/10 bg-[#F3EFE6] px-2.5 py-2.5 text-center font-mono text-[11px] font-semibold text-[#8C6510] dark:border-white/12 dark:bg-[#07070a] dark:text-[#F5D67B]">
              {f.equation}
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
              {f.note}
            </p>
          </div>
        ))}
      </div>

      {/* Interactive Correctness & Edge-Case Test Runner (tests/test_correctness.py) */}
      <div className="glass-panel space-y-3.5 rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#C89B2B]/45 bg-[#FAF4E4] text-[#9A7218] dark:border-[#D4AF37]/45 dark:bg-[#15120b] dark:text-[#F5D67B]">
              <FlaskConical className="h-4 w-4" />
            </div>
            <div>
              <span className="micro-label text-[#9A7218] dark:text-[#F5D67B]">
                AUTOMATED VERIFICATION SUITE
              </span>
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">
                Correctness &amp; Edge-Case Runner (tests/test_correctness.py)
              </h3>
            </div>
          </div>

          <button
            type="button"
            disabled={runningCorrectness}
            onClick={() => {
              soundEngine.playClick();
              onRunCorrectnessSuite();
            }}
            className="btn-gold inline-flex items-center gap-1.5 rounded-full px-4 py-2 font-mono text-[11px] uppercase tracking-wider"
          >
            {runningCorrectness ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Running 14 Tests...</span>
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>Run Correctness Suite</span>
              </>
            )}
          </button>
        </div>

        <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
          Starts fresh sequential and parallel TCP servers to test all 3 workloads, edge cases (
          <code className="font-mono">prime_count(n=0)</code>, unknown job names, missing fields),
          and matching results between both servers.
        </p>

        {correctnessReport && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-900/10 bg-[#F4F1EA] px-3.5 py-2 font-mono text-xs dark:border-white/10 dark:bg-[#0b0b0f]">
              <span
                className={`inline-flex items-center gap-1.5 font-semibold ${
                  correctnessReport.success
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : 'text-[#BE123C] dark:text-[#FB7185]'
                }`}
              >
                {correctnessReport.success ? (
                  <CheckCircle2 className="h-4 w-4" />
                ) : (
                  <XCircle className="h-4 w-4" />
                )}
                {correctnessReport.passed}/{correctnessReport.total} Tests Passed
              </span>
              <span className="text-zinc-500 dark:text-zinc-400">
                Completed in {correctnessReport.duration_sec.toFixed(2)}s
              </span>
            </div>

            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {correctnessReport.tests.map((tc, idx) => (
                <div
                  key={`${tc.suite}-${tc.name}-${idx}`}
                  className="flex items-center justify-between gap-2 rounded-lg border border-zinc-900/8 bg-white/80 px-2.5 py-1.5 font-mono text-[10.5px] dark:border-white/8 dark:bg-[#0a0a0e]"
                >
                  <div className="min-w-0 truncate">
                    <span className="text-zinc-400 dark:text-zinc-500">{tc.suite.replace('Test', '')}·</span>
                    <span className="text-zinc-800 dark:text-zinc-200">{tc.name}</span>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[9px] font-bold ${
                      tc.passed
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-[#E11D48]/15 text-[#BE123C] dark:text-[#FB7185]'
                    }`}
                  >
                    {tc.passed ? 'PASS' : 'FAIL'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* DLSU-Dasmariñas PDC Team Credits Footer */}
      <footer className="glass-panel rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-900/10 pb-3 dark:border-white/10">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#C89B2B]/45 bg-[#FAF4E4] text-[#9A7218] dark:border-[#D4AF37]/45 dark:bg-[#15120b] dark:text-[#F5D67B]">
              <GitBranch className="h-4 w-4" />
            </div>
            <div>
              <p className="font-mono text-[9.5px] uppercase tracking-[0.18em] text-[#9A7218] dark:text-[#F5D67B]">
                De La Salle University – Dasmariñas
              </p>
              <h4 className="text-xs font-semibold text-zinc-900 dark:text-white">
                Parallel and Distributed Computing (PDC) Laboratory · Topic 09
              </h4>
            </div>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className="rounded-xl border border-zinc-900/10 bg-[#FAF8F4] p-3 dark:border-white/10 dark:bg-[#0b0b0f]">
            <p className="font-mono text-[9.5px] uppercase text-[#9A7218] dark:text-[#F5D67B]">
              Project Leader
            </p>
            <p className="mt-0.5 text-xs font-semibold text-zinc-900 dark:text-white">
              David Russell O. Thomas
            </p>
            <p className="mt-0.5 text-[10.5px] text-zinc-500 dark:text-zinc-400">
              Architecture &amp; Parallel Server
            </p>
          </div>
          <div className="rounded-xl border border-zinc-900/10 bg-[#FAF8F4] p-3 dark:border-white/10 dark:bg-[#0b0b0f]">
            <p className="font-mono text-[9.5px] uppercase text-[#9A7218] dark:text-[#F5D67B]">
              Protocol &amp; Baseline
            </p>
            <p className="mt-0.5 text-xs font-semibold text-zinc-900 dark:text-white">
              Joshua S. Catabay
            </p>
            <p className="mt-0.5 text-[10.5px] text-zinc-500 dark:text-zinc-400">
              Sequential, Protocol &amp; Tests
            </p>
          </div>
          <div className="rounded-xl border border-zinc-900/10 bg-[#FAF8F4] p-3 dark:border-white/10 dark:bg-[#0b0b0f]">
            <p className="font-mono text-[9.5px] uppercase text-[#9A7218] dark:text-[#F5D67B]">
              Benchmarks &amp; Charts
            </p>
            <p className="mt-0.5 text-xs font-semibold text-zinc-900 dark:text-white">
              Andrew B. Valenzuela
            </p>
            <p className="mt-0.5 text-[10.5px] text-zinc-500 dark:text-zinc-400">
              Load Generator &amp; Analysis
            </p>
          </div>
          <div className="rounded-xl border border-zinc-900/10 bg-[#FAF8F4] p-3 dark:border-white/10 dark:bg-[#0b0b0f]">
            <p className="font-mono text-[9.5px] uppercase text-[#9A7218] dark:text-[#F5D67B]">
              UI &amp; Visualization
            </p>
            <p className="mt-0.5 text-xs font-semibold text-zinc-900 dark:text-white">
              Genenis Makabenta
            </p>
            <p className="mt-0.5 text-[10.5px] text-zinc-500 dark:text-zinc-400">
              3D Hardware Stage, Telemetry &amp; QA
            </p>
          </div>
        </div>
      </footer>
    </section>
  );
});
