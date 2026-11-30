import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { CheckCircle2, Download, Radio, Search, XCircle } from 'lucide-react';
import type { ClientTelemetryRow, SummaryRow } from '../../types/pdc';
import type { InspectedClientSignal } from '../three/ComputeCore3D';
import { soundEngine } from '../../utils/sound';

interface RequestInspectorTabProps {
  telemetry: ClientTelemetryRow[];
  summaryRows: SummaryRow[];
  inspectedClient: InspectedClientSignal | null;
  onInspectClient: (signal: InspectedClientSignal | null) => void;
  onExportTelemetry: () => void;
}

export const RequestInspectorTab: React.FC<RequestInspectorTabProps> = React.memo(({
  telemetry,
  summaryRows,
  inspectedClient,
  onInspectClient,
  onExportTelemetry,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [modeFilter, setModeFilter] = useState<string>('all');
  const [jobFilter, setJobFilter] = useState<string>('all');
  const [showAllRows, setShowAllRows] = useState(false);

  const availableModes = useMemo(() => {
    const set = new Set<string>();
    telemetry.forEach((row) => {
      set.add(row.server_type === 'sequential' ? 'sequential-1' : `parallel-${row.workers}`);
    });
    return Array.from(set).sort();
  }, [telemetry]);

  const availableJobs = useMemo(
    () => Array.from(new Set(telemetry.map((t) => t.job))),
    [telemetry]
  );

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return telemetry.filter((row) => {
      const modeKey =
        row.server_type === 'sequential' ? 'sequential-1' : `parallel-${row.workers}`;
      if (modeFilter !== 'all' && modeKey !== modeFilter) return false;
      if (jobFilter !== 'all' && row.job !== jobFilter) return false;
      if (q) {
        const hay =
          `#${row.client_id} ${row.job} ${row.server_type} ${row.workers} ${row.result_preview}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [telemetry, modeFilter, jobFilter, searchQuery]);

  const kpis = useMemo(() => {
    const total = filteredRows.length;
    const verified = filteredRows.filter((r) => r.verified).length;
    const verifiedPct = total > 0 ? (verified / total) * 100 : 100;
    const latencies = filteredRows.map((r) => r.latency_ms).sort((a, b) => a - b);
    const meanMs =
      latencies.length > 0 ? latencies.reduce((a, b) => a + b, 0) / latencies.length : 0;
    const p95Ms =
      latencies.length > 0
        ? latencies[Math.min(latencies.length - 1, Math.floor((latencies.length - 1) * 0.95))]
        : 0;
    const peakTp = summaryRows.reduce((m, r) => Math.max(m, r.throughput_median), 0);

    return { total, verified, verifiedPct, meanMs, p95Ms, peakTp };
  }, [filteredRows, summaryRows]);

  const activeHoveredRow = useMemo(() => {
    if (!inspectedClient) return null;
    return (
      filteredRows.find(
        (r) =>
          r.client_id === inspectedClient.clientId &&
          r.server_type === inspectedClient.serverType &&
          r.workers === inspectedClient.workers
      ) ?? null
    );
  }, [filteredRows, inspectedClient]);

  return (
    <section className="space-y-5 p-5 lg:p-7">
      <div>
        <span className="micro-label text-[#9A7218] dark:text-[#F5D67B]">PACKET TRACE // 03</span>
        <h2 className="mt-0.5 text-2xl font-bold text-zinc-900 dark:text-white">
          Per-Client Request Telemetry
        </h2>
      </div>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="glass-panel rounded-2xl p-3.5">
          <span className="micro-label">Requests</span>
          <p className="mt-1.5 font-mono text-xl font-bold text-zinc-900 dark:text-white">
            {kpis.total.toLocaleString()}
          </p>
        </div>
        <div className="glass-panel rounded-2xl p-3.5">
          <span className="micro-label">Verified</span>
          <p className="mt-1.5 font-mono text-xl font-bold text-emerald-700 dark:text-emerald-300">
            {kpis.verifiedPct.toFixed(1)}%
          </p>
        </div>
        <div className="glass-panel rounded-2xl p-3.5">
          <span className="micro-label">Mean / P95</span>
          <p className="mt-1.5 font-mono text-lg font-bold text-[#8C6510] dark:text-[#F5D67B]">
            {kpis.meanMs.toFixed(0)}/{kpis.p95Ms.toFixed(0)}ms
          </p>
        </div>
        <div className="glass-panel rounded-2xl p-3.5">
          <span className="micro-label">Peak req/s</span>
          <p className="mt-1.5 font-mono text-xl font-bold silver-text-gradient">
            {kpis.peakTp.toFixed(1)}
          </p>
        </div>
      </div>

      {/* Filter Bar + Beam Tracer Notice */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        className="glass-panel space-y-3 rounded-2xl p-4"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[180px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search client ID, job, hash..."
              className="aureon-input w-full rounded-xl py-2 pl-9 pr-3 font-mono text-xs placeholder-zinc-400 dark:placeholder-zinc-500"
            />
          </div>

          {availableJobs.length > 1 && (
            <select
              value={jobFilter}
              onChange={(e) => setJobFilter(e.target.value)}
              className="aureon-input rounded-xl px-3 py-2 font-mono text-xs"
            >
              <option value="all">All Jobs</option>
              {availableJobs.map((j) => (
                <option key={j} value={j}>
                  {j}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={onExportTelemetry}
            disabled={filteredRows.length === 0}
            className="btn-gold inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 font-mono text-xs"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export CSV</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                soundEngine.playClick();
                setModeFilter('all');
              }}
              className={`rounded-full border px-2.5 py-1 font-mono text-[10px] uppercase transition ${
                modeFilter === 'all'
                  ? 'border-[#C89B2B] bg-[#FAF4E4] font-semibold text-[#7D5A0E] dark:border-[#D4AF37]/70 dark:bg-[#D4AF37]/20 dark:text-[#FAF0C8]'
                  : 'border-zinc-900/10 bg-white text-zinc-600 hover:text-zinc-900 dark:border-white/10 dark:bg-[#0b0b0f] dark:text-zinc-400 dark:hover:text-white'
              }`}
            >
              All ({telemetry.length})
            </button>
            {availableModes.map((m) => {
              const isSeq = m.startsWith('sequential');
              const label = isSeq ? 'Seq 1w' : `Par ${m.split('-')[1]}w`;
              const active = modeFilter === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    soundEngine.playClick();
                    setModeFilter(m);
                  }}
                  className={`rounded-full border px-2.5 py-1 font-mono text-[10px] uppercase transition ${
                    active
                      ? isSeq
                        ? 'border-[#E11D48]/60 bg-[#FFF1F2] font-semibold text-[#BE123C] dark:border-[#F43F5E]/70 dark:bg-[#E11D48]/20 dark:text-[#FB7185]'
                        : 'border-[#C89B2B] bg-[#FAF4E4] font-semibold text-[#7D5A0E] dark:border-[#D4AF37]/70 dark:bg-[#D4AF37]/20 dark:text-[#FAF0C8]'
                      : 'border-zinc-900/10 bg-white text-zinc-600 hover:text-zinc-900 dark:border-white/10 dark:bg-[#0b0b0f] dark:text-zinc-400 dark:hover:text-white'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <span className="inline-flex items-center gap-1.5 font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
            <Radio className="h-3 w-3 text-[#9A7218] dark:text-[#F5D67B]" />
            {activeHoveredRow ? (
              <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                Tracing Client #{activeHoveredRow.client_id} in 3D Stage
              </span>
            ) : (
              <span>Hover any row to trace beam on left</span>
            )}
          </span>
        </div>
      </motion.div>

      {/* Monospace Telemetry Table */}
      <div className="glass-panel overflow-hidden rounded-2xl">
        <div className="max-h-[540px] overflow-auto">
          <table className="w-full border-collapse text-left font-mono text-xs">
            <thead className="sticky top-0 z-10 border-b border-zinc-900/10 bg-[#F4F1EA]/95 backdrop-blur-md dark:border-white/12 dark:bg-[#0b0b0f]/95">
              <tr className="text-[10px] uppercase tracking-[0.14em] text-zinc-500 dark:text-zinc-400">
                <th className="px-3.5 py-3">Client</th>
                <th className="px-3.5 py-3">Job</th>
                <th className="px-3.5 py-3">Mode</th>
                <th className="px-3.5 py-3 text-right">Latency</th>
                <th className="px-3.5 py-3">Output</th>
                <th className="px-3.5 py-3 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06]">
              {(showAllRows ? filteredRows : filteredRows.slice(0, 80)).map((row) => {
                const isHovered =
                  inspectedClient?.clientId === row.client_id &&
                  inspectedClient?.serverType === row.server_type &&
                  inspectedClient?.workers === row.workers;
                return (
                  <tr
                    key={row.id}
                    onMouseEnter={() => {
                      soundEngine.playHover();
                      onInspectClient({
                        clientId: row.client_id,
                        serverType: row.server_type,
                        workers: row.workers,
                      });
                    }}
                    onMouseLeave={() => onInspectClient(null)}
                    className={`cursor-pointer transition-colors ${
                      isHovered
                        ? 'bg-[#FAF2DA] text-zinc-900 dark:bg-[#D4AF37]/15 dark:text-white'
                        : 'hover:bg-zinc-900/[0.03] dark:hover:bg-white/[0.04]'
                    }`}
                  >
                    <td className="px-3.5 py-2.5 font-semibold text-[#8C6510] dark:text-[#F5D67B]">
                      #{String(row.client_id).padStart(3, '0')}
                    </td>
                    <td className="px-3.5 py-2.5 text-zinc-700 dark:text-zinc-200">{row.job}</td>
                    <td className="px-3.5 py-2.5">
                      <span
                        className={`inline-flex rounded-md px-2 py-0.5 text-[10px] font-medium uppercase ${
                          row.server_type === 'sequential'
                            ? 'bg-[#E11D48]/12 text-[#BE123C] dark:bg-[#E11D48]/20 dark:text-[#FB7185]'
                            : 'bg-[#C89B2B]/15 text-[#7D5A0E] dark:bg-[#D4AF37]/20 dark:text-[#FAF0C8]'
                        }`}
                      >
                        {row.server_type === 'sequential' ? 'seq 1w' : `par ${row.workers}w`}
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-semibold text-zinc-900 dark:text-white">
                      {row.latency_ms.toFixed(1)} ms
                    </td>
                    <td className="max-w-[140px] truncate px-3.5 py-2.5 text-zinc-600 dark:text-zinc-300">
                      {row.result_preview}
                    </td>
                    <td className="px-3.5 py-2.5 text-right">
                      {row.verified ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-600/30 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:border-emerald-400/35 dark:bg-emerald-500/12 dark:text-emerald-300">
                          <CheckCircle2 className="h-3 w-3" />
                          PASSED
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#E11D48]/35 bg-[#FFF1F2] px-2 py-0.5 text-[10px] font-semibold text-[#BE123C] dark:border-[#F43F5E]/40 dark:bg-[#E11D48]/15 dark:text-[#FB7185]">
                          <XCircle className="h-3 w-3" />
                          FAIL
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!showAllRows && filteredRows.length > 80 && (
                <tr>
                  <td colSpan={6} className="px-4 py-3 text-center">
                    <button
                      type="button"
                      onClick={() => setShowAllRows(true)}
                      className="btn-silver rounded-full px-4 py-1.5 font-mono text-[11px]"
                    >
                      Show all {filteredRows.length.toLocaleString()} records (showing first 80)
                    </button>
                  </td>
                </tr>
              )}
              {filteredRows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-zinc-500 dark:text-zinc-400">
                    No telemetry records match the active filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
});
