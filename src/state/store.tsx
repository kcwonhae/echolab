// Application state: current experiment (inventory + analysis output + configuration), worker jobs,
// persistence to IndexedDB and the list of stored experiments.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { WorkerClient } from './workerClient';
import { buildModel, type Model } from '../lib/analysis/model';
import { storedSummary } from '../lib/export/report';
import * as db from '../lib/db';
import { ALGORITHM_VERSION, DEFAULT_SETTINGS, emptyMetadata, type AlignMode, type AnalysisConfig, type AnalysisOutput, type ExperimentMetadata, type ExperimentRecord, type FullWaveform, type Inventory } from '../lib/types';

export interface Progress {
  phase: 'read' | 'unzip' | 'parse' | 'analyze' | 'save';
  done: number;
  total: number;
  current?: string;
}

interface AppState {
  status: 'idle' | 'loading' | 'analyzing' | 'ready' | 'error';
  progress: Progress | null;
  error: string | null;
  inventory: Inventory | null;
  output: AnalysisOutput | null;
  config: AnalysisConfig;
  metadata: ExperimentMetadata;
  experimentId: string | null;
  zipName: string;
  zipSize: number;
  stored: ExperimentRecord[];
  storageError: string | null;
  alignMode: AlignMode;
}

interface AppActions {
  loadZipFile: (file: File) => Promise<void>;
  openStored: (id: string) => Promise<void>;
  updateConfig: (fn: (c: AnalysisConfig) => AnalysisConfig) => void;
  setMetadata: (m: ExperimentMetadata) => void;
  refreshStored: () => Promise<void>;
  deleteStored: (id: string) => Promise<void>;
  deleteAllStored: () => Promise<void>;
  closeExperiment: () => void;
  fetchWaveform: (id: string) => Promise<FullWaveform | null>;
  fetchRaw: (path: string, offset: number, limit: number) => Promise<{ lines: string[]; totalLines: number }>;
  setAlignMode: (m: AlignMode) => void;
}

type Ctx = AppState & AppActions & { model: Model | null };
const AppContext = createContext<Ctx | null>(null);

export function useApp(): Ctx {
  const c = useContext(AppContext);
  if (!c) throw new Error('useApp outside provider');
  return c;
}

const defaultConfig = (): AnalysisConfig => ({ settings: { ...DEFAULT_SETTINGS }, folders: {}, files: {} });

