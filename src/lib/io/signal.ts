// Turns a parsed CSV table into a clean, analysis-ready signal (t, tx, rx) and records
// data-quality findings. The parsed table itself is left untouched.

import type { CsvTable } from './csv';
import type { QualityCheck } from '../types';

export interface CleanSignal {
  t: Float64Array; // s, strictly increasing
  tx: Float64Array | null; // V (CH1, transmit reference); may contain NaN
  rx: Float64Array; // V (CH2, received echo); finite
  dt: number; // median sample interval (s)
  txColumn: number | null;
  rxColumn: number;
  timeColumn: number;
  droppedRows: number;
  quality: QualityCheck[];
}

const TIME_NAMES = /^(x-axis|time|t|second|seconds|sec|s|time\s*\(s\))$/i;

export function pickColumns(names: string[], txOverride: number | null, rxOverride: number | null): { time: number; tx: number | null; rx: number } {
  const n = names.length;
  let time = names.findIndex((c) => TIME_NAMES.test(c.trim()));
  if (time < 0) time = 0;
  const channels = Array.from({ length: n }, (_, i) => i).filter((i) => i !== time);
  const byName = (re: RegExp) => channels.find((i) => re.test(names[i].trim()));
  let tx = byName(/^(1|ch\s*1|channel\s*1|chan\s*1)$/i) ?? null;
  let rx = byName(/^(2|ch\s*2|channel\s*2|chan\s*2)$/i) ?? null;
  if (rx === null) rx = channels.length >= 2 ? channels[1] : channels[0];
  if (tx === null) tx = channels.length >= 2 ? channels[0] : null;
  if (txOverride !== null && txOverride >= 0 && txOverride < n) tx = txOverride;
  if (rxOverride !== null && rxOverride >= 0 && rxOverride < n) rx = rxOverride;
  if (rx === undefined || rx === null) throw new Error('No signal column found');
  return { time, tx: tx === rx ? null : tx, rx };
}

