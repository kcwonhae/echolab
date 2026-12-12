// Classification of folders (experimental condition) and files (sample group + replicate)
// purely from names. Nothing here is specific to one date, folder or concentration list.

import type { Classification, FolderInfo } from '../types';

interface ReferenceRule {
  re: RegExp;
  key: string;
  label: string;
  type: string;
}

/** Reference specimens. Order matters: "onlyglass" must match before a generic rule. */
export const REFERENCE_RULES: ReferenceRule[] = [
  { re: /^(only[\s_-]*)?glass(?:[\s_-]*only)?/i, key: 'ref:onlyglass', label: 'Onlyglass', type: 'glass' },
  { re: /^absorb(?:er|ing)?/i, key: 'ref:absorber', label: 'Absorber', type: 'absorber' },
  { re: /^water/i, key: 'ref:water', label: 'Water', type: 'water' },
  { re: /^air/i, key: 'ref:air', label: 'Air', type: 'air' },
  { re: /^(ref|reference|blank|baseline)(?![a-z])/i, key: 'ref:reference', label: 'Reference', type: 'reference' },
];

export function stemOf(fileName: string): string {
  const base = fileName.split('/').pop() ?? fileName;
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

function trailingInt(s: string): { rest: string; n: number | null } {
  const m = /^(.*?)[\s_\-()#]*(\d+)\)?$/.exec(s);
  if (!m || m[1] === '') return { rest: s, n: null };
  return { rest: m[1], n: Number(m[2]) };
}

export function formatConditionValue(v: number): string {
  // keep one decimal when the source used it (e.g. "3.0") — callers pass the original text where available
  return Number.isInteger(v) ? v.toFixed(1) : String(v);
}

/**
 * Sample files: "<value>_<rep>", "BIS<value>_<rep>", "<value>%_<rep>", "BIS 2.5 % - 3" …
 * Reference files: glass, glass1, onlyglass_2, absorber3 …
 * Anything else: grouped by its name stem without the trailing number (low confidence).
 */
export function classifyFileName(fileName: string, conditionName = 'BIS', conditionUnit = '%'): Classification {
  const stem = stemOf(fileName).trim();

  for (const rule of REFERENCE_RULES) {
    const m = rule.re.exec(stem);
    if (m) {
      const tail = stem.slice(m[0].length).replace(/^[\s_\-#()]+/, '').replace(/\)$/, '');
      const rep = /^\d+$/.test(tail) ? Number(tail) : tail === '' ? 0 : null;
      return {
        groupKey: rule.key,
        groupLabel: rule.label,
        kind: 'reference',
        conditionValue: null,
        replicate: rep,
        referenceType: rule.type,
        confidence: rep === null ? 'low' : 'high',
        rule: `reference keyword "${rule.type}"`,
      };
    }
  }

  const sample = /^(?:([a-z][a-z\s]*?)[\s_-]*)?(\d+(?:[.,]\d+)?)\s*(%|wt%|wt|w\/v%|mm|m)?(?:[\s_\-#]+(\d+))?$/i.exec(stem);
  if (sample) {
    const prefix = sample[1]?.trim() ?? '';
    const valueText = sample[2].replace(',', '.');
    const value = Number(valueText);
    const rep = sample[4] !== undefined ? Number(sample[4]) : null;
    const name = prefix || conditionName;
    const unit = sample[3] && sample[3] !== 'wt' ? (sample[3] === 'wt%' ? '%' : sample[3]) : conditionUnit;
    return {
      groupKey: `c:${name.toLowerCase()}:${value}`,
      groupLabel: `${name} ${valueText.includes('.') ? valueText : formatConditionValue(value)}${unit}`,
      kind: 'sample',
      conditionValue: value,
      replicate: rep,
      referenceType: null,
      confidence: rep !== null ? 'high' : 'low',
      rule: prefix ? `"${prefix}<value>_<replicate>" pattern` : '"<value>_<replicate>" pattern',
    };
  }

  const { rest, n } = trailingInt(stem);
  const label = rest.trim() || stem;
  return {
    groupKey: `name:${label.toLowerCase()}`,
    groupLabel: label,
    kind: 'unknown',
    conditionValue: null,
    replicate: n,
    referenceType: null,
    confidence: 'low',
    rule: 'name stem (no known pattern) — please verify the group',
  };
}

/** Build a classification for a user-assigned group label. */
export function classificationFromLabel(label: string, conditionName = 'BIS', conditionUnit = '%'): Classification {
  const c = classifyFileName(label, conditionName, conditionUnit);
  if (c.kind === 'unknown') return { ...c, groupKey: `user:${label.toLowerCase()}`, groupLabel: label, replicate: null, rule: 'manual assignment', confidence: 'high' };
  return { ...c, replicate: null, rule: 'manual assignment', confidence: 'high' };
}

/**
 * Folder names such as "2.25", "10_gain 40", "5MHz_gain20dB", "2.25 MHz".
 * A bare leading number is interpreted as MHz (flagged as inferred).
 */
export function parseFolderName(id: string): FolderInfo {
  const name = id.split('/').filter(Boolean).pop() ?? id;
  let frequencyMHz: number | null = null;
  let frequencySource: FolderInfo['frequencySource'] = 'none';
  const withUnit = /(\d+(?:\.\d+)?)\s*mhz/i.exec(name);
  if (withUnit) {
    frequencyMHz = Number(withUnit[1]);
    frequencySource = 'unit';
  } else {
    const lead = /^\s*(\d+(?:\.\d+)?)(?=$|[\s_\-])/.exec(name);
    if (lead) {
      const v = Number(lead[1]);
      if (v > 0 && v <= 200) {
        frequencyMHz = v;
        frequencySource = 'inferred';
      }
    }
  }
  const g = /gain[\s_-]*(-?\d+(?:\.\d+)?)\s*(?:db)?/i.exec(name) ?? /(-?\d+(?:\.\d+)?)\s*db/i.exec(name);
  return { id, name: name || '(root)', frequencyMHz, frequencySource, gainDb: g ? Number(g[1]) : null };
}

export function sortGroupKeys(keys: { key: string; kind: string; value: number | null; label: string }[]): string[] {
  const rank = (k: { kind: string }) => (k.kind === 'sample' ? 0 : k.kind === 'unknown' ? 1 : 2);
  return [...keys]
    .sort((a, b) => rank(a) - rank(b) || (a.value ?? 0) - (b.value ?? 0) || a.label.localeCompare(b.label))
    .map((k) => k.key);
}
