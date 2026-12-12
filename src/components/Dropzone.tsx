import { useRef, useState } from 'react';
import { useApp } from '../state/store';
import { navigate } from '../state/router';

export function Dropzone({ compact }: { compact?: boolean }) {
  const { loadZipFile, status } = useApp();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const busy = status === 'loading' || status === 'analyzing';
  const take = (f: File | undefined) => {
    if (!f) return;
    void loadZipFile(f).then(() => navigate('overview'));
  };
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        take(e.dataTransfer.files[0]);
      }}
      className={`border-2 border-dashed rounded-sm text-center transition-colors ${compact ? 'px-6 py-6' : 'px-6 py-14'} ${over ? 'border-navy-700 bg-navy-50' : 'border-neutral-300 bg-white'}`}
    >
      <div className="text-sm font-semibold text-neutral-900">Drop an experiment ZIP here</div>
      <div className="text-xs text-neutral-500 mt-1">All folders are searched recursively for CSV (and matching TXT) files. Files are read and analysed only inside this browser.</div>
      <button type="button" disabled={busy} onClick={() => input.current?.click()} className="mt-4 px-4 py-1.5 text-sm bg-navy-800 text-white rounded-sm hover:bg-navy-700 disabled:opacity-40">
        Choose ZIP file…
      </button>
      <input
        ref={input}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        data-testid="zip-input"
        onChange={(e) => {
          take(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
    </div>
  );
}
