import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../state/store';
import { href, navigate } from '../state/router';
import { Card, PageHeader, Badge, Button, Select, Swatch, NumberField, EmptyState, Notice, Help, th, td, tdNum } from '../components/ui';
import { Chart } from '../components/charts/Chart';
import { alignLabel, folderMeansSpec, groupOverlaySpec, MV, toDisplay, US } from '../components/charts/specs';
import type { ChartSpec, Series } from '../components/charts/render';
import { folderLabel, type FolderView, type GroupView, type Model } from '../lib/analysis/model';
import { FEATURE_BY_KEY, isValid } from '../lib/analysis/features';
import { groupStyle } from '../lib/colors';
import { fmt, usToS } from '../lib/units';
import type { AlignMode, FolderConfig, Range } from '../lib/types';

const alignOptions = (['raw', 'peak', 'xcorr'] as AlignMode[]).map((v) => ({ value: v, label: alignLabel[v] }));

function meanSd(g: GroupView, key: string) {
  const f = FEATURE_BY_KEY[key];
  const s = g.stat.stats[key];
  return `${fmt(s.mean !== null ? s.mean * f.scale : null, f.digits)} ± ${fmt(s.sd !== null ? s.sd * f.scale : null, f.digits)} ${f.unit}`;
}

export function WaveformPage({ params }: { params: string[] }) {
  const { model } = useApp();
  if (!model) return <EmptyState title="No experiment loaded">Upload a ZIP under Upload Data.</EmptyState>;
  const folder = params[0] !== undefined ? model.folders.find((f) => f.info.id === params[0]) : undefined;
  if (params.length && !folder) return <EmptyState title={`Folder "${params[0]}" not found`} />;
  if (!folder) return <FolderList model={model} />;
  const group = params[1] !== undefined ? folder.groups.find((g) => g.key === params[1]) : undefined;
  if (params[1] !== undefined && !group) return <EmptyState title={`Group "${params[1]}" not found`} />;
  return group ? <GroupDetail model={model} folder={folder} group={group} /> : <FolderDetail model={model} folder={folder} />;
}

function FolderList({ model }: { model: Model }) {
  return (
    <>
      <PageHeader title="Waveform Analysis" subtitle="Select a frequency / condition folder." />
      <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
        {model.folders.map((f) => (
          <a key={f.info.id} href={href('waveform', f.info.id)} className="block border border-neutral-200 rounded-sm p-4 hover:border-navy-700">
            <div className="font-semibold">{f.info.name}</div>
            <div className="text-sm text-neutral-600">{folderLabel(f.info)}</div>
            <div className="text-xs text-neutral-500 mt-1">
              {f.files} CSV · {f.groups.length} groups · {f.valid} valid
            </div>
          </a>
        ))}
      </div>
    </>
  );
}

const usRange = (r: Range | undefined) => (r ? `${fmt(r[0] * 1e6, 3)}–${fmt(r[1] * 1e6, 3)} µs` : 'auto');

