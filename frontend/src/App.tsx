import React, { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ComputeCore3D,
  type CameraCommand,
  type CameraPreset,
  type InspectedClientSignal,
  type ZoomCommand,
} from './components/three/ComputeCore3D';
import { ViewportControlsDock } from './components/three/ViewportControlsDock';
import { LandingPage } from './components/LandingPage';
import { TopNav } from './components/TopNav';
import { ToastContainer } from './components/ToastContainer';
import { OverviewTab } from './components/tabs/OverviewTab';
import { ProcessingLabTab } from './components/tabs/ProcessingLabTab';
import { RequestInspectorTab } from './components/tabs/RequestInspectorTab';
import { PerformanceTab } from './components/tabs/PerformanceTab';
import { MethodologyTab } from './components/tabs/MethodologyTab';
import {
  generatePreset16ConfigDataset,
  runSimulatedBenchmark,
  runSimulatedCorrectnessTests,
} from './engine/simulationEngine';
import {
  detectClientHardware,
  runBrowserCorrectnessSuite,
  runBrowserWorkerBenchmark,
} from './engine/browserWorkerEngine';
import type {
  BenchmarkConfig,
  ClientTelemetryRow,
  CorrectnessSuiteReport,
  ExecutionEngineMode,
  ExecutionLogEntry,
  HardwareInfo,
  LiveRunState,
  MethodologyLayerId,
  RawBenchmarkRow,
  ServerType,
  SummaryRow,
  TabId,
  ThemeMode,
  ToastMessage,
} from './types/pdc';
import {
  computeSummaryFromRaw,
  exportRawToCsv,
  exportSummaryToCsv,
  exportTelemetryToCsv,
  parseCsvLocally,
} from './utils/csv';
import { soundEngine } from './utils/sound';

const CLIENT_HARDWARE: HardwareInfo = detectClientHardware();

const INITIAL_LIVE_STATE: LiveRunState = {
  running: false,
  phase: 'idle',
  server_type: 'parallel',
  workers: 4,
  clients: 25,
  port: 65432,
  config_index: 0,
  total_configs: 0,
  run_index: 0,
  total_runs: 0,
  progress: 0,
  elapsed_sec: 0,
  completed_clients_live: 0,
  cpu_per_core: [],
  error: null,
};

function formatNowTime(): string {
  const d = new Date();
  return d.toTimeString().slice(0, 8);
}

