// Normalised cross-correlation between a reference waveform and a signal.
// The reference is defined on its own uniform grid (start time tRef0, interval dtRef).
// For every lag L (in steps of dtRef within ±maxLag) the signal is sampled at tRef + L·dtRef by
// linear interpolation and the Pearson correlation coefficient with the reference is computed.
// The best integer lag is refined by parabolic interpolation of the coefficient.
// shift > 0  ⇒ the signal occurs later than the reference.

import { interp } from './fft';

export interface XcorrResult {
  shift: number; // s
  coef: number; // Pearson r at best lag (−1..1)
  lagSteps: number;
}

export function pearsonArrays(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = a.length;
  let sa = 0;
  let sb = 0;
  let k = 0;
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(a[i]) && Number.isFinite(b[i])) {
      sa += a[i];
      sb += b[i];
      k++;
    }
  }
  if (k < 3) return NaN;
  const ma = sa / k;
  const mb = sb / k;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(a[i]) || !Number.isFinite(b[i])) continue;
    const x = a[i] - ma;
    const y = b[i] - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : NaN;
}

export function crossCorrelate(
  ref: ArrayLike<number>,
  tRef0: number,
  dtRef: number,
  t: ArrayLike<number>,
  x: ArrayLike<number>,
  maxLag: number,
): XcorrResult | null {
  const n = ref.length;
  if (n < 8) return null;
  const M = Math.max(1, Math.round(maxLag / dtRef));
  const coefs = new Float64Array(2 * M + 1);
  const seg = new Float64Array(n);
  const nt = t.length;
  const t0 = t[0];
  const dtSig = nt > 1 ? (t[nt - 1] - t[0]) / (nt - 1) : 1;
  // Fast path for (nearly) uniform sampling: guess the index, verify the bracket, else binary search.
  const sample = (tq: number): number => {
    const k = Math.floor((tq - t0) / dtSig);
    if (k >= 0 && k + 1 < nt && t[k] <= tq && tq <= t[k + 1]) {
      const d = t[k + 1] - t[k];
      return d === 0 ? x[k] : x[k] + ((x[k + 1] - x[k]) * (tq - t[k])) / d;
    }
    return interp(t, x, tq);
  };
  for (let L = -M; L <= M; L++) {
    for (let i = 0; i < n; i++) seg[i] = sample(tRef0 + (i + L) * dtRef);
    coefs[L + M] = pearsonArrays(ref, seg);
  }
  let best = -1;
  for (let j = 0; j < coefs.length; j++) if (Number.isFinite(coefs[j]) && (best < 0 || coefs[j] > coefs[best])) best = j;
  if (best < 0) return null;
  let frac = 0;
  let coef = coefs[best];
  if (best > 0 && best < coefs.length - 1 && Number.isFinite(coefs[best - 1]) && Number.isFinite(coefs[best + 1])) {
    const a = coefs[best - 1];
    const b = coefs[best];
    const c = coefs[best + 1];
    const d = a - 2 * b + c;
    if (d < 0) {
      frac = (0.5 * (a - c)) / d;
      if (Math.abs(frac) > 1) frac = 0;
      coef = b - 0.25 * (a - c) * frac;
    }
  }
  const lag = best - M + frac;
  return { shift: lag * dtRef, coef: Math.min(1, coef), lagSteps: lag };
}
