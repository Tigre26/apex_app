import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { VolumeSection } from '../components/Volume';
import { useUser } from '../auth';
import { allActivities } from '../lib/db';
import { needsPowerBackfill, runPowerBackfill, watchBackfill, type BackfillProgress } from '../lib/powerBackfill';
import type { Activity } from '../lib/types';
import { useSettings } from '../settings';
import { n0, n1, n2 } from '../lib/format';
import { PowerCurve } from '../components/PowerCurve';
import { bestCurve, isBike, periodSets, PERIODS, type PeriodKey } from '../lib/power';

const shortDay = (sec: number) => new Date(sec * 1000).toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: '2-digit' });

/** Durate del grafico (s), in senso orario partendo dall'alto. */
const AXES: { d: number; l: string }[] = [
  { d: 15, l: '15s' },
  { d: 30, l: '30s' },
  { d: 60, l: '1m' },
  { d: 120, l: '2m' },
  { d: 180, l: '3m' },
  { d: 300, l: '5m' },
  { d: 600, l: '10m' },
  { d: 900, l: '15m' },
  { d: 1200, l: '20m' },
  { d: 1800, l: '30m' },
  { d: 2700, l: '45m' },
  { d: 3600, l: '60m' },
];

/** Gruppi di durate sull'anello esterno (indici di AXES inclusi). */
const GROUPS = [
  { from: 0, to: 2, label: 'Sprint', color: '#2f7cf6' },
  { from: 3, to: 6, label: 'Fuori soglia', color: '#43a83a' },
  { from: 7, to: 11, label: 'Resistenza', color: '#f07a35' },
];

/**
 * Profilo di riferimento: potenza tipica a ogni durata in rapporto all'FTP.
 * Ogni asse è scalato su questo profilo, così la forma mostra i punti forti (sprint o fondo),
 * non solo che i watt calano con la durata.
 */
const REF: Record<number, number> = {
  15: 2.6, 30: 1.95, 60: 1.6, 120: 1.35, 180: 1.25, 300: 1.15, 600: 1.07, 900: 1.04, 1200: 1.03, 1800: 1.0, 2700: 0.97, 3600: 0.95,
};


interface Best {
  w: number;
  act: Activity;
}
type Bests = Partial<Record<number, Best>>;

function bestsOf(acts: Activity[]): Bests {
  const out: Bests = {};
  for (const a of acts) {
    const pc = a.powerCurve;
    if (!pc) continue;
    for (const { d } of AXES) {
      const w = pc[String(d)];
      if (w > 0 && (!out[d] || w > out[d]!.w)) out[d] = { w, act: a };
    }
  }
  return out;
}

/**
 * Potenza migliore di un'uscita a una durata. Le uscite importate prima che esistessero le durate da 8 e 16 minuti
 * non le hanno: le stimo dalle durate vicine (interpolazione sul logaritmo del tempo).
 */
function curveAt(pc: Record<string, number>, d: number): { w: number; est: boolean } | null {
  const exact = pc[String(d)];
  if (exact > 0) return { w: exact, est: false };
  let lo = 0;
  let hi = Infinity;
  for (const k of Object.keys(pc)) {
    const t = Number(k);
    if (!(pc[k] > 0)) continue;
    if (t < d && t > lo) lo = t;
    if (t > d && t < hi) hi = t;
  }
  if (!lo || hi === Infinity) return null;
  const f = Math.log(d / lo) / Math.log(hi / lo);
  return { w: Math.round(pc[String(lo)] + (pc[String(hi)] - pc[String(lo)]) * f), est: true };
}

interface CpBest {
  w: number;
  act: Activity;
  est: boolean;
}
function bestAt(acts: Activity[], d: number): CpBest | null {
  let best: CpBest | null = null;
  for (const a of acts) {
    const v = a.powerCurve && curveAt(a.powerCurve, d);
    if (v && (!best || v.w > best.w)) best = { ...v, act: a };
  }
  return best;
}

