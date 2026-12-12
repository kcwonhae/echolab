// Result tables (CSV / Excel), Markdown summary and stored summaries.
// Every export carries provenance: file names, conditions, windows, reference signal, preprocessing,
// exclusion status and the algorithm version.

import { FEATURES, isValid } from '../analysis/features';
import { folderLabel, type Model } from '../analysis/model';
import { ALGORITHM_VERSION, METADATA_FIELDS, type AnalysisConfig, type ExperimentMetadata, type StoredGroupSummary } from '../types';
import type { Cell, Sheet } from './xlsx';

const num = (v: number | null | undefined, scale = 1): Cell => (v === null || v === undefined || !Number.isFinite(v) ? null : v * scale);

export function preprocessingDescription(c: AnalysisConfig): string {
  const s = c.settings;
  return [
    `t0: CH1 ${Math.round(s.txThresholdFrac * 100)}% crossing`,
    `noise window: pre-trigger up to t0−${s.noiseGuardUs} µs (unless overridden)`,
    `feature baseline: ${s.baselineMode === 'local' ? `local mean of CH2 ${s.localBaselineUs} µs ending ${s.localBaselineGapUs} µs before window` : 'noise-window mean'}`,
    `detection: drift removal ${s.detectHighpassUs} µs moving average, main bang gated, Hilbert envelope smoothed ${s.envelopeSmoothingUs} µs, threshold ${s.detectSnrDb} dB re noise RMS, min duration ${s.minEchoDurationUs} µs`,
    `blanking: ≥ ${s.minBlankingUs} µs after t0 and until moving RMS < ${s.ringingFactor}σ for ${s.ringingHoldUs} µs`,
    `window: ${s.windowMode === 'envelope' ? `envelope ≥ ${Math.round(s.boundaryFrac * 100)}% of peak (≥3σ)` : `fixed ${s.fixedWidthUs} µs starting ${s.fixedPreUs} µs before arrival`}`,
    `TOF method: ${s.tofMethod}; arrival threshold ${Math.round(s.arrivalFrac * 100)}% of peak (≥${s.arrivalMinSigma}σ)`,
    `FFT: Hann window, zero-padded, band ${s.fftMinMHz}–${s.fftMaxMHz} MHz`,
    `outlier screening: ${s.outlierMethod === 'mad' ? `MAD |z|>${s.outlierMadZ}` : `IQR k=${s.outlierIqrK}`} (flag only)`,
  ].join('; ');
}

export function measurementTable(model: Model, config: AnalysisConfig): Cell[][] {
  const header: Cell[] = [
    'Experiment',
    'Folder',
    'Frequency (MHz)',
    'Gain (dB)',
    'Group',
    'Group kind',
    `${config.settings.conditionName} (${config.settings.conditionUnit.trim()})`,
    'Replicate',
    'File',
    'Paired TXT',
    'Included',
    'Excluded by user',
    'Outlier candidate (features)',
    'Status',
    'Status detail',
    'Window source',
    'Window start (µs)',
    'Window end (µs)',
    'Baseline source',
    'Noise window start (µs)',
    'Noise window end (µs)',
    'Reference group',
    ...FEATURES.map((f) => `${f.label}${f.unit ? ` (${f.unit})` : ''}`),
    'Second echo start (µs)',
    'Second echo end (µs)',
    'Algorithm version',
  ];
  const rows: Cell[][] = [header];
  for (const folder of model.folders) {
    for (const g of folder.groups) {
      for (const m of g.measurements) {
        const r = m.result;
        const flagged = FEATURES.filter((f) => g.stat.outliers[f.key]?.has(m.file.id)).map((f) => f.label);
        rows.push([
          model.experimentName,
          folder.info.id,
          num(folder.info.frequencyMHz),
          num(folder.info.gainDb),
          g.label,
          g.kind,
          num(g.conditionValue),
          num(m.cls.replicate),
          m.file.path,
          m.file.txtPath ?? '',
          isValid(r, m.excluded) ? 'yes' : 'no',
          m.excluded ? 'yes' : 'no',
          flagged.join('; '),
          r.status,
          r.statusReason,
          r.first?.source ?? '',
          num(r.first?.start, 1e6),
          num(r.first?.end, 1e6),
          r.first?.baselineSource ?? '',
          num(r.noiseWindow?.[0], 1e6),
          num(r.noiseWindow?.[1], 1e6),
          folder.referenceKey ? (folder.groups.find((x) => x.key === folder.referenceKey)?.label ?? folder.referenceKey) : 'none',
          ...FEATURES.map((f) => num(f.get(r, m.derived), f.scale)),
          num(r.second?.start, 1e6),
          num(r.second?.end, 1e6),
          ALGORITHM_VERSION,
        ]);
      }
    }
  }
  return rows;
}

