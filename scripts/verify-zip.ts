// Local verification of a real experiment ZIP with the exact analysis modules used by the web app.
// The ZIP path is passed on the command line; no data is copied into the repository.
//
//   npm run verify:zip -- /path/to/experiment.zip [--json out.json] [--expect-total 80 --expect-per-folder 40 --expect-per-group 5]
//
// Prints file counts per folder/group, echo detection status and key features. With --json the per-measurement
// windows and features are written to a file of your choice (keep it outside the repository).

import fs from 'node:fs';
import path from 'node:path';
import { ingestZip } from '../src/lib/io/ingest';
import { runAnalysis, effectiveClassification } from '../src/lib/analysis/pipeline';
import { DEFAULT_SETTINGS, type AnalysisConfig } from '../src/lib/types';
import { describe } from '../src/lib/analysis/stats';

const args = process.argv.slice(2);
const zipPath = args.find((a) => !a.startsWith('--') && /\.zip$/i.test(a));
if (!zipPath) {
  console.error('usage: verify-zip <file.zip> [--json out.json] [--expect-total N] [--expect-per-folder N] [--expect-per-group N]');
  process.exit(2);
}
const opt = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const buf = fs.readFileSync(zipPath);
const t0 = Date.now();
const { inventory, signals } = await ingestZip(new Uint8Array(buf), path.basename(zipPath), {
  txColumn: null,
  rxColumn: null,
  conditionName: DEFAULT_SETTINGS.conditionName,
  conditionUnit: DEFAULT_SETTINGS.conditionUnit,
});
const config: AnalysisConfig = { settings: { ...DEFAULT_SETTINGS }, folders: {}, files: {} };
const out = runAnalysis(inventory, signals, config);
console.log(`Experiment: ${inventory.experimentName}   (ingest+analysis ${Date.now() - t0} ms, analysis ${out.durationMs} ms)`);
console.log(`CSV files: ${inventory.files.length}  parse errors: ${inventory.files.filter((f) => f.parseStatus === 'error').length}  orphan TXT: ${inventory.orphanTxt.length}  ignored: ${inventory.ignored.length}`);

let failures = 0;
const check = (cond: boolean, msg: string) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!cond) failures++;
};
const expTotal = opt('--expect-total');
if (expTotal) check(inventory.files.length === Number(expTotal), `total CSV = ${inventory.files.length} (expected ${expTotal})`);

for (const folder of inventory.folders) {
  const files = inventory.files.filter((f) => f.folderId === folder.id);
  console.log(`\n=== Folder "${folder.id}"  freq=${folder.frequencyMHz ?? '?'} MHz (${folder.frequencySource})  gain=${folder.gainDb ?? '?'} dB  CSV=${files.length}  TXT linked=${files.filter((f) => f.txtPath).length}`);
  const ef = opt('--expect-per-folder');
  if (ef) check(files.length === Number(ef), `folder "${folder.id}" has ${files.length} CSV (expected ${ef})`);
  const groups = new Map<string, typeof files>();
  for (const f of files) {
    const k = effectiveClassification(f, config).groupKey;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(f);
  }
  console.log(`groups: ${groups.size}`);
  for (const [k, gf] of groups) {
    const ms = out.measurements.filter((m) => m.folderId === folder.id && m.groupKey === k);
    const label = gf[0].classification.groupLabel;
    const eg = opt('--expect-per-group');
    if (eg) check(gf.length === Number(eg), `  ${label}: ${gf.length} replicates (expected ${eg})`);
    const vpp = describe(ms.map((m) => m.first?.vpp ?? null));
    const tof = describe(ms.map((m) => m.first?.tof ?? null));
    const rms = describe(ms.map((m) => m.first?.rms ?? null));
    const st = ms.map((m) => (m.status === 'ok' ? 'ok' : m.status)).join(',');
    console.log(
      `  ${label.padEnd(12)} n=${gf.length} reps=[${gf.map((f) => f.classification.replicate).join(',')}] status=[${st}]  ` +
        `Vpp=${vpp.mean !== null ? (vpp.mean * 1e3).toFixed(2) : 'N/A'}±${vpp.sd !== null ? (vpp.sd * 1e3).toFixed(2) : 'N/A'} mV  ` +
        `RMS=${rms.mean !== null ? (rms.mean * 1e3).toFixed(2) : 'N/A'} mV  TOF=${tof.mean !== null ? (tof.mean * 1e6).toFixed(3) : 'N/A'}±${tof.sd !== null ? (tof.sd * 1e9).toFixed(1) : 'N/A'} ns(sd)  ` +
        `win=${ms[0].first ? `${(ms[0].first.start * 1e6).toFixed(2)}–${(ms[0].first.end * 1e6).toFixed(2)} µs` : 'none'}`,
    );
  }
}

const jsonPath = opt('--json');
if (jsonPath) {
  const rows = out.measurements.map((m) => ({
    id: m.id,
    folder: m.folderId,
    group: m.groupKey,
    status: m.status,
    reason: m.statusReason,
    t0: m.t0,
    baseline: m.baseline,
    noiseRms: m.noiseRms,
    noiseWindow: m.noiseWindow,
    first: m.first ? { ...m.first, spectral: m.first.spectral } : null,
    second: m.second ? { start: m.second.start, end: m.second.end, vpp: m.second.vpp } : null,
  }));
  fs.writeFileSync(jsonPath, JSON.stringify(rows, null, 1));
  console.log(`\nwrote ${rows.length} rows to ${jsonPath}`);
}
if (failures) {
  console.log(`\n${failures} check(s) FAILED`);
  process.exit(1);
}
