// Feature registry: one place that defines every reported quantity — label, display unit, conversion,
// formula (shown as tooltip) and how to read it from a measurement result. Used by tables, charts and exports.

import type { AnalysisOutput, MeasurementResult, WindowFeatures } from '../types';
import { describe, outlierFlags, robustScale, median as medianOf, type Descriptive } from './stats';

export interface Derived {
  relVppPct: number | null; // (Vpp − mean Vpp_ref)/mean Vpp_ref × 100
  relTimeShift: number | null; // TOF − mean TOF_ref (s)
  echoRatio: number | null; // Vpp first / Vpp second
}

export interface FeatureDef {
  key: string;
  label: string;
  unit: string; // display unit
  scale: number; // SI → display
  digits: number;
  amplitude: boolean; // depends on receiver gain
  help: string;
  get: (m: MeasurementResult, d: Derived | undefined) => number | null;
}

const w = (fn: (f: WindowFeatures) => number | null) => (m: MeasurementResult) => (m.first ? fn(m.first) : null);

export const FEATURES: FeatureDef[] = [
  { key: 'vpp', label: 'Vpp', unit: 'mV', scale: 1e3, digits: 2, amplitude: true, help: 'Vpp = Vmax − Vmin within the analysis window (raw CH2 samples; identical with or without baseline correction).', get: w((f) => f.vpp) },
  { key: 'vmax', label: 'Vmax', unit: 'mV', scale: 1e3, digits: 2, amplitude: true, help: 'Maximum raw CH2 voltage in the window (includes DC offset).', get: w((f) => f.vmax) },
  { key: 'vmin', label: 'Vmin', unit: 'mV', scale: 1e3, digits: 2, amplitude: true, help: 'Minimum raw CH2 voltage in the window (includes DC offset).', get: w((f) => f.vmin) },
  { key: 'peakAmp', label: 'Peak Amplitude', unit: 'mV', scale: 1e3, digits: 2, amplitude: true, help: 'max |x(t)| in the window, x = CH2 − baseline.', get: w((f) => f.peakAmp) },
  { key: 'rms', label: 'RMS', unit: 'mV', scale: 1e3, digits: 3, amplitude: true, help: 'RMS = √(mean(x²)) over the window, x = CH2 − baseline. Depends on window length.', get: w((f) => f.rms) },
  { key: 'energy', label: 'Signal Energy', unit: 'V²·µs', scale: 1e6, digits: 4, amplitude: true, help: 'E = ∫ x(t)² dt over the window (trapezoidal rule). Unit V²·s shown as V²·µs. This is NOT acoustic energy in joules.', get: w((f) => f.energy) },
  { key: 'snr', label: 'SNR', unit: 'dB', scale: 1, digits: 1, amplitude: false, help: 'SNR = 20·log10(RMS_window / RMS_noise). Noise RMS = SD of CH2 in the noise window (default: pre-trigger).', get: w((f) => f.snrDb) },
  { key: 'tof', label: 'TOF', unit: 'µs', scale: 1e6, digits: 4, amplitude: false, help: 'Time of flight = echo time − t0 (CH1 transmit reference), using the TOF method selected in Settings. N/A if t0 or the echo is not available.', get: w((f) => f.tof) },
  { key: 'tofThreshold', label: 'TOF (threshold)', unit: 'µs', scale: 1e6, digits: 4, amplitude: false, help: 'Arrival − t0. Arrival = first time |x| reaches max(arrivalFrac·peak, k·σnoise), linearly interpolated.', get: w((f) => f.tofThreshold) },
  { key: 'tofEnvelopePeak', label: 'TOF (envelope peak)', unit: 'µs', scale: 1e6, digits: 4, amplitude: false, help: 'Time of the Hilbert-envelope maximum − t0.', get: w((f) => f.tofEnvelopePeak) },
  { key: 'tofAbsolutePeak', label: 'TOF (absolute peak)', unit: 'µs', scale: 1e6, digits: 4, amplitude: false, help: 'Time of max |x| − t0.', get: w((f) => f.tofAbsolutePeak) },
  { key: 'tofXcorr', label: 'TOF (cross-corr.)', unit: 'µs', scale: 1e6, digits: 4, amplitude: false, help: 'Envelope-peak time of the reference mean waveform + cross-correlation shift − t0.', get: w((f) => f.tofXcorr) },
  { key: 'arrival', label: 'Arrival Time', unit: 'µs', scale: 1e6, digits: 4, amplitude: false, help: 'Absolute time (scope time axis) at which |x| first reaches the arrival threshold. Not the same as Peak Time.', get: w((f) => f.arrivalTime) },
  { key: 'peakTime', label: 'Peak Time', unit: 'µs', scale: 1e6, digits: 4, amplitude: false, help: 'Absolute time of max |x| in the window.', get: w((f) => f.absPeakTime) },
  { key: 'pulseWidth', label: 'Pulse Width', unit: 'µs', scale: 1e6, digits: 3, amplitude: false, help: 'Envelope full width at half maximum (−6 dB).', get: w((f) => f.pulseWidth) },
  { key: 'domFreq', label: 'Dominant Frequency', unit: 'MHz', scale: 1e-6, digits: 3, amplitude: false, help: 'Frequency of the spectral maximum (Hann window, zero-padded FFT, parabolic interpolation) within the analysis band.', get: w((f) => f.spectral?.dominantFreq ?? null) },
  { key: 'centerFreq', label: 'Center Frequency', unit: 'MHz', scale: 1e-6, digits: 3, amplitude: false, help: '(f_low + f_high)/2 of the −6 dB band around the dominant peak.', get: w((f) => f.spectral?.centerFreq ?? null) },
  { key: 'bw6', label: '−6 dB Bandwidth', unit: 'MHz', scale: 1e-6, digits: 3, amplitude: false, help: 'f_high − f_low where the amplitude spectrum ≥ 0.5 × peak (contiguous around the dominant peak).', get: w((f) => f.spectral?.bandwidth6 ?? null) },
  { key: 'centroid', label: 'Spectral Centroid', unit: 'MHz', scale: 1e-6, digits: 3, amplitude: false, help: 'Σ f·|X(f)|² / Σ |X(f)|² within the analysis band.', get: w((f) => f.spectral?.centroid ?? null) },
  { key: 'xcorrCoef', label: 'Correlation Coefficient', unit: '', scale: 1, digits: 4, amplitude: false, help: 'Max normalised cross-correlation (Pearson r) with the folder reference waveform (Settings → cross-correlation reference).', get: w((f) => f.xcorrCoef) },
  { key: 'xcorrShift', label: 'Xcorr Time Shift', unit: 'ns', scale: 1e9, digits: 2, amplitude: false, help: 'Lag of the correlation maximum relative to the reference mean waveform (absolute scope time, + = later).', get: w((f) => f.xcorrShift) },
  { key: 'relVpp', label: 'Rel. Vpp vs reference', unit: '%', scale: 1, digits: 2, amplitude: false, help: '(Vpp − mean Vpp of reference group)/mean Vpp of reference group × 100. Reference = Onlyglass by default.', get: (_m, d) => d?.relVppPct ?? null },
  { key: 'relShift', label: 'Rel. Time Shift vs reference', unit: 'ns', scale: 1e9, digits: 2, amplitude: false, help: 'TOF − mean TOF of the reference group (same TOF method).', get: (_m, d) => d?.relTimeShift ?? null },
  { key: 'vpp2', label: 'Second Echo Vpp', unit: 'mV', scale: 1e3, digits: 2, amplitude: true, help: 'Vpp of the second echo window.', get: (m) => m.second?.vpp ?? null },
  { key: 'echoRatio', label: 'Vpp Ratio (1st/2nd)', unit: '', scale: 1, digits: 3, amplitude: false, help: 'Vpp(first echo) / Vpp(second echo). Gain cancels in the ratio if both echoes are unclipped.', get: (_m, d) => d?.echoRatio ?? null },
  { key: 'baseline', label: 'Baseline', unit: 'mV', scale: 1e3, digits: 3, amplitude: true, help: 'Mean of CH2 in the noise window (DC offset) — subtracted before RMS/energy/envelope.', get: (m) => m.baseline },
  { key: 'noiseRms', label: 'Noise RMS', unit: 'mV', scale: 1e3, digits: 3, amplitude: true, help: 'Sample SD of CH2 in the noise window.', get: (m) => m.noiseRms },
  { key: 't0', label: 't0 (transmit)', unit: 'µs', scale: 1e6, digits: 4, amplitude: false, help: 'CH1 threshold crossing (default 50 % of pulse height), linearly interpolated.', get: (m) => m.t0 },
];

