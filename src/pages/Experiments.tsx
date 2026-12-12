import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../state/store';
import { navigate } from '../state/router';
import { Card, PageHeader, Button, Select, Notice, EmptyState, Swatch, th, td, tdNum } from '../components/ui';
import { Chart } from '../components/charts/Chart';
import type { ChartSpec, Series } from '../components/charts/render';
import { FEATURE_BY_KEY } from '../lib/analysis/features';
import { SAMPLE_COLORS } from '../lib/colors';
import { METADATA_FIELDS, type ExperimentMetadata } from '../lib/types';

const CMP_KEYS = ['vpp', 'rms', 'tof', 'energy', 'peakAmp', 'domFreq', 'xcorrCoef', 'relVpp', 'relShift', 'echoRatio', 'snr'];

function MetadataEditor() {
  const { metadata, setMetadata, inventory } = useApp();
  const [draft, setDraft] = useState<ExperimentMetadata>(metadata);
  useEffect(() => setDraft(metadata), [metadata]);
  if (!inventory) return <div className="text-sm text-neutral-500">Load an experiment to edit its metadata.</div>;
  const dirty = JSON.stringify(draft) !== JSON.stringify(metadata);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setMetadata(draft);
      }}
    >
      <div className="grid md:grid-cols-2 gap-x-6 gap-y-2">
        {METADATA_FIELDS.map((f) => (
          <label key={f.key} className={`text-xs text-neutral-600 ${f.key === 'notes' ? 'md:col-span-2' : ''}`}>
            {f.label}
            {f.key === 'notes' ? (
              <textarea value={draft[f.key]} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })} rows={3} className="mt-0.5 block w-full border border-neutral-300 rounded-sm px-2 py-1 text-sm text-neutral-900" />
            ) : (
              <input value={draft[f.key]} placeholder={f.placeholder} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })} className="mt-0.5 block w-full border border-neutral-300 rounded-sm px-2 py-1 text-sm text-neutral-900" />
            )}
          </label>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <Button type="submit" variant="primary" disabled={!dirty}>
          Save metadata
        </Button>
        <span className="text-xs text-neutral-500">All fields are optional. Values pre-filled from folder/file names can be edited.</span>
      </div>
    </form>
  );
}

