import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { writeXlsx, colName } from '../src/lib/export/xlsx';
import { toCsv } from '../src/lib/export/report';

test('CSV export quotes commas, quotes and newlines and starts with a UTF-8 BOM', () => {
  const s = toCsv([
    ['a', 'b,c', 'say "hi"'],
    [1.5, null, 'line\nbreak'],
    [NaN, 0, 'µs'],
  ]);
  assert.ok(s.startsWith('﻿'));
  const lines = s.slice(1).split('\r\n');
  assert.equal(lines[0], 'a,"b,c","say ""hi"""');
  assert.equal(lines[1], '1.5,,"line\nbreak"', 'embedded newline stays inside the quoted field');
  assert.equal(lines[2], ',0,µs', 'NaN exported as empty');
});

test('XLSX writer: valid package structure, inline strings, numbers', async () => {
  assert.equal(colName(0), 'A');
  assert.equal(colName(25), 'Z');
  assert.equal(colName(26), 'AA');
  assert.equal(colName(702), 'AAA');
  const bytes = await writeXlsx([
    { name: 'Measurements', rows: [['File', 'Vpp (mV)'], ['2.5_00.csv', 378.74], ['<&>', null]] },
    { name: 'Bad/Name*?', rows: [['x']] },
  ]);
  const zip = await JSZip.loadAsync(bytes);
  for (const p of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/styles.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']) assert.ok(zip.file(p), p);
  const s1 = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
  assert.match(s1, /<c r="B2"><v>378.74<\/v><\/c>/);
  assert.match(s1, /&lt;&amp;&gt;/);
  const wb = await zip.file('xl/workbook.xml')!.async('string');
  assert.match(wb, /name="Bad_Name__"/);
  // keep a copy for optional external validation (e.g. openpyxl) — synthetic content only
  fs.writeFileSync(path.join(os.tmpdir(), 'usd-xlsx-selftest.xlsx'), bytes);
});
