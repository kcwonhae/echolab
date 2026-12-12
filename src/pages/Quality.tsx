import { useState } from 'react';
import { useApp } from '../state/store';
import { href } from '../state/router';
import { Card, PageHeader, LevelBadge, Select, NumberField, EmptyState, Notice, th, td } from '../components/ui';
import { FEATURE_BY_KEY } from '../lib/analysis/features';
import type { Level, QualityCheck } from '../lib/types';

const CHECKS: { id: QualityCheck['id'] | 'outlier'; label: string }[] = [
  { id: 'missing', label: 'Missing Values' },
  { id: 'time-axis', label: 'Time Axis' },
  { id: 'duplicates', label: 'Duplicates' },
  { id: 'sampling', label: 'Sampling Interval' },
  { id: 'clipping', label: 'Clipping' },
  { id: 'low-snr', label: 'Low SNR' },
  { id: 'echo', label: 'Echo Detection' },
  { id: 'transmit', label: 'Transmit Ref.' },
  { id: 'outlier', label: 'Outlier' },
];
const rank: Record<Level, number> = { ok: 0, info: 1, warn: 2, error: 3 };

export function QualityPage() {
  const { model, config, updateConfig } = useApp();
  const [onlyIssues, setOnlyIssues] = useState(false);
  if (!model) return <EmptyState title="No experiment loaded" />;
  const s = config.settings;
  const setS = (patch: Partial<typeof s>) => updateConfig((c) => ({ ...c, settings: { ...c.settings, ...patch } }));
  const toggle = (id: string, excluded: boolean) => updateConfig((c) => ({ ...c, files: { ...c.files, [id]: { ...(c.files[id] ?? {}), excluded } } }));

  const rows = model.folders.flatMap((f) =>
    f.groups.flatMap((g) =>
      g.measurements.map((m) => {
        const byId = new Map<string, QualityCheck[]>();
        for (const q of m.result.quality) {
          if (!byId.has(q.id)) byId.set(q.id, []);
          byId.get(q.id)!.push(q);
        }
        const flagged = Object.entries(g.stat.outliers)
          .filter(([, set]) => set.has(m.file.id))
          .map(([k]) => FEATURE_BY_KEY[k].label);
        const outlier: QualityCheck = { id: 'outlier', level: flagged.length ? 'warn' : 'ok', message: flagged.length ? `Outlier candidate (${s.outlierMethod.toUpperCase()}) in: ${flagged.join(', ')} — not removed automatically` : 'No outlier flags' };
        byId.set('outlier', [outlier]);
        const worst = [...byId.values()].flat().reduce<Level>((w, q) => (rank[q.level] > rank[w] ? q.level : w), 'ok');
        return { f, g, m, byId, worst };
      }),
    ),
  );
  const counts = CHECKS.map((c) => ({ ...c, warn: rows.filter((r) => (r.byId.get(c.id) ?? []).some((q) => rank[q.level] >= 2)).length }));
  const excludedN = rows.filter((r) => r.m.excluded).length;

  return (
    <>
      <PageHeader title="Data Quality" subtitle="Automatic checks per file. Outliers are only flagged; you decide what to exclude. Exclusion never modifies the original data and is reversible." />
      <div className="grid grid-cols-3 md:grid-cols-5 xl:grid-cols-9 border border-neutral-200 rounded-sm mb-4">
        {counts.map((c) => (
          <div key={c.id} className="px-3 py-2 border-r border-neutral-200 last:border-r-0">
            <div className="text-[11px] uppercase tracking-wide text-neutral-500">{c.label}</div>
            <div className={`text-lg font-semibold tabular-nums ${c.warn ? 'text-amber-800' : 'text-neutral-900'}`}>{c.warn}</div>
            <div className="text-[11px] text-neutral-500">files with warnings</div>
          </div>
        ))}
      </div>
      <Card
        title="Outlier screening"
        className="mb-4"
        subtitle="Applied within each group to the primary features (Vpp, RMS, energy, peak amplitude, TOF, SNR, dominant frequency). With n ≈ 5 a group's own MAD/IQR can be ~0 by chance, so it is floored at the median MAD/IQR of all groups in the folder. Flags are prompts for inspection, never automatic removal."
      >
        <div className="flex flex-wrap items-center gap-4">
          <Select
            label="Method"
            value={s.outlierMethod}
            onChange={(v) => setS({ outlierMethod: v })}
            options={[
              { value: 'mad', label: 'MAD (modified z-score)' },
              { value: 'iqr', label: 'IQR (Tukey fences)' },
            ]}
          />
          {s.outlierMethod === 'mad' ? <NumberField label="|z| >" value={s.outlierMadZ} onChange={(v) => v !== null && v > 0 && setS({ outlierMadZ: v })} /> : <NumberField label="k ×IQR" value={s.outlierIqrK} onChange={(v) => v !== null && v > 0 && setS({ outlierIqrK: v })} />}
          <span className="text-sm text-neutral-600">{excludedN} file(s) currently excluded.</span>
          {excludedN > 0 && (
            <button className="text-sm text-navy-700 hover:underline" onClick={() => updateConfig((c) => ({ ...c, files: Object.fromEntries(Object.entries(c.files).map(([k, v]) => [k, { ...v, excluded: undefined }])) }))}>
              Re-include all
            </button>
          )}
          <label className="text-xs text-neutral-600 inline-flex items-center gap-1.5 ml-auto">
            <input type="checkbox" checked={onlyIssues} onChange={(e) => setOnlyIssues(e.target.checked)} /> only files with warnings
          </label>
        </div>
      </Card>
      {model.errors > 0 && (
        <div className="mb-4">
          <Notice level="error" title="Files that could not be analysed">
            {rows
              .filter((r) => r.m.result.status === 'error')
              .map((r) => `${r.m.file.path}: ${r.m.result.error}`)
              .join(' · ')}
          </Notice>
        </div>
      )}
      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={th}>Use</th>
                <th className={th}>Folder</th>
                <th className={th}>Group</th>
                <th className={th}>File</th>
                {CHECKS.map((c) => (
                  <th key={c.id} className={th}>
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows
                .filter((r) => !onlyIssues || rank[r.worst] >= 2)
                .map(({ f, g, m, byId }) => (
                  <tr key={m.file.id} className={`hover:bg-neutral-50 ${m.excluded ? 'text-neutral-400' : ''}`}>
                    <td className={td}>
                      <input type="checkbox" checked={!config.files[m.file.id]?.excluded} onChange={(e) => toggle(m.file.id, !e.target.checked)} aria-label={`Use ${m.file.fileName}`} />
                    </td>
                    <td className={td}>{f.info.name}</td>
                    <td className={td}>{g.label}</td>
                    <td className={td}>
                      <a className="text-navy-700 hover:underline" href={href('measurement', m.file.id)}>
                        {m.file.fileName}
                      </a>
                    </td>
                    {CHECKS.map((c) => {
                      const qs = byId.get(c.id) ?? [];
                      if (!qs.length) return <td key={c.id} className={`${td} text-neutral-300`}>—</td>;
                      const lvl = qs.reduce<Level>((w, q) => (rank[q.level] > rank[w] ? q.level : w), 'ok');
                      return (
                        <td key={c.id} className={td}>
                          <LevelBadge level={lvl} title={qs.map((q) => q.message).join('\n')} />
                        </td>
                      );
                    })}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-neutral-500 mt-2">Hover a badge for details. Saturation during the main bang is reported as "Info" because it does not affect echo features; clipping inside the analysis window is a warning.</p>
      </Card>
    </>
  );
}
