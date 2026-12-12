// Radix-2 FFT, Hilbert envelope and windowed amplitude spectrum.

export function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

/** In-place iterative radix-2 complex FFT. `inverse` computes the unscaled inverse (caller divides by N). */
export function fftInPlace(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  if (n !== im.length || (n & (n - 1)) !== 0) throw new Error('FFT length must be a power of two');
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i];
      re[i] = re[j];
      re[j] = t;
      t = im[i];
      im[i] = im[j];
      im[j] = t;
    }
  }
  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (sign * 2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k;
        const b = a + half;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

/**
 * Envelope |analytic signal| via FFT-based Hilbert transform.
 * The input is zero-padded to a power of two; the padding is discarded.
 */
export function hilbertEnvelope(x: ArrayLike<number>): Float64Array {
  const n = x.length;
  const N = nextPow2(n);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let i = 0; i < n; i++) re[i] = x[i];
  fftInPlace(re, im);
  // analytic signal: keep DC and Nyquist, double positive frequencies, zero negative ones
  for (let k = 1; k < N / 2; k++) {
    re[k] *= 2;
    im[k] *= 2;
  }
  for (let k = N / 2 + 1; k < N; k++) {
    re[k] = 0;
    im[k] = 0;
  }
  fftInPlace(re, im, true);
  const env = new Float64Array(n);
  for (let i = 0; i < n; i++) env[i] = Math.hypot(re[i], im[i]) / N;
  return env;
}

/** Centered moving average (window w samples, shrinks at the edges). */
export function movingAverage(x: ArrayLike<number>, w: number): Float64Array {
  const n = x.length;
  const out = new Float64Array(n);
  if (w <= 1) {
    for (let i = 0; i < n; i++) out[i] = x[i];
    return out;
  }
  const cs = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) cs[i + 1] = cs[i] + x[i];
  const h = Math.floor(w / 2);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - h);
    const b = Math.min(n, i - h + w);
    out[i] = (cs[b] - cs[a]) / (b - a);
  }
  return out;
}

/** Centered moving RMS. */
export function movingRms(x: ArrayLike<number>, w: number): Float64Array {
  const sq = new Float64Array(x.length);
  for (let i = 0; i < x.length; i++) sq[i] = x[i] * x[i];
  const m = movingAverage(sq, w);
  for (let i = 0; i < m.length; i++) m[i] = Math.sqrt(m[i]);
  return m;
}

export function hann(n: number): Float64Array {
  const w = new Float64Array(n);
  if (n === 1) {
    w[0] = 1;
    return w;
  }
  for (let i = 0; i < n; i++) w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
  return w;
}

export interface Spectrum {
  freq: Float64Array; // Hz, 0 .. fs/2
  mag: Float64Array; // single-sided amplitude (V), corrected for window coherent gain
  df: number;
  resolution: number; // 1 / window duration (Hz)
}

/**
 * Single-sided amplitude spectrum of a segment sampled at interval dt (s), Hann window,
 * zero-padded to at least `minN` points (padding interpolates, it does not add resolution).
 */
export function amplitudeSpectrum(x: ArrayLike<number>, dt: number, minN = 4096): Spectrum {
  const n = x.length;
  const N = Math.max(nextPow2(minN), nextPow2(4 * n));
  const w = hann(n);
  let wsum = 0;
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let i = 0; i < n; i++) {
    re[i] = x[i] * w[i];
    wsum += w[i];
  }
  fftInPlace(re, im);
  const half = N / 2 + 1;
  const freq = new Float64Array(half);
  const mag = new Float64Array(half);
  const df = 1 / (N * dt);
  for (let k = 0; k < half; k++) {
    freq[k] = k * df;
    const a = Math.hypot(re[k], im[k]) / (wsum || 1);
    mag[k] = k === 0 || k === N / 2 ? a : 2 * a;
  }
  return { freq, mag, df, resolution: 1 / (n * dt) };
}

/** Linear interpolation of y(x) at xi (x ascending). NaN outside [x0, xn]. */
export function interp(x: ArrayLike<number>, y: ArrayLike<number>, xi: number): number {
  const n = x.length;
  if (n === 0 || xi < x[0] || xi > x[n - 1]) return NaN;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (x[mid] <= xi) lo = mid;
    else hi = mid;
  }
  const dx = x[hi] - x[lo];
  if (dx === 0) return y[lo];
  return y[lo] + ((y[hi] - y[lo]) * (xi - x[lo])) / dx;
}

/** Index of the first element >= v in a sorted array. */
export function lowerBound(a: ArrayLike<number>, v: number): number {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
