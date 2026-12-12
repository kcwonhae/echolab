import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sToUs, usToS, vToMv, mvToV, hzToMhz, unitToSiFactor, scaleArray } from '../src/lib/units';
import { parseCsvText, parseCsvBytes, parseNumber, decodeBytes } from '../src/lib/io/csv';
import { buildSignal, detectClipLevels } from '../src/lib/io/signal';
import { parseScopeTxt } from '../src/lib/io/scopeTxt';

const close = (a: number, b: number, tol = 1e-12) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≉ ${b}`);

test('time and voltage unit conversion (independent hand values)', () => {
  close(sToUs(-28.8e-6), -28.8);
  close(sToUs(171.1875e-6), 171.1875);
  close(usToS(69), 69e-6);
  close(vToMv(0.05439330405), 54.39330405);
  close(mvToV(-850.2), -0.8502);
  close(hzToMhz(2.25e6), 2.25);
  // round trip
  for (const v of [1e-9, 12.5e-9, 3.3e-5, 0.2]) close(usToS(sToUs(v)), v);
  const a = scaleArray([1e-6, 2e-6], 1e6);
  close(a[0], 1);
  close(a[1], 2);
});

test('unit row recognition', () => {
  assert.equal(unitToSiFactor('second').factor, 1);
  assert.equal(unitToSiFactor('Volt').factor, 1);
  assert.equal(unitToSiFactor('us').factor, 1e-6);
  assert.equal(unitToSiFactor('µs').factor, 1e-6);
  assert.equal(unitToSiFactor('ms').factor, 1e-3);
  assert.equal(unitToSiFactor('mV').factor, 1e-3);
  assert.equal(unitToSiFactor('(V)').factor, 1);
  assert.equal(unitToSiFactor('furlong').known, false);
});

test('number parsing: scientific notation, signs, empty, invalid', () => {
  close(parseNumber('-28.80000E-06').value, -28.8e-6);
  close(parseNumber('+54.39330405E-03').value, 0.05439330405);
  close(parseNumber(' 1.5e3 ').value, 1500);
  assert.ok(parseNumber('').empty);
  assert.ok(Number.isNaN(parseNumber('').value));
  assert.ok(parseNumber('abc').invalid);
  assert.ok(parseNumber('0x10').invalid, 'hex must not be accepted');
  assert.ok(parseNumber('Infinity').invalid);
  close(parseNumber('3,25', true).value, 3.25);
  close(parseNumber('"1.0E-3"').value, 1e-3);
});

const EXTRA = Array.from({ length: 30 }, (_, i) => `${(-28.7375 + 0.0125 * i).toFixed(5)}E-06,+50.0E-03,+30.0E-03`);
const SCOPE = ['x-axis,1,2', 'second,Volt,Volt', '-28.80000E-06,,', '-28.78750E-06,,', '-28.77500E-06,+54.39330405E-03,+28.87029375E-03', '-28.76250E-06,+50.0E-03,+30.0E-03', '-28.75000E-06,+51.0E-03,+29.0E-03', ...EXTRA];

for (const [name, eol] of [
  ['CRLF', '\r\n'],
  ['LF', '\n'],
  ['CR', '\r'],
] as const) {
  test(`scope CSV with ${name} line endings, header, unit row and missing values`, () => {
    const tab = parseCsvText(SCOPE.join(eol) + eol);
    assert.equal(tab.lineEnding, name);
    assert.deepEqual(tab.columnNames, ['x-axis', '1', '2']);
    assert.deepEqual(tab.units, ['second', 'Volt', 'Volt']);
    assert.equal(tab.dataRows, 35);
    assert.equal(tab.emptyByColumn[1], 2);
    assert.equal(tab.emptyByColumn[2], 2);
    close(tab.columns[0][0], -28.8e-6);
    close(tab.columns[2][2], 0.02887029375);
    assert.ok(Number.isNaN(tab.columns[1][0]));
    const sig = buildSignal(tab);
    assert.equal(sig.t.length, 33, 'rows without CH2 are dropped');
    assert.equal(sig.droppedRows, 2);
    close(sig.dt, 12.5e-9, 1e-9);
    assert.equal(sig.txColumn, 1);
    assert.equal(sig.rxColumn, 2);
    assert.equal(sig.quality.find((q) => q.id === 'missing')?.level, 'warn'); // 2/35 rows > 1 %
  });
}

test('UTF-8 BOM, UTF-16LE BOM and EUC-KR header text are decoded', () => {
  const text = SCOPE.join('\n');
  const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(text)]);
  assert.equal(parseCsvBytes(bom).encoding, 'utf-8 (BOM)');
  assert.equal(parseCsvBytes(bom).dataRows, 35);
  const u16 = new Uint8Array(2 + text.length * 2);
  u16[0] = 0xff;
  u16[1] = 0xfe;
  for (let i = 0; i < text.length; i++) u16[2 + 2 * i] = text.charCodeAt(i);
  const p16 = parseCsvBytes(u16);
  assert.equal(p16.encoding, 'utf-16le');
  assert.equal(p16.dataRows, 35);
  // "시간" in EUC-KR: bytes BD C3 B0 A3 — invalid UTF-8 → falls back to euc-kr
  const kr = new Uint8Array([0xbd, 0xc3, 0xb0, 0xa3, 0x2c, 0x31, 0x2c, 0x32, 0x0a, ...new TextEncoder().encode('1e-6,1,2\n2e-6,1,3\n')]);
  const d = decodeBytes(kr);
  assert.equal(d.encoding, 'euc-kr');
  assert.equal(d.text.split(',')[0], '시간');
});

test('semicolon delimiter with decimal comma; tab delimiter; unit scaling (µs, mV)', () => {
  const semi = 'Time;CH1;CH2\nus;V;mV\n0,0;0,1;5,0\n0,5;0,2;-5,0\n1,0;0,3;2,5\n';
  const t = parseCsvText(semi);
  assert.equal(t.delimiter, ';');
  close(t.columns[0][1], 0.5e-6);
  close(t.columns[2][0], 5e-3);
  close(t.columns[2][1], -5e-3);
  const tab = parseCsvText('time\tch1\tch2\ns\tV\tV\n' + Array.from({ length: 20 }, (_, i) => `${i}e-8\t1\t${i % 3}`).join('\n'));
  assert.equal(tab.delimiter, '\t');
  assert.equal(tab.dataRows, 20);
  const sig = buildSignal(tab);
  assert.equal(sig.txColumn, 1);
  assert.equal(sig.rxColumn, 2);
});

test('file without header rows still parses (columns inferred)', () => {
  const tab = parseCsvText('0,0.1,0.2\n1e-8,0.1,0.3\n2e-8,0.1,0.1\n');
  assert.equal(tab.headerLines.length, 0);
  assert.equal(tab.dataRows, 3);
});

test('non-monotonic time axis is sorted and duplicates removed — reported, never silently', () => {
  const tab = parseCsvText('x-axis,1,2\nsecond,Volt,Volt\n' + ['0,0,1', '2e-8,0,3', '1e-8,0,2', '1e-8,0,9', ...Array.from({ length: 20 }, (_, i) => `${(3 + i) * 1e-8},0,${i}`)].join('\n'));
  const sig = buildSignal(tab);
  assert.equal(sig.quality.find((q) => q.id === 'time-axis')?.level, 'warn');
  assert.equal(sig.quality.find((q) => q.id === 'duplicates')?.level, 'warn');
  for (let i = 1; i < sig.t.length; i++) assert.ok(sig.t[i] > sig.t[i - 1]);
  assert.equal(sig.rx[1], 2, 'first occurrence of a duplicate time stamp is kept');
});

test('errors: empty file, no numeric rows, single column', () => {
  assert.throws(() => parseCsvText(''));
  assert.throws(() => parseCsvText('a,b,c\nd,e,f\n'));
  assert.throws(() => parseCsvText('1\n2\n3\n'));
});

test('clipping detection requires a flat run at the extreme', () => {
  const y = Float64Array.from([0, 0.1, 0.85, 0.85, 0.85, 0.2, -0.3, 0]);
  assert.deepEqual(detectClipLevels(y), { hi: 0.85, lo: null });
  assert.deepEqual(detectClipLevels(Float64Array.from([0, 1, 0.5, -1, 0])), { hi: null, lo: null });
});

test('oscilloscope TXT settings parser', () => {
  const s = parseScopeTxt(
    'ANALOG\nCh 1 Scale 2.00V/, Pos 0.0V, Coup DC\nCh 2 Scale 500mV/, Pos -156.50mV, Coup DC\n\nTRIGGER\nMode Edge, Source Ch 1, Slope Rising, Level 50.00mV\n\nHORIZONTAL\nMode Normal, Ref Center, Main Scale 20.00us/, Main Delay 71.600000us\n\nACQUISITION\nMode Averaging, # Avgs 4, Realtime\n',
  );
  assert.equal(s.ch2Scale, '500mV/div');
  assert.equal(s.ch2Pos, '-156.50mV');
  assert.equal(s.triggerSource, 'Ch 1');
  assert.equal(s.triggerLevel, '50.00mV');
  assert.equal(s.timebaseScale, '20.00us/div');
  assert.equal(s.acquisitionMode, 'Averaging');
  assert.equal(s.averages, 4);
});
