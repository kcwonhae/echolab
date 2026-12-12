// Synthetic (virtual) ultrasonic records for tests. No real research data is used anywhere in the test suite.

export function rng(seed: number) {
  let a = seed >>> 0;
  const uniform = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = () => {
    let u = 0;
    while (u === 0) u = uniform();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * uniform());
  };
  return { uniform, normal };
}

export interface EchoSpec {
  t: number; // centre time (s)
  f: number; // carrier (Hz)
  amp: number; // peak amplitude of the Gaussian envelope (V)
  sigma: number; // Gaussian envelope σ (s)
}

export interface RecordSpec {
  dt?: number;
  tStart?: number;
  tEnd?: number;
  t0?: number; // transmit pulse rising edge
  txHigh?: number;
  txWidth?: number;
  mainBang?: number; // amplitude of CH2 crosstalk at t0 (decaying ringing)
  echoes?: EchoSpec[];
  noise?: number; // CH2 noise σ
  dc?: number; // CH2 DC offset
  postBangShift?: number; // CH2 level change after the main bang (AC-coupling recovery)
  seed?: number;
}

export function gaussPulse(t: number, e: EchoSpec): number {
  const d = t - e.t;
  return e.amp * Math.exp(-(d * d) / (2 * e.sigma * e.sigma)) * Math.cos(2 * Math.PI * e.f * d);
}

export function makeRecord(spec: RecordSpec = {}) {
  const dt = spec.dt ?? 12.5e-9;
  const tStart = spec.tStart ?? -20e-6;
  const tEnd = spec.tEnd ?? 120e-6;
  const t0 = spec.t0 ?? 0;
  const n = Math.round((tEnd - tStart) / dt);
  const r = rng(spec.seed ?? 1);
  const t = new Float64Array(n);
  const tx = new Float64Array(n);
  const rx = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const ti = tStart + i * dt;
    t[i] = ti;
    tx[i] = 0.05 + 0.01 * r.normal() + (ti >= t0 && ti < t0 + (spec.txWidth ?? 0.5e-6) ? (spec.txHigh ?? 5) : 0);
    let v = (spec.dc ?? 0.03) + (spec.noise ?? 0.8e-3) * r.normal();
    if (ti >= t0) {
      const d = ti - t0;
      v += (spec.mainBang ?? 0.8) * Math.exp(-d / 0.4e-6) * Math.sin(2 * Math.PI * 3e6 * d);
      v += (spec.postBangShift ?? 0) * (1 - Math.exp(-d / 0.5e-6));
    }
    for (const e of spec.echoes ?? []) v += gaussPulse(ti, e);
    rx[i] = v;
  }
  return { t, tx, rx, dt };
}

/** Serialise like the oscilloscope export ("x-axis,1,2" + unit row + scientific notation). */
export function toScopeCsv(
  rec: { t: Float64Array; tx: Float64Array; rx: Float64Array },
  opts: { eol?: string; missingLeading?: number; header?: boolean } = {},
): string {
  const eol = opts.eol ?? '\r\n';
  const sci = (v: number) => {
    const s = v.toExponential(8).toUpperCase().replace(/E([+-])(\d)$/, 'E$10$2');
    return v >= 0 ? `+${s}` : s;
  };
  const lines: string[] = [];
  if (opts.header !== false) lines.push('x-axis,1,2', 'second,Volt,Volt');
  for (let i = 0; i < rec.t.length; i++) {
    if (i < (opts.missingLeading ?? 0)) lines.push(`${sci(rec.t[i])},,`);
    else lines.push(`${sci(rec.t[i])},${sci(rec.tx[i])},${sci(rec.rx[i])}`);
  }
  return lines.join(eol) + eol;
}
