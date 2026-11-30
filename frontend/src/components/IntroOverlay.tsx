import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowRight, Volume2, VolumeX } from 'lucide-react';
import { soundEngine } from '../utils/sound';

interface IntroOverlayProps {
  soundEnabled: boolean;
  onToggleSound: () => void;
  onFinish: () => void;
}

export const IntroOverlay: React.FC<IntroOverlayProps> = ({
  soundEnabled,
  onToggleSound,
  onFinish,
}) => {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    soundEngine.playIntroBoot();
    const duration = 4000;
    const start = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const pct = Math.min(100, ((now - start) / duration) * 100);
      setProgress(pct);
      if (pct < 100) rafId = requestAnimationFrame(tick);
      else onFinish();
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [onFinish]);

  return (
    <motion.div
      initial={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.6, ease: [0.22, 1, 0.36, 1] } }}
      className="pointer-events-none fixed inset-0 z-50 flex flex-col justify-between p-8 md:p-14"
    >
      <motion.div
        initial={{ opacity: 0, y: -12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.25, duration: 0.7 }}
        className="flex items-center justify-between"
      >
        <div className="flex items-center gap-3">
          <span className="h-2 w-2 animate-pulse rounded-full bg-[#D4AF37]" />
          <span className="font-mono text-[11px] uppercase tracking-[0.24em] text-zinc-600 dark:text-zinc-300">
            DLSU-DASMARIÑAS · PDC LABORATORY // BOOT SEQUENCE
          </span>
        </div>
        <span className="hidden font-mono text-[10px] uppercase tracking-[0.2em] text-[#9A7218] sm:inline dark:text-[#F5D67B]">
          TOPIC 09 · MULTI-CORE TCP
        </span>
      </motion.div>

      <div className="flex flex-col items-start justify-between gap-6 md:flex-row md:items-end">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.75, duration: 0.85, ease: [0.22, 1, 0.36, 1] }}
          className="max-w-xl"
        >
          <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-[#C89B2B]/45 bg-white/85 px-3.5 py-1 font-mono text-[10px] uppercase tracking-[0.22em] text-[#8C6510] backdrop-blur-md dark:bg-[#14110b]/85 dark:text-[#FAF0C8]">
            <span>CLIENT-SERVER BENCHMARKING SYSTEM</span>
          </div>
          <h1 className="text-5xl font-bold tracking-tight text-zinc-900 md:text-6xl dark:text-white">
            Sync<span className="gold-text-gradient">Bridge</span>
          </h1>
          <p className="mt-2 text-base font-light tracking-wide text-zinc-600 md:text-lg dark:text-zinc-300">
            Sequential vs. Parallel Multi-Core Client-Server Processing
          </p>

          <div className="mt-5 h-[2px] w-64 overflow-hidden rounded-full bg-zinc-300 dark:bg-zinc-800">
            <div
              className="h-full bg-gradient-to-r from-[#D4AF37] via-[#E5BE52] to-[#E11D48] transition-all duration-75"
              style={{ width: `${progress}%` }}
            />
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.4, duration: 0.55 }}
          className="pointer-events-auto flex items-center gap-3"
        >
          <button
            type="button"
            onClick={onToggleSound}
            className="btn-silver flex items-center gap-2 rounded-full px-4 py-2 font-mono text-xs"
          >
            {soundEnabled ? (
              <Volume2 className="h-3.5 w-3.5 text-[#9A7218] dark:text-[#F5D67B]" />
            ) : (
              <VolumeX className="h-3.5 w-3.5 text-zinc-400" />
            )}
            <span>{soundEnabled ? 'Sound on' : 'Mute sound'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              soundEngine.playClick();
              onFinish();
            }}
            className="btn-gold flex items-center gap-2 rounded-full px-5 py-2 font-mono text-xs uppercase tracking-wider"
          >
            <span>Skip intro</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </motion.div>
      </div>
    </motion.div>
  );
};
