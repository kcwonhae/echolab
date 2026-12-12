// Descriptive statistics, outlier screening, correlation and linear regression.
// Sample standard deviation uses n − 1. CV = SD / |mean| × 100 %.

export interface Descriptive {
  n: number;
  mean: number | null;
  sd: number | null;
  median: number | null;
  min: number | null;
  max: number | null;
  cv: number | null; // %
  q1: number | null;
  q3: number | null;
}

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return quantile(s, 0.5);
}

export function finite(values: (number | null | undefined)[]): number[] {
  return values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
}

/** Quantile with linear interpolation between order statistics (type 7, numpy default). */
export function quantile(sorted: number[], p: number): number {
  if (!sorted.length) return NaN;
  const h = (sorted.length - 1) * p;
  const lo = Math.floor(h);
  const hi = Math.ceil(h);
  return sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo]);
}

export function describe(values: (number | null | undefined)[]): Descriptive {
  const v = finite(values);
  const n = v.length;
  if (!n) return { n: 0, mean: null, sd: null, median: null, min: null, max: null, cv: null, q1: null, q3: null };
  // two-pass mean / variance for numerical stability
  let s = 0;
  for (const x of v) s += x;
  const mean = s / n;
  let ss = 0;
  for (const x of v) ss += (x - mean) ** 2;
  const sd = n > 1 ? Math.sqrt(ss / (n - 1)) : null;
  const sorted = [...v].sort((a, b) => a - b);
  return {
    n,
    mean,
    sd,
    median: quantile(sorted, 0.5),
    min: sorted[0],
    max: sorted[n - 1],
    cv: sd !== null && mean !== 0 ? (sd / Math.abs(mean)) * 100 : null,
    q1: quantile(sorted, 0.25),
    q3: quantile(sorted, 0.75),
  };
}

/** Robust spread of a sample: MAD (median absolute deviation) or IQR. null for n < 3. */
export function robustScale(values: (number | null)[], method: 'mad' | 'iqr'): number | null {
  const v = finite(values);
  if (v.length < 3) return null;
  const sorted = [...v].sort((a, b) => a - b);
  if (method === 'iqr') return quantile(sorted, 0.75) - quantile(sorted, 0.25);
  const med = quantile(sorted, 0.5);
  return quantile(
    v.map((x) => Math.abs(x - med)).sort((a, b) => a - b),
    0.5,
  );
}

/**
 * Outlier candidates (never removed automatically).
 * MAD: modified z = 0.6745·(x − median)/MAD, flagged when |z| > zLimit (Iglewicz & Hoaglin, 3.5).
 * IQR: outside [Q1 − k·IQR, Q3 + k·IQR].
 * `scaleFloor` (optional) is a lower bound for MAD / IQR: with very small n the group's own spread can be
 * ~0 by chance, which would flag practically identical values. Callers pass a pooled within-group scale.
 */
export function outlierFlags(values: (number | null)[], method: 'mad' | 'iqr', zLimit = 3.5, k = 1.5, scaleFloor = 0): boolean[] {
  const v = finite(values);
  if (v.length < 3) return values.map(() => false);
  const sorted = [...v].sort((a, b) => a - b);
  if (method === 'iqr') {
    const q1 = quantile(sorted, 0.25);
    const q3 = quantile(sorted, 0.75);
    const med = quantile(sorted, 0.5);
    const iqr = Math.max(q3 - q1, scaleFloor);
    // fences around the quartiles; if the floor widened the IQR, centre the widened box on the median
    const lo = q3 - q1 >= scaleFloor ? q1 - k * iqr : med - iqr / 2 - k * iqr;
    const hi = q3 - q1 >= scaleFloor ? q3 + k * iqr : med + iqr / 2 + k * iqr;
    if (iqr === 0) return values.map(() => false);
    return values.map((x) => x !== null && Number.isFinite(x) && (x < lo || x > hi));
  }
  const med = quantile(sorted, 0.5);
  const mad = Math.max(robustScale(v, 'mad') ?? 0, scaleFloor);
  if (mad === 0) return values.map(() => false);
  return values.map((x) => x !== null && Number.isFinite(x) && Math.abs((0.6745 * (x - med)) / mad) > zLimit);
}