function FolderDetail({ model, folder }: { model: Model; folder: FolderView }) {
  const { alignMode, setAlignMode, config, updateConfig } = useApp();
  const [sel, setSel] = useState<[number, number] | null>(null); // µs
  const fc: FolderConfig = config.folders[folder.info.id] ?? {};
  const setFc = (patch: Partial<FolderConfig>) =>
    updateConfig((c) => {
      const cur = { ...(c.folders[folder.info.id] ?? {}), ...patch } as FolderConfig;
      for (const k of Object.keys(patch) as (keyof FolderConfig)[]) if (patch[k] === undefined) delete cur[k];
      return { ...c, folders: { ...c.folders, [folder.info.id]: cur } };
    });
  const selS: Range | null = sel ? [usToS(sel[0]), usToS(sel[1])] : null;

  const spec = useMemo<ChartSpec>(() => {
    const s = folderMeansSpec(folder.groups, model.groupColorKeys, alignMode, `Group mean First Echo — ${folder.info.name}`);
    const regions: NonNullable<NonNullable<ChartSpec['annotations']>['regions']> = [];
    if (fc.commonWindow) regions.push({ x0: fc.commonWindow[0] * US, x1: fc.commonWindow[1] * US, label: 'common window', color: '#1b3a73', opacity: 0.1 });
    if (fc.firstSearch) regions.push({ x0: fc.firstSearch[0] * US, x1: fc.firstSearch[1] * US, label: '1st echo search', color: '#6b7280', opacity: 0.06 });
    return { ...s, annotations: { regions } };
  }, [folder, model.groupColorKeys, alignMode, fc.commonWindow, fc.firstSearch]);

  const refOptions = [{ value: '__auto', label: 'Auto (Onlyglass if present)' }, { value: '__none', label: 'None' }, ...folder.groups.map((g) => ({ value: g.key, label: g.label }))];
  const refValue = fc.referenceGroupKey === null ? '__none' : (fc.referenceGroupKey ?? '__auto');
  const RangeRow = ({ label, value, field, help }: { label: string; value: Range | undefined; field: 'commonWindow' | 'firstSearch' | 'secondSearch' | 'noise'; help: string }) => (
    <div className="flex flex-wrap items-center gap-2 py-1.5 border-b border-neutral-100 last:border-0 text-sm">
      <span className="w-48 text-neutral-700">
        {label}
        <Help text={help} />
      </span>
      <span className="w-44 font-mono text-[12px]">{usRange(value)}</span>
      <Button small disabled={!selS} onClick={() => selS && setFc({ [field]: selS })}>
        Set from selection
      </Button>
      <RangeInputs value={value} onChange={(r) => setFc({ [field]: r ?? undefined })} />
      {value && (
        <Button small variant="ghost" onClick={() => setFc({ [field]: undefined })}>
          Reset to auto
        </Button>
      )}
    </div>
  );

  return (
    <>
      <PageHeader
        title={`${folder.info.name}`}
        subtitle={`${folderLabel(folder.info)} · ${folder.files} CSV · ${folder.groups.length} sample groups · ${folder.valid} valid measurements`}
        crumbs={[{ label: 'Waveform Analysis', href: href('waveform') }, { label: folder.info.name }]}
        actions={
          <>
            <Select label="Alignment" value={alignMode} onChange={setAlignMode} options={alignOptions} />
            <Select
              label="Reference group"
              value={refValue}
              onChange={(v) => setFc({ referenceGroupKey: v === '__auto' ? undefined : v === '__none' ? null : v })}
              options={refOptions}
            />
          </>
        }
      />
      {alignMode !== 'raw' && (
        <div className="mb-4">
          <Notice level="info">Aligned waveforms are for shape comparison only. TOF and all measurement values are always computed on the raw time axis.</Notice>
        </div>
      )}
      <Card title="Analysis windows for this folder" subtitle="Drag on the chart with 'Select range' to pick a time range, then apply it. Changes re-run the analysis for all files in this folder." className="mb-5">
        <Chart spec={spec} height={320} onSelectRange={(r) => setSel(r)} selection={sel} exportName={`${model.experimentName}_${folder.info.name}_group_means`} />
        <div className="mt-2 text-xs text-neutral-600">Selection: {sel ? `${fmt(sel[0], 3)}–${fmt(sel[1], 3)} µs` : 'none'}</div>
        <div className="mt-2">
          <RangeRow label="Common analysis window" value={fc.commonWindow} field="commonWindow" help="Fixed first-echo window used for every file in this folder (overrides automatic detection; individual file windows still take precedence)." />
          <RangeRow label="First Echo search range" value={fc.firstSearch} field="firstSearch" help="Automatic detection only searches inside this range. Leave on auto to search everything after the main-bang ringing." />
          <RangeRow label="Second Echo search range" value={fc.secondSearch} field="secondSearch" help="Default: around t0 + 2 × first-echo TOF." />
          <RangeRow label="Noise window" value={fc.noise} field="noise" help="Region without echoes used for baseline (DC offset) and noise RMS (SNR, detection threshold). Default: pre-trigger record up to t0 − guard." />
          <div className="flex flex-wrap items-center gap-2 py-1.5 text-sm">
            <span className="w-48 text-neutral-700">
              Custom windows
              <Help text="Additional named windows; every feature is computed in each of them and shown on the measurement page and in exports." />
            </span>
            <span className="flex flex-wrap gap-1">
              {(fc.extraWindows ?? []).map((w) => (
                <Badge key={w.id}>
                  {w.name}: {usRange(w.range)}{' '}
                  <button className="ml-1 text-red-700" onClick={() => setFc({ extraWindows: (fc.extraWindows ?? []).filter((x) => x.id !== w.id) })} aria-label={`Remove ${w.name}`}>
                    ×
                  </button>
                </Badge>
              ))}
            </span>
            <Button small disabled={!selS} onClick={() => selS && setFc({ extraWindows: [...(fc.extraWindows ?? []), { id: `w${Date.now().toString(36)}`, name: `Custom ${(fc.extraWindows?.length ?? 0) + 1}`, range: selS }] })}>
              Add selection as custom window
            </Button>
          </div>
        </div>
      </Card>

      <div className="grid md:grid-cols-2 2xl:grid-cols-3 gap-4">
        {folder.groups.map((g) => {
          const st = groupStyle(g.key, model.groupColorKeys);
          const noEcho = g.measurements.filter((m) => m.result.status === 'no-echo').length;
          const errors = g.measurements.filter((m) => m.result.status === 'error').length;
          return (
            <Card
              key={g.key}
              title={
                <span className="inline-flex items-center gap-2">
                  <Swatch color={st.color} dash={st.dash} /> {g.label}
                  {g.key === folder.referenceKey && <Badge tone="navy">reference</Badge>}
                </span>
              }
              subtitle={`${g.measurements.length} measurements · ${g.stat.nValid} valid`}
              actions={
                <Button small onClick={() => navigate('waveform', folder.info.id, g.key)}>
                  View Details
                </Button>
              }
            >
              {(noEcho > 0 || errors > 0) && (
                <div className="mb-2 flex gap-1">
                  {noEcho > 0 && <Badge tone="warn">{noEcho} No Reliable Echo</Badge>}
                  {errors > 0 && <Badge tone="warn">{errors} error</Badge>}
                </div>
              )}
              <Chart spec={groupOverlaySpec(g, model.groupColorKeys, alignMode)} height={230} exportName={`${folder.info.name}_${g.label}_overlay`} />
              <dl className="grid grid-cols-3 gap-2 mt-3 text-xs">
                {[
                  ['Mean Vpp ± SD', meanSd(g, 'vpp')],
                  ['Mean RMS ± SD', meanSd(g, 'rms')],
                  ['Mean TOF ± SD', meanSd(g, 'tof')],
                ].map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-neutral-500">{k}</dt>
                    <dd className="font-mono text-[12px] text-neutral-900">{v}</dd>
                  </div>
                ))}
              </dl>
            </Card>
          );
        })}
      </div>
    </>
  );
}

