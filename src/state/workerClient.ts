// Promise-based wrapper around the analysis Web Worker.
import type { WorkerRequest, WorkerResponse } from '../lib/workerProtocol';

type Progress = Extract<WorkerResponse, { type: 'progress' }>;
type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;

export class WorkerClient {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, { resolve: (r: WorkerResponse) => void; reject: (e: Error) => void; onProgress?: (p: Progress) => void }>();

  constructor() {
    // Resolved relative to the page, so the app also works under a sub-path (e.g. GitHub Pages).
    this.worker = new Worker(new URL('worker.js', document.baseURI));
    this.worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data;
      const p = this.pending.get(msg.jobId);
      if (!p) return;
      if (msg.type === 'progress') {
        p.onProgress?.(msg);
        return;
      }
      this.pending.delete(msg.jobId);
      if (msg.type === 'error') p.reject(new Error(msg.message));
      else p.resolve(msg);
    };
    this.worker.onerror = (ev) => {
      const err = new Error(ev.message || 'Worker crashed');
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
    };
  }

  request<T extends WorkerResponse['type']>(
    req: DistributiveOmit<WorkerRequest, 'jobId'>,
    onProgress?: (p: Progress) => void,
    transfer: Transferable[] = [],
  ): Promise<Extract<WorkerResponse, { type: T }>> {
    const jobId = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(jobId, { resolve: resolve as (r: WorkerResponse) => void, reject, onProgress });
      this.worker.postMessage({ ...req, jobId } as WorkerRequest, transfer);
    });
  }
}
