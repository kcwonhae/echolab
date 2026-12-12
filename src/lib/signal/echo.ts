// First-echo detection and per-window feature extraction.
//
// Pipeline for one measurement (all times in s, voltages in V):
//  1. Transmit reference t0  : first crossing of CH1 through baseline + frac·(pulse height), linearly interpolated.
//  2. Noise window           : [record start, t0 − guard] (pre-trigger) unless overridden.
//     baseline = mean(CH2 in noise window) (= DC offset), noise RMS = sample SD in that window.
//  3. Detection signal xd    = CH2 − movingAverage(CH2, detectHighpass)  (removes the slow baseline drift that
//                              follows the main bang; used ONLY for detection/envelope, never for amplitudes).
//     Envelope = |Hilbert(xd)| smoothed by a short moving average. σd = SD of xd in the noise window.
//  4. Blanking               : main-bang ringing ends when the moving RMS of xd stays below
//                              ringingFactor·σd for ringingHold; never earlier than t0 + minBlanking.
//  5. Detection              : first stretch after blanking (or inside the search window) where the envelope
//                              exceeds σd·10^(detectSnrDb/20) for ≥ minEchoDuration (gaps < clusterGap merged).
//                              If nothing qualifies the result is "No Reliable Echo" — noise is never promoted to an echo.
//  6. Window                 : expand from the detected stretch until the envelope drops below
//                              max(boundaryFrac·envelope peak, 3·σd)  (or fixed width around the arrival).
//  7. Features               : computed on the RAW CH2 samples. Baseline per window = mean of CH2 in a short
//                              segment just before the window (local, default) or the pre-trigger mean.
//                              x = CH2 − baseline → Vpp, RMS, energy, SNR, times, TOF variants, spectrum.

import { hilbertEnvelope, lowerBound, movingAverage, movingRms } from './fft';
import { analyseSpectrum } from './spectral';
import type { AnalysisSettings, QualityCheck, Range, SpectralFeatures, WindowFeatures } from '../types';
import { median } from '../io/signal';

export interface TransmitRef {
  t0: number | null;
  reason: string;
  baseline: number;
  amplitude: number;
  polarity: 1 | -1;
}

export function detectTransmit(t: Float64Array, tx: Float64Array | null, frac: number): TransmitRef {
  if (!tx) return { t0: null, reason: 'no CH1 column', baseline: NaN, amplitude: NaN, polarity: 1 };
  const finite = Array.from(tx).filter(Number.isFinite);
  if (finite.length < 16) return { t0: null, reason: 'CH1 has no valid samples', baseline: NaN, amplitude: NaN, polarity: 1 };
  const base = median(finite);
  const mad = median(finite.map((v) => Math.abs(v - base))) * 1.4826;
  let max = -Infinity;
  let min = Infinity;
  for (const v of finite) {
    if (v > max) max = v;
    if (v < min) min = v;
  }
  const polarity: 1 | -1 = max - base >= base - min ? 1 : -1;
  const amp = polarity === 1 ? max - base : base - min;
  const noise = Math.max(mad, 1e-12);
  if (!(amp > 10 * noise)) {
    return { t0: null, reason: `CH1 pulse not distinguishable from noise (height ${amp.toExponential(2)} V ≤ 10σ)`, baseline: base, amplitude: amp, polarity };
  }
  const thr = frac * amp;
  for (let i = 0; i < tx.length; i++) {
    const v = polarity * (tx[i] - base);
    if (!(v >= thr)) continue;
    if (i === 0) return { t0: t[0], reason: 'CH1 above threshold at record start (t0 = first sample)', baseline: base, amplitude: amp, polarity };
    const vp = polarity * (tx[i - 1] - base);
    if (!Number.isFinite(vp)) return { t0: t[i], reason: 'crossing next to a missing sample', baseline: base, amplitude: amp, polarity };
    const r = (thr - vp) / (v - vp);
    return { t0: t[i - 1] + r * (t[i] - t[i - 1]), reason: `CH1 ${polarity === 1 ? 'rising' : 'falling'} edge at ${(frac * 100).toFixed(0)} % of pulse height`, baseline: base, amplitude: amp, polarity };
  }
  return { t0: null, reason: 'CH1 threshold crossing not found', baseline: base, amplitude: amp, polarity };
}

