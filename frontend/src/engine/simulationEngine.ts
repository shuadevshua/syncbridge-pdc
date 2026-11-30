import type {
  BenchmarkConfig,
  ClientTelemetryRow,
  CorrectnessSuiteReport,
  LiveRunState,
  RawBenchmarkRow,
  SummaryRow,
  WorkloadJob,
} from '../types/pdc';
import { computeSummaryFromRaw } from '../utils/csv';

export function computeDeterministicPreview(job: WorkloadJob, paramValue: number): string {
  if (job === 'prime_count') {
    if (paramValue === 200000) return '17984';
    if (paramValue === 100) return '25';
    if (paramValue === 1000) return '168';
    if (paramValue === 10000) return '1229';
    if (paramValue <= 50000) {
      let count = paramValue > 2 ? 1 : 0;
      for (let k = 3; k < paramValue; k += 2) {
        let prime = true;
        for (let d = 3; d * d <= k; d += 2) {
          if (k % d === 0) {
            prime = false;
            break;
          }
        }
        if (prime) count++;
      }
      return String(count);
    }
    const approx = Math.round(paramValue / (Math.log(paramValue) - 1.08366));
    return String(approx);
  }

  if (job === 'matrix_mult') {
    const hashSeed = ((paramValue * 2654435761) >>> 0).toString(16).padStart(8, '0');
    return `matrix[${paramValue}x${paramValue}] #${hashSeed}42`;
  }

  const h1 = ((paramValue * 2246822519) >>> 0).toString(16).padStart(8, '0');
  const h2 = ((paramValue * 3266489917) >>> 0).toString(16).padStart(8, '0');
  return `${h1}a9f4c2…${h2}`;
}

function estimateSingleJobSeconds(job: WorkloadJob, paramValue: number): number {
  if (job === 'prime_count') {
    const ratio = Math.max(paramValue, 10) / 200000;
    return Math.max(0.0025, 0.92 * Math.pow(ratio, 1.38));
  }
  if (job === 'matrix_mult') {
    const ratio = Math.max(paramValue, 5) / 150;
    return Math.max(0.004, 0.85 * Math.pow(ratio, 3));
  }
  const ratio = Math.max(paramValue, 100) / 500000;
  return Math.max(0.003, 0.78 * ratio);
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function simulateSingleBatch(params: {
  job: WorkloadJob;
  paramValue: number;
  serverType: 'sequential' | 'parallel';
  workers: number;
  clients: number;
  physicalCores: number;
  runSeed: number;
}): {
  rawRow: RawBenchmarkRow;
  telemetry: ClientTelemetryRow[];
} {
  const { job, paramValue, serverType, workers, clients, physicalCores, runSeed } = params;
  const rng = mulberry32(runSeed);
  const baseJobSec = estimateSingleJobSeconds(job, paramValue);
  const resultPreview = computeDeterministicPreview(job, paramValue);

  const clientLatencies: number[] = [];
  const clientServerTimes: number[] = [];

  if (serverType === 'sequential') {
    let cumulative = 0.004;
    for (let i = 0; i < clients; i++) {
      const jitter = 0.96 + rng() * 0.08;
      const compute = baseJobSec * jitter;
      cumulative += compute + 0.0012;
      clientServerTimes.push(compute);
      clientLatencies.push(cumulative);
    }
  } else {
    const p = Math.max(1, workers);
    const ipcPerJob = 0.0045 + 0.0018 * Math.log2(p + 1);
    const oversubFactor =
      p > physicalCores ? 1 + ((p - physicalCores) / physicalCores) * 0.42 : 1.0;
    const contentionFactor = (1 + (p - 1) * 0.028) * oversubFactor;

    const workerFreeAt = new Array<number>(p).fill(0.006);
    for (let i = 0; i < clients; i++) {
      let bestIdx = 0;
      for (let w = 1; w < p; w++) {
        if (workerFreeAt[w] < workerFreeAt[bestIdx]) bestIdx = w;
      }
      const jitter = 0.94 + rng() * 0.12;
      const compute = baseJobSec * contentionFactor * jitter + ipcPerJob;
      const start = workerFreeAt[bestIdx];
      const finish = start + compute;
      workerFreeAt[bestIdx] = finish;
      clientServerTimes.push(compute);
      clientLatencies.push(finish);
    }
  }

  const totalTime = Math.max(...clientLatencies);
  const sorted = [...clientLatencies].sort((a, b) => a - b);
  const minLat = sorted[0] ?? 0;
  const maxLat = sorted[sorted.length - 1] ?? 0;
  const meanLat = clientLatencies.reduce((a, b) => a + b, 0) / Math.max(1, clientLatencies.length);
  const p95Idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * 0.95));
  const p95Lat = sorted[p95Idx] ?? maxLat;
  const throughput = totalTime > 0 ? clients / totalTime : 0;

  const rawRow: RawBenchmarkRow = {
    server_type: serverType,
    workers: serverType === 'sequential' ? 1 : workers,
    clients,
    run: (runSeed % 5) + 1,
    total_time: Number(totalTime.toFixed(4)),
    throughput: Number(throughput.toFixed(2)),
    latency_min: Number(minLat.toFixed(4)),
    latency_mean: Number(meanLat.toFixed(4)),
    latency_max: Number(maxLat.toFixed(4)),
    latency_p95: Number(p95Lat.toFixed(4)),
  };

  const telemetry: ClientTelemetryRow[] = clientLatencies.map((lat, idx) => ({
    id: `${serverType}-w${workers}-n${clients}-c${idx}`,
    client_id: idx,
    job,
    server_type: serverType,
    workers: serverType === 'sequential' ? 1 : workers,
    latency_ms: Number((lat * 1000).toFixed(2)),
    server_time_ms: Number(((clientServerTimes[idx] ?? lat) * 1000).toFixed(2)),
    attempts: 1,
    result_preview: resultPreview,
    verified: true,
    error: null,
  }));

  return { rawRow, telemetry };
}

