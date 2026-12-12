import { test } from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { classifyFileName, parseFolderName, classificationFromLabel } from '../src/lib/io/classify';
import { ingestZip } from '../src/lib/io/ingest';
import { runAnalysis, effectiveClassification } from '../src/lib/analysis/pipeline';
import { groupStatistics, deriveFolder, isValid } from '../src/lib/analysis/features';
import { DEFAULT_SETTINGS, type AnalysisConfig } from '../src/lib/types';
import { makeRecord, toScopeCsv } from './synthetic';

test('file name classification: concentrations, replicates, references, fallback', () => {
  const a = classifyFileName('2.5_00.csv');
  assert.equal(a.kind, 'sample');
  assert.equal(a.conditionValue, 2.5);
  assert.equal(a.replicate, 0);
  assert.equal(a.groupLabel, 'BIS 2.5%');
  assert.equal(classifyFileName('3.0_04.csv').groupKey, classifyFileName('3_01.csv').groupKey, '3.0 and 3 are the same condition');
  assert.equal(classifyFileName('3.0_04.csv').groupLabel, 'BIS 3.0%');
  assert.equal(classifyFileName('BIS6.0_02.csv').conditionValue, 6);
  assert.equal(classifyFileName('6.0%_3.csv').replicate, 3);
  assert.equal(classifyFileName('HA 1.5 - 2.csv').groupLabel, 'HA 1.5%');
  for (const [name, rep] of [
    ['glass.csv', 0],
    ['glass1.csv', 1],
    ['glass4.csv', 4],
    ['onlyglass_2.csv', 2],
    ['OnlyGlass3.csv', 3],
  ] as const) {
    const c = classifyFileName(name);
    assert.equal(c.groupKey, 'ref:onlyglass', name);
    assert.equal(c.kind, 'reference');
    assert.equal(c.replicate, rep, name);
  }
  assert.equal(classifyFileName('absorber3.csv').groupKey, 'ref:absorber');
  assert.equal(classifyFileName('Absorber.CSV').replicate, 0);
  const u = classifyFileName('sampleA_run7.csv');
  assert.equal(u.kind, 'unknown');
  assert.equal(u.confidence, 'low');
  assert.equal(u.replicate, 7);
  const custom = classifyFileName('2.5_00.csv', 'PEGDA', ' wt%');
  assert.equal(custom.groupLabel, 'PEGDA 2.5 wt%');
  assert.equal(classificationFromLabel('Onlyglass').groupKey, 'ref:onlyglass');
  assert.equal(classificationFromLabel('my group').groupKey, 'user:my group');
});

test('folder name parsing: frequency and gain (no hard-coded folder names)', () => {
  assert.deepEqual(parseFolderName('2.25'), { id: '2.25', name: '2.25', frequencyMHz: 2.25, frequencySource: 'inferred', gainDb: null });
  const g = parseFolderName('10_gain 40');
  assert.equal(g.frequencyMHz, 10);
  assert.equal(g.gainDb, 40);
  const h = parseFolderName('exp/5MHz_gain20dB');
  assert.equal(h.frequencyMHz, 5);
  assert.equal(h.frequencySource, 'unit');
  assert.equal(h.gainDb, 20);
  assert.equal(parseFolderName('water tank').frequencyMHz, null);
});

async function buildSyntheticZip() {
  const zip = new JSZip();
  const root = zip.folder('20990101')!;
  let seed = 100;
  const folders = { '2.25': { f: 2.25e6, echoT: 72e-6 }, '10_gain 40': { f: 10e6, echoT: 58e-6 } };
  for (const [folder, p] of Object.entries(folders)) {
    const dir = root.folder(folder)!;
    const groups: [string, number][] = [
      ['1.0', 0.25],
      ['2.0', 0.2],
      ['glass', 0.3],
      ['absorber', 0],
    ];
    for (const [g, amp] of groups) {
      for (let r = 0; r < 3; r++) {
        const name = g === 'glass' || g === 'absorber' ? `${g}${r === 0 ? '' : r}` : `${g}_0${r}`;
        const rec = makeRecord({
          tEnd: 100e-6,
          echoes: amp ? [{ t: p.echoT + r * 5e-9, f: p.f, amp: amp * (1 + 0.01 * r), sigma: 1.5 / p.f }] : [],
          seed: seed++,
        });
        dir.file(`${name}.csv`, toScopeCsv(rec, { missingLeading: 3, eol: r === 1 ? '\n' : '\r\n' }));
        dir.file(`${name}.txt`, 'ANALOG\nCh 2 Scale 200mV/, Pos 0.0V\n\nACQUISITION\nMode Averaging, # Avgs 4\n');
      }
    }
  }
  root.folder('2.25')!.file('broken.csv', 'this is not,a scope,export\nat all,,\n');
  root.folder('2.25')!.file('notes.txt', 'orphan note');
  zip.file('__MACOSX/20990101/._2.5_00.csv', 'junk');
  zip.file('20990101/readme.md', '# not data');
  return zip.generateAsync({ type: 'uint8array' });
}

