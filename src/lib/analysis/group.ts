// Group-level waveforms: common time grid, interpolation of every member, mean ± SD,
// and the two alignment modes (peak, cross-correlation). Alignment is for shape comparison only;
// measurement TOF values are never computed from aligned data.

import { hilbertEnvelope, interp } from '../signal/fft';
import { crossCorrelate } from '../signal/xcorr';
import { median } from '../io/signal';
import type { AlignMode, GroupWaveforms, Range } from '../types';

export interface GroupMemberInput {
  id: string;
  t: Float64Array;
  x: Float64Array; // baseline corrected
  dt: number;
  window: Range | null;
  absPeakTime: number | null;
  included: boolean;
  t0: number | null;
}

export function meanSd(rows: Float32Array[], use: boolean[], n: number): { mean: Float32Array; sd: Float32Array; count: Uint16Array } {
  const mean = new Float32Array(n);
  const sd = new Float32Array(n);
  const count = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    let k = 0;
    for (let r = 0; r < rows.length; r++) {
      if (!use[r]) continue;
      const v = rows[r][i];
      if (Number.isFinite(v)) {
        s += v;
        k++;
      }
    }
    count[i] = k;
    if (k === 0) {
      mean[i] = NaN;
      sd[i] = NaN;
      continue;
    }
    const m = s / k;
    let ss = 0;
    for (let r = 0; r < rows.length; r++) {
      if (!use[r]) continue;
      const v = rows[r][i];
      if (Number.isFinite(v)) ss += (v - m) ** 2;
    }
    mean[i] = m;
    sd[i] = k > 1 ? Math.sqrt(ss / (k - 1)) : NaN;
  }
  return { mean, sd, count };
}

function resampleShifted(grid: Float64Array, m: GroupMemberInput, shift: number): Float32Array {
  const out = new Float32Array(grid.length);
  for (let i = 0; i < grid.length; i++) out[i] = interp(m.t, m.x, grid[i] + shift);
  return out;
}

export function buildGroupWaveforms(
  folderId: string,
  groupKey: string,
  members: GroupMemberInput[],
  fallback: Range | null,
  padS: number,
  xcorrMaxLag: number,
): GroupWaveforms {
  const used = members.map((m) => m.included);
  const withWin = members.filter((m) => m.included && m.window);
  let range: Range | null = null;
  let windowSource: GroupWaveforms['windowSource'] = 'none';
  if (withWin.length) {
    range = [Math.min(...withWin.map((m) => m.window![0])) - padS, Math.max(...withWin.map((m) => m.window![1])) + padS];
    windowSource = 'members';
  } else if (fallback) {
    range = [fallback[0] - padS, fallback[1] + padS];
    windowSource = 'folder-fallback';
  }
  const dt = median(members.map((m) => m.dt)) || 1e-8;
  const n = range ? Math.max(2, Math.floor((range[1] - range[0]) / dt) + 1) : 0;
  const grid = new Float64Array(n);
  for (let i = 0; i < n; i++) grid[i] = range![0] + i * dt;

  const raw = members.map((m) => resampleShifted(grid, m, 0));
  const rawStats = meanSd(raw, used, n);

  // peak alignment: shift each member so its |x| peak coincides with the group median peak time
  const peaks = members.map((m) => (m.included ? m.absPeakTime : null)).filter((v): v is number => v !== null);
  const peakRef = peaks.length ? median(peaks) : null;
  const peakShifts = members.map((m) => (peakRef !== null && m.absPeakTime !== null ? m.absPeakTime - peakRef : null));
  const peakAligned = members.map((m, i) => (peakShifts[i] !== null ? resampleShifted(grid, m, peakShifts[i]!) : raw[i]));
  const peakStats = meanSd(peakAligned, used.map((u, i) => u && peakShifts[i] !== null), n);

  // xcorr alignment against the raw group mean (only where every included member is present)
  const full: number[] = [];
  const nUsed = used.filter(Boolean).length;
  for (let i = 0; i < n; i++) if (rawStats.count[i] === nUsed && nUsed > 0) full.push(i);
  const xShifts: (number | null)[] = members.map(() => null);
  const xCoefs: (number | null)[] = members.map(() => null);
  if (full.length >= 8) {
    const a = full[0];
    const b = full[full.length - 1];
    const ref = rawStats.mean.subarray(a, b + 1);
    members.forEach((m, i) => {
      const r = crossCorrelate(ref, grid[a], dt, m.t, m.x, xcorrMaxLag);
      if (r) {
        xShifts[i] = r.shift;
        xCoefs[i] = r.coef;
      }
    });
  }
  const xAligned = members.map((m, i) => (xShifts[i] !== null ? resampleShifted(grid, m, xShifts[i]!) : raw[i]));
  const xStats = meanSd(xAligned, used.map((u, i) => u && xShifts[i] !== null), n);

  // features of the mean waveform (≠ mean of individual features)
  let meanFeatures: GroupWaveforms['meanFeatures'] = null;
  if (n > 0 && nUsed > 0) {
    let mx = -Infinity;
    let mn = Infinity;
    let ss = 0;
    let k = 0;
    const filled = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const v = rawStats.mean[i];
      if (!Number.isFinite(v)) continue;
      filled[i] = v;
      if (v > mx) mx = v;
      if (v < mn) mn = v;
      ss += v * v;
      k++;
    }
    const env = hilbertEnvelope(filled);
    let iPk = -1;
    for (let i = 0; i < n; i++) if (Number.isFinite(rawStats.mean[i]) && (iPk < 0 || env[i] > env[iPk])) iPk = i;
    const t0s = members.filter((m) => m.included && m.t0 !== null).map((m) => m.t0!);
    const t0Mean = t0s.length ? t0s.reduce((p, c) => p + c, 0) / t0s.length : null;
    const envPeakTime = iPk >= 0 ? grid[iPk] : null;
    meanFeatures = k ? { vpp: mx - mn, rms: Math.sqrt(ss / k), envPeakTime, tofEnvelopePeak: envPeakTime !== null && t0Mean !== null ? envPeakTime - t0Mean : null } : null;
  }

  const mk = <T>(r: T, p: T, x: T): Record<AlignMode, T> => ({ raw: r, peak: p, xcorr: x });
  return {
    folderId,
    groupKey,
    t: grid,
    memberIds: members.map((m) => m.id),
    included: used,
    members: raw,
    aligned: { peak: peakAligned, xcorr: xAligned },
    shifts: { peak: peakShifts, xcorr: xShifts, xcorrCoef: xCoefs },
    mean: mk(rawStats.mean, peakStats.mean, xStats.mean),
    sd: mk(rawStats.sd, peakStats.sd, xStats.sd),
    count: mk(rawStats.count, peakStats.count, xStats.count),
    nUsed,
    windowSource,
    meanFeatures,
    meanSpectrum: null,
  };
}
