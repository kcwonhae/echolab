// Pure SVG renderer for all charts (D3 scales/ticks/formatting). The same function produces the on-screen
// chart and the exported SVG/PNG, so exports always contain title, axes with units and the legend.
//
// Performance: series keep full-resolution data. Only the *drawing* is decimated, per pixel column of the
// current viewport (min/max/first/last per column), which preserves every visible extreme. Analysis never
// uses decimated data.

import { scaleLinear, type ScaleLinear } from 'd3';
import { INK, INK_2, GRID } from '../../lib/colors';

type Num = ArrayLike<number>;

interface Base {
  id: string;
  name: string;
  color: string;
  legendGroup?: string; // series sharing a group toggle together and show one legend entry
  showInLegend?: boolean;
  legendLabel?: string; // legend text when it should differ from the per-series (hover) name
}
export interface LineSeries extends Base {
  kind: 'line';
  x: Num; // ascending
  y: Num;
  width?: number;
  opacity?: number;
  dash?: string;
  hover?: boolean;
}
export interface BandSeries extends Base {
  kind: 'band';
  x: Num;
  y0: Num;
  y1: Num;
  opacity?: number;
}
export interface ScatterSeries extends Base {
  kind: 'scatter';
  x: number[];
  y: number[];
  labels?: string[];
  size?: number;
  hollow?: boolean;
}
export interface ErrorBarSeries extends Base {
  kind: 'errorbar';
  x: number[];
  y: number[];
  err: number[];
  labels?: string[];
}
export interface BarSeries extends Base {
  kind: 'bar';
  x: number[];
  y: number[];
  width: number; // data units
  labels?: string[];
}
export interface BoxSeries extends Base {
  kind: 'box';
  x: number[];
  q1: number[];
  med: number[];
  q3: number[];
  lo: number[];
  hi: number[];
  width: number;
  labels?: string[];
}
export type Series = LineSeries | BandSeries | ScatterSeries | ErrorBarSeries | BarSeries | BoxSeries;

export interface Annotations {
  regions?: { x0: number; x1: number; label?: string; color?: string; opacity?: number }[];
  vlines?: { x: number; label?: string; color?: string; dash?: string }[];
  hlines?: { y: number; label?: string; color?: string; dash?: string }[];
  points?: { x: number; y: number; label?: string; color?: string }[];
}

export interface ChartSpec {
  title?: string;
  xLabel: string;
  yLabel: string;
  series: Series[];
  annotations?: Annotations;
  xDomain?: [number, number];
  yDomain?: [number, number];
  yIncludeZero?: boolean;
  legend?: boolean;
  xTickLabels?: Map<number, string>;
}

export interface View {
  x: [number, number];
  y: [number, number];
}

export interface LegendItem {
  key: string;
  name: string;
  color: string;
  dash: string;
  kind: Series['kind'];
  hollow?: boolean;
  x: number;
  y: number;
  w: number;
}

export interface Layout {
  width: number;
  height: number;
  ml: number;
  mr: number;
  mt: number;
  mb: number;
  plotW: number;
  plotH: number;
  legend: LegendItem[];
  titleH: number;
}

const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans KR', 'Apple SD Gothic Neo', sans-serif";
export const legendKey = (s: Series) => s.legendGroup ?? s.id;
const textW = (s: string, px = 12) => s.length * px * 0.58;

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function lowerBound(a: Num, v: number): number {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (a[m] < v) lo = m + 1;
    else hi = m;
  }
  return lo;
}

// ---------------------------------------------------------------- extents

function extend(e: [number, number], v: number) {
  if (Number.isFinite(v)) {
    if (v < e[0]) e[0] = v;
    if (v > e[1]) e[1] = v;
  }
}

