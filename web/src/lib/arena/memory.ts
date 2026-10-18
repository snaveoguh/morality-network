/**
 * Market-memory index: a brute-force nearest-neighbour store of past market
 * states and what happened next. Every vector is scale-free (ATR- or
 * percent-normalised), so BTC in 2021 and SOL in 2026 share one space.
 *
 * Strict walk-forward: a state is only added once its forward outcome is
 * known, and queries only see states added before them.
 */

export interface MemoryMatch {
  /** mean forward return of the k nearest past states */
  meanForward: number;
  /** fraction of neighbours whose forward return had the same sign as the mean */
  agreement: number;
  k: number;
}

export class MarketMemory {
  readonly dims: number;
  private vecs: Float32Array;
  private labels: Float32Array;
  private size = 0;

  constructor(dims: number, capacity = 1024) {
    this.dims = dims;
    this.vecs = new Float32Array(dims * capacity);
    this.labels = new Float32Array(capacity);
  }

  get count(): number {
    return this.size;
  }

  add(vec: ArrayLike<number>, forwardReturn: number): void {
    if (this.size === this.labels.length) {
      const cap = this.labels.length * 2;
      const v = new Float32Array(this.dims * cap);
      v.set(this.vecs);
      const lab = new Float32Array(cap);
      lab.set(this.labels);
      this.vecs = v;
      this.labels = lab;
    }
    this.vecs.set(vec as ArrayLike<number>, this.size * this.dims);
    this.labels[this.size] = forwardReturn;
    this.size++;
  }

  query(vec: ArrayLike<number>, k: number): MemoryMatch | null {
    if (this.size < k) return null;
    const d = this.dims;
    // keep the k smallest distances in a simple bounded max-heap
    const heapD = new Float64Array(k).fill(Infinity);
    const heapI = new Int32Array(k).fill(-1);
    const vecs = this.vecs;
    for (let j = 0; j < this.size; j++) {
      let dist = 0;
      const off = j * d;
      for (let x = 0; x < d; x++) {
        const diff = vecs[off + x] - vec[x];
        dist += diff * diff;
        if (dist >= heapD[0]) break;
      }
      if (dist < heapD[0]) {
        heapD[0] = dist;
        heapI[0] = j;
        siftDown(heapD, heapI, k);
      }
    }
    let sum = 0;
    for (let m = 0; m < k; m++) sum += this.labels[heapI[m]];
    const mean = sum / k;
    let agree = 0;
    for (let m = 0; m < k; m++) if (Math.sign(this.labels[heapI[m]]) === Math.sign(mean)) agree++;
    return { meanForward: mean, agreement: agree / k, k };
  }
}

function siftDown(d: Float64Array, idx: Int32Array, n: number): void {
  let i = 0;
  for (;;) {
    const l = 2 * i + 1;
    const r = l + 1;
    let m = i;
    if (l < n && d[l] > d[m]) m = l;
    if (r < n && d[r] > d[m]) m = r;
    if (m === i) return;
    const td = d[i]; d[i] = d[m]; d[m] = td;
    const ti = idx[i]; idx[i] = idx[m]; idx[m] = ti;
    i = m;
  }
}
