/**
 * Whole-series indicators for the arena. Each output index i depends only on
 * inputs at indices <= i, so agents can read them at bar i with no lookahead.
 */

export function emaSeries(x: ArrayLike<number>, period: number): Float64Array {
  const out = new Float64Array(x.length);
  if (x.length === 0) return out;
  const k = 2 / (period + 1);
  out[0] = x[0];
  for (let i = 1; i < x.length; i++) out[i] = x[i] * k + out[i - 1] * (1 - k);
  return out;
}

export function smaSeries(x: ArrayLike<number>, period: number): Float64Array {
  const out = new Float64Array(x.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < x.length; i++) {
    sum += x[i];
    if (i >= period) sum -= x[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

/** Wilder RSI. */
export function rsiSeries(c: ArrayLike<number>, period = 14): Float64Array {
  const out = new Float64Array(c.length).fill(50);
  let gain = 0;
  let loss = 0;
  for (let i = 1; i < c.length; i++) {
    const d = c[i] - c[i - 1];
    const g = d > 0 ? d : 0;
    const l = d < 0 ? -d : 0;
    if (i <= period) {
      gain += g / period;
      loss += l / period;
      if (i < period) continue;
    } else {
      gain = (gain * (period - 1) + g) / period;
      loss = (loss * (period - 1) + l) / period;
    }
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

/** Wilder ATR. */
export function atrSeries(h: ArrayLike<number>, l: ArrayLike<number>, c: ArrayLike<number>, period = 14): Float64Array {
  const out = new Float64Array(c.length);
  let atr = 0;
  for (let i = 0; i < c.length; i++) {
    const tr = i === 0 ? h[i] - l[i] : Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
    atr = i < period ? (atr * i + tr) / (i + 1) : (atr * (period - 1) + tr) / period;
    out[i] = atr;
  }
  return out;
}

/** Rolling max over the `period` bars ending at i (inclusive). */
export function rollingMax(x: ArrayLike<number>, period: number): Float64Array {
  const out = new Float64Array(x.length);
  const dq: number[] = [];
  for (let i = 0; i < x.length; i++) {
    while (dq.length && x[dq[dq.length - 1]] <= x[i]) dq.pop();
    dq.push(i);
    if (dq[0] <= i - period) dq.shift();
    out[i] = x[dq[0]];
  }
  return out;
}

export function rollingMin(x: ArrayLike<number>, period: number): Float64Array {
  const out = new Float64Array(x.length);
  const dq: number[] = [];
  for (let i = 0; i < x.length; i++) {
    while (dq.length && x[dq[dq.length - 1]] >= x[i]) dq.pop();
    dq.push(i);
    if (dq[0] <= i - period) dq.shift();
    out[i] = x[dq[0]];
  }
  return out;
}

/** Rolling standard deviation (population). */
export function rollingStd(x: ArrayLike<number>, period: number): Float64Array {
  const out = new Float64Array(x.length).fill(NaN);
  let s = 0;
  let s2 = 0;
  for (let i = 0; i < x.length; i++) {
    s += x[i];
    s2 += x[i] * x[i];
    if (i >= period) {
      s -= x[i - period];
      s2 -= x[i - period] * x[i - period];
    }
    if (i >= period - 1) out[i] = Math.sqrt(Math.max(0, s2 / period - (s / period) ** 2));
  }
  return out;
}