export interface NoiseStats {
  window: Range;
  mean: number;
  median: number;
  rms: number; // sample SD around the mean
  n: number;
}

export function noiseStats(t: Float64Array, y: Float64Array, w: Range): NoiseStats | null {
  const i0 = lowerBound(t, w[0]);
  const i1 = lowerBound(t, w[1]);
  const n = i1 - i0;
  if (n < 20) return null;
  let s = 0;
  for (let i = i0; i < i1; i++) s += y[i];
  const mean = s / n;
  let ss = 0;
  for (let i = i0; i < i1; i++) ss += (y[i] - mean) ** 2;
  return { window: [t[i0], t[i1 - 1]], mean, median: median(y.subarray(i0, i1)), rms: Math.sqrt(ss / (n - 1)), n };
}

export function autoNoiseWindow(t: Float64Array, t0: number | null, guard: number): Range {
  if (t0 !== null) {
    const end = t0 - guard;
    const n = lowerBound(t, end);
    if (n >= 200) return [t[0], end];
  }
  // no usable pre-trigger region: first 10 % of the record
  return [t[0], t[Math.max(1, Math.floor(t.length * 0.1)) - 1]];
}

export interface EchoCluster {
  iStart: number;
  iEnd: number; // inclusive
  iFirst: number; // first sample above detection threshold
  iEnvPeak: number;
  envPeak: number;
}

/** Search [i0, i1) for the first sustained envelope cluster above `thr`. */
export function findEchoCluster(
  env: Float64Array,
  i0: number,
  i1: number,
  thr: number,
  minDurSamples: number,
  gapSamples: number,
  boundary: (envPeak: number) => number,
): EchoCluster | null {
  let i = i0;
  while (i < i1) {
    while (i < i1 && !(env[i] >= thr)) i++;
    if (i >= i1) return null;
    const first = i;
    let last = i;
    let above = 0;
    let j = i;
    while (j < i1 && j - last <= gapSamples) {
      if (env[j] >= thr) {
        last = j;
        above++;
      }
      j++;
    }
    if (above >= minDurSamples) {
      let iPeak = first;
      for (let k = first; k <= last; k++) if (env[k] > env[iPeak]) iPeak = k;
      const level = boundary(env[iPeak]);
      let s = first;
      while (s > i0 && env[s - 1] >= level) s--;
      let e = last;
      while (e < i1 - 1 && env[e + 1] >= level) e++;
      return { iStart: s, iEnd: e, iFirst: first, iEnvPeak: iPeak, envPeak: env[iPeak] };
    }
    i = last + 1;
  }
  return null;
}

export interface FeatureContext {
  t: Float64Array;
  y: Float64Array; // raw CH2 (V)
  env: Float64Array; // detection envelope (from drift-removed signal)
  dt: number;
  t0: number | null;
  globalBaseline: number; // noise-window mean (DC offset)
  noiseRms: number; // SD of raw CH2 in the noise window
  noiseDet: number; // SD of detection signal in the noise window
  blankingEnd: number | null;
  settings: AnalysisSettings;
  clip: { hi: number | null; lo: number | null };
}

/** Baseline for one window: mean of CH2 in [start − gap − len, start − gap] (local), else the noise-window mean. */
export function windowBaseline(ctx: FeatureContext, start: number): { value: number; source: 'local' | 'pre-trigger'; range: Range | null } {
  const s = ctx.settings;
  if (s.baselineMode === 'local') {
    const b = start - s.localBaselineGapUs * 1e-6;
    let a = b - s.localBaselineUs * 1e-6;
    if (ctx.blankingEnd !== null && ctx.t0 !== null && a < ctx.blankingEnd && b > ctx.t0) a = ctx.blankingEnd;
    const i0 = lowerBound(ctx.t, a);
    const i1 = lowerBound(ctx.t, b);
    if (i1 - i0 >= 20) {
      let sum = 0;
      for (let i = i0; i < i1; i++) sum += ctx.y[i];
      return { value: sum / (i1 - i0), source: 'local', range: [ctx.t[i0], ctx.t[i1 - 1]] };
    }
  }
  return { value: ctx.globalBaseline, source: 'pre-trigger', range: null };
}