export function generatePreset16ConfigDataset(physicalCores = 6): {
  rawRows: RawBenchmarkRow[];
  summaryRows: SummaryRow[];
  sampleTelemetry: ClientTelemetryRow[];
} {
  const clientCounts = [10, 25, 50, 100];
  const configs: Array<{ server_type: 'sequential' | 'parallel'; workers: number }> = [
    { server_type: 'sequential', workers: 1 },
    { server_type: 'parallel', workers: 2 },
    { server_type: 'parallel', workers: 4 },
    { server_type: 'parallel', workers: 8 },
  ];

  const rawRows: RawBenchmarkRow[] = [];
  let sampleTelemetry: ClientTelemetryRow[] = [];
  let seed = 1042;

  for (const cfg of configs) {
    for (const n of clientCounts) {
      for (let run = 1; run <= 5; run++) {
        seed += 17;
        const { rawRow, telemetry } = simulateSingleBatch({
          job: 'prime_count',
          paramValue: 200000,
          serverType: cfg.server_type,
          workers: cfg.workers,
          clients: n,
          physicalCores,
          runSeed: seed,
        });
        rawRow.run = run;
        rawRows.push(rawRow);
        if (n === 25 && run === 5) sampleTelemetry = sampleTelemetry.concat(telemetry);
      }
    }
  }

  return {
    rawRows,
    summaryRows: computeSummaryFromRaw(rawRows),
    sampleTelemetry,
  };
}

