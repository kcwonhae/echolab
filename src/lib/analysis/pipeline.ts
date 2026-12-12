// Full analysis pass over all parsed measurements. Pure function of (inventory, signals, config):
// re-running it with a changed config (windows, exclusions, settings) recomputes everything.

import { analyseMeasurement, selectTof, type MeasurementCore } from '../signal/echo';
import { analyseSpectrum, makeFreqGrid, spectrumOnGrid } from '../signal/spectral';
import { crossCorrelate } from '../signal/xcorr';
import { lowerBound } from '../signal/fft';
import { detectClipLevels, median, type CleanSignal } from '../io/signal';
import { classificationFromLabel, classifyFileName } from '../io/classify';
import { buildGroupWaveforms, type GroupMemberInput } from './group';
import type { AnalysisConfig, AnalysisOutput, Classification, FileEntry, GroupWaveforms, Inventory, MeasurementResult, Range } from '../types';

export function effectiveClassification(f: FileEntry, config: AnalysisConfig): Classification {
  const fc = config.files[f.id];
  if (fc?.groupLabel) {
    const c = classificationFromLabel(fc.groupLabel, config.settings.conditionName, config.settings.conditionUnit);
    return { ...c, replicate: f.classification.replicate };
  }
  // re-classify with the current naming settings (condition name / unit may have been edited)
  return classifyFileName(f.fileName, config.settings.conditionName, config.settings.conditionUnit);
}

/** Reference group of a folder: explicit config, else the "Onlyglass" group if present, else null. */
export function resolveReference(folderId: string, groupKeys: string[], config: AnalysisConfig): string | null {
  const explicit = config.folders[folderId]?.referenceGroupKey;
  if (explicit === null) return null;
  if (explicit && groupKeys.includes(explicit)) return explicit;
  return groupKeys.includes('ref:onlyglass') ? 'ref:onlyglass' : null;
}

