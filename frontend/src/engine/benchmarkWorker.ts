/// <reference lib="webworker" />
/**
 * benchmarkWorker.ts
 * Real multi-core OS-scheduled Web Worker executing the exact 3 deterministic PDC workloads
 * from common/workloads.py with 4-byte length-prefixed JSON wire framing (common/protocol.py):
 *   1. prime_count(n)                           - exact trial division
 *   2. matrix_mult(size, seed=42)               - exact Python MT19937 PRNG + transposed multiply
 *   3. hash_chain(rounds, "pdc_benchmark_seed") - exact FIPS 180-4 SHA-256 chain
 */

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

// ---------------------------------------------------------------------------
// 4-Byte Length-Prefixed JSON Wire Framing (matches common/protocol.py)
// ---------------------------------------------------------------------------
function encodeWireFrame(payload: unknown): ArrayBuffer {
  const jsonBytes = textEncoder.encode(JSON.stringify(payload));
  const buffer = new ArrayBuffer(4 + jsonBytes.byteLength);
  const view = new DataView(buffer);
  view.setUint32(0, jsonBytes.byteLength, false); // big-endian ">I"
  new Uint8Array(buffer, 4).set(jsonBytes);
  return buffer;
}

function decodeWireFrame(buffer: ArrayBuffer): Record<string, any> {
  if (buffer.byteLength < 4) {
    throw new Error('Incomplete 4-byte length header');
  }
  const view = new DataView(buffer);
  const expectedLen = view.getUint32(0, false);
  const bodyBytes = new Uint8Array(buffer, 4);
  if (bodyBytes.byteLength !== expectedLen) {
    throw new Error(`Frame length mismatch: header=${expectedLen}, body=${bodyBytes.byteLength}`);
  }
  return JSON.parse(textDecoder.decode(bodyBytes)) as Record<string, any>;
}

// ---------------------------------------------------------------------------
// Exact FIPS 180-4 SHA-256 (zero-allocation inner loop for hash_chain)
// ---------------------------------------------------------------------------
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const SHA_W = new Uint32Array(64);

function sha256Block(
  state: Uint32Array,
  block: Uint8Array,
  offset: number
): void {
  const w = SHA_W;
  for (let i = 0; i < 16; i++) {
    const j = offset + (i << 2);
    w[i] =
      ((block[j] << 24) | (block[j + 1] << 16) | (block[j + 2] << 8) | block[j + 3]) >>> 0;
  }
  for (let i = 16; i < 64; i++) {
    const w15 = w[i - 15];
    const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
    const w2 = w[i - 2];
    const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
    w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
  }

  let a = state[0];
  let b = state[1];
  let c = state[2];
  let d = state[3];
  let e = state[4];
  let f = state[5];
  let g = state[6];
  let h = state[7];

  for (let i = 0; i < 64; i++) {
    const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    const ch = (e & f) ^ (~e & g);
    const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
    const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    const maj = (a & b) ^ (a & c) ^ (b & c);
    const temp2 = (S0 + maj) >>> 0;

    h = g;
    g = f;
    f = e;
    e = (d + temp1) >>> 0;
    d = c;
    c = b;
    b = a;
    a = (temp1 + temp2) >>> 0;
  }

  state[0] = (state[0] + a) >>> 0;
  state[1] = (state[1] + b) >>> 0;
  state[2] = (state[2] + c) >>> 0;
  state[3] = (state[3] + d) >>> 0;
  state[4] = (state[4] + e) >>> 0;
  state[5] = (state[5] + f) >>> 0;
  state[6] = (state[6] + g) >>> 0;
  state[7] = (state[7] + h) >>> 0;
}

function sha256Bytes(data: Uint8Array, outState: Uint32Array): void {
  outState[0] = 0x6a09e667;
  outState[1] = 0xbb67ae85;
  outState[2] = 0x3c6ef372;
  outState[3] = 0xa54ff53a;
  outState[4] = 0x510e527f;
  outState[5] = 0x9b05688c;
  outState[6] = 0x1f83d9ab;
  outState[7] = 0x5be0cd19;

  const len = data.length;
  const paddedLen = ((len + 9 + 63) >> 6) << 6;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[len] = 0x80;
  const bitLenHi = Math.floor(len / 0x20000000);
  const bitLenLo = (len << 3) >>> 0;
  const dv = new DataView(padded.buffer);
  dv.setUint32(paddedLen - 8, bitLenHi, false);
  dv.setUint32(paddedLen - 4, bitLenLo, false);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    sha256Block(outState, padded, offset);
  }
}

function stateToHex(state: Uint32Array): string {
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += state[i].toString(16).padStart(8, '0');
  }
  return out;
}