export const FEATURE_BY_KEY = Object.fromEntries(FEATURES.map((f) => [f.key, f])) as Record<string, FeatureDef>;

/** A measurement counts toward statistics if it is not excluded and has a first-echo window
 *  (auto windows exist only for reliable echoes; manual windows are always used and flagged if weak). */
export function isValid(m: MeasurementResult, excluded: boolean): boolean {
  return !excluded && m.first !== null && (m.first.reliable || m.first.source !== 'auto');
}

export function deriveFolder(out: AnalysisOutput, folderId: string, excluded: (id: string) => boolean): Map<string, Derived> {
  const ref = out.referenceByFolder[folderId];
  const inFolder = out.measurements.filter((m) => m.folderId === folderId);
  const refMs = ref ? inFolder.filter((m) => m.groupKey === ref && isValid(m, excluded(m.id))) : [];
  const refVpp = describe(refMs.map((m) => m.first!.vpp)).mean;
  const refTof = describe(refMs.map((m) => m.first!.tof)).mean;
  const map = new Map<string, Derived>();
  for (const m of inFolder) {
    const f = m.first;
    map.set(m.id, {
      relVppPct: f && refVpp ? ((f.vpp - refVpp) / refVpp) * 100 : null,
      relTimeShift: f && f.tof !== null && refTof !== null ? f.tof - refTof : null,
      echoRatio: f && m.second && m.second.vpp > 0 ? f.vpp / m.second.vpp : null,
    });
  }
  return map;
}

