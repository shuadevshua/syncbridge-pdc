export type TabId = 'overview' | 'lab' | 'inspector' | 'performance' | 'methodology';

export type ThemeMode = 'dark' | 'light';

export type ExecutionEngineMode = 'multicore' | 'demo';

export type WorkloadJob = 'prime_count' | 'matrix_mult' | 'hash_chain';

export type ServerType = 'sequential' | 'parallel';

export type BenchmarkPhase =
  | 'idle'
  | 'starting_server'
  | 'warming_up'
  | 'barrier_sync'
  | 'executing'
  | 'verifying'
  | 'verified'
  | 'error';

export type MethodologyLayerId = 'clients' | 'tcp' | 'master' | 'workers';

export interface HardwareInfo {
  os: string;
  platform_detail?: string;
  python_version: string;
  physical_cores: number;
  logical_cores: number;
  cpu_brand: string;
  ram_gb: number;
  project_root?: string;
  runtime?: 'vercel-python' | 'local-python' | 'browser-workers' | string;
  supports_streaming?: boolean;
}

export interface ServerModeConfig {
  server_type: ServerType;
  workers: number;
}

export interface BenchmarkConfig {
  job: WorkloadJob;
  param_value: number;
  clients: number;
  clients_list?: number[];
  modes: ServerModeConfig[];
  repeats: number;
  host: string;
  base_port: number;
  save_to_csv: boolean;
}

export interface RawBenchmarkRow {
  server_type: ServerType;
  workers: number;
  clients: number;
  run: number;
  total_time: number;
  throughput: number;
  latency_min: number;
  latency_mean: number;
  latency_max: number;
  latency_p95: number;
}

export interface SummaryRow {
  server_type: ServerType;
  workers: number;
  clients: number;
  runs: number;
  T_median: number;
  T_std: number;
  throughput_median: number;
  latency_min: number;
  latency_mean: number;
  latency_max: number;
  latency_p95: number;
  S: number;
  E: number;
  verified_count?: number;
  all_verified?: boolean;
}

export interface ClientTelemetryRow {
  id: string;
  client_id: number;
  job: WorkloadJob;
  server_type: ServerType;
  workers: number;
  latency_ms: number;
  server_time_ms: number;
  attempts: number;
  result_preview: string;
  verified: boolean;
  error?: string | null;
}

export interface LiveRunState {
  running: boolean;
  phase: BenchmarkPhase;
  server_type: ServerType;
  workers: number;
  clients: number;
  port: number;
  config_index: number;
  total_configs: number;
  run_index: number;
  total_runs: number;
  progress: number;
  elapsed_sec: number;
  completed_clients_live: number;
  cpu_per_core: number[];
  error?: string | null;
}

export interface ExecutionLogEntry {
  id: string;
  time: string;
  tag: 'TCP' | 'BARRIER' | 'WORKER' | 'VERIFY' | 'SYSTEM';
  message: string;
}

export interface CorrectnessTestCase {
  name: string;
  suite: string;
  passed: boolean;
  status: string;
}

export interface CorrectnessSuiteReport {
  success: boolean;
  total: number;
  passed: number;
  failed: number;
  duration_sec: number;
  tests: CorrectnessTestCase[];
  raw_output?: string;
}

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  variant: 'info' | 'success' | 'warning' | 'error';
}

export interface WorkloadMeta {
  id: WorkloadJob;
  label: string;
  paramName: string;
  paramLabel: string;
  defaultValue: number;
  quickDemoValue: number;
  min: number;
  max: number;
  description: string;
  seedInfo: string;
}

export const WORKLOAD_CATALOG: Record<WorkloadJob, WorkloadMeta> = {
  prime_count: {
    id: 'prime_count',
    label: 'prime_count',
    paramName: 'n',
    paramLabel: 'Upper Bound (n)',
    defaultValue: 200000,
    quickDemoValue: 100,
    min: 10,
    max: 500000,
    description: 'Counts all primes strictly below n via pure-Python trial division.',
    seedInfo: 'Deterministic exact count',
  },
  matrix_mult: {
    id: 'matrix_mult',
    label: 'matrix_mult',
    paramName: 'size',
    paramLabel: 'Matrix Size (N×N)',
    defaultValue: 150,
    quickDemoValue: 25,
    min: 5,
    max: 300,
    description: 'Pure-Python dense square matrix multiplication with transposed locality.',
    seedInfo: 'Fixed RNG seed = 42',
  },
  hash_chain: {
    id: 'hash_chain',
    label: 'hash_chain',
    paramName: 'rounds',
    paramLabel: 'SHA-256 Rounds',
    defaultValue: 500000,
    quickDemoValue: 2500,
    min: 100,
    max: 2000000,
    description: 'Sequential cryptographic SHA-256 hash chain iteration.',
    seedInfo: 'Seed = "pdc_benchmark_seed"',
  },
};
