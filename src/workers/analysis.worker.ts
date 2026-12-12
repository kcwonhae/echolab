// Web Worker: ZIP decompression, CSV parsing and signal analysis run off the main thread.
// The worker keeps the original ZIP and the parsed signals in memory; nothing leaves the browser.

import type JSZip from 'jszip';
import { ingestZip } from '../lib/io/ingest';
import { decodeBytes } from '../lib/io/csv';
import { runAnalysis } from '../lib/analysis/pipeline';
import type { CleanSignal } from '../lib/io/signal';
import type { Inventory } from '../lib/types';
import type { WorkerRequest, WorkerResponse } from '../lib/workerProtocol';

interface WorkerScope {
  postMessage(message: WorkerResponse, transfer?: Transferable[]): void;
  onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null;
}
const ctx = self as unknown as WorkerScope;

let zip: JSZip | null = null;
let inventory: Inventory | null = null;
let signals = new Map<string, CleanSignal>();
const rawCache = new Map<string, string[]>();

function post(msg: WorkerResponse, transfer: Transferable[] = []) {
  ctx.postMessage(msg, transfer);
}

ctx.onmessage = async (ev) => {
  const req = ev.data;
  try {
    switch (req.type) {
      case 'ingest': {
        rawCache.clear();
        const res = await ingestZip(
          req.buffer,
          req.zipName,
          { txColumn: req.txColumn, rxColumn: req.rxColumn, conditionName: req.conditionName, conditionUnit: req.conditionUnit },
          (p) => post({ type: 'progress', jobId: req.jobId, phase: p.phase, done: p.done, total: p.total, current: p.current }),
        );
        zip = res.zip;
        inventory = res.inventory;
        signals = res.signals;
        post({ type: 'ingested', jobId: req.jobId, inventory });
        break;
      }
      case 'analyze': {
        if (!inventory) throw new Error('No data loaded');
        const output = runAnalysis(inventory, signals, req.config, (done, total) => {
          if (done % 4 === 0 || done === total) post({ type: 'progress', jobId: req.jobId, phase: 'analyze', done, total });
        });
        post({ type: 'analyzed', jobId: req.jobId, output });
        break;
      }
      case 'waveform': {
        const s = signals.get(req.id);
        post({ type: 'waveform', jobId: req.jobId, waveform: s ? { id: req.id, t: s.t.slice(), tx: s.tx ? s.tx.slice() : null, rx: s.rx.slice() } : null });
        break;
      }
      case 'raw': {
        if (!zip) throw new Error('No data loaded');
        let lines = rawCache.get(req.path);
        if (!lines) {
          const f = zip.file(req.path);
          if (!f) throw new Error(`File not found in ZIP: ${req.path}`);
          lines = decodeBytes(await f.async('uint8array')).text.split(/\r\n|\n|\r/);
          if (rawCache.size > 8) rawCache.delete(rawCache.keys().next().value as string);
          rawCache.set(req.path, lines);
        }
        post({ type: 'raw', jobId: req.jobId, path: req.path, lines: lines.slice(req.offset, req.offset + req.limit), totalLines: lines.length, offset: req.offset });
        break;
      }
    }
  } catch (e) {
    post({ type: 'error', jobId: req.jobId, message: (e as Error).message || String(e) });
  }
};
