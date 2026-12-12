// Recursive ZIP ingestion: finds every CSV/TXT at any depth, pairs CSV with TXT of the same stem
// in the same folder, parses CSVs (errors are isolated per file) and classifies folders/files.

import JSZip from 'jszip';
import { decodeBytes, parseCsvBytes } from './csv';
import { buildSignal, type CleanSignal } from './signal';
import { classifyFileName, parseFolderName, stemOf } from './classify';
import { parseScopeTxt } from './scopeTxt';
import type { FileEntry, Inventory, ScopeSettings } from '../types';

export interface IngestProgress {
  phase: 'unzip' | 'parse';
  done: number;
  total: number;
  current?: string;
}

export interface IngestOutput {
  inventory: Inventory;
  signals: Map<string, CleanSignal>;
}

const JUNK = [/(^|\/)__MACOSX\//, /(^|\/)\._/, /(^|\/)\.DS_Store$/, /(^|\/)Thumbs\.db$/i, /(^|\/)desktop\.ini$/i];

/** ZIP entry names: UTF-8 when the flag is set, otherwise often CP949 (Korean Windows) or CP437. */
function decodeFileName(bytes: string[] | Uint8Array | Buffer): string {
  // JSZip passes a Uint8Array (or a plain array of byte values on very old engines)
  const u8 = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes as unknown as ArrayLike<number>);
  return decodeBytes(u8).text;
}

export async function ingestZip(
  data: ArrayBuffer | Uint8Array,
  zipName: string,
  opts: { txColumn: number | null; rxColumn: number | null; conditionName: string; conditionUnit: string },
  onProgress?: (p: IngestProgress) => void,
): Promise<IngestOutput & { zip: JSZip }> {
  onProgress?.({ phase: 'unzip', done: 0, total: 1 });
  const zip = await JSZip.loadAsync(data, { decodeFileName });
  onProgress?.({ phase: 'unzip', done: 1, total: 1 });

  const ignored: Inventory['ignored'] = [];
  const entries = Object.values(zip.files).filter((f) => !f.dir);
  const usable = entries.filter((f) => {
    if (JUNK.some((re) => re.test(f.name))) {
      ignored.push({ path: f.name, reason: 'system file' });
      return false;
    }
    return true;
  });

  // Experiment root = common top-level directory if every file shares one.
  const tops = new Set(usable.map((f) => (f.name.includes('/') ? f.name.split('/')[0] : '')));
  const commonRoot = tops.size === 1 && !tops.has('') ? [...tops][0] : null;
  const experimentName = commonRoot ?? stemOf(zipName);
  const rel = (p: string) => (commonRoot ? p.slice(commonRoot.length + 1) : p);
  const folderOf = (p: string) => {
    const r = rel(p);
    const i = r.lastIndexOf('/');
    return i >= 0 ? r.slice(0, i) : '';
  };

  const csvs = usable.filter((f) => /\.csv$/i.test(f.name)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const txts = usable.filter((f) => /\.txt$/i.test(f.name));
  for (const f of usable) if (!/\.(csv|txt)$/i.test(f.name)) ignored.push({ path: f.name, reason: 'not a CSV/TXT file' });

  const txtByKey = new Map<string, string>();
  for (const t of txts) txtByKey.set(`${folderOf(t.name)}|${stemOf(t.name).toLowerCase()}`, t.name);
  const usedTxt = new Set<string>();

  const txtSettings: Record<string, ScopeSettings> = {};
  for (const t of txts) {
    try {
      const bytes = await t.async('uint8array');
      txtSettings[t.name] = parseScopeTxt(decodeBytes(bytes).text);
    } catch (e) {
      ignored.push({ path: t.name, reason: `TXT unreadable: ${(e as Error).message}` });
    }
  }

  const files: FileEntry[] = [];
  const signals = new Map<string, CleanSignal>();
  const folderIds = new Set<string>();
  let done = 0;
  for (const f of csvs) {
    const folderId = folderOf(f.name);
    folderIds.add(folderId);
    const fileName = f.name.split('/').pop() ?? f.name;
    const stem = stemOf(fileName);
    const txtPath = txtByKey.get(`${folderId}|${stem.toLowerCase()}`) ?? null;
    if (txtPath) usedTxt.add(txtPath);
    onProgress?.({ phase: 'parse', done, total: csvs.length, current: f.name });
    const entry: FileEntry = {
      id: f.name,
      path: f.name,
      folderId,
      fileName,
      stem,
      txtPath,
      classification: classifyFileName(fileName, opts.conditionName, opts.conditionUnit),
      parseStatus: 'ok',
      sizeBytes: 0,
      rows: 0,
      sampleInterval: null,
      quality: [],
      columnNames: [],
      units: [],
      encoding: '',
    };
    try {
      const bytes = await f.async('uint8array');
      entry.sizeBytes = bytes.byteLength;
      const table = parseCsvBytes(bytes);
      entry.columnNames = table.columnNames;
      entry.units = table.units;
      entry.encoding = table.encoding;
      entry.rows = table.dataRows;
      const sig = buildSignal(table, opts.txColumn, opts.rxColumn);
      entry.sampleInterval = sig.dt;
      entry.quality = [{ id: 'parse', level: 'ok', message: `${table.dataRows} rows, ${table.columnNames.length} columns, ${table.encoding}, ${table.lineEnding} line endings` }, ...sig.quality];
      if (sig.tx === null) entry.quality.push({ id: 'transmit', level: 'warn', message: 'No CH1 (transmit reference) column — TOF will be N/A' });
      signals.set(f.name, sig);
    } catch (e) {
      entry.parseStatus = 'error';
      entry.parseError = (e as Error).message || String(e);
      entry.quality = [{ id: 'parse', level: 'error', message: `Could not be analysed: ${entry.parseError}` }];
    }
    files.push(entry);
    done++;
    onProgress?.({ phase: 'parse', done, total: csvs.length, current: f.name });
  }

  const folders = [...folderIds].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map(parseFolderName);
  const orphanTxt = txts.map((t) => t.name).filter((p) => !usedTxt.has(p));

  return {
    zip,
    signals,
    inventory: { experimentName, zipName, folders, files, ignored, orphanTxt, txtSettings },
  };
}