/**
 * FTP dai migliori 8 e 16 minuti, in modo prudente: la più bassa fra
 *  - 90% del CP8 (come nel test da 8 minuti),
 *  - 93% del CP16 (fra il 90% degli 8 minuti e il 95% dei 20),
 *  - potenza critica del modello a due punti: CP = (P16·960 − P8·480) / 480 = 2·P16 − P8.
 * Il modello da solo esagera quando il miglior 8 minuti non è uno sforzo massimo (8 e 16 quasi uguali):
 * in quel caso darebbe un'FTP pari al 16 minuti. Non scendo sotto l'85% del CP16.
 */
function ftpFrom(p8: number, p16: number) {
  const cpModel = 2 * p16 - p8;
  const ftp = Math.max(0.85 * p16, Math.min(0.9 * p8, 0.93 * p16, cpModel));
  const wPrime = Math.max(0, (p8 - ftp) * 480);
  return { ftp: Math.round(ftp), wPrime };
}


export function AnalysisPage() {
  const user = useUser();
  const [acts, setActs] = useState<Activity[] | null>(null);
  const [all, setAll] = useState<Activity[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [bf, setBf] = useState<BackfillProgress | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      allActivities(user.uid).then((l) => {
        if (alive) setAll(l);
        return l.filter((a) => a.hasPower && a.powerCurve && isBike(a));
      });
    load()
      .then((l) => {
        if (!alive) return;
        setActs(l);
        // uscite vecchie senza i valori esatti di 8 e 16 minuti: li ricalcolo in sottofondo
        if (l.some(needsPowerBackfill))
          runPowerBackfill(user.uid, l)
            .then(load)
            .then((l2) => alive && setActs(l2))
            .catch(() => {});
      })
      .catch((e: Error) => setError(e.message));
    const stop = watchBackfill(setBf);
    return () => {
      alive = false;
      stop();
    };
  }, [user.uid]);

  if (error) return <p className="error">{error}</p>;
  if (!acts) return <div className="spinner" />;
  return (
    <>
      {bf && (
        <div className="card backfill">
          <p>
            Ricalcolo i valori esatti di 8 e 16 minuti… {bf.done} di {bf.total}
          </p>
          <div className="progress">
            <div style={{ width: `${Math.round((bf.done / bf.total) * 100)}%` }} />
          </div>
          <p className="muted">Puoi usare l'app nel frattempo: alla fine la pagina si aggiorna da sola.</p>
        </div>
      )}
      <AnalysisView acts={acts} all={all} />
    </>
  );
}

