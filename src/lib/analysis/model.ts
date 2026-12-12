// View model: Experiment → Folder (condition) → Sample group → Measurement, with statistics.
// Built on the main thread from the inventory + analysis output; shared by UI pages and exports.

import { effectiveClassification } from './pipeline';
import { deriveFolder, groupStatistics, pooledScales, type Derived, type GroupStat } from './features';
import type { AnalysisConfig, AnalysisOutput, Classification, FileEntry, FolderInfo, GroupWaveforms, Inventory, MeasurementResult } from '../types';

export interface MeasurementView {
  file: FileEntry;
  result: MeasurementResult;
  cls: Classification;
  excluded: boolean;
  derived: Derived | undefined;
}

export interface GroupView {
  key: string;
  label: string;
  kind: Classification['kind'];
  conditionValue: number | null;
  measurements: MeasurementView[];
  waveforms: GroupWaveforms | undefined;
  stat: GroupStat;
  colorIndex: number;
}

export interface FolderView {
  info: FolderInfo; // with user overrides applied
  groups: GroupView[];
  referenceKey: string | null;
  files: number;
  valid: number;
}

export interface Model {
  experimentName: string;
  folders: FolderView[];
  totalFiles: number;
  totalValid: number;
  totalGroups: number;
  errors: number;
  groupColorKeys: string[]; // experiment-wide stable color order
}

const kindRank = (k: string) => (k === 'sample' ? 0 : k === 'unknown' ? 1 : 2);

export function buildModel(inv: Inventory, out: AnalysisOutput, config: AnalysisConfig): Model {
  const resultById = new Map(out.measurements.map((m) => [m.id, m]));
  const excluded = (id: string) => !!config.files[id]?.excluded;
  const s = config.settings;

  // experiment-wide group order → stable colors across folders/pages
  const allGroups = new Map<string, { kind: string; value: number | null; label: string }>();
  for (const f of inv.files) {
    const c = effectiveClassification(f, config);
    if (!allGroups.has(c.groupKey)) allGroups.set(c.groupKey, { kind: c.kind, value: c.conditionValue, label: c.groupLabel });
  }
  const groupColorKeys = [...allGroups.entries()]
    .sort((a, b) => kindRank(a[1].kind) - kindRank(b[1].kind) || (a[1].value ?? 0) - (b[1].value ?? 0) || a[1].label.localeCompare(b[1].label))
    .map(([k]) => k);

  const folders: FolderView[] = inv.folders.map((fi) => {
    const fc = config.folders[fi.id] ?? {};
    const info: FolderInfo = {
      ...fi,
      frequencyMHz: fc.frequencyMHz !== undefined ? fc.frequencyMHz : fi.frequencyMHz,
      gainDb: fc.gainDb !== undefined ? fc.gainDb : fi.gainDb,
    };
    const derived = deriveFolder(out, fi.id, excluded);
    const floors = pooledScales(out, fi.id, derived, s.outlierMethod);
    const files = inv.files.filter((f) => f.folderId === fi.id);
    const byGroup = new Map<string, MeasurementView[]>();
    for (const file of files) {
      const result = resultById.get(file.id);
      if (!result) continue;
      const cls = effectiveClassification(file, config);
      const mv: MeasurementView = { file, result, cls, excluded: excluded(file.id), derived: derived.get(file.id) };
      if (!byGroup.has(cls.groupKey)) byGroup.set(cls.groupKey, []);
      byGroup.get(cls.groupKey)!.push(mv);
    }
    const groups: GroupView[] = [...byGroup.entries()].map(([key, ms]) => {
      ms.sort((a, b) => (a.cls.replicate ?? 0) - (b.cls.replicate ?? 0) || a.file.fileName.localeCompare(b.file.fileName, undefined, { numeric: true }));
      return {
        key,
        label: ms[0].cls.groupLabel,
        kind: ms[0].cls.kind,
        conditionValue: ms[0].cls.conditionValue,
        measurements: ms,
        waveforms: out.groups.find((g) => g.folderId === fi.id && g.groupKey === key),
        stat: groupStatistics(out, fi.id, key, excluded, derived, s.outlierMethod, s.outlierMadZ, s.outlierIqrK, floors),
        colorIndex: groupColorKeys.indexOf(key),
      };
    });
    groups.sort((a, b) => a.colorIndex - b.colorIndex);
    return {
      info,
      groups,
      referenceKey: out.referenceByFolder[fi.id] ?? null,
      files: files.length,
      valid: groups.reduce((n, g) => n + g.stat.nValid, 0),
    };
  });

  return {
    experimentName: inv.experimentName,
    folders,
    totalFiles: inv.files.length,
    totalValid: folders.reduce((n, f) => n + f.valid, 0),
    totalGroups: folders.reduce((n, f) => n + f.groups.length, 0),
    errors: out.measurements.filter((m) => m.status === 'error').length,
    groupColorKeys,
  };
}

export function folderLabel(f: FolderInfo): string {
  const parts = [f.frequencyMHz !== null ? `${f.frequencyMHz} MHz` : null, f.gainDb !== null ? `gain ${f.gainDb} dB` : null].filter(Boolean);
  return parts.length ? parts.join(' · ') : f.name;
}
