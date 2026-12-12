import type { AnalysisConfig, AnalysisOutput, FullWaveform, Inventory } from './types';

export type WorkerRequest =
  | { type: 'ingest'; jobId: number; buffer: ArrayBuffer; zipName: string; txColumn: number | null; rxColumn: number | null; conditionName: string; conditionUnit: string }
  | { type: 'analyze'; jobId: number; config: AnalysisConfig }
  | { type: 'waveform'; jobId: number; id: string }
  | { type: 'raw'; jobId: number; path: string; offset: number; limit: number };

export type WorkerResponse =
  | { type: 'progress'; jobId: number; phase: 'unzip' | 'parse' | 'analyze'; done: number; total: number; current?: string }
  | { type: 'ingested'; jobId: number; inventory: Inventory }
  | { type: 'analyzed'; jobId: number; output: AnalysisOutput }
  | { type: 'waveform'; jobId: number; waveform: FullWaveform | null }
  | { type: 'raw'; jobId: number; path: string; lines: string[]; totalLines: number; offset: number }
  | { type: 'error'; jobId: number; message: string };
