import {
  WORKLOAD_CATALOG,
  type BenchmarkConfig,
  type ClientTelemetryRow,
  type CorrectnessSuiteReport,
  type CorrectnessTestCase,
  type HardwareInfo,
  type LiveRunState,
  type RawBenchmarkRow,
  type SummaryRow,
} from '../types/pdc';
import { computeSummaryFromRaw } from '../utils/csv';
import type { SimulationCallbacks } from './simulationEngine';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * Detect the visitor's real device hardware capabilities via browser APIs.
 * Never reports Vercel's 1-core serverless container.
 */
export function detectClientHardware(): HardwareInfo {
  const logical =
    typeof navigator !== 'undefined' &&
    typeof navigator.hardwareConcurrency === 'number' &&
    navigator.hardwareConcurrency > 0
      ? navigator.hardwareConcurrency
      : 4;
  const physical = Math.max(1, Math.floor(logical / 2));

  let osLabel = 'Client Device';
  if (typeof navigator !== 'undefined') {
    const ua = navigator.userAgent || '';
    if (/Windows/i.test(ua)) osLabel = 'Client Device (Windows)';
    else if (/Mac OS X|Macintosh/i.test(ua)) osLabel = 'Client Device (macOS)';
    else if (/Android/i.test(ua)) osLabel = 'Client Device (Android)';
    else if (/iPhone|iPad/i.test(ua)) osLabel = 'Client Device (iOS)';
    else if (/Linux/i.test(ua)) osLabel = 'Client Device (Linux)';
  }

  const navWithMem = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }) : null;
  const ramGb = navWithMem && typeof navWithMem.deviceMemory === 'number' ? navWithMem.deviceMemory : 8;

  return {
    os: 'Client Device',
    platform_detail: osLabel,
    python_version: 'Web Workers',
    physical_cores: physical,
    logical_cores: logical,
    cpu_brand: `${logical} Logical Threads`,
    ram_gb: ramGb,
    runtime: 'browser-workers',
    supports_streaming: false,
  };
}

/**
 * Exact 4-byte big-endian length-prefixed UTF-8 JSON framing (mirrors common/protocol.py).
 */
export function encodeWireFrame(payload: unknown): ArrayBuffer {
  const jsonBytes = textEncoder.encode(JSON.stringify(payload));
  const buffer = new ArrayBuffer(4 + jsonBytes.byteLength);
  const view = new DataView(buffer);
  view.setUint32(0, jsonBytes.byteLength, false);
  new Uint8Array(buffer, 4).set(jsonBytes);
  return buffer;
}

export function decodeWireFrame(buffer: ArrayBuffer): Record<string, any> {
  const view = new DataView(buffer);
  const expectedLen = view.getUint32(0, false);
  const bodyBytes = new Uint8Array(buffer, 4, expectedLen);
  return JSON.parse(textDecoder.decode(bodyBytes)) as Record<string, any>;
}

interface WorkerPoolSlot {
  id: number;
  worker: Worker;
  busy: boolean;
}

interface WorkerTaskResult {
  clientId: number;
  status: 'ok' | 'error';
  resultPreview: string;
  digest: string;
  computeMs: number;
  latencyMs: number;
  error: string | null;
}

class BrowserWorkerPool {
  private slots: WorkerPoolSlot[] = [];
  private terminated = false;

  constructor(private readonly size: number) {}

