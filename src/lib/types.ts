// Shared types. Internal units are always SI: time in seconds (s), voltage in volts (V),
// frequency in hertz (Hz). Conversion to display units (µs, mV, MHz) happens only in the UI layer (lib/units.ts).

export const ALGORITHM_VERSION = '1.0.0';

/** [start, end] in seconds */
export type Range = [number, number];

export type Level = 'ok' | 'info' | 'warn' | 'error';

export interface QualityCheck {
  id: 'parse' | 'missing' | 'time-axis' | 'duplicates' | 'sampling' | 'clipping' | 'low-snr' | 'echo' | 'transmit' | 'outlier' | 'units';
  level: Level;
  message: string;
}

// ---------------------------------------------------------------- grouping / inventory

export type GroupKind = 'sample' | 'reference' | 'unknown';

export interface Classification {
  groupKey: string;
  groupLabel: string;
  kind: GroupKind;
  /** numeric condition value parsed from the file name (e.g. BIS concentration), null for references */
  conditionValue: number | null;
  replicate: number | null;
  referenceType: string | null;
  confidence: 'high' | 'low';
  rule: string;
}

export interface FolderInfo {
  id: string; // relative path inside the experiment root, '' for root
  name: string;
  frequencyMHz: number | null;
  frequencySource: 'unit' | 'inferred' | 'none';
  gainDb: number | null;
}

export interface FileEntry {
  id: string; // full path in the ZIP (unique)
  path: string;
  folderId: string;
  fileName: string;
  stem: string;
  txtPath: string | null;
  classification: Classification;
  parseStatus: 'ok' | 'error';
  parseError?: string;
  sizeBytes: number;
  rows: number;
  sampleInterval: number | null; // s
  quality: QualityCheck[];
  columnNames: string[];
  units: string[];
  encoding: string;
}

export interface Inventory {
  experimentName: string;
  zipName: string;
  folders: FolderInfo[];
  files: FileEntry[];
  ignored: { path: string; reason: string }[];
  orphanTxt: string[];
  txtSettings: Record<string, ScopeSettings>; // keyed by txt path
}

export interface ScopeSettings {
  raw: string;
  ch1Scale?: string;
  ch2Scale?: string;
  ch1Pos?: string;
  ch2Pos?: string;
  triggerSource?: string;
  triggerSlope?: string;
  triggerLevel?: string;
  timebaseScale?: string;
  timebaseDelay?: string;
  acquisitionMode?: string;
  averages?: number;
}

// ---------------------------------------------------------------- analysis configuration

export type TofMethod = 'threshold' | 'envelope-peak' | 'xcorr' | 'absolute-peak';
export type AlignMode = 'raw' | 'peak' | 'xcorr';
export type WindowMode = 'envelope' | 'fixed';

export interface AnalysisSettings {
  txColumn: number | null; // null = auto (column named "1" / first channel)
  rxColumn: number | null; // null = auto (column named "2" / second channel)
  txThresholdFrac: number; // transmit reference: crossing at this fraction of CH1 pulse height
  noiseGuardUs: number; // auto noise window ends this long before t0
  minBlankingUs: number; // never search for echoes earlier than t0 + this
  ringingFactor: number; // ringing ends when moving RMS < factor × noise RMS
  ringingHoldUs: number; // ... and stays there for this long
  ringingRmsWindowUs: number;
  envelopeSmoothingUs: number; // moving-average applied to Hilbert envelope
  detectHighpassUs: number; // detection only: subtract a moving average of this length (removes slow baseline drift); 0 = off
  baselineMode: 'local' | 'pre-trigger'; // feature baseline: segment just before each window, or the noise window mean
  localBaselineUs: number; // length of the local baseline segment
  localBaselineGapUs: number; // gap between local baseline segment and window start
  detectSnrDb: number; // envelope must exceed noiseRMS·10^(dB/20) to count as an echo
  minEchoDurationUs: number; // cumulative time above detection threshold
  clusterGapUs: number; // gaps shorter than this keep the echo cluster together
  boundaryFrac: number; // window start/end where envelope falls below frac × envelope peak
  windowMode: WindowMode;
  fixedPreUs: number; // fixed mode: window starts this long before arrival
  fixedWidthUs: number; // fixed mode: window width
  arrivalFrac: number; // threshold arrival: |x| crosses frac × peak amplitude
  arrivalMinSigma: number; // ... but never below this many noise σ
  secondEchoTolFrac: number; // second echo search half-width as fraction of first-echo TOF
  tofMethod: TofMethod;
  xcorrReference: 'reference-group' | 'group-mean';
  xcorrMaxLagUs: number;
  fftMinMHz: number;
  fftMaxMHz: number;
  spectrumGridMaxMHz: number;
  spectrumGridStepMHz: number;
  lowSnrDb: number; // quality flag below this SNR
  outlierMethod: 'mad' | 'iqr';
  outlierMadZ: number;
  outlierIqrK: number;
  displayPadUs: number;
  conditionName: string; // e.g. "BIS"
  conditionUnit: string; // e.g. "%"
}