test('synthetic ZIP: recursive discovery, grouping, TXT pairing, error isolation, analysis', async () => {
  const bytes = await buildSyntheticZip();
  const res = await ingestZip(bytes, 'synthetic.zip', { txColumn: null, rxColumn: null, conditionName: 'BIS', conditionUnit: '%' });
  const inv = res.inventory;
  assert.equal(inv.experimentName, '20990101');
  assert.deepEqual(
    inv.folders.map((f) => f.id),
    ['2.25', '10_gain 40'],
    'numeric-aware order',
  );
  assert.equal(inv.files.length, 25, '24 valid + 1 broken CSV');
  assert.equal(inv.files.filter((f) => f.parseStatus === 'error').length, 1);
  assert.equal(inv.files.find((f) => f.fileName === 'broken.csv')!.parseStatus, 'error');
  assert.equal(inv.files.filter((f) => f.txtPath).length, 24);
  assert.deepEqual(inv.orphanTxt, ['20990101/2.25/notes.txt']);
  assert.ok(inv.ignored.some((i) => i.path.startsWith('__MACOSX')));
  assert.ok(inv.ignored.some((i) => i.path.endsWith('readme.md')));

  const config: AnalysisConfig = { settings: { ...DEFAULT_SETTINGS }, folders: {}, files: {} };
  const out = runAnalysis(inv, res.signals, config);
  for (const folder of ['2.25', '10_gain 40']) {
    const ms = out.measurements.filter((m) => m.folderId === folder && m.status !== 'error');
    const groups = new Set(ms.map((m) => m.groupKey));
    assert.deepEqual([...groups].sort(), ['c:bis:1', 'c:bis:2', 'ref:absorber', 'ref:onlyglass']);
    for (const g of groups) assert.equal(ms.filter((m) => m.groupKey === g).length, 3, `${folder} ${g}`);
    // echoes detected where they exist, "No Reliable Echo" where they do not
    for (const m of ms) {
      if (m.groupKey === 'ref:absorber') assert.equal(m.status, 'no-echo', m.id);
      else assert.equal(m.status, 'ok', `${m.id}: ${m.statusReason}`);
    }
    assert.equal(out.referenceByFolder[folder], 'ref:onlyglass');
  }
  // the broken file is reported, everything else analysed
  const broken = out.measurements.find((m) => m.id.endsWith('broken.csv'))!;
  assert.equal(broken.status, 'error');

  // group statistics: Vpp per measurement then mean; exclusion updates n
  const excluded = new Set<string>();
  const ex = (id: string) => excluded.has(id);
  const d = deriveFolder(out, '2.25', ex);
  const st = groupStatistics(out, '2.25', 'c:bis:1', ex, d, 'mad', 3.5, 1.5);
  assert.equal(st.nValid, 3);
  const vpps = out.measurements.filter((m) => m.folderId === '2.25' && m.groupKey === 'c:bis:1').map((m) => m.first!.vpp);
  assert.ok(Math.abs(st.stats.vpp.mean! - vpps.reduce((a, b) => a + b, 0) / 3) < 1e-15);
  const firstId = out.measurements.find((m) => m.folderId === '2.25' && m.groupKey === 'c:bis:1')!.id;
  excluded.add(firstId);
  const st2 = groupStatistics(out, '2.25', 'c:bis:1', ex, d, 'mad', 3.5, 1.5);
  assert.equal(st2.nValid, 2);
  assert.equal(isValid(out.measurements.find((m) => m.id === firstId)!, true), false);

  // relative Vpp of the reference group itself averages to 0 %
  const refIds = out.measurements.filter((m) => m.folderId === '2.25' && m.groupKey === 'ref:onlyglass');
  const rel = refIds.map((m) => d.get(m.id)!.relVppPct!);
  assert.ok(Math.abs(rel.reduce((a, b) => a + b, 0)) < 1e-9);

  // TOF: echoes were placed at 72 µs (+ r·5 ns) with t0 = 0
  const g = out.measurements.filter((m) => m.folderId === '2.25' && m.groupKey === 'ref:onlyglass');
  for (const m of g) assert.ok(Math.abs(m.first!.tofEnvelopePeak! - 72e-6) < 0.05e-6);
  // xcorr against the reference group mean: coefficient ≈ 1 for the reference members
  for (const m of g) assert.ok(m.first!.xcorrCoef! > 0.99);

  // manual group reassignment through config
  const id = inv.files.find((f) => f.fileName === '1.0_02.csv' && f.folderId === '2.25')!;
  const cfg2: AnalysisConfig = { ...config, files: { [id.id]: { groupLabel: 'Onlyglass' } } };
  assert.equal(effectiveClassification(id, cfg2).groupKey, 'ref:onlyglass');
  const out2 = runAnalysis(inv, res.signals, cfg2);
  assert.equal(out2.measurements.filter((m) => m.folderId === '2.25' && m.groupKey === 'ref:onlyglass').length, 4);

  // folder common window overrides detection for every file in the folder
  const cfg3: AnalysisConfig = { ...config, folders: { '2.25': { commonWindow: [70e-6, 74e-6] } } };
  const out3 = runAnalysis(inv, res.signals, cfg3);
  for (const m of out3.measurements.filter((x) => x.folderId === '2.25' && x.first)) {
    assert.equal(m.first!.source, 'folder-common');
    assert.ok(Math.abs(m.first!.start - 70e-6) < 2e-8 && Math.abs(m.first!.end - 74e-6) < 2e-8);
  }
});
