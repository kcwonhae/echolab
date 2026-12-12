import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../state/store';
import { href, navigate } from '../state/router';
import { Card, PageHeader, Button, Badge, LevelBadge, EmptyState, Help, Notice, th, td, tdNum } from '../components/ui';
import { Chart } from '../components/charts/Chart';
import { MV, toDisplay, US } from '../components/charts/specs';
import type { ChartSpec, Series } from '../components/charts/render';
import { lowerBound } from '../lib/signal/fft';
import { FEATURE_BY_KEY } from '../lib/analysis/features';
import { folderLabel } from '../lib/analysis/model';
import { groupStyle } from '../lib/colors';
import { fmt, fmtMhz, fmtMv, fmtUs, usToS } from '../lib/units';
import type { FullWaveform, WindowFeatures } from '../lib/types';

function sliceRange(w: FullWaveform, a: number, b: number) {
  const i0 = Math.max(0, lowerBound(w.t, a));
  const i1 = Math.min(w.t.length, lowerBound(w.t, b) + 1);
  return { i0, i1 };
}

const METRICS: { label: string; unit: string; get: (f: WindowFeatures, base: { baseline: number | null; noise: number | null }) => string; help: string }[] = [
  { label: 'Vmax', unit: 'mV', get: (f) => fmtMv(f.vmax), help: FEATURE_BY_KEY.vmax.help },
  { label: 'Vmin', unit: 'mV', get: (f) => fmtMv(f.vmin), help: FEATURE_BY_KEY.vmin.help },
  { label: 'Vpp', unit: 'mV', get: (f) => fmtMv(f.vpp), help: FEATURE_BY_KEY.vpp.help },
  { label: 'Peak Amplitude', unit: 'mV', get: (f) => fmtMv(f.peakAmp), help: FEATURE_BY_KEY.peakAmp.help },
  { label: 'RMS', unit: 'mV', get: (f) => fmtMv(f.rms, 3), help: FEATURE_BY_KEY.rms.help },
  { label: 'Mean Voltage', unit: 'mV', get: (f) => fmtMv(f.mean, 3), help: 'Arithmetic mean of the raw CH2 samples inside the window (includes DC offset).' },
  { label: 'Baseline (window)', unit: 'mV', get: (f) => `${fmtMv(f.baseline, 3)} (${f.baselineSource})`, help: 'Value subtracted from CH2 for RMS/energy/peak/arrival in this window: mean of CH2 in a short segment just before the window (local) or the noise-window mean (pre-trigger).' },
  { label: 'Standard Deviation', unit: 'mV', get: (f) => fmtMv(f.sd, 3), help: 'Sample SD (n−1) of the raw CH2 samples in the window.' },
  { label: 'Signal Energy', unit: 'V²·µs', get: (f) => fmt(f.energy * 1e6, 5), help: FEATURE_BY_KEY.energy.help },
  { label: 'Signal-to-Noise Ratio', unit: 'dB', get: (f) => fmt(f.snrDb, 2), help: FEATURE_BY_KEY.snr.help },
  { label: 'Time of Flight (selected method)', unit: 'µs', get: (f) => fmtUs(f.tof, 4), help: FEATURE_BY_KEY.tof.help },
  { label: 'TOF — threshold arrival', unit: 'µs', get: (f) => fmtUs(f.tofThreshold, 4), help: FEATURE_BY_KEY.tofThreshold.help },
  { label: 'TOF — envelope peak', unit: 'µs', get: (f) => fmtUs(f.tofEnvelopePeak, 4), help: FEATURE_BY_KEY.tofEnvelopePeak.help },
  { label: 'TOF — absolute peak', unit: 'µs', get: (f) => fmtUs(f.tofAbsolutePeak, 4), help: FEATURE_BY_KEY.tofAbsolutePeak.help },
  { label: 'TOF — cross-correlation', unit: 'µs', get: (f) => fmtUs(f.tofXcorr, 4), help: FEATURE_BY_KEY.tofXcorr.help },
  { label: 'Arrival Time', unit: 'µs', get: (f) => fmtUs(f.arrivalTime, 4), help: FEATURE_BY_KEY.arrival.help },
  { label: 'Peak Time', unit: 'µs', get: (f) => fmtUs(f.absPeakTime, 4), help: FEATURE_BY_KEY.peakTime.help },
  { label: 'Envelope Peak Time', unit: 'µs', get: (f) => fmtUs(f.envPeakTime, 4), help: 'Time of the maximum of the smoothed Hilbert envelope.' },
  { label: 'Pulse Width (−6 dB)', unit: 'µs', get: (f) => fmtUs(f.pulseWidth, 4), help: FEATURE_BY_KEY.pulseWidth.help },
  { label: 'Dominant Frequency', unit: 'MHz', get: (f) => fmtMhz(f.spectral?.dominantFreq), help: FEATURE_BY_KEY.domFreq.help },
  { label: 'Center Frequency', unit: 'MHz', get: (f) => fmtMhz(f.spectral?.centerFreq), help: FEATURE_BY_KEY.centerFreq.help },
  { label: '−6 dB Bandwidth', unit: 'MHz', get: (f) => fmtMhz(f.spectral?.bandwidth6), help: FEATURE_BY_KEY.bw6.help },
  { label: 'Spectral Centroid', unit: 'MHz', get: (f) => fmtMhz(f.spectral?.centroid), help: FEATURE_BY_KEY.centroid.help },
  { label: 'Correlation Coefficient', unit: '', get: (f) => fmt(f.xcorrCoef, 4), help: FEATURE_BY_KEY.xcorrCoef.help },
  { label: 'Cross-correlation Time Shift', unit: 'ns', get: (f) => fmt(f.xcorrShift !== null ? f.xcorrShift * 1e9 : null, 2), help: FEATURE_BY_KEY.xcorrShift.help },
];

