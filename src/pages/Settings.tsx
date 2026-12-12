import { useEffect, useState, type ReactNode } from 'react';
import { useApp } from '../state/store';
import { Card, PageHeader, NumberField, Select, Button, Help, Notice, th, td } from '../components/ui';
import { RangeInputs } from './Waveform';
import { DEFAULT_SETTINGS, type AnalysisSettings, type FolderConfig } from '../lib/types';
import * as db from '../lib/db';

function Row({ children, label, help }: { children: ReactNode; label: string; help?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-3 py-1.5 border-b border-neutral-100 last:border-0">
      <span className="w-64 text-sm text-neutral-700">
        {label}
        {help && <Help text={help} />}
      </span>
      {children}
    </div>
  );
}

export function SettingsPage() {
  const { config, updateConfig, inventory, refreshStored } = useApp();
  const s = config.settings;
  const set = (patch: Partial<AnalysisSettings>) => updateConfig((c) => ({ ...c, settings: { ...c.settings, ...patch } }));
  const num = (k: keyof AnalysisSettings, label: string, unit: string, help: string, min = 0) => (
    <Row label={label} help={help}>
      <NumberField value={s[k] as number} unit={unit} onChange={(v) => v !== null && v >= min && set({ [k]: v } as Partial<AnalysisSettings>)} />
      {s[k] !== DEFAULT_SETTINGS[k] && <span className="text-xs text-neutral-500">default {String(DEFAULT_SETTINGS[k])}</span>}
    </Row>
  );
  const setFolder = (id: string, patch: Partial<FolderConfig>) =>
    updateConfig((c) => {
      const cur = { ...(c.folders[id] ?? {}), ...patch } as FolderConfig;
      for (const k of Object.keys(patch) as (keyof FolderConfig)[]) if (patch[k] === undefined) delete cur[k];
      return { ...c, folders: { ...c.folders, [id]: cur } };
    });
  const [usage, setUsage] = useState<{ usage: number; quota: number } | null>(null);
  useEffect(() => {
    void db.storageEstimate().then(setUsage);
  }, []);

  return (
    <>
      <PageHeader
        title="Settings"
        subtitle="Analysis parameters for the current experiment (stored with it). Every change re-runs the analysis; the original files are never modified."
        actions={
          <Button onClick={() => set({ ...DEFAULT_SETTINGS, conditionName: s.conditionName, conditionUnit: s.conditionUnit })} title="Restore all analysis parameters to defaults">
            Reset to defaults
          </Button>
        }
      />
      <div className="grid xl:grid-cols-2 gap-4">
        <Card title="Data columns and naming">
          <Row label="CH1 (transmit) column index" help="0-based column index in the CSV. Empty = automatic (column named '1' / 'CH1', else the first signal column).">
            <NumberField value={s.txColumn} onChange={(v) => set({ txColumn: v === null ? null : Math.round(v) })} placeholder="auto" />
          </Row>
          <Row label="CH2 (echo) column index" help="0-based column index. Empty = automatic (column named '2' / 'CH2'). Changing columns requires re-loading the ZIP (Upload Data).">
            <NumberField value={s.rxColumn} onChange={(v) => set({ rxColumn: v === null ? null : Math.round(v) })} placeholder="auto" />
          </Row>
          <Row label="Condition variable name" help="Used for group labels and axis titles (e.g. BIS, HA, PEGDA). File names like '2.5_00' become '<name> 2.5<unit>'.">
            <input className="border border-neutral-300 rounded-sm px-2 py-1 text-sm w-28" defaultValue={s.conditionName} onBlur={(e) => e.target.value.trim() && set({ conditionName: e.target.value.trim() })} />
          </Row>
          <Row label="Condition unit">
            <input className="border border-neutral-300 rounded-sm px-2 py-1 text-sm w-28" defaultValue={s.conditionUnit} onBlur={(e) => set({ conditionUnit: e.target.value })} />
          </Row>
        </Card>

        <Card title="Transmit reference, noise and baseline">
          {num('txThresholdFrac', 'CH1 threshold (fraction of pulse height)', '', 't0 = first crossing of CH1 through baseline + fraction × pulse height (linearly interpolated).')}
          {num('noiseGuardUs', 'Noise window guard before t0', 'µs', 'Automatic noise window = start of record … t0 − guard.')}
          <Row label="Feature baseline" help="Local (default): mean of CH2 in a short segment right before each window — compensates the slow baseline shift that follows the main bang. Pre-trigger: noise-window mean.">
            <Select
              value={s.baselineMode}
              onChange={(v) => set({ baselineMode: v })}
              options={[
                { value: 'local', label: 'Local (before each window)' },
                { value: 'pre-trigger', label: 'Pre-trigger / noise window' },
              ]}
            />
          </Row>
          {num('localBaselineUs', 'Local baseline segment length', 'µs', 'Length of the segment used for the local baseline.')}
          {num('localBaselineGapUs', 'Gap before window', 'µs', 'Distance between the end of the local baseline segment and the window start.')}
        </Card>

        <Card title="Echo detection">
          {num('minBlankingUs', 'Minimum blanking after t0', 'µs', 'Echoes are never searched earlier than t0 + this value.')}
          {num('ringingFactor', 'Ringing end: moving RMS <', '× σ', 'Main-bang ringing ends when the moving RMS of the drift-removed signal stays below this multiple of the noise RMS.')}
          {num('ringingHoldUs', 'Ringing end: hold time', 'µs', 'How long the signal must stay quiet.')}
          {num('ringingRmsWindowUs', 'Ringing moving-RMS window', 'µs', '')}
          {num('detectHighpassUs', 'Drift removal (detection only)', 'µs', 'Moving-average length subtracted before envelope detection. Removes slow baseline drift; amplitudes are always measured on the raw signal. 0 = off.')}
          {num('envelopeSmoothingUs', 'Envelope smoothing', 'µs', 'Moving average applied to the Hilbert envelope.')}
          {num('detectSnrDb', 'Detection threshold', 'dB', 'Envelope must exceed noise RMS × 10^(dB/20). Below this anywhere in the search range → "No Reliable Echo".')}
          {num('minEchoDurationUs', 'Minimum echo duration', 'µs', 'Cumulative time above threshold required (rejects isolated noise spikes).')}
          {num('clusterGapUs', 'Merge gaps shorter than', 'µs', 'Envelope dips shorter than this keep one echo together.')}
          {num('secondEchoTolFrac', 'Second echo search half-width', '× TOF₁', 'Default second-echo search: t0 + 2·TOF₁ ± this fraction of TOF₁.')}
        </Card>

        <Card title="Analysis window and TOF">
          <Row label="Window definition" help="Envelope: window spans where the envelope is above the boundary level. Fixed: constant width starting a fixed time before the arrival — identical window length for all files (recommended when comparing RMS/energy).">
            <Select
              value={s.windowMode}
              onChange={(v) => set({ windowMode: v })}
              options={[
                { value: 'envelope', label: 'Envelope-based' },
                { value: 'fixed', label: 'Fixed width around arrival' },
              ]}
            />
          </Row>
          {s.windowMode === 'envelope' ? num('boundaryFrac', 'Window boundary (fraction of envelope peak)', '', 'Window ends where the envelope falls below this fraction of its peak (but never below 3σ).') : (
            <>
              {num('fixedPreUs', 'Window starts before arrival', 'µs', '')}
              {num('fixedWidthUs', 'Window width', 'µs', '')}
            </>
          )}
          <Row label="TOF method" help="Threshold: first time |x| reaches the arrival threshold. Envelope peak: envelope maximum. Absolute peak: max |x|. Cross-correlation: reference envelope-peak time + correlation lag.">
            <Select
              value={s.tofMethod}
              onChange={(v) => set({ tofMethod: v })}
              options={[
                { value: 'threshold', label: 'Threshold-based arrival' },
                { value: 'envelope-peak', label: 'Envelope peak' },
                { value: 'xcorr', label: 'Cross-correlation' },
                { value: 'absolute-peak', label: 'Absolute peak time' },
              ]}
            />
          </Row>
          {num('arrivalFrac', 'Arrival threshold (fraction of peak)', '', '')}
          {num('arrivalMinSigma', 'Arrival threshold floor', '× σ', '')}
          <Row label="Cross-correlation reference" help="Reference group mean (default: Onlyglass) or each group's own mean waveform.">
            <Select
              value={s.xcorrReference}
              onChange={(v) => set({ xcorrReference: v })}
              options={[
                { value: 'reference-group', label: 'Folder reference group' },
                { value: 'group-mean', label: 'Own group mean' },
              ]}
            />
          </Row>
          {num('xcorrMaxLagUs', 'Cross-correlation max lag', 'µs', '')}
        </Card>

        <Card title="Spectrum and display">
          {num('fftMinMHz', 'FFT analysis band — min', 'MHz', '')}
          {num('fftMaxMHz', 'FFT analysis band — max', 'MHz', 'Capped at the Nyquist frequency.')}
          {num('spectrumGridMaxMHz', 'Spectrum display range', 'MHz', '')}
          {num('displayPadUs', 'Display padding around windows', 'µs', '')}
          {num('lowSnrDb', 'Low-SNR warning below', 'dB', '')}
        </Card>

        <Card title="Folders (conditions)" subtitle="Frequency and gain are read from folder names; correct them here. Search ranges and windows can also be set graphically in Waveform Analysis.">
          {inventory ? (
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={th}>Folder</th>
                  <th className={th}>Frequency (MHz)</th>
                  <th className={th}>Gain (dB)</th>
                  <th className={th}>First-echo search</th>
                </tr>
              </thead>
              <tbody>
                {inventory.folders.map((f) => {
                  const fc = config.folders[f.id] ?? {};
                  return (
                    <tr key={f.id}>
                      <td className={td}>{f.id || '(root)'}</td>
                      <td className={td}>
                        <NumberField value={fc.frequencyMHz !== undefined ? fc.frequencyMHz : f.frequencyMHz} onChange={(v) => setFolder(f.id, { frequencyMHz: v })} width="w-20" />
                      </td>
                      <td className={td}>
                        <NumberField value={fc.gainDb !== undefined ? fc.gainDb : f.gainDb} onChange={(v) => setFolder(f.id, { gainDb: v })} width="w-20" placeholder="unknown" />
                      </td>
                      <td className={td}>
                        <RangeInputs value={fc.firstSearch} onChange={(r) => setFolder(f.id, { firstSearch: r ?? undefined })} />
                        {fc.firstSearch && (
                          <button className="ml-1 text-xs text-navy-700 hover:underline" onClick={() => setFolder(f.id, { firstSearch: undefined })}>
                            auto
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="text-sm text-neutral-500">Load an experiment first.</div>
          )}
        </Card>

        <Card title="Browser storage and privacy" className="xl:col-span-2">
          <div className="space-y-3 text-sm">
            <Notice level="info">
              ZIP/CSV files are processed only inside this browser (Web Worker). The page has no server API and its Content-Security-Policy forbids all network connections (connect-src 'none'). Experiment records and the original ZIPs are kept in this browser's IndexedDB until you delete them. No analytics or tracking is included.
            </Notice>
            <div>Storage used by this site: {usage ? `${(usage.usage / 1048576).toFixed(1)} MB of ${(usage.quota / 1073741824).toFixed(1)} GB available` : 'not reported by this browser'}</div>
            <div className="flex gap-2">
              <Button
                variant="danger"
                onClick={async () => {
                  if (!window.confirm('Delete ALL stored experiments, metadata and original ZIP files from this browser? This cannot be undone.')) return;
                  await db.dropDatabase();
                  await refreshStored();
                  setUsage(await db.storageEstimate());
                }}
              >
                Delete all stored data
              </Button>
            </div>
          </div>
        </Card>
      </div>
    </>
  );
}
