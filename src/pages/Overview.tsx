import { useApp } from '../state/store';
import { href, navigate } from '../state/router';
import { Card, PageHeader, Stat, Badge, Swatch, th, td, tdNum, Notice } from '../components/ui';
import { Chart } from '../components/charts/Chart';
import { folderMeansSpec } from '../components/charts/specs';
import { Dropzone } from '../components/Dropzone';
import { folderLabel } from '../lib/analysis/model';
import { groupStyle } from '../lib/colors';
import { fmt } from '../lib/units';

export function OverviewPage() {
  const { model, status, stored, metadata, alignMode, openStored } = useApp();
  if (!model) {
    return (
      <>
        <PageHeader title="Overview" subtitle="Upload an experiment ZIP to start. Nothing is sent to any server." />
        <Dropzone />
        {stored.length > 0 && (
          <Card title="Stored experiments in this browser" className="mt-6">
            <ul className="divide-y divide-neutral-100 text-sm">
              {stored.slice(0, 6).map((r) => (
                <li key={r.id} className="flex items-center justify-between py-2">
                  <span>
                    <span className="font-medium">{r.experimentName}</span> <span className="text-neutral-500">· {r.zipName} · {r.fileCount} CSV · updated {new Date(r.updatedAt).toLocaleString()}</span>
                  </span>
                  <button className="text-navy-700 hover:underline text-sm" onClick={() => void openStored(r.id).then(() => navigate('overview'))}>
                    Open
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </>
    );
  }

  const freqs = model.folders.map((f) => folderLabel(f.info)).join(' / ');
  const noEcho = model.folders.flatMap((f) => f.groups.flatMap((g) => g.measurements.filter((m) => m.result.status === 'no-echo'))).length;
  const statusText = status === 'analyzing' ? 'Recomputing…' : status === 'loading' ? 'Loading…' : model.errors ? `Done · ${model.errors} error(s)` : 'Complete';

  return (
    <>
      <PageHeader title="Overview" subtitle="Experiment → frequency / condition folder → sample group → individual measurement" />
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 border border-neutral-200 rounded-sm mb-5" data-testid="summary">
        <Stat label="Experiment Name" value={metadata.experimentName || model.experimentName} />
        <Stat label="Total CSV Files" value={model.totalFiles} />
        <Stat label="Total Groups" value={model.totalGroups} sub={`${model.folders.length} folder(s)`} />
        <Stat label="Frequency" value={freqs || '—'} />
        <Stat label="Valid Measurements" value={`${model.totalValid} / ${model.totalFiles}`} sub={noEcho ? `${noEcho} without reliable echo` : undefined} />
        <Stat label="Analysis Status" value={statusText} />
      </div>
      {model.folders.some((f) => f.info.gainDb === null) && model.folders.length > 1 && (
        <div className="mb-4">
          <Notice level="info">
            Receiver gain is not stated for some folders. Amplitude values (Vpp, RMS, energy) are analysed per folder; set the gain under Settings → Folders if known.
          </Notice>
        </div>
      )}
      <div className="grid grid-cols-1 2xl:grid-cols-2 gap-5">
        {model.folders.map((f) => (
          <Card
            key={f.info.id}
            title={
              <span>
                {f.info.name} <span className="text-neutral-500 font-normal">· {folderLabel(f.info)}</span>
              </span>
            }
            subtitle={`${f.files} CSV · ${f.groups.length} sample groups · ${f.valid} valid · reference: ${f.referenceKey ? (f.groups.find((g) => g.key === f.referenceKey)?.label ?? '—') : 'none'}`}
            onTitleClick={() => navigate('waveform', f.info.id)}
            actions={
              <a className="text-sm text-navy-700 hover:underline" href={href('waveform', f.info.id)}>
                Open folder →
              </a>
            }
          >
            <Chart spec={folderMeansSpec(f.groups, model.groupColorKeys, alignMode, `Mean First Echo by group — ${f.info.name}`)} height={300} exportName={`${model.experimentName}_${f.info.name}_group_means`} />
            <div className="overflow-x-auto mt-3">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={th}>Group</th>
                  <th className={`${th} text-right`}>n</th>
                  <th className={`${th} text-right`}>Vpp (mV)</th>
                  <th className={`${th} text-right`}>RMS (mV)</th>
                  <th className={`${th} text-right`}>TOF (µs)</th>
                  <th className={`${th} text-right`}>SNR (dB)</th>
                </tr>
              </thead>
              <tbody>
                {f.groups.map((g) => {
                  const s = g.stat.stats;
                  const st = groupStyle(g.key, model.groupColorKeys);
                  const ms = (k: string, sc: number, d: number) => `${fmt(s[k].mean !== null ? s[k].mean! * sc : null, d)} ± ${fmt(s[k].sd !== null ? s[k].sd! * sc : null, d)}`;
                  return (
                    <tr key={g.key} className="hover:bg-neutral-50 cursor-pointer" onClick={() => navigate('waveform', f.info.id, g.key)}>
                      <td className={td}>
                        <span className="inline-flex items-center gap-2">
                          <Swatch color={st.color} dash={st.dash} />
                          {g.label}
                          {g.key === f.referenceKey && <Badge tone="navy">reference</Badge>}
                        </span>
                      </td>
                      <td className={tdNum}>
                        {g.stat.nValid}/{g.stat.nTotal}
                      </td>
                      <td className={tdNum}>{ms('vpp', 1e3, 2)}</td>
                      <td className={tdNum}>{ms('rms', 1e3, 2)}</td>
                      <td className={tdNum}>{ms('tof', 1e6, 3)}</td>
                      <td className={tdNum}>{ms('snr', 1, 1)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          </Card>
        ))}
      </div>
    </>
  );
}
