import { useState } from 'react';
import { useApp } from '../state/store';
import { Card, PageHeader, Select, EmptyState, Swatch, Help, th, td, tdNum } from '../components/ui';
import { FEATURES, FEATURE_BY_KEY } from '../lib/analysis/features';
import { folderLabel } from '../lib/analysis/model';
import { groupStyle } from '../lib/colors';
import { fmt } from '../lib/units';

export function StatisticsPage() {
  const { model } = useApp();
  const [folderId, setFolderId] = useState('');
  const [featureKey, setFeatureKey] = useState('vpp');
  const folder = model?.folders.find((f) => f.info.id === folderId) ?? model?.folders[0];
  if (!model || !folder) return <EmptyState title="No experiment loaded" />;
  const f = FEATURE_BY_KEY[featureKey];
  const sc = (v: number | null) => (v !== null ? v * f.scale : null);

  return (
    <>
      <PageHeader
        title="Statistical Analysis"
        subtitle="Per-group statistics of per-file values. SD is the sample standard deviation (n − 1); CV = SD/|mean|."
        actions={
          <>
            <Select label="Folder" value={folder.info.id} onChange={setFolderId} options={model.folders.map((x) => ({ value: x.info.id, label: `${x.info.name} (${folderLabel(x.info)})` }))} />
            <Select label="Feature" value={featureKey} onChange={setFeatureKey} options={FEATURES.map((x) => ({ value: x.key, label: `${x.label}${x.unit ? ` (${x.unit})` : ''}` }))} />
          </>
        }
      />
      <Card title={`${f.label}${f.unit ? ` (${f.unit})` : ''}`} subtitle={f.help}>
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className={th}>Group</th>
              <th className={`${th} text-right`}>Valid n</th>
              <th className={`${th} text-right`}>Mean</th>
              <th className={`${th} text-right`}>SD</th>
              <th className={`${th} text-right`}>Median</th>
              <th className={`${th} text-right`}>Min</th>
              <th className={`${th} text-right`}>Max</th>
              <th className={`${th} text-right`}>CV (%)</th>
              <th className={th}>Outlier candidates</th>
            </tr>
          </thead>
          <tbody>
            {folder.groups.map((g) => {
              const d = g.stat.stats[featureKey];
              const st = groupStyle(g.key, model.groupColorKeys);
              const out = [...(g.stat.outliers[featureKey] ?? [])].map((id) => id.split('/').pop());
              return (
                <tr key={g.key}>
                  <td className={td}>
                    <span className="inline-flex items-center gap-2">
                      <Swatch color={st.color} dash={st.dash} />
                      {g.label}
                    </span>
                  </td>
                  <td className={tdNum}>
                    {d.n} / {g.stat.nTotal}
                  </td>
                  <td className={tdNum}>{fmt(sc(d.mean), f.digits + 1)}</td>
                  <td className={tdNum}>{fmt(sc(d.sd), f.digits + 1)}</td>
                  <td className={tdNum}>{fmt(sc(d.median), f.digits + 1)}</td>
                  <td className={tdNum}>{fmt(sc(d.min), f.digits + 1)}</td>
                  <td className={tdNum}>{fmt(sc(d.max), f.digits + 1)}</td>
                  <td className={tdNum}>{fmt(d.cv, 2)}</td>
                  <td className={`${td} text-xs text-amber-800`}>{out.join(', ')}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>

      <Card title="Mean of individual values vs value of the mean waveform" className="mt-4" subtitle="The group Vpp is the mean of per-file Vpp. Averaging waveforms first lowers the peak-to-peak value whenever replicates are not perfectly in phase, so both are reported.">
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className={th}>Group</th>
              <th className={`${th} text-right`}>
                Mean of individual Vpp (mV)
                <Help text="Vpp computed for each file, then averaged (valid files only)." />
              </th>
              <th className={`${th} text-right`}>
                Vpp of mean waveform (mV)
                <Help text="Waveforms interpolated onto a common time grid, averaged point-wise (raw time axis), then Vpp of that mean curve." />
              </th>
              <th className={`${th} text-right`}>Difference (%)</th>
              <th className={`${th} text-right`}>Files in mean waveform</th>
              <th className={`${th} text-right`}>Mean of individual RMS (mV)</th>
              <th className={`${th} text-right`}>RMS of mean waveform (mV)</th>
            </tr>
          </thead>
          <tbody>
            {folder.groups.map((g) => {
              const a = g.stat.stats.vpp.mean;
              const b = g.waveforms?.meanFeatures?.vpp ?? null;
              return (
                <tr key={g.key}>
                  <td className={td}>{g.label}</td>
                  <td className={tdNum}>{fmt(a !== null ? a * 1e3 : null, 3)}</td>
                  <td className={tdNum}>{fmt(b !== null ? b * 1e3 : null, 3)}</td>
                  <td className={tdNum}>{fmt(a && b !== null ? ((b - a) / a) * 100 : null, 2)}</td>
                  <td className={tdNum}>{g.waveforms?.nUsed ?? 0}</td>
                  <td className={tdNum}>{fmt(g.stat.stats.rms.mean !== null ? g.stat.stats.rms.mean * 1e3 : null, 3)}</td>
                  <td className={tdNum}>{fmt(g.waveforms?.meanFeatures ? g.waveforms.meanFeatures.rms * 1e3 : null, 3)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="text-xs text-neutral-500 mt-2">RMS of the mean waveform is taken over the group's common display window and is therefore not directly comparable with per-file window RMS.</p>
      </Card>

      <Card title="All features — group means" className="mt-4">
        <div className="overflow-x-auto">
          <table className="text-sm">
            <thead>
              <tr>
                <th className={th}>Feature</th>
                {folder.groups.map((g) => (
                  <th key={g.key} className={`${th} text-right`}>
                    {g.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {FEATURES.map((fd) => (
                <tr key={fd.key} className="hover:bg-neutral-50 cursor-pointer" onClick={() => setFeatureKey(fd.key)}>
                  <td className={td}>
                    {fd.label} {fd.unit && <span className="text-neutral-500">({fd.unit})</span>}
                  </td>
                  {folder.groups.map((g) => {
                    const d = g.stat.stats[fd.key];
                    return (
                      <td key={g.key} className={tdNum}>
                        {fmt(d.mean !== null ? d.mean * fd.scale : null, fd.digits)}
                        <span className="text-neutral-400"> ± {fmt(d.sd !== null ? d.sd * fd.scale : null, fd.digits)}</span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
