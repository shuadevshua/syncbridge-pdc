import React from 'react';
import {
  ArrowRight,
  Cpu,
  FlaskConical,
  Gauge,
  Layers,
  Moon,
  Play,
  Radio,
  ShieldCheck,
  Sun,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  ExecutionEngineMode,
  HardwareInfo,
  ServerType,
  TabId,
  ThemeMode,
} from '../types/pdc';
import { soundEngine } from '../utils/sound';

interface LandingPageProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  soundEnabled: boolean;
  onToggleSound: () => void;
  engineMode: ExecutionEngineMode;
  hardware: HardwareInfo;
  previewServerType: ServerType;
  previewWorkers: number;
  onChangePreview: (st: ServerType, workers: number) => void;
  onEnterWorkspace: (targetTab: TabId) => void;
  heroStage: React.ReactNode;
}

const FEATURE_CARDS: Array<{
  num: string;
  title: string;
  desc: string;
  target: TabId;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    num: '01',
    title: '3D Hardware View',
    desc: 'Watch phones, laptops, and desktops send tasks through a main server to an 8-core worker rack with spinning fans.',
    target: 'overview',
    icon: Cpu,
  },
  {
    num: '02',
    title: 'Command Deck & 16-Config Test',
    desc: 'Send 5 to 100 requests at the exact same time, inspect the JSON message format, and track live progress.',
    target: 'lab',
    icon: Layers,
  },
  {
    num: '03',
    title: 'Speed Charts & PNG Reports',
    desc: 'Compare total time, speedup, CPU efficiency, and requests per second with interactive graphs.',
    target: 'performance',
    icon: Gauge,
  },
  {
    num: '04',
    title: 'Automatic Answer Checks',
    desc: 'Run all 14 automated tests to prove both servers always return the exact same correct answer.',
    target: 'methodology',
    icon: FlaskConical,
  },
];