/** Il contenuto della pagina, date le uscite con la potenza. */
export function AnalysisView({ acts, all }: { acts: Activity[]; all?: Activity[] }) {
  const { settings } = useSettings();
  const [shown, setShown] = useState<Record<PeriodKey, boolean>>({ all: true, weeks: true, year: true });

  const data = useMemo(() => {
    const sets = periodSets(acts);
    const bests = {
      all: bestsOf(sets.all),
      year: bestsOf(sets.year),
      weeks: bestsOf(sets.weeks),
    } as Record<PeriodKey, Bests>;
    const counts = { all: sets.all.length, year: sets.year.length, weeks: sets.weeks.length } as Record<PeriodKey, number>;
    const cp = (Object.keys(sets) as PeriodKey[]).reduce(
      (o, k) => {
        const p8 = bestAt(sets[k], 480);
        const p16 = bestAt(sets[k], 960);
        o[k] = { p8, p16, model: p8 && p16 ? ftpFrom(p8.w, p16.w) : null };
        return o;
      },
      {} as Record<PeriodKey, { p8: CpBest | null; p16: CpBest | null; model: ReturnType<typeof ftpFrom> | null }>,
    );
    const curves = PERIODS.map((p) => ({
      k: p.k,
      label: p.l,
      color: p.color,
      curve: bestCurve(sets[p.k]),
      main: p.k === 'all',
      dash: p.k === 'weeks' ? '6 4' : undefined,
    }));
    return { bests, counts, cp, curves };
  }, [acts]);

  if (acts.length === 0)
    return (
      <div className="analysis-page">
      {all?.length ? (
        <>
          <h1>Analisi</h1>
          <VolumeSection acts={all} />
        </>
      ) : null}
      <div className="empty-state">
        <h2>Nessuna uscita con la potenza</h2>
        <p className="muted">L'analisi della potenza usa le uscite in bici registrate con un misuratore di potenza.</p>
        <Link className="btn primary" to="/importa">
          Importa uscite
        </Link>
      </div>
      </div>
    );

  // FTP: quello delle impostazioni, altrimenti stimato dal miglior 20 minuti.
  const best20 = data.bests.all[1200]?.w;
  const ftp = settings.ftp || (best20 ? best20 * 0.95 : data.bests.all[600]?.w ?? 250);
  const weight = settings.weightKg;

  return (
    <div className="analysis-page">
      <h1>Analisi</h1>
      {all?.length ? <VolumeSection acts={all} /> : null}
      <section className="act-section">
        <div className="act-section-head">
          <h2>Profilo di potenza</h2>
        </div>
        <div className="pw-legend" role="group" aria-label="Periodi da mostrare">
          {PERIODS.map((p) => (
            <button
              key={p.k}
              className={'pw-chip' + (shown[p.k] ? ' on' : '')}
              aria-pressed={shown[p.k]}
              onClick={() => setShown({ ...shown, [p.k]: !shown[p.k] })}
              style={{ ['--c' as string]: p.color }}
            >
              <i />
              {p.l}
              <small>{data.counts[p.k]}</small>
            </button>
          ))}
        </div>
        <PowerRadar bests={data.bests} shown={shown} ftp={ftp} />
        <p className="muted section-hint">
          Ogni raggio è una durata. Più la forma è larga su un lato, più sei forte lì: in alto a destra gli sprint, in basso a destra gli
          sforzi da 2-10 minuti, a sinistra il fondo. Ogni asse è confrontato con un profilo tipico rispetto alla tua FTP (
          {n0(ftp)} W{settings.ftp ? '' : ', stimata dal miglior 20 minuti'}).
        </p>
      </section>

      <section className="act-section">
        <div className="act-section-head">
          <h2>Curva di potenza</h2>
        </div>
        <PowerCurve lines={data.curves} />
        <p className="muted section-hint">Per ogni durata, la migliore potenza media nel periodo. Tocca un valore in tabella per aprire l'uscita.</p>
      </section>

      <section className="act-section">
        <div className="act-section-head">
          <h2>FTP</h2>
        </div>
        <table className="pw-table ftp-table">
          <thead>
            <tr>
              <th />
              {PERIODS.map((p) => (
                <th key={p.k} style={{ color: p.color }}>
                  {p.l}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className="ftp-main">
              <td>FTP</td>
              {PERIODS.map((p) => {
                const m = data.cp[p.k].model;
                return <td key={p.k}>{m ? <b>{m.ftp} W</b> : <span className="muted">–</span>}</td>;
              })}
            </tr>
            {weight ? (
              <tr>
                <td>W/kg</td>
                {PERIODS.map((p) => {
                  const m = data.cp[p.k].model;
                  return <td key={p.k}>{m ? n2(m.ftp / weight) : <span className="muted">–</span>}</td>;
                })}
              </tr>
            ) : null}
            {(['p8', 'p16'] as const).map((key) => (
              <tr key={key}>
                <td>{key === 'p8' ? 'CP8' : 'CP16'}</td>
                {PERIODS.map((p) => {
                  const b = data.cp[p.k][key];
                  return (
                    <td key={p.k}>
                      {b ? (
                        <Link to={`/uscita/${b.act.id}`} title={b.act.name}>
                          <span>
                            {b.est ? '≈' : ''}
                            {b.w} W
                          </span>
                          <small>{shortDay(b.act.startTime)}</small>
                        </Link>
                      ) : (
                        <span className="muted">–</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr>
              <td>W'</td>
              {PERIODS.map((p) => {
                const m = data.cp[p.k].model;
                return <td key={p.k}>{m ? `${n1(m.wPrime / 1000)} kJ` : <span className="muted">–</span>}</td>;
              })}
            </tr>
          </tbody>
        </table>
        <p className="muted section-hint">
          CP8 e CP16 sono le migliori potenze medie su 8 e 16 minuti nel periodo. L'FTP è la stima più prudente fra 90% del
          CP8, 93% del CP16 e la potenza critica calcolata da entrambi (2 × CP16 − CP8); W' è la riserva di energia sopra la
          soglia. Il simbolo ≈ indica un valore stimato da
          uscite importate prima di questa funzione. Le stime sono affidabili solo se nel periodo hai fatto sforzi al massimo
          di 8 e 16 minuti. Tocca un valore per aprire l'uscita.
        </p>
      </section>

      <section className="act-section">
        <div className="act-section-head">
          <h2>Migliori potenze</h2>
        </div>
        <table className="pw-table">
          <thead>
            <tr>
              <th>Durata</th>
              {PERIODS.map((p) => (
                <th key={p.k} style={{ color: p.color }}>
                  {p.l}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {AXES.map(({ d, l }) => (
              <tr key={d}>
                <td className="pw-dur">{l}</td>
                {PERIODS.map((p) => {
                  const b = data.bests[p.k][d];
                  return (
                    <td key={p.k}>
                      {b ? (
                        <Link to={`/uscita/${b.act.id}`} title={b.act.name}>
                          <span><b>{b.w}</b> W</span>{weight ? <small>{n2(b.w / weight)} W/kg</small> : null}
                        </Link>
                      ) : (
                        <span className="muted">–</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted section-hint">Tocca un valore per aprire l'uscita in cui l'hai fatto.</p>
      </section>
    </div>
  );
}

const S = 400; // lato del disegno
const C = S / 2;
const R = 118; // raggio dell'area dei valori
const RING_IN = 128;
const RING_OUT = 150;
const LABEL = 172;

const ang = (k: number) => (k / AXES.length) * Math.PI * 2 - Math.PI / 2;
const pt = (k: number, r: number): [number, number] => [C + Math.cos(ang(k)) * r, C + Math.sin(ang(k)) * r];

function arc(r1: number, r2: number, a1: number, a2: number) {
  const p = (r: number, a: number) => `${(C + Math.cos(a) * r).toFixed(2)},${(C + Math.sin(a) * r).toFixed(2)}`;
  const large = a2 - a1 > Math.PI ? 1 : 0;
  return `M${p(r2, a1)}A${r2},${r2} 0 ${large} 1 ${p(r2, a2)}L${p(r1, a2)}A${r1},${r1} 0 ${large} 0 ${p(r1, a1)}Z`;
}

function PowerRadar({ bests, shown, ftp }: { bests: Record<PeriodKey, Bests>; shown: Record<PeriodKey, boolean>; ftp: number }) {
  const step = (Math.PI * 2) / AXES.length;
  // il profilo tipico cade al 75% del raggio; oltre il 133% si esce dal bordo
  const radius = (d: number, w: number) => Math.max(0.04, Math.min(1, (w / (REF[d] * ftp)) * 0.75)) * R;
  const vertices = (b: Bests) => AXES.map(({ d }, k) => pt(k, b[d]?.w ? radius(d, b[d]!.w) : R * 0.04));
  const poly = (b: Bests) =>
    vertices(b)
      .map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`)
      .join(' ');
  const has = (b: Bests) => AXES.some(({ d }) => b[d]);
  const color = (k: PeriodKey) => PERIODS.find((p) => p.k === k)!.color;
  // valore mostrato toccando un apice (solo 8 settimane e quest'anno: i migliori di sempre sono già fuori dal cerchio)
  const [tip, setTip] = useState<{ p: PeriodKey; k: number } | null>(null);
  useEffect(() => {
    if (tip && !shown[tip.p]) setTip(null);
  }, [shown, tip]);

  const lines: { p: PeriodKey; dash?: string }[] = [
    { p: 'year' },
    { p: 'weeks', dash: '6 4' },
  ];

  let tipEl = null;
  if (tip) {
    const b = bests[tip.p][AXES[tip.k].d];
    if (b) {
      const [x, y] = pt(tip.k, radius(AXES[tip.k].d, b.w));
      const label = PERIODS.find((p) => p.k === tip.p)!.l;
      const w = 118;
      const h = 40;
      const bx = Math.max(4, Math.min(S - w - 4, x - w / 2));
      const by = y - h - 12 < 4 ? y + 12 : y - h - 12;
      tipEl = (
        <g className="pw-tip" pointerEvents="none">
          <rect x={bx} y={by} width={w} height={h} rx={8} stroke={color(tip.p)} />
          <text x={bx + w / 2} y={by + 16} textAnchor="middle" className="pw-tip-l">
            {label} · {AXES[tip.k].l}
          </text>
          <text x={bx + w / 2} y={by + 33} textAnchor="middle" className="pw-tip-v">
            {b.w} W
          </text>
        </g>
      );
    }
  }

  return (
    <div className="pw-radar">
      <svg viewBox={`0 0 ${S} ${S}`} role="img" aria-label="Profilo di potenza" onClick={() => setTip(null)}>
        {/* anello dei gruppi */}
        {GROUPS.map((g) => (
          <path key={g.label} d={arc(RING_IN, RING_OUT, ang(g.from) - step / 2, ang(g.to) + step / 2)} fill={g.color} />
        ))}
        {/* griglia */}
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <circle key={f} cx={C} cy={C} r={R * f} className={'pw-grid' + (f === 0.75 ? ' ref' : '')} />
        ))}
        {AXES.map((_, k) => {
          const [x, y] = pt(k, RING_IN);
          return <line key={k} x1={C} y1={C} x2={x} y2={y} className="pw-grid" />;
        })}
        {/* dati */}
        {shown.all && has(bests.all) && (
          <polygon points={poly(bests.all)} fill={color('all')} fillOpacity={0.55} stroke={color('all')} strokeWidth={2} strokeLinejoin="round" />
        )}
        {lines.map(
          ({ p, dash }) =>
            shown[p] &&
            has(bests[p]) && (
              <polygon key={p} points={poly(bests[p])} fill="none" stroke={color(p)} strokeWidth={2.5} strokeDasharray={dash} strokeLinejoin="round" />
            ),
        )}
        {/* puntini sugli apici, toccabili */}
        {lines.map(
          ({ p }) =>
            shown[p] &&
            vertices(bests[p]).map(([x, y], k) =>
              bests[p][AXES[k].d] ? (
                <g
                  key={`${p}-${k}`}
                  className="pw-dot"
                  onClick={(e) => {
                    e.stopPropagation();
                    setTip(tip && tip.p === p && tip.k === k ? null : { p, k });
                  }}
                >
                  <circle cx={x} cy={y} r={13} fill="transparent" />
                  <circle
                    cx={x}
                    cy={y}
                    r={tip && tip.p === p && tip.k === k ? 5.5 : 3.5}
                    fill={color(p)}
                    style={{ stroke: 'var(--card)' }}
                    strokeWidth={1.5}
                  />
                </g>
              ) : null,
            ),
        )}
        {/* etichette: durata nell'anello, migliori di sempre fuori */}
        {AXES.map(({ d, l }, k) => {
          const [x, y] = pt(k, (RING_IN + RING_OUT) / 2);
          // sui lati l'etichetta parte dal bordo dell'anello (allineata a sinistra o a destra)
          const cos = Math.cos(ang(k));
          const anchor = cos > 0.3 ? 'start' : cos < -0.3 ? 'end' : 'middle';
          const [lx, ly] = pt(k, anchor === 'middle' ? LABEL : RING_OUT + 8);
          const w = bests.all[d]?.w;
          return (
            <g key={d}>
              <text x={x} y={y + 4} textAnchor="middle" className="pw-dur-label">
                {l}
              </text>
              <text x={lx} y={ly + 5} textAnchor={anchor} className="pw-w-label">
                {w ? `${w} W` : '–'}
              </text>
            </g>
          );
        })}
        {tipEl}
      </svg>
      <div className="pw-groups">
        {GROUPS.map((g) => (
          <span key={g.label}>
            <i style={{ background: g.color }} />
            {g.label}
          </span>
        ))}
      </div>
      <p className="muted pw-note">I numeri intorno al cerchio sono i tuoi migliori di sempre. Tocca un puntino per vedere il valore.</p>
    </div>
  );
}
