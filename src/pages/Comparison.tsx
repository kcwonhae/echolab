import { useMemo, useState } from 'react';
import { useApp } from '../state/store';
import { Card, PageHeader, Select, Notice, EmptyState, Help, th, td, tdNum, Swatch } from '../components/ui';
import { Chart } from '../components/charts/Chart';
import type { ChartSpec, Series } from '../components/charts/render';
import { FEATURE_BY_KEY, isValid, type FeatureDef } from '../lib/analysis/features';
import { describe, linearRegression, pearson, spearman } from '../lib/analysis/stats';
import { folderLabel, type FolderView } from '../lib/analysis/model';
import { SAMPLE_COLORS } from '../lib/colors';
import { fmt } from '../lib/units';

const COMPARE_KEYS = ['vpp', 'rms', 'tof', 'energy', 'peakAmp', 'domFreq', 'xcorrCoef', 'relVpp', 'relShift', 'echoRatio', 'snr', 'centerFreq', 'bw6', 'centroid', 'pulseWidth', 'tofEnvelopePeak', 'tofThreshold'];
type PlotType = 'scatter' | 'box' | 'bar' | 'line';

interface Points {
  folder: FolderView;
  xs: number[]; // replicate-level condition values
  ys: number[]; // replicate-level feature values (display units)
  groups: { x: number; label: string; values: number[] }[];
  refs: { label: string; mean: number | null; sd: number | null }[];
}

function collect(folder: FolderView, f: FeatureDef): Points {
  const xs: number[] = [];
  const ys: number[] = [];
  const groups: Points['groups'] = [];
  const refs: Points['refs'] = [];
  for (const g of folder.groups) {
    const vals = g.measurements.filter((m) => isValid(m.result, m.excluded)).map((m) => f.get(m.result, m.derived)).filter((v): v is number => v !== null && Number.isFinite(v)).map((v) => v * f.scale);
    if (g.conditionValue === null) {
      const d = describe(vals);
      refs.push({ label: g.label, mean: d.mean, sd: d.sd });
      continue;
    }
    groups.push({ x: g.conditionValue, label: g.label, values: vals });
    for (const v of vals) {
      xs.push(g.conditionValue);
      ys.push(v);
    }
  }
  groups.sort((a, b) => a.x - b.x);
  return { folder, xs, ys, groups, refs };
}