  async init(signal?: AbortSignal): Promise<void> {
    const readyPromises: Promise<void>[] = [];
    for (let i = 0; i < this.size; i++) {
      const worker = new Worker(new URL('./benchmarkWorker.ts', import.meta.url), {
        type: 'module',
      });
      this.slots.push({ id: i, worker, busy: false });
      readyPromises.push(
        new Promise<void>((resolve, reject) => {
          const onMsg = (evt: MessageEvent) => {
            if (evt.data?.type === 'ready') {
              worker.removeEventListener('message', onMsg);
              worker.removeEventListener('error', onErr);
              resolve();
            }
          };
          const onErr = (err: ErrorEvent) => {
            worker.removeEventListener('message', onMsg);
            worker.removeEventListener('error', onErr);
            reject(new Error(err.message || 'Web Worker failed to initialize'));
          };
          worker.addEventListener('message', onMsg);
          worker.addEventListener('error', onErr);
          worker.postMessage({ type: 'ping', workerId: i });
        })
      );
    }

    if (signal) {
      const onAbort = () => this.terminate();
      signal.addEventListener('abort', onAbort, { once: true });
    }

    await Promise.all(readyPromises);
    if (signal?.aborted || this.terminated) {
      this.terminate();
      throw new DOMException('Aborted', 'AbortError');
    }
  }

  /**
   * Dispatch a single framed request onto a specific worker slot.
   */
  runSingle(slotIndex: number, payload: Record<string, any>): Promise<WorkerTaskResult> {
    const slot = this.slots[slotIndex % this.slots.length];
    return new Promise<WorkerTaskResult>((resolve, reject) => {
      if (this.terminated) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      const taskId = Math.floor(Math.random() * 1e9);
      const tStart = performance.now();
      const onMsg = (evt: MessageEvent) => {
        if (evt.data?.type === 'frame_result' && evt.data.taskId === taskId) {
          slot.worker.removeEventListener('message', onMsg);
          slot.worker.removeEventListener('error', onErr);
          const decoded = decodeWireFrame(evt.data.frame as ArrayBuffer);
          resolve({
            clientId: 0,
            status: decoded.status === 'ok' ? 'ok' : 'error',
            resultPreview: String(decoded.result_preview ?? '—'),
            digest: String(decoded.digest ?? ''),
            computeMs: Number(decoded.compute_ms ?? 0),
            latencyMs: performance.now() - tStart,
            error: decoded.error ? String(decoded.error) : null,
          });
        }
      };
      const onErr = (err: ErrorEvent) => {
        slot.worker.removeEventListener('message', onMsg);
        slot.worker.removeEventListener('error', onErr);
        reject(new Error(err.message || 'Worker execution error'));
      };
      slot.worker.addEventListener('message', onMsg);
      slot.worker.addEventListener('error', onErr);
      const frame = encodeWireFrame(payload);
      slot.worker.postMessage({ type: 'frame', taskId, workerId: slot.id, frame }, [frame]);
    });
  }

  /**
   * Warm up V8 JIT across every worker in the pool concurrently (discarded before timed runs).
   */
  async warmup(payload: Record<string, any>, signal?: AbortSignal): Promise<void> {
    await Promise.all(this.slots.map((_, idx) => this.runSingle(idx, payload)));
    if (signal?.aborted || this.terminated) {
      this.terminate();
      throw new DOMException('Aborted', 'AbortError');
    }
  }

