import { useMemo, useState } from 'react';
import { useApp } from '../state/store';
import { Card, PageHeader, Badge, LevelBadge, Button, th, td, tdNum, Notice } from '../components/ui';
import { Dropzone } from '../components/Dropzone';
import { effectiveClassification } from '../lib/analysis/pipeline';
import { folderLabel } from '../lib/analysis/model';

function GroupEditor({ fileId, current, auto, options, onSet }: { fileId: string; current: string; auto: string; options: string[]; onSet: (label: string | null) => void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-1">
      <input
        list={`groups-${fileId}`}
        value={text ?? current}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          if (text === null) return;
          const v = text.trim();
          setText(null);
          onSet(v === '' || v === auto ? null : v);
        }}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        className="border border-neutral-300 rounded-sm px-1.5 py-0.5 text-sm w-36 focus:outline-none focus:border-navy-700"
        aria-label="Group"
      />
      <datalist id={`groups-${fileId}`}>
        {options.map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
    </span>
  );
}

export function UploadPage() {
  const { inventory, config, updateConfig, zipName, zipSize, closeExperiment } = useApp();
  const [onlyIssues, setOnlyIssues] = useState(false);
  const labelsByFolder = useMemo(() => {
    const m = new Map<string, Set<string>>();
    if (!inventory) return m;
    for (const f of inventory.files) {
      const c = effectiveClassification(f, config);
      if (!m.has(f.folderId)) m.set(f.folderId, new Set());
      m.get(f.folderId)!.add(c.groupLabel);
    }
    return m;
  }, [inventory, config]);

  const setGroup = (id: string, label: string | null) =>
    updateConfig((c) => {
      const files = { ...c.files };
      const cur = { ...(files[id] ?? {}) };
      if (label) cur.groupLabel = label;
      else delete cur.groupLabel;
      files[id] = cur;
      return { ...c, files };
    });

  return (
    <>
      <PageHeader
        title="Upload Data"
        subtitle="Drag & drop a ZIP. Sub-folders are explored recursively; CSV and TXT files with the same name in the same folder are linked."
        actions={inventory && <Button onClick={closeExperiment}>Close current experiment</Button>}
      />
      <Dropzone compact={!!inventory} />
      {inventory && (
        <div className="mt-6 space-y-5">
          <Card title={`Archive: ${zipName}`} subtitle={`${(zipSize / 1048576).toFixed(1)} MB · experiment "${inventory.experimentName}" · ${inventory.files.length} CSV · ${Object.keys(inventory.txtSettings).length} TXT · ${inventory.folders.length} folder(s)`}>
            <div className="grid md:grid-cols-2 xl:grid-cols-4 gap-3 text-sm">
              {inventory.folders.map((f) => {
                const files = inventory.files.filter((x) => x.folderId === f.id);
                return (
                  <div key={f.id} className="border border-neutral-200 rounded-sm px-3 py-2">
                    <div className="font-medium">{f.id || '(root)'}</div>
                    <div className="text-xs text-neutral-500">
                      {folderLabel(f)} {f.frequencySource === 'inferred' && <Badge title="A bare number in the folder name was interpreted as MHz. Edit under Settings → Folders.">MHz inferred</Badge>}
                    </div>
                    <div className="text-xs mt-1">
                      {files.length} CSV · {labelsByFolder.get(f.id)?.size ?? 0} groups · {files.filter((x) => x.txtPath).length} with TXT · {files.filter((x) => x.parseStatus === 'error').length} errors
                    </div>
                  </div>
                );
              })}
            </div>
            {(inventory.orphanTxt.length > 0 || inventory.ignored.length > 0) && (
              <div className="mt-3 text-xs text-neutral-600 space-y-1">
                {inventory.orphanTxt.length > 0 && <div>TXT without a matching CSV: {inventory.orphanTxt.join(', ')}</div>}
                {inventory.ignored.length > 0 && <div>Ignored: {inventory.ignored.map((i) => `${i.path} (${i.reason})`).join(', ')}</div>}
              </div>
            )}
          </Card>

          <Card
            title="Files and group assignment"
            subtitle="Groups are derived from file names. Type a different group name to reassign a file (e.g. 'Onlyglass', 'BIS 3.0', or any custom label). Analysis re-runs automatically."
            actions={
              <label className="text-xs text-neutral-600 inline-flex items-center gap-1.5">
                <input type="checkbox" checked={onlyIssues} onChange={(e) => setOnlyIssues(e.target.checked)} /> only low-confidence / errors
              </label>
            }
          >
            {inventory.files.some((f) => f.classification.confidence === 'low') && (
              <div className="mb-3">
                <Notice level="warn">Some files could not be classified with confidence (marked "verify"). Please check their group.</Notice>
              </div>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th className={th}>Folder</th>
                    <th className={th}>File</th>
                    <th className={th}>Group</th>
                    <th className={th}>Kind</th>
                    <th className={`${th} text-right`}>Replicate</th>
                    <th className={th}>Rule</th>
                    <th className={th}>TXT</th>
                    <th className={`${th} text-right`}>Rows</th>
                    <th className={`${th} text-right`}>Δt (ns)</th>
                    <th className={th}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {inventory.files
                    .filter((f) => !onlyIssues || f.parseStatus === 'error' || f.classification.confidence === 'low')
                    .map((f) => {
                      const c = effectiveClassification(f, config);
                      const manual = !!config.files[f.id]?.groupLabel;
                      return (
                        <tr key={f.id} className="hover:bg-neutral-50">
                          <td className={td}>{f.folderId || '(root)'}</td>
                          <td className={td}>{f.fileName}</td>
                          <td className={td}>
                            <GroupEditor fileId={f.id} current={c.groupLabel} auto={f.classification.groupLabel} options={[...(labelsByFolder.get(f.folderId) ?? [])]} onSet={(l) => setGroup(f.id, l)} />
                            {manual && (
                              <span className="ml-1">
                                <Badge tone="navy">manual</Badge>
                              </span>
                            )}
                          </td>
                          <td className={td}>{c.kind}</td>
                          <td className={tdNum}>{c.replicate ?? '—'}</td>
                          <td className={`${td} text-xs text-neutral-500`}>
                            {c.rule} {c.confidence === 'low' && <Badge tone="warn">verify</Badge>}
                          </td>
                          <td className={td}>{f.txtPath ? '✓' : '—'}</td>
                          <td className={tdNum}>{f.rows || '—'}</td>
                          <td className={tdNum}>{f.sampleInterval ? (f.sampleInterval * 1e9).toFixed(3) : '—'}</td>
                          <td className={td}>{f.parseStatus === 'ok' ? <LevelBadge level="ok">parsed</LevelBadge> : <LevelBadge level="error" title={f.parseError}>{f.parseError?.slice(0, 50)}</LevelBadge>}</td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}
    </>
  );
}
