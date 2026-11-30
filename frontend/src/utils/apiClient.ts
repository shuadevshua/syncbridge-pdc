import type {
  BenchmarkConfig,
  CorrectnessSuiteReport,
  HardwareInfo,
  RawBenchmarkRow,
  SummaryRow,
} from '../types/pdc';

const ENV_API_BASE = (import.meta.env.VITE_API_BASE ?? '').trim().replace(/\/+$/, '');
export const LOCAL_PYTHON_BASE = ENV_API_BASE || 'http://127.0.0.1:8000';

export interface HealthResponse {
  status: string;
  running: boolean;
  hardware: HardwareInfo;
  has_raw_csv: boolean;
  has_summary_csv: boolean;
}

export interface ResultsResponse {
  source: string;
  has_data: boolean;
  raw_rows: RawBenchmarkRow[];
  summary_rows: SummaryRow[];
}

export interface AnalyzeChartsResponse {
  success: boolean;
  duration_sec: number;
  charts_dir: string;
  charts: string[];
  summary_csv: string;
  stdout: string;
}

export function isLoopbackOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const h = window.location.hostname;
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
}

/**
 * Checks whether an automatic background probe to http://127.0.0.1:8000 is allowed
 * without triggering unsolicited Chrome Local Network Access errors or popups on public HTTPS.
 */
export async function canAutoProbeLocalPython(): Promise<boolean> {
  if (isLoopbackOrigin()) return true;
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) return false;
  for (const permName of ['loopback-network', 'local-network-access'] as const) {
    try {
      const status = await navigator.permissions.query({
        name: permName as PermissionName,
      });
      return status.state === 'granted';
    } catch {
      // Try next permission name
    }
  }
  return false;
}

/**
 * Fast 800ms probe for the local PC Python FastAPI TCP bridge (http://127.0.0.1:8000).
 * Explicitly ignores any Vercel serverless 1-core runtime.
 */
export async function probeLocalPythonBridge(timeoutMs = 800): Promise<HealthResponse | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const fetchInit: RequestInit & { targetAddressSpace?: string } = {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store',
      signal: controller.signal,
    };
    if (!isLoopbackOrigin()) {
      fetchInit.targetAddressSpace = 'loopback';
    }
    const res = await fetch(`${LOCAL_PYTHON_BASE}/api/health`, fetchInit);
    window.clearTimeout(timer);
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) return null;
    const data = (await res.json()) as HealthResponse;
    if (data.status !== 'ok' || data.hardware?.runtime === 'vercel-python') {
      return null;
    }
    return data;
  } catch {
    window.clearTimeout(timer);
    return null;
  }
}

/**
 * Checks same-origin Cloud Python serverless API on Vercel (/api/health) so Live Python
 * works permanently for EVERY visitor without running anything locally.
 */
export async function probeCloudPythonBridge(timeoutMs = 5000): Promise<HealthResponse | null> {
  if (isLoopbackOrigin()) return null;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch('/api/health', {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    window.clearTimeout(timer);
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) return null;
    const data = (await res.json()) as HealthResponse;
    if (data.status !== 'ok') return null;
    return data;
  } catch {
    window.clearTimeout(timer);
    return null;
  }
}

export async function fetchExistingResults(): Promise<ResultsResponse | null> {
  try {
    const res = await fetch(`${LOCAL_PYTHON_BASE}/api/results`, { mode: 'cors' });
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) return null;
    return (await res.json()) as ResultsResponse;
  } catch {
    return null;
  }
}

export async function uploadCsvToBridge(
  csvContent: string,
  filename: string
): Promise<ResultsResponse> {
  const res = await fetch(`${LOCAL_PYTHON_BASE}/api/results/upload-csv`, {
    method: 'POST',
    mode: 'cors',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ csv_content: csvContent, filename }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Upload failed' }));
    throw new Error(err.detail || 'Upload failed');
  }
  return (await res.json()) as ResultsResponse;
}

export async function startLiveBenchmark(config: BenchmarkConfig): Promise<void> {
  const res = await fetch(`${LOCAL_PYTHON_BASE}/api/benchmark/start`, {
    method: 'POST',
    mode: 'cors',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Failed to start benchmark' }));
    throw new Error(err.detail || 'Failed to start benchmark');
  }
}

/**
 * Streams real-time NDJSON telemetry from Vercel Cloud Python serverless function (POST /api/benchmark/stream).
 */
export async function streamCloudBenchmark(
  config: BenchmarkConfig,
  onEvent: (event: Record<string, any>) => void,
  signal: AbortSignal
): Promise<void> {
  const res = await fetch('/api/benchmark/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
    signal,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: `Cloud Python HTTP ${res.status}` }));
    throw new Error(err.detail || `Cloud Python benchmark failed (${res.status})`);
  }
  if (!res.body) {
    const text = await res.text();
    for (const line of text.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      onEvent(JSON.parse(trimmed));
    }
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nlIdx = buffer.indexOf('\n');
    while (nlIdx !== -1) {
      const line = buffer.slice(0, nlIdx).trim();
      buffer = buffer.slice(nlIdx + 1);
      if (line) {
        try {
          onEvent(JSON.parse(line));
        } catch {
          // Ignore partial line
        }
      }
      nlIdx = buffer.indexOf('\n');
    }
  }

  const tail = buffer.trim();
  if (tail) {
    try {
      onEvent(JSON.parse(tail));
    } catch {
      // Ignore trailing fragment
    }
  }
}

export async function stopLiveBenchmark(): Promise<void> {
  await fetch(`${LOCAL_PYTHON_BASE}/api/benchmark/stop`, {
    method: 'POST',
    mode: 'cors',
  }).catch(() => {});
}

export async function runLiveCorrectnessSuite(): Promise<CorrectnessSuiteReport> {
  const res = await fetch(`${LOCAL_PYTHON_BASE}/api/tests/run-correctness`, {
    method: 'POST',
    mode: 'cors',
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Correctness suite failed' }));
    throw new Error(err.detail || 'Correctness suite failed');
  }
  return (await res.json()) as CorrectnessSuiteReport;
}

export async function runCloudCorrectnessSuite(): Promise<CorrectnessSuiteReport> {
  const res = await fetch('/api/tests/run-correctness', { method: 'POST' });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Cloud correctness suite failed' }));
    throw new Error(err.detail || 'Cloud correctness suite failed');
  }
  return (await res.json()) as CorrectnessSuiteReport;
}

export async function generateAnalysisCharts(): Promise<AnalyzeChartsResponse> {
  const res = await fetch(`${LOCAL_PYTHON_BASE}/api/analysis/generate-charts`, {
    method: 'POST',
    mode: 'cors',
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Chart generation failed' }));
    throw new Error(err.detail || 'Chart generation failed');
  }
  return (await res.json()) as AnalyzeChartsResponse;
}

export function getTelemetryWsUrl(): string {
  return `${LOCAL_PYTHON_BASE.replace(/^http/i, 'ws')}/ws/telemetry`;
}