function sha256HexString(input: string): string {
  const state = new Uint32Array(8);
  sha256Bytes(textEncoder.encode(input), state);
  return stateToHex(state);
}

// ---------------------------------------------------------------------------
// Workload 1: prime_count(n) — exact match with common/workloads.py
// ---------------------------------------------------------------------------
function isPrime(k: number): boolean {
  if (k < 2) return false;
  if (k === 2) return true;
  if ((k & 1) === 0) return false;
  for (let d = 3; d * d <= k; d += 2) {
    if (k % d === 0) return false;
  }
  return true;
}

function primeCount(n: number): number {
  if (n <= 2) return 0;
  let count = 1;
  for (let candidate = 3; candidate < n; candidate += 2) {
    if (isPrime(candidate)) count++;
  }
  return count;
}

// ---------------------------------------------------------------------------
// Workload 2: matrix_mult(size, seed=42) — exact Python MT19937 Random(seed)
// ---------------------------------------------------------------------------
class PythonMT19937 {
  private mt = new Uint32Array(624);
  private index = 624;

  constructor(seed: number) {
    const key = seed === 0 ? [0] : [seed >>> 0];
    this.initByArray(key);
  }

  private initGenrand(s: number): void {
    this.mt[0] = s >>> 0;
    for (let i = 1; i < 624; i++) {
      const prev = this.mt[i - 1] ^ (this.mt[i - 1] >>> 30);
      this.mt[i] = (Math.imul(1812433253, prev) + i) >>> 0;
    }
    this.index = 624;
  }

  private initByArray(initKey: number[]): void {
    this.initGenrand(19650218);
    let i = 1;
    let j = 0;
    let k = Math.max(624, initKey.length);
    for (; k > 0; k--) {
      const prev = this.mt[i - 1] ^ (this.mt[i - 1] >>> 30);
      this.mt[i] = ((this.mt[i] ^ Math.imul(prev, 1664525)) + initKey[j] + j) >>> 0;
      i++;
      j++;
      if (i >= 624) {
        this.mt[0] = this.mt[623];
        i = 1;
      }
      if (j >= initKey.length) j = 0;
    }
    for (k = 623; k > 0; k--) {
      const prev = this.mt[i - 1] ^ (this.mt[i - 1] >>> 30);
      this.mt[i] = ((this.mt[i] ^ Math.imul(prev, 1566083941)) - i) >>> 0;
      i++;
      if (i >= 624) {
        this.mt[0] = this.mt[623];
        i = 1;
      }
    }
    this.mt[0] = 0x80000000;
  }

  private nextUint32(): number {
    if (this.index >= 624) {
      for (let kk = 0; kk < 624; kk++) {
        const y = (this.mt[kk] & 0x80000000) | (this.mt[(kk + 1) % 624] & 0x7fffffff);
        this.mt[kk] = (this.mt[(kk + 397) % 624] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0)) >>> 0;
      }
      this.index = 0;
    }
    let y = this.mt[this.index++];
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >>> 18;
    return y >>> 0;
  }

  random(): number {
    const a = this.nextUint32() >>> 5;
    const b = this.nextUint32() >>> 6;
    return (a * 67108864.0 + b) * (1.0 / 9007199254740992.0);
  }
}

function matrixMult(size: number, seed = 42): { preview: string; digest: string } {
  const rng = new PythonMT19937(seed);
  const total = size * size;
  const matA = new Float64Array(total);
  const matBT = new Float64Array(total);

  for (let i = 0; i < total; i++) {
    matA[i] = rng.random();
  }
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      matBT[c * size + r] = rng.random();
    }
  }

  let firstVal = 0;
  let lastVal = 0;
  let totalSum = 0;

  for (let r = 0; r < size; r++) {
    const rowOff = r * size;
    for (let c = 0; c < size; c++) {
      const colOff = c * size;
      let acc = 0;
      for (let k = 0; k < size; k++) {
        acc += matA[rowOff + k] * matBT[colOff + k];
      }
      totalSum += acc;
      if (r === 0 && c === 0) firstVal = acc;
      if (r === size - 1 && c === size - 1) lastVal = acc;
    }
  }

  const sample = `${firstVal.toFixed(6)}:${lastVal.toFixed(6)}`;
  const digest = sha256HexString(sample).slice(0, 10);
  const fullSig = `${size}:${firstVal.toFixed(6)}:${lastVal.toFixed(6)}:${totalSum.toFixed(4)}`;
  return {
    preview: `matrix[${size}x${size}] #${digest}`,
    digest: fullSig,
  };
}