  /**
   * Execute a simultaneous burst of N client requests across this worker pool.
   * - For Sequential Baseline (pool size = 1): all N tasks arrive simultaneously and queue on 1 worker (real HoL blocking).
   * - For Parallel (pool size = p): all N tasks fan out concurrently across p real OS-scheduled Web Workers.
   */
  runBurst(
    numClients: number,
    payload: Record<string, any>,
    onProgress?: (completed: number, elapsedSec: number, busyFlags: boolean[]) => void,
    signal?: AbortSignal
  ): Promise<{ totalTimeSec: number; results: WorkerTaskResult[] }> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted || this.terminated) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }

      const batchStart = performance.now();
      const results = new Array<WorkerTaskResult>(numClients);
      let nextClientIdx = 0;
      let completed = 0;
      let settled = false;

      const cleanupListeners: Array<() => void> = [];

      const finishReject = (err: unknown) => {
        if (settled) return;
        settled = true;
        cleanupListeners.forEach((fn) => fn());
        reject(err);
      };

      const onAbort = () => {
        this.terminate();
        finishReject(new DOMException('Aborted', 'AbortError'));
      };
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
        cleanupListeners.push(() => signal.removeEventListener('abort', onAbort));
      }

      const dispatchToSlot = (slot: WorkerPoolSlot) => {
        if (settled || nextClientIdx >= numClients) {
          slot.busy = false;
          return;
        }
        const clientId = nextClientIdx++;
        slot.busy = true;
        const frame = encodeWireFrame(payload);
        slot.worker.postMessage(
          { type: 'frame', taskId: clientId, workerId: slot.id, frame },
          [frame]
        );
      };

      for (const slot of this.slots) {
        const onMsg = (evt: MessageEvent) => {
          if (settled || evt.data?.type !== 'frame_result') return;
          const clientId = Number(evt.data.taskId);
          const finishTime = performance.now();
          const decoded = decodeWireFrame(evt.data.frame as ArrayBuffer);

          results[clientId] = {
            clientId,
            status: decoded.status === 'ok' ? 'ok' : 'error',
            resultPreview: String(decoded.result_preview ?? '—'),
            digest: String(decoded.digest ?? ''),
            computeMs: Number(decoded.compute_ms ?? 0),
            latencyMs: finishTime - batchStart,
            error: decoded.error ? String(decoded.error) : null,
          };

          completed++;
          if (nextClientIdx < numClients) {
            dispatchToSlot(slot);
          } else {
            slot.busy = false;
          }

          onProgress?.(
            completed,
            (finishTime - batchStart) / 1000,
            this.slots.map((s) => s.busy)
          );

          if (completed >= numClients && !settled) {
            settled = true;
            cleanupListeners.forEach((fn) => fn());
            resolve({
              totalTimeSec: Math.max(0.0001, (finishTime - batchStart) / 1000),
              results,
            });
          }
        };

        const onErr = (err: ErrorEvent) => {
          finishReject(new Error(err.message || 'Web Worker error'));
        };

        slot.worker.addEventListener('message', onMsg);
        slot.worker.addEventListener('error', onErr);
        cleanupListeners.push(() => {
          slot.worker.removeEventListener('message', onMsg);
          slot.worker.removeEventListener('error', onErr);
        });
      }

      // Barrier release: fire initial wave simultaneously onto all p workers!
      for (const slot of this.slots) {
        dispatchToSlot(slot);
      }
    });
  }

  terminate(): void {
    if (this.terminated) return;
    this.terminated = true;
    for (const slot of this.slots) {
      try {
        slot.worker.terminate();
      } catch {
        // Ignore termination errors
      }
    }
    this.slots = [];
  }
}

function yieldFrame(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 16));
}

/**
 * Mode B: Real Multi-Core Browser Web Worker Pool Benchmark Engine.
 * Executes the exact deterministic PDC workloads across real OS-scheduled Web Workers.
 */
