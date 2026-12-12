import { useState } from 'react';
import JSZip from 'jszip';
import { useApp } from '../state/store';
import { Card, PageHeader, Button, EmptyState, ProgressBar, Notice } from '../components/ui';
import { groupStatsTable, markdownSummary, measurementTable, provenanceTable, toCsv, workbookSheets } from '../lib/export/report';
import { writeXlsx } from '../lib/export/xlsx';
import { downloadBlob, downloadText, safeName } from '../lib/export/download';
import { exportSvgString, svgToPngBlob, type ChartSpec } from '../components/charts/render';
import { folderMeansSpec, groupOverlaySpec } from '../components/charts/specs';
import { ALGORITHM_VERSION } from '../lib/types';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function ExportPage() {
  const { model, config, metadata, zipName, alignMode } = useApp();
  const [busy, setBusy] = useState<{ done: number; total: number; label: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (!model) return <EmptyState title="No experiment loaded" />;
  const base = safeName(metadata.experimentName || model.experimentName);

  const figures = (): { path: string; spec: ChartSpec }[] => {
    const out: { path: string; spec: ChartSpec }[] = [];
    for (const f of model.folders) {
      const fd = safeName(f.info.name);
      out.push({ path: `figures/${fd}/group_means_first_echo`, spec: folderMeansSpec(f.groups, model.groupColorKeys, alignMode, `${model.experimentName} — ${f.info.name}: mean First Echo by group`) });
      for (const g of f.groups) {
        const gn = safeName(g.label);
        out.push({ path: `figures/${fd}/${gn}_overlay`, spec: groupOverlaySpec(g, model.groupColorKeys, alignMode, { title: `${f.info.name} — ${g.label}: overlay` }) });
        out.push({ path: `figures/${fd}/${gn}_mean`, spec: groupOverlaySpec(g, model.groupColorKeys, alignMode, { title: `${f.info.name} — ${g.label}: mean waveform`, showIndividual: false }) });
        out.push({ path: `figures/${fd}/${gn}_mean_sd`, spec: groupOverlaySpec(g, model.groupColorKeys, alignMode, { title: `${f.info.name} — ${g.label}: mean ± SD`, showIndividual: false, showSd: true }) });
      }
    }
    return out;
  };

  const run = async (fn: () => Promise<void>) => {
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const allZip = () =>
    run(async () => {
      const zip = new JSZip();
      const root = zip.folder(`${base}_analysis`)!;
      root.file('measurements.csv', toCsv(measurementTable(model, config)));
      root.file('group_statistics.csv', toCsv(groupStatsTable(model, config)));
      root.file('provenance.csv', toCsv(provenanceTable(model, config, metadata, zipName)));
      root.file('summary.md', markdownSummary(model, config, metadata, zipName));
      root.file('analysis_settings.json', JSON.stringify({ algorithmVersion: ALGORITHM_VERSION, sourceArchive: zipName, metadata, config }, null, 2));
      root.file(`${base}_results.xlsx`, await writeXlsx(workbookSheets(model, config, metadata, zipName)));
      const figs = figures();
      const W = 1200;
      const H = 640;
      for (let i = 0; i < figs.length; i++) {
        setBusy({ done: i, total: figs.length, label: `Rendering figures ${i + 1}/${figs.length}` });
        const svg = exportSvgString(figs[i].spec, null, W, H);
        root.file(`${figs[i].path}.svg`, svg);
        root.file(`${figs[i].path}.png`, await svgToPngBlob(svg, W, H, 2));
      }
      setBusy({ done: figs.length, total: figs.length, label: 'Compressing…' });
      downloadBlob(await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' }), `${base}_analysis.zip`);
    });

  const items: { title: string; desc: string; action: () => void }[] = [
    { title: 'Group statistics (CSV)', desc: 'n, mean, SD (n−1), median, min, max, CV and mean-waveform value for every feature and group.', action: () => downloadText(toCsv(groupStatsTable(model, config)), `${base}_group_statistics.csv`, 'text/csv;charset=utf-8') },
    { title: 'All individual results (CSV)', desc: 'One row per file: condition, windows, baseline/noise, every feature, status, exclusion and outlier flags, algorithm version.', action: () => downloadText(toCsv(measurementTable(model, config)), `${base}_measurements.csv`, 'text/csv;charset=utf-8') },
    {
      title: 'Analysis results (Excel .xlsx)',
      desc: 'Sheets: Measurements, Group statistics, Provenance (metadata, preprocessing, settings, overrides).',
      action: () => void run(async () => downloadBlob(new Blob([(await writeXlsx(workbookSheets(model, config, metadata, zipName))) as BlobPart], { type: XLSX_TYPE }), `${base}_results.xlsx`)),
    },
    { title: 'Experiment summary (Markdown)', desc: 'For Notion / reports: metadata, method, per-group table (mean ± SD), exclusions, caveats.', action: () => downloadText(markdownSummary(model, config, metadata, zipName), `${base}_summary.md`, 'text/markdown;charset=utf-8') },
    { title: 'Analysis settings (JSON)', desc: 'Exact configuration (settings, folder/file overrides) to reproduce this analysis.', action: () => downloadText(JSON.stringify({ algorithmVersion: ALGORITHM_VERSION, sourceArchive: zipName, metadata, config }, null, 2), `${base}_analysis_settings.json`, 'application/json') },
  ];

  return (
    <>
      <PageHeader title="Export" subtitle="Files are generated in the browser and downloaded directly. Every export records file names, conditions, windows, reference signal, preprocessing, exclusions and the algorithm version." />
      {err && (
        <div className="mb-4">
          <Notice level="error">{err}</Notice>
        </div>
      )}
      <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
        {items.map((it) => (
          <Card key={it.title} title={it.title}>
            <p className="text-sm text-neutral-600 mb-3 min-h-10">{it.desc}</p>
            <Button variant="primary" onClick={it.action} disabled={!!busy}>
              Download
            </Button>
          </Card>
        ))}
        <Card title="Complete analysis (ZIP)">
          <p className="text-sm text-neutral-600 mb-3">All of the above plus figures for every folder and group (overlay, mean, mean ± SD) as SVG and PNG (white background, 2400 × 1280 px, axes with units, legend).</p>
          {busy ? <ProgressBar value={busy.total ? busy.done / busy.total : null} label={busy.label} /> : <Button variant="primary" onClick={() => void allZip()}>Download ZIP</Button>}
        </Card>
      </div>
      <Card title="Figures" className="mt-4">
        <p className="text-sm text-neutral-600">
          Every chart in the dashboard has <b>PNG</b> (3× resolution) and <b>SVG</b> buttons in its toolbar. Exports use a white background and include the title, axis names with units and the legend, and reflect the current zoom and legend selection. Current waveform alignment mode for exported figures: <b>{alignMode}</b> (change it in Waveform Analysis).
        </p>
      </Card>
    </>
  );
}
