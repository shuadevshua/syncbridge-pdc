import type { ClientTelemetryRow, RawBenchmarkRow, ServerType, SummaryRow } from '../types/pdc';

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function stdDev(values: number[]): number {
  if (values.length <= 1) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

function round(val: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}

export function computeSummaryFromRaw(rawRows: RawBenchmarkRow[]): SummaryRow[] {
  const groups = new Map<string, RawBenchmarkRow[]>();

  for (const row of rawRows) {
    const key = `${row.server_type}::${row.workers}::${row.clients}`;
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }

  const summaries: SummaryRow[] = [];
  const seqMedianByClients = new Map<number, number>();

  const entries = Array.from(groups.entries()).sort((a, b) => {
    const [stA, wA, cA] = a[0].split('::');
    const [stB, wB, cB] = b[0].split('::');
    const typeCmp = (stA === 'sequential' ? 0 : 1) - (stB === 'sequential' ? 0 : 1);
    if (typeCmp !== 0) return typeCmp;
    const wCmp = Number(wA) - Number(wB);
    if (wCmp !== 0) return wCmp;
    return Number(cA) - Number(cB);
  });

  for (const [, rows] of entries) {
    const first = rows[0];
    const tMed = round(median(rows.map((r) => r.total_time)), 4);
    const tStd = round(stdDev(rows.map((r) => r.total_time)), 4);
    const tpMed = round(median(rows.map((r) => r.throughput)), 2);

    if (first.server_type === 'sequential') {
      seqMedianByClients.set(first.clients, tMed);
    }

    summaries.push({
      server_type: first.server_type,
      workers: first.workers,
      clients: first.clients,
      runs: rows.length,
      T_median: tMed,
      T_std: tStd,
      throughput_median: tpMed,
      latency_min: round(median(rows.map((r) => r.latency_min)), 4),
      latency_mean: round(median(rows.map((r) => r.latency_mean)), 4),
      latency_max: round(median(rows.map((r) => r.latency_max)), 4),
      latency_p95: round(median(rows.map((r) => r.latency_p95)), 4),
      S: 1,
      E: 1,
      all_verified: true,
    });
  }

  for (const row of summaries) {
    if (row.server_type === 'sequential') {
      row.S = 1;
      row.E = 1;
    } else {
      const tSeq = seqMedianByClients.get(row.clients);
      if (tSeq && row.T_median > 0) {
        row.S = round(tSeq / row.T_median, 4);
        row.E = round(row.S / Math.max(1, row.workers), 4);
      } else {
        row.S = 1;
        row.E = round(1 / Math.max(1, row.workers), 4);
      }
    }
  }

  return summaries;
}

export function parseCsvLocally(csvText: string): {
  rawRows: RawBenchmarkRow[];
  summaryRows: SummaryRow[];
} {
  const lines = csvText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    return { rawRows: [], summaryRows: [] };
  }

  const headers = lines[0].split(',').map((h) => h.trim());
  const parseRow = (line: string): Record<string, string> => {
    const parts = line.split(',').map((p) => p.trim());
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h] = parts[idx] ?? '';
    });
    return obj;
  };

  const records = lines.slice(1).map(parseRow);
  const toServerType = (v: string): ServerType =>
    v.toLowerCase() === 'parallel' ? 'parallel' : 'sequential';

  if (headers.includes('T_median')) {
    const summaryRows: SummaryRow[] = records
      .map((r) => ({
        server_type: toServerType(r.server_type || 'sequential'),
        workers: Math.max(1, Number(r.workers) || 1),
        clients: Number(r.clients) || 0,
        runs: Number(r.runs) || 5,
        T_median: round(Number(r.T_median) || 0, 4),
        T_std: round(Number(r.T_std) || 0, 4),
        throughput_median: round(Number(r.throughput_median) || 0, 2),
        latency_min: round(Number(r.latency_min) || 0, 4),
        latency_mean: round(Number(r.latency_mean) || 0, 4),
        latency_max: round(Number(r.latency_max) || 0, 4),
        latency_p95: round(Number(r.latency_p95) || 0, 4),
        S: round(Number(r.S) || 1, 4),
        E: round(Number(r.E) || 1, 4),
        all_verified: true,
      }))
      .filter((r) => r.clients > 0);
    return { rawRows: [], summaryRows };
  }

  const rawRows: RawBenchmarkRow[] = records
    .map((r) => ({
      server_type: toServerType(r.server_type || 'sequential'),
      workers: Math.max(1, Number(r.workers) || 1),
      clients: Number(r.clients) || 0,
      run: Number(r.run) || 1,
      total_time: round(Number(r.total_time) || 0, 4),
      throughput: round(Number(r.throughput) || 0, 2),
      latency_min: round(Number(r.latency_min) || 0, 4),
      latency_mean: round(Number(r.latency_mean) || 0, 4),
      latency_max: round(Number(r.latency_max) || 0, 4),
      latency_p95: round(Number(r.latency_p95) || 0, 4),
    }))
    .filter((r) => r.clients > 0);

  return { rawRows, summaryRows: computeSummaryFromRaw(rawRows) };
}

export function triggerDownloadCsv(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportSummaryToCsv(rows: SummaryRow[], filename = 'pdc_benchmark_summary.csv'): void {
  const cols = [
    'server_type',
    'workers',
    'clients',
    'T_median',
    'T_std',
    'throughput_median',
    'latency_min',
    'latency_mean',
    'latency_max',
    'latency_p95',
    'S',
    'E',
  ];
  const lines = [
    cols.join(','),
    ...rows.map((r) =>
      [
        r.server_type,
        r.workers,
        r.clients,
        r.T_median,
        r.T_std,
        r.throughput_median,
        r.latency_min,
        r.latency_mean,
        r.latency_max,
        r.latency_p95,
        r.S,
        r.E,
      ].join(',')
    ),
  ];
  triggerDownloadCsv(filename, lines.join('\n'));
}

export function exportRawToCsv(rows: RawBenchmarkRow[], filename = 'benchmark_results.csv'): void {
  const cols = [
    'server_type',
    'workers',
    'clients',
    'run',
    'total_time',
    'throughput',
    'latency_min',
    'latency_mean',
    'latency_max',
    'latency_p95',
  ];
  const lines = [
    cols.join(','),
    ...rows.map((r) =>
      [
        r.server_type,
        r.workers,
        r.clients,
        r.run,
        r.total_time,
        r.throughput,
        r.latency_min,
        r.latency_mean,
        r.latency_max,
        r.latency_p95,
      ].join(',')
    ),
  ];
  triggerDownloadCsv(filename, lines.join('\n'));
}

export function exportTelemetryToCsv(
  rows: ClientTelemetryRow[],
  filename = 'request_telemetry.csv'
): void {
  const cols = [
    'client_id',
    'job',
    'server_type',
    'workers',
    'latency_ms',
    'server_time_ms',
    'attempts',
    'result_preview',
    'verification',
  ];
  const lines = [
    cols.join(','),
    ...rows.map((r) =>
      [
        r.client_id,
        r.job,
        r.server_type,
        r.workers,
        r.latency_ms,
        r.server_time_ms,
        r.attempts,
        `"${String(r.result_preview).replace(/"/g, '""')}"`,
        r.verified ? 'PASSED' : 'FAILED',
      ].join(',')
    ),
  ];
  triggerDownloadCsv(filename, lines.join('\n'));
}
