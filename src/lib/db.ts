// IndexedDB persistence — everything stays in this browser profile.
// Stores: "experiments" (records with metadata, analysis configuration and summary results)
//         "archives"    (the original ZIP blob, unmodified, so analyses can be reopened and re-run)

import type { ExperimentRecord } from './types';

const DB_NAME = 'ultrasonic-dashboard';
const DB_VERSION = 1;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB is not available in this browser'));
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('experiments')) db.createObjectStore('experiments', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('archives')) db.createObjectStore('archives');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Could not open IndexedDB'));
  });
}

function tx<T>(stores: string[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => IDBRequest<T> | void): Promise<T | undefined> {
  return open().then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        const t = db.transaction(stores, mode);
        let result: T | undefined;
        const r = fn(t);
        if (r) r.onsuccess = () => (result = r.result);
        t.oncomplete = () => {
          db.close();
          resolve(result);
        };
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error ?? new Error('Transaction aborted (storage quota exceeded?)'));
      }),
  );
}

export async function listExperiments(): Promise<ExperimentRecord[]> {
  const all = (await tx<ExperimentRecord[]>(['experiments'], 'readonly', (t) => t.objectStore('experiments').getAll())) ?? [];
  return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getExperiment(id: string): Promise<ExperimentRecord | undefined> {
  return tx<ExperimentRecord>(['experiments'], 'readonly', (t) => t.objectStore('experiments').get(id));
}

export async function putExperiment(rec: ExperimentRecord): Promise<void> {
  await tx(['experiments'], 'readwrite', (t) => t.objectStore('experiments').put(rec));
}

export async function putArchive(id: string, blob: Blob): Promise<void> {
  await tx(['archives'], 'readwrite', (t) => t.objectStore('archives').put(blob, id));
}

export async function getArchive(id: string): Promise<Blob | undefined> {
  return tx<Blob>(['archives'], 'readonly', (t) => t.objectStore('archives').get(id));
}

export async function deleteExperiment(id: string): Promise<void> {
  await tx(['experiments', 'archives'], 'readwrite', (t) => {
    t.objectStore('experiments').delete(id);
    t.objectStore('archives').delete(id);
  });
}

export async function deleteAll(): Promise<void> {
  await tx(['experiments', 'archives'], 'readwrite', (t) => {
    t.objectStore('experiments').clear();
    t.objectStore('archives').clear();
  });
}

/** Remove the whole database (strongest form of deletion available to a web page). */
export function dropDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve();
  });
}

export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  if (!navigator.storage?.estimate) return null;
  const e = await navigator.storage.estimate();
  return { usage: e.usage ?? 0, quota: e.quota ?? 0 };
}

export function newId(): string {
  return `exp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
