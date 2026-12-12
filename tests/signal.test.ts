import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fftInPlace, hilbertEnvelope, amplitudeSpectrum, movingAverage, interp, lowerBound } from '../src/lib/signal/fft';
import { spectralFeatures } from '../src/lib/signal/spectral';
import { crossCorrelate } from '../src/lib/signal/xcorr';
import { analyseMeasurement, computeWindowFeatures, detectTransmit, type FeatureContext } from '../src/lib/signal/echo';
import { detectClipLevels } from '../src/lib/io/signal';
import { DEFAULT_SETTINGS } from '../src/lib/types';
import { makeRecord, gaussPulse } from './synthetic';

const near = (a: number | null | undefined, b: number, tol: number, msg = '') => {
  assert.ok(a !== null && a !== undefined && Number.isFinite(a), `${msg} value is ${a}`);
  assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b} (tol ${tol})`);
};

function sine(n: number, dt: number, f: number, a: number, dc = 0) {
  const t = new Float64Array(n);
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    t[i] = i * dt;
    y[i] = dc + a * Math.sin(2 * Math.PI * f * t[i]);
  }
  return { t, y };
}

function ctxFor(t: Float64Array, y: Float64Array, baseline: number, noise = 1e-3): FeatureContext {
  return {
    t,
    y,
    env: hilbertEnvelope(Float64Array.from(y, (v) => v - baseline)),
    dt: t[1] - t[0],
    t0: 0,
    globalBaseline: baseline,
    noiseRms: noise,
    noiseDet: noise,
    blankingEnd: null,
    settings: { ...DEFAULT_SETTINGS, baselineMode: 'pre-trigger' },
    clip: { hi: null, lo: null },
  };
}

test('FFT of a pure tone puts all energy in one bin; inverse restores the input', () => {
  const N = 64;
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let i = 0; i < N; i++) re[i] = Math.cos((2 * Math.PI * 5 * i) / N);
  const orig = re.slice();
  fftInPlace(re, im);
  near(Math.hypot(re[5], im[5]), N / 2, 1e-9);
  near(Math.hypot(re[6], im[6]), 0, 1e-9);
  fftInPlace(re, im, true);
  for (let i = 0; i < N; i++) near(re[i] / N, orig[i], 1e-12);
});

test('Vpp, RMS, mean, SD of a sine with DC offset match closed-form values', () => {
  // A = 0.3 V, DC = 0.03 V, 2.25 MHz, exactly 9 periods at 80 MS/s → 320 samples
  const dt = 12.5e-9;
  const f = 2.25e6;
  const n = Math.round(9 / f / dt);
  const { t, y } = sine(n + 1, dt, f, 0.3, 0.03);
  const fe = computeWindowFeatures(ctxFor(t, y, 0.03), [0, t[n - 1]], 'custom')!;
  near(fe.vpp, 0.6, 1e-3, 'Vpp');
  near(fe.vmax, 0.33, 1e-3, 'Vmax raw');
  near(fe.vmaxCorr, 0.3, 1e-3, 'Vmax corrected');
  near(fe.rms, 0.3 / Math.SQRT2, 1e-6, 'RMS = A/√2');
  near(fe.mean, 0.03, 1e-6, 'mean');
  near(fe.peakAmp, 0.3, 1e-3);
  near(fe.sd, 0.3 / Math.SQRT2, 2e-3, 'sample SD of raw (≈ A/√2)');
  // energy: ∫ A² sin² = A²·T/2
  near(fe.energy, (0.09 * (t[n - 1] - t[0])) / 2, 1e-9, 'energy');
  // SNR with noise RMS = 1 mV
  near(fe.snrDb, 20 * Math.log10(0.3 / Math.SQRT2 / 1e-3), 1e-6, 'SNR');
});

test('Hilbert envelope of a Gaussian tone burst recovers the envelope amplitude and peak time', () => {
  const dt = 12.5e-9;
  const n = 4000;
  const e = { t: 25e-6, f: 5e6, amp: 0.2, sigma: 0.4e-6 };
  const t = new Float64Array(n);
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    t[i] = i * dt;
    y[i] = gaussPulse(t[i], e);
  }
  const env = hilbertEnvelope(y);
  let k = 0;
  for (let i = 0; i < n; i++) if (env[i] > env[k]) k = i;
  near(env[k], 0.2, 0.002, 'envelope peak');
  near(t[k], 25e-6, 2 * dt, 'envelope peak time');
  // FWHM of a Gaussian envelope = 2√(2 ln2)·σ
  const fe = computeWindowFeatures(ctxFor(t, y, 0), [20e-6, 30e-6], 'custom')!;
  near(fe.pulseWidth, 2 * Math.sqrt(2 * Math.LN2) * 0.4e-6, 0.01e-6, 'pulse width (FWHM)');
});

test('spectrum: dominant frequency, −6 dB bandwidth and centroid of a Gaussian burst (analytic)', () => {
  const dt = 12.5e-9;
  const sigma = 0.3e-6;
  const f0 = 5e6;
  const n = 2400;
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) y[i] = gaussPulse(i * dt, { t: 15e-6, f: f0, amp: 1, sigma });
  const spec = amplitudeSpectrum(y, dt, 16384);
  const sf = spectralFeatures(spec, 0.2e6, 30e6);
  // |X(f)| ∝ exp(−(f−f0)²/(2σf²)), σf = 1/(2πσ). Half amplitude at Δf = σf·√(2 ln 2)·... (amplitude, not power)
  const sigmaF = 1 / (2 * Math.PI * sigma);
  const half = sigmaF * Math.sqrt(2 * Math.LN2);
  near(sf.dominantFreq, f0, 0.02e6, 'dominant');
  near(sf.centerFreq, f0, 0.03e6, 'center');
  near(sf.bandwidth6, 2 * half, 0.05e6, '-6 dB bandwidth');
  near(sf.centroid, f0, 0.05e6, 'centroid');
});

test('cross-correlation recovers a known sub-sample delay with coefficient ≈ 1', () => {
  const dt = 12.5e-9;
  const n = 3000;
  const t = new Float64Array(n);
  const x = new Float64Array(n);
  const delay = 37.3e-9; // 2.984 samples
  for (let i = 0; i < n; i++) {
    t[i] = i * dt;
    x[i] = gaussPulse(t[i], { t: 20e-6 + delay, f: 2.25e6, amp: 0.3, sigma: 0.5e-6 });
  }
  const refStart = 18e-6;
  const ref = new Float64Array(320);
  for (let i = 0; i < ref.length; i++) ref[i] = gaussPulse(refStart + i * dt, { t: 20e-6, f: 2.25e6, amp: 0.3, sigma: 0.5e-6 });
  const r = crossCorrelate(ref, refStart, dt, t, x, 0.5e-6)!;
  near(r.shift, delay, 1.5e-9, 'shift');
  assert.ok(r.coef > 0.999, `coef ${r.coef}`);
  const neg = crossCorrelate(ref, refStart + 40e-9, dt, t, x, 0.5e-6)!;
  near(neg.shift, delay - 40e-9, 1.5e-9, 'negative shift');
});

test('transmit reference t0 = 50 % crossing of CH1, interpolated', () => {
  const rec = makeRecord({ t0: 0.2e-6, seed: 3 });
  const tr = detectTransmit(rec.t, rec.tx, 0.5);
  near(tr.t0, 0.2e-6, rec.dt, 't0');
  const none = detectTransmit(rec.t, Float64Array.from(rec.tx, () => 0.05), 0.5);
  assert.equal(none.t0, null);
});

test('first echo detection on a synthetic pulse-echo record (main bang, drift, two echoes)', () => {
  const echo1 = { t: 72e-6, f: 2.25e6, amp: 0.2, sigma: 0.6e-6 };
  const echo2 = { t: 144e-6, f: 2.25e6, amp: 0.03, sigma: 0.6e-6 };
  const rec = makeRecord({ tEnd: 170e-6, echoes: [echo1, echo2], postBangShift: -0.0096, seed: 7 });
  const s = { ...DEFAULT_SETTINGS };
  const c = analyseMeasurement({ t: rec.t, tx: rec.tx, rx: rec.rx, dt: rec.dt, settings: s, clip: detectClipLevels(rec.rx) });
  assert.ok(c.first, c.firstReason);
  assert.ok(c.first!.reliable);
  assert.ok(c.first!.start < 72e-6 && c.first!.end > 72e-6, 'window contains the echo centre');
  assert.ok(c.first!.start > 68e-6 && c.first!.end < 76e-6, `window tight around the echo: ${c.first!.start}–${c.first!.end}`);
  near(c.first!.envPeakTime, 72e-6, 0.05e-6, 'envelope peak time');
  near(c.first!.tofEnvelopePeak, 72e-6, 0.05e-6, 'TOF (t0 = 0)');
  // analytic Vpp of amp·exp(−d²/2σ²)·cos(2πfd): max = amp (d = 0), min = −amp·exp(−(T/2)²/2σ²) at d = ±T/2
  const halfT = 0.5 / echo1.f;
  near(c.first!.vpp, 0.2 * (1 + Math.exp(-(halfT * halfT) / (2 * echo1.sigma ** 2))), 0.004, 'Vpp of the echo');
  near(c.first!.baseline, 0.03 - 0.0096, 0.0005, 'local baseline follows the post-bang level shift');
  // |x| reaches 10 % of the peak at a carrier crest: between the envelope crossing and half a period later
  const envCross = 72e-6 - 0.6e-6 * Math.sqrt(2 * Math.log(10));
  const arr = c.first!.tofThreshold!;
  assert.ok(arr >= envCross - 0.02e-6 && arr <= envCross + halfT + 0.02e-6, `threshold arrival ${arr} vs envelope crossing ${envCross}`);
  assert.ok(c.second, c.secondReason);
  near(c.second!.envPeakTime, 144e-6, 0.1e-6, 'second echo');
});

test('pure noise is never promoted to an echo (No Reliable Echo)', () => {
  const rec = makeRecord({ echoes: [], seed: 11 });
  const c = analyseMeasurement({ t: rec.t, tx: rec.tx, rx: rec.rx, dt: rec.dt, settings: DEFAULT_SETTINGS, clip: detectClipLevels(rec.rx) });
  assert.equal(c.first, null);
  assert.match(c.firstReason, /No Reliable Echo/);
  // weak echo below threshold (6× noise σ peak < 10× threshold)
  const weak = makeRecord({ echoes: [{ t: 60e-6, f: 5e6, amp: 6 * 0.8e-3, sigma: 0.4e-6 }], seed: 12 });
  const cw = analyseMeasurement({ t: weak.t, tx: weak.tx, rx: weak.rx, dt: weak.dt, settings: DEFAULT_SETTINGS, clip: { hi: null, lo: null } });
  assert.equal(cw.first, null);
});

test('missing transmit reference → TOF N/A, detection only with a search window', () => {
  const rec = makeRecord({ echoes: [{ t: 60e-6, f: 5e6, amp: 0.2, sigma: 0.4e-6 }], seed: 5 });
  const c = analyseMeasurement({ t: rec.t, tx: null, rx: rec.rx, dt: rec.dt, settings: DEFAULT_SETTINGS, clip: { hi: null, lo: null } });
  assert.equal(c.t0, null);
  assert.equal(c.first, null);
  const c2 = analyseMeasurement({ t: rec.t, tx: null, rx: rec.rx, dt: rec.dt, settings: DEFAULT_SETTINGS, firstSearch: [50e-6, 70e-6], noise: [-20e-6, -2e-6], clip: { hi: null, lo: null } });
  assert.ok(c2.first);
  assert.equal(c2.first!.tof, null, 'TOF must be N/A without t0');
  near(c2.first!.envPeakTime, 60e-6, 0.05e-6);
});

test('manual window: features computed, weak content flagged unreliable', () => {
  const rec = makeRecord({ echoes: [], seed: 9 });
  const c = analyseMeasurement({ t: rec.t, tx: rec.tx, rx: rec.rx, dt: rec.dt, settings: DEFAULT_SETTINGS, manualWindow: { range: [40e-6, 45e-6], source: 'file-manual' }, clip: { hi: null, lo: null } });
  assert.ok(c.first);
  assert.equal(c.first!.reliable, false);
  assert.equal(c.first!.source, 'file-manual');
});

test('moving average, interpolation and lower bound helpers', () => {
  const m = movingAverage([1, 2, 3, 4, 5], 3);
  near(m[2], 3, 1e-12);
  near(m[0], 1.5, 1e-12);
  near(interp([0, 1, 2], [0, 10, 20], 1.25), 12.5, 1e-12);
  assert.ok(Number.isNaN(interp([0, 1], [0, 1], 2)));
  assert.equal(lowerBound([1, 2, 3, 4], 2.5), 2);
});
