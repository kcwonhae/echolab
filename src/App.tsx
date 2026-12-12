import { useApp } from './state/store';
import { href, useRoute } from './state/router';
import { ProgressBar } from './components/ui';
import { OverviewPage } from './pages/Overview';
import { UploadPage } from './pages/Upload';
import { ExperimentsPage } from './pages/Experiments';
import { WaveformPage } from './pages/Waveform';
import { MeasurementPage } from './pages/Measurement';
import { ComparisonPage } from './pages/Comparison';
import { FrequencyPage } from './pages/Frequency';
import { StatisticsPage } from './pages/Statistics';
import { QualityPage } from './pages/Quality';
import { ExportPage } from './pages/Export';
import { SettingsPage } from './pages/Settings';

const MENU: { page: string; label: string }[] = [
  { page: 'overview', label: 'Overview' },
  { page: 'upload', label: 'Upload Data' },
  { page: 'experiments', label: 'Experiments' },
  { page: 'waveform', label: 'Waveform Analysis' },
  { page: 'comparison', label: 'Group Comparison' },
  { page: 'frequency', label: 'Frequency Analysis' },
  { page: 'statistics', label: 'Statistical Analysis' },
  { page: 'quality', label: 'Data Quality' },
  { page: 'export', label: 'Export' },
  { page: 'settings', label: 'Settings' },
];

const phaseLabel: Record<string, string> = { read: 'Reading file', unzip: 'Unpacking ZIP', parse: 'Parsing CSV', analyze: 'Analysing', save: 'Saving' };

function StatusBar() {
  const { status, progress, error, storageError, model } = useApp();
  if (status === 'loading' || status === 'analyzing') {
    const v = progress && progress.total ? progress.done / progress.total : null;
    return (
      <div className="px-6 py-2 border-b border-neutral-200 bg-navy-50" role="status" aria-live="polite">
        <ProgressBar value={v} label={`${phaseLabel[progress?.phase ?? 'analyze']}${progress?.total ? ` ${progress.done}/${progress.total}` : ''}${progress?.current ? ` — ${progress.current}` : ''}`} />
      </div>
    );
  }
  if (error) return <div className="px-6 py-2 border-b border-red-300 bg-red-50 text-sm text-red-800">Error: {error}</div>;
  if (storageError) return <div className="px-6 py-2 border-b border-amber-300 bg-amber-50 text-sm text-amber-900">{storageError}</div>;
  if (model && model.errors) return <div className="px-6 py-1.5 border-b border-amber-300 bg-amber-50 text-xs text-amber-900">{model.errors} file(s) could not be analysed — see Data Quality. All other files were analysed normally.</div>;
  return null;
}

export function App() {
  const route = useRoute();
  const { model, inventory, zipName } = useApp();
  const page = route.page;

  let content;
  switch (page) {
    case 'upload':
      content = <UploadPage />;
      break;
    case 'experiments':
      content = <ExperimentsPage />;
      break;
    case 'waveform':
      content = <WaveformPage params={route.params} />;
      break;
    case 'measurement':
      content = <MeasurementPage id={route.params[0] ?? ''} />;
      break;
    case 'comparison':
      content = <ComparisonPage />;
      break;
    case 'frequency':
      content = <FrequencyPage />;
      break;
    case 'statistics':
      content = <StatisticsPage />;
      break;
    case 'quality':
      content = <QualityPage />;
      break;
    case 'export':
      content = <ExportPage />;
      break;
    case 'settings':
      content = <SettingsPage />;
      break;
    default:
      content = <OverviewPage />;
  }
  const active = page === 'measurement' ? 'waveform' : page;

  return (
    <div className="h-full flex">
      <aside className="w-56 shrink-0 border-r border-neutral-200 bg-white flex flex-col">
        <div className="px-4 py-4 border-b border-neutral-200">
          <div className="text-[13px] font-semibold text-navy-800 leading-tight">Ultrasonic Signal Analysis</div>
          <div className="text-[11px] text-neutral-500 mt-0.5">Pulse-echo research dashboard</div>
        </div>
        <nav className="flex-1 py-2" aria-label="Main">
          {MENU.map((m) => (
            <a
              key={m.page}
              href={href(m.page)}
              className={`block px-4 py-1.5 text-sm border-l-2 ${active === m.page ? 'border-navy-700 bg-navy-50 text-navy-800 font-medium' : 'border-transparent text-neutral-700 hover:bg-neutral-50 hover:text-neutral-950'}`}
              aria-current={active === m.page ? 'page' : undefined}
            >
              {m.label}
            </a>
          ))}
        </nav>
        <div className="px-4 py-3 border-t border-neutral-200 text-[11px] text-neutral-500 leading-snug">
          {inventory ? (
            <>
              <div className="text-neutral-800 font-medium truncate" title={zipName}>
                {model?.experimentName ?? inventory.experimentName}
              </div>
              <div className="truncate">{zipName}</div>
            </>
          ) : (
            <div>No experiment loaded</div>
          )}
          <div className="mt-2">Data stays in this browser. No uploads, no tracking.</div>
        </div>
      </aside>
      <div className="flex-1 min-w-0 flex flex-col">
        <StatusBar />
        <main id="main-scroll" className="flex-1 overflow-y-auto">
          <div className="max-w-[1600px] mx-auto px-6 py-6">{content}</div>
        </main>
      </div>
    </div>
  );
}
