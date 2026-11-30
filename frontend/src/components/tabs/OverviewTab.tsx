import React, { useCallback, useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, ChevronLeft, ChevronRight, Cpu, Layers, ShieldCheck } from 'lucide-react';
import type { TabId } from '../../types/pdc';
import { soundEngine } from '../../utils/sound';

interface OverviewTabProps {
  slide: 0 | 1 | 2;
  onSlideChange: (slide: 0 | 1 | 2) => void;
  onNavigate: (tab: TabId) => void;
}

const CHAPTERS: Array<{
  index: string;
  tag: string;
  headline: string;
  description: string;
  ctaLabel: string;
  ctaTarget: TabId;
  metrics: Array<{ label: string; value: string }>;
  highlights: string[];
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    index: '01',
    tag: 'CHAPTER 01 // ARCHITECTURE COMPARISON',
    headline: 'One workload. Two architectures.',
    description:
      'See how the same heavy CPU tasks run on a single-threaded server compared to a multi-core server that uses separate worker processes.',
    ctaLabel: 'OPEN COMMAND DECK',
    ctaTarget: 'lab',
    metrics: [
      { label: 'PROTOCOL', value: 'TCP :65432' },
      { label: 'WORKLOADS', value: '3 CPU-BOUND' },
      { label: 'BASELINE', value: '1 THREAD (HoL)' },
    ],
    highlights: [
      'Left: 3D client devices (phone, laptop, desktop) showing the active task on their screens.',
      'Center: The main server on port 65432 that accepts connections and routes tasks without doing heavy math.',
      'Right: An 8-blade worker rack with spinning cooling fans. Click any blade to slide it out.',
    ],
    icon: Cpu,
  },
  {
    index: '02',
    tag: 'CHAPTER 02 // MULTI-CORE PARALLELISM',
    headline: 'Fire burst traffic. Split across cores.',
    description:
      'Send many client requests at the exact same time with threading.Barrier and watch ProcessPoolExecutor split the work across 2, 4, or 8 CPU workers.',
    ctaLabel: 'CONFIGURE EXPERIMENT',
    ctaTarget: 'lab',
    metrics: [
      { label: 'BURST SYNC', value: 'threading.Barrier' },
      { label: 'WORKERS', value: '2 / 4 / 8 CORES' },
      { label: 'GIL BYPASS', value: 'MULTIPROCESSING' },
    ],
    highlights: [
      'In Sequential mode, red packets pile up in a traffic jam waiting for one worker.',
      'In Parallel mode, the main server sends gold request packets to multiple worker blades at once.',
      'If you pick more workers than your CPU cores, extra blades turn red to warn of overload.',
    ],
    icon: Layers,
  },
  {
    index: '03',
    tag: 'CHAPTER 03 // ANSWER VERIFICATION',
    headline: 'Verify every response.',
    description:
      'Fixed test seeds make sure every server returns the exact same answer while measuring total time (T), speedup (S), efficiency (E), and throughput.',
    ctaLabel: 'INSPECT BLUEPRINT',
    ctaTarget: 'methodology',
    metrics: [
      { label: 'WIRE FORMAT', value: '4-BYTE JSON' },
      { label: 'VERIFICATION', value: '100% MATCHED' },
      { label: 'ANALYTICS', value: 'T · S · E · REQ/S' },
    ],
    highlights: [
      'Every server reply is checked against the exact expected answer from common/workloads.py.',
      'Green verified packets return along the cables and mark PASSED on all client screens.',
      'Run the full 16-config test, run all 14 correctness checks, or export report charts straight from the app.',
    ],
    icon: ShieldCheck,
  },
];