export function MeasurementPage({ id }: { id: string }) {
  const { model, inventory, output, fetchWaveform, fetchRaw, updateConfig, config } = useApp();
  const [wave, setWave] = useState<FullWaveform | null>(null);
  const [sel, setSel] = useState<[number, number] | null>(null);
  const [rawOffset, setRawOffset] = useState(0);
  const [raw, setRaw] = useState<{ lines: string[]; totalLines: number } | null>(null);

  const ctx = useMemo(() => {
    if (!model) return null;
    for (const f of model.folders) for (const g of f.groups) for (const m of g.measurements) if (m.file.id === id) return { folder: f, group: g, m };
    return null;
  }, [model, id]);

  useEffect(() => {
    setWave(null);
    setSel(null);
    setRawOffset(0);
    if (id) void fetchWaveform(id).then(setWave);
  }, [id, fetchWaveform]);
  useEffect(() => {
    if (id && ctx) void fetchRaw(id, rawOffset, 60).then(setRaw).catch(() => setRaw(null));
  }, [id, rawOffset, fetchRaw, ctx]);

  if (!model || !inventory) return <EmptyState title="No experiment loaded" />;
  if (!ctx) return <EmptyState title="Measurement not found">{id}</EmptyState>;
  const { folder, group, m } = ctx;
  const r = m.result;
  const f1 = r.first;
  const st = groupStyle(group.key, model.groupColorKeys);
  const idx = group.measurements.findIndex((x) => x.file.id === id);
  const prev = group.measurements[idx - 1];
  const next = group.measurements[idx + 1];
  const txt = m.file.txtPath ? inventory.txtSettings[m.file.txtPath] : undefined;
  const selS: [number, number] | null = sel ? [usToS(sel[0]), usToS(sel[1])] : null;
  const fileCfg = config.files[id] ?? {};

  const setFileCfg = (patch: Record<string, unknown>) =>
    updateConfig((c) => {
      const cur: Record<string, unknown> = { ...(c.files[id] ?? {}), ...patch };
      for (const k of Object.keys(patch)) if (patch[k] === undefined) delete cur[k];
      return { ...c, files: { ...c.files, [id]: cur } };
    });

  // ---- chart specs
  const winRegions = [
    ...(r.noiseWindow ? [{ x0: r.noiseWindow[0] * US, x1: r.noiseWindow[1] * US, label: 'noise', color: '#6b7280', opacity: 0.08 }] : []),
    ...(f1 ? [{ x0: f1.start * US, x1: f1.end * US, label: '1st echo', color: '#1b3a73', opacity: 0.14 }] : []),
    ...(r.second ? [{ x0: r.second.start * US, x1: r.second.end * US, label: '2nd echo', color: '#1b3a73', opacity: 0.08 }] : []),
    ...Object.entries(r.extra).map(([k, w]) => ({ x0: w.start * US, x1: w.end * US, label: config.folders[folder.info.id]?.extraWindows?.find((x) => x.id === k)?.name ?? k, color: '#00b894', opacity: 0.1 })),
  ];
  const t0Line = r.t0 !== null ? [{ x: r.t0 * US, label: 't0 (transmit)', color: '#111111' }] : [];
  const ch1Spec: ChartSpec | null = wave?.tx
    ? { title: 'CH1 — transmit reference (full record)', xLabel: 'Time (µs)', yLabel: 'CH1 (V)', legend: false, series: [{ kind: 'line', id: 'ch1', name: 'CH1', x: toDisplay(wave.t, US), y: wave.tx, color: '#111111', width: 1 }], annotations: { vlines: t0Line } }
    : null;
  const ch2Spec: ChartSpec | null = wave
    ? {
        title: 'CH2 — received signal (full record, raw)',
        xLabel: 'Time (µs)',
        yLabel: 'CH2 (mV)',
        legend: false,
        series: [{ kind: 'line', id: 'ch2', name: 'CH2', x: toDisplay(wave.t, US), y: toDisplay(wave.rx, MV), color: st.color, width: 1 }],
        annotations: { regions: winRegions, vlines: [...t0Line, ...(r.blankingEnd !== null ? [{ x: r.blankingEnd * US, label: 'ringing end', color: '#6b7280' }] : [])], hlines: r.baseline !== null ? [{ y: r.baseline * MV, label: 'pre-trigger baseline', color: '#6b7280' }] : [] },
      }
    : null;
  const echoSpec: ChartSpec | null = r.echoDisplay
    ? {
        title: 'First Echo (baseline-corrected) with envelope',
        xLabel: 'Time (µs)',
        yLabel: 'CH2 − baseline (mV)',
        series: [
          { kind: 'line', id: 'x', name: 'CH2 − baseline', x: toDisplay(r.echoDisplay.t, US), y: toDisplay(r.echoDisplay.x, MV), color: st.color, width: 1.5 },
          { kind: 'line', id: 'env', name: 'Envelope', x: toDisplay(r.echoDisplay.t, US), y: toDisplay(r.echoDisplay.env, MV), color: '#111111', width: 1.2, dash: '4 3', opacity: 0.7 },
        ],
        annotations: f1
          ? {
              regions: [{ x0: f1.start * US, x1: f1.end * US, label: 'analysis window', color: '#1b3a73', opacity: 0.08 }],
              vlines: [...(f1.arrivalTime !== null ? [{ x: f1.arrivalTime * US, label: 'arrival (TOF ref.)', color: '#1b3a73', dash: '' }] : []), { x: f1.absPeakTime * US, label: 'peak time', color: '#6b7280' }],
              points: [
                { x: f1.vmaxTime * US, y: f1.vmaxCorr * MV, label: `Vmax ${fmtMv(f1.vmax, 1)} mV`, color: '#111111' },
                { x: f1.vminTime * US, y: f1.vminCorr * MV, label: `Vmin ${fmtMv(f1.vmin, 1)} mV`, color: '#111111' },
              ],
            }
          : undefined,
      }
    : null;
  let secondSpec: ChartSpec | null = null;
  if (wave && r.second) {
    const pad = 1.5e-6;
    const { i0, i1 } = sliceRange(wave, r.second.start - pad, r.second.end + pad);
    const x = new Float64Array(i1 - i0);
    for (let i = i0; i < i1; i++) x[i - i0] = (wave.rx[i] - r.second.baseline) * MV;
    secondSpec = {
      title: 'Second Echo (baseline-corrected)',
      xLabel: 'Time (µs)',
      yLabel: 'CH2 − baseline (mV)',
      legend: false,
      series: [{ kind: 'line', id: 'x2', name: 'CH2', x: toDisplay(wave.t.subarray(i0, i1), US), y: x, color: st.color, width: 1.5 }],
      annotations: { regions: [{ x0: r.second.start * US, x1: r.second.end * US, color: '#1b3a73', opacity: 0.08 }] },
    };
  }
  let fftSpec: ChartSpec | null = null;
  if (r.spectrum && output) {
    const out = output.freqGrid;
    const s = config.settings;
    const series: Series[] = [{ kind: 'line', id: 'spec', name: 'Amplitude spectrum', x: toDisplay(out, 1e-6), y: toDisplay(r.spectrum, MV), color: st.color, width: 1.6 }];
    const sp = f1?.spectral;
    fftSpec = {
      title: 'FFT Spectrum of the first-echo window (Hann window, zero-padded)',
      xLabel: 'Frequency (MHz)',
      yLabel: 'Amplitude (mV)',
      legend: false,
      series,
      annotations: {
        regions: [
          { x0: s.fftMinMHz, x1: Math.min(s.fftMaxMHz, s.spectrumGridMaxMHz), label: 'analysis band', color: '#6b7280', opacity: 0.04 },
          ...(sp?.fLow6 && sp.fHigh6 ? [{ x0: sp.fLow6 * 1e-6, x1: sp.fHigh6 * 1e-6, label: '−6 dB band', color: '#1b3a73', opacity: 0.1 }] : []),
        ],
        vlines: sp?.dominantFreq ? [{ x: sp.dominantFreq * 1e-6, label: `dominant ${fmtMhz(sp.dominantFreq)} MHz`, color: '#111111' }] : [],
      },
    };
  }

  return (
    <>
      <PageHeader
        title={m.file.fileName}
        subtitle={`${group.label} · replicate ${m.cls.replicate ?? '—'} · ${folder.info.name} (${folderLabel(folder.info)})`}
        crumbs={[{ label: 'Waveform Analysis', href: href('waveform') }, { label: folder.info.name, href: href('waveform', folder.info.id) }, { label: group.label, href: href('waveform', folder.info.id, group.key) }, { label: m.file.fileName }]}
        actions={
          <>
            <Button small disabled={!prev} onClick={() => prev && navigate('measurement', prev.file.id)}>
              ← Previous
            </Button>
            <Button small disabled={!next} onClick={() => next && navigate('measurement', next.file.id)}>
              Next →
            </Button>
            <label className="text-xs inline-flex items-center gap-1.5 ml-2">
              <input type="checkbox" checked={!fileCfg.excluded} onChange={(e) => setFileCfg({ excluded: e.target.checked ? undefined : true })} /> use in statistics
            </label>
          </>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        {r.status === 'ok' ? <LevelBadge level="ok">Echo detected</LevelBadge> : r.status === 'no-echo' ? <LevelBadge level="warn">No Reliable Echo</LevelBadge> : <LevelBadge level="error">Error</LevelBadge>}
        <span className="text-neutral-600">{r.statusReason}</span>
        {f1 && <Badge tone="navy">window: {f1.source}</Badge>}
        {m.excluded && <Badge tone="warn">excluded by user</Badge>}
      </div>

      <Card title="Analysis window" className="mb-4" subtitle="Use 'Select range' on the CH2 or First Echo chart, then apply. The original CSV is never modified.">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-neutral-600">Selection: {sel ? `${fmt(sel[0], 3)}–${fmt(sel[1], 3)} µs` : 'none'}</span>
          <Button small disabled={!selS} onClick={() => selS && setFileCfg({ window: selS })}>
            Use as window for this file
          </Button>
          <Button small disabled={!selS} onClick={() => selS && updateConfig((c) => ({ ...c, folders: { ...c.folders, [folder.info.id]: { ...(c.folders[folder.info.id] ?? {}), commonWindow: selS } } }))}>
            Apply to whole folder (common window)
          </Button>
          <Button small disabled={!selS} onClick={() => selS && setFileCfg({ noise: selS })}>
            Use as noise window for this file
          </Button>
          {(fileCfg.window || fileCfg.noise) && (
            <Button small variant="ghost" onClick={() => setFileCfg({ window: undefined, noise: undefined })}>
              Reset this file to automatic
            </Button>
          )}
        </div>
      </Card>

      {!wave && <div className="text-sm text-neutral-500 mb-4">Loading waveform…</div>}
      <div className="grid xl:grid-cols-2 gap-4">
        {ch1Spec && (
          <Card title="CH1 waveform">
            <Chart spec={ch1Spec} height={260} exportName={`${m.file.stem}_CH1`} />
          </Card>
        )}
        {ch2Spec && (
          <Card title="CH2 waveform">
            <Chart spec={ch2Spec} height={260} onSelectRange={setSel} selection={sel} exportName={`${m.file.stem}_CH2`} />
          </Card>
        )}
        {echoSpec ? (
          <Card title="First Echo (zoomed)">
            <Chart spec={echoSpec} height={300} onSelectRange={setSel} selection={sel} exportName={`${m.file.stem}_first_echo`} />
          </Card>
        ) : (
          <Card title="First Echo (zoomed)">
            <Notice level="warn" title="No Reliable Echo">
              {r.statusReason}. TOF and echo features are N/A. Select a range on the CH2 chart to analyse a window manually if you know where the echo is.
            </Notice>
          </Card>
        )}
        <Card title="Second Echo">{secondSpec ? <Chart spec={secondSpec} height={300} exportName={`${m.file.stem}_second_echo`} /> : <div className="text-sm text-neutral-500">{r.secondReason}</div>}</Card>
        {fftSpec && (
          <Card title="FFT Spectrum" subtitle={f1?.spectral ? `Resolution 1/T = ${fmtMhz(f1.spectral.resolution)} MHz (zero-padding interpolates, it does not add resolution). Band ${config.settings.fftMinMHz}–${config.settings.fftMaxMHz} MHz.` : undefined}>
            <Chart spec={fftSpec} height={280} exportName={`${m.file.stem}_spectrum`} />
          </Card>
        )}
      </div>

      <div className="grid xl:grid-cols-3 gap-4 mt-4">
        <Card title="Signal Analysis — First Echo" className="xl:col-span-2">
          {f1 ? (
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={th}>Quantity</th>
                  <th className={`${th} text-right`}>Value</th>
                  <th className={th}>Unit</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className={td}>
                    Analysis window
                    <Help text="Start–end of the window used for all features below." />
                  </td>
                  <td className={tdNum}>
                    {fmtUs(f1.start, 3)} – {fmtUs(f1.end, 3)}
                  </td>
                  <td className={td}>µs</td>
                </tr>
                <tr>
                  <td className={td}>
                    Transmit reference t0
                    <Help text={FEATURE_BY_KEY.t0.help} />
                  </td>
                  <td className={tdNum}>{fmtUs(r.t0, 4)}</td>
                  <td className={td}>µs</td>
                </tr>
                <tr>
                  <td className={td}>
                    DC offset / noise RMS (noise window)
                    <Help text="Mean and sample SD of CH2 in the noise window (default: pre-trigger part of the record)." />
                  </td>
                  <td className={tdNum}>
                    {fmtMv(r.dcOffset, 3)} / {fmtMv(r.noiseRms, 3)}
                  </td>
                  <td className={td}>mV</td>
                </tr>
                {METRICS.map((mt) => (
                  <tr key={mt.label} className="hover:bg-neutral-50">
                    <td className={td}>
                      {mt.label}
                      <Help text={mt.help} />
                    </td>
                    <td className={tdNum}>{mt.get(f1, { baseline: r.baseline, noise: r.noiseRms })}</td>
                    <td className={td}>{mt.unit}</td>
                  </tr>
                ))}
                <tr>
                  <td className={td}>
                    Relative Vpp vs reference
                    <Help text={FEATURE_BY_KEY.relVpp.help} />
                  </td>
                  <td className={tdNum}>{fmt(m.derived?.relVppPct ?? null, 2)}</td>
                  <td className={td}>%</td>
                </tr>
                <tr>
                  <td className={td}>
                    Relative time shift vs reference
                    <Help text={FEATURE_BY_KEY.relShift.help} />
                  </td>
                  <td className={tdNum}>{fmt(m.derived?.relTimeShift != null ? m.derived.relTimeShift * 1e9 : null, 2)}</td>
                  <td className={td}>ns</td>
                </tr>
                <tr>
                  <td className={td}>
                    Second echo Vpp / ratio 1st:2nd
                    <Help text={FEATURE_BY_KEY.echoRatio.help} />
                  </td>
                  <td className={tdNum}>
                    {fmtMv(r.second?.vpp ?? null)} / {fmt(m.derived?.echoRatio ?? null, 3)}
                  </td>
                  <td className={td}>mV / –</td>
                </tr>
              </tbody>
            </table>
          ) : (
            <div className="text-sm text-neutral-500">No first-echo window — values are N/A.</div>
          )}
          {Object.keys(r.extra).length > 0 && (
            <table className="w-full text-sm mt-4">
              <thead>
                <tr>
                  <th className={th}>Custom window</th>
                  <th className={`${th} text-right`}>Range (µs)</th>
                  <th className={`${th} text-right`}>Vpp (mV)</th>
                  <th className={`${th} text-right`}>RMS (mV)</th>
                  <th className={`${th} text-right`}>SNR (dB)</th>
                  <th className={`${th} text-right`}>Peak time (µs)</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(r.extra).map(([k, w]) => (
                  <tr key={k}>
                    <td className={td}>{config.folders[folder.info.id]?.extraWindows?.find((x) => x.id === k)?.name ?? k}</td>
                    <td className={tdNum}>
                      {fmtUs(w.start, 2)}–{fmtUs(w.end, 2)}
                    </td>
                    <td className={tdNum}>{fmtMv(w.vpp)}</td>
                    <td className={tdNum}>{fmtMv(w.rms, 3)}</td>
                    <td className={tdNum}>{fmt(w.snrDb, 1)}</td>
                    <td className={tdNum}>{fmtUs(w.absPeakTime, 3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <div className="space-y-4">
          <Card title="Data quality">
            <ul className="space-y-1.5 text-sm">
              {r.quality.map((q, i) => (
                <li key={i} className="flex gap-2 items-start">
                  <LevelBadge level={q.level}>{q.id}</LevelBadge>
                  <span className="text-neutral-700 text-[13px]">{q.message}</span>
                </li>
              ))}
            </ul>
          </Card>
          <Card title="Oscilloscope settings (TXT)" subtitle={m.file.txtPath ?? 'No TXT file with the same name'}>
            {txt ? (
              <>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs mb-3">
                  {(
                    [
                      ['CH1 scale', txt.ch1Scale],
                      ['CH2 scale', txt.ch2Scale],
                      ['CH2 offset', txt.ch2Pos],
                      ['Trigger', txt.triggerSource ? `${txt.triggerSource}, ${txt.triggerSlope}, ${txt.triggerLevel}` : undefined],
                      ['Timebase', txt.timebaseScale],
                      ['Delay', txt.timebaseDelay],
                      ['Acquisition', txt.acquisitionMode],
                      ['Averages', txt.averages?.toString()],
                    ] as [string, string | undefined][]
                  ).map(([k, v]) => (
                    <div key={k} className="contents">
                      <dt className="text-neutral-500">{k}</dt>
                      <dd className="font-mono">{v ?? '—'}</dd>
                    </div>
                  ))}
                </dl>
                <pre className="text-[11px] leading-4 bg-neutral-50 border border-neutral-200 p-2 max-h-64 overflow-auto whitespace-pre-wrap">{txt.raw}</pre>
              </>
            ) : (
              <div className="text-sm text-neutral-500">—</div>
            )}
          </Card>
        </div>
      </div>

      <Card title="Original CSV data" className="mt-4" subtitle={`Read-only view of the file inside the ZIP (${raw?.totalLines ?? '…'} lines). Columns: ${m.file.columnNames.join(', ')} · units: ${m.file.units.join(', ') || '—'} · encoding ${m.file.encoding}`}>
        <div className="flex items-center gap-2 mb-2">
          <Button small disabled={rawOffset === 0} onClick={() => setRawOffset(Math.max(0, rawOffset - 60))}>
            ← Prev
          </Button>
          <Button small disabled={!raw || rawOffset + 60 >= raw.totalLines} onClick={() => setRawOffset(rawOffset + 60)}>
            Next →
          </Button>
          <span className="text-xs text-neutral-500">
            lines {rawOffset + 1}–{Math.min(rawOffset + 60, raw?.totalLines ?? 0)}
          </span>
        </div>
        <pre className="text-[11px] leading-4 bg-neutral-50 border border-neutral-200 p-2 max-h-80 overflow-auto">{raw?.lines.map((l, i) => `${String(rawOffset + i + 1).padStart(6)}  ${l}`).join('\n')}</pre>
      </Card>
    </>
  );
}
