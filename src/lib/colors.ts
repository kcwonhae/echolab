// Group colors. Assigned by a fixed, experiment-wide order (never by rank on a page), so a group keeps
// its color everywhere. Categorical order validated for color-vision deficiency on adjacent pairs
// (worst adjacent CVD ΔE 11.8, normal-vision ΔE 20.5 on white). Reference groups carry a dashed line
// as a second, non-color cue.

export const SAMPLE_COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17'];
export const REFERENCE_COLORS: Record<string, string> = {
  'ref:onlyglass': '#6a4ce2',
  'ref:absorber': '#ec4647',
};
const OTHER_REF = ['#6a4ce2', '#ec4647'];
const DASHES = ['', '6 3', '2 2', '8 3 2 3'];

export interface GroupStyle {
  color: string;
  dash: string;
}

export function groupStyle(groupKey: string, colorKeys: string[]): GroupStyle {
  if (groupKey.startsWith('ref:')) {
    const fixed = REFERENCE_COLORS[groupKey];
    const refs = colorKeys.filter((k) => k.startsWith('ref:') && !REFERENCE_COLORS[k]);
    return { color: fixed ?? OTHER_REF[Math.max(0, refs.indexOf(groupKey)) % 2], dash: '6 3' };
  }
  const nonRef = colorKeys.filter((k) => !k.startsWith('ref:'));
  const i = Math.max(0, nonRef.indexOf(groupKey));
  // beyond six sample groups: reuse hues with a different dash pattern (composite encoding, no new hues)
  return { color: SAMPLE_COLORS[i % SAMPLE_COLORS.length], dash: DASHES[Math.floor(i / SAMPLE_COLORS.length) % DASHES.length] };
}

export const NAVY = '#1b3a73';
export const INK = '#111111';
export const INK_2 = '#555555';
export const GRID = '#e5e7eb';
