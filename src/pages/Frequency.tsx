import { useMemo, useState } from 'react';
import { useApp } from '../state/store';
import { Card, PageHeader, Select, EmptyState, Swatch, Help, th, td, tdNum } from '../components/ui';
import { Chart } from '../components/charts/Chart';
import type { ChartSpec, Series } from '../components/charts/render';
import { FEATURE_BY_KEY } from '../lib/analysis/features';
import { folderLabel } from '../lib/analysis/model';
import { groupStyle } from '../lib/colors';
import { fmt } from '../lib/units';

export function FrequencyPage() {
  const { model, output, config } = useApp();
  const [folderId, setFolderId] = useState<string>('');
  const [scale, setScale] = useState<'linear' | 'db'>('linear');
  const folder = model?.folders.find((f) => f.info.id === folderId) ?? model?.folders[0];

  const spec = useMemo<ChartSpec | null>(() => {
    if (!folder || !output || !model) return null;
    const grid = output.freqGrid;
    const x = Float64Array.from(grid, (v) => v * 1e-6);
    const series: Series[] = [];
    for (const g of folder.groups) {
      const ms = g.waveforms?.meanSpectrum;
      if (!ms) continue;
      let peak = 0;
      for (const v of ms) if (v > peak) peak = v;
      const st = groupStyle(g.key, model.groupColorKeys);
      const y = Float64Array.from(ms, (v) => (scale === 'linear' ? v * 1e3 : peak > 0 && v > 0 ? 20 * Math.log10(v / peak) : NaN));
      series.push({ kind: 'line', id: g.key, name: g.label, x, y, color: st.color, width: 1.6, dash: st.dash || undefined });
    }
    const s = config.settings;
    return {
      title: `Mean amplitude spectrum of the first echo — ${folder.info.name}`,
      xLabel: 'Frequency (MHz)',
      yLabel: scale === 'linear' ? 'Amplitude (mV)' : 'Amplitude re group peak (dB)',
      series,
      yDomain: scale === 'db' ? [-40, 3] : undefined,
      annotations: { regions: [{ x0: s.fftMinMHz, x1: Math.min(s.fftMaxMHz, s.spectrumGridMaxMHz), label: 'analysis band', color: '#6b7280', opacity: 0.04 }], hlines: scale === 'db' ? [{ y: -6, label: '−6 dB', color: '#6b7280' }] : [] },
    };
  }, [folder, output, model, scale, config.settings]);

  if (!model || !folder) return <EmptyState title="No experiment loaded" />;
  const keys = ['domFreq', 'centerFreq', 'bw6', 'centroid', 'pulseWidth'];
  const s = config.settings;
  return (
    <>
      <PageHeader
        title="Frequency Analysis"
        subtitle="FFT of the baseline-corrected first-echo window of every file; group curves are the mean of the individual amplitude spectra."
        actions={
          <>
            <Select label="Folder" value={folder.info.id} onChange={setFolderId} options={model.folders.map((f) => ({ value: f.info.id, label: `${f.info.name} (${folderLabel(f.info)})` }))} />
            <Select
              label="Scale"
              value={scale}
              onChange={setScale}
              options={[
                { value: 'linear', label: 'Linear (mV)' },
                { value: 'db', label: 'dB re peak' },
              ]}
            />
          </>
        }
      />
      <Card>{spec && <Chart spec={spec} height={420} exportName={`${model.experimentName}_${folder.info.name}_spectra_${scale}`} />}</Card>
      <Card title="Spectral features (mean ± SD of per-file values)" className="mt-4">
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className={th}>Group</th>
              <th className={`${th} text-right`}>n</th>
              {keys.map((k) => (
                <th key={k} className={`${th} text-right`}>
                  {FEATURE_BY_KEY[k].label} ({FEATURE_BY_KEY[k].unit})
                  <Help text={FEATURE_BY_KEY[k].help} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {folder.groups.map((g) => {
              const st = groupStyle(g.key, model.groupColorKeys);
              return (
                <tr key={g.key}>
                  <td className={td}>
                    <span className="inline-flex items-center gap-2">
                      <Swatch color={st.color} dash={st.dash} />
                      {g.label}
                    </span>
                  </td>
                  <td className={tdNum}>{g.stat.nValid}</td>
                  {keys.map((k) => {
                    const d = g.stat.stats[k];
                    const f = FEATURE_BY_KEY[k];
                    return (
                      <td key={k} className={tdNum}>
                        {fmt(d.mean !== null ? d.mean * f.scale : null, f.digits)} ± {fmt(d.sd !== null ? d.sd * f.scale : null, f.digits)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
      <Card title="Definitions" className="mt-4">
        <ul className="text-sm text-neutral-700 list-disc pl-5 space-y-1">
          <li>Segment: the first-echo analysis window of each file, baseline-corrected; sampling interval taken from the CSV time axis (Δt median).</li>
          <li>Window function: Hann; amplitude corrected for the window's coherent gain; zero-padded to ≥ 4× the segment length (≥ 4096 points). Zero-padding interpolates the spectrum but the true resolution is 1/(window duration).</li>
          <li>
            Analysis band: {s.fftMinMHz}–{s.fftMaxMHz} MHz (Settings → Spectrum). Dominant frequency = spectral maximum in the band (parabolic interpolation). −6 dB band = contiguous range around the maximum where amplitude ≥ 50 % of the peak; center frequency = its midpoint. Spectral centroid = Σf·|X|²/Σ|X|².
          </li>
          <li>Short echo windows (a few µs) give a coarse resolution (≈ 0.25–0.5 MHz); compare spectral features only between identical window settings.</li>
        </ul>
      </Card>
    </>
  );
}