export function xExtent(spec: ChartSpec, hidden: Set<string>): [number, number] {
  if (spec.xDomain) return spec.xDomain;
  const e: [number, number] = [Infinity, -Infinity];
  for (const s of spec.series) {
    if (hidden.has(legendKey(s))) continue;
    if (s.kind === 'line' || s.kind === 'band') {
      for (let i = 0; i < s.x.length; i++) extend(e, s.x[i]);
    } else {
      const w = s.kind === 'bar' || s.kind === 'box' ? s.width / 2 : 0;
      for (const x of s.x) {
        extend(e, x - w);
        extend(e, x + w);
      }
    }
  }
  for (const r of spec.annotations?.regions ?? []) {
    extend(e, r.x0);
    extend(e, r.x1);
  }
  if (!Number.isFinite(e[0])) return [0, 1];
  if (e[0] === e[1]) return [e[0] - 1, e[1] + 1];
  if (spec.series.some((s) => s.kind !== 'line' && s.kind !== 'band')) {
    const pad = (e[1] - e[0]) * 0.06;
    return [e[0] - pad, e[1] + pad];
  }
  return e;
}

export function yExtent(spec: ChartSpec, hidden: Set<string>, xr: [number, number]): [number, number] {
  if (spec.yDomain) return spec.yDomain;
  const e: [number, number] = [Infinity, -Infinity];
  for (const s of spec.series) {
    if (hidden.has(legendKey(s))) continue;
    if (s.kind === 'line' || s.kind === 'band') {
      const i0 = Math.max(0, lowerBound(s.x, xr[0]) - 1);
      const i1 = Math.min(s.x.length - 1, lowerBound(s.x, xr[1]));
      for (let i = i0; i <= i1; i++) {
        if (s.kind === 'line') extend(e, s.y[i]);
        else {
          extend(e, s.y0[i]);
          extend(e, s.y1[i]);
        }
      }
    } else if (s.kind === 'scatter') s.y.forEach((v) => extend(e, v));
    else if (s.kind === 'errorbar') s.y.forEach((v, i) => (extend(e, v - (Number.isFinite(s.err[i]) ? s.err[i] : 0)), extend(e, v + (Number.isFinite(s.err[i]) ? s.err[i] : 0))));
    else if (s.kind === 'bar') s.y.forEach((v) => (extend(e, v), extend(e, 0)));
    else if (s.kind === 'box') s.x.forEach((_, i) => (extend(e, s.lo[i]), extend(e, s.hi[i])));
  }
  for (const h of spec.annotations?.hlines ?? []) extend(e, h.y);
  for (const p of spec.annotations?.points ?? []) if (p.x >= xr[0] && p.x <= xr[1]) extend(e, p.y);
  if (spec.yIncludeZero) extend(e, 0);
  if (!Number.isFinite(e[0])) return [0, 1];
  if (e[0] === e[1]) return [e[0] - Math.abs(e[0] || 1) * 0.1, e[1] + Math.abs(e[1] || 1) * 0.1];
  const pad = (e[1] - e[0]) * 0.06;
  return [e[0] - pad, e[1] + pad];
}

// ---------------------------------------------------------------- layout

export function computeLayout(spec: ChartSpec, width: number, height: number, hidden: Set<string>): Layout {
  const titleH = spec.title ? 24 : 0;
  const items: LegendItem[] = [];
  const seen = new Set<string>();
  if (spec.legend !== false) {
    for (const s of spec.series) {
      const k = legendKey(s);
      if (seen.has(k) || s.showInLegend === false) continue;
      seen.add(k);
      const name = s.legendLabel ?? s.name;
      items.push({ key: k, name, color: s.color, dash: s.kind === 'line' ? (s.dash ?? '') : '', kind: s.kind, hollow: s.kind === 'scatter' && !!s.hollow, x: 0, y: 0, w: 26 + textW(name) + 14 });
    }
  }
  const ml = 64;
  const mr = 18;
  let lx = ml;
  let ly = titleH + 14;
  let rows = items.length ? 1 : 0;
  for (const it of items) {
    if (lx + it.w > width - mr && lx > ml) {
      lx = ml;
      ly += 18;
      rows++;
    }
    it.x = lx;
    it.y = ly;
    lx += it.w;
  }
  void hidden;
  const legendH = rows ? rows * 18 + 6 : 0;
  const mt = titleH + legendH + 10;
  const mb = 46;
  return { width, height, ml, mr, mt, mb, plotW: Math.max(40, width - ml - mr), plotH: Math.max(60, height - mt - mb), legend: items, titleH };
}

// ---------------------------------------------------------------- paths

const r1 = (v: number) => Math.round(v * 10) / 10;