export async function runBrowserWorkerBenchmark(
  config: BenchmarkConfig,
  logicalCores: number,
  callbacks: SimulationCallbacks,
  signal: AbortSignal
): Promise<void> {
  const workloadMeta = WORKLOAD_CATALOG[config.job];
  const requestPayload = {
    job: config.job,
    params: { [workloadMeta.paramName]: config.param_value },
  };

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
  const totalSteps = totalConfigs * (config.repeats + 1);
  let completedSteps = 0;

  const allRawRows: RawBenchmarkRow[] = [];
  const allTelemetry: ClientTelemetryRow[] = [];
  const configResults: SummaryRow[] = [];
  const seqMedianByN = new Map<number, number>();
  let groundTruthDigest: string | null = null;

  const buildCoreBars = (busyFlags: boolean[], serverType: 'sequential' | 'parallel') => {
    const activeCount = serverType === 'sequential' ? 1 : busyFlags.filter(Boolean).length;
    return Array.from({ length: Math.max(4, logicalCores) }, (_, idx) =>
      idx < activeCount ? 88 : 8
    );
  };

  callbacks.onLog?.(
    'SYSTEM',
    `Browser Multi-Core Engine started (${totalConfigs} configs · ${logicalCores} logical threads · 4-byte JSON framing)`
  );

  for (let cfgIdx = 0; cfgIdx < matrix.length; cfgIdx++) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const { mode, nClients } = matrix[cfgIdx];
    const workers = mode.server_type === 'sequential' ? 1 : mode.workers;
    const pool = new BrowserWorkerPool(workers);

    const emit = (partial: Partial<LiveRunState>) => {
      callbacks.onStateChange({
        running: true,
        phase: 'starting_server',
        server_type: mode.server_type,
        workers,
        clients: nClients,
        port: config.base_port,
        config_index: cfgIdx + 1,
        total_configs: totalConfigs,
        run_index: 0,
        total_runs: config.repeats,
        progress: Number(((completedSteps / Math.max(1, totalSteps)) * 100).toFixed(1)),
        elapsed_sec: 0,
        completed_clients_live: 0,
        cpu_per_core: Array(Math.max(4, logicalCores)).fill(12),
        error: null,
        ...partial,
      });
    };

    try {
      emit({ phase: 'starting_server' });
      callbacks.onLog?.(
        'WORKER',
        `Spawned ${workers} Web Worker${workers === 1 ? '' : 's'} (${mode.server_type}, N=${nClients})`
      );
      await pool.init(signal);

      // Warm-up run (discarded before timed repetitions, also captures exact ground truth digest)
      emit({ phase: 'warming_up', run_index: 0 });
      if (groundTruthDigest === null) {
        const ref = await pool.runSingle(0, requestPayload);
        if (ref.status !== 'ok') {
          throw new Error(ref.error || 'Reference workload execution failed');
        }
        groundTruthDigest = ref.digest;
      }
      await pool.warmup(requestPayload, signal);
      completedSteps++;
      callbacks.onLog?.(
        'SYSTEM',
        `JIT warm-up discarded (${mode.server_type}, w=${workers}, N=${nClients})`
      );

      const cfgRawRows: RawBenchmarkRow[] = [];
      let finalTelemetry: ClientTelemetryRow[] = [];
      let totalVerifiedInCfg = 0;

      for (let runNum = 1; runNum <= config.repeats; runNum++) {
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

        emit({ phase: 'barrier_sync', run_index: runNum, completed_clients_live: 0 });
        callbacks.onLog?.(
          'BARRIER',
          `Simultaneous burst fired ${nClients} framed tasks -> ${workers} worker${workers === 1 ? '' : 's'} [Run ${runNum}/${config.repeats}]`
        );
        await yieldFrame();

        let lastUiUpdate = 0;
        const { totalTimeSec, results } = await pool.runBurst(
          nClients,
          requestPayload,
          (doneCount, elapsedSec, busyFlags) => {
            const now = performance.now();
            if (now - lastUiUpdate > 45 || doneCount === nClients) {
              lastUiUpdate = now;
              const frac = doneCount / Math.max(1, nClients);
              emit({
                phase: 'executing',
                run_index: runNum,
                elapsed_sec: Number(elapsedSec.toFixed(3)),
                completed_clients_live: doneCount,
                cpu_per_core: buildCoreBars(busyFlags, mode.server_type),
                progress: Number(
                  (((completedSteps + frac * 0.9) / Math.max(1, totalSteps)) * 100).toFixed(1)
                ),
              });
            }
          },
          signal
        );

        completedSteps++;
        emit({
          phase: 'verifying',
          run_index: runNum,
          completed_clients_live: nClients,
          elapsed_sec: Number(totalTimeSec.toFixed(3)),
          progress: Number(((completedSteps / Math.max(1, totalSteps)) * 100).toFixed(1)),
        });

        const latenciesSec = results.map((r) => r.latencyMs / 1000);
        const sortedLat = [...latenciesSec].sort((a, b) => a - b);
        const minLat = sortedLat[0] ?? 0;
        const maxLat = sortedLat[sortedLat.length - 1] ?? 0;
        const meanLat =
          latenciesSec.reduce((acc, v) => acc + v, 0) / Math.max(1, latenciesSec.length);
        const p95Idx = Math.min(sortedLat.length - 1, Math.floor((sortedLat.length - 1) * 0.95));
        const p95Lat = sortedLat[p95Idx] ?? maxLat;
        const throughput = totalTimeSec > 0 ? nClients / totalTimeSec : 0;

        const rawRow: RawBenchmarkRow = {
          server_type: mode.server_type,
          workers,
          clients: nClients,
          run: runNum,
          total_time: Number(totalTimeSec.toFixed(4)),
          throughput: Number(throughput.toFixed(2)),
          latency_min: Number(minLat.toFixed(4)),
          latency_mean: Number(meanLat.toFixed(4)),
          latency_max: Number(maxLat.toFixed(4)),
          latency_p95: Number(p95Lat.toFixed(4)),
        };

        cfgRawRows.push(rawRow);
        allRawRows.push(rawRow);

        const batchTelemetry: ClientTelemetryRow[] = results.map((r) => {
          const ok = r.status === 'ok' && r.digest === groundTruthDigest;
          return {
            id: `${mode.server_type}-w${workers}-n${nClients}-c${r.clientId}`,
            client_id: r.clientId,
            job: config.job,
            server_type: mode.server_type,
            workers,
            latency_ms: Number(r.latencyMs.toFixed(2)),
            server_time_ms: Number(r.computeMs.toFixed(2)),
            attempts: 1,
            result_preview: r.resultPreview,
            verified: ok,
            error: r.error,
          };
        });

        totalVerifiedInCfg = batchTelemetry.filter((t) => t.verified).length;
        finalTelemetry = batchTelemetry;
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
      summary.verified_count = totalVerifiedInCfg;
      summary.all_verified = totalVerifiedInCfg === nClients;

      callbacks.onLog?.(
        'VERIFY',
        `PASSED ${totalVerifiedInCfg}/${nClients} (${mode.server_type} w=${workers}) · T=${summary.T_median.toFixed(3)}s · S=${summary.S.toFixed(2)}× · E=${(summary.E * 100).toFixed(1)}%`
      );

      configResults.push(summary);
      allTelemetry.push(...finalTelemetry);
      callbacks.onConfigComplete(summary, finalTelemetry);
    } finally {
      pool.terminate();
    }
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
    cpu_per_core: Array(Math.max(4, logicalCores)).fill(6),
    error: null,
  });

  callbacks.onComplete({
    configResults,
    rawRows: allRawRows,
    telemetry: allTelemetry.slice(-400),
  });
}