export const LandingPage: React.FC<LandingPageProps> = React.memo(({
  theme,
  onToggleTheme,
  soundEnabled,
  onToggleSound,
  engineMode,
  hardware,
  previewServerType,
  previewWorkers,
  onChangePreview,
  onEnterWorkspace,
  heroStage,
}) => {
  return (
    <div className="aureon-backdrop min-h-screen w-full text-zinc-900 dark:text-white">
      {/* CLEAN ARCHITECTURAL LANDING HEADER */}
      <header className="sticky top-0 z-40 border-b border-zinc-900/10 bg-[#FAF8F4]/95 backdrop-blur-md dark:border-white/10 dark:bg-[#060608]/95">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between px-5 lg:px-10">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#C89B2B]/50 bg-gradient-to-br from-[#FAF6EA] to-[#EAE3D2] shadow-sm dark:border-[#D4AF37]/45 dark:from-[#1f1a10] dark:to-[#0a0a0e]">
              <svg viewBox="0 0 28 28" className="h-5 w-5" fill="none">
                <circle cx="14" cy="14" r="10.5" stroke="#C89B2B" strokeWidth="1.5" />
                <circle
                  cx="14"
                  cy="14"
                  r="6.5"
                  stroke="currentColor"
                  strokeWidth="1"
                  strokeDasharray="3 2"
                  className="text-zinc-500 dark:text-zinc-300"
                />
                <polygon
                  points="14,5.5 18.5,14 14,22.5 9.5,14"
                  fill="rgba(212,175,55,0.26)"
                  stroke="#C89B2B"
                  strokeWidth="1.2"
                />
                <circle cx="14" cy="14" r="2" fill="#E11D48" />
              </svg>
            </div>
            <div className="leading-tight">
              <span className="font-sans text-base font-bold tracking-[0.04em] text-zinc-900 dark:text-white">
                Sync<span className="gold-text-gradient">Bridge</span>
              </span>
              <p className="font-mono text-[9.5px] uppercase tracking-[0.18em] text-zinc-500 dark:text-zinc-400">
                DLSU-Dasmariñas
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="hidden items-center gap-1.5 rounded-full border border-zinc-900/10 bg-white px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-zinc-600 sm:inline-flex dark:border-white/10 dark:bg-[#0e0e13] dark:text-zinc-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 shadow-[0_0_6px_#10B981]" />
              <Radio className="h-3 w-3" />
              {engineMode === 'demo'
                ? `Demo Mode · ${hardware.logical_cores} Threads`
                : `Multi-Core Ready · ${hardware.logical_cores} Threads`}
            </span>

            <button
              type="button"
              onClick={() => {
                soundEngine.playClick();
                onToggleTheme();
              }}
              aria-label="Toggle theme"
              title={
                theme === 'dark'
                  ? 'Switch to Alabaster Light Studio'
                  : 'Switch to Obsidian Dark Atelier'
              }
              className="flex items-center gap-1.5 rounded-full border border-[#C89B2B]/40 bg-white px-3 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-800 shadow-sm hover:border-[#9A7218] dark:border-[#D4AF37]/40 dark:bg-[#14120c] dark:text-[#FAF0C8]"
            >
              {theme === 'dark' ? (
                <>
                  <Sun className="h-3.5 w-3.5 text-[#F5D67B]" />
                  <span>Light</span>
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5 text-[#9A7218]" />
                  <span>Dark</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onToggleSound}
              aria-label={soundEnabled ? 'Mute sound' : 'Enable sound'}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-zinc-900/12 bg-white text-zinc-500 hover:text-zinc-900 dark:border-white/12 dark:bg-[#0e0e13] dark:text-zinc-400 dark:hover:text-white"
            >
              {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => {
                soundEngine.playClick();
                onEnterWorkspace('lab');
              }}
              className="btn-gold hidden items-center gap-1.5 rounded-full px-4 py-1.5 font-mono text-[10.5px] uppercase tracking-wider md:inline-flex"
            >
              <span>Launch Lab</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* MAIN HERO SECTION */}
      <main className="mx-auto max-w-[1440px] px-5 py-8 lg:px-10 lg:py-12">
        <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12 lg:gap-10">
          {/* LEFT: EDITORIAL HERO COPY + PRIMARY CTAs */}
          <div className="space-y-6 lg:col-span-5">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#C89B2B]/45 bg-[#FAF4E4] px-3.5 py-1.5 dark:border-[#D4AF37]/40 dark:bg-[#15120b]">
              <span className="h-2 w-2 rounded-full bg-[#D4AF37]" />
              <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#7D5A0E] dark:text-[#FAF0C8]">
                PARALLEL &amp; DISTRIBUTED COMPUTING
              </span>
            </div>

            <div className="space-y-3">
              <h1 className="text-4xl font-bold leading-[1.04] tracking-tight text-zinc-900 sm:text-5xl xl:text-6xl dark:text-white">
                Sync<span className="gold-text-gradient">Bridge</span>
              </h1>
              <p className="text-xl font-medium tracking-tight text-zinc-700 sm:text-2xl dark:text-zinc-200">
                Sequential vs. Parallel Multi-Core Client-Server Processing
              </p>
            </div>

            <p className="max-w-lg text-sm leading-relaxed text-zinc-600 sm:text-base dark:text-zinc-400">
              See how a single-threaded server slows down when requests pile up, compared to a
              multi-core server using ProcessPoolExecutor to split work across CPU cores. Includes
              a live 3D hardware view, speed charts, and automatic answer checks.
            </p>

            {/* PRIMARY ENTRY ACTIONS (User decides when to enter — ZERO auto-redirect!) */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => {
                  soundEngine.playClick();
                  onEnterWorkspace('lab');
                }}
                className="btn-gold group inline-flex items-center gap-2.5 rounded-full px-6 py-3.5 font-mono text-xs uppercase tracking-[0.14em]"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>Launch Simulation</span>
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
              </button>

              <button
                type="button"
                onClick={() => {
                  soundEngine.playClick();
                  onEnterWorkspace('overview');
                }}
                className="btn-silver inline-flex items-center gap-2 rounded-full px-5 py-3.5 font-mono text-xs uppercase tracking-[0.12em]"
              >
                <span>Guided Showcase</span>
              </button>
            </div>

            {/* HARDWARE & BENCHMARK KEY SPECS */}
            <div className="grid grid-cols-3 gap-3 pt-2">
              <div className="glass-card rounded-2xl px-3.5 py-3">
                <span className="micro-label">Workloads</span>
                <p className="mt-1 font-mono text-sm font-bold text-zinc-900 dark:text-white">
                  3 CPU Jobs
                </p>
                <p className="mt-0.5 font-mono text-[10px] text-zinc-500">Prime · Matrix · SHA</p>
              </div>

              <div className="glass-card rounded-2xl px-3.5 py-3">
                <span className="micro-label">Burst Sync</span>
                <p className="mt-1 font-mono text-sm font-bold text-[#8C6510] dark:text-[#F5D67B]">
                  N = 5–100
                </p>
                <p className="mt-0.5 font-mono text-[10px] text-zinc-500">threading.Barrier</p>
              </div>

              <div className="glass-card rounded-2xl px-3.5 py-3">
                <span className="micro-label">Verification</span>
                <p className="mt-1 font-mono text-sm font-bold text-emerald-700 dark:text-emerald-300">
                  100% Match
                </p>
                <p className="mt-0.5 font-mono text-[10px] text-zinc-500">
                  {hardware.logical_cores} Logical Threads
                </p>
              </div>
            </div>
          </div>

          {/* RIGHT: HUGE LIVE INTERACTIVE 3D HARDWARE STAGE PREVIEW */}
          <div className="lg:col-span-7">
            <div className="glass-panel flex flex-col overflow-hidden rounded-3xl">
              {/* Top Interactive Preview Bezel */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-900/10 bg-[#F4F1EA] px-4 py-3 dark:border-white/10 dark:bg-[#0d0d12]">
                <div className="flex items-center gap-2">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      previewServerType === 'sequential'
                        ? 'bg-[#E11D48]'
                        : 'bg-[#D4AF37] shadow-[0_0_8px_#D4AF37]'
                    }`}
                  />
                  <span className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.14em] text-zinc-900 dark:text-white">
                    Live 3D Preview ·{' '}
                    {previewServerType === 'sequential'
                      ? 'Sequential HoL (1 Core)'
                      : `Parallel (${previewWorkers} Workers)`}
                  </span>
                </div>

                <div className="flex items-center gap-1">
                  {[
                    { label: 'Seq HoL', st: 'sequential' as const, w: 1 },
                    { label: '2w', st: 'parallel' as const, w: 2 },
                    { label: '4w', st: 'parallel' as const, w: 4 },
                    { label: '8w', st: 'parallel' as const, w: 8 },
                  ].map((opt) => {
                    const active =
                      previewServerType === opt.st && previewWorkers === opt.w;
                    return (
                      <button
                        key={opt.label}
                        type="button"
                        onClick={() => {
                          soundEngine.playClick();
                          onChangePreview(opt.st, opt.w);
                        }}
                        className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] ${
                          active
                            ? opt.st === 'sequential'
                              ? 'border-[#E11D48]/60 bg-[#FFF1F2] font-semibold text-[#BE123C] dark:border-[#F43F5E]/70 dark:bg-[#E11D48]/25 dark:text-[#FB7185]'
                              : 'border-[#C89B2B] bg-[#FAF4E4] font-semibold text-[#7D5A0E] dark:border-[#D4AF37]/70 dark:bg-[#D4AF37]/20 dark:text-[#FAF0C8]'
                            : 'border-zinc-900/12 bg-white text-zinc-600 hover:text-zinc-900 dark:border-white/10 dark:bg-[#14141b] dark:text-zinc-400 dark:hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Properly Sized WebGL Stage Container (NEVER collapses!) */}
              <div className="relative h-[380px] w-full sm:h-[460px] lg:h-[520px]">
                {heroStage}
              </div>

              {/* Bottom Hint Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-900/10 bg-[#F4F1EA] px-4 py-2.5 font-mono text-[10px] text-zinc-500 dark:border-white/10 dark:bg-[#0d0d12] dark:text-zinc-400">
                <span>Drag to orbit · Scroll to zoom · Click any blade to inspect</span>
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playClick();
                    onEnterWorkspace('lab');
                  }}
                  className="inline-flex items-center gap-1 font-semibold text-[#8C6510] hover:underline dark:text-[#F5D67B]"
                >
                  <span>Open Full Command Deck</span>
                  <ArrowRight className="h-3 w-3" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* 4 QUICK-LAUNCH ARCHITECTURE CARDS */}
        <section className="mt-12 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {FEATURE_CARDS.map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.num}
                type="button"
                onClick={() => {
                  soundEngine.playClick();
                  onEnterWorkspace(card.target);
                }}
                className="glass-card group flex flex-col justify-between rounded-2xl p-5 text-left"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#C89B2B]/40 bg-[#FAF4E4] text-[#9A7218] dark:border-[#D4AF37]/35 dark:bg-[#15120b] dark:text-[#F5D67B]">
                      <Icon className="h-4 w-4" />
                    </div>
                    <span className="font-mono text-[10px] font-bold tracking-widest text-zinc-400 dark:text-zinc-500">
                      {card.num}
                    </span>
                  </div>
                  <h2 className="mt-4 text-sm font-semibold text-zinc-900 dark:text-white">
                    {card.title}
                  </h2>
                  <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                    {card.desc}
                  </p>
                </div>
                <div className="mt-4 inline-flex items-center gap-1.5 font-mono text-[10.5px] font-semibold uppercase tracking-wider text-[#8C6510] dark:text-[#F5D67B]">
                  <span>Open Module</span>
                  <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-1" />
                </div>
              </button>
            );
          })}
        </section>

        {/* COMPACT ACADEMIC FOOTER */}
        <footer className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-zinc-900/10 pt-6 text-xs text-zinc-500 dark:border-white/10 dark:text-zinc-400">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <span>
              <strong className="text-zinc-800 dark:text-zinc-200">
                De La Salle University – Dasmariñas
              </strong>{' '}
              · Parallel &amp; Distributed Computing (Topic 09)
            </span>
          </div>
          <div className="font-mono text-[10.5px]">
            David Russell O. Thomas · Joshua S. Catabay · Andrew B. Valenzuela · Genenis Makabenta
          </div>
        </footer>
      </main>
    </div>
  );
});
