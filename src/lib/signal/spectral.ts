// Spectral features of an echo segment.
// Definitions (all within the analysis band [fMin, fMax]):
//   Dominant frequency : frequency of the maximum of the amplitude spectrum (parabolic peak interpolation)
//   -6 dB band         : contiguous region around the dominant peak where |X(f)| >= 0.5·|X|max
//                        (edges linearly interpolated)
//   Center frequency   : (f_low,-6dB + f_high,-6dB) / 2
//   -6 dB bandwidth    : f_high - f_low
//   Spectral centroid  : Σ f·|X(f)|² / Σ |X(f)|²   (power-weighted mean frequency)

import { amplitudeSpectrum, type Spectrum } from './fft';
import type { SpectralFeatures } from '../types';

export function spectralFeatures(spec: Spectrum, fMin: number, fMax: number): SpectralFeatures {
  const { freq, mag } = spec;
  const out: SpectralFeatures = {
    dominantFreq: null,
    centerFreq: null,
    fLow6: null,
    fHigh6: null,
    bandwidth6: null,
    centroid: null,
    bandMin: fMin,
    bandMax: fMax,
    resolution: spec.resolution,
    window: 'hann',
  };
  let i0 = 0;
  while (i0 < freq.length && freq[i0] < fMin) i0++;
  let i1 = freq.length - 1;
  while (i1 > 0 && freq[i1] > fMax) i1--;
  if (i1 - i0 < 2) return out;

  let kMax = i0;
  let num = 0;
  let den = 0;
  for (let k = i0; k <= i1; k++) {
    if (mag[k] > mag[kMax]) kMax = k;
    const p = mag[k] * mag[k];
    num += freq[k] * p;
    den += p;
  }
  if (mag[kMax] <= 0) return out;
  out.centroid = den > 0 ? num / den : null;

  // parabolic interpolation of the peak
  let fPeak = freq[kMax];
  if (kMax > i0 && kMax < i1) {
    const a = mag[kMax - 1];
    const b = mag[kMax];
    const c = mag[kMax + 1];
    const d = a - 2 * b + c;
    if (d !== 0) {
      const delta = (0.5 * (a - c)) / d;
      if (Math.abs(delta) <= 1) fPeak = freq[kMax] + delta * (freq[1] - freq[0]);
    }
  }
  out.dominantFreq = fPeak;

  const half = 0.5 * mag[kMax];
  let lo = kMax;
  while (lo > i0 && mag[lo - 1] >= half) lo--;
  let hi = kMax;
  while (hi < i1 && mag[hi + 1] >= half) hi++;
  const edge = (kIn: number, kOut: number) => {
    const m1 = mag[kIn];
    const m2 = mag[kOut];
    if (m1 === m2) return freq[kIn];
    return freq[kIn] + ((half - m1) * (freq[kOut] - freq[kIn])) / (m2 - m1);
  };
  // only report an edge if the spectrum actually drops below -6 dB inside the band
  out.fLow6 = lo > i0 ? edge(lo, lo - 1) : null;
  out.fHigh6 = hi < i1 ? edge(hi, hi + 1) : null;
  if (out.fLow6 !== null && out.fHigh6 !== null) {
    out.bandwidth6 = out.fHigh6 - out.fLow6;
    out.centerFreq = 0.5 * (out.fLow6 + out.fHigh6);
  }
  return out;
}

/** Spectrum + features of segment x (V) with sample interval dt (s). */
export function analyseSpectrum(x: ArrayLike<number>, dt: number, fMin: number, fMax: number) {
  const spec = amplitudeSpectrum(x, dt);
  return { spec, features: spectralFeatures(spec, fMin, Math.min(fMax, 0.5 / dt)) };
}

/** Resample a spectrum onto a fixed frequency grid (linear interpolation) for averaging/display. */
export function spectrumOnGrid(spec: Spectrum, grid: Float32Array): Float32Array {
  const out = new Float32Array(grid.length);
  const { freq, mag, df } = spec;
  for (let i = 0; i < grid.length; i++) {
    const f = grid[i];
    const k = Math.floor(f / df);
    if (k < 0 || k + 1 >= freq.length) {
      out[i] = NaN;
      continue;
    }
    const r = (f - freq[k]) / df;
    out[i] = mag[k] * (1 - r) + mag[k + 1] * r;
  }
  return out;
}

export function makeFreqGrid(maxHz: number, stepHz: number): Float32Array {
  const n = Math.floor(maxHz / stepHz) + 1;
  const g = new Float32Array(n);
  for (let i = 0; i < n; i++) g[i] = i * stepHz;
  return g;
}