export function ComparisonPage() {
  const { model, config } = useApp();
  const [featureKey, setFeatureKey] = useState('vpp');
  const [plot, setPlot] = useState<PlotType>('scatter');
  const [selected, setSelected] = useState<string[] | null>(null);
  const [showRefs, setShowRefs] = useState(true);
  const [showFit, setShowFit] = useState(true);
  const [fitOn, setFitOn] = useState<'replicates' | 'means'>('replicates');
  const f = FEATURE_BY_KEY[featureKey];

  const folders = useMemo(() => {
    if (!model) return [];
    const sel = selected ?? [model.folders[0]?.info.id].filter(Boolean);
    return model.folders.filter((x) => sel.includes(x.info.id));
  }, [model, selected]);
  const data = useMemo(() => folders.map((fo) => collect(fo, f)), [folders, f]);

  const spec = useMemo<ChartSpec>(() => {
    const series: Series[] = [];
    const xsAll = data.flatMap((d) => d.groups.map((g) => g.x));
    const span = xsAll.length ? Math.max(...xsAll) - Math.min(...xsAll) || 1 : 1;
    const minGap = (() => {
      const u = [...new Set(xsAll)].sort((a, b) => a - b);
      let g = span;
      for (let i = 1; i < u.length; i++) g = Math.min(g, u[i] - u[i - 1]);
      return g;
    })();
    const nF = data.length;
    const slot = (minGap * 0.7) / Math.max(1, nF);
    const hlines: { y: number; label: string; color: string; dash: string }[] = [];
    data.forEach((d, fi) => {
      const color = SAMPLE_COLORS[model!.folders.findIndex((x) => x.info.id === d.folder.info.id) % SAMPLE_COLORS.length];
      const off = nF > 1 ? (fi - (nF - 1) / 2) * slot : 0;
      const name = nF > 1 ? d.folder.info.name : 'Mean ± SD';
      const means = d.groups.map((g) => describe(g.values));
      const gx = d.groups.map((g) => g.x + off);
      if (plot === 'scatter' || plot === 'line') {
        // replicate points with a small deterministic horizontal jitter (display only)
        const px: number[] = [];
        const py: number[] = [];
        const labels: string[] = [];
        d.groups.forEach((g) => g.values.forEach((v, k) => (px.push(g.x + off + (k - (g.values.length - 1) / 2) * slot * 0.12), py.push(v), labels.push(`${g.label} #${k + 1}`))));
        series.push({ kind: 'scatter', id: `pts-${fi}`, name: nF > 1 ? `${d.folder.info.name} replicates` : 'Replicates', x: px, y: py, labels, color, size: 3.5, hollow: true });
        if (plot === 'line') series.push({ kind: 'line', id: `line-${fi}`, name: `${name} (mean)`, x: gx, y: means.map((m) => m.mean ?? NaN), color, width: 2, showInLegend: false, legendGroup: `eb-${fi}` });
        series.push({ kind: 'errorbar', id: `eb-${fi}`, name, x: gx, y: means.map((m) => m.mean ?? NaN), err: means.map((m) => m.sd ?? NaN), labels: d.groups.map((g, i) => `${g.label} (n=${means[i].n})`), color });
      } else if (plot === 'bar') {
        series.push({ kind: 'bar', id: `bar-${fi}`, name, x: gx, y: means.map((m) => m.mean ?? NaN), width: slot * 0.9, labels: d.groups.map((g) => g.label), color });
        series.push({ kind: 'errorbar', id: `be-${fi}`, name: `${name} SD`, x: gx, y: means.map((m) => m.mean ?? NaN), err: means.map((m) => m.sd ?? NaN), color: '#111111', showInLegend: false, legendGroup: `bar-${fi}` });
      } else {
        const st = d.groups.map((g) => describe(g.values));
        series.push({ kind: 'box', id: `box-${fi}`, name, x: gx, q1: st.map((s) => s.q1 ?? NaN), med: st.map((s) => s.median ?? NaN), q3: st.map((s) => s.q3 ?? NaN), lo: st.map((s) => s.min ?? NaN), hi: st.map((s) => s.max ?? NaN), width: slot * 0.8, labels: d.groups.map((g) => g.label), color });
      }
      if (showFit) {
        const reg = fitOn === 'replicates' ? linearRegression(d.xs, d.ys) : linearRegression(d.groups.map((g) => g.x), means.map((m) => m.mean ?? NaN));
        if (reg.slope !== null && reg.intercept !== null && d.groups.length >= 2) {
          const x0 = d.groups[0].x;
          const x1 = d.groups[d.groups.length - 1].x;
          series.push({ kind: 'line', id: `fit-${fi}`, name: `${nF > 1 ? `${d.folder.info.name} ` : ''}linear fit (R² ${fmt(reg.r2, 3)})`, x: [x0, x1], y: [reg.intercept + reg.slope * x0, reg.intercept + reg.slope * x1], color, width: 1.2, dash: '6 4', hover: false });
        }
      }
      if (showRefs) for (const r of d.refs) if (r.mean !== null) hlines.push({ y: r.mean, label: `${nF > 1 ? `${d.folder.info.name}: ` : ''}${r.label} mean`, color, dash: '2 3' });
    });
    return {
      title: `${config.settings.conditionName} concentration vs ${f.label}`,
      xLabel: `${config.settings.conditionName} concentration (${config.settings.conditionUnit.trim()})`,
      yLabel: `${f.label}${f.unit ? ` (${f.unit})` : ''}`,
      series,
      annotations: { hlines },
      yIncludeZero: plot === 'bar',
    };
  }, [data, plot, showFit, fitOn, showRefs, f, config.settings, model]);

  if (!model) return <EmptyState title="No experiment loaded" />;
  const sel = selected ?? [model.folders[0]?.info.id].filter(Boolean);
  const gains = folders.map((x) => x.info.gainDb);
  const gainWarning = folders.length > 1 && f.amplitude && (new Set(gains).size > 1 || gains.some((g) => g === null));
  const freqMix = folders.length > 1 && new Set(folders.map((x) => x.info.frequencyMHz)).size > 1;

  return (
    <>
      <PageHeader
        title="Group Comparison"
        subtitle="Feature vs. condition value. Each replicate is shown together with the group mean ± sample SD."
        actions={
          <>
            <Select label="Feature" value={featureKey} onChange={setFeatureKey} options={COMPARE_KEYS.map((k) => ({ value: k, label: `${FEATURE_BY_KEY[k].label}${FEATURE_BY_KEY[k].unit ? ` (${FEATURE_BY_KEY[k].unit})` : ''}` }))} />
            <Select
              label="Plot"
              value={plot}
              onChange={setPlot}
              options={[
                { value: 'scatter', label: 'Scatter + mean ± SD' },
                { value: 'box', label: 'Box plot' },
                { value: 'bar', label: 'Bar (mean ± SD)' },
                { value: 'line', label: 'Line (mean ± SD)' },
              ]}
            />
          </>
        }
      />
      <div className="flex flex-wrap items-center gap-4 mb-4 text-sm">
        <span className="text-neutral-600">Folders:</span>
        {model.folders.map((fo, i) => (
          <label key={fo.info.id} className="inline-flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={sel.includes(fo.info.id)}
              onChange={(e) => setSelected(e.target.checked ? [...sel, fo.info.id] : sel.filter((x) => x !== fo.info.id))}
            />
            <Swatch color={SAMPLE_COLORS[i % SAMPLE_COLORS.length]} />
            {fo.info.name} <span className="text-neutral-500">({folderLabel(fo.info)})</span>
          </label>
        ))}
        <span className="w-4" />
        <label className="inline-flex items-center gap-1.5">
          <input type="checkbox" checked={showRefs} onChange={(e) => setShowRefs(e.target.checked)} /> reference means
        </label>
        <label className="inline-flex items-center gap-1.5">
          <input type="checkbox" checked={showFit} onChange={(e) => setShowFit(e.target.checked)} /> linear fit
        </label>
        <Select
          value={fitOn}
          onChange={setFitOn}
          options={[
            { value: 'replicates', label: 'fit/correlation on replicates' },
            { value: 'means', label: 'fit/correlation on group means' },
          ]}
        />
      </div>
      <div className="space-y-3 mb-4">
        {gainWarning && (
          <Notice level="warn" title="Different or unknown receiver gain">
            {f.label} depends on amplification. The selected folders have gain {gains.map((g) => (g === null ? 'not stated' : `${g} dB`)).join(' / ')} — absolute values must not be compared directly. Use ratios (relative Vpp vs reference, 1st/2nd echo ratio) or set the gains under Settings → Folders.
          </Notice>
        )}
        {freqMix && <Notice level="info">Different transducer frequencies are shown side by side for comparison only; statistics below are computed separately for each folder.</Notice>}
      </div>
      <Card>
        {folders.length ? <Chart spec={spec} height={440} exportName={`${model.experimentName}_${config.settings.conditionName}_vs_${f.key}`} /> : <EmptyState title="Select at least one folder" />}
        <p className="text-xs text-neutral-500 mt-2">
          Replicate markers are spread horizontally by a small fixed offset for visibility only; the condition value is the group's value. Reference groups (no concentration) are drawn as horizontal lines.
          {f.help && <> Definition: {f.help}</>}
        </p>
      </Card>

      <Card title="Correlation and regression" className="mt-4" subtitle={`Computed per folder on ${fitOn === 'replicates' ? 'individual replicate values (n = number of valid measurements)' : 'group means (n = number of groups)'}; sample groups with a numeric condition only.`}>
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className={th}>Folder</th>
              <th className={`${th} text-right`}>n</th>
              <th className={`${th} text-right`}>
                Pearson r<Help text="Linear correlation; p from Student t with n−2 df." />
              </th>
              <th className={`${th} text-right`}>p</th>
              <th className={`${th} text-right`}>
                Spearman ρ<Help text="Rank correlation (average ranks for ties); p from the t approximation." />
              </th>
              <th className={`${th} text-right`}>p</th>
              <th className={`${th} text-right`}>Slope ± SE ({f.unit || '–'} per {config.settings.conditionUnit.trim()})</th>
              <th className={`${th} text-right`}>Intercept</th>
              <th className={`${th} text-right`}>R²</th>
              <th className={`${th} text-right`}>p (slope)</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => {
              const xs = fitOn === 'replicates' ? d.xs : d.groups.map((g) => g.x);
              const ys = fitOn === 'replicates' ? d.ys : d.groups.map((g) => describe(g.values).mean ?? NaN);
              const p = pearson(xs, ys);
              const s = spearman(xs, ys);
              const r = linearRegression(xs, ys);
              return (
                <tr key={d.folder.info.id}>
                  <td className={td}>{d.folder.info.name}</td>
                  <td className={tdNum}>{p.n}</td>
                  <td className={tdNum}>{fmt(p.r, 4)}</td>
                  <td className={tdNum}>{fmt(p.p, 4)}</td>
                  <td className={tdNum}>{fmt(s.r, 4)}</td>
                  <td className={tdNum}>{fmt(s.p, 4)}</td>
                  <td className={tdNum}>
                    {fmt(r.slope, 4)} ± {fmt(r.slopeSe, 4)}
                  </td>
                  <td className={tdNum}>{fmt(r.intercept, 4)}</td>
                  <td className={tdNum}>{fmt(r.r2, 4)}</td>
                  <td className={tdNum}>{fmt(r.p, 4)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="text-xs text-neutral-500 mt-2">With few groups (e.g. 6 concentrations × 5 replicates) p-values are indicative only; replicate-level tests treat repeated measurements of the same specimen as independent.</p>
      </Card>

      <Card title="Relative to the reference group and echo ratio" className="mt-4" subtitle="Reference group per folder: Settings or Waveform Analysis → folder → Reference group (default Onlyglass).">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={th}>Folder</th>
                <th className={th}>Group</th>
                <th className={`${th} text-right`}>Rel. Vpp vs ref (%)</th>
                <th className={`${th} text-right`}>Rel. time shift vs ref (ns)</th>
                <th className={`${th} text-right`}>Vpp ratio 1st/2nd</th>
                <th className={`${th} text-right`}>Corr. coef. vs ref</th>
              </tr>
            </thead>
            <tbody>
              {folders.flatMap((fo) =>
                fo.groups.map((g) => {
                  const s = g.stat.stats;
                  const ms = (k: string) => {
                    const fd = FEATURE_BY_KEY[k];
                    return `${fmt(s[k].mean !== null ? s[k].mean! * fd.scale : null, fd.digits)} ± ${fmt(s[k].sd !== null ? s[k].sd! * fd.scale : null, fd.digits)}`;
                  };
                  return (
                    <tr key={`${fo.info.id}-${g.key}`}>
                      <td className={td}>{fo.info.name}</td>
                      <td className={td}>
                        {g.label}
                        {g.key === fo.referenceKey ? ' (reference)' : ''}
                      </td>
                      <td className={tdNum}>{ms('relVpp')}</td>
                      <td className={tdNum}>{ms('relShift')}</td>
                      <td className={tdNum}>{ms('echoRatio')}</td>
                      <td className={tdNum}>{ms('xcorrCoef')}</td>
                    </tr>
                  );
                }),
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="mt-4">
        <Notice level="info" title="What these values can and cannot tell">
          TOF and Vpp alone do not determine the hydrogel's sound speed, acoustic impedance or attenuation coefficient. Sound speed needs the specimen thickness and the time difference between front- and back-wall echoes (or a substitution measurement with known water sound speed at the measured temperature). Impedance needs density and sound speed, or a calibrated reflection coefficient against a reference reflector (here: Onlyglass) with known impedances. Attenuation needs at least two propagation lengths or echoes, plus corrections for diffraction, interface transmission losses and receiver gain. These quantities are therefore not computed here.
        </Notice>
      </div>
    </>
  );
}