export const DEFAULT_SETTINGS: AnalysisSettings = {
  txColumn: null,
  rxColumn: null,
  txThresholdFrac: 0.5,
  noiseGuardUs: 1,
  minBlankingUs: 2,
  ringingFactor: 4,
  ringingHoldUs: 1,
  ringingRmsWindowUs: 0.5,
  envelopeSmoothingUs: 0.2,
  detectHighpassUs: 2,
  baselineMode: 'local',
  localBaselineUs: 2,
  localBaselineGapUs: 0.3,
  detectSnrDb: 20,
  minEchoDurationUs: 0.1,
  clusterGapUs: 1,
  boundaryFrac: 0.1,
  windowMode: 'envelope',
  fixedPreUs: 1,
  fixedWidthUs: 6,
  arrivalFrac: 0.1,
  arrivalMinSigma: 5,
  secondEchoTolFrac: 0.15,
  tofMethod: 'threshold',
  xcorrReference: 'reference-group',
  xcorrMaxLagUs: 2,
  fftMinMHz: 0.2,
  fftMaxMHz: 30,
  spectrumGridMaxMHz: 30,
  spectrumGridStepMHz: 0.05,
  lowSnrDb: 20,
  outlierMethod: 'mad',
  outlierMadZ: 3.5,
  outlierIqrK: 1.5,
  displayPadUs: 1.5,
  conditionName: 'BIS',
  conditionUnit: '%',
};

export interface CustomWindow {
  id: string;
  name: string;
  range: Range;
}

export interface FolderConfig {
  firstSearch?: Range; // restrict first-echo search
  secondSearch?: Range;
  noise?: Range; // noise window for every file in this folder
  commonWindow?: Range; // fixed analysis window for every file in this folder (overrides detection)
  extraWindows?: CustomWindow[];
  referenceGroupKey?: string | null; // null = none, undefined = auto
  frequencyMHz?: number | null;
  gainDb?: number | null;
}

export interface FileConfig {
  excluded?: boolean;
  groupKey?: string; // manual group assignment
  groupLabel?: string;
  window?: Range; // manual first-echo window for this file
  noise?: Range;
}

export interface AnalysisConfig {
  settings: AnalysisSettings;
  folders: Record<string, FolderConfig>;
  files: Record<string, FileConfig>;
}

// ---------------------------------------------------------------- results

export interface WindowFeatures {
  start: number;
  end: number;
  source: 'auto' | 'folder-common' | 'file-manual' | 'custom';
  reliable: boolean;
  baseline: number; // V, subtracted from CH2 for RMS / energy / peak / arrival in this window
  baselineSource: 'local' | 'pre-trigger';
  baselineRange: Range | null;
  vmax: number; // raw V
  vmin: number; // raw V
  vmaxCorr: number; // baseline corrected
  vminCorr: number;
  vpp: number;
  peakAmp: number; // max |x|, baseline corrected
  rms: number; // baseline corrected
  mean: number; // raw mean in window
  sd: number; // raw sample SD in window
  energy: number; // ∫x² dt, V²·s
  snrDb: number | null;
  vmaxTime: number;
  vminTime: number;
  absPeakTime: number;
  envPeakTime: number;
  envPeak: number;
  arrivalTime: number | null;
  energyCentroidTime: number;
  pulseWidth: number | null; // envelope FWHM (-6 dB)
  tofThreshold: number | null;
  tofEnvelopePeak: number | null;
  tofAbsolutePeak: number | null;
  tofXcorr: number | null;
  xcorrShift: number | null; // s, + = later than reference
  xcorrCoef: number | null;
  tof: number | null; // selected method
  clipped: boolean;
  spectral: SpectralFeatures | null;
  samples: number;
}

export interface SpectralFeatures {
  dominantFreq: number | null;
  centerFreq: number | null;
  fLow6: number | null;
  fHigh6: number | null;
  bandwidth6: number | null;
  centroid: number | null;
  bandMin: number;
  bandMax: number;
  resolution: number; // Hz, 1/(window duration)
  window: 'hann';
}