export function groupStatsTable(model: Model, config: AnalysisConfig): Cell[][] {
  const rows: Cell[][] = [
    [
      'Experiment',
      'Folder',
      'Frequency (MHz)',
      'Gain (dB)',
      'Group',
      `${config.settings.conditionName} (${config.settings.conditionUnit.trim()})`,
      'Feature',
      'Unit',
      'n valid',
      'n total',
      'Mean',
      'SD (n−1)',
      'Median',
      'Min',
      'Max',
      'CV (%)',
      'Mean-waveform value',
      'Excluded files',
      'Algorithm version',
    ],
  ];
  for (const folder of model.folders) {
    for (const g of folder.groups) {
      const excludedFiles = g.measurements.filter((m) => m.excluded).map((m) => m.file.fileName).join('; ');
      for (const f of FEATURES) {
        const d = g.stat.stats[f.key];
        const mf = g.waveforms?.meanFeatures;
        const meanWave = f.key === 'vpp' ? mf?.vpp : f.key === 'rms' ? mf?.rms : f.key === 'tofEnvelopePeak' ? mf?.tofEnvelopePeak : null;
        rows.push([
          model.experimentName,
          folder.info.id,
          num(folder.info.frequencyMHz),
          num(folder.info.gainDb),
          g.label,
          num(g.conditionValue),
          f.label,
          f.unit,
          d.n,
          g.stat.nTotal,
          num(d.mean, f.scale),
          num(d.sd, f.scale),
          num(d.median, f.scale),
          num(d.min, f.scale),
          num(d.max, f.scale),
          num(d.cv),
          num(meanWave ?? null, f.scale),
          excludedFiles,
          ALGORITHM_VERSION,
        ]);
      }
    }
  }
  return rows;
}

export function provenanceTable(model: Model, config: AnalysisConfig, meta: ExperimentMetadata, zipName: string): Cell[][] {
  const rows: Cell[][] = [['Item', 'Value']];
  rows.push(['Exported at', new Date().toISOString()]);
  rows.push(['Algorithm version', ALGORITHM_VERSION]);
  rows.push(['Source archive', zipName]);
  rows.push(['Experiment', model.experimentName]);
  for (const f of METADATA_FIELDS) rows.push([`Metadata: ${f.label}`, meta[f.key] ?? '']);
  rows.push(['Preprocessing', preprocessingDescription(config)]);
  for (const [k, v] of Object.entries(config.settings)) rows.push([`Setting: ${k}`, String(v)]);
  for (const [id, fc] of Object.entries(config.folders)) rows.push([`Folder override: ${id}`, JSON.stringify(fc, (_, v) => (typeof v === 'number' ? Number(v.toPrecision(10)) : v))]);
  for (const [id, fc] of Object.entries(config.files)) if (Object.keys(fc).length) rows.push([`File override: ${id}`, JSON.stringify(fc)]);
  rows.push(['Units', 'Internal SI (s, V, Hz); exported in the units stated in each column header. Signal Energy is ∫x²dt in V²·µs, not acoustic energy (J).']);
  return rows;
}