export const OverviewTab: React.FC<OverviewTabProps> = React.memo(({
  slide,
  onSlideChange,
  onNavigate,
}) => {
  const goPrev = useCallback(() => {
    const next = (slide === 0 ? 2 : slide - 1) as 0 | 1 | 2;
    soundEngine.playClick();
    onSlideChange(next);
  }, [slide, onSlideChange]);

  const goNext = useCallback(() => {
    const next = ((slide + 1) % 3) as 0 | 1 | 2;
    soundEngine.playClick();
    onSlideChange(next);
  }, [slide, onSlideChange]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') goNext();
      else if (e.key === 'ArrowLeft') goPrev();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goNext, goPrev]);

  const chapter = CHAPTERS[slide];
  const Icon = chapter.icon;

  return (
    <section className="flex min-h-[calc(100vh-4rem)] flex-col justify-between p-6 lg:p-10">
      <div className="my-auto space-y-6">
        <AnimatePresence mode="wait">
          <motion.div
            key={slide}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
            className="space-y-6"
          >
            {/* Chapter Tag */}
            <div className="inline-flex items-center gap-2 rounded-full border border-[#C89B2B]/45 bg-[#FAF4E4] px-3.5 py-1.5 dark:border-[#D4AF37]/40 dark:bg-[#15120b]">
              <Icon className="h-3.5 w-3.5 text-[#9A7218] dark:text-[#F5D67B]" />
              <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#7D5A0E] dark:text-[#FAF0C8]">
                {chapter.tag}
              </span>
            </div>

            {/* Bold Editorial Headline */}
            <h1 className="text-4xl font-bold leading-[1.08] tracking-tight sm:text-5xl">
              <span className="gold-text-gradient">{chapter.headline}</span>
            </h1>

            {/* Description */}
            <p className="max-w-xl text-sm leading-relaxed text-zinc-600 sm:text-base dark:text-zinc-300">
              {chapter.description}
            </p>

            {/* Spec Cards */}
            <div className="grid grid-cols-3 gap-3">
              {chapter.metrics.map((m) => (
                <div key={m.label} className="glass-card rounded-xl px-3.5 py-3">
                  <p className="font-mono text-[9px] uppercase tracking-[0.15em] text-zinc-500 dark:text-zinc-400">
                    {m.label}
                  </p>
                  <p className="mt-1 font-mono text-xs font-semibold text-zinc-900 dark:text-white">
                    {m.value}
                  </p>
                </div>
              ))}
            </div>

            {/* Simulation Guide Points */}
            <div className="glass-panel space-y-2.5 rounded-2xl p-4">
              <span className="micro-label text-[#9A7218] dark:text-[#F5D67B]">
                WHAT YOU SEE IN THE 3D HARDWARE STAGE
              </span>
              <ul className="space-y-2">
                {chapter.highlights.map((item, i) => (
                  <li
                    key={i}
                    className="flex items-start gap-2.5 text-xs leading-relaxed text-zinc-700 dark:text-zinc-300"
                  >
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#C89B2B] dark:bg-[#E5BE52]" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Primary CTA */}
            <div className="pt-1">
              <button
                type="button"
                onClick={() => {
                  soundEngine.playClick();
                  onNavigate(chapter.ctaTarget);
                }}
                className="btn-gold group inline-flex items-center gap-2.5 rounded-full px-6 py-3 font-mono text-xs uppercase tracking-[0.14em]"
              >
                <span>{chapter.ctaLabel}</span>
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
              </button>
            </div>
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Bottom Chapter Controls */}
      <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t border-zinc-900/10 pt-5 dark:border-white/10">
        <div className="flex items-center gap-4">
          <div className="font-mono text-xs tracking-[0.2em]">
            <span className="font-bold text-[#9A7218] dark:text-[#F5D67B]">{chapter.index}</span>
            <span className="mx-1.5 text-zinc-400 dark:text-zinc-600">/</span>
            <span className="text-zinc-500 dark:text-zinc-400">03</span>
          </div>

          <div className="flex items-center gap-2">
            {([0, 1, 2] as const).map((idx) => (
              <button
                key={idx}
                type="button"
                aria-label={`Chapter 0${idx + 1}`}
                onClick={() => {
                  soundEngine.playClick();
                  onSlideChange(idx);
                }}
                className={`h-1.5 rounded-full transition-all duration-300 ${
                  slide === idx
                    ? 'w-12 bg-gradient-to-r from-[#B8860B] to-[#E5BE52] shadow-[0_0_10px_rgba(200,155,43,0.45)] dark:from-[#FAF0C8] dark:to-[#D4AF37]'
                    : 'w-4 bg-zinc-300 hover:bg-zinc-400 dark:bg-zinc-700 dark:hover:bg-zinc-500'
                }`}
              />
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={goPrev}
            aria-label="Previous chapter"
            className="btn-silver flex h-9 w-9 items-center justify-center rounded-full"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={goNext}
            aria-label="Next chapter"
            className="btn-silver flex h-9 w-9 items-center justify-center rounded-full"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    </section>
  );
});
