// Extracts the most relevant oscilloscope settings from the instrument's TXT export.
// The full raw text is always kept so nothing is lost if a field is not recognised.

import type { ScopeSettings } from '../types';

export function parseScopeTxt(raw: string): ScopeSettings {
  const s: ScopeSettings = { raw };
  const ch = /Ch\s*(\d)\s+Scale\s+([-\d.]+\s*[munµ]?V)\/?,\s*Pos\s+([-\d.]+\s*[munµ]?V)/gi;
  let m: RegExpExecArray | null;
  while ((m = ch.exec(raw))) {
    if (m[1] === '1') {
      s.ch1Scale = `${m[2]}/div`;
      s.ch1Pos = m[3];
    } else if (m[1] === '2') {
      s.ch2Scale = `${m[2]}/div`;
      s.ch2Pos = m[3];
    }
  }
  const trig = /Source\s+(Ch\s*\d|Ext\w*|Line)\s*,\s*Slope\s+(\w+)\s*,\s*Level\s+([-\d.]+\s*[munµ]?V)/i.exec(raw);
  if (trig) {
    s.triggerSource = trig[1];
    s.triggerSlope = trig[2];
    s.triggerLevel = trig[3];
  }
  const hz = /Main\s+Scale\s+([-\d.]+\s*[munµ]?s)\/?\s*,\s*Main\s+Delay\s+([-\d.]+\s*[munµ]?s)/i.exec(raw);
  if (hz) {
    s.timebaseScale = `${hz[1]}/div`;
    s.timebaseDelay = hz[2];
  }
  const acq = /ACQUISITION[\s\S]*?Mode\s+([\w ]+?)\s*,\s*(?:#\s*Avgs\s+(\d+))?/i.exec(raw);
  if (acq) {
    s.acquisitionMode = acq[1].trim();
    if (acq[2]) s.averages = Number(acq[2]);
  }
  return s;
}