/**
 * Runs all 14 deterministic correctness and edge-case tests directly on real Web Workers
 * (1-worker Sequential vs. 4-worker Parallel) with 4-byte length-prefixed JSON framing.
 */
export async function runBrowserCorrectnessSuite(): Promise<CorrectnessSuiteReport> {
  const t0 = performance.now();
  const seqPool = new BrowserWorkerPool(1);
  const parPool = new BrowserWorkerPool(4);
  const tests: CorrectnessTestCase[] = [];

  const check = async (
    suite: string,
    name: string,
    fn: () => Promise<boolean>
  ): Promise<void> => {
    try {
      const ok = await fn();
      tests.push({ suite, name, passed: ok, status: ok ? 'PASSED' : 'FAILED' });
    } catch {
      tests.push({ suite, name, passed: false, status: 'FAILED' });
    }
  };

  try {
    await Promise.all([seqPool.init(), parPool.init()]);

    // Sequential Worker Suite (7 tests)
    await check('TestSequentialServer', 'test_prime_count', async () => {
      const r = await seqPool.runSingle(0, { job: 'prime_count', params: { n: 1000 } });
      return r.status === 'ok' && r.digest === '168';
    });
    await check('TestSequentialServer', 'test_matrix_mult', async () => {
      const r1 = await seqPool.runSingle(0, { job: 'matrix_mult', params: { size: 20, seed: 42 } });
      const r2 = await seqPool.runSingle(0, { job: 'matrix_mult', params: { size: 20, seed: 42 } });
      return r1.status === 'ok' && r1.digest === r2.digest && r1.resultPreview.startsWith('matrix[20x20]');
    });
    await check('TestSequentialServer', 'test_hash_chain', async () => {
      const r = await seqPool.runSingle(0, { job: 'hash_chain', params: { rounds: 1000 } });
      return r.status === 'ok' && r.digest.length === 64;
    });
    await check('TestSequentialServer', 'test_small_prime_count', async () => {
      const r = await seqPool.runSingle(0, { job: 'prime_count', params: { n: 100 } });
      return r.status === 'ok' && r.digest === '25';
    });
    await check('TestSequentialServer', 'test_prime_count_zero', async () => {
      const r = await seqPool.runSingle(0, { job: 'prime_count', params: { n: 0 } });
      return r.status === 'ok' && r.digest === '0';
    });
    await check('TestSequentialServer', 'test_unknown_job', async () => {
      const r = await seqPool.runSingle(0, { job: 'does_not_exist', params: {} });
      return r.status === 'error';
    });
    await check('TestSequentialServer', 'test_missing_job_field', async () => {
      const r = await seqPool.runSingle(0, { params: { n: 10 } });
      return r.status === 'error';
    });

    // Parallel Worker Pool Suite (4 tests)
    await check('TestParallelServer', 'test_prime_count', async () => {
      const { results } = await parPool.runBurst(4, { job: 'prime_count', params: { n: 1000 } });
      return results.every((r) => r.status === 'ok' && r.digest === '168');
    });
    await check('TestParallelServer', 'test_matrix_mult', async () => {
      const { results } = await parPool.runBurst(4, {
        job: 'matrix_mult',
        params: { size: 20, seed: 42 },
      });
      return results.every((r) => r.status === 'ok' && r.digest === results[0].digest);
    });
    await check('TestParallelServer', 'test_hash_chain', async () => {
      const { results } = await parPool.runBurst(4, { job: 'hash_chain', params: { rounds: 1000 } });
      return results.every((r) => r.status === 'ok' && r.digest === results[0].digest);
    });
    await check('TestParallelServer', 'test_unknown_job', async () => {
      const r = await parPool.runSingle(1, { job: 'invalid_workload', params: {} });
      return r.status === 'error';
    });

    // Cross-Engine Consistency Suite (3 tests: Seq 1w === Par 4w exact bit-for-bit match)
    await check('TestCrossServerConsistency', 'test_prime_count_consistency', async () => {
      const s = await seqPool.runSingle(0, { job: 'prime_count', params: { n: 5000 } });
      const p = await parPool.runSingle(2, { job: 'prime_count', params: { n: 5000 } });
      return s.status === 'ok' && p.status === 'ok' && s.digest === p.digest && s.digest === '669';
    });
    await check('TestCrossServerConsistency', 'test_matrix_mult_consistency', async () => {
      const s = await seqPool.runSingle(0, { job: 'matrix_mult', params: { size: 25, seed: 42 } });
      const p = await parPool.runSingle(3, { job: 'matrix_mult', params: { size: 25, seed: 42 } });
      return s.status === 'ok' && p.status === 'ok' && s.digest === p.digest;
    });
    await check('TestCrossServerConsistency', 'test_hash_chain_consistency', async () => {
      const s = await seqPool.runSingle(0, { job: 'hash_chain', params: { rounds: 2500 } });
      const p = await parPool.runSingle(1, { job: 'hash_chain', params: { rounds: 2500 } });
      return s.status === 'ok' && p.status === 'ok' && s.digest === p.digest;
    });
  } finally {
    seqPool.terminate();
    parPool.terminate();
  }

  const passed = tests.filter((t) => t.passed).length;
  const failed = tests.length - passed;
  return {
    success: failed === 0,
    total: tests.length,
    passed,
    failed,
    duration_sec: Number(((performance.now() - t0) / 1000).toFixed(2)),
    tests,
  };
}
