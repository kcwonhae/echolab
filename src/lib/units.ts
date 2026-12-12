// Unit conversion between internal SI units and display units.
// Internal: s, V, Hz.  Display: µs, mV, MHz.

export const US_PER_S = 1e6;
export const MV_PER_V = 1e3;
export const MHZ_PER_HZ = 1e-6;

export const sToUs = (s: number): number => s * US_PER_S;
export const usToS = (us: number): number => us / US_PER_S;
export const vToMv = (v: number): number => v * MV_PER_V;
export const mvToV = (mv: number): number => mv / MV_PER_V;
export const hzToMhz = (hz: number): number => hz * MHZ_PER_HZ;
export const mhzToHz = (mhz: number): number => mhz / MHZ_PER_HZ;

/** Multiply every element of a numeric array (returns a new Float64Array). */
export function scaleArray(a: ArrayLike<number>, factor: number): Float64Array {
  const out = new Float64Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i] * factor;
  return out;
}

/** Scale factor converting a value written in `unit` to SI base unit. Returns null when the unit is unknown. */
export function unitToSiFactor(unitRaw: string): { factor: number; quantity: 'time' | 'voltage' | 'unknown'; known: boolean } {
  const unit = unitRaw.trim().replace(/^\(|\)$/g, '').replace(/^\[|\]$/g, '').trim();
  const u = unit.toLowerCase();
  if (u === '') return { factor: 1, quantity: 'unknown', known: false };
  // time
  if (['s', 'sec', 'secs', 'second', 'seconds'].includes(u)) return { factor: 1, quantity: 'time', known: true };
  if (['ms', 'msec', 'millisecond', 'milliseconds'].includes(u)) return { factor: 1e-3, quantity: 'time', known: true };
  if (['us', 'µs', 'μs', 'usec', 'microsecond', 'microseconds'].includes(u)) return { factor: 1e-6, quantity: 'time', known: true };
  if (['ns', 'nsec', 'nanosecond', 'nanoseconds'].includes(u)) return { factor: 1e-9, quantity: 'time', known: true };
  // voltage (case matters for m vs M; MV makes no sense for a scope so treat 'mv' as millivolt)
  if (['v', 'volt', 'volts'].includes(u)) return { factor: 1, quantity: 'voltage', known: true };
  if (['mv', 'millivolt', 'millivolts'].includes(u)) return { factor: 1e-3, quantity: 'voltage', known: true };
  if (['uv', 'µv', 'μv', 'microvolt', 'microvolts'].includes(u)) return { factor: 1e-6, quantity: 'voltage', known: true };
  if (['kv', 'kilovolt', 'kilovolts'].includes(u)) return { factor: 1e3, quantity: 'voltage', known: true };
  return { factor: 1, quantity: 'unknown', known: false };
}

// ---------------------------------------------------------------- formatting helpers (display)

export function fmt(v: number | null | undefined, digits = 3): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return 'N/A';
  const a = Math.abs(v);
  if (a !== 0 && (a < 1e-3 || a >= 1e6)) return v.toExponential(Math.max(0, digits - 1));
  return v.toFixed(digits);
}

export function fmtUs(s: number | null | undefined, digits = 3): string {
  return s === null || s === undefined || !Number.isFinite(s) ? 'N/A' : fmt(sToUs(s), digits);
}

export function fmtMv(v: number | null | undefined, digits = 2): string {
  return v === null || v === undefined || !Number.isFinite(v) ? 'N/A' : fmt(vToMv(v), digits);
}

export function fmtMhz(hz: number | null | undefined, digits = 3): string {
  return hz === null || hz === undefined || !Number.isFinite(hz) ? 'N/A' : fmt(hzToMhz(hz), digits);
}