function linePath(x: Num, y: Num, sx: ScaleLinear<number, number>, sy: ScaleLinear<number, number>, xr: [number, number], plotW: number): string {
  const n = x.length;
  if (!n) return '';
  const i0 = Math.max(0, lowerBound(x, xr[0]) - 1);
  const i1 = Math.min(n - 1, lowerBound(x, xr[1]));
  const parts: string[] = [];
  let pen = false;
  const emit = (i: number) => {
    const yv = y[i];
    if (!Number.isFinite(yv) || !Number.isFinite(x[i])) {
      pen = false;
      return;
    }
    parts.push(`${pen ? 'L' : 'M'}${r1(sx(x[i]))},${r1(sy(yv))}`);
    pen = true;
  };
  if (i1 - i0 + 1 <= plotW * 3) {
    for (let i = i0; i <= i1; i++) emit(i);
    return parts.join('');
  }
  // per-pixel-column min/max decimation (keeps every visible extreme)
  let col = Math.floor(sx(x[i0]));
  let first = -1;
  let last = -1;
  let mn = -1;
  let mx = -1;
  const flush = () => {
    if (first < 0) return;
    const idx = [...new Set([first, mn, mx, last])].sort((a, b) => a - b);
    for (const i of idx) emit(i);
  };
  for (let i = i0; i <= i1; i++) {
    const yv = y[i];
    if (!Number.isFinite(yv)) {
      flush();
      first = last = mn = mx = -1;
      pen = false;
      continue;
    }
    const c = Math.floor(sx(x[i]));
    if (c !== col) {
      flush();
      first = last = mn = mx = -1;
      col = c;
    }
    if (first < 0) first = mn = mx = i;
    if (yv < y[mn]) mn = i;
    if (yv > y[mx]) mx = i;
    last = i;
  }
  flush();
  return parts.join('');
}

function bandPath(s: BandSeries, sx: ScaleLinear<number, number>, sy: ScaleLinear<number, number>, xr: [number, number], plotW: number): string {
  const n = s.x.length;
  const i0 = Math.max(0, lowerBound(s.x, xr[0]) - 1);
  const i1 = Math.min(n - 1, lowerBound(s.x, xr[1]));
  const step = Math.max(1, Math.floor((i1 - i0 + 1) / (plotW * 2)));
  // split into finite runs
  const out: string[] = [];
  let run: number[] = [];
  const close = () => {
    if (run.length > 1) {
      const top = run.map((i, k) => `${k ? 'L' : 'M'}${r1(sx(s.x[i]))},${r1(sy(s.y1[i]))}`).join('');
      const bot = [...run].reverse().map((i) => `L${r1(sx(s.x[i]))},${r1(sy(s.y0[i]))}`).join('');
      out.push(`${top}${bot}Z`);
    }
    run = [];
  };
  for (let i = i0; i <= i1; i += step) {
    if (Number.isFinite(s.y0[i]) && Number.isFinite(s.y1[i])) run.push(i);
    else close();
  }
  close();
  return out.join('');
}

// ---------------------------------------------------------------- render

export interface RenderOptions {
  idPrefix: string;
  exportMode?: boolean;
}

export function makeScales(layout: Layout, view: View) {
  const sx = scaleLinear().domain(view.x).range([0, layout.plotW]);
  const sy = scaleLinear().domain(view.y).range([layout.plotH, 0]);
  return { sx, sy };
}

