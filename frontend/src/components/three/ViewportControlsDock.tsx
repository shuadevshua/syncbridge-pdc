import React from 'react';
import {
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { CameraPreset } from './ComputeCore3D';
import { soundEngine } from '../../utils/sound';

interface ViewportControlsDockProps {
  activePreset: CameraPreset;
  onSelectPreset: (preset: CameraPreset) => void;
  onZoom: (delta: number) => void;
  autoRotate: boolean;
  onToggleAutoRotate: () => void;
  simPaused: boolean;
  onToggleSimPaused: () => void;
  simSpeed: number;
  onChangeSimSpeed: (speed: number) => void;
  selectedWorker: number | null;
  activeWorkers: number;
  physicalCores: number;
  serverType: 'sequential' | 'parallel';
  onClearSelectedWorker: () => void;
}

export const ViewportControlsDock: React.FC<ViewportControlsDockProps> = ({
  activePreset,
  onSelectPreset,
  onZoom,
  autoRotate,
  onToggleAutoRotate,
  simPaused,
  onToggleSimPaused,
  simSpeed,
  onChangeSimSpeed,
  selectedWorker,
  activeWorkers,
  physicalCores,
  serverType,
  onClearSelectedWorker,
}) => {
  const presets: Array<{ id: CameraPreset; label: string }> = [
    { id: 'iso', label: 'Iso' },
    { id: 'front', label: 'Front' },
    { id: 'top', label: 'Top' },
  ];

  const speeds = [0.5, 1, 2];

  const isCoreActive = (idx: number) =>
    serverType === 'sequential' ? idx === 0 : idx < activeWorkers;

  const workerStatus =
    selectedWorker !== null
      ? isCoreActive(selectedWorker)
        ? serverType === 'parallel' && selectedWorker >= physicalCores
          ? `CONTEXT-SWITCHING (> ${physicalCores} CORES)`
          : serverType === 'sequential'
            ? 'SINGLE-CORE HoL ACTIVE'
            : 'ACTIVE WORKER BLADE'
        : 'IDLE STANDBY (FAN OFF)'
      : null;

  return (
    <div className="space-y-2">
      {selectedWorker !== null && workerStatus && (
        <div className="flex items-center justify-between rounded-xl border border-[#C89B2B]/45 bg-[#FAF6EA] px-3 py-1.5 font-mono text-[10px] dark:bg-[#12100b]">
          <div className="flex items-center gap-2">
            <span
              className={`h-2 w-2 rounded-full ${
                workerStatus === 'ACTIVE WORKER BLADE'
                  ? 'bg-[#D4AF37]'
                  : workerStatus === 'IDLE STANDBY (FAN OFF)'
                    ? 'bg-zinc-400 dark:bg-zinc-500'
                    : workerStatus === 'SINGLE-CORE HoL ACTIVE'
                      ? 'bg-[#E11D48]'
                      : 'bg-amber-500'
              }`}
            />
            <span className="font-semibold text-zinc-900 dark:text-white">
              Worker Blade W{selectedWorker + 1} (Bay {selectedWorker < 4 ? 'A' : 'B'}-
              {(selectedWorker % 4) + 1})
            </span>
            <span className="text-zinc-400 dark:text-zinc-500">·</span>
            <span
              className={
                workerStatus === 'ACTIVE WORKER BLADE'
                  ? 'text-[#9A7218] dark:text-[#F5D67B]'
                  : workerStatus === 'IDLE STANDBY (FAN OFF)'
                    ? 'text-zinc-500 dark:text-zinc-400'
                    : workerStatus === 'SINGLE-CORE HoL ACTIVE'
                      ? 'text-[#BE123C] dark:text-[#FB7185]'
                      : 'text-amber-700 dark:text-amber-300'
              }
            >
              {workerStatus}
            </span>
          </div>
          <button
            type="button"
            onClick={onClearSelectedWorker}
            className="text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
          >
            ✕
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-0.5 rounded-full border border-zinc-900/12 bg-white p-0.5 shadow-sm dark:border-white/12 dark:bg-[#0c0c10] dark:shadow-none">
          {presets.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                soundEngine.playClick();
                onSelectPreset(p.id);
              }}
              className={`rounded-full px-2.5 py-1 font-mono text-[10px] transition ${activePreset === p.id
                ? 'bg-gradient-to-r from-[#F5D67B] to-[#C89B2B] font-semibold text-[#060608]'
                : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white'
                }`}
            >
              {p.label}
            </button>
          ))}
          <button
            type="button"
            title="Reset Camera"
            onClick={() => {
              soundEngine.playClick();
              onSelectPreset('iso');
            }}
            className="rounded-full p-1 text-zinc-500 transition hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
        </div>

        <div className="flex items-center gap-1 rounded-full border border-zinc-900/12 bg-white px-2 py-0.5 shadow-sm dark:border-white/12 dark:bg-[#0c0c10] dark:shadow-none">
          <button
            type="button"
            title="Zoom In"
            onClick={() => {
              soundEngine.playClick();
              onZoom(-1.2);
            }}
            className="rounded-full p-1 text-zinc-600 transition hover:text-[#9A7218] dark:text-zinc-300 dark:hover:text-[#F5D67B]"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Zoom Out"
            onClick={() => {
              soundEngine.playClick();
              onZoom(1.2);
            }}
            className="rounded-full p-1 text-zinc-600 transition hover:text-[#9A7218] dark:text-zinc-300 dark:hover:text-[#F5D67B]"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>

          <span className="h-3.5 w-[1px] bg-zinc-900/12 dark:bg-white/12" />

          <button
            type="button"
            onClick={() => {
              soundEngine.playClick();
              onToggleAutoRotate();
            }}
            className={`flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px] transition ${autoRotate
              ? 'bg-[#D4AF37]/20 text-[#8C6510] ring-1 ring-[#C89B2B]/50 dark:bg-[#D4AF37]/25 dark:text-[#FAF0C8]'
              : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white'
              }`}
          >
            <RotateCw className="h-3 w-3" />
            <span>Orbit</span>
          </button>

          <span className="h-3.5 w-[1px] bg-zinc-900/12 dark:bg-white/12" />

          <button
            type="button"
            title={simPaused ? 'Resume' : 'Pause'}
            onClick={() => {
              soundEngine.playClick();
              onToggleSimPaused();
            }}
            className={`rounded-full p-1 transition ${simPaused
              ? 'bg-[#E11D48]/15 text-[#BE123C] dark:bg-[#E11D48]/25 dark:text-[#FB7185]'
              : 'text-zinc-600 hover:text-[#9A7218] dark:text-zinc-300 dark:hover:text-[#F5D67B]'
              }`}
          >
            {simPaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
          </button>

          {speeds.map((sp) => (
            <button
              key={sp}
              type="button"
              onClick={() => {
                soundEngine.playClick();
                onChangeSimSpeed(sp);
              }}
              className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] transition ${simSpeed === sp
                ? 'bg-zinc-900/10 font-semibold text-zinc-900 dark:bg-white/15 dark:text-white'
                : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white'
                }`}
            >
              {sp}×
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
