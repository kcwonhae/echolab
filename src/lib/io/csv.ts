// Robust parser for oscilloscope CSV exports.
// Handles: header + unit rows, scientific notation (+54.39E-03), empty fields (missing values),
// CRLF / LF / CR line endings, UTF-8 (with/without BOM), UTF-16 LE/BE (BOM), CP949/EUC-KR and Latin-1
// fallbacks, comma / semicolon / tab delimiters, quoted fields and decimal commas (semicolon files).
// Original values are never modified; unit scaling to SI is applied to a copy and reported.

import { unitToSiFactor } from '../units';

export interface CsvTable {
  encoding: string;
  delimiter: string;
  lineEnding: 'CRLF' | 'LF' | 'CR' | 'mixed' | 'none';
  headerLines: string[];
  columnNames: string[];
  units: string[];
  /** factor applied to each column to obtain SI units */
  scale: number[];
  unitKnown: boolean[];
  /** parsed columns (SI units). NaN = missing or unparseable */
  columns: Float64Array[];
  dataRows: number;
  blankLines: number;
  /** rows whose field count differs from the header */
  raggedRows: number;
  /** fields that were present but not numeric (e.g. "abc"), counted per column */
  invalidByColumn: number[];
  /** empty fields per column */
  emptyByColumn: number[];
}

export class CsvParseError extends Error {}

// ------------------------------------------------------------------ decoding

export function decodeBytes(bytes: Uint8Array): { text: string; encoding: string } {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(bytes.subarray(3)), encoding: 'utf-8 (BOM)' };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), encoding: 'utf-16le' };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)), encoding: 'utf-16be' };
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf-8' };
  } catch {
    /* not valid UTF-8 */
  }
  for (const enc of ['euc-kr', 'windows-1252']) {
    try {
      return { text: new TextDecoder(enc, { fatal: true }).decode(bytes), encoding: enc };
    } catch {
      /* try next */
    }
  }
  return { text: new TextDecoder('latin1').decode(bytes), encoding: 'latin1' };
}

// ------------------------------------------------------------------ tokenising

function detectLineEnding(text: string): CsvTable['lineEnding'] {
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/(?<!\r)\n/g) ?? []).length;
  const cr = (text.match(/\r(?!\n)/g) ?? []).length;
  const kinds = [crlf > 0, lf > 0, cr > 0].filter(Boolean).length;
  if (kinds === 0) return 'none';
  if (kinds > 1) return 'mixed';
  return crlf ? 'CRLF' : lf ? 'LF' : 'CR';
}

function detectDelimiter(lines: string[]): string {
  const sample = lines.slice(0, 20);
  let best = ',';
  let bestScore = -1;
  for (const d of [',', ';', '\t']) {
    const counts = sample.map((l) => splitLine(l, d).length);
    const min = Math.min(...counts);
    // prefer delimiters that give a consistent, >1 field count
    const score = min > 1 ? min * 10 - (Math.max(...counts) - min) : 0;
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

export function splitLine(line: string, delim: string): string[] {
  if (!line.includes('"')) return line.split(delim);
  const out: string[] = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQ) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else inQ = false;
      } else cur += c;
    } else if (c === '"') inQ = true;
    else if (c === delim) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out;
}

/**
 * Parse one numeric field. Returns NaN for empty fields; `invalid` flags non-empty fields that are not numbers.
 * Accepts leading '+', scientific notation (E/e), and decimal commas when `decimalComma` is set.
 */
export function parseNumber(raw: string, decimalComma = false): { value: number; empty: boolean; invalid: boolean } {
  let s = raw.trim();
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) s = s.slice(1, -1).trim();
  if (s === '') return { value: NaN, empty: true, invalid: false };
  if (decimalComma) s = s.replace(',', '.');
  // Strict numeric grammar: Number() would accept "0x1F", "Infinity", " " etc.
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s)) return { value: NaN, empty: false, invalid: true };
  const v = Number(s);
  return Number.isFinite(v) ? { value: v, empty: false, invalid: false } : { value: NaN, empty: false, invalid: true };
}

