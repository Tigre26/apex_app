import { useMemo, useState } from 'react';
import { duration, n0 } from '../lib/format';
import type { Activity } from '../lib/types';

type Period = 'week' | 'month' | 'year';
type Metric = 'km' | 'elev';

interface Bucket {
  key: string;
  label: string;
  /** Etichetta lunga per il riepilogo. */
  title: string;
  km: number;
  elev: number;
  rides: number;
  time: number;
}

const MONTHS = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const MONTHS_LONG = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const COUNT: Record<Period, number> = { week: 12, month: 12, year: 0 };

/** Data "da calendario" dell'uscita, nell'ora del posto in cui è stata fatta (come la vede l'utente). */
function localDate(a: Activity): Date {
  if (a.tzOffset == null) return new Date(a.startTime * 1000);
  const d = new Date((a.startTime + a.tzOffset) * 1000);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}
const monday = (d: Date) => {
  const m = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  m.setDate(m.getDate() - ((m.getDay() + 6) % 7));
  return m;
};
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function keyOf(d: Date, p: Period): string {
  if (p === 'year') return String(d.getFullYear());
  if (p === 'month') return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  return ymd(monday(d));
}

/** Gli ultimi periodi (fino a oggi), anche quelli senza uscite. */
function emptyBuckets(p: Period, firstYear: number): Bucket[] {
  const now = new Date();
  const out: Bucket[] = [];
  const add = (key: string, label: string, title: string) => out.push({ key, label, title, km: 0, elev: 0, rides: 0, time: 0 });
  if (p === 'year') {
    for (let y = firstYear; y <= now.getFullYear(); y++) add(String(y), String(y), `Anno ${y}`);
  } else if (p === 'month') {
    for (let i = COUNT.month - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      add(keyOf(d, 'month'), MONTHS[d.getMonth()], `${MONTHS_LONG[d.getMonth()]} ${d.getFullYear()}`);
    }
  } else {
    const m0 = monday(now);
    for (let i = COUNT.week - 1; i >= 0; i--) {
      const d = new Date(m0.getFullYear(), m0.getMonth(), m0.getDate() - 7 * i);
      const end = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 6);
      add(
        ymd(d),
        `${d.getDate()}/${d.getMonth() + 1}`,
        `Settimana dal ${d.getDate()} ${MONTHS[d.getMonth()]} al ${end.getDate()} ${MONTHS[end.getMonth()]}`,
      );
    }
  }
  return out;
}

/** Km e dislivello per settimana, mese e anno, con grafico a barre. */
export function VolumeSection({ acts }: { acts: Activity[] }) {
  const [period, setPeriod] = useState<Period>('week');
  const [metric, setMetric] = useState<Metric>('km');
  const [sel, setSel] = useState<string | null>(null);

  const rides = useMemo(() => acts.filter((a) => a.sport === 'cycling'), [acts]);
  const buckets = useMemo(() => {
    const firstYear = rides.reduce((y, a) => Math.min(y, localDate(a).getFullYear()), new Date().getFullYear());
    const list = emptyBuckets(period, firstYear);
    const byKey = new Map(list.map((b) => [b.key, b]));
    for (const a of rides) {
      const b = byKey.get(keyOf(localDate(a), period));
      if (!b) continue;
      b.km += (a.distance || 0) / 1000;
      b.elev += a.elevGain || 0;
      b.rides++;
      b.time += a.movingTime || 0;
    }
    return list;
  }, [rides, period]);

  if (!rides.length) return null;
  const current = buckets.find((b) => b.key === sel) ?? buckets[buckets.length - 1];
  const val = (b: Bucket) => (metric === 'km' ? b.km : b.elev);
  const max = Math.max(1, ...buckets.map(val));
  const avg = buckets.length > 1 ? buckets.slice(0, -1).reduce((s, b) => s + val(b), 0) / (buckets.length - 1) : 0;
  const unit = metric === 'km' ? 'km' : 'm';
  const fmtV = (v: number) => (metric === 'km' && v < 100 ? v.toFixed(1).replace('.', ',') : n0(v));

  // grafico
  const W = 640;
  const H = 180;
  const top = 18;
  const bottom = 22;
  const n = buckets.length;
  const slot = W / n;
  const bw = Math.min(46, slot * 0.68);
  const y = (v: number) => top + (H - top - bottom) * (1 - v / max);

  return (
    <section className="act-section volume">
      <div className="act-section-head">
        <h2>Km e dislivello</h2>
      </div>
      <div className="volume-controls">
        <div className="seg" role="group" aria-label="Periodo">
          {(
            [
              ['week', 'Settimane'],
              ['month', 'Mesi'],
              ['year', 'Anni'],
            ] as [Period, string][]
          ).map(([p, l]) => (
            <button
              key={p}
              className={period === p ? 'on' : ''}
              onClick={() => {
                setPeriod(p);
                setSel(null);
              }}
            >
              {l}
            </button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="Dato">
          <button className={metric === 'km' ? 'on' : ''} onClick={() => setMetric('km')}>
            Km
          </button>
          <button className={metric === 'elev' ? 'on' : ''} onClick={() => setMetric('elev')}>
            Dislivello
          </button>
        </div>
      </div>

      <div className="volume-summary">
        <div className="volume-title">{current.title}</div>
        <div className="stat-grid">
          <div className="stat">
            <div className="stat-l">Distanza</div>
            <div className="stat-v">
              {n0(current.km)}
              <small> km</small>
            </div>
          </div>
          <div className="stat">
            <div className="stat-l">Dislivello</div>
            <div className="stat-v">
              {n0(current.elev)}
              <small> m</small>
            </div>
          </div>
          <div className="stat">
            <div className="stat-l">Uscite</div>
            <div className="stat-v">{current.rides}</div>
          </div>
          <div className="stat">
            <div className="stat-l">Tempo in movimento</div>
            <div className="stat-v">{current.time ? duration(current.time) : '0'}</div>
          </div>
        </div>
      </div>

      <svg className="volume-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${metric === 'km' ? 'Km' : 'Dislivello'} per periodo`}>
        {avg > 0 && (
          <g>
            <line x1={0} x2={W} y1={y(avg)} y2={y(avg)} className="volume-avg" />
            <text x={W - 2} y={y(avg) - 4} textAnchor="end" className="volume-avg-l">
              media {fmtV(avg)} {unit}
            </text>
          </g>
        )}
        {buckets.map((b, i) => {
          const v = val(b);
          const x = i * slot + (slot - bw) / 2;
          const on = b.key === current.key;
          return (
            <g key={b.key} onClick={() => setSel(b.key)} className={'volume-bar' + (on ? ' on' : '')}>
              <rect x={i * slot} y={0} width={slot} height={H} fill="transparent" />
              {v > 0 && <rect x={x} y={y(v)} width={bw} height={Math.max(1.5, H - bottom - y(v))} rx={3} />}
              {on && v > 0 && (
                <text x={x + bw / 2} y={y(v) - 4} textAnchor="middle" className="volume-val">
                  {fmtV(v)}
                </text>
              )}
              <text x={i * slot + slot / 2} y={H - 6} textAnchor="middle" className="volume-x">
                {b.label}
              </text>
            </g>
          );
        })}
      </svg>
      <p className="muted section-hint">
        Tutte le uscite in bici, rulli compresi. Tocca una barra per vederne i dati; la linea è la media dei periodi precedenti.
      </p>
    </section>
  );
}
