import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  BarChart3,
  Cpu,
  Download,
  Layers,
  LineChart as LineChartIcon,
  RotateCcw,
  Upload,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { SummaryRow, ThemeMode } from '../../types/pdc';
import { soundEngine } from '../../utils/sound';

interface PerformanceTabProps {
  theme: ThemeMode;
  summaryRows: SummaryRow[];
  dataSourceLabel: string;
  detectedCores: number;
  onDownloadCsv: () => void;
  onImportCsvFile: (file: File) => void;
  onResetDemoDataset: () => void;
}

export const PerformanceTab: React.FC<PerformanceTabProps> = React.memo(({
  theme,
  summaryRows,
  dataSourceLabel,
  detectedCores,
  onDownloadCsv,
  onImportCsvFile,
  onResetDemoDataset,
}) => {
  const isLight = theme === 'light';
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [timeChartMode, setTimeChartMode] = useState<'line' | 'bar'>('line');
  const [tpChartMode, setTpChartMode] = useState<'line' | 'bar'>('line');

  const seriesColors = isLight
    ? {
        seq: '#BE123C',
        p2: '#52525B',
        p4: '#B8860B',
        p8: '#059669',
        ideal: '#71717A',
      }
    : {
        seq: '#F43F5E',
        p2: '#D4D4D8',
        p4: '#E5BE52',
        p8: '#34D399',
        ideal: '#71717A',
      };

  const clientSeriesColors = isLight
    ? ['#B8860B', '#18181B', '#059669', '#BE123C', '#52525B']
    : ['#E5BE52', '#FFFFFF', '#34D399', '#F43F5E', '#A1A1AA'];

  const gridStroke = isLight ? 'rgba(24,24,32,0.09)' : 'rgba(255,255,255,0.08)';
  const tickColor = isLight ? '#52525B' : '#A1A1AA';
  const barCursor = {
    fill: isLight ? 'rgba(200, 155, 43, 0.10)' : 'rgba(212, 175, 55, 0.09)',
  };

  const clientCounts = useMemo(
    () => Array.from(new Set(summaryRows.map((r) => r.clients))).sort((a, b) => a - b),
    [summaryRows]
  );

  const workerCounts = useMemo(
    () =>
      Array.from(
        new Set(summaryRows.filter((r) => r.server_type === 'parallel').map((r) => r.workers))
      ).sort((a, b) => a - b),
    [summaryRows]
  );

  const isSingleClientRun = clientCounts.length === 1;
  const singleN = clientCounts[0] ?? 25;

  useEffect(() => {
    const preferred = isSingleClientRun ? 'bar' : 'line';
    setTimeChartMode(preferred);
    setTpChartMode(preferred);
  }, [isSingleClientRun]);

  const kpis = useMemo(() => {
    const maxN = clientCounts[clientCounts.length - 1] ?? 100;
    const seqMax = summaryRows.find((r) => r.server_type === 'sequential' && r.clients === maxN);
    const parRows = summaryRows.filter((r) => r.server_type === 'parallel');
    const bestSpeedupRow = parRows.reduce<SummaryRow | null>(
      (best, cur) => (!best || cur.S > best.S ? cur : best),
      null
    );
    const bestEffRow = parRows.reduce<SummaryRow | null>(
      (best, cur) => (!best || cur.E > best.E ? cur : best),
      null
    );
    const allMatched = summaryRows.every((r) => r.all_verified !== false);

    return {
      maxN,
      seqTime: seqMax?.T_median ?? summaryRows[0]?.T_median ?? 0,
      bestSpeedup: bestSpeedupRow?.S ?? 1,
      bestSpeedupMeta: bestSpeedupRow
        ? `p=${bestSpeedupRow.workers} · N=${bestSpeedupRow.clients}`
        : '—',
      bestEfficiencyPct: (bestEffRow?.E ?? 1) * 100,
      bestEffMeta: bestEffRow ? `p=${bestEffRow.workers} · N=${bestEffRow.clients}` : '—',
      allMatched,
    };
  }, [summaryRows, clientCounts]);

  // Multi-N grouped data (used when 2+ client counts exist, e.g., Full 16-Config Suite)
  const byClientData = useMemo(() => {
    return clientCounts.map((n) => {
      const entry: Record<string, number | string> = { clients: n, label: `N=${n}` };
      summaryRows
        .filter((r) => r.clients === n)
        .forEach((r) => {
          const key = r.server_type === 'sequential' ? 'seq' : `p${r.workers}`;
          entry[`${key}_time`] = r.T_median;
          entry[`${key}_tp`] = r.throughput_median;
        });
      return entry;
    });
  }, [summaryRows, clientCounts]);

  // Single-N data across Seq (1w) -> p=2 -> p=4 -> p=8 so BOTH Line & Bar modes render accurately!
  const singleClientComparisonData = useMemo(() => {
    if (!isSingleClientRun) return [];
    const rows = summaryRows
      .filter((r) => r.clients === singleN)
      .sort((a, b) => {
        const t = (a.server_type === 'sequential' ? 0 : 1) - (b.server_type === 'sequential' ? 0 : 1);
        return t !== 0 ? t : a.workers - b.workers;
      });
    return rows.map((r) => {
      const color =
        r.server_type === 'sequential'
          ? seriesColors.seq
          : r.workers === 2
            ? seriesColors.p2
            : r.workers === 4
              ? seriesColors.p4
              : seriesColors.p8;
      return {
        label: r.server_type === 'sequential' ? 'Seq (1w)' : `p=${r.workers}`,
        time: Number(r.T_median.toFixed(4)),
        throughput: Number(r.throughput_median.toFixed(2)),
        color,
      };
    });
  }, [isSingleClientRun, singleN, summaryRows, seriesColors]);

  const byWorkerData = useMemo(() => {
    return workerCounts.map((p) => {
      const entry: Record<string, number | string> = {
        workers: p,
        label: `p=${p}`,
        ideal_s: p,
        color: p === 2 ? seriesColors.p2 : p === 4 ? seriesColors.p4 : seriesColors.p8,
      };
      summaryRows
        .filter((r) => r.server_type === 'parallel' && r.workers === p)
        .forEach((r) => {
          entry[`s_n${r.clients}`] = Number(r.S.toFixed(2));
          entry[`e_n${r.clients}`] = Number((r.E * 100).toFixed(1));
        });
      return entry;
    });
  }, [summaryRows, workerCounts, seriesColors]);

  const insights = useMemo(() => {
    const seqRows = summaryRows
      .filter((r) => r.server_type === 'sequential')
      .sort((a, b) => a.clients - b.clients);
    const minSeq = seqRows[0];
    const maxSeq = seqRows[seqRows.length - 1];
    const hasMultiN = seqRows.length > 1 && minSeq && maxSeq && minSeq.clients !== maxSeq.clients;
    const holRatio =
      hasMultiN && minSeq.T_median > 0
        ? (maxSeq.T_median / minSeq.T_median).toFixed(1)
        : null;

    const p4Max = summaryRows
      .filter((r) => r.server_type === 'parallel' && r.workers === 4)
      .sort((a, b) => b.clients - a.clients)[0];
    const p8Max = summaryRows
      .filter((r) => r.server_type === 'parallel' && r.workers === 8)
      .sort((a, b) => b.clients - a.clients)[0];
    const p8Min = summaryRows
      .filter((r) => r.server_type === 'parallel' && r.workers === 8)
      .sort((a, b) => a.clients - b.clients)[0];

    const overheadPct = p4Max ? Math.max(0, (1 - p4Max.E) * 100).toFixed(1) : '12.0';
    const oversubscribed = 8 > detectedCores;

    return {
      holText:
        hasMultiN && holRatio
          ? `Sequential time grows linearly from ${minSeq.T_median.toFixed(2)}s (N=${minSeq.clients}) to ${maxSeq.T_median.toFixed(2)}s (N=${maxSeq.clients}), a ${holRatio}x jump with P95 wait times reaching ${maxSeq.latency_p95.toFixed(2)}s.`
          : maxSeq
            ? `At N=${maxSeq.clients}, sequential execution finished in ${maxSeq.T_median < 1 ? maxSeq.T_median.toFixed(3) : maxSeq.T_median.toFixed(2)}s with P95 wait time reaching ${maxSeq.latency_p95 < 1 ? maxSeq.latency_p95.toFixed(3) : maxSeq.latency_p95.toFixed(2)}s as clients waited in line.`
            : 'Sequential mode runs one request at a time, so later clients must wait in line for earlier jobs to finish.',
      ipcText: p4Max
        ? `With 4 workers (N=${p4Max.clients}), speedup reaches ${p4Max.S.toFixed(2)}x instead of an ideal 4.00x because about ${overheadPct}% of time goes to worker coordination and framing overhead.`
        : 'Passing tasks between workers takes a small amount of extra time for framing and unpacking data.',
      oversubText: p8Max
        ? oversubscribed
          ? `This device has ${detectedCores} logical cores. With 8 workers, efficiency is ${(p8Max.E * 100).toFixed(1)}% (and ${(p8Min ? p8Min.E * 100 : p8Max.E * 100).toFixed(1)}% at N=${p8Min?.clients ?? singleN}) due to context switching.`
          : `With 8 workers (N=${p8Max.clients}), speedup reaches ${p8Max.S.toFixed(2)}x (${(p8Max.E * 100).toFixed(1)}% efficiency), with small client batches leaving some workers idle.`
        : `Using more workers than your ${detectedCores} available logical cores adds expected context-switching overhead.`,
    };
  }, [summaryRows, detectedCores, singleN]);

  const formatSeconds = (sec: number) => {
    if (sec < 1) return `${sec.toFixed(3)}s`;
    if (sec < 10) return `${sec.toFixed(2)}s`;
    return `${sec.toFixed(1)}s`;
  };

  const tooltipStyle = {
    backgroundColor: isLight ? '#FFFFFF' : '#0c0c10',
    borderColor: isLight ? 'rgba(166, 124, 35, 0.45)' : 'rgba(212, 175, 55, 0.45)',
    color: isLight ? '#18181B' : '#F4F4F5',
    borderRadius: '12px',
    fontFamily: 'JetBrains Mono',
    fontSize: '11px',
  };

  const tooltipLabelStyle = {
    color: isLight ? '#18181B' : '#FFFFFF',
    fontWeight: 700,
    marginBottom: '2px',
  };

  const tooltipItemStyle = {
    color: isLight ? '#3F3F46' : '#FAF0C8',
  };

  return (
    <section className="space-y-5 p-5 lg:p-7">
      {/* Header & CSV Controls */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <span className="micro-label text-[#9A7218] dark:text-[#F5D67B]">
            BENCHMARK ANALYTICS // 04
          </span>
          <h2 className="mt-0.5 text-2xl font-bold text-zinc-900 dark:text-white">
            Performance Telemetry
          </h2>
          <p className="mt-0.5 font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
            {dataSourceLabel}
          </p>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".csv,text/csv"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              onImportCsvFile(file);
              e.target.value = '';
            }
          }}
        />

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              soundEngine.playClick();
              onResetDemoDataset();
            }}
            className="btn-silver inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-mono text-[10px]"
          >
            <RotateCcw className="h-3 w-3" />
            <span>16-Config</span>
          </button>
          <button
            type="button"
            onClick={() => {
              soundEngine.playClick();
              fileInputRef.current?.click();
            }}
            className="btn-silver inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-mono text-[10px]"
          >
            <Upload className="h-3 w-3 text-[#9A7218] dark:text-[#F5D67B]" />
            <span>Import CSV</span>
          </button>
          <button
            type="button"
            onClick={() => {
              soundEngine.playClick();
              onDownloadCsv();
            }}
            className="btn-gold inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 font-mono text-[10px]"
          >
            <Download className="h-3 w-3" />
            <span>Download</span>
          </button>
        </div>
      </div>

      {/* 4 Giant-Numeral KPI Plaques */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="glass-panel rounded-2xl p-4">
          <span className="micro-label">T_seq (N={kpis.maxN})</span>
          <p className="mt-1.5 font-mono text-2xl font-bold text-[#BE123C] dark:text-[#FB7185]">
            {formatSeconds(kpis.seqTime)}
          </p>
        </div>
        <div className="glass-panel rounded-2xl p-4">
          <span className="micro-label">Best Speedup</span>
          <p className="mt-1.5 font-mono text-2xl font-bold gold-text-gradient">
            {kpis.bestSpeedup.toFixed(2)}×
          </p>
          <p className="font-mono text-[9.5px] text-zinc-500 dark:text-zinc-400">
            {kpis.bestSpeedupMeta}
          </p>
        </div>
        <div className="glass-panel rounded-2xl p-4">
          <span className="micro-label">Verification</span>
          <p className="mt-1.5 font-mono text-2xl font-bold text-emerald-700 dark:text-emerald-300">
            {kpis.allMatched ? '100%' : 'CHECK'}
          </p>
        </div>
        <div className="glass-panel rounded-2xl p-4">
          <span className="micro-label">Best Efficiency</span>
          <p className="mt-1.5 font-mono text-2xl font-bold silver-text-gradient">
            {kpis.bestEfficiencyPct.toFixed(1)}%
          </p>
          <p className="font-mono text-[9.5px] text-zinc-500 dark:text-zinc-400">
            {kpis.bestEffMeta}
          </p>
        </div>
      </div>

      {/* 4 Interactive Recharts Visualizations */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {/* CHART 01: Execution Time */}
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="glass-panel rounded-2xl p-4"
        >
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <div>
              <span className="micro-label text-[#9A7218] dark:text-[#F5D67B]">CHART 01</span>
              <h3 className="text-xs font-semibold text-zinc-900 dark:text-white">
                {isSingleClientRun
                  ? `Execution Time by Mode (N=${singleN})`
                  : 'Execution Time vs. Clients'}
              </h3>
            </div>
            <div className="flex rounded-lg border border-zinc-900/12 bg-[#F4F1EA] p-0.5 dark:border-white/12 dark:bg-[#0a0a0e]">
              <button
                type="button"
                title="Line Chart"
                onClick={() => {
                  soundEngine.playClick();
                  setTimeChartMode('line');
                }}
                className={`rounded-md p-1 ${
                  timeChartMode === 'line'
                    ? 'bg-[#C89B2B]/20 text-[#7D5A0E] dark:bg-[#D4AF37]/25 dark:text-[#FAF0C8]'
                    : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                <LineChartIcon className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title="Bar Chart"
                onClick={() => {
                  soundEngine.playClick();
                  setTimeChartMode('bar');
                }}
                className={`rounded-md p-1 ${
                  timeChartMode === 'bar'
                    ? 'bg-[#C89B2B]/20 text-[#7D5A0E] dark:bg-[#D4AF37]/25 dark:text-[#FAF0C8]'
                    : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                <BarChart3 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              {isSingleClientRun ? (
                timeChartMode === 'line' ? (
                  <LineChart
                    data={singleClientComparisonData}
                    margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
                  >
                    <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: tickColor, fontSize: 10, fontFamily: 'JetBrains Mono' }}
                    />
                    <YAxis
                      tick={{ fill: tickColor, fontSize: 10, fontFamily: 'JetBrains Mono' }}
                      unit="s"
                    />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      formatter={(val: number) => [`${Number(val).toFixed(4)}s`, 'Median Time']}
                    />
                    <Line
                      type="monotone"
                      dataKey="time"
                      name={`N=${singleN} Time`}
                      stroke={seriesColors.p4}
                      strokeWidth={2.4}
                      dot={{ r: 4, fill: seriesColors.p4 }}
                      isAnimationActive={false}
                    />
                  </LineChart>
                ) : (
                  <BarChart
                    data={singleClientComparisonData}
                    margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
                  >
                    <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: tickColor, fontSize: 10, fontFamily: 'JetBrains Mono' }}
                    />
                    <YAxis
                      tick={{ fill: tickColor, fontSize: 10, fontFamily: 'JetBrains Mono' }}
                      unit="s"
                    />
                    <Tooltip
                      cursor={barCursor}
                      contentStyle={tooltipStyle}
                      labelStyle={tooltipLabelStyle}
                      itemStyle={tooltipItemStyle}
                      formatter={(val: number) => [`${Number(val).toFixed(4)}s`, 'Median Time']}
                    />
                    <Bar
                      dataKey="time"
                      name={`N=${singleN} Time`}
                      radius={[5, 5, 0, 0]}
                      maxBarSize={48}
                      isAnimationActive={false}
                    >
                      {singleClientComparisonData.map((entry, idx) => (
                        <Cell key={`t-${idx}`} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                )
              ) : timeChartMode === 'line' ? (
                <LineChart data={byClientData} margin={{ top: 6, right: 10, left: -14, bottom: 0 }}>
                  <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: tickColor, fontSize: 10, fontFamily: 'JetBrains Mono' }}
                  />
                  <YAxis
                    tick={{ fill: tickColor, fontSize: 10, fontFamily: 'JetBrains Mono' }}
                    unit="s"
                  />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    formatter={(val: number, name: string) => [`${Number(val).toFixed(3)}s`, name]}
                  />
                  <Legend wrapperStyle={{ fontSize: '9.5px', fontFamily: 'JetBrains Mono' }} />
                  <Line
                    type="monotone"
                    dataKey="seq_time"
                    name="Seq"
                    stroke={seriesColors.seq}
                    strokeWidth={2.2}
                    dot={{ r: 3 }}
                    isAnimationActive={false}
                  />
                  {workerCounts.includes(2) && (
                    <Line
                      type="monotone"
                      dataKey="p2_time"
                      name="p=2"
                      stroke={seriesColors.p2}
                      strokeWidth={1.8}
                      dot={{ r: 3 }}
                      isAnimationActive={false}
                    />
                  )}
                  {workerCounts.includes(4) && (
                    <Line
                      type="monotone"
                      dataKey="p4_time"
                      name="p=4"
                      stroke={seriesColors.p4}
                      strokeWidth={2.2}
                      dot={{ r: 3 }}
                      isAnimationActive={false}
                    />
                  )}
                  {workerCounts.includes(8) && (
                    <Line
                      type="monotone"
                      dataKey="p8_time"
                      name="p=8"
                      stroke={seriesColors.p8}
                      strokeWidth={2}
                      dot={{ r: 3 }}
                      isAnimationActive={false}
                    />
                  )}
                </LineChart>
              ) : (
                <BarChart data={byClientData} margin={{ top: 6, right: 10, left: -14, bottom: 0 }}>
                  <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: tickColor, fontSize: 10, fontFamily: 'JetBrains Mono' }}
                  />
                  <YAxis
                    tick={{ fill: tickColor, fontSize: 10, fontFamily: 'JetBrains Mono' }}
                    unit="s"
                  />
                  <Tooltip
                    cursor={barCursor}
                    contentStyle={tooltipStyle}
                    formatter={(val: number, name: string) => [`${Number(val).toFixed(3)}s`, name]}
                  />
                  <Legend wrapperStyle={{ fontSize: '9.5px', fontFamily: 'JetBrains Mono' }} />
                  <Bar dataKey="seq_time" name="Seq" fill={seriesColors.seq} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  {workerCounts.includes(2) && (
                    <Bar dataKey="p2_time" name="p=2" fill={seriesColors.p2} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  )}
                  {workerCounts.includes(4) && (
                    <Bar dataKey="p4_time" name="p=4" fill={seriesColors.p4} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  )}
                  {workerCounts.includes(8) && (
                    <Bar dataKey="p8_time" name="p=8" fill={seriesColors.p8} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  )}
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>
        </motion.div>

        {/* CHART 02: Speedup (S) vs. Workers (p) */}
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.16 }}
          className="glass-panel rounded-2xl p-4"
        >
          <div className="mb-2.5">
            <span className="micro-label text-[#9A7218] dark:text-[#F5D67B]">CHART 02</span>
            <h3 className="text-xs font-semibold text-zinc-900 dark:text-white">
              Speedup (S) vs. Workers (p)
            </h3>
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={byWorkerData} margin={{ top: 6, right: 10, left: -14, bottom: 0 }}>
                <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" />
                <XAxis
                  dataKey="label"
                  tick={{ fill: tickColor, fontSize: 10, fontFamily: 'JetBrains Mono' }}
                />
                <YAxis
                  tick={{ fill: tickColor, fontSize: 10, fontFamily: 'JetBrains Mono' }}
                  unit="×"
                />
                <Tooltip
                  contentStyle={tooltipStyle}
                  formatter={(val: number, name: string) => [`${Number(val).toFixed(2)}×`, name]}
                />
                <Legend wrapperStyle={{ fontSize: '9.5px', fontFamily: 'JetBrains Mono' }} />
                <Line
                  type="linear"
                  dataKey="ideal_s"
                  name="Ideal S=p"
                  stroke={seriesColors.ideal}
                  strokeDasharray="5 4"
                  strokeWidth={1.5}
                  dot={false}
                  isAnimationActive={false}
                />
                {clientCounts.map((n, idx) => (
                  <Line
                    key={n}
                    type="monotone"
                    dataKey={`s_n${n}`}
                    name={`N=${n}`}
                    stroke={clientSeriesColors[idx % clientSeriesColors.length]}
                    strokeWidth={2.2}
                    dot={{ r: 3.5 }}
                    isAnimationActive={false}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </motion.div>

        {/* CHART 03: Parallel Efficiency */}
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.16 }}
          className="glass-panel rounded-2xl p-4"
        >
          <div className="mb-2.5">
            <span className="micro-label text-[#9A7218] dark:text-[#F5D67B]">CHART 03</span>
            <h3 className="text-xs font-semibold text-zinc-900 dark:text-white">
              Parallel Efficiency (E = S / p)
            </h3>
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={byWorkerData} margin={{ top: 6, right: 10, left: -14, bottom: 0 }}>
                <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: tickColor, fontSize: 10, fontFamily: 'JetBrains Mono' }}
                />
                <YAxis
                  domain={[0, 110]}
                  tick={{ fill: tickColor, fontSize: 10, fontFamily: 'JetBrains Mono' }}
                  unit="%"
                />
                <Tooltip
                  cursor={barCursor}
                  contentStyle={tooltipStyle}
                  labelStyle={tooltipLabelStyle}
                  itemStyle={isSingleClientRun ? tooltipItemStyle : undefined}
                  formatter={(val: number, name: string) => [`${Number(val).toFixed(1)}%`, name]}
                />
                {!isSingleClientRun && (
                  <Legend wrapperStyle={{ fontSize: '9.5px', fontFamily: 'JetBrains Mono' }} />
                )}
                <ReferenceLine y={100} stroke="#71717A" strokeDasharray="4 4" />
                {isSingleClientRun ? (
                  <Bar
                    dataKey={`e_n${singleN}`}
                    name={`N=${singleN} Efficiency`}
                    radius={[5, 5, 0, 0]}
                    maxBarSize={48}
                    isAnimationActive={false}
                  >
                    {byWorkerData.map((entry, idx) => (
                      <Cell key={`e-${idx}`} fill={String(entry.color)} />
                    ))}
                  </Bar>
                ) : (
                  clientCounts.map((n, idx) => (
                    <Bar
                      key={n}
                      dataKey={`e_n${n}`}
                      name={`N=${n}`}
                      fill={clientSeriesColors[idx % clientSeriesColors.length]}
                      radius={[3, 3, 0, 0]}
                      isAnimationActive={false}
                    />
                  ))
                )}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </motion.div>

        {/* CHART 04: Throughput (req/s) */}
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.16 }}
          className="glass-panel rounded-2xl p-4"
        >
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <div>
              <span className="micro-label text-[#9A7218] dark:text-[#F5D67B]">CHART 04</span>
              <h3 className="text-xs font-semibold text-zinc-900 dark:text-white">
                {isSingleClientRun
                  ? `Throughput by Mode (N=${singleN})`
                  : 'Throughput (req/s) vs. Clients'}
              </h3>
            </div>
            <div className="flex rounded-lg border border-zinc-900/12 bg-[#F4F1EA] p-0.5 dark:border-white/12 dark:bg-[#0a0a0e]">
              <button
                type="button"
                title="Line Chart"
                onClick={() => {
                  soundEngine.playClick();
                  setTpChartMode('line');
                }}
                className={`rounded-md p-1 ${
                  tpChartMode === 'line'
                    ? 'bg-[#C89B2B]/20 text-[#7D5A0E] dark:bg-[#D4AF37]/25 dark:text-[#FAF0C8]'
                    : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                <LineChartIcon className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title="Bar Chart"
                onClick={() => {
                  soundEngine.playClick();
                  setTpChartMode('bar');
                }}
                className={`rounded-md p-1 ${
                  tpChartMode === 'bar'
                    ? 'bg-[#C89B2B]/20 text-[#7D5A0E] dark:bg-[#D4AF37]/25 dark:text-[#FAF0C8]'
                    : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                <BarChart3 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              {isSingleClientRun ? (
                tpChartMode === 'line' ? (
                  <LineChart
                    data={singleClientComparisonData}
                    margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
                  >
                    <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: tickColor, fontSize: 10, fontFamily: 'JetBrains Mono' }}
                    />
                    <YAxis tick={{ fill: tickColor, fontSize: 10, fontFamily: 'JetBrains Mono' }} />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      formatter={(val: number) => [`${Number(val).toFixed(2)} req/s`, 'Throughput']}
                    />
                    <Line
                      type="monotone"
                      dataKey="throughput"
                      name={`N=${singleN} Throughput`}
                      stroke={seriesColors.p8}
                      strokeWidth={2.4}
                      dot={{ r: 4, fill: seriesColors.p8 }}
                      isAnimationActive={false}
                    />
                  </LineChart>
                ) : (
                  <BarChart
                    data={singleClientComparisonData}
                    margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
                  >
                    <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: tickColor, fontSize: 10, fontFamily: 'JetBrains Mono' }}
                    />
                    <YAxis tick={{ fill: tickColor, fontSize: 10, fontFamily: 'JetBrains Mono' }} />
                    <Tooltip
                      cursor={barCursor}
                      contentStyle={tooltipStyle}
                      labelStyle={tooltipLabelStyle}
                      itemStyle={tooltipItemStyle}
                      formatter={(val: number) => [`${Number(val).toFixed(2)} req/s`, 'Throughput']}
                    />
                    <Bar
                      dataKey="throughput"
                      name={`N=${singleN} Throughput`}
                      radius={[5, 5, 0, 0]}
                      maxBarSize={48}
                      isAnimationActive={false}
                    >
                      {singleClientComparisonData.map((entry, idx) => (
                        <Cell key={`tp-${idx}`} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                )
              ) : tpChartMode === 'bar' ? (
                <BarChart data={byClientData} margin={{ top: 6, right: 10, left: -14, bottom: 0 }}>
                  <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: tickColor, fontSize: 10, fontFamily: 'JetBrains Mono' }}
                  />
                  <YAxis tick={{ fill: tickColor, fontSize: 10, fontFamily: 'JetBrains Mono' }} />
                  <Tooltip
                    cursor={barCursor}
                    contentStyle={tooltipStyle}
                    formatter={(val: number, name: string) => [`${Number(val).toFixed(1)} req/s`, name]}
                  />
                  <Legend wrapperStyle={{ fontSize: '9.5px', fontFamily: 'JetBrains Mono' }} />
                  <Bar dataKey="seq_tp" name="Seq" fill={seriesColors.seq} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  {workerCounts.includes(2) && (
                    <Bar dataKey="p2_tp" name="p=2" fill={seriesColors.p2} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  )}
                  {workerCounts.includes(4) && (
                    <Bar dataKey="p4_tp" name="p=4" fill={seriesColors.p4} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  )}
                  {workerCounts.includes(8) && (
                    <Bar dataKey="p8_tp" name="p=8" fill={seriesColors.p8} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  )}
                </BarChart>
              ) : (
                <LineChart data={byClientData} margin={{ top: 6, right: 10, left: -14, bottom: 0 }}>
                  <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: tickColor, fontSize: 10, fontFamily: 'JetBrains Mono' }}
                  />
                  <YAxis tick={{ fill: tickColor, fontSize: 10, fontFamily: 'JetBrains Mono' }} />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    formatter={(val: number, name: string) => [`${Number(val).toFixed(1)} req/s`, name]}
                  />
                  <Legend wrapperStyle={{ fontSize: '9.5px', fontFamily: 'JetBrains Mono' }} />
                  <Line
                    type="monotone"
                    dataKey="seq_tp"
                    name="Seq"
                    stroke={seriesColors.seq}
                    strokeWidth={2}
                    dot={{ r: 3 }}
                    isAnimationActive={false}
                  />
                  {workerCounts.includes(2) && (
                    <Line
                      type="monotone"
                      dataKey="p2_tp"
                      name="p=2"
                      stroke={seriesColors.p2}
                      strokeWidth={1.8}
                      dot={{ r: 3 }}
                      isAnimationActive={false}
                    />
                  )}
                  {workerCounts.includes(4) && (
                    <Line
                      type="monotone"
                      dataKey="p4_tp"
                      name="p=4"
                      stroke={seriesColors.p4}
                      strokeWidth={2.2}
                      dot={{ r: 3 }}
                      isAnimationActive={false}
                    />
                  )}
                  {workerCounts.includes(8) && (
                    <Line
                      type="monotone"
                      dataKey="p8_tp"
                      name="p=8"
                      stroke={seriesColors.p8}
                      strokeWidth={2}
                      dot={{ r: 3 }}
                      isAnimationActive={false}
                    />
                  )}
                </LineChart>
              )}
            </ResponsiveContainer>
          </div>
        </motion.div>
      </div>

      {/* 3 Dynamic Breakdown Cards */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
        <div className="glass-card rounded-2xl p-4">
          <div className="flex items-center gap-2 text-[#BE123C] dark:text-[#FB7185]">
            <AlertTriangle className="h-4 w-4" />
            <span className="font-mono text-[11px] font-semibold uppercase">HoL Blocking</span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
            {insights.holText}
          </p>
        </div>

        <div className="glass-card rounded-2xl p-4">
          <div className="flex items-center gap-2 text-[#8C6510] dark:text-[#F5D67B]">
            <Layers className="h-4 w-4" />
            <span className="font-mono text-[11px] font-semibold uppercase">IPC Overhead</span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
            {insights.ipcText}
          </p>
        </div>

        <div className="glass-card rounded-2xl p-4">
          <div className="flex items-center gap-2 text-zinc-800 dark:text-zinc-200">
            <Cpu className="h-4 w-4 text-[#9A7218] dark:text-[#E5BE52]" />
            <span className="font-mono text-[11px] font-semibold uppercase">Oversubscription</span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
            {insights.oversubText}
          </p>
        </div>
      </div>
    </section>
  );
});
