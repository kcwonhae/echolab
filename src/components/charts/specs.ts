// Builders for the recurring chart types. Data are converted from SI to display units here
// (time → µs, voltage → mV, frequency → MHz) and nowhere else.

import type { ChartSpec, Series } from './render';
import { groupStyle } from '../../lib/colors';
import type { AlignMode, GroupWaveforms } from '../../lib/types';
import type { GroupView } from '../../lib/analysis/model';

export const US = 1e6;
export const MV = 1e3;

export function toDisplay(a: ArrayLike<number>, k: number): Float64Array {
  const o = new Float64Array(a.length);
  for (let i = 0; i < a.length; i++) o[i] = a[i] * k;
  return o;
}

export const alignLabel: Record<AlignMode, string> = { raw: 'Raw time axis', peak: 'Peak alignment', xcorr: 'Cross-correlation alignment' };

/** Individual (thin, translucent) + mean (thick) first-echo waveforms of one group. */
export function groupOverlaySpec(g: GroupView, colorKeys: string[], align: AlignMode, opts: { title?: string; showIndividual?: boolean; showMean?: boolean; showSd?: boolean } = {}): ChartSpec {
  const w = g.waveforms;
  const st = groupStyle(g.key, colorKeys);
  const series: Series[] = [];
  if (w && w.t.length) {
    const tx = toDisplay(w.t, US);
    const rows = align === 'raw' ? w.members : w.aligned[align];
    if (opts.showSd) {
      const m = w.mean[align];
      const sd = w.sd[align];
      const y0 = new Float64Array(m.length);
      const y1 = new Float64Array(m.length);
      for (let i = 0; i < m.length; i++) {
        y0[i] = (m[i] - sd[i]) * MV;
        y1[i] = (m[i] + sd[i]) * MV;
      }
      series.push({ kind: 'band', id: 'sd', name: 'Mean ± SD', x: tx, y0, y1, color: st.color, opacity: 0.22 });
    }
    if (opts.showIndividual !== false) {
      rows.forEach((r, i) => {
        const mv = g.measurements.find((m) => m.file.id === w.memberIds[i]);
        series.push({
          kind: 'line',
          id: `ind-${i}`,
          name: mv ? `${mv.file.stem}${w.included[i] ? '' : ' (excluded)'}` : w.memberIds[i],
          legendGroup: 'individual',
          showInLegend: i === 0,
          x: tx,
          y: toDisplay(r, MV),
          color: w.included[i] ? st.color : '#9ca3af',
          width: 1,
          opacity: w.included[i] ? 0.35 : 0.5,
          dash: w.included[i] ? undefined : '3 3',
        });
      });
      const first = series.find((s) => s.id === 'ind-0');
      if (first) first.legendLabel = `Individual (n=${rows.length})`;
    }
    if (opts.showMean !== false) series.push({ kind: 'line', id: 'mean', name: `Mean (n=${w.nUsed})`, x: tx, y: toDisplay(w.mean[align], MV), color: st.color, width: 2.6, dash: st.dash || undefined });
  }
  return {
    title: opts.title,
    xLabel: align === 'raw' ? 'Time (µs)' : `Time (µs, ${alignLabel[align].toLowerCase()})`,
    yLabel: 'Baseline-corrected CH2 (mV)',
    series,
  };
}

/** Mean first-echo waveform of every group in a folder. */
export function folderMeansSpec(groups: GroupView[], colorKeys: string[], align: AlignMode, title?: string): ChartSpec {
  const series: Series[] = [];
  for (const g of groups) {
    const w: GroupWaveforms | undefined = g.waveforms;
    if (!w || !w.t.length || w.nUsed === 0) continue;
    const st = groupStyle(g.key, colorKeys);
    series.push({ kind: 'line', id: g.key, name: g.label, x: toDisplay(w.t, US), y: toDisplay(w.mean[align], MV), color: st.color, width: 1.8, dash: st.dash || undefined });
  }
  return { title, xLabel: 'Time (µs)', yLabel: 'Mean CH2, baseline-corrected (mV)', series };
}
