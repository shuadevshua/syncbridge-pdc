import React from 'react';
import { motion } from 'framer-motion';
import { Cpu, Layers, Moon, Sun, Volume2, VolumeX } from 'lucide-react';
import type { ExecutionEngineMode, TabId, ThemeMode } from '../types/pdc';
import { soundEngine } from '../utils/sound';

interface TopNavProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  onGoHome: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  engineMode: ExecutionEngineMode;
  onToggleEngineMode: (mode: ExecutionEngineMode) => void;
  soundEnabled: boolean;
  onToggleSound: () => void;
  isRunning: boolean;
}

const NAV_ITEMS: Array<{ id: TabId; num: string; label: string }> = [
  { id: 'overview', num: '01', label: 'Showcase' },
  { id: 'lab', num: '02', label: 'Command Deck' },
  { id: 'inspector', num: '03', label: 'Packet Trace' },
  { id: 'performance', num: '04', label: 'Telemetry' },
  { id: 'methodology', num: '05', label: 'Blueprint' },
];

export const TopNav: React.FC<TopNavProps> = React.memo(({
  activeTab,
  onSelectTab,
  onGoHome,
  theme,
  onToggleTheme,
  engineMode,
  onToggleEngineMode,
  soundEnabled,
  onToggleSound,
  isRunning,
}) => {
  return (
    <header className="sticky top-0 z-40 border-b border-zinc-900/10 bg-[#FAF8F4]/95 backdrop-blur-md dark:border-white/10 dark:bg-[#060608]/95">
      <div className="mx-auto flex h-16 max-w-[1640px] items-center justify-between gap-2 px-3 sm:px-5 lg:px-7">
        {/* Left: SyncBridge Emblem (Click to return to Landing Page) */}
        <button
          type="button"
          title="Back to Landing Page"
          onClick={() => {
            soundEngine.playClick();
            onGoHome();
          }}
          className="group flex shrink-0 items-center gap-2 text-left sm:gap-3"
        >
          <div className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#C89B2B]/50 bg-gradient-to-br from-[#FAF6EA] to-[#EAE3D2] shadow-sm transition group-hover:border-[#9A7218] sm:h-9 sm:w-9 dark:border-[#D4AF37]/45 dark:from-[#1f1a10] dark:to-[#0a0a0e] dark:shadow-[0_0_20px_rgba(212,175,55,0.2)]">
            <svg viewBox="0 0 28 28" className="h-4 w-4 sm:h-5 sm:w-5" fill="none">
              <circle cx="14" cy="14" r="10.5" stroke="#C89B2B" strokeWidth="1.5" />
              <circle cx="14" cy="14" r="6.5" stroke="currentColor" strokeWidth="1" strokeDasharray="3 2" className="text-zinc-500 dark:text-zinc-300" />
              <polygon points="14,5.5 18.5,14 14,22.5 9.5,14" fill="rgba(212,175,55,0.26)" stroke="#C89B2B" strokeWidth="1.2" />
              <circle cx="14" cy="14" r="2" fill="#E11D48" />
            </svg>
          </div>
          <div className="leading-tight">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <span className="font-sans text-sm font-bold tracking-[0.04em] text-zinc-900 sm:text-base dark:text-white">
                Sync<span className="gold-text-gradient">Bridge</span>
              </span>
              {isRunning && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#E11D48]/50 bg-[#E11D48]/12 px-1.5 py-0.5 font-mono text-[8.5px] uppercase tracking-wider text-[#BE123C] sm:px-2 sm:text-[9px] dark:text-[#FB7185]">
                  <span className="h-1.5 w-1.5 animate-ping rounded-full bg-[#E11D48]" />
                  LIVE
                </span>
              )}
            </div>
            <p className="hidden font-mono text-[9.5px] uppercase tracking-[0.18em] text-zinc-500 sm:block dark:text-zinc-400">
              PDC Multi-Core TCP
            </p>
          </div>
        </button>

        {/* Center: Numbered Luxury Nav */}
        <nav className="hidden items-center gap-1 rounded-full border border-zinc-900/10 bg-[#EFECE4] p-1 md:flex dark:border-white/10 dark:bg-[#0e0e13]">
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  soundEngine.playClick();
                  onSelectTab(item.id);
                }}
                onMouseEnter={() => soundEngine.playHover()}
                className={`relative flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium tracking-wide transition-colors active:scale-[0.97] ${
                  active
                    ? 'font-semibold text-[#060608]'
                    : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="syncbridge-nav-pill"
                    transition={{ type: 'spring', stiffness: 640, damping: 42, mass: 0.45 }}
                    className="absolute inset-0 rounded-full bg-gradient-to-r from-[#FAF0C8] via-[#E5BE52] to-[#C89B2B] shadow-[0_2px_12px_rgba(180,138,35,0.32)]"
                  />
                )}
                <span
                  className={`relative z-10 font-mono text-[10px] ${
                    active ? 'text-[#060608]/70' : 'text-[#9A7218] dark:text-[#D4AF37]/80'
                  }`}
                >
                  {item.num}
                </span>
                <span className="relative z-10">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Right: Multi-Core / Demo Switch + Theme + Sound */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <div
            className="flex items-center rounded-full border border-zinc-900/12 bg-[#EFECE4] p-0.5 font-mono text-[9.5px] uppercase tracking-wider sm:text-[10px] dark:border-white/12 dark:bg-[#0e0e13]"
            title="Switch between real Multi-Core processing on your device CPU and instant Demo simulation"
          >
            <button
              type="button"
              onClick={() => {
                soundEngine.playClick();
                onToggleEngineMode('multicore');
              }}
              title="Real Multi-Core processing using Web Workers on your device's CPU"
              className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 transition sm:px-3 ${
                engineMode === 'multicore'
                  ? 'bg-white text-zinc-900 shadow-sm ring-1 ring-[#C89B2B]/50 dark:bg-[#D4AF37]/20 dark:text-[#FAF0C8]'
                  : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
              }`}
            >
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500 shadow-[0_0_6px_#10B981]" />
              <Cpu className="hidden h-3 w-3 text-[#9A7218] sm:block dark:text-[#F5D67B]" />
              <span>Multi-Core</span>
            </button>

            <button
              type="button"
              onClick={() => {
                soundEngine.playClick();
                onToggleEngineMode('demo');
              }}
              title="Instant calibrated simulation and CSV mode"
              className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 transition sm:px-3 ${
                engineMode === 'demo'
                  ? 'bg-zinc-900 text-white shadow-sm dark:bg-white/15 dark:text-white'
                  : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
              }`}
            >
              <Layers className="hidden h-3 w-3 sm:block" />
              <span>Demo</span>
            </button>
          </div>

          {/* Creative Theme Switch: Obsidian Dark <-> Alabaster Light Studio */}
          <button
            type="button"
            onClick={() => {
              soundEngine.playClick();
              onToggleTheme();
            }}
            title={
              theme === 'dark'
                ? 'Switch to Alabaster Light Studio'
                : 'Switch to Obsidian Dark Atelier'
            }
            aria-label="Toggle theme"
            className="flex items-center gap-1.5 rounded-full border border-[#C89B2B]/40 bg-white px-2.5 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-800 shadow-sm transition hover:border-[#9A7218] dark:border-[#D4AF37]/40 dark:bg-[#14120c] dark:text-[#FAF0C8]"
          >
            {theme === 'dark' ? (
              <>
                <Sun className="h-3.5 w-3.5 text-[#F5D67B]" />
                <span className="hidden sm:inline">Light</span>
              </>
            ) : (
              <>
                <Moon className="h-3.5 w-3.5 text-[#9A7218]" />
                <span className="hidden sm:inline">Dark</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onToggleSound}
            aria-label={soundEnabled ? 'Mute sound' : 'Enable sound'}
            className={`flex h-8 w-8 items-center justify-center rounded-full border transition ${
              soundEnabled
                ? 'border-[#C89B2B]/60 bg-[#FAF0C8]/50 text-[#8C6510] dark:bg-[#D4AF37]/15 dark:text-[#FAF0C8]'
                : 'border-zinc-900/12 bg-white text-zinc-500 hover:text-zinc-900 dark:border-white/12 dark:bg-[#0e0e13] dark:text-zinc-400 dark:hover:text-white'
            }`}
          >
            {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* Mobile Nav Strip */}
      <div className="flex items-center gap-1 overflow-x-auto border-t border-zinc-900/10 px-4 py-1.5 md:hidden dark:border-white/10">
        {NAV_ITEMS.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                soundEngine.playClick();
                onSelectTab(item.id);
              }}
              className={`whitespace-nowrap rounded-full px-3 py-1 font-mono text-[11px] ${
                active
                  ? 'bg-[#E5BE52] font-semibold text-[#060608]'
                  : 'text-zinc-500 dark:text-zinc-400'
              }`}
            >
              {item.num} {item.label}
            </button>
          );
        })}
      </div>
    </header>
  );
});