export function renderSvg(spec: ChartSpec, view: View, layout: Layout, hidden: Set<string>, opt: RenderOptions): string {
  const { width, height, ml, mt, plotW, plotH } = layout;
  const { sx, sy } = makeScales(layout, view);
  const clip = `${opt.idPrefix}-clip`;
  const o: string[] = [];
  o.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${esc(FONT)}" font-size="12">`);
  o.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff"/>`);
  o.push(`<defs><clipPath id="${clip}"><rect x="0" y="0" width="${plotW}" height="${plotH}"/></clipPath></defs>`);
  if (spec.title) o.push(`<text x="${ml}" y="17" font-size="14" font-weight="600" fill="${INK}">${esc(spec.title)}</text>`);

  // legend
  for (const it of layout.legend) {
    const off = hidden.has(it.key);
    const op = off ? 0.35 : 1;
    o.push(`<g data-legend="${esc(it.key)}" opacity="${op}" style="cursor:pointer">`);
    o.push(`<rect x="${it.x - 2}" y="${it.y - 10}" width="${it.w - 6}" height="16" fill="#ffffff" fill-opacity="0"/>`);
    if (it.kind === 'line') o.push(`<line x1="${it.x}" x2="${it.x + 20}" y1="${it.y - 2}" y2="${it.y - 2}" stroke="${it.color}" stroke-width="2.5"${it.dash ? ` stroke-dasharray="${it.dash}"` : ''}/>`);
    else if (it.kind === 'band') o.push(`<rect x="${it.x}" y="${it.y - 8}" width="20" height="12" fill="${it.color}" fill-opacity="0.25"/>`);
    else if (it.kind === 'bar' || it.kind === 'box') o.push(`<rect x="${it.x + 4}" y="${it.y - 9}" width="12" height="12" rx="2" fill="${it.color}"/>`);
    else if (it.kind === 'errorbar') o.push(`<line x1="${it.x + 10}" x2="${it.x + 10}" y1="${it.y - 10}" y2="${it.y + 4}" stroke="${it.color}" stroke-width="2"/><rect x="${it.x + 6}" y="${it.y - 7}" width="8" height="8" fill="${it.color}"/>`);
    else if (it.hollow) o.push(`<circle cx="${it.x + 10}" cy="${it.y - 3}" r="4" fill="#ffffff" stroke="${it.color}" stroke-width="1.5"/>`);
    else o.push(`<circle cx="${it.x + 10}" cy="${it.y - 3}" r="4.5" fill="${it.color}"/>`);
    o.push(`<text x="${it.x + 26}" y="${it.y + 2}" fill="${INK}"${off ? ' text-decoration="line-through"' : ''}>${esc(it.name)}</text></g>`);
  }

  o.push(`<g transform="translate(${ml},${mt})">`);
  // grid + axes
  const xt = sx.ticks(Math.max(2, Math.min(10, Math.floor(plotW / 90))));
  const yt = sy.ticks(Math.max(2, Math.min(8, Math.floor(plotH / 45))));
  const fx = sx.tickFormat(xt.length);
  const fy = sy.tickFormat(yt.length);
  for (const t of yt) o.push(`<line x1="0" x2="${plotW}" y1="${r1(sy(t))}" y2="${r1(sy(t))}" stroke="${GRID}" stroke-width="1"/>`);
  for (const t of xt) o.push(`<line x1="${r1(sx(t))}" x2="${r1(sx(t))}" y1="0" y2="${plotH}" stroke="${GRID}" stroke-width="1" stroke-opacity="0.6"/>`);
  if (view.y[0] < 0 && view.y[1] > 0) o.push(`<line x1="0" x2="${plotW}" y1="${r1(sy(0))}" y2="${r1(sy(0))}" stroke="#9ca3af" stroke-width="1"/>`);

  o.push(`<g clip-path="url(#${clip})">`);
  const ann = spec.annotations ?? {};
  for (const r of ann.regions ?? []) {
    const a = sx(Math.min(r.x0, r.x1));
    const b = sx(Math.max(r.x0, r.x1));
    o.push(`<rect x="${r1(a)}" y="0" width="${r1(Math.max(1, b - a))}" height="${plotH}" fill="${r.color ?? '#1b3a73'}" fill-opacity="${r.opacity ?? 0.08}"/>`);
  }
  for (const s of spec.series) {
    if (hidden.has(legendKey(s))) continue;
    switch (s.kind) {
      case 'band':
        o.push(`<path d="${bandPath(s, sx, sy, view.x, plotW)}" fill="${s.color}" fill-opacity="${s.opacity ?? 0.2}" stroke="none"/>`);
        break;
      case 'line':
        o.push(`<path d="${linePath(s.x, s.y, sx, sy, view.x, plotW)}" fill="none" stroke="${s.color}" stroke-width="${s.width ?? 1.5}" stroke-opacity="${s.opacity ?? 1}" stroke-linejoin="round"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/>`);
        break;
      case 'scatter':
        s.x.forEach((x, i) => {
          if (!Number.isFinite(x) || !Number.isFinite(s.y[i])) return;
          o.push(`<circle cx="${r1(sx(x))}" cy="${r1(sy(s.y[i]))}" r="${s.size ?? 4}" fill="${s.hollow ? '#ffffff' : s.color}" fill-opacity="${s.hollow ? 1 : 0.8}" stroke="${s.hollow ? s.color : '#ffffff'}" stroke-width="${s.hollow ? 1.5 : 1}"/>`);
        });
        break;
      case 'errorbar':
        s.x.forEach((x, i) => {
          const y = s.y[i];
          if (!Number.isFinite(x) || !Number.isFinite(y)) return;
          const e = Number.isFinite(s.err[i]) ? s.err[i] : 0;
          const X = r1(sx(x));
          o.push(`<line x1="${X}" x2="${X}" y1="${r1(sy(y - e))}" y2="${r1(sy(y + e))}" stroke="${s.color}" stroke-width="2"/>`);
          for (const yy of [y - e, y + e]) o.push(`<line x1="${X - 6}" x2="${X + 6}" y1="${r1(sy(yy))}" y2="${r1(sy(yy))}" stroke="${s.color}" stroke-width="2"/>`);
          o.push(`<rect x="${X - 5}" y="${r1(sy(y)) - 5}" width="10" height="10" fill="${s.color}" stroke="#ffffff" stroke-width="2"/>`);
        });
        break;
      case 'bar':
        s.x.forEach((x, i) => {
          const y = s.y[i];
          if (!Number.isFinite(y)) return;
          const a = sx(x - s.width / 2);
          const b = sx(x + s.width / 2);
          const top = Math.min(sy(y), sy(0));
          o.push(`<rect x="${r1(a + 1)}" y="${r1(top)}" width="${r1(Math.max(1, b - a - 2))}" height="${r1(Math.abs(sy(0) - sy(y)))}" rx="2" fill="${s.color}" fill-opacity="0.85"/>`);
        });
        break;
      case 'box':
        s.x.forEach((x, i) => {
          if (!Number.isFinite(s.med[i])) return;
          const a = sx(x - s.width / 2);
          const b = sx(x + s.width / 2);
          const X = r1(sx(x));
          o.push(`<line x1="${X}" x2="${X}" y1="${r1(sy(s.lo[i]))}" y2="${r1(sy(s.hi[i]))}" stroke="${s.color}" stroke-width="1.5"/>`);
          for (const v of [s.lo[i], s.hi[i]]) o.push(`<line x1="${r1(sx(x - s.width / 4))}" x2="${r1(sx(x + s.width / 4))}" y1="${r1(sy(v))}" y2="${r1(sy(v))}" stroke="${s.color}" stroke-width="1.5"/>`);
          o.push(`<rect x="${r1(a)}" y="${r1(sy(s.q3[i]))}" width="${r1(b - a)}" height="${r1(Math.max(1, sy(s.q1[i]) - sy(s.q3[i])))}" fill="${s.color}" fill-opacity="0.18" stroke="${s.color}" stroke-width="1.5"/>`);
          o.push(`<line x1="${r1(a)}" x2="${r1(b)}" y1="${r1(sy(s.med[i]))}" y2="${r1(sy(s.med[i]))}" stroke="${s.color}" stroke-width="2.5"/>`);
        });
        break;
    }
  }
  for (const v of ann.vlines ?? []) {
    const X = r1(sx(v.x));
    o.push(`<line x1="${X}" x2="${X}" y1="0" y2="${plotH}" stroke="${v.color ?? INK}" stroke-width="1.2"${v.dash !== '' ? ` stroke-dasharray="${v.dash ?? '4 3'}"` : ''}/>`);
  }
  for (const h of ann.hlines ?? []) {
    const Y = r1(sy(h.y));
    o.push(`<line x1="0" x2="${plotW}" y1="${Y}" y2="${Y}" stroke="${h.color ?? INK_2}" stroke-width="1.2"${h.dash !== '' ? ` stroke-dasharray="${h.dash ?? '5 4'}"` : ''}/>`);
  }
  for (const p of ann.points ?? []) {
    const X = r1(sx(p.x));
    const Y = r1(sy(p.y));
    o.push(`<path d="M${X},${Y - 6}L${X + 5},${Y}L${X},${Y + 6}L${X - 5},${Y}Z" fill="${p.color ?? INK}" stroke="#ffffff" stroke-width="1"/>`);
  }
  o.push('</g>'); // clip

  // labels of annotations (outside clip so they stay readable)
  let vlabelRow = 0;
  for (const v of ann.vlines ?? []) {
    if (!v.label) continue;
    const X = sx(v.x);
    if (X < 0 || X > plotW) continue;
    o.push(`<text x="${r1(X + 3)}" y="${11 + (vlabelRow++ % 3) * 12}" font-size="10.5" fill="${INK_2}" paint-order="stroke" stroke="#ffffff" stroke-width="3" stroke-linejoin="round">${esc(v.label)}</text>`);
  }
  for (const h of ann.hlines ?? []) {
    if (!h.label) continue;
    const Y = sy(h.y);
    if (Y < 0 || Y > plotH) continue;
    o.push(`<text x="${plotW - 4}" y="${r1(Y - 4)}" font-size="10.5" text-anchor="end" fill="${INK_2}" paint-order="stroke" stroke="#ffffff" stroke-width="3" stroke-linejoin="round">${esc(h.label)}</text>`);
  }
  for (const r of ann.regions ?? []) {
    if (!r.label) continue;
    const a = Math.max(0, sx(Math.min(r.x0, r.x1)));
    if (a > plotW - 10) continue;
    o.push(`<text x="${r1(a + 3)}" y="${plotH - 5}" font-size="10.5" fill="${r.color ?? '#1b3a73'}" paint-order="stroke" stroke="#ffffff" stroke-width="3" stroke-linejoin="round">${esc(r.label)}</text>`);
  }
  for (const p of ann.points ?? []) {
    if (!p.label) continue;
    const X = sx(p.x);
    const Y = sy(p.y);
    if (X < 0 || X > plotW || Y < 0 || Y > plotH) continue;
    o.push(`<text x="${r1(X + 7)}" y="${r1(Y - 6)}" font-size="10.5" fill="${INK}" paint-order="stroke" stroke="#ffffff" stroke-width="3" stroke-linejoin="round">${esc(p.label)}</text>`);
  }

  // axes
  o.push(`<line x1="0" x2="${plotW}" y1="${plotH}" y2="${plotH}" stroke="#6b7280"/><line x1="0" x2="0" y1="0" y2="${plotH}" stroke="#6b7280"/>`);
  for (const t of xt) {
    const X = r1(sx(t));
    const lbl = spec.xTickLabels?.get(t) ?? fx(t);
    o.push(`<line x1="${X}" x2="${X}" y1="${plotH}" y2="${plotH + 4}" stroke="#6b7280"/><text x="${X}" y="${plotH + 17}" text-anchor="middle" fill="${INK_2}" font-size="11">${esc(lbl)}</text>`);
  }
  for (const t of yt) {
    const Y = r1(sy(t));
    o.push(`<line x1="-4" x2="0" y1="${Y}" y2="${Y}" stroke="#6b7280"/><text x="-7" y="${Y + 4}" text-anchor="end" fill="${INK_2}" font-size="11">${esc(fy(t))}</text>`);
  }
  o.push(`<text x="${plotW / 2}" y="${plotH + 36}" text-anchor="middle" fill="${INK}" font-size="12">${esc(spec.xLabel)}</text>`);
  o.push(`<text transform="translate(${-50},${plotH / 2}) rotate(-90)" text-anchor="middle" fill="${INK}" font-size="12">${esc(spec.yLabel)}</text>`);
  o.push('</g></svg>');
  return o.join('');
}

// ---------------------------------------------------------------- export helpers

export function exportSvgString(spec: ChartSpec, view: View | null, width: number, height: number, hidden = new Set<string>()): string {
  const layout = computeLayout(spec, width, height, hidden);
  const xr = view?.x ?? xExtent(spec, hidden);
  const yr = view?.y ?? yExtent(spec, hidden, xr);
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + renderSvg(spec, { x: xr, y: yr }, layout, hidden, { idPrefix: `exp${Math.random().toString(36).slice(2, 8)}`, exportMode: true });
}

export async function svgToPngBlob(svg: string, width: number, height: number, scale = 3): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.width = width;
    img.height = height;
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}