/** Features screened for outlier candidates (primary echo features). */
export const OUTLIER_KEYS = ['vpp', 'rms', 'energy', 'peakAmp', 'tof', 'snr', 'domFreq'];

/**
 * Pooled robust scale per feature for one folder: median of the groups' own MAD (or IQR).
 * Used as a floor so that a group whose replicates happen to agree almost perfectly (n ≈ 5)
 * does not flag practically identical values.
 */
export function pooledScales(out: AnalysisOutput, folderId: string, derived: Map<string, Derived>, method: 'mad' | 'iqr'): Record<string, number> {
  const inFolder = out.measurements.filter((m) => m.folderId === folderId && m.first !== null);
  const groups = [...new Set(inFolder.map((m) => m.groupKey))];
  const res: Record<string, number> = {};
  for (const key of OUTLIER_KEYS) {
    const f = FEATURE_BY_KEY[key];
    const scales = groups
      .map((g) => robustScale(inFolder.filter((m) => m.groupKey === g).map((m) => f.get(m, derived.get(m.id))), method))
      .filter((v): v is number => v !== null && Number.isFinite(v));
    res[key] = scales.length ? medianOf(scales) : 0;
  }
  return res;
}

export interface GroupStat {
  folderId: string;
  groupKey: string;
  nTotal: number;
  nValid: number;
  stats: Record<string, Descriptive>;
  outliers: Record<string, Set<string>>; // feature → measurement ids flagged
}

export function groupStatistics(
  out: AnalysisOutput,
  folderId: string,
  groupKey: string,
  excluded: (id: string) => boolean,
  derived: Map<string, Derived>,
  outlierMethod: 'mad' | 'iqr',
  madZ: number,
  iqrK: number,
  scaleFloors: Record<string, number> = {},
): GroupStat {
  const all = out.measurements.filter((m) => m.folderId === folderId && m.groupKey === groupKey);
  const valid = all.filter((m) => isValid(m, excluded(m.id)));
  const stats: Record<string, Descriptive> = {};
  const outliers: Record<string, Set<string>> = {};
  for (const f of FEATURES) {
    stats[f.key] = describe(valid.map((m) => f.get(m, derived.get(m.id))));
    outliers[f.key] = new Set();
  }
  // outlier screening considers every measurement with a value (excluded ones too, so users can re-include)
  const cand = all.filter((m) => m.first !== null);
  for (const key of OUTLIER_KEYS) {
    const f = FEATURE_BY_KEY[key];
    const vals = cand.map((m) => f.get(m, derived.get(m.id)));
    const flags = outlierFlags(vals, outlierMethod, madZ, iqrK, scaleFloors[key] ?? 0);
    outliers[key] = new Set(cand.filter((_, i) => flags[i]).map((m) => m.id));
  }
  return { folderId, groupKey, nTotal: all.length, nValid: valid.length, stats, outliers };
}