export function ExperimentsPage() {
  const { stored, openStored, deleteStored, deleteAllStored, experimentId, storageError, config } = useApp();
  const [selected, setSelected] = useState<string[]>([]);
  const [featureKey, setFeatureKey] = useState('vpp');
  const [freqFilter, setFreqFilter] = useState('all');
  const f = FEATURE_BY_KEY[featureKey];

  const freqs = useMemo(() => [...new Set(stored.flatMap((r) => r.summary.map((g) => (g.frequencyMHz === null ? '?' : String(g.frequencyMHz)))))], [stored]);
  const chosen = stored.filter((r) => selected.includes(r.id));

  const spec = useMemo<ChartSpec>(() => {
    const series: Series[] = [];
    const hlines: { y: number; label: string; color: string; dash: string }[] = [];
    let ci = 0;
    for (const rec of chosen) {
      const folders = [...new Set(rec.summary.map((g) => g.folderId))];
      for (const fid of folders) {
        const gs = rec.summary.filter((g) => g.folderId === fid);
        const fq = gs[0]?.frequencyMHz === null ? '?' : String(gs[0]?.frequencyMHz);
        if (freqFilter !== 'all' && fq !== freqFilter) continue;
        const color = SAMPLE_COLORS[ci++ % SAMPLE_COLORS.length];
        const samples = gs.filter((g) => g.conditionValue !== null).sort((a, b) => a.conditionValue! - b.conditionValue!);
        const name = `${rec.metadata.experimentDate || rec.experimentName} · ${gs[0]?.folderName}`;
        series.push({
          kind: 'errorbar',
          id: `${rec.id}-${fid}`,
          name,
          x: samples.map((g) => g.conditionValue!),
          y: samples.map((g) => (g.stats[featureKey]?.mean ?? NaN) * f.scale),
          err: samples.map((g) => (g.stats[featureKey]?.sd ?? NaN) * f.scale),
          labels: samples.map((g) => `${g.label} (n=${g.stats[featureKey]?.n ?? 0})`),
          color,
        });
        series.push({ kind: 'line', id: `${rec.id}-${fid}-l`, name, x: samples.map((g) => g.conditionValue!), y: samples.map((g) => (g.stats[featureKey]?.mean ?? NaN) * f.scale), color, width: 1.5, showInLegend: false, legendGroup: `${rec.id}-${fid}`, hover: false });
        for (const r of gs.filter((g) => g.kind === 'reference' && g.stats[featureKey]?.mean != null)) hlines.push({ y: r.stats[featureKey].mean! * f.scale, label: `${name}: ${r.label}`, color, dash: '2 3' });
      }
    }
    return { title: `Cross-experiment comparison — ${f.label}`, xLabel: `${config.settings.conditionName} concentration (${config.settings.conditionUnit.trim()})`, yLabel: `${f.label}${f.unit ? ` (${f.unit})` : ''}`, series, annotations: { hlines } };
  }, [chosen, featureKey, f, freqFilter, config.settings]);

  const gainSet = new Set(chosen.flatMap((r) => r.summary.filter((g) => freqFilter === 'all' || String(g.frequencyMHz ?? '?') === freqFilter).map((g) => (g.gainDb === null ? 'unknown' : String(g.gainDb)))));

  return (
    <>
      <PageHeader title="Experiments" subtitle="Experiment records are stored in this browser (IndexedDB) together with the original ZIP, metadata and analysis settings. Loading a new ZIP never deletes existing records." />
      {storageError && (
        <div className="mb-4">
          <Notice level="warn">{storageError}</Notice>
        </div>
      )}
      <Card title="Current experiment — metadata" className="mb-4">
        <MetadataEditor />
      </Card>
      <Card
        title={`Stored experiments (${stored.length})`}
        actions={
          stored.length > 0 && (
            <Button
              variant="danger"
              small
              onClick={() => {
                if (window.confirm(`Delete all ${stored.length} stored experiments (records and original ZIPs) from this browser?`)) void deleteAllStored();
              }}
            >
              Delete all
            </Button>
          )
        }
      >
        {stored.length === 0 ? (
          <EmptyState title="Nothing stored yet">Upload a ZIP — it is saved here automatically after analysis.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={th}>Compare</th>
                  <th className={th}>Experiment</th>
                  <th className={th}>Date</th>
                  <th className={th}>Archive</th>
                  <th className={`${th} text-right`}>CSV</th>
                  <th className={`${th} text-right`}>Valid</th>
                  <th className={th}>Frequencies</th>
                  <th className={th}>Updated</th>
                  <th className={th} />
                </tr>
              </thead>
              <tbody>
                {stored.map((r) => (
                  <tr key={r.id} className={r.id === experimentId ? 'bg-navy-50' : 'hover:bg-neutral-50'}>
                    <td className={td}>
                      <input type="checkbox" checked={selected.includes(r.id)} onChange={(e) => setSelected(e.target.checked ? [...selected, r.id] : selected.filter((x) => x !== r.id))} aria-label={`Compare ${r.experimentName}`} />
                    </td>
                    <td className={td}>
                      {r.experimentName} {r.id === experimentId && <span className="text-xs text-navy-700">(open)</span>}
                    </td>
                    <td className={td}>{r.metadata.experimentDate || '—'}</td>
                    <td className={td}>
                      {r.zipName} <span className="text-neutral-500">({(r.zipSize / 1048576).toFixed(1)} MB)</span>
                    </td>
                    <td className={tdNum}>{r.fileCount}</td>
                    <td className={tdNum}>{r.validCount}</td>
                    <td className={td}>{[...new Set(r.summary.map((g) => (g.frequencyMHz === null ? '?' : `${g.frequencyMHz} MHz`)))].join(', ')}</td>
                    <td className={td}>{new Date(r.updatedAt).toLocaleString()}</td>
                    <td className={`${td} text-right space-x-2`}>
                      <Button small onClick={() => void openStored(r.id).then(() => navigate('overview'))}>
                        Open
                      </Button>
                      <Button
                        small
                        variant="danger"
                        onClick={() => {
                          if (window.confirm(`Delete "${r.experimentName}" (record and original ZIP) from this browser?`)) void deleteStored(r.id);
                        }}
                      >
                        Delete
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card
        title="Compare experiments"
        className="mt-4"
        subtitle="Select two or more experiments above. Each folder (frequency / gain) is a separate series: mean ± SD per concentration, references as horizontal lines."
        actions={
          <>
            <Select label="Feature" value={featureKey} onChange={setFeatureKey} options={CMP_KEYS.map((k) => ({ value: k, label: FEATURE_BY_KEY[k].label }))} />
            <Select label="Frequency" value={freqFilter} onChange={setFreqFilter} options={[{ value: 'all', label: 'All' }, ...freqs.map((q) => ({ value: q, label: q === '?' ? 'unknown' : `${q} MHz` }))]} />
          </>
        }
      >
        {chosen.length === 0 ? (
          <div className="text-sm text-neutral-500">No experiments selected.</div>
        ) : (
          <>
            {f.amplitude && gainSet.size > 1 && (
              <div className="mb-3">
                <Notice level="warn">Series with different or unknown receiver gain ({[...gainSet].join(', ')} dB): absolute {f.label} values are not directly comparable. Prefer relative quantities (Rel. Vpp vs reference, echo ratio).</Notice>
              </div>
            )}
            <Chart spec={spec} height={420} exportName={`experiments_${featureKey}`} />
            <div className="mt-2 flex flex-wrap gap-3 text-xs text-neutral-600">
              {chosen.map((r, i) => (
                <span key={r.id} className="inline-flex items-center gap-1">
                  <Swatch color={SAMPLE_COLORS[i % SAMPLE_COLORS.length]} /> {r.experimentName}: algorithm v{r.algorithmVersion}
                </span>
              ))}
            </div>
            <p className="text-xs text-neutral-500 mt-2">Values come from each experiment's stored analysis (its own settings and exclusions at the time it was last analysed). Re-open an experiment to re-analyse it with different settings.</p>
          </>
        )}
      </Card>
    </>
  );
}