// ---------------------------------------------------------------------------
// Workload 3: hash_chain(rounds, seed="pdc_benchmark_seed") — exact SHA-256
// ---------------------------------------------------------------------------
function hashChain(rounds: number, seed = 'pdc_benchmark_seed'): string {
  const seedBytes = textEncoder.encode(seed);
  if (rounds <= 0) {
    let hex = '';
    for (let i = 0; i < seedBytes.length; i++) {
      hex += seedBytes[i].toString(16).padStart(2, '0');
    }
    return hex;
  }

  const state = new Uint32Array(8);
  sha256Bytes(seedBytes, state);

  // Rounds 1..rounds-1 always hash the 32-byte digest (single 64-byte block with constant padding)
  const block = new Uint8Array(64);
  block[32] = 0x80;
  block[62] = 0x01; // 256 bits = 0x0100
  block[63] = 0x00;

  for (let r = 1; r < rounds; r++) {
    for (let i = 0; i < 8; i++) {
      const v = state[i];
      const o = i << 2;
      block[o] = (v >>> 24) & 0xff;
      block[o + 1] = (v >>> 16) & 0xff;
      block[o + 2] = (v >>> 8) & 0xff;
      block[o + 3] = v & 0xff;
    }
    state[0] = 0x6a09e667;
    state[1] = 0xbb67ae85;
    state[2] = 0x3c6ef372;
    state[3] = 0xa54ff53a;
    state[4] = 0x510e527f;
    state[5] = 0x9b05688c;
    state[6] = 0x1f83d9ab;
    state[7] = 0x5be0cd19;
    sha256Block(state, block, 0);
  }

  return stateToHex(state);
}

// ---------------------------------------------------------------------------
// Job Dispatcher & Worker Message Handler
// ---------------------------------------------------------------------------
function dispatchRequest(req: Record<string, any>): {
  status: 'ok' | 'error';
  result_preview?: string;
  digest?: string;
  error?: string;
} {
  if (!req || typeof req.job !== 'string' || !req.job.trim()) {
    return { status: 'error', error: "Missing required 'job' field in request" };
  }

  const job = req.job.toLowerCase().trim();
  const params = req.params ?? {};

  if (job === 'prime_count' || job === 'prime' || job === 'primes') {
    const n = typeof params === 'number' ? params : Number(params.n ?? 200000);
    const count = primeCount(n);
    return { status: 'ok', result_preview: String(count), digest: String(count) };
  }

  if (job === 'matrix_mult' || job === 'matrix') {
    const size = typeof params === 'number' ? params : Number(params.size ?? 150);
    const seed = typeof params === 'object' && params.seed !== undefined ? Number(params.seed) : 42;
    const res = matrixMult(size, seed);
    return { status: 'ok', result_preview: res.preview, digest: res.digest };
  }

  if (job === 'hash_chain' || job === 'hash') {
    const rounds = typeof params === 'number' ? params : Number(params.rounds ?? 500000);
    const seed =
      typeof params === 'object' && typeof params.seed === 'string'
        ? params.seed
        : 'pdc_benchmark_seed';
    const fullHex = hashChain(rounds, seed);
    const preview = fullHex.length > 24 ? `${fullHex.slice(0, 14)}…${fullHex.slice(-8)}` : fullHex;
    return { status: 'ok', result_preview: preview, digest: fullHex };
  }

  return { status: 'error', error: `Unknown job '${req.job}'` };
}

self.onmessage = (evt: MessageEvent) => {
  const msg = evt.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'ping') {
    self.postMessage({ type: 'ready', workerId: msg.workerId });
    return;
  }

  if (msg.type === 'frame' && msg.frame instanceof ArrayBuffer) {
    const t0 = performance.now();
    try {
      const req = decodeWireFrame(msg.frame);
      const outcome = dispatchRequest(req);
      const computeMs = performance.now() - t0;
      const responseFrame = encodeWireFrame({
        ...outcome,
        compute_ms: Number(computeMs.toFixed(3)),
      });
      self.postMessage(
        {
          type: 'frame_result',
          taskId: msg.taskId,
          workerId: msg.workerId,
          frame: responseFrame,
        },
        [responseFrame]
      );
    } catch (err) {
      const computeMs = performance.now() - t0;
      const responseFrame = encodeWireFrame({
        status: 'error',
        error: err instanceof Error ? err.message : 'Worker execution error',
        compute_ms: Number(computeMs.toFixed(3)),
      });
      self.postMessage(
        {
          type: 'frame_result',
          taskId: msg.taskId,
          workerId: msg.workerId,
          frame: responseFrame,
        },
        [responseFrame]
      );
    }
  }
};