// ---------------------------------------------------------------- distributions

function logGamma(x: number): number {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x;
  const tmp = x + 5.5 - (x + 0.5) * Math.log(x + 5.5);
  let ser = 1.000000000190015;
  for (const ci of c) ser += ci / ++y;
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}

function betacf(a: number, b: number, x: number): number {
  const MAXIT = 300;
  const EPS = 3e-14;
  const FPMIN = 1e-300;
  let c = 1;
  let d = 1 - ((a + b) * x) / (a + 1);
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((a - 1 + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (a + b + m) * x) / ((a + m2) * (a + 1 + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

/** Regularised incomplete beta I_x(a, b). */
export function incBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? (bt * betacf(a, b, x)) / a : 1 - (bt * betacf(b, a, 1 - x)) / b;
}

/** Two-sided p-value of Student's t with df degrees of freedom. */
export function tTwoSidedP(t: number, df: number): number {
  if (!Number.isFinite(t) || df <= 0) return NaN;
  return incBeta(df / (df + t * t), df / 2, 0.5);
}

// ---------------------------------------------------------------- correlation / regression

export interface Correlation {
  n: number;
  r: number | null;
  p: number | null;
}

export function pearson(x: number[], y: number[]): Correlation {
  const pairs = x.map((xi, i) => [xi, y[i]] as const).filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
  const n = pairs.length;
  if (n < 3) return { n, r: null, p: null };
  const mx = pairs.reduce((s, p) => s + p[0], 0) / n;
  const my = pairs.reduce((s, p) => s + p[1], 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (const [a, b] of pairs) {
    sxy += (a - mx) * (b - my);
    sxx += (a - mx) ** 2;
    syy += (b - my) ** 2;
  }
  if (sxx === 0 || syy === 0) return { n, r: null, p: null };
  const r = Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)));
  const p = Math.abs(r) === 1 ? 0 : tTwoSidedP((r * Math.sqrt(n - 2)) / Math.sqrt(1 - r * r), n - 2);
  return { n, r, p };
}

/** Average ranks (ties share the mean rank). */
export function ranks(v: number[]): number[] {
  const idx = v.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]);
  const r = new Array<number>(v.length);
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) r[idx[k][1]] = avg;
    i = j + 1;
  }
  return r;
}

/** Spearman ρ = Pearson correlation of average ranks; p from the t approximation. */
export function spearman(x: number[], y: number[]): Correlation {
  const pairs = x.map((xi, i) => [xi, y[i]] as const).filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
  if (pairs.length < 3) return { n: pairs.length, r: null, p: null };
  return pearson(ranks(pairs.map((p) => p[0])), ranks(pairs.map((p) => p[1])));
}

export interface Regression {
  n: number;
  slope: number | null;
  intercept: number | null;
  r2: number | null;
  slopeSe: number | null;
  p: number | null;
}

export function linearRegression(x: number[], y: number[]): Regression {
  const pairs = x.map((xi, i) => [xi, y[i]] as const).filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
  const n = pairs.length;
  if (n < 2) return { n, slope: null, intercept: null, r2: null, slopeSe: null, p: null };
  const mx = pairs.reduce((s, p) => s + p[0], 0) / n;
  const my = pairs.reduce((s, p) => s + p[1], 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (const [a, b] of pairs) {
    sxy += (a - mx) * (b - my);
    sxx += (a - mx) ** 2;
    syy += (b - my) ** 2;
  }
  if (sxx === 0) return { n, slope: null, intercept: null, r2: null, slopeSe: null, p: null };
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  let sse = 0;
  for (const [a, b] of pairs) sse += (b - (intercept + slope * a)) ** 2;
  const r2 = syy > 0 ? 1 - sse / syy : null;
  const slopeSe = n > 2 ? Math.sqrt(sse / (n - 2) / sxx) : null;
  const p = slopeSe && slopeSe > 0 ? tTwoSidedP(slope / slopeSe, n - 2) : slopeSe === 0 ? 0 : null;
  return { n, slope, intercept, r2, slopeSe, p };
}