export function computeWindowFeatures(ctx: FeatureContext, range: Range, source: WindowFeatures['source']): WindowFeatures | null {
  const { t, y, env, dt, t0, noiseRms, settings } = ctx;
  const i0 = Math.max(0, lowerBound(t, range[0]));
  const i1 = Math.min(t.length, lowerBound(t, range[1]) + (t[lowerBound(t, range[1])] === range[1] ? 1 : 0)) - 1;
  if (i1 - i0 < 3) return null;
  const bl = windowBaseline(ctx, t[i0]);
  const x = new Float64Array(i1 - i0 + 1);
  for (let i = i0; i <= i1; i++) x[i - i0] = y[i] - bl.value;
  let iMax = i0;
  let iMin = i0;
  let iAbs = i0;
  let iEnv = i0;
  let sum = 0;
  let sumSq = 0;
  let sumX2 = 0;
  let tx2 = 0;
  let energy = 0;
  let clipped = false;
  for (let i = i0; i <= i1; i++) {
    const xi = x[i - i0];
    if (y[i] > y[iMax]) iMax = i;
    if (y[i] < y[iMin]) iMin = i;
    if (Math.abs(xi) > Math.abs(x[iAbs - i0])) iAbs = i;
    if (env[i] > env[iEnv]) iEnv = i;
    sum += y[i];
    sumSq += y[i] * y[i];
    sumX2 += xi * xi;
    tx2 += t[i] * xi * xi;
    if (i > i0) energy += 0.5 * (xi * xi + x[i - 1 - i0] * x[i - 1 - i0]) * (t[i] - t[i - 1]);
    if ((ctx.clip.hi !== null && y[i] === ctx.clip.hi) || (ctx.clip.lo !== null && y[i] === ctx.clip.lo)) clipped = true;
  }
  const n = i1 - i0 + 1;
  const mean = sum / n;
  const sd = n > 1 ? Math.sqrt(Math.max(0, (sumSq - n * mean * mean) / (n - 1))) : 0;
  const rms = Math.sqrt(sumX2 / n);
  const peakAmp = Math.abs(x[iAbs - i0]);
  const envPeak = env[iEnv];
  const snrDb = noiseRms > 0 && rms > 0 ? 20 * Math.log10(rms / noiseRms) : null;

  // threshold-based arrival on the rectified, baseline-corrected signal
  const thrA = Math.max(settings.arrivalFrac * peakAmp, settings.arrivalMinSigma * noiseRms);
  let arrival: number | null = null;
  for (let i = i0; i <= iAbs; i++) {
    const a = Math.abs(x[i - i0]);
    if (a >= thrA) {
      if (i === i0) arrival = t[i];
      else {
        const p = Math.abs(x[i - 1 - i0]);
        arrival = t[i - 1] + ((thrA - p) / (a - p)) * (t[i] - t[i - 1]);
      }
      break;
    }
  }

  // envelope FWHM (-6 dB pulse width)
  const half = 0.5 * envPeak;
  let l = iEnv;
  while (l > i0 && env[l - 1] >= half) l--;
  let r = iEnv;
  while (r < i1 && env[r + 1] >= half) r++;
  let pulseWidth: number | null = null;
  if (l > i0 && r < i1) {
    const tl = t[l - 1] + ((half - env[l - 1]) / (env[l] - env[l - 1])) * (t[l] - t[l - 1]);
    const tr = t[r] + ((half - env[r]) / (env[r + 1] - env[r])) * (t[r + 1] - t[r]);
    pulseWidth = tr - tl;
  }

  let spectral: SpectralFeatures | null = null;
  try {
    spectral = analyseSpectrum(x, dt, settings.fftMinMHz * 1e6, settings.fftMaxMHz * 1e6).features;
  } catch {
    spectral = null;
  }

  const detectThr = ctx.noiseDet * 10 ** (settings.detectSnrDb / 20);
  const tof = (v: number | null) => (t0 !== null && v !== null ? v - t0 : null);
  const f: WindowFeatures = {
    start: t[i0],
    end: t[i1],
    source,
    reliable: ctx.noiseDet > 0 && envPeak >= detectThr,
    baseline: bl.value,
    baselineSource: bl.source,
    baselineRange: bl.range,
    vmax: y[iMax],
    vmin: y[iMin],
    vmaxCorr: y[iMax] - bl.value,
    vminCorr: y[iMin] - bl.value,
    vpp: y[iMax] - y[iMin],
    peakAmp,
    rms,
    mean,
    sd,
    energy,
    snrDb,
    vmaxTime: t[iMax],
    vminTime: t[iMin],
    absPeakTime: t[iAbs],
    envPeakTime: t[iEnv],
    envPeak,
    arrivalTime: arrival,
    energyCentroidTime: sumX2 > 0 ? tx2 / sumX2 : t[iEnv],
    pulseWidth,
    tofThreshold: tof(arrival),
    tofEnvelopePeak: tof(t[iEnv]),
    tofAbsolutePeak: tof(t[iAbs]),
    tofXcorr: null,
    xcorrShift: null,
    xcorrCoef: null,
    tof: null,
    clipped,
    spectral,
    samples: n,
  };
  f.tof = selectTof(f, settings.tofMethod);
  return f;
}

