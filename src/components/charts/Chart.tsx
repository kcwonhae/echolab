// Interactive chart: box zoom (drag), pan, range selection, Ctrl/⌘ + wheel zoom, hover crosshair + tooltip,
// legend toggle (click legend), reset (double-click or button), PNG (3×) and SVG export.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { computeLayout, exportSvgString, legendKey, lowerBound, makeScales, renderSvg, svgToPngBlob, xExtent, yExtent, type ChartSpec, type View } from './render';
import { downloadBlob, downloadText, safeName } from '../../lib/export/download';

type Mode = 'zoom' | 'pan' | 'select';

export interface ChartProps {
  spec: ChartSpec;
  height?: number;
  /** when this key changes, zoom/pan and legend state are reset */
  resetKey?: string;
  onSelectRange?: (range: [number, number]) => void;
  selection?: [number, number] | null;
  exportName?: string;
  compact?: boolean;
  className?: string;
}

let chartSeq = 0;

function fmtVal(v: number): string {
  if (!Number.isFinite(v)) return '–';
  const a = Math.abs(v);
  if (a !== 0 && (a < 1e-3 || a >= 1e5)) return v.toExponential(3);
  return Number(v.toPrecision(5)).toString();
}

export function Chart({ spec, height = 300, resetKey, onSelectRange, selection, exportName, compact, className }: ChartProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgHost = useRef<HTMLDivElement>(null);
  const idPrefix = useMemo(() => `c${++chartSeq}`, []);
  const [width, setWidth] = useState(600);
  const [userView, setUserView] = useState<View | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<Mode>(onSelectRange ? 'select' : 'zoom');
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [hover, setHover] = useState<{ px: number; py: number; lines: { name: string; color: string; value: string }[]; xLabel: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const key = resetKey ?? `${spec.title}|${spec.xLabel}|${spec.yLabel}|${spec.series.map((s) => s.id).join(',')}`;
  useEffect(() => {
    setUserView(null);
    setHidden(new Set());
  }, [key]);

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(240, Math.floor(el.clientWidth))));
    ro.observe(el);
    setWidth(Math.max(240, Math.floor(el.clientWidth)));
    return () => ro.disconnect();
  }, []);

  const layout = useMemo(() => computeLayout(spec, width, height, hidden), [spec, width, height, hidden]);
  const view: View = useMemo(() => {
    if (userView) return userView;
    const x = xExtent(spec, hidden);
    return { x, y: yExtent(spec, hidden, x) };
  }, [spec, hidden, userView]);

  const specWithSelection = useMemo<ChartSpec>(() => {
    if (!selection) return spec;
    return { ...spec, annotations: { ...spec.annotations, regions: [...(spec.annotations?.regions ?? []), { x0: selection[0], x1: selection[1], label: 'selection', color: '#d97706', opacity: 0.18 }] } };
  }, [spec, selection]);

  useLayoutEffect(() => {
    if (svgHost.current) svgHost.current.innerHTML = renderSvg(specWithSelection, view, layout, hidden, { idPrefix });
  }, [specWithSelection, view, layout, hidden, idPrefix]);

  const scales = useMemo(() => makeScales(layout, view), [layout, view]);

  const toPlot = useCallback(
    (e: { clientX: number; clientY: number }) => {
      const r = svgHost.current!.getBoundingClientRect();
      return { px: e.clientX - r.left - layout.ml, py: e.clientY - r.top - layout.mt };
    },
    [layout],
  );
  const inPlot = (p: { px: number; py: number }) => p.px >= 0 && p.py >= 0 && p.px <= layout.plotW && p.py <= layout.plotH;

  // ---- legend clicks
  const onClick = (e: React.MouseEvent) => {
    const g = (e.target as Element).closest('[data-legend]');
    if (!g) return;
    const k = g.getAttribute('data-legend')!;
    setHidden((h) => {
      const n = new Set(h);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  };

  // ---- drag (zoom / pan / select)
  const panStart = useRef<{ px: number; py: number; view: View } | null>(null);
  const onMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const p = toPlot(e);
    if (!inPlot(p)) return;
    e.preventDefault();
    if (mode === 'pan') panStart.current = { ...p, view };
    else setDrag({ x0: p.px, y0: p.py, x1: p.px, y1: p.py });
  };
  const onMouseMove = (e: React.MouseEvent) => {
    const p = toPlot(e);
    if (panStart.current) {
      const s = panStart.current;
      const dx = scales.sx.invert(s.px) - scales.sx.invert(p.px);
      const dy = scales.sy.invert(s.py) - scales.sy.invert(p.py);
      setUserView({ x: [s.view.x[0] + dx, s.view.x[1] + dx], y: [s.view.y[0] + dy, s.view.y[1] + dy] });
      return;
    }
    if (drag) {
      setDrag({ ...drag, x1: Math.max(0, Math.min(layout.plotW, p.px)), y1: Math.max(0, Math.min(layout.plotH, p.py)) });
      return;
    }
    if (!inPlot(p) || compact) {
      setHover(null);
      return;
    }
    // hover: nearest sample of each visible line series / nearest marker
    const xv = scales.sx.invert(p.px);
    const lines: { name: string; color: string; value: string }[] = [];
    let best: { d: number; name: string; color: string; value: string } | null = null;
    for (const s of spec.series) {
      if (hidden.has(legendKey(s))) continue;
      if (s.kind === 'line' && s.hover !== false) {
        const n = s.x.length;
        if (!n) continue;
        let i = lowerBound(s.x, xv);
        if (i >= n) i = n - 1;
        if (i > 0 && Math.abs(s.x[i - 1] - xv) < Math.abs(s.x[i] - xv)) i--;
        if (Math.abs(scales.sx(s.x[i]) - p.px) > 30) continue;
        if (lines.length < 10) lines.push({ name: s.name, color: s.color, value: fmtVal(s.y[i]) });
      } else if (s.kind === 'scatter' || s.kind === 'errorbar' || s.kind === 'bar' || s.kind === 'box') {
        const ys = s.kind === 'box' ? s.med : s.y;
        s.x.forEach((x, i) => {
          const d = Math.hypot(scales.sx(x) - p.px, scales.sy(ys[i]) - p.py);
          if (d < 28 && (!best || d < best.d)) {
            const lbl = 'labels' in s && s.labels ? s.labels[i] : '';
            const extra = s.kind === 'errorbar' ? ` ± ${fmtVal(s.err[i])}` : s.kind === 'box' ? ` (median; IQR ${fmtVal(s.q1[i])}–${fmtVal(s.q3[i])})` : '';
            best = { d, name: `${s.name}${lbl ? ` · ${lbl}` : ''}`, color: s.color, value: `x=${fmtVal(x)}, y=${fmtVal(ys[i])}${extra}` };
          }
        });
      }
    }
    const b = best as { d: number; name: string; color: string; value: string } | null;
    if (b) lines.unshift({ name: b.name, color: b.color, value: b.value });
    setHover(lines.length ? { px: p.px, py: p.py, lines, xLabel: `${spec.xLabel}: ${fmtVal(xv)}` } : { px: p.px, py: p.py, lines: [], xLabel: `${spec.xLabel}: ${fmtVal(xv)}` });
  };
  const onMouseUp = () => {
    if (panStart.current) {
      panStart.current = null;
      return;
    }
    if (!drag) return;
    const { x0, x1, y0, y1 } = drag;
    setDrag(null);
    const wpx = Math.abs(x1 - x0);
    const hpx = Math.abs(y1 - y0);
    const xa = scales.sx.invert(Math.min(x0, x1));
    const xb = scales.sx.invert(Math.max(x0, x1));
    if (mode === 'select') {
      if (wpx > 3 && onSelectRange) onSelectRange([xa, xb]);
      return;
    }
    if (wpx < 4 && hpx < 4) return;
    const ya = scales.sy.invert(Math.max(y0, y1));
    const yb = scales.sy.invert(Math.min(y0, y1));
    // mostly-horizontal drag → x-only zoom; mostly-vertical → y-only zoom
    if (hpx < 12) setUserView({ x: [xa, xb], y: view.y });
    else if (wpx < 12) setUserView({ x: view.x, y: [ya, yb] });
    else setUserView({ x: [xa, xb], y: [ya, yb] });
  };

  // ctrl/⌘ + wheel zoom (plain wheel keeps scrolling the page)
  useEffect(() => {
    const el = svgHost.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      const r = el.getBoundingClientRect();
      const px = e.clientX - r.left - layout.ml;
      const py = e.clientY - r.top - layout.mt;
      if (px < 0 || py < 0 || px > layout.plotW || py > layout.plotH) return;
      e.preventDefault();
      const k = e.deltaY > 0 ? 1.25 : 0.8;
      const cx = scales.sx.invert(px);
      const cy = scales.sy.invert(py);
      if (e.shiftKey) setUserView({ x: view.x, y: [cy - (cy - view.y[0]) * k, cy + (view.y[1] - cy) * k] });
      else setUserView({ x: [cx - (cx - view.x[0]) * k, cx + (view.x[1] - cx) * k], y: view.y });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [layout, scales, view]);

  const zoomBy = (k: number) => {
    const cx = (view.x[0] + view.x[1]) / 2;
    const cy = (view.y[0] + view.y[1]) / 2;
    setUserView({ x: [cx - ((view.x[1] - view.x[0]) / 2) * k, cx + ((view.x[1] - view.x[0]) / 2) * k], y: [cy - ((view.y[1] - view.y[0]) / 2) * k, cy + ((view.y[1] - view.y[0]) / 2) * k] });
  };
  const fitY = () => setUserView({ x: view.x, y: yExtent({ ...spec, yDomain: undefined }, hidden, view.x) });
  const reset = () => setUserView(null);

  const fileBase = safeName(exportName ?? spec.title ?? 'chart');
  const exportSize = { w: Math.max(width, 900), h: Math.max(height, 480) };
  const doSvg = () => downloadText(exportSvgString(specWithSelection, view, exportSize.w, exportSize.h, hidden), `${fileBase}.svg`, 'image/svg+xml;charset=utf-8');
  const doPng = async () => {
    setBusy(true);
    try {
      const svg = exportSvgString(specWithSelection, view, exportSize.w, exportSize.h, hidden);
      downloadBlob(await svgToPngBlob(svg, exportSize.w, exportSize.h, 3), `${fileBase}.png`);
    } finally {
      setBusy(false);
    }
  };

  const btn = (active: boolean) =>
    `px-2 py-0.5 text-[11px] border rounded-sm ${active ? 'bg-navy-800 text-white border-navy-800' : 'bg-white text-neutral-700 border-neutral-300 hover:border-navy-700 hover:text-navy-800'}`;

  return (
    <div className={`relative ${className ?? ''}`} ref={wrapRef}>
      {!compact && (
        <div className="flex flex-wrap items-center justify-end gap-1 mb-1 select-none" data-chart-toolbar>
          <button type="button" className={btn(mode === 'zoom')} onClick={() => setMode('zoom')} title="Drag to zoom (horizontal drag = time only). Ctrl/⌘ + wheel also zooms.">
            Zoom
          </button>
          <button type="button" className={btn(mode === 'pan')} onClick={() => setMode('pan')} title="Drag to pan">
            Pan
          </button>
          {onSelectRange && (
            <button type="button" className={btn(mode === 'select')} onClick={() => setMode('select')} title="Drag horizontally to select an analysis range">
              Select range
            </button>
          )}
          <span className="w-2" />
          <button type="button" className={btn(false)} onClick={() => zoomBy(0.7)} title="Zoom in">
            +
          </button>
          <button type="button" className={btn(false)} onClick={() => zoomBy(1.4)} title="Zoom out">
            −
          </button>
          <button type="button" className={btn(false)} onClick={fitY} title="Fit the vertical axis to the visible data">
            Fit Y
          </button>
          <button type="button" className={btn(false)} onClick={reset} title="Reset axes (or double-click the plot)">
            Reset
          </button>
          <span className="w-2" />
          <button type="button" className={btn(false)} onClick={doPng} disabled={busy} title="Download PNG (white background, 3× resolution, axes, units and legend)">
            PNG
          </button>
          <button type="button" className={btn(false)} onClick={doSvg} title="Download SVG (vector)">
            SVG
          </button>
        </div>
      )}
      <div className="relative" style={{ height }}>
      <div
        ref={svgHost}
        className={`absolute inset-0 ${mode === 'pan' ? 'cursor-grab' : 'cursor-crosshair'}`}
        onMouseDown={compact ? undefined : onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={compact ? undefined : onMouseUp}
        onMouseLeave={() => {
          setHover(null);
          if (drag) onMouseUp();
          panStart.current = null;
        }}
        onDoubleClick={compact ? undefined : reset}
        onClick={onClick}
        role="img"
        aria-label={spec.title ?? `${spec.yLabel} vs ${spec.xLabel}`}
      />
      {drag && (
        <div
          className={`absolute pointer-events-none border ${mode === 'select' ? 'bg-amber-500/15 border-amber-600' : 'bg-navy-700/10 border-navy-700'}`}
          style={{
            left: layout.ml + Math.min(drag.x0, drag.x1),
            top: layout.mt + (mode === 'select' ? 0 : Math.min(drag.y0, drag.y1)),
            width: Math.abs(drag.x1 - drag.x0),
            height: mode === 'select' ? layout.plotH : Math.abs(drag.y1 - drag.y0),
          }}
        />
      )}
      {hover && !drag && (
        <>
          <div className="absolute pointer-events-none border-l border-neutral-400" style={{ left: layout.ml + hover.px, top: layout.mt, height: layout.plotH }} />
          <div
            className="absolute z-10 pointer-events-none bg-white border border-neutral-300 px-2 py-1 text-[11px] leading-4 text-neutral-900 max-w-xs"
            style={{ left: Math.min(layout.ml + hover.px + 12, width - 220), top: layout.mt + Math.max(0, hover.py - 10) }}
          >
            <div className="text-neutral-500">{hover.xLabel}</div>
            {hover.lines.map((l, i) => (
              <div key={i} className="flex items-center gap-1.5">
                <span className="inline-block w-2.5 h-0.5" style={{ background: l.color }} />
                <span className="truncate">{l.name}</span>
                <span className="ml-auto font-mono tabular-nums pl-2">{l.value}</span>
              </div>
            ))}
          </div>
        </>
      )}
      </div>
    </div>
  );
}
