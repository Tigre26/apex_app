import { PALETTE } from '../lib/theme';
import type { ZoneBand } from '../lib/zones';
import { useEffect, useMemo, useRef, useState } from 'react';

export interface ChartSeries {
  key: string;
  label: string;
  unit: string;
  color: string;
  /** Stesso numero di campioni di x. */
  values: Float64Array;
  fmt: (v: number) => string;
  /** Forma da disegnare, se diversa dal valore mostrato (es. la quota sotto il valore della pendenza). */
  shape?: Float64Array;
  /** Area piena (es. altimetria). */
  fill?: boolean;
  /** Linea tratteggiata della media. */
  avg?: number;
  /** Asse y da zero. */
  zero?: boolean;
  /** Fasce colorate delle zone (cardio o potenza), con la linea di inizio di ogni zona. */
  zones?: ZoneBand[];
  /** Profilo di sfondo in grigio, con la sua scala (es. la quota dietro la FC). */
  backdrop?: Float64Array;
}

interface Props {
  /** Distanza (m) o tempo (s) cumulativi. */
  x: Float64Array;
  xFmt: (v: number) => string;
  from?: number;
  to?: number;
  series: ChartSeries[];
  panelHeight?: number;
  /** Indice sotto il cursore (null quando si esce). */
  onScrub?: (i: number | null) => void;
}

const GUTTER = 64;
const AXIS = 46;