function prefillMetadata(inv: Inventory): ExperimentMetadata {
  const m = emptyMetadata();
  m.experimentName = inv.experimentName;
  const freqs = [...new Set(inv.folders.map((f) => f.frequencyMHz).filter((v): v is number => v !== null))];
  if (freqs.length) m.transducerFrequency = freqs.map((f) => `${f} MHz`).join(', ');
  const gains = inv.folders.map((f) => (f.gainDb !== null ? `${f.name}: ${f.gainDb} dB` : `${f.name}: not stated`));
  if (inv.folders.some((f) => f.gainDb !== null)) m.receiverGain = gains.join('; ');
  const conc = [...new Set(inv.files.map((f) => f.classification.conditionValue).filter((v): v is number => v !== null))].sort((a, b) => a - b);
  if (conc.length) m.bisConcentration = conc.map((c) => `${c}`).join(', ') + ' %';
  return m;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const workerRef = useRef<WorkerClient | null>(null);
  const worker = () => (workerRef.current ??= new WorkerClient());
  const analyzeSeq = useRef(0);
  const analyzeTimer = useRef<number | undefined>(undefined);
  const saveTimer = useRef<number | undefined>(undefined);
  const waveCache = useRef(new Map<string, FullWaveform>());

  const [state, setState] = useState<AppState>({
    status: 'idle',
    progress: null,
    error: null,
    inventory: null,
    output: null,
    config: defaultConfig(),
    metadata: emptyMetadata(),
    experimentId: null,
    zipName: '',
    zipSize: 0,
    stored: [],
    storageError: null,
    alignMode: 'raw',
  });
  const stateRef = useRef(state);
  stateRef.current = state;

  const refreshStored = useCallback(async () => {
    try {
      const stored = await db.listExperiments();
      setState((s) => ({ ...s, stored, storageError: null }));
    } catch (e) {
      setState((s) => ({ ...s, storageError: (e as Error).message }));
    }
  }, []);

  useEffect(() => {
    void refreshStored();
  }, [refreshStored]);

  const persist = useCallback(
    (output: AnalysisOutput, metadata: ExperimentMetadata) => {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(async () => {
        const s = stateRef.current;
        if (!s.inventory || !s.experimentId) return;
        try {
          const model = buildModel(s.inventory, output, output.config);
          const prev = s.stored.find((r) => r.id === s.experimentId);
          const rec: ExperimentRecord = {
            id: s.experimentId,
            createdAt: prev?.createdAt ?? new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            zipName: s.zipName,
            zipSize: s.zipSize,
            experimentName: metadata.experimentName || s.inventory.experimentName,
            metadata,
            config: output.config,
            summary: storedSummary(model),
            fileCount: model.totalFiles,
            validCount: model.totalValid,
            algorithmVersion: ALGORITHM_VERSION,
          };
          await db.putExperiment(rec);
          await refreshStored();
        } catch (e) {
          setState((st) => ({ ...st, storageError: `Could not save to browser storage: ${(e as Error).message}` }));
        }
      }, 400);
    },
    [refreshStored],
  );

  const runAnalyze = useCallback(
    async (config: AnalysisConfig) => {
      const seq = ++analyzeSeq.current;
      setState((s) => ({ ...s, status: 'analyzing', progress: { phase: 'analyze', done: 0, total: s.inventory?.files.length ?? 0 } }));
      try {
        const res = await worker().request<'analyzed'>({ type: 'analyze', config }, (p) => {
          if (seq === analyzeSeq.current) setState((s) => ({ ...s, progress: { phase: 'analyze', done: p.done, total: p.total } }));
        });
        if (seq !== analyzeSeq.current) return; // a newer analysis superseded this one
        setState((s) => ({ ...s, output: res.output, status: 'ready', progress: null, error: null }));
        persist(res.output, stateRef.current.metadata);
      } catch (e) {
        if (seq === analyzeSeq.current) setState((s) => ({ ...s, status: 'error', progress: null, error: (e as Error).message }));
      }
    },
    [persist],
  );

  const ingest = useCallback(async (blob: Blob, zipName: string, config: AnalysisConfig) => {
    setState((s) => ({ ...s, status: 'loading', progress: { phase: 'read', done: 0, total: 1 }, error: null }));
    const buffer = await blob.arrayBuffer();
    waveCache.current.clear();
    const res = await worker().request<'ingested'>(
      {
        type: 'ingest',
        buffer,
        zipName,
        txColumn: config.settings.txColumn,
        rxColumn: config.settings.rxColumn,
        conditionName: config.settings.conditionName,
        conditionUnit: config.settings.conditionUnit,
      },
      (p) => setState((s) => ({ ...s, progress: { phase: p.phase, done: p.done, total: p.total, current: p.current } })),
      [buffer],
    );
    return res.inventory;
  }, []);

  const loadZipFile = useCallback(
    async (file: File) => {
      try {
        if (!/\.zip$/i.test(file.name)) throw new Error(`"${file.name}" is not a .zip file`);
        const config = defaultConfig();
        const inventory = await ingest(file, file.name, config);
        if (!inventory.files.length) throw new Error('No CSV files were found anywhere in this ZIP');
        const id = db.newId();
        const metadata = prefillMetadata(inventory);
        setState((s) => ({ ...s, inventory, config, metadata, experimentId: id, zipName: file.name, zipSize: file.size, output: null }));
        try {
          await db.putArchive(id, file);
        } catch (e) {
          setState((s) => ({ ...s, storageError: `Original ZIP could not be stored in the browser (${(e as Error).message}); analysis continues in memory.` }));
        }
        await runAnalyze(config);
      } catch (e) {
        setState((s) => ({ ...s, status: 'error', progress: null, error: (e as Error).message }));
      }
    },
    [ingest, runAnalyze],
  );

  const openStored = useCallback(
    async (id: string) => {
      try {
        const rec = await db.getExperiment(id);
        const blob = await db.getArchive(id);
        if (!rec || !blob) throw new Error('Stored experiment or its archive is missing');
        const config: AnalysisConfig = { settings: { ...DEFAULT_SETTINGS, ...rec.config.settings }, folders: rec.config.folders ?? {}, files: rec.config.files ?? {} };
        const inventory = await ingest(blob, rec.zipName, config);
        setState((s) => ({ ...s, inventory, config, metadata: { ...emptyMetadata(), ...rec.metadata }, experimentId: id, zipName: rec.zipName, zipSize: rec.zipSize, output: null }));
        await runAnalyze(config);
      } catch (e) {
        setState((s) => ({ ...s, status: 'error', progress: null, error: (e as Error).message }));
      }
    },
    [ingest, runAnalyze],
  );

  const updateConfig = useCallback(
    (fn: (c: AnalysisConfig) => AnalysisConfig) => {
      const next = fn(stateRef.current.config);
      setState((s) => ({ ...s, config: next }));
      window.clearTimeout(analyzeTimer.current);
      analyzeTimer.current = window.setTimeout(() => void runAnalyze(next), 200);
    },
    [runAnalyze],
  );

  const setMetadata = useCallback(
    (m: ExperimentMetadata) => {
      setState((s) => ({ ...s, metadata: m }));
      if (stateRef.current.output) persist(stateRef.current.output, m);
    },
    [persist],
  );

  const deleteStored = useCallback(
    async (id: string) => {
      await db.deleteExperiment(id);
      if (stateRef.current.experimentId === id) setState((s) => ({ ...s, experimentId: null }));
      await refreshStored();
    },
    [refreshStored],
  );

  const deleteAllStored = useCallback(async () => {
    await db.deleteAll();
    setState((s) => ({ ...s, experimentId: null }));
    await refreshStored();
  }, [refreshStored]);

  const closeExperiment = useCallback(() => {
    analyzeSeq.current++;
    waveCache.current.clear();
    setState((s) => ({ ...s, inventory: null, output: null, experimentId: null, status: 'idle', progress: null, error: null, config: defaultConfig(), metadata: emptyMetadata() }));
  }, []);

  const fetchWaveform = useCallback(async (id: string) => {
    const hit = waveCache.current.get(id);
    if (hit) return hit;
    const res = await worker().request<'waveform'>({ type: 'waveform', id });
    if (res.waveform) {
      if (waveCache.current.size > 16) waveCache.current.delete(waveCache.current.keys().next().value as string);
      waveCache.current.set(id, res.waveform);
    }
    return res.waveform;
  }, []);

  const fetchRaw = useCallback(async (path: string, offset: number, limit: number) => {
    const res = await worker().request<'raw'>({ type: 'raw', path, offset, limit });
    return { lines: res.lines, totalLines: res.totalLines };
  }, []);

  const setAlignMode = useCallback((m: AlignMode) => setState((s) => ({ ...s, alignMode: m })), []);

  const model = useMemo(() => (state.inventory && state.output ? buildModel(state.inventory, state.output, state.output.config) : null), [state.inventory, state.output]);

  const value: Ctx = {
    ...state,
    model,
    loadZipFile,
    openStored,
    updateConfig,
    setMetadata,
    refreshStored,
    deleteStored,
    deleteAllStored,
    closeExperiment,
    fetchWaveform,
    fetchRaw,
    setAlignMode,
  };
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