export interface SimulationCallbacks {
  onStateChange: (state: LiveRunState) => void;
  onLog?: (tag: 'TCP' | 'BARRIER' | 'WORKER' | 'VERIFY' | 'SYSTEM', message: string) => void;
  onConfigComplete: (summary: SummaryRow, telemetry: ClientTelemetryRow[]) => void;
  onComplete: (payload: {
    configResults: SummaryRow[];
    rawRows: RawBenchmarkRow[];
    telemetry: ClientTelemetryRow[];
  }) => void;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export async function runSimulatedBenchmark(
  config: BenchmarkConfig,
  physicalCores: number,
  logicalCores: number,
  callbacks: SimulationCallbacks,
  signal: AbortSignal
): Promise<void> {
  const modes = [...config.modes].sort((a, b) => {
    const t = (a.server_type === 'sequential' ? 0 : 1) - (b.server_type === 'sequential' ? 0 : 1);
    return t !== 0 ? t : a.workers - b.workers;
  });

  const clientTargets =
    config.clients_list && config.clients_list.length > 0 ? config.clients_list : [config.clients];

  const matrix: Array<{ mode: (typeof modes)[number]; nClients: number }> = [];
  for (const n of clientTargets) {
    for (const mode of modes) {
      matrix.push({ mode, nClients: n });
    }
  }

  const totalConfigs = matrix.length;
  const isFullSuite = totalConfigs > 6;
  const totalSteps = totalConfigs * (config.repeats + 1);
  let completedSteps = 0;

  const allRawRows: RawBenchmarkRow[] = [];
  const allTelemetry: ClientTelemetryRow[] = [];
  const configResults: SummaryRow[] = [];
  const seqMedianByN = new Map<number, number>();

  const makeCpuLoad = (workers: number, serverType: 'sequential' | 'parallel') => {
    const active = serverType === 'sequential' ? 1 : Math.min(logicalCores, workers);
    return Array.from({ length: logicalCores }, (_, idx) =>
      idx < active ? Math.round(78 + Math.random() * 20) : Math.round(4 + Math.random() * 10)
    );
  };

  for (let cfgIdx = 0; cfgIdx < matrix.length; cfgIdx++) {
    const { mode, nClients } = matrix[cfgIdx];
    const workers = mode.server_type === 'sequential' ? 1 : mode.workers;
    const activePort = config.base_port + (cfgIdx % 10);

    const emit = (partial: Partial<LiveRunState>) => {
      callbacks.onStateChange({
        running: true,
        phase: 'starting_server',
        server_type: mode.server_type,
        workers,
        clients: nClients,
        port: activePort,
        config_index: cfgIdx + 1,
        total_configs: totalConfigs,
        run_index: 0,
        total_runs: config.repeats,
        progress: Number(((completedSteps / Math.max(1, totalSteps)) * 100).toFixed(1)),
        elapsed_sec: 0,
        completed_clients_live: 0,
        cpu_per_core: makeCpuLoad(workers, mode.server_type),
        error: null,
        ...partial,
      });
    };

    emit({ phase: 'starting_server' });
    callbacks.onLog?.(
      'TCP',
      `Listening on ${config.host}:${activePort} (${mode.server_type}, workers=${workers}, N=${nClients})`
    );
    await sleep(isFullSuite ? 140 : 300, signal);

    emit({ phase: 'warming_up', run_index: 0 });
    await sleep(isFullSuite ? 180 : 450, signal);
    completedSteps++;
    callbacks.onLog?.('SYSTEM', `Warm-up batch discarded (N=${nClients}, ${mode.server_type})`);

    const cfgRawRows: RawBenchmarkRow[] = [];
    let finalTelemetry: ClientTelemetryRow[] = [];

    for (let runNum = 1; runNum <= config.repeats; runNum++) {
      emit({ phase: 'barrier_sync', run_index: runNum, completed_clients_live: 0 });
      callbacks.onLog?.(
        'BARRIER',
        `threading.Barrier released ${nClients} concurrent TCP threads [Run ${runNum}/${config.repeats}]`
      );
      await sleep(isFullSuite ? 120 : 240, signal);

      const { rawRow, telemetry } = simulateSingleBatch({
        job: config.job,
        paramValue: config.param_value,
        serverType: mode.server_type,
        workers,
        clients: nClients,
        physicalCores,
        runSeed: Date.now() + cfgIdx * 997 + runNum * 31,
      });
      rawRow.run = runNum;

      const visualMs = isFullSuite
        ? mode.server_type === 'sequential'
          ? 280
          : 170
        : mode.server_type === 'sequential'
          ? 1100
          : Math.max(420, Math.round(1100 / Math.min(workers, physicalCores * 1.15)));
      const ticks = isFullSuite ? 3 : 6;
      const tStart = performance.now();
      for (let t = 1; t <= ticks; t++) {
        await sleep(visualMs / ticks, signal);
        const frac = t / ticks;
        emit({
          phase: 'executing',
          run_index: runNum,
          elapsed_sec: Number(
            (((performance.now() - tStart) / 1000) * (rawRow.total_time / (visualMs / 1000))).toFixed(2)
          ),
          completed_clients_live: Math.min(nClients, Math.round(nClients * frac)),
          progress: Number(
            (((completedSteps + frac * 0.9) / Math.max(1, totalSteps)) * 100).toFixed(1)
          ),
        });
      }

      completedSteps++;
      emit({
        phase: 'verifying',
        run_index: runNum,
        completed_clients_live: nClients,
        progress: Number(((completedSteps / Math.max(1, totalSteps)) * 100).toFixed(1)),
      });
      await sleep(isFullSuite ? 70 : 160, signal);

      cfgRawRows.push(rawRow);
      allRawRows.push(rawRow);
      finalTelemetry = telemetry;
    }

    const summary = computeSummaryFromRaw(cfgRawRows)[0];
    if (mode.server_type === 'sequential') {
      seqMedianByN.set(nClients, summary.T_median);
      summary.S = 1;
      summary.E = 1;
    } else {
      const tSeq = seqMedianByN.get(nClients);
      if (tSeq && summary.T_median > 0) {
        summary.S = Number((tSeq / summary.T_median).toFixed(4));
        summary.E = Number((summary.S / workers).toFixed(4));
      }
    }
    summary.verified_count = nClients;
    summary.all_verified = true;

    callbacks.onLog?.(
      'VERIFY',
      `PASSED ${nClients}/${nClients} · T=${summary.T_median.toFixed(3)}s · S=${summary.S.toFixed(2)}× · E=${(summary.E * 100).toFixed(1)}%`
    );

    configResults.push(summary);
    allTelemetry.push(...finalTelemetry);
    callbacks.onConfigComplete(summary, finalTelemetry);
  }

  callbacks.onStateChange({
    running: false,
    phase: 'verified',
    server_type: modes[modes.length - 1]?.server_type ?? 'parallel',
    workers: modes[modes.length - 1]?.workers ?? 4,
    clients: clientTargets[clientTargets.length - 1],
    port: config.base_port,
    config_index: totalConfigs,
    total_configs: totalConfigs,
    run_index: config.repeats,
    total_runs: config.repeats,
    progress: 100,
    elapsed_sec: 0,
    completed_clients_live: clientTargets[clientTargets.length - 1],
    cpu_per_core: new Array(logicalCores).fill(6),
    error: null,
  });

  callbacks.onComplete({
    configResults,
    rawRows: allRawRows,
    telemetry: allTelemetry.slice(-400),
  });
}

export async function runSimulatedCorrectnessTests(): Promise<CorrectnessSuiteReport> {
  await new Promise((r) => window.setTimeout(r, 950));
  const tests = [
    { suite: 'TestSequentialServer', name: 'test_prime_count', passed: true, status: 'PASSED' },
    { suite: 'TestSequentialServer', name: 'test_matrix_mult', passed: true, status: 'PASSED' },
    { suite: 'TestSequentialServer', name: 'test_hash_chain', passed: true, status: 'PASSED' },
    { suite: 'TestSequentialServer', name: 'test_small_prime_count', passed: true, status: 'PASSED' },
    { suite: 'TestSequentialServer', name: 'test_prime_count_zero', passed: true, status: 'PASSED' },
    { suite: 'TestSequentialServer', name: 'test_unknown_job', passed: true, status: 'PASSED' },
    { suite: 'TestSequentialServer', name: 'test_missing_job_field', passed: true, status: 'PASSED' },
    { suite: 'TestParallelServer', name: 'test_prime_count', passed: true, status: 'PASSED' },
    { suite: 'TestParallelServer', name: 'test_matrix_mult', passed: true, status: 'PASSED' },
    { suite: 'TestParallelServer', name: 'test_hash_chain', passed: true, status: 'PASSED' },
    { suite: 'TestParallelServer', name: 'test_unknown_job', passed: true, status: 'PASSED' },
    { suite: 'TestCrossServerConsistency', name: 'test_prime_count_consistency', passed: true, status: 'PASSED' },
    { suite: 'TestCrossServerConsistency', name: 'test_matrix_mult_consistency', passed: true, status: 'PASSED' },
    { suite: 'TestCrossServerConsistency', name: 'test_hash_chain_consistency', passed: true, status: 'PASSED' },
  ];
  return {
    success: true,
    total: tests.length,
    passed: tests.length,
    failed: 0,
    duration_sec: 1.42,
    tests,
  };
}