/** Grafico a pannelli in stile Strava: si scorre trascinando il cursore col dito o col mouse. */
export function ScrubChart({ x, xFmt, from = 0, to = x.length - 1, series, panelHeight = 96, onScrub }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  // Il cursore parte tutto a sinistra: lì si vedono le medie.
  const [cur, setCur] = useState(from);
  const dragging = useRef(false);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  useEffect(() => setCur(from), [from, to]);
  const atStart = cur <= from;

  const W = Math.max(0, width - GUTTER - 18);
  const x0 = x[from];
  const x1 = x[to] > x0 ? x[to] : x0 + 1;
  const px = (v: number) => GUTTER + ((v - x0) / (x1 - x0)) * W;

  const panels = useMemo(() => {
    if (W <= 0) return [];
    const cols = Math.max(2, Math.round(W / 1.5));
    // una media per colonna di pixel
    const columns = (dv: Float64Array, cols: number) => {
      const pts: [number, number][] = [];
      let i = from;
      for (let c = 0; c < cols; c++) {
        const edge = x0 + ((c + 1) / cols) * (x1 - x0);
        let sum = 0;
        let n = 0;
        let xs = 0;
        while (i <= to && (x[i] <= edge || c === cols - 1)) {
          if (Number.isFinite(dv[i])) {
            sum += dv[i];
            n++;
            xs += x[i];
          }
          i++;
        }
        if (n) pts.push([xs / n, sum / n]);
      }
      return pts;
    };
    return series.map((s) => {
      const dv = s.shape ?? s.values;
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = from; i <= to; i++) {
        const v = dv[i];
        if (Number.isFinite(v)) {
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
      if (!Number.isFinite(lo)) return { s, d: '', lo: 0, hi: 1 };
      if (s.zero) lo = Math.min(0, lo);
      const pad = (hi - lo || 1) * 0.08;
      lo = s.zero ? lo : lo - pad;
      hi += pad;
      const pts = columns(dv, cols);
      // profilo di sfondo: scala propria, occupa i due terzi bassi del pannello
      let back: { pts: [number, number][]; lo: number; hi: number } | undefined;
      if (s.backdrop) {
        let blo = Infinity;
        let bhi = -Infinity;
        for (let i = from; i <= to; i++) {
          const v = s.backdrop[i];
          if (Number.isFinite(v)) {
            if (v < blo) blo = v;
            if (v > bhi) bhi = v;
          }
        }
        if (Number.isFinite(blo)) back = { pts: columns(s.backdrop, cols), lo: blo, hi: bhi };
      }
      return { s, pts, lo, hi, back };
    });
  }, [series, from, to, W, x, x0, x1]);

  const total = series.length * panelHeight;
  const height = total + AXIS;

  function pick(clientX: number) {
    const el = wrapRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (clientX - r.left - GUTTER) / W));
    const target = x0 + f * (x1 - x0);
    let lo = from;
    let hi = to;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (x[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    setCur(lo);
    onScrub?.(lo);
  }

  const cx = px(x[cur]);
  // l'etichetta della distanza segue il cursore, a destra del pallino (a sinistra se non c'è spazio)
  const labelX = cx + 62 <= width - 4 ? cx + 62 : cx - 62;

  return (
    <div
      ref={wrapRef}
      className="scrub-chart"
      style={{ height }}
      onPointerDown={(e) => {
        dragging.current = true;
        (e.target as Element).setPointerCapture?.(e.pointerId);
        pick(e.clientX);
      }}
      onPointerMove={(e) => {
        if (dragging.current || e.pointerType === 'mouse') pick(e.clientX);
      }}
      onPointerUp={() => (dragging.current = false)}
      onPointerCancel={() => (dragging.current = false)}
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse') {
          setCur(from);
          onScrub?.(null);
        }
      }}
    >
      {width > 0 && (
        <svg width={width} height={height}>
          {panels.map((p, k) => {
            const top = k * panelHeight;
            const pts = 'pts' in p ? p.pts ?? [] : [];
            const y = (v: number) => top + 6 + (1 - (v - p.lo) / (p.hi - p.lo || 1)) * (panelHeight - 12);
            const line = pts.map(([xv, v], i) => `${i ? 'L' : 'M'}${px(xv).toFixed(1)},${y(v).toFixed(1)}`).join('');
            const area =
              p.s.fill && pts.length
                ? `${line}L${px(pts[pts.length - 1][0]).toFixed(1)},${top + panelHeight}L${px(pts[0][0]).toFixed(1)},${top + panelHeight}Z`
                : '';
            const hasAvg = p.s.avg != null && Number.isFinite(p.s.avg);
            const showAvg = atStart && hasAvg;
            const v = showAvg ? p.s.avg! : p.s.values[cur];
            // altezza del pallino: sulla forma disegnata, se c'è
            const dotV = p.s.shape ? p.s.shape[cur] : v;
            const mid = top + panelHeight / 2;
            return (
              <g key={p.s.key}>
                {k > 0 && <line x1={0} x2={width} y1={top} y2={top} className="sc-sep" />}
                {'back' in p && p.back && p.back.pts.length > 1 && (() => {
                  const b = p.back;
                  const by = (v: number) => top + panelHeight - ((v - b.lo) / (b.hi - b.lo || 1)) * panelHeight * 0.66;
                  const l = b.pts.map(([xv, v], i) => `${i ? 'L' : 'M'}${px(xv).toFixed(1)},${by(v).toFixed(1)}`).join('');
                  const d = `${l}L${px(b.pts[b.pts.length - 1][0]).toFixed(1)},${top + panelHeight}L${px(b.pts[0][0]).toFixed(1)},${top + panelHeight}Z`;
                  return <path d={d} className="sc-backdrop" />;
                })()}
                {p.s.zones?.map((z) => {
                  // parte della zona che cade nella scala del grafico
                  const a = Math.max(z.from, p.lo);
                  const b = Math.min(z.to, p.hi);
                  if (!(b > a)) return null;
                  const yb = y(b);
                  const ya = y(a);
                  const lineIn = z.from > p.lo && z.from < p.hi;
                  return (
                    <g key={z.k}>
                      <rect x={GUTTER} y={yb} width={W} height={ya - yb} fill={z.color} fillOpacity={0.09} />
                      {lineIn && <line x1={GUTTER} x2={GUTTER + W} y1={ya} y2={ya} stroke={z.color} strokeOpacity={0.75} strokeWidth={1} />}
                      {ya - yb >= 11 && (
                        <text x={GUTTER + W - 3} y={(ya + yb) / 2 + 3.5} textAnchor="end" className="sc-zone" fill={z.color}>
                          {z.k}
                        </text>
                      )}
                    </g>
                  );
                })}
                {area &&<path d={area} fill={p.s.color} fillOpacity={0.35} />}
                <path d={line} fill="none" stroke={p.s.color} strokeWidth={p.s.fill ? 1.5 : 1.6} strokeLinejoin="round" />
                {!p.s.shape && p.s.avg != null && Number.isFinite(p.s.avg) && (
                  <line x1={GUTTER} x2={GUTTER + W} y1={y(p.s.avg)} y2={y(p.s.avg)} stroke={p.s.color} strokeDasharray="4 4" strokeOpacity={0.8} />
                )}
                {Number.isFinite(dotV) && <circle cx={cx} cy={y(dotV)} r={4.5} fill={p.s.color} stroke="#000" strokeWidth={1} />}
                <text x={8} y={mid + 2} className="sc-val">
                  {Number.isFinite(v) ? p.s.fmt(v) : '–'}
                </text>
                <text x={8} y={mid + 16} className="sc-unit">
                  {showAvg ? `${p.s.unit} media` : p.s.unit}
                </text>
                {series.length > 1 && (
                <text x={8} y={mid - 14} className="sc-name" fill={p.s.color}>
                  {p.s.label}
                </text>
                )}
              </g>
            );
          })}
          <line x1={cx} x2={cx} y1={0} y2={total} className="sc-cursor" />
          <line x1={GUTTER} x2={GUTTER + W} y1={total + AXIS / 2} y2={total + AXIS / 2} className="sc-axis" />
          <rect x={labelX - 42} y={total + AXIS / 2 - 11} width={84} height={22} rx={4} className="sc-xlabel-bg" />
          <text x={labelX} y={total + AXIS / 2 + 5} textAnchor="middle" className="sc-xlabel">
            {atStart && series.some((s) => s.avg != null && Number.isFinite(s.avg)) ? 'Medie' : xFmt(x[cur] - x0)}
          </text>
          <g transform={`translate(${cx},${total + AXIS / 2})`}>
            <circle r={14} className="sc-handle" />
            <path d="M-4,-5V5M0,-5V5M4,-5V5" stroke="#fff" strokeWidth={1.4} />
          </g>
        </svg>
      )}
    </div>
  );
}

/** Colori delle serie: dal tema (personalizzabili nelle impostazioni). */
export const CHART_COLORS = {
  get pow() { return PALETTE.pow; },
  get hr() { return PALETTE.hr; },
  get spd() { return PALETTE.spd; },
  get alt() { return PALETTE.alt; },
  get grade() { return PALETTE.alt; },
  get cad() { return PALETTE.cad; },
  get temp() { return PALETTE.temp; },
};