function isNumericLine(fields: string[], decimalComma: boolean): boolean {
  // a data line must start with a numeric first field
  return fields.length > 0 && !parseNumber(fields[0], decimalComma).invalid && !parseNumber(fields[0], decimalComma).empty;
}

// ------------------------------------------------------------------ main entry

export function parseCsvText(text: string, encoding = 'utf-8'): CsvTable {
  const lineEnding = detectLineEnding(text);
  const allLines = text.split(/\r\n|\n|\r/);
  const nonEmpty = allLines.filter((l) => l.trim() !== '');
  if (nonEmpty.length === 0) throw new CsvParseError('File is empty');
  const delimiter = detectDelimiter(nonEmpty);
  const decimalComma = delimiter === ';' && /\d,\d/.test(nonEmpty.slice(-5).join('\n'));

  // Header = leading lines whose first field is not a number.
  const headerLines: string[] = [];
  let i = 0;
  let blankLines = 0;
  for (; i < allLines.length; i++) {
    const line = allLines[i];
    if (line.trim() === '') {
      blankLines++;
      continue;
    }
    if (isNumericLine(splitLine(line, delimiter), decimalComma)) break;
    headerLines.push(line);
    if (headerLines.length > 50) throw new CsvParseError('No numeric data rows found in the first 50 lines');
  }
  if (i >= allLines.length) throw new CsvParseError('No numeric data rows found');

  const firstData = splitLine(allLines[i], delimiter);
  const nCols = firstData.length;
  if (nCols < 2) throw new CsvParseError(`Expected at least 2 columns (time + signal), found ${nCols}`);

  const headerFields = headerLines.map((l) => splitLine(l, delimiter).map((s) => s.trim().replace(/^"|"$/g, '')));
  const matching = headerFields.filter((f) => f.length === nCols);
  const columnNames = matching[0] ?? Array.from({ length: nCols }, (_, k) => (k === 0 ? 'time' : String(k)));
  const unitRow = matching[1] ?? null;
  const units = unitRow ?? Array.from({ length: nCols }, () => '');

  const scale: number[] = [];
  const unitKnown: boolean[] = [];
  for (let c = 0; c < nCols; c++) {
    const u = unitToSiFactor(units[c] ?? '');
    scale.push(u.factor);
    unitKnown.push(u.known);
  }

  const cap = allLines.length - i;
  const cols = Array.from({ length: nCols }, () => new Float64Array(cap));
  const invalidByColumn = new Array(nCols).fill(0);
  const emptyByColumn = new Array(nCols).fill(0);
  let rows = 0;
  let ragged = 0;
  for (; i < allLines.length; i++) {
    const line = allLines[i];
    if (line.trim() === '') {
      blankLines++;
      continue;
    }
    const f = splitLine(line, delimiter);
    if (f.length !== nCols) ragged++;
    for (let c = 0; c < nCols; c++) {
      const raw = f[c];
      if (raw === undefined) {
        cols[c][rows] = NaN;
        emptyByColumn[c]++;
        continue;
      }
      const p = parseNumber(raw, decimalComma);
      if (p.empty) emptyByColumn[c]++;
      if (p.invalid) invalidByColumn[c]++;
      cols[c][rows] = p.value * scale[c];
    }
    rows++;
  }
  return {
    encoding,
    delimiter,
    lineEnding,
    headerLines,
    columnNames,
    units,
    scale,
    unitKnown,
    columns: cols.map((c) => c.slice(0, rows)),
    dataRows: rows,
    blankLines,
    raggedRows: ragged,
    invalidByColumn,
    emptyByColumn,
  };
}

export function parseCsvBytes(bytes: Uint8Array): CsvTable {
  const { text, encoding } = decodeBytes(bytes);
  return parseCsvText(text, encoding);
}