export function RangeInputs({ value, onChange }: { value: Range | undefined; onChange: (r: Range | null) => void }) {
  const [a, setA] = useState<number | null>(value ? value[0] * 1e6 : null);
  const [b, setB] = useState<number | null>(value ? value[1] * 1e6 : null);
  useEffect(() => {
    setA(value ? value[0] * 1e6 : null);
    setB(value ? value[1] * 1e6 : null);
  }, [value]);
  const commit = (na: number | null, nb: number | null) => {
    if (na !== null && nb !== null && nb > na) onChange([usToS(na), usToS(nb)]);
  };
  return (
    <span className="inline-flex items-center gap-1">
      <NumberField value={a} width="w-20" placeholder="start" onChange={(v) => (setA(v), commit(v, b))} />
      <span className="text-neutral-400">–</span>
      <NumberField value={b} width="w-20" placeholder="end" unit="µs" onChange={(v) => (setB(v), commit(a, v))} />
    </span>
  );
}

function GroupDetail({ model, folder, group }: { model: Model; folder: FolderView; group: GroupView }) {
  const { alignMode, setAlignMode, updateConfig, config } = useApp();
  const [compare, setCompare] = useState(false);
  const st = groupStyle(group.key, model.groupColorKeys);
  const w = group.waveforms;
  const base = `${folder.info.name}_${group.label}`;

  const envSpec = useMemo<ChartSpec>(() => {
    const series: Series[] = group.measurements
      .filter((m) => m.result.echoDisplay)
      .map((m, i) => ({ kind: 'line' as const, id: m.file.id, name: m.file.stem, x: toDisplay(m.result.echoDisplay!.t, US), y: toDisplay(m.result.echoDisplay!.env, MV), color: m.excluded ? '#9ca3af' : st.color, width: 1.2, opacity: 0.7, legendGroup: 'env', showInLegend: i === 0, legendLabel: 'Envelope (each file)' }));
    return { title: 'Envelope (Hilbert, smoothed)', xLabel: 'Time (µs)', yLabel: 'Envelope (mV)', series };
  }, [group, st.color]);

  const toggle = (id: string, excluded: boolean) =>
    updateConfig((c) => ({ ...c, files: { ...c.files, [id]: { ...(c.files[id] ?? {}), excluded } } }));

  const cols: { key: string; label: string }[] = [
    { key: 'vmax', label: 'Vmax (mV)' },
    { key: 'vmin', label: 'Vmin (mV)' },
    { key: 'vpp', label: 'Vpp (mV)' },
    { key: 'rms', label: 'RMS (mV)' },
    { key: 'tof', label: 'TOF (µs)' },
    { key: 'peakTime', label: 'Peak Time (µs)' },
    { key: 'energy', label: 'Energy (V²·µs)' },
    { key: 'snr', label: 'SNR (dB)' },
  ];
  const statRow = (label: string, pick: (k: string) => number | null, digitsOverride?: number) => (
    <tr className="bg-neutral-50 font-medium">
      <td className={td} colSpan={2}>
        {label}
      </td>
      {cols.map((c) => {
        const f = FEATURE_BY_KEY[c.key];
        const v = pick(c.key);
        return (
          <td key={c.key} className={tdNum}>
            {fmt(v !== null && digitsOverride === undefined ? v * f.scale : v, digitsOverride ?? f.digits)}
          </td>
        );
      })}
      <td className={td} colSpan={2} />
    </tr>
  );

  return (
    <>
      <PageHeader
        title={
          <span className="inline-flex items-center gap-2">
            <Swatch color={st.color} dash={st.dash} /> {group.label}
          </span>
        }
        subtitle={`${folder.info.name} (${folderLabel(folder.info)}) · ${group.measurements.length} measurements · ${group.stat.nValid} valid${w ? ` · mean waveform from ${w.nUsed} file(s)` : ''}`}
        crumbs={[{ label: 'Waveform Analysis', href: href('waveform') }, { label: folder.info.name, href: href('waveform', folder.info.id) }, { label: group.label }]}
        actions={
          <>
            <Select label="Alignment" value={alignMode} onChange={setAlignMode} options={alignOptions} />
            <label className="text-xs text-neutral-600 inline-flex items-center gap-1.5">
              <input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} /> compare before / after alignment
            </label>
          </>
        }
      />
      {w?.windowSource === 'folder-fallback' && (
        <div className="mb-4">
          <Notice level="warn" title="No Reliable Echo in this group">
            None of the measurements has a detectable first echo. The waveforms are shown in the folder's typical echo window for reference only; features are N/A unless you set a manual window.
          </Notice>
        </div>
      )}
      {compare && alignMode !== 'raw' ? (
        <div className="grid lg:grid-cols-2 gap-4 mb-4">
          <Card title="Before: raw time axis">
            <Chart spec={groupOverlaySpec(group, model.groupColorKeys, 'raw', { title: `${group.label} — raw` })} height={320} exportName={`${base}_overlay_raw`} />
          </Card>
          <Card title={`After: ${alignLabel[alignMode]}`}>
            <Chart spec={groupOverlaySpec(group, model.groupColorKeys, alignMode, { title: `${group.label} — ${alignLabel[alignMode]}` })} height={320} exportName={`${base}_overlay_${alignMode}`} />
          </Card>
        </div>
      ) : null}
      <div className="grid lg:grid-cols-2 gap-4">
        <Card title="Overlay Waveform" subtitle="All replicates (thin) and the mean (thick)">
          <Chart spec={groupOverlaySpec(group, model.groupColorKeys, alignMode, { title: `${group.label} — overlay` })} height={320} exportName={`${base}_overlay`} />
        </Card>
        <Card title="Mean Waveform" subtitle={w?.meanFeatures ? `Vpp of mean waveform ${fmt(w.meanFeatures.vpp * 1e3, 2)} mV (≠ mean of individual Vpp ${fmt((group.stat.stats.vpp.mean ?? NaN) * 1e3, 2)} mV)` : undefined}>
          <Chart spec={groupOverlaySpec(group, model.groupColorKeys, alignMode, { title: `${group.label} — mean waveform`, showIndividual: false })} height={320} exportName={`${base}_mean`} />
        </Card>
        <Card title="Mean ± SD" subtitle="Point-wise sample SD across included replicates">
          <Chart spec={groupOverlaySpec(group, model.groupColorKeys, alignMode, { title: `${group.label} — mean ± SD`, showIndividual: false, showSd: true })} height={320} exportName={`${base}_mean_sd`} />
        </Card>
        <Card title="Envelope">
          <Chart spec={envSpec} height={320} exportName={`${base}_envelope`} />
        </Card>
      </div>

      {alignMode !== 'raw' && w && (
        <Card title={`Applied time shifts — ${alignLabel[alignMode]}`} className="mt-4" subtitle="Shift subtracted from each waveform's time axis for display. Not used for TOF.">
          <table className="text-sm">
            <thead>
              <tr>
                <th className={th}>File</th>
                <th className={`${th} text-right`}>Shift (ns)</th>
                {alignMode === 'xcorr' && <th className={`${th} text-right`}>Correlation r</th>}
              </tr>
            </thead>
            <tbody>
              {w.memberIds.map((id, i) => (
                <tr key={id}>
                  <td className={td}>{id.split('/').pop()}</td>
                  <td className={tdNum}>{fmt(alignMode === 'peak' ? (w.shifts.peak[i] ?? NaN) * 1e9 : (w.shifts.xcorr[i] ?? NaN) * 1e9, 2)}</td>
                  {alignMode === 'xcorr' && <td className={tdNum}>{fmt(w.shifts.xcorrCoef[i], 4)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <h2 className="text-sm font-semibold mt-6 mb-2">Individual Waveforms</h2>
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5 gap-3">
        {group.measurements.map((m) => {
          const d = m.result.echoDisplay;
          const spec: ChartSpec = {
            title: m.file.stem,
            xLabel: 'Time (µs)',
            yLabel: 'mV',
            legend: false,
            series: d
              ? [
                  { kind: 'line', id: 'x', name: 'CH2', x: toDisplay(d.t, US), y: toDisplay(d.x, MV), color: m.excluded ? '#9ca3af' : st.color, width: 1.2 },
                  { kind: 'line', id: 'env', name: 'Envelope', x: toDisplay(d.t, US), y: toDisplay(d.env, MV), color: '#111111', width: 1, opacity: 0.5, dash: '3 2' },
                ]
              : [],
            annotations: m.result.first ? { regions: [{ x0: m.result.first.start * US, x1: m.result.first.end * US, color: '#1b3a73', opacity: 0.07 }] } : undefined,
          };
          return (
            <div key={m.file.id} className={`border rounded-sm p-2 ${m.excluded ? 'border-dashed border-neutral-300 opacity-70' : 'border-neutral-200'}`}>
              {d ? <Chart spec={spec} height={170} compact /> : <div className="h-[170px] flex items-center justify-center text-xs text-neutral-500 text-center px-3">{m.result.statusReason || 'No echo'}</div>}
              <div className="flex items-center justify-between text-xs mt-1">
                <a className="text-navy-700 hover:underline" href={href('measurement', m.file.id)}>
                  {m.file.fileName}
                </a>
                <span className="font-mono">{m.result.first ? `${fmt(m.result.first.vpp * 1e3, 1)} mV` : 'N/A'}</span>
              </div>
            </div>
          );
        })}
      </div>

      <Card title="Per-file results" className="mt-6" subtitle="Click a file for the detailed analysis. Unticking 'Use' excludes the file from statistics and mean waveforms (the original data is not modified).">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={th}>Use</th>
                <th className={th}>File</th>
                {cols.map((c) => (
                  <th key={c.key} className={`${th} text-right`}>
                    {c.label}
                    <Help text={FEATURE_BY_KEY[c.key].help} />
                  </th>
                ))}
                <th className={th}>Status</th>
                <th className={th}>Flags</th>
              </tr>
            </thead>
            <tbody>
              {group.measurements.map((m) => {
                const flags = Object.entries(group.stat.outliers)
                  .filter(([k, set]) => set.has(m.file.id) && cols.some((c) => c.key === k))
                  .map(([k]) => FEATURE_BY_KEY[k].label);
                return (
                  <tr key={m.file.id} className={`hover:bg-neutral-50 ${m.excluded ? 'text-neutral-400' : ''}`}>
                    <td className={td}>
                      <input type="checkbox" checked={!config.files[m.file.id]?.excluded} onChange={(e) => toggle(m.file.id, !e.target.checked)} aria-label={`Use ${m.file.fileName}`} />
                    </td>
                    <td className={td}>
                      <a className="text-navy-700 hover:underline" href={href('measurement', m.file.id)}>
                        {m.file.fileName}
                      </a>
                    </td>
                    {cols.map((c) => {
                      const f = FEATURE_BY_KEY[c.key];
                      const v = f.get(m.result, m.derived);
                      return (
                        <td key={c.key} className={`${tdNum} ${group.stat.outliers[c.key]?.has(m.file.id) ? 'bg-amber-50' : ''}`}>
                          {fmt(v !== null ? v * f.scale : null, f.digits)}
                        </td>
                      );
                    })}
                    <td className={td}>{m.result.status === 'ok' ? 'ok' : m.result.status === 'no-echo' ? <Badge tone="warn">No Reliable Echo</Badge> : <Badge tone="warn">error</Badge>}</td>
                    <td className={`${td} text-xs`}>{flags.length ? <Badge tone="warn" title={`Outlier candidate (${model.folders.length ? 'MAD/IQR' : ''}) — not removed automatically`}>outlier? {flags.join(', ')}</Badge> : isValid(m.result, m.excluded) ? '' : m.excluded ? 'excluded' : ''}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              {statRow('Mean', (k) => group.stat.stats[k].mean)}
              {statRow('Standard Deviation', (k) => group.stat.stats[k].sd)}
              {statRow('Minimum', (k) => group.stat.stats[k].min)}
              {statRow('Maximum', (k) => group.stat.stats[k].max)}
              {statRow('CV (%)', (k) => group.stat.stats[k].cv, 2)}
              {statRow('Valid n', (k) => group.stat.stats[k].n, 0)}
            </tfoot>
          </table>
        </div>
      </Card>
    </>
  );
}
