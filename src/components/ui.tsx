import { useState, type ReactNode } from 'react';
import type { Level } from '../lib/types';

export function Card({ title, actions, children, className, onTitleClick, subtitle }: { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; onTitleClick?: () => void }) {
  return (
    <section className={`bg-white border border-neutral-200 rounded-sm ${className ?? ''}`}>
      {(title || actions) && (
        <header className="flex items-start justify-between gap-3 px-4 pt-3 pb-2 border-b border-neutral-100">
          <div className="min-w-0">
            {title && (
              <h3 className={`text-sm font-semibold text-neutral-900 ${onTitleClick ? 'cursor-pointer hover:text-navy-700' : ''}`} onClick={onTitleClick}>
                {title}
              </h3>
            )}
            {subtitle && <div className="text-xs text-neutral-500 mt-0.5">{subtitle}</div>}
          </div>
          {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function PageHeader({ title, subtitle, actions, crumbs }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; crumbs?: { label: string; href?: string }[] }) {
  return (
    <div className="mb-5">
      {crumbs && crumbs.length > 0 && (
        <nav className="text-xs text-neutral-500 mb-1 flex flex-wrap gap-1">
          {crumbs.map((c, i) => (
            <span key={i} className="flex gap-1">
              {i > 0 && <span>/</span>}
              {c.href ? (
                <a href={c.href} className="hover:text-navy-700 underline-offset-2 hover:underline">
                  {c.label}
                </a>
              ) : (
                <span className="text-neutral-800">{c.label}</span>
              )}
            </span>
          ))}
        </nav>
      )}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-neutral-950 tracking-tight">{title}</h1>
          {subtitle && <p className="text-sm text-neutral-600 mt-1">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="px-4 py-3 border-r border-neutral-200 last:border-r-0 min-w-0">
      <div className="text-[11px] uppercase tracking-wide text-neutral-500">{label}</div>
      <div className="text-lg font-semibold text-neutral-950 truncate tabular-nums">{value}</div>
      {sub && <div className="text-xs text-neutral-500 truncate">{sub}</div>}
    </div>
  );
}

const levelCls: Record<Level, string> = {
  ok: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  info: 'bg-sky-50 text-sky-800 border-sky-200',
  warn: 'bg-amber-50 text-amber-900 border-amber-300',
  error: 'bg-red-50 text-red-800 border-red-300',
};
const levelIcon: Record<Level, string> = { ok: '✓', info: 'i', warn: '!', error: '✕' };
const levelText: Record<Level, string> = { ok: 'OK', info: 'Info', warn: 'Warning', error: 'Error' };

export function LevelBadge({ level, children, title }: { level: Level; children?: ReactNode; title?: string }) {
  return (
    <span title={title} className={`inline-flex items-center gap-1 border rounded-sm px-1.5 py-px text-[11px] leading-4 ${levelCls[level]}`}>
      <span aria-hidden className="font-bold">
        {levelIcon[level]}
      </span>
      {children ?? levelText[level]}
    </span>
  );
}

export function Badge({ children, tone = 'neutral', title }: { children: ReactNode; tone?: 'neutral' | 'navy' | 'warn'; title?: string }) {
  const cls = tone === 'navy' ? 'bg-navy-50 text-navy-800 border-navy-200' : tone === 'warn' ? 'bg-amber-50 text-amber-900 border-amber-300' : 'bg-neutral-50 text-neutral-700 border-neutral-200';
  return (
    <span title={title} className={`inline-flex items-center border rounded-sm px-1.5 py-px text-[11px] leading-4 ${cls}`}>
      {children}
    </span>
  );
}

export function Help({ text }: { text: string }) {
  return (
    <span className="relative inline-block group align-middle ml-1">
      <span tabIndex={0} aria-label={text} className="inline-flex items-center justify-center w-3.5 h-3.5 text-[9px] leading-none border border-neutral-400 text-neutral-500 rounded-full cursor-help">
        ?
      </span>
      <span role="tooltip" className="invisible group-hover:visible group-focus-within:visible absolute z-30 left-1/2 -translate-x-1/2 top-5 w-72 bg-neutral-900 text-white text-[11px] leading-snug font-normal normal-case tracking-normal px-2.5 py-2 rounded-sm whitespace-normal text-left">
        {text}
      </span>
    </span>
  );
}

export function Button({ children, onClick, variant = 'secondary', disabled, title, type = 'button', small }: { children: ReactNode; onClick?: () => void; variant?: 'primary' | 'secondary' | 'danger' | 'ghost'; disabled?: boolean; title?: string; type?: 'button' | 'submit'; small?: boolean }) {
  const v =
    variant === 'primary'
      ? 'bg-navy-800 text-white border-navy-800 hover:bg-navy-700'
      : variant === 'danger'
        ? 'bg-white text-red-700 border-red-300 hover:bg-red-50'
        : variant === 'ghost'
          ? 'bg-transparent text-navy-800 border-transparent hover:underline'
          : 'bg-white text-neutral-800 border-neutral-300 hover:border-navy-700 hover:text-navy-800';
  return (
    <button type={type} title={title} disabled={disabled} onClick={onClick} className={`border rounded-sm ${small ? 'px-2 py-0.5 text-xs' : 'px-3 py-1.5 text-sm'} ${v} disabled:opacity-40 disabled:cursor-not-allowed`}>
      {children}
    </button>
  );
}

export function Select<T extends string>({ value, onChange, options, label, className }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; label?: string; className?: string }) {
  return (
    <label className={`inline-flex items-center gap-2 text-xs text-neutral-600 ${className ?? ''}`}>
      {label && <span>{label}</span>}
      <select value={value} onChange={(e) => onChange(e.target.value as T)} className="border border-neutral-300 rounded-sm px-2 py-1 text-sm text-neutral-900 bg-white focus:outline-none focus:border-navy-700">
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function NumberField({ label, value, onChange, step = 'any', unit, help, width = 'w-24', placeholder }: { label?: string; value: number | null | undefined; onChange: (v: number | null) => void; step?: number | 'any'; unit?: string; help?: string; width?: string; placeholder?: string }) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (value === null || value === undefined || !Number.isFinite(value) ? '' : String(Number(value.toPrecision(10))));
  return (
    <label className="inline-flex items-center gap-1.5 text-xs text-neutral-600">
      {label && (
        <span>
          {label}
          {help && <Help text={help} />}
        </span>
      )}
      <input
        type="number"
        step={step}
        value={shown}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          if (text === null) return;
          const v = text.trim() === '' ? null : Number(text);
          setText(null);
          if (v === null || Number.isFinite(v)) onChange(v);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
        className={`${width} border border-neutral-300 rounded-sm px-2 py-1 text-sm text-neutral-900 tabular-nums focus:outline-none focus:border-navy-700`}
      />
      {unit && <span className="text-neutral-500">{unit}</span>}
    </label>
  );
}

export function ProgressBar({ value, label }: { value: number | null; label?: string }) {
  return (
    <div className="w-full">
      {label && <div className="text-xs text-neutral-600 mb-1 truncate">{label}</div>}
      <div className="h-1.5 bg-neutral-100 w-full overflow-hidden rounded-sm">
        {value === null ? <div className="h-full w-1/3 bg-navy-700 animate-pulse" /> : <div className="h-full bg-navy-700 transition-[width]" style={{ width: `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%` }} />}
      </div>
    </div>
  );
}

export function Notice({ level = 'info', title, children }: { level?: Level; title?: string; children: ReactNode }) {
  return (
    <div className={`border rounded-sm px-3 py-2 text-sm ${levelCls[level]}`}>
      {title && <div className="font-semibold mb-0.5">{title}</div>}
      <div className="text-[13px] leading-relaxed">{children}</div>
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="border border-dashed border-neutral-300 rounded-sm px-6 py-10 text-center">
      <div className="text-sm font-semibold text-neutral-800">{title}</div>
      {children && <div className="text-sm text-neutral-500 mt-2">{children}</div>}
    </div>
  );
}

export function Swatch({ color, dash }: { color: string; dash?: string }) {
  return (
    <svg width="18" height="8" className="inline-block shrink-0" aria-hidden>
      <line x1="0" x2="18" y1="4" y2="4" stroke={color} strokeWidth="3" strokeDasharray={dash || undefined} />
    </svg>
  );
}

export const th = 'px-2 py-1.5 text-left text-[12px] font-semibold text-neutral-700 border-b border-neutral-300 bg-neutral-50 whitespace-nowrap';
export const td = 'px-2 py-1 border-b border-neutral-100 tabular-nums whitespace-nowrap';
export const tdNum = `${td} text-right font-mono text-[12px]`;
