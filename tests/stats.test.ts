// Reference values computed independently with NumPy / SciPy (scipy.stats.pearsonr, spearmanr, linregress,
// numpy.std(ddof=1), numpy.percentile) and by hand where noted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describe, outlierFlags, robustScale, pearson, spearman, linearRegression, tTwoSidedP, ranks } from '../src/lib/analysis/stats';
import { meanSd } from '../src/lib/analysis/group';

const near = (a: number | null, b: number, tol = 1e-9) => {
  assert.ok(a !== null && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
};

test('descriptive statistics: mean, sample SD (n−1), median, quartiles, CV', () => {
  const d = describe([2, 4, 4, 4, 5, 5, 7, 9]);
  assert.equal(d.n, 8);
  near(d.mean, 5); // hand: 40/8
  near(d.sd, 2.138089935299395); // numpy std ddof=1 = sqrt(32/7)
  near(d.median, 4.5);
  near(d.q1, 4.0);
  near(d.q3, 5.5);
  near(d.cv, (2.138089935299395 / 5) * 100);
  assert.equal(d.min, 2);
  assert.equal(d.max, 9);
});

test('descriptive statistics ignore null/NaN and report valid count', () => {
  const d = describe([1, null, NaN, 3, undefined]);
  assert.equal(d.n, 2);
  near(d.mean, 2);
  near(d.sd, Math.SQRT2);
  const one = describe([5]);
  assert.equal(one.sd, null, 'SD undefined for n = 1');
  assert.equal(describe([]).mean, null);
});

test('mean of individual Vpp differs from Vpp of the mean waveform (phase jitter example)', () => {
  // two identical sines shifted by half a period: individual Vpp = 2 each, mean waveform ≈ 0
  const n = 100;
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    a[i] = Math.sin((2 * Math.PI * i) / 20);
    b[i] = -a[i];
  }
  const { mean, sd, count } = meanSd([a, b], [true, true], n);
  const vppMean = Math.max(...mean) - Math.min(...mean);
  near(vppMean, 0, 1e-6);
  near(describe([2, 2]).mean, 2);
  assert.equal(count[0], 2);
  near(sd[5], Math.SQRT2, 1e-6); // values 1 and −1 → sample SD √2
});

test('Pearson r and p (scipy.stats.pearsonr)', () => {
  const r = pearson([1, 2, 3, 4, 5], [2, 4, 5, 4, 5]);
  near(r.r, 0.7745966692414834);
  near(r.p, 0.1240270626575546, 1e-8);
});

test('Spearman ρ with ties and p (scipy.stats.spearmanr)', () => {
  assert.deepEqual(ranks([2, 4, 5, 4, 5]), [1, 2.5, 4.5, 2.5, 4.5]);
  const r = spearman([1, 2, 3, 4, 5], [2, 4, 5, 4, 5]);
  near(r.r, 0.7378647873726218);
  near(r.p, 0.15461852312844926, 1e-8);
  const r2 = spearman([0.5, 1.0, 1.5, 2.0, 2.5, 3.0], [3.1, 2.9, 2.5, 2.6, 2.0, 1.7]);
  near(r2.r, -0.942857142857143);
  near(r2.p, 0.004804664723032055, 1e-7);
});

test('linear regression slope, intercept, R², p (scipy.stats.linregress)', () => {
  const r = linearRegression([1, 2, 3, 4, 5], [2, 4, 5, 4, 5]);
  near(r.slope, 0.6);
  near(r.intercept, 2.2);
  near(r.r2, 0.6);
  near(r.slopeSe, 0.28284271247461906);
  near(r.p, 0.12402706265755467, 1e-8);
  const r2 = linearRegression([0.5, 1.0, 1.5, 2.0, 2.5, 3.0], [3.1, 2.9, 2.5, 2.6, 2.0, 1.7]);
  near(r2.slope, -0.5485714285714287);
  near(r2.intercept, 3.4266666666666667);
  near(r2.r2, 0.9315363881401622);
  near(r2.p, 0.0017994572252759552, 1e-7);
});

test('Student t two-sided p-values (scipy.stats.t.sf)', () => {
  near(tTwoSidedP(2.5, 7), 0.04099221858575289, 1e-9);
  near(tTwoSidedP(0.3, 30), 0.7662461052843528, 1e-9);
});

test('outlier candidates: MAD and IQR flag only the extreme value, never remove', () => {
  const v = [10, 10.2, 9.9, 10.1, 15];
  const mad = outlierFlags(v, 'mad', 3.5);
  assert.deepEqual(mad, [false, false, false, false, true]);
  const iqr = outlierFlags(v, 'iqr', 3.5, 1.5);
  assert.deepEqual(iqr, [false, false, false, false, true]);
  assert.equal(v.length, 5, 'input untouched');
  assert.deepEqual(outlierFlags([1, 2], 'mad'), [false, false], 'n < 3 → no flags');
});

test('robust scale: MAD and IQR', () => {
  near(robustScale([1, 2, 3, 4, 100], 'mad'), 1);
  near(robustScale([1, 2, 3, 4, 5], 'iqr'), 2);
  assert.equal(robustScale([1, 2], 'mad'), null);
});

test('outlier scale floor: near-identical replicates are not flagged when the pooled scale is larger', () => {
  // own MAD = 0.1 → 378.9 has z = 0.6745·0.6/0.1 = 4.0 (flagged); pooled MAD floor 1.0 → z = 0.40 (not flagged)
  const v = [378.0, 378.2, 378.3, 378.4, 378.9];
  assert.deepEqual(outlierFlags(v, 'mad', 3.5, 1.5, 0), [false, false, false, false, true]);
  assert.deepEqual(outlierFlags(v, 'mad', 3.5, 1.5, 1.0), [false, false, false, false, false]);
  // a real deviation is still flagged with the floor
  assert.deepEqual(outlierFlags([353, 354, 355, 356, 338], 'mad', 3.5, 1.5, 1.0), [false, false, false, false, true]);
});