export function median(values: ArrayLike<number>): number {
  const a = Array.from(values).filter(Number.isFinite).sort((x, y) => x - y);
  if (a.length === 0) return NaN;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

export function buildSignal(table: CsvTable, txOverride: number | null = null, rxOverride: number | null = null): CleanSignal {
  const quality: QualityCheck[] = [];
  const cols = pickColumns(table.columnNames, txOverride, rxOverride);
  const tRaw = table.columns[cols.time];
  const rxRaw = table.columns[cols.rx];
  const txRaw = cols.tx !== null ? table.columns[cols.tx] : null;
  const n = table.dataRows;

  // unit sanity
  const unitIssues = [cols.time, cols.rx, ...(cols.tx !== null ? [cols.tx] : [])].filter((c) => !table.unitKnown[c]);
  if (unitIssues.length) {
    quality.push({
      id: 'units',
      level: 'info',
      message: `Unit row missing or unrecognised for column(s) ${unitIssues.map((c) => `"${table.columnNames[c]}"`).join(', ')} — assumed seconds / volts.`,
    });
  }

  // ---- missing values
  let missingRows = 0;
  let txMissingOnly = 0;
  const keep = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const ok = Number.isFinite(tRaw[i]) && Number.isFinite(rxRaw[i]);
    if (!ok) missingRows++;
    else if (txRaw && !Number.isFinite(txRaw[i])) txMissingOnly++;
    keep[i] = ok ? 1 : 0;
  }
  const invalidTotal = table.invalidByColumn.reduce((a, b) => a + b, 0);
  const missFrac = n ? missingRows / n : 1;
  quality.push({
    id: 'missing',
    level: missingRows === 0 && invalidTotal === 0 ? 'ok' : missFrac > 0.01 || invalidTotal > 0 ? 'warn' : 'info',
    message:
      missingRows === 0 && invalidTotal === 0
        ? 'No missing values'
        : `${missingRows} of ${n} rows missing time or CH2 (${(missFrac * 100).toFixed(2)} %) were skipped` +
          (txMissingOnly ? `; ${txMissingOnly} rows missing CH1 only` : '') +
          (invalidTotal ? `; ${invalidTotal} non-numeric fields` : '') +
          (table.raggedRows ? `; ${table.raggedRows} rows with wrong field count` : ''),
  });

  // ---- collect kept rows
  let m = 0;
  for (let i = 0; i < n; i++) m += keep[i];
  if (m < 16) throw new Error(`Only ${m} valid samples — cannot analyse`);
  let idx = new Uint32Array(m);
  for (let i = 0, k = 0; i < n; i++) if (keep[i]) idx[k++] = i;

  // ---- time axis: monotonic? duplicates?
  let nonIncreasing = 0;
  for (let k = 1; k < m; k++) if (!(tRaw[idx[k]] > tRaw[idx[k - 1]])) nonIncreasing++;
  let duplicates = 0;
  let sorted = false;
  if (nonIncreasing > 0) {
    const order = Array.from(idx).sort((a, b) => tRaw[a] - tRaw[b] || a - b);
    const dedup: number[] = [];
    for (const i of order) {
      if (dedup.length && tRaw[i] === tRaw[dedup[dedup.length - 1]]) duplicates++;
      else dedup.push(i);
    }
    sorted = order.some((v, k) => v !== idx[k]);
    idx = Uint32Array.from(dedup);
    m = idx.length;
  }
  quality.push({
    id: 'time-axis',
    level: sorted ? 'warn' : 'ok',
    message: sorted ? 'Time axis was not monotonic — samples were sorted by time for analysis (original file unchanged)' : 'Time axis strictly increasing',
  });
  quality.push({
    id: 'duplicates',
    level: duplicates ? 'warn' : 'ok',
    message: duplicates ? `${duplicates} duplicate time stamps removed (first occurrence kept)` : 'No duplicate samples',
  });

  const t = new Float64Array(m);
  const rx = new Float64Array(m);
  const tx = txRaw ? new Float64Array(m) : null;
  for (let k = 0; k < m; k++) {
    t[k] = tRaw[idx[k]];
    rx[k] = rxRaw[idx[k]];
    if (tx && txRaw) tx[k] = txRaw[idx[k]];
  }

  // ---- sampling interval
  const dts = new Float64Array(m - 1);
  for (let k = 1; k < m; k++) dts[k - 1] = t[k] - t[k - 1];
  const dt = median(dts);
  let maxDev = 0;
  let gaps = 0;
  for (const d of dts) {
    const dev = Math.abs(d - dt) / dt;
    if (dev > maxDev) maxDev = dev;
    if (d > 1.5 * dt) gaps++;
  }
  quality.push({
    id: 'sampling',
    level: maxDev > 0.01 ? 'warn' : 'ok',
    message:
      `Δt = ${(dt * 1e9).toFixed(3)} ns (fs = ${(1 / dt / 1e6).toFixed(2)} MHz), max deviation ${(maxDev * 100).toFixed(3)} %` +
      (gaps ? `, ${gaps} gap(s) > 1.5·Δt (missing samples)` : ''),
  });

  return { t, tx, rx, dt, txColumn: cols.tx, rxColumn: cols.rx, timeColumn: cols.time, droppedRows: n - m, quality };
}

/** Detect saturation: ≥3 consecutive samples sitting exactly at the record's max or min. */
export function detectClipLevels(y: Float64Array): { hi: number | null; lo: number | null } {
  let max = -Infinity;
  let min = Infinity;
  for (const v of y) {
    if (v > max) max = v;
    if (v < min) min = v;
  }
  const runAt = (level: number) => {
    let run = 0;
    for (const v of y) {
      run = v === level ? run + 1 : 0;
      if (run >= 3) return true;
    }
    return false;
  };
  return { hi: runAt(max) ? max : null, lo: runAt(min) ? min : null };
}