export function selectTof(f: WindowFeatures, method: AnalysisSettings['tofMethod']): number | null {
  switch (method) {
    case 'threshold':
      return f.tofThreshold;
    case 'envelope-peak':
      return f.tofEnvelopePeak;
    case 'absolute-peak':
      return f.tofAbsolutePeak;
    case 'xcorr':
      return f.tofXcorr;
  }
}

// ---------------------------------------------------------------- per-measurement analysis

export interface MeasurementInputs {
  t: Float64Array;
  tx: Float64Array | null;
  rx: Float64Array;
  dt: number;
  settings: AnalysisSettings;
  firstSearch?: Range;
  secondSearch?: Range;
  noise?: Range;
  manualWindow?: { range: Range; source: 'folder-common' | 'file-manual' };
  extraWindows?: { id: string; range: Range }[];
  clip: { hi: number | null; lo: number | null };
}

export interface MeasurementCore {
  t0: number | null;
  t0Reason: string;
  noise: NoiseStats | null;
  blankingEnd: number | null;
  first: WindowFeatures | null;
  firstReason: string;
  second: WindowFeatures | null;
  secondReason: string;
  extra: Record<string, WindowFeatures>;
  /** CH2 minus the baseline of the first window (display / group averaging) */
  x: Float64Array;
  /** drift-removed detection signal and its envelope */
  xd: Float64Array;
  env: Float64Array;
  noiseDet: number;
  quality: QualityCheck[];
}