export function toCsv(rows: Cell[][]): string {
  const cell = (v: Cell) => {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'number' ? (Number.isFinite(v) ? String(v) : '') : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  // BOM so Excel opens UTF-8 (µ, ², Korean) correctly
  return '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

export function workbookSheets(model: Model, config: AnalysisConfig, meta: ExperimentMetadata, zipName: string): Sheet[] {
  return [
    { name: 'Measurements', rows: measurementTable(model, config) },
    { name: 'Group statistics', rows: groupStatsTable(model, config) },
    { name: 'Provenance', rows: provenanceTable(model, config, meta, zipName) },
  ];
}

const f3 = (v: number | null | undefined, scale: number, d: number) => (v === null || v === undefined || !Number.isFinite(v) ? 'N/A' : (v * scale).toFixed(d));

export function markdownSummary(model: Model, config: AnalysisConfig, meta: ExperimentMetadata, zipName: string): string {
  const s = config.settings;
  const out: string[] = [];
  out.push(`# Ultrasonic analysis — ${meta.experimentName || model.experimentName}`, '');
  out.push(`- Source archive: \`${zipName}\``);
  out.push(`- Exported: ${new Date().toISOString()} · algorithm v${ALGORITHM_VERSION}`);
  out.push(`- CSV files: ${model.totalFiles} · groups: ${model.totalGroups} · valid measurements: ${model.totalValid}${model.errors ? ` · files with errors: ${model.errors}` : ''}`);
  const metaLines = METADATA_FIELDS.filter((f) => meta[f.key]).map((f) => `- ${f.label}: ${meta[f.key]}`);
  if (metaLines.length) out.push('', '## Metadata', '', ...metaLines);
  out.push('', '## Method', '', preprocessingDescription(config), '');
  out.push(`TOF method: **${s.tofMethod}**. Group means are means of per-file values (mean ± sample SD, n−1). Vpp of the mean waveform is reported separately.`);
  for (const folder of model.folders) {
    out.push('', `## ${folder.info.name} (${folderLabel(folder.info)})`, '');
    out.push(`Reference group: ${folder.referenceKey ? folder.groups.find((g) => g.key === folder.referenceKey)?.label : 'none'}`, '');
    out.push('| Group | n | Vpp (mV) | RMS (mV) | TOF (µs) | Energy (V²·µs) | SNR (dB) | Dominant f (MHz) | Rel. Vpp (%) | Vpp of mean waveform (mV) |');
    out.push('|---|---|---|---|---|---|---|---|---|---|');
    for (const g of folder.groups) {
      const st = g.stat.stats;
      const ms = (k: string, sc: number, d: number) => `${f3(st[k].mean, sc, d)} ± ${f3(st[k].sd, sc, d)}`;
      out.push(
        `| ${g.label} | ${g.stat.nValid}/${g.stat.nTotal} | ${ms('vpp', 1e3, 2)} | ${ms('rms', 1e3, 2)} | ${ms('tof', 1e6, 4)} | ${ms('energy', 1e6, 4)} | ${ms('snr', 1, 1)} | ${ms('domFreq', 1e-6, 3)} | ${ms('relVpp', 1, 2)} | ${f3(g.waveforms?.meanFeatures?.vpp, 1e3, 2)} |`,
      );
    }
    const excludedList = folder.groups.flatMap((g) => g.measurements.filter((m) => m.excluded).map((m) => m.file.fileName));
    const noEcho = folder.groups.flatMap((g) => g.measurements.filter((m) => m.result.status !== 'ok').map((m) => `${m.file.fileName} (${m.result.status})`));
    if (excludedList.length) out.push('', `Excluded by user: ${excludedList.join(', ')}`);
    if (noEcho.length) out.push('', `No reliable echo / errors: ${noEcho.join(', ')}`);
  }
  out.push('', '## Notes', '');
  out.push('- Vpp/RMS/energy depend on receiver gain: do not compare folders with different gain directly.');
  out.push('- TOF and Vpp alone do not determine sound speed, acoustic impedance or attenuation; thickness, water sound speed (temperature), geometry and reference reflection coefficients are required.');
  out.push('- Signal Energy is ∫x²dt (V²·s), not acoustic energy (J).');
  return out.join('\n') + '\n';
}

export function storedSummary(model: Model): StoredGroupSummary[] {
  const keys = ['vpp', 'rms', 'tof', 'energy', 'peakAmp', 'domFreq', 'xcorrCoef', 'relVpp', 'relShift', 'echoRatio', 'snr', 'centerFreq', 'bw6'];
  return model.folders.flatMap((folder) =>
    folder.groups.map((g) => ({
      folderId: folder.info.id,
      folderName: folder.info.name,
      frequencyMHz: folder.info.frequencyMHz,
      gainDb: folder.info.gainDb,
      groupKey: g.key,
      label: g.label,
      kind: g.kind,
      conditionValue: g.conditionValue,
      nValid: g.stat.nValid,
      nTotal: g.stat.nTotal,
      stats: Object.fromEntries(keys.map((k) => [k, { n: g.stat.stats[k].n, mean: g.stat.stats[k].mean, sd: g.stat.stats[k].sd }])),
      values: Object.fromEntries(
        keys.map((k) => {
          const f = FEATURES.find((x) => x.key === k)!;
          return [k, g.measurements.filter((m) => isValid(m.result, m.excluded)).map((m) => f.get(m.result, m.derived))];
        }),
      ),
    })),
  );
}