export interface MeasurementResult {
  id: string;
  folderId: string;
  groupKey: string;
  status: 'ok' | 'no-echo' | 'error';
  statusReason: string;
  error?: string;
  t0: number | null;
  t0Reason: string;
  baseline: number | null;
  dcOffset: number | null;
  baselineMedian: number | null;
  noiseRms: number | null;
  noiseWindow: Range | null;
  blankingEnd: number | null;
  first: WindowFeatures | null;
  second: WindowFeatures | null;
  secondReason: string;
  extra: Record<string, WindowFeatures>;
  quality: QualityCheck[];
  /** Display-only data, full resolution inside the display window (s, V baseline corrected) */
  echoDisplay: { t: Float64Array; x: Float64Array; env: Float64Array } | null;
  spectrum: Float32Array | null; // magnitude on the common frequency grid
}

export interface GroupWaveforms {
  folderId: string;
  groupKey: string;
  t: Float64Array; // common grid (s)
  memberIds: string[];
  included: boolean[];
  members: Float32Array[]; // on grid, NaN where missing (raw time axis)
  aligned: { peak: Float32Array[]; xcorr: Float32Array[] };
  shifts: { peak: (number | null)[]; xcorr: (number | null)[]; xcorrCoef: (number | null)[] };
  mean: Record<AlignMode, Float32Array>;
  sd: Record<AlignMode, Float32Array>;
  count: Record<AlignMode, Uint16Array>;
  nUsed: number;
  windowSource: 'members' | 'folder-fallback' | 'none';
  meanFeatures: { vpp: number; rms: number; envPeakTime: number | null; tofEnvelopePeak: number | null } | null;
  meanSpectrum: Float32Array | null;
}

export interface AnalysisOutput {
  measurements: MeasurementResult[];
  groups: GroupWaveforms[];
  freqGrid: Float32Array; // Hz
  referenceByFolder: Record<string, string | null>;
  config: AnalysisConfig;
  durationMs: number;
}

export interface FullWaveform {
  id: string;
  t: Float64Array;
  tx: Float64Array | null;
  rx: Float64Array;
}

// ---------------------------------------------------------------- experiment records (IndexedDB)

export interface ExperimentMetadata {
  experimentDate: string;
  experimentName: string;
  bisConcentration: string;
  haConcentration: string;
  hydrogelThickness: string;
  transducerFrequency: string;
  receiverGain: string;
  prf: string;
  waterTemperature: string;
  laserPower: string;
  laserSpeed: string;
  patternSize: string;
  ovenTemperature: string;
  dryingTime: string;
  notes: string;
}

export const METADATA_FIELDS: { key: keyof ExperimentMetadata; label: string; placeholder: string }[] = [
  { key: 'experimentDate', label: 'Experiment Date', placeholder: 'YYYY-MM-DD' },
  { key: 'experimentName', label: 'Experiment Name', placeholder: '' },
  { key: 'bisConcentration', label: 'BIS Concentration', placeholder: 'e.g. 2.5, 3.0, … %' },
  { key: 'haConcentration', label: 'HA Concentration', placeholder: '%' },
  { key: 'hydrogelThickness', label: 'Hydrogel Thickness', placeholder: 'mm' },
  { key: 'transducerFrequency', label: 'Transducer Frequency', placeholder: 'MHz' },
  { key: 'receiverGain', label: 'Receiver Gain', placeholder: 'dB' },
  { key: 'prf', label: 'PRF', placeholder: 'Hz' },
  { key: 'waterTemperature', label: 'Water Temperature', placeholder: '°C' },
  { key: 'laserPower', label: 'Laser Power', placeholder: 'W or %' },
  { key: 'laserSpeed', label: 'Laser Speed', placeholder: 'mm/s' },
  { key: 'patternSize', label: 'Pattern Size', placeholder: 'mm' },
  { key: 'ovenTemperature', label: 'Oven Temperature', placeholder: '°C' },
  { key: 'dryingTime', label: 'Drying Time', placeholder: 'h' },
  { key: 'notes', label: 'Notes', placeholder: '' },
];

export function emptyMetadata(): ExperimentMetadata {
  return Object.fromEntries(METADATA_FIELDS.map((f) => [f.key, ''])) as unknown as ExperimentMetadata;
}

/** Compact, storable per-experiment results (no waveforms) used for cross-experiment comparison. */
export interface StoredGroupSummary {
  folderId: string;
  folderName: string;
  frequencyMHz: number | null;
  gainDb: number | null;
  groupKey: string;
  label: string;
  kind: GroupKind;
  conditionValue: number | null;
  nValid: number;
  nTotal: number;
  stats: Record<string, { n: number; mean: number | null; sd: number | null }>;
  values: Record<string, (number | null)[]>;
}

export interface ExperimentRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
  zipName: string;
  zipSize: number;
  experimentName: string;
  metadata: ExperimentMetadata;
  config: AnalysisConfig;
  summary: StoredGroupSummary[];
  fileCount: number;
  validCount: number;
  algorithmVersion: string;
}