export function analyseMeasurement(inp: MeasurementInputs): MeasurementCore {
  const { t, rx, dt, settings: s } = inp;
  const quality: QualityCheck[] = [];
  const us = 1e-6;
  const tr = detectTransmit(t, inp.tx, s.txThresholdFrac);
  quality.push({ id: 'transmit', level: tr.t0 === null ? 'warn' : 'ok', message: tr.t0 === null ? `Transmit reference not found: ${tr.reason} — TOF = N/A` : `t0 = ${(tr.t0 / us).toFixed(4)} µs (${tr.reason})` });

  const nw = inp.noise ?? autoNoiseWindow(t, tr.t0, s.noiseGuardUs * us);
  const noise = noiseStats(t, rx, nw);
  const globalBaseline = noise?.mean ?? median(rx);
  // detection signal: drift removed
  const hpN = Math.round((s.detectHighpassUs * us) / dt);
  const xd = new Float64Array(rx.length);
  if (hpN >= 3) {
    const ma = movingAverage(rx, hpN);
    for (let i = 0; i < rx.length; i++) xd[i] = rx[i] - ma[i];
  } else for (let i = 0; i < rx.length; i++) xd[i] = rx[i] - globalBaseline;
  const noiseRms = noise?.rms ?? NaN;
  const noiseDet = noiseStats(t, xd, nw)?.rms ?? NaN;
  const env = new Float64Array(rx.length); // filled after blanking is known

  const ctx: FeatureContext = { t, y: rx, env, dt, t0: tr.t0, globalBaseline, noiseRms, noiseDet, blankingEnd: null, settings: s, clip: inp.clip };
  const out: MeasurementCore = { t0: tr.t0, t0Reason: tr.reason, noise, blankingEnd: null, first: null, firstReason: '', second: null, secondReason: '', extra: {}, x: xd, xd, env, noiseDet, quality };

  if (!noise || !(noiseDet > 0)) {
    out.firstReason = 'Noise window has too few samples or zero variance — cannot assess echo reliability';
    quality.push({ id: 'echo', level: 'warn', message: out.firstReason });
  }

  // ---- blanking (main bang + ringing)
  let blankingIdx = 0;
  if (tr.t0 !== null && noiseDet > 0) {
    const mr = movingRms(xd, Math.max(3, Math.round((s.ringingRmsWindowUs * us) / dt)));
    const thr = s.ringingFactor * noiseDet;
    const hold = Math.max(1, Math.round((s.ringingHoldUs * us) / dt));
    const minIdx = lowerBound(t, tr.t0 + s.minBlankingUs * us);
    let i = lowerBound(t, tr.t0);
    let run = 0;
    let quietStart = -1;
    for (; i < t.length; i++) {
      if (mr[i] < thr) {
        if (run === 0) quietStart = i;
        run++;
        if (run >= hold) break;
      } else run = 0;
    }
    blankingIdx = run >= hold ? Math.max(quietStart, minIdx) : t.length;
    out.blankingEnd = blankingIdx < t.length ? t[blankingIdx] : null;
    ctx.blankingEnd = out.blankingEnd;
  }

  // Envelope. The Hilbert transform is non-local (kernel ~1/t): a volt-level main bang leaks tens of mV into the
  // envelope several µs later. The main bang is therefore gated out (zeroed up to the blanking end, short cosine
  // taper) before the transform.
  const xg = Float64Array.from(xd);
  if (blankingIdx > 0) {
    const taper = Math.max(1, Math.round((0.2 * us) / dt));
    for (let i = 0; i < Math.min(blankingIdx, xg.length); i++) xg[i] = 0;
    for (let k = 0; k < taper && blankingIdx + k < xg.length; k++) xg[blankingIdx + k] *= 0.5 * (1 - Math.cos((Math.PI * k) / taper));
  }
  env.set(movingAverage(hilbertEnvelope(xg), Math.max(1, Math.round((s.envelopeSmoothingUs * us) / dt))));

  const detectThr = noiseDet * 10 ** (s.detectSnrDb / 20);
  const minDur = Math.max(1, Math.round((s.minEchoDurationUs * us) / dt));
  const gap = Math.max(1, Math.round((s.clusterGapUs * us) / dt));
  const boundary = (peak: number) => Math.max(s.boundaryFrac * peak, 3 * noiseDet);

  const windowFromCluster = (c: EchoCluster): Range => {
    if (s.windowMode === 'fixed') {
      const pre = s.fixedPreUs * us;
      const probe = computeWindowFeatures(ctx, [t[c.iStart], t[c.iEnd]], 'auto');
      const a = probe?.arrivalTime ?? t[c.iStart];
      return [a - pre, a - pre + s.fixedWidthUs * us];
    }
    return [t[c.iStart], t[c.iEnd]];
  };

  // ---- first echo
  if (inp.manualWindow) {
    out.first = computeWindowFeatures(ctx, inp.manualWindow.range, inp.manualWindow.source);
    out.firstReason = out.first
      ? `${inp.manualWindow.source === 'file-manual' ? 'Manual window (this file)' : 'Common folder window'}${out.first.reliable ? '' : ' — envelope peak below detection threshold (No Reliable Echo inside window)'}`
      : 'Manual window contains fewer than 4 samples';
  } else if (noiseDet > 0) {
    let i0: number;
    let i1: number;
    if (inp.firstSearch) {
      i0 = Math.max(lowerBound(t, inp.firstSearch[0]), tr.t0 !== null ? blankingIdx : 0);
      i1 = lowerBound(t, inp.firstSearch[1]);
    } else if (tr.t0 !== null) {
      i0 = blankingIdx;
      i1 = t.length;
    } else {
      i0 = i1 = 0;
      out.firstReason = 'No transmit reference and no search window — set a First Echo search window for this folder';
    }
    if (i1 > i0) {
      const c = findEchoCluster(env, i0, i1, detectThr, minDur, gap, boundary);
      if (c) {
        out.first = computeWindowFeatures(ctx, windowFromCluster(c), 'auto');
        if (out.first) out.first.reliable = true;
        out.firstReason = `Detected: envelope peak ${(20 * Math.log10(c.envPeak / noiseDet)).toFixed(1)} dB above noise RMS`;
      } else {
        let maxEnv = 0;
        for (let i = i0; i < i1; i++) if (env[i] > maxEnv) maxEnv = env[i];
        out.firstReason = `No Reliable Echo: max envelope ${(20 * Math.log10(maxEnv / noiseDet)).toFixed(1)} dB re noise RMS < ${s.detectSnrDb} dB threshold`;
      }
    } else if (!out.firstReason) {
      out.firstReason = tr.t0 !== null && blankingIdx >= t.length ? 'Main-bang ringing never decays to the noise level' : 'Empty search range';
    }
  }
  quality.push({ id: 'echo', level: out.first ? (out.first.reliable ? 'ok' : 'warn') : 'warn', message: out.firstReason });

  // ---- second echo (only searched when the first echo is known)
  if (out.first && noiseDet > 0) {
    const f1 = out.first;
    let r: Range | null = inp.secondSearch ?? null;
    if (!r && tr.t0 !== null) {
      const tof1 = f1.envPeakTime - tr.t0;
      const center = tr.t0 + 2 * tof1;
      const hw = Math.max(s.secondEchoTolFrac * tof1, 2 * (f1.end - f1.start));
      r = [Math.max(f1.end + gap * dt, center - hw), center + hw];
    }
    if (r) {
      const i0 = Math.max(lowerBound(t, r[0]), lowerBound(t, f1.end) + 1);
      const i1 = lowerBound(t, r[1]);
      const c = i1 > i0 ? findEchoCluster(env, i0, i1, detectThr, minDur, gap, boundary) : null;
      if (c) {
        out.second = computeWindowFeatures(ctx, windowFromCluster(c), 'auto');
        if (out.second) out.second.reliable = true;
        out.secondReason = `Detected in ${(r[0] / us).toFixed(2)}–${(r[1] / us).toFixed(2)} µs`;
      } else out.secondReason = `No Reliable Echo in ${(r[0] / us).toFixed(2)}–${(r[1] / us).toFixed(2)} µs`;
    } else out.secondReason = 'No transmit reference and no Second Echo search window';
  } else out.secondReason = 'First echo not available';

  for (const w of inp.extraWindows ?? []) {
    const f = computeWindowFeatures(ctx, w.range, 'custom');
    if (f) out.extra[w.id] = f;
  }

  // display / averaging signal: CH2 minus the baseline used for the first window
  const b0 = out.first ? out.first.baseline : globalBaseline;
  const x = new Float64Array(rx.length);
  for (let i = 0; i < rx.length; i++) x[i] = rx[i] - b0;
  out.x = x;

  // ---- quality: clipping / SNR
  if (out.first?.clipped) quality.push({ id: 'clipping', level: 'warn', message: 'Signal clipping (saturation) inside the analysis window — Vpp is underestimated' });
  else if (inp.clip.hi !== null || inp.clip.lo !== null) quality.push({ id: 'clipping', level: 'info', message: 'Saturation present outside the analysis window (e.g. main bang) — does not affect echo features' });
  else quality.push({ id: 'clipping', level: 'ok', message: 'No clipping detected' });
  if (out.first?.snrDb !== null && out.first?.snrDb !== undefined) {
    quality.push({ id: 'low-snr', level: out.first.snrDb < s.lowSnrDb ? 'warn' : 'ok', message: `SNR ${out.first.snrDb.toFixed(1)} dB (threshold ${s.lowSnrDb} dB)` });
  }
  return out;
}