export function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      const stored = window.localStorage.getItem('aureon-theme');
      if (stored === 'light' || stored === 'dark') return stored;
    } catch {
      // Ignore storage access errors
    }
    return 'dark';
  });

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    try {
      window.localStorage.setItem('aureon-theme', theme);
    } catch {
      // Ignore storage access errors
    }
  }, [theme]);

  const [showLanding, setShowLanding] = useState(true);
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [visitedTabs, setVisitedTabs] = useState<Record<TabId, boolean>>({
    overview: true,
    lab: false,
    inspector: false,
    performance: false,
    methodology: false,
  });
  const [overviewSlide, setOverviewSlide] = useState<0 | 1 | 2>(0);
  const [soundEnabled, setSoundEnabled] = useState(false);

  const [autoRotate, setAutoRotate] = useState(false);
  const [simPaused, setSimPaused] = useState(false);
  const [simSpeed, setSimSpeed] = useState(1);
  const [cameraCommand, setCameraCommand] = useState<CameraCommand>({ preset: 'iso', nonce: 0 });
  const [zoomCommand, setZoomCommand] = useState<ZoomCommand>({ delta: 0, nonce: 0 });
  const [selectedWorker, setSelectedWorker] = useState<number | null>(null);

  // Clean 2-Mode Engine: Multi-Core (real device Web Workers) + Demo (calibrated simulation & CSV)
  const [engineMode, setEngineMode] = useState<ExecutionEngineMode>('multicore');
  const hardware = CLIENT_HARDWARE;
  const detectedCores = hardware.logical_cores;

  const [config, setConfig] = useState<BenchmarkConfig>({
    job: 'prime_count',
    param_value: 200000,
    clients: 25,
    modes: [
      { server_type: 'sequential', workers: 1 },
      { server_type: 'parallel', workers: 2 },
      { server_type: 'parallel', workers: 4 },
      { server_type: 'parallel', workers: 8 },
    ],
    repeats: 3,
    host: '127.0.0.1',
    base_port: 65432,
    save_to_csv: true,
  });

  const [previewServerType, setPreviewServerType] = useState<ServerType>('parallel');
  const [previewWorkers, setPreviewWorkers] = useState<number>(4);
  const [liveState, setLiveState] = useState<LiveRunState>(INITIAL_LIVE_STATE);
  const [verifiedPulseKey, setVerifiedPulseKey] = useState(0);
  const [executionLogs, setExecutionLogs] = useState<ExecutionLogEntry[]>([]);

  const handleSelectTab = useCallback(
    (tab: TabId) => {
      startTransition(() => {
        setActiveTab(tab);
        setVisitedTabs((prev) => (prev[tab] ? prev : { ...prev, [tab]: true }));
        setSelectedWorker(null);
        if (!liveState.running) {
          if (tab === 'overview') {
            if (overviewSlide === 0) {
              setPreviewServerType('sequential');
              setPreviewWorkers(1);
            } else if (overviewSlide === 1) {
              setPreviewServerType('parallel');
              setPreviewWorkers(4);
            } else {
              setPreviewServerType('parallel');
              setPreviewWorkers(8);
            }
          } else if (tab === 'lab') {
            setPreviewServerType('parallel');
            setPreviewWorkers(4);
          } else if (tab === 'performance' || tab === 'methodology') {
            setPreviewServerType('parallel');
            setPreviewWorkers(8);
          }
        }
      });
    },
    [liveState.running, overviewSlide]
  );

  const handleSlideChange = useCallback(
    (nextSlide: 0 | 1 | 2) => {
      setOverviewSlide(nextSlide);
      if (!liveState.running) {
        if (nextSlide === 0) {
          setPreviewServerType('sequential');
          setPreviewWorkers(1);
        } else if (nextSlide === 1) {
          setPreviewServerType('parallel');
          setPreviewWorkers(4);
        } else {
          setPreviewServerType('parallel');
          setPreviewWorkers(8);
        }
      }
    },
    [liveState.running]
  );

  const [selectedLayer, setSelectedLayer] = useState<MethodologyLayerId | null>('master');

  const handleSelectLayer = useCallback((layer: MethodologyLayerId) => {
    soundEngine.playClick();
    setSelectedLayer(layer);
  }, []);

  const handleSelectWorker = useCallback((idx: number | null) => {
    soundEngine.playClick();
    setSelectedWorker(idx);
  }, []);

  const handleChangePreview = useCallback((st: ServerType, w: number) => {
    setPreviewServerType(st);
    setPreviewWorkers(w);
  }, []);

  const handleEnterWorkspace = useCallback(
    (targetTab: TabId) => {
      setShowLanding(false);
      handleSelectTab(targetTab);
      window.scrollTo({ top: 0, behavior: 'auto' });
    },
    [handleSelectTab]
  );

  const handleGoHome = useCallback(() => {
    setShowLanding(true);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const handleToggleAutoRotate = useCallback(() => setAutoRotate((v) => !v), []);
  const handleToggleSimPaused = useCallback(() => setSimPaused((v) => !v), []);
  const handleClearSelectedWorker = useCallback(() => setSelectedWorker(null), []);

  const initialPreset = useMemo(
    () => generatePreset16ConfigDataset(CLIENT_HARDWARE.logical_cores),
    []
  );

  const [labResults, setLabResults] = useState<SummaryRow[]>([]);
  const [analyticsSummary, setAnalyticsSummary] = useState<SummaryRow[]>(
    initialPreset.summaryRows
  );
  const [analyticsRaw, setAnalyticsRaw] = useState<RawBenchmarkRow[]>(initialPreset.rawRows);
  const [dataSourceLabel, setDataSourceLabel] = useState<string>(
    'Reference 16-Config Suite (5 Runs)'
  );
  const [telemetryRows, setTelemetryRows] = useState<ClientTelemetryRow[]>(
    initialPreset.sampleTelemetry
  );

  const [correctnessReport, setCorrectnessReport] = useState<CorrectnessSuiteReport | null>(null);
  const [runningCorrectness, setRunningCorrectness] = useState(false);
  const [inspectedClient, setInspectedClient] = useState<InspectedClientSignal | null>(null);

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const simAbortRef = useRef<AbortController | null>(null);
  const workerAbortRef = useRef<AbortController | null>(null);
  const analyticsSignatureRef = useRef<string>('preset');

  const appendLog = useCallback(
    (tag: ExecutionLogEntry['tag'], message: string) => {
      const entry: ExecutionLogEntry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        time: formatNowTime(),
        tag,
        message,
      };
      setExecutionLogs((prev) => [...prev.slice(-39), entry]);
    },
    []
  );

  const pushToast = useCallback(
    (title: string, description?: string, variant: ToastMessage['variant'] = 'info') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, title, description, variant }]);
      soundEngine.playToast();
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4200);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const handleToggleTheme = useCallback(() => {
    const next: ThemeMode = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    pushToast(
      next === 'light' ? 'Alabaster Light Studio' : 'Obsidian Dark Atelier',
      next === 'light'
        ? 'Switched UI & 3D stage to daylight porcelain studio.'
        : 'Restored default obsidian darkroom luxury theme.',
      'info'
    );
  }, [theme, pushToast]);

  const handleToggleSound = useCallback(() => {
    setSoundEnabled(soundEngine.toggle());
  }, []);

  const handleSelectCameraPreset = useCallback((preset: CameraPreset) => {
    setCameraCommand((prev) => ({ preset, nonce: prev.nonce + 1 }));
  }, []);

  const handleZoomStep = useCallback((delta: number) => {
    setZoomCommand((prev) => ({ delta, nonce: prev.nonce + 1 }));
  }, []);

  const updateAnalyticsFromRun = useCallback(
    (
      newRawRows: RawBenchmarkRow[],
      newSummaries: SummaryRow[],
      label: string,
      runSignature: string,
      replaceAll: boolean
    ) => {
      const shouldReplace = replaceAll || analyticsSignatureRef.current !== runSignature;
      analyticsSignatureRef.current = runSignature;

      if (newRawRows.length > 0) {
        if (shouldReplace) {
          setAnalyticsRaw(newRawRows);
          setAnalyticsSummary(
            newSummaries.length > 0 ? newSummaries : computeSummaryFromRaw(newRawRows)
          );
        } else {
          setAnalyticsRaw((prev) => {
            const keys = new Set(newRawRows.map((r) => `${r.server_type}-${r.workers}-${r.clients}`));
            const kept = prev.filter((r) => !keys.has(`${r.server_type}-${r.workers}-${r.clients}`));
            const merged = [...kept, ...newRawRows];
            setAnalyticsSummary(computeSummaryFromRaw(merged));
            return merged;
          });
        }
      } else if (newSummaries.length > 0) {
        setAnalyticsSummary(newSummaries);
      }
      setDataSourceLabel(label);
    },
    []
  );

  const executeBenchmarkConfig = useCallback(
    async (runConfig: BenchmarkConfig, labelOverride?: string) => {
      soundEngine.playClick();
      const hasSeq = runConfig.modes.some((m) => m.server_type === 'sequential');
      const finalConfig: BenchmarkConfig = hasSeq
        ? runConfig
        : { ...runConfig, modes: [{ server_type: 'sequential', workers: 1 }, ...runConfig.modes] };

      const totalCount =
        finalConfig.modes.length * (finalConfig.clients_list?.length ?? 1);

      // MODE 1: Multi-Core (Real OS-scheduled Web Worker Pool on Client Device CPU)
      if (engineMode === 'multicore') {
        workerAbortRef.current?.abort();
        const controller = new AbortController();
        workerAbortRef.current = controller;

        setLabResults([]);
        setExecutionLogs([]);
        pushToast(
          labelOverride ?? 'Benchmark started (Multi-Core)',
          `Running ${totalCount} configs across real Web Workers (${detectedCores} threads)`,
          'info'
        );

        try {
          await runBrowserWorkerBenchmark(
            finalConfig,
            detectedCores,
            {
              onStateChange: (nextState) => {
                if (nextState.phase === 'barrier_sync') soundEngine.playBarrierFire();
                setLiveState(nextState);
              },
              onLog: (tag, msg) => appendLog(tag, msg),
              onConfigComplete: (summary, batchTelemetry) => {
                setLabResults((prev) => [...prev, summary]);
                setTelemetryRows((prev) => [...batchTelemetry, ...prev].slice(0, 500));
              },
              onComplete: ({ configResults, rawRows, telemetry }) => {
                soundEngine.playVerified();
                setVerifiedPulseKey((k) => k + 1);
                setLabResults(configResults);
                setTelemetryRows(telemetry);
                const desc = finalConfig.clients_list
                  ? `16-Config Matrix (${finalConfig.clients_list.join(',')})`
                  : `N=${finalConfig.clients}`;
                const runSig = `multicore:${finalConfig.job}:${finalConfig.param_value}`;
                updateAnalyticsFromRun(
                  rawRows,
                  configResults,
                  `Multi-Core Run (${finalConfig.job}, param=${finalConfig.param_value}, ${desc} · ${detectedCores} threads)`,
                  runSig,
                  Boolean(finalConfig.clients_list && finalConfig.clients_list.length > 1)
                );
                pushToast(
                  'Verification PASSED (100%)',
                  `All worker outputs matched deterministic ground truth (${desc}).`,
                  'success'
                );
              },
            },
            controller.signal
          );
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            setLiveState((prev) => ({ ...prev, running: false, phase: 'idle' }));
            appendLog('SYSTEM', 'Worker pool stopped by user.');
            pushToast('Benchmark stopped', 'All workers cleanly terminated.', 'warning');
          } else {
            setLiveState((prev) => ({ ...prev, running: false, phase: 'error' }));
            pushToast(
              'Execution Error',
              err instanceof Error ? err.message : 'Worker pool error',
              'error'
            );
          }
        }
        return;
      }

      // MODE 2: Demo (Instant Calibrated Simulation)
      simAbortRef.current?.abort();
      const controller = new AbortController();
      simAbortRef.current = controller;

      setLabResults([]);
      setExecutionLogs([]);
      pushToast(
        labelOverride ?? 'Benchmark started (Demo)',
        `Simulating ${totalCount} configs`,
        'info'
      );

      try {
        await runSimulatedBenchmark(
          finalConfig,
          detectedCores,
          hardware.logical_cores,
          {
            onStateChange: (nextState) => {
              if (nextState.phase === 'barrier_sync') soundEngine.playBarrierFire();
              setLiveState(nextState);
            },
            onLog: (tag, msg) => appendLog(tag, msg),
            onConfigComplete: (summary, batchTelemetry) => {
              setLabResults((prev) => [...prev, summary]);
              setTelemetryRows((prev) => [...batchTelemetry, ...prev].slice(0, 500));
            },
            onComplete: ({ configResults, rawRows, telemetry }) => {
              soundEngine.playVerified();
              setVerifiedPulseKey((k) => k + 1);
              setLabResults(configResults);
              setTelemetryRows(telemetry);
              const desc = finalConfig.clients_list
                ? `16-Config Matrix (${finalConfig.clients_list.join(',')})`
                : `N=${finalConfig.clients}`;
              const runSig = `demo:${finalConfig.job}:${finalConfig.param_value}`;
              updateAnalyticsFromRun(
                rawRows,
                configResults,
                `Demo Simulation (${finalConfig.job}, param=${finalConfig.param_value}, ${desc})`,
                runSig,
                Boolean(finalConfig.clients_list && finalConfig.clients_list.length > 1)
              );
              pushToast(
                'Verification PASSED (100%)',
                `All deterministic responses matched (${desc}).`,
                'success'
              );
            },
          },
          controller.signal
        );
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          setLiveState((prev) => ({ ...prev, running: false, phase: 'idle' }));
          appendLog('SYSTEM', 'Simulation halted by user.');
          pushToast('Simulation cancelled', 'Benchmark halted by user.', 'warning');
        }
      }
    },
    [appendLog, detectedCores, engineMode, hardware.logical_cores, pushToast, updateAnalyticsFromRun]
  );

  const handleRunBenchmark = useCallback(() => {
    void executeBenchmarkConfig({ ...config, clients_list: undefined });
  }, [config, executeBenchmarkConfig]);

  const handleRunFull16Suite = useCallback(() => {
    const full16Config: BenchmarkConfig = {
      ...config,
      clients: 100,
      clients_list: [10, 25, 50, 100],
      modes: [
        { server_type: 'sequential', workers: 1 },
        { server_type: 'parallel', workers: 2 },
        { server_type: 'parallel', workers: 4 },
        { server_type: 'parallel', workers: 8 },
      ],
    };
    void executeBenchmarkConfig(
      full16Config,
      engineMode === 'multicore'
        ? 'Full 16-Config Suite (Multi-Core)'
        : 'Full 16-Config Suite (Demo)'
    );
  }, [config, engineMode, executeBenchmarkConfig]);

  const handleStopBenchmark = useCallback(() => {
    soundEngine.playClick();
    if (engineMode === 'multicore') {
      workerAbortRef.current?.abort();
    } else {
      simAbortRef.current?.abort();
    }
  }, [engineMode]);

  const handleRunCorrectnessSuite = useCallback(async () => {
    setRunningCorrectness(true);
    try {
      const report =
        engineMode === 'multicore'
          ? await runBrowserCorrectnessSuite()
          : await runSimulatedCorrectnessTests();
      setCorrectnessReport(report);
      if (report.success) {
        soundEngine.playVerified();
        setVerifiedPulseKey((k) => k + 1);
        pushToast(
          'Correctness Suite PASSED',
          `${report.passed}/${report.total} unit & cross-worker consistency tests passed (${report.duration_sec}s).`,
          'success'
        );
      } else {
        pushToast(
          'Correctness Suite Issues',
          `${report.passed}/${report.total} passed, ${report.failed} failed.`,
          'error'
        );
      }
    } catch (err) {
      pushToast(
        'Test Runner Failed',
        err instanceof Error ? err.message : 'Unable to execute correctness suite',
        'error'
      );
    } finally {
      setRunningCorrectness(false);
    }
  }, [engineMode, pushToast]);

  const handleImportCsvFile = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const local = parseCsvLocally(text);
        if (local.summaryRows.length === 0) throw new Error('CSV had no valid rows.');
        analyticsSignatureRef.current = `csv:${file.name}:${Date.now()}`;
        setAnalyticsSummary(local.summaryRows);
        setAnalyticsRaw(local.rawRows);
        setDataSourceLabel(`Imported CSV: ${file.name}`);
        pushToast('CSV Imported', `Parsed ${local.summaryRows.length} configs.`, 'success');
        setActiveTab('performance');
        setVisitedTabs((prev) => (prev.performance ? prev : { ...prev, performance: true }));
      } catch (err) {
        pushToast('CSV Import Failed', err instanceof Error ? err.message : 'Parse error.', 'error');
      }
    },
    [pushToast]
  );

  const handleExportBenchmarkCsv = useCallback(() => {
    soundEngine.playClick();
    if (analyticsRaw.length > 0) exportRawToCsv(analyticsRaw, 'benchmark_results.csv');
    else exportSummaryToCsv(analyticsSummary, 'results_table.csv');
    pushToast('CSV Exported', 'Benchmark dataset downloaded.', 'success');
  }, [analyticsRaw, analyticsSummary, pushToast]);

  const handleExportTelemetryCsv = useCallback(() => {
    soundEngine.playClick();
    exportTelemetryToCsv(telemetryRows, 'pdc_request_telemetry.csv');
    pushToast('Telemetry Exported', `Exported ${telemetryRows.length} client records.`, 'success');
  }, [telemetryRows, pushToast]);

  const handleResetDemoDataset = useCallback(() => {
    const preset = generatePreset16ConfigDataset(detectedCores);
    analyticsSignatureRef.current = 'preset';
    setAnalyticsSummary(preset.summaryRows);
    setAnalyticsRaw(preset.rawRows);
    setTelemetryRows(preset.sampleTelemetry);
    setDataSourceLabel('Reference 16-Config Suite (5 Runs)');
    pushToast('Reference Suite Loaded', '16-config preset restored.', 'info');
  }, [detectedCores, pushToast]);

  const coreServerType: ServerType = liveState.running
    ? liveState.server_type
    : inspectedClient
      ? inspectedClient.serverType
      : previewServerType;

  const coreActiveWorkers: number = liveState.running
    ? liveState.workers
    : inspectedClient
      ? inspectedClient.workers
      : previewWorkers;

  const stageElement = (
    <ComputeCore3D
      theme={theme}
      introActive={false}
      activeTab={showLanding ? 'overview' : activeTab}
      overviewSlide={showLanding ? 1 : overviewSlide}
      job={config.job}
      paramValue={config.param_value}
      serverType={coreServerType}
      activeWorkers={coreActiveWorkers}
      physicalCores={detectedCores}
      clientCount={liveState.running ? liveState.clients : config.clients}
      phase={liveState.phase}
      verifiedPulseKey={verifiedPulseKey}
      inspectedClient={!showLanding && activeTab === 'inspector' ? inspectedClient : null}
      selectedLayer={
        !showLanding &&
        (activeTab === 'methodology' || (activeTab === 'overview' && overviewSlide === 2))
          ? selectedLayer
          : null
      }
      onSelectLayer={handleSelectLayer}
      autoRotate={autoRotate}
      simPaused={simPaused}
      simSpeed={simSpeed}
      cameraCommand={cameraCommand}
      zoomCommand={zoomCommand}
      selectedWorker={selectedWorker}
      onSelectWorker={handleSelectWorker}
    />
  );

  if (showLanding) {
    return (
      <>
        <LandingPage
          theme={theme}
          onToggleTheme={handleToggleTheme}
          soundEnabled={soundEnabled}
          onToggleSound={handleToggleSound}
          engineMode={engineMode}
          hardware={hardware}
          previewServerType={previewServerType}
          previewWorkers={previewWorkers}
          onChangePreview={handleChangePreview}
          onEnterWorkspace={handleEnterWorkspace}
          heroStage={stageElement}
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  return (
    <div className="aureon-backdrop min-h-screen w-full text-zinc-900 transition-colors duration-300 dark:text-white">
      <TopNav
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        onGoHome={handleGoHome}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        engineMode={engineMode}
        onToggleEngineMode={(mode) => {
          setEngineMode(mode);
          pushToast(
            mode === 'multicore' ? 'Multi-Core Engine Active' : 'Demo Mode Active',
            mode === 'multicore'
              ? `Runs real Web Workers directly across ${detectedCores} logical threads on your device.`
              : 'Runs instant calibrated simulations and preloaded CSV datasets.',
            'info'
          );
        }}
        soundEnabled={soundEnabled}
        onToggleSound={handleToggleSound}
        isRunning={liveState.running}
      />

      <div className="flex min-h-[calc(100vh-4rem)] w-full flex-col lg:flex-row">
        {/* LEFT PANE — DEDICATED 3D HARDWARE STAGE */}
        <aside className="flex h-[58vh] w-full shrink-0 flex-col border-b border-zinc-900/10 bg-[#EFECE6] transition-colors duration-300 lg:sticky lg:top-16 lg:h-[calc(100vh-4rem)] lg:w-[48%] lg:border-b-0 lg:border-r dark:border-white/10 dark:bg-[#060608]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-900/10 bg-[#F7F4EE] px-4 py-2.5 transition-colors duration-300 dark:border-white/10 dark:bg-[#0b0b0f]">
            <div className="flex items-center gap-2">
              <span
                className={`h-2 w-2 rounded-full ${
                  liveState.running
                    ? 'animate-ping bg-[#D4AF37]'
                    : coreServerType === 'sequential'
                      ? 'bg-[#E11D48] dark:bg-[#F43F5E]'
                      : 'bg-[#C89B2B] shadow-[0_0_8px_#D4AF37] dark:bg-[#E5BE52]'
                }`}
              />
              <span className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.14em] text-zinc-900 dark:text-white">
                {coreServerType === 'sequential'
                  ? 'Sequential · 1 Core (HoL)'
                  : `Parallel · ${coreActiveWorkers} Worker Blades`}
              </span>
            </div>

            {!liveState.running ? (
              <div className="flex items-center gap-1">
                {[
                  { label: 'Seq HoL', st: 'sequential' as const, w: 1 },
                  { label: '2w', st: 'parallel' as const, w: 2 },
                  { label: '4w', st: 'parallel' as const, w: 4 },
                  { label: '8w', st: 'parallel' as const, w: 8 },
                ].map((opt) => {
                  const active = coreServerType === opt.st && coreActiveWorkers === opt.w;
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => {
                        soundEngine.playClick();
                        setPreviewServerType(opt.st);
                        setPreviewWorkers(opt.w);
                      }}
                      className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] transition ${
                        active
                          ? opt.st === 'sequential'
                            ? 'border-[#E11D48]/60 bg-[#FFF1F2] font-semibold text-[#BE123C] dark:border-[#F43F5E]/70 dark:bg-[#E11D48]/25 dark:text-[#FB7185]'
                            : 'border-[#C89B2B] bg-[#FAF4E4] font-semibold text-[#7D5A0E] dark:border-[#D4AF37]/70 dark:bg-[#D4AF37]/20 dark:text-[#FAF0C8]'
                          : 'border-zinc-900/12 bg-white text-zinc-600 hover:text-zinc-900 dark:border-white/10 dark:bg-[#121218] dark:text-zinc-400 dark:hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <div className="grid w-28 grid-cols-12 gap-0.5">
                  {(liveState.cpu_per_core.length > 0
                    ? liveState.cpu_per_core
                    : Array(12).fill(18)
                  )
                    .slice(0, 12)
                    .map((pct, i) => (
                      <div
                        key={i}
                        className="h-3.5 overflow-hidden rounded-sm bg-zinc-200 dark:bg-zinc-800"
                      >
                        <div
                          className="w-full transition-all duration-300"
                          style={{
                            height: `${Math.max(14, Math.min(100, pct))}%`,
                            marginTop: `${100 - Math.max(14, Math.min(100, pct))}%`,
                            backgroundColor:
                              pct > 75
                                ? theme === 'light'
                                  ? '#C89B2B'
                                  : '#E5BE52'
                                : pct > 40
                                  ? theme === 'light'
                                    ? '#52525B'
                                    : '#D4D4D8'
                                  : theme === 'light'
                                    ? '#D4D4D8'
                                    : '#3F3F46',
                          }}
                        />
                      </div>
                    ))}
                </div>
                <span className="font-mono text-[10px] font-bold text-[#8C6510] dark:text-[#F5D67B]">
                  {liveState.progress.toFixed(0)}%
                </span>
              </div>
            )}
          </div>

          <div className="relative min-h-0 flex-1 w-full">{stageElement}</div>

          <div className="border-t border-zinc-900/10 bg-[#F7F4EE] px-4 py-2.5 transition-colors duration-300 dark:border-white/10 dark:bg-[#0b0b0f]">
            <ViewportControlsDock
              activePreset={cameraCommand.preset}
              onSelectPreset={handleSelectCameraPreset}
              onZoom={handleZoomStep}
              autoRotate={autoRotate}
              onToggleAutoRotate={handleToggleAutoRotate}
              simPaused={simPaused}
              onToggleSimPaused={handleToggleSimPaused}
              simSpeed={simSpeed}
              onChangeSimSpeed={setSimSpeed}
              selectedWorker={selectedWorker}
              activeWorkers={coreActiveWorkers}
              physicalCores={detectedCores}
              serverType={coreServerType}
              onClearSelectedWorker={handleClearSelectedWorker}
            />
          </div>
        </aside>

        {/* RIGHT PANE (52%) — LAZY KEEP-ALIVE TABS */}
        <main className="flex-1 bg-[#FAF8F4] transition-colors duration-200 lg:w-[52%] lg:min-h-[calc(100vh-4rem)] dark:bg-[#08080c]">
          {visitedTabs.overview && (
            <div className={activeTab === 'overview' ? 'tab-enter block' : 'hidden'}>
              <OverviewTab
                slide={overviewSlide}
                onSlideChange={handleSlideChange}
                onNavigate={handleSelectTab}
              />
            </div>
          )}

          {visitedTabs.lab && (
            <div className={activeTab === 'lab' ? 'tab-enter block' : 'hidden'}>
              <ProcessingLabTab
                theme={theme}
                config={config}
                onChangeConfig={setConfig}
                hardware={hardware}
                detectedCores={detectedCores}
                engineMode={engineMode}
                liveState={liveState}
                latestResults={labResults}
                executionLogs={executionLogs}
                onChangePreview={handleChangePreview}
                onRunBenchmark={handleRunBenchmark}
                onRunFull16Suite={handleRunFull16Suite}
                onStopBenchmark={handleStopBenchmark}
                onImportCsvFile={handleImportCsvFile}
                onExportCsv={handleExportBenchmarkCsv}
                onNavigate={handleSelectTab}
              />
            </div>
          )}

          {visitedTabs.inspector && (
            <div className={activeTab === 'inspector' ? 'tab-enter block' : 'hidden'}>
              <RequestInspectorTab
                telemetry={telemetryRows}
                summaryRows={analyticsSummary}
                inspectedClient={inspectedClient}
                onInspectClient={setInspectedClient}
                onExportTelemetry={handleExportTelemetryCsv}
              />
            </div>
          )}

          {visitedTabs.performance && (
            <div className={activeTab === 'performance' ? 'tab-enter block' : 'hidden'}>
              <PerformanceTab
                theme={theme}
                summaryRows={analyticsSummary}
                dataSourceLabel={dataSourceLabel}
                detectedCores={detectedCores}
                onDownloadCsv={handleExportBenchmarkCsv}
                onImportCsvFile={handleImportCsvFile}
                onResetDemoDataset={handleResetDemoDataset}
              />
            </div>
          )}

          {visitedTabs.methodology && (
            <div className={activeTab === 'methodology' ? 'tab-enter block' : 'hidden'}>
              <MethodologyTab
                selectedLayer={selectedLayer}
                onSelectLayer={handleSelectLayer}
                correctnessReport={correctnessReport}
                runningCorrectness={runningCorrectness}
                onRunCorrectnessSuite={handleRunCorrectnessSuite}
              />
            </div>
          )}
        </main>
      </div>

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

export default App;