export function runAnalysis(
  inventory: Inventory,
  signals: Map<string, CleanSignal>,
  config: AnalysisConfig,
  onProgress?: (done: number, total: number) => void,
): AnalysisOutput {
  const started = Date.now();
  const s = config.settings;
  const us = 1e-6;
  const freqGrid = makeFreqGrid(s.spectrumGridMaxMHz * 1e6, s.spectrumGridStepMHz * 1e6);
  const measurements: MeasurementResult[] = [];
  const cores = new Map<string, { core: MeasurementCore; sig: CleanSignal }>();
  const files = inventory.files;

  files.forEach((f, idx) => {
    const cls = effectiveClassification(f, config);
    const base: MeasurementResult = {
      id: f.id,
      folderId: f.folderId,
      groupKey: cls.groupKey,
      status: 'error',
      statusReason: '',
      t0: null,
      t0Reason: '',
      baseline: null,
      dcOffset: null,
      baselineMedian: null,
      noiseRms: null,
      noiseWindow: null,
      blankingEnd: null,
      first: null,
      second: null,
      secondReason: '',
      extra: {},
      quality: [...f.quality],
      echoDisplay: null,
      spectrum: null,
    };
    const sig = signals.get(f.id);
    if (!sig || f.parseStatus !== 'ok') {
      base.error = f.parseError ?? 'not parsed';
      base.statusReason = base.error;
      measurements.push(base);
      onProgress?.(idx + 1, files.length);
      return;
    }
    try {
      const folderCfg = config.folders[f.folderId] ?? {};
      const fileCfg = config.files[f.id] ?? {};
      const manual = fileCfg.window
        ? { range: fileCfg.window, source: 'file-manual' as const }
        : folderCfg.commonWindow
          ? { range: folderCfg.commonWindow, source: 'folder-common' as const }
          : undefined;
      const core = analyseMeasurement({
        t: sig.t,
        tx: sig.tx,
        rx: sig.rx,
        dt: sig.dt,
        settings: s,
        firstSearch: folderCfg.firstSearch,
        secondSearch: folderCfg.secondSearch,
        noise: fileCfg.noise ?? folderCfg.noise,
        manualWindow: manual,
        extraWindows: (folderCfg.extraWindows ?? []).map((w) => ({ id: w.id, range: w.range })),
        clip: detectClipLevels(sig.rx),
      });
      cores.set(f.id, { core, sig });
      base.t0 = core.t0;
      base.t0Reason = core.t0Reason;
      base.baseline = core.noise?.mean ?? null;
      base.dcOffset = core.noise?.mean ?? null;
      base.baselineMedian = core.noise?.median ?? null;
      base.noiseRms = core.noise?.rms ?? null;
      base.noiseWindow = core.noise?.window ?? null;
      base.blankingEnd = core.blankingEnd;
      base.first = core.first;
      base.second = core.second;
      base.secondReason = core.secondReason;
      base.extra = core.extra;
      base.quality = [...f.quality, ...core.quality];
      base.status = core.first && core.first.reliable ? 'ok' : 'no-echo';
      base.statusReason = core.firstReason;
      if (core.first) {
        const pad = s.displayPadUs * us;
        const a = lowerBound(sig.t, core.first.start - pad);
        const b = Math.min(sig.t.length, lowerBound(sig.t, core.first.end + pad) + 1);
        base.echoDisplay = { t: sig.t.slice(a, b), x: core.x.slice(a, b), env: core.env.slice(a, b) };
        const i0 = lowerBound(sig.t, core.first.start);
        const i1 = lowerBound(sig.t, core.first.end) + 1;
        const { spec } = analyseSpectrum(core.x.subarray(i0, i1), sig.dt, s.fftMinMHz * 1e6, s.fftMaxMHz * 1e6);
        base.spectrum = spectrumOnGrid(spec, freqGrid);
      }
    } catch (e) {
      base.status = 'error';
      base.error = (e as Error).message;
      base.statusReason = `Analysis failed: ${base.error}`;
      base.quality.push({ id: 'echo', level: 'error', message: base.statusReason });
    }
    measurements.push(base);
    onProgress?.(idx + 1, files.length);
  });

  // ---- groups per folder
  const byFolder = new Map<string, Map<string, MeasurementResult[]>>();
  for (const m of measurements) {
    if (!byFolder.has(m.folderId)) byFolder.set(m.folderId, new Map());
    const g = byFolder.get(m.folderId)!;
    if (!g.has(m.groupKey)) g.set(m.groupKey, []);
    g.get(m.groupKey)!.push(m);
  }

  const groups: GroupWaveforms[] = [];
  const referenceByFolder: Record<string, string | null> = {};
  const excluded = (id: string) => !!config.files[id]?.excluded;

  for (const [folderId, gmap] of byFolder) {
    const firsts = [...gmap.values()].flat().filter((m) => m.first && m.status === 'ok' && !excluded(m.id));
    const fallback: Range | null = firsts.length ? [median(firsts.map((m) => m.first!.start)), median(firsts.map((m) => m.first!.end))] : null;
    const folderGroups = new Map<string, GroupWaveforms>();
    for (const [groupKey, ms] of gmap) {
      const members: GroupMemberInput[] = ms
        .filter((m) => cores.has(m.id))
        .map((m) => {
          const { core, sig } = cores.get(m.id)!;
          return {
            id: m.id,
            t: sig.t,
            x: core.x,
            dt: sig.dt,
            // auto windows exist only for reliable echoes; manual windows are a deliberate user choice
            window: m.first ? [m.first.start, m.first.end] : null,
            absPeakTime: m.first ? m.first.absPeakTime : null,
            included: !excluded(m.id),
            t0: core.t0,
          };
        });
      if (!members.length) continue;
      const gw = buildGroupWaveforms(folderId, groupKey, members, fallback, s.displayPadUs * us, s.xcorrMaxLagUs * us);
      // mean spectrum of included members
      const specs = ms.filter((m) => m.spectrum && !excluded(m.id) && m.status === 'ok').map((m) => m.spectrum!);
      if (specs.length) {
        const ms2 = new Float32Array(freqGrid.length);
        for (let i = 0; i < freqGrid.length; i++) {
          let sum = 0;
          for (const sp of specs) sum += sp[i];
          ms2[i] = sum / specs.length;
        }
        gw.meanSpectrum = ms2;
      }
      folderGroups.set(groupKey, gw);
      groups.push(gw);
    }

    // ---- cross-correlation TOF against the reference waveform
    const refKey = resolveReference(folderId, [...gmap.keys()], config);
    referenceByFolder[folderId] = refKey;
    for (const [groupKey, ms] of gmap) {
      const useRefGroup = s.xcorrReference === 'reference-group' && refKey !== null;
      const ref = folderGroups.get(useRefGroup ? refKey! : groupKey);
      if (!ref || !ref.meanFeatures || ref.meanFeatures.envPeakTime === null) continue;
      const full: number[] = [];
      for (let i = 0; i < ref.t.length; i++) if (ref.count.raw[i] === ref.nUsed && ref.nUsed > 0) full.push(i);
      if (full.length < 8) continue;
      const a = full[0];
      const b = full[full.length - 1];
      const refWave = ref.mean.raw.subarray(a, b + 1);
      const dtRef = ref.t.length > 1 ? ref.t[1] - ref.t[0] : 0;
      for (const m of ms) {
        const c = cores.get(m.id);
        if (!c || !m.first) continue;
        const r = crossCorrelate(refWave, ref.t[a], dtRef, c.sig.t, c.core.x, s.xcorrMaxLagUs * us);
        if (!r) continue;
        m.first.xcorrShift = r.shift;
        m.first.xcorrCoef = r.coef;
        m.first.tofXcorr = c.core.t0 !== null ? ref.meanFeatures.envPeakTime + r.shift - c.core.t0 : null;
        m.first.tof = selectTof(m.first, s.tofMethod);
      }
    }
  }

  return { measurements, groups, freqGrid, referenceByFolder, config, durationMs: Date.now() - started };
}
