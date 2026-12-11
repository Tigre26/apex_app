import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import BackButton from '../components/BackButton';
import { useUser } from '../auth';
import {
  deleteSegment,
  getSegment,
  listEfforts,
  listSegments,
  renameSegment,
  startScan,
  needsFullScan,
  stopScan,
  watchScan,
  type Effort,
  type ScanProgress,
  type Segment,
} from '../lib/segments';
import { duration, km, kmh, n0, n1 } from '../lib/format';
import { StaticMap } from '../components/StaticMap';
import { SegmentMap } from '../components/SegmentMap';
import { CHART_COLORS, ScrubChart, type ChartSeries } from '../components/ScrubChart';
import { getActivity, loadStream } from '../lib/db';
import { derive, smoothTime, type Derived } from '../lib/metrics';
import type { Stream } from '../lib/stream';
import { matches, normalize } from '../lib/search';
import { HR_ZONES, POWER_ZONES, zoneBands } from '../lib/zones';
import { useSettings } from '../settings';

/** Ricerca nei segmenti: resta scritta tornando indietro da un segmento. */
let segQuery = '';

/** Elenco dei segmenti. */
export function SegmentsPage() {
  const user = useUser();
  const [segs, setSegs] = useState<Segment[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState(segQuery);
  useEffect(() => {
    segQuery = q;
  }, [q]);
  useEffect(() => {
    listSegments(user.uid)
      .then(setSegs)
      .catch((e: Error) => setError(e.message));
  }, [user.uid]);

  if (error) return <p className="error">{error}</p>;
  if (!segs) return <div className="spinner" />;
  if (segs.length === 0)
    return (
      <div className="empty-state">
        <h2>Nessun segmento</h2>
        <p className="muted">
          Apri un'uscita, seleziona un tratto sul grafico (trascinando, o con "Seleziona tratto" sul telefono) e premi
          <b> Crea segmento</b>. Apex lo cercherà in tutte le tue uscite.
        </p>
        <Link className="btn primary" to="/">
          Vai alle uscite
        </Link>
      </div>
    );

  const shown = q.trim() ? segs.filter((s) => matches(q, normalize(s.name))) : segs;

  return (
    <div className="feed">
      <h1>Segmenti</h1>
      <div className="feed-search">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" strokeWidth="2" />
          <path d="M15.5 15.5L21 21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Cerca un segmento per nome"
          aria-label="Cerca un segmento per nome"
          enterKeyHint="search"
        />
        {q && (
          <button className="feed-search-clear" onClick={() => setQ('')} aria-label="Cancella la ricerca">
            ×
          </button>
        )}
      </div>
      {q.trim() && (
        <p className="muted feed-found">
          {shown.length === 0 ? 'Nessun segmento trovato.' : shown.length === 1 ? '1 segmento trovato' : `${shown.length} segmenti trovati`}
        </p>
      )}
      <ul className="feed-list">
        {shown.map((s) => (
          <li key={s.id}>
            <Link to={`/segmento/${s.id}`} className="feed-card">
              <h2 className="feed-title">{s.name}</h2>
              <div className="feed-stats">
                <div>
                  <span>Distanza</span>
                  <b>{km(s.distance)} km</b>
                </div>
                <div>
                  <span>Pendenza</span>
                  <b>{n1(s.avgGrade)}%</b>
                </div>
                <div>
                  <span>Record</span>
                  <b>{s.bestTime ? duration(s.bestTime) : '–'}</b>
                </div>
                <div>
                  <span>Passaggi</span>
                  <b>{s.effortCount ?? 0}</b>
                </div>
              </div>
              <StaticMap preview={s.points} />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Dettaglio di un segmento con la classifica dei passaggi. */
export function SegmentPage() {
  const { id } = useParams<{ id: string }>();
  const user = useUser();
  const navigate = useNavigate();
  const [seg, setSeg] = useState<Segment | null>(null);
  const [efforts, setEfforts] = useState<Effort[] | null>(null);
  const [scan, setScan] = useState<ScanProgress | null>(null);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [sort, setSort] = useState<SortKey>('date');

  async function reload() {
    const s = await getSegment(user.uid, id!);
    if (!s) {
      setError('Segmento non trovato');
      return null;
    }
    setSeg(s);
    setEfforts(await listEfforts(user.uid, s.id, s.effortCount));
    return s;
  }

  /** Avvia la ricerca (continua in sottofondo anche uscendo dalla pagina) e ne segue l'avanzamento. */
  const unwatch = useRef<(() => void) | null>(null);
  function runScan(s: Segment, full = false) {
    const p = startScan(user.uid, s, full);
    follow(s);
    p.then(() => reload()).catch((e) => setError((e as Error).message));
  }
  /** Segue una ricerca già in corso (es. partita dopo un'importazione) e a fine ricerca ricarica la classifica. */
  function follow(s: Segment, reloadAtEnd = false) {
    unwatch.current?.();
    let lastFound = 0;
    unwatch.current = watchScan(s.id, (prog, running) => {
      setScan(prog);
      setScanning(running);
      // mostra i passaggi man mano che li trova
      if (prog && prog.found !== lastFound) {
        lastFound = prog.found;
        listEfforts(user.uid, s.id).then(setEfforts).catch(() => {});
      }
      if (!running && reloadAtEnd) reload().catch(() => {});
    });
  }

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const s = await reload();
        // La ricerca nelle uscite parte solo quando se ne importano di nuove (o se il segmento va aggiornato
        // al formato nuovo): aprire un segmento non rilegge niente. Se una ricerca è già in corso, la seguo.
        if (alive && s) {
          if (needsFullScan(s)) runScan(s);
          else follow(s, true);
        }
      } catch (e) {
        if (alive) setError((e as Error).message);
      }
    })();
    return () => {
      alive = false;
      unwatch.current?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.uid, id]);

  if (error)
    return (
      <div className="empty-state">
        <p className="error">{error}</p>
        <Link to="/segmenti">Torna ai segmenti</Link>
      </div>
    );
  if (!seg) return <div className="spinner" />;

  const best = efforts?.[0];

  const picked = efforts?.find((e) => e.id === pickedId) ?? best;
  const pickedRank = picked && efforts ? efforts.indexOf(picked) + 1 : 0;
  return (
    <div className="feed segment-page">
      <BackButton fallback="/segmenti" />
      <div className="activity-header">
        <div className="activity-header-main">
          <h1>{seg.name}</h1>
          <div className="activity-tags">
            <span>
              Creato da <Link to={`/uscita/${seg.fromActivity}`}>un'uscita</Link>
            </span>
          </div>
        </div>
        <div className="activity-header-actions">
          <button
            className="btn ghost small"
            onClick={async () => {
              const n = prompt('Nuovo nome', seg.name)?.trim();
              if (n) {
                await renameSegment(user.uid, seg.id, n);
                setSeg({ ...seg, name: n });
              }
            }}
          >
            Rinomina
          </button>
          <button
            className="btn ghost small danger"
            onClick={async () => {
              if (!confirm(`Eliminare il segmento "${seg.name}"? Le uscite restano.`)) return;
              stopScan(seg.id);
              await deleteSegment(user.uid, seg.id);
              navigate('/segmenti', { replace: true });
            }}
          >
            Elimina
          </button>
        </div>
      </div>

      {/* sul computer: mappa, dati e grafici a sinistra, passaggi a destra */}
      <div className="seg-cols">
      <div className="seg-col-a">
      <div className="card segment-map">
        <SegmentMap points={seg.points} />
      </div>

      <div className="stat-grid">
        <Stat l="Distanza" v={`${km(seg.distance)} km`} />
        <Stat l="Pendenza media" v={`${n1(seg.avgGrade)}%`} />
        <Stat l="Dislivello" v={`${n0(seg.elevGain)} m`} />
        <Stat l="Record" v={best ? duration(best.elapsed) : '–'} />
        <Stat l="Passaggi" v={String(efforts?.length ?? 0)} />
        {best?.avgPower ? <Stat l="Potenza nel record" v={`${best.avgPower} W`} /> : null}
      </div>

      {scanning && scan && (
        <div className="card">
          <p>
            Cerco il segmento nelle tue uscite… {scan.done} di {scan.total}
            {scan.found ? ` · ${scan.found} passaggi trovati` : ''}
          </p>
          <div className="progress">
            <div style={{ width: `${scan.total ? Math.round((scan.done / scan.total) * 100) : 100}%` }} />
          </div>
        </div>
      )}

      {picked && <EffortAnalysis seg={seg} effort={picked} rank={pickedRank} />}
      </div>

      <div className="seg-col-b">
      <section className="act-section">
        <div className="act-section-head">
          <h2>
            I miei passaggi{efforts && efforts.length > 0 && <span className="lb-count"> · {efforts.length}</span>}
          </h2>
          {!scanning && (
            <button className="btn ghost small" onClick={() => runScan(seg, true)}>
              Ricontrolla tutte le uscite
            </button>
          )}
        </div>
        {!efforts || efforts.length === 0 ? (
          <p className="muted">{scanning ? 'Ricerca in corso…' : 'Nessun passaggio trovato.'}</p>
        ) : (
          <>
            <ol className="leaderboard">
              <EffortRow e={efforts[0]} rank={1} on={efforts[0].id === picked?.id} sort={sort} onPick={setPickedId} />
            </ol>
            {efforts.length > 1 && (
              <>
                <div className="lb-sort">
                  <span className="muted">Ordina per</span>
                  <div className="seg">
                    {SORTS.map((o) => (
                      <button key={o.v} className={sort === o.v ? 'on' : ''} onClick={() => setSort(o.v)}>
                        {o.l}
                      </button>
                    ))}
                  </div>
                </div>
                <ol className="leaderboard">
                  {sortEfforts(efforts.slice(1), sort).map((e) => (
                    <EffortRow key={e.id} e={e} rank={efforts.indexOf(e) + 1} on={e.id === picked?.id} sort={sort} onPick={setPickedId} />
                  ))}
                </ol>
              </>
            )}
          </>
        )}
      </section>

      {!scanning && seg.misses && seg.misses.length > 0 && (
        <section className="act-section">
          <details className="misses">
            <summary>
              <h2>
                Uscite vicine non contate<span className="lb-count"> · {seg.misses.length}</span>
              </h2>
            </summary>
            <p className="muted section-hint">
              Uscite che passano vicino al segmento ma senza un passaggio riconosciuto, con il motivo. Se Strava conta un
              passaggio che qui manca, cercalo in questo elenco.
            </p>
            <ul className="miss-list">
              {[...seg.misses]
                .sort((a, b) => b.startTime - a.startTime)
                .map((m) => (
                  <li key={m.id}>
                    <Link to={`/uscita/${m.id}`}>
                      <span className="miss-head">
                        <b>{shortDate(m.startTime, m.tzOffset)}</b> <span className="muted">{m.name}</span>
                      </span>
                      <small>{m.why}</small>
                    </Link>
                  </li>
                ))}
            </ul>
          </details>
        </section>
      )}
      </div>
      </div>
    </div>
  );
}

type SortKey = 'time' | 'date' | 'power';
const SORTS: { v: SortKey; l: string }[] = [
  { v: 'time', l: 'Tempo' },
  { v: 'date', l: 'Data' },
  { v: 'power', l: 'Potenza media' },
];

/** I passaggi arrivano già ordinati per tempo; qui li riordino per data (più recente prima) o per potenza media. */
function sortEfforts(list: Effort[], sort: SortKey): Effort[] {
  if (sort === 'date') return [...list].sort((a, b) => b.startTime - a.startTime);
  if (sort === 'power') return [...list].sort((a, b) => (b.avgPower ?? -1) - (a.avgPower ?? -1) || a.elapsed - b.elapsed);
  return list;
}

export function EffortRow({ e, rank, on, sort, onPick }: { e: Effort; rank: number; on: boolean; sort: SortKey; onPick: (id: string) => void }) {
  // Potenza media del passaggio; vuota se il passaggio non ha il misuratore (o lo registra a zero).
  const pow = e.avgPower != null && e.avgPower > 0 ? e.avgPower : null;
  return (
    <li className={'lb-item' + (on ? ' on' : '')}>
      <button className="lb-row" onClick={() => onPick(e.id)} title="Mostra nel grafico">
        <span className={'rank' + (rank === 1 ? ' pr' : rank <= 3 ? ' top' : '')}>{rank === 1 ? 'PR' : `${rank}°`}</span>
        <span className="lb-info">
          <span className={'lb-date' + (sort === 'date' ? ' lb-hl' : '')}>{shortDate(e.startTime, e.tzOffset)}</span>
          <small>{kmh(e.avgSpeed)} km/h</small>
        </span>
        <span className={'lb-pow' + (sort === 'power' ? ' lb-hl' : '')}>
          {pow != null && (
            <>
              {pow}
              <small> W</small>
            </>
          )}
        </span>
        <b className="lb-time">{duration(e.elapsed)}</b>
      </button>
      <Link className="lb-open" to={`/uscita/${e.activityId}`} aria-label={`Apri l'uscita ${e.activityName}`}>
        ›
      </Link>
    </li>
  );
}

const shortDate = (sec: number, tz?: number) => {
  const d = new Date((sec + (tz ?? -new Date(sec * 1000).getTimezoneOffset() * 60)) * 1000);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
};

/** Grafico di un passaggio (come "Analizza prestazione" di Strava) con medie e massime. */
function EffortAnalysis({ seg, effort, rank }: { seg: Segment; effort: Effort; rank: number }) {
  const user = useUser();
  const { settings } = useSettings();
  const [data, setData] = useState<{ s: Stream; d: Derived } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setData(null);
    setErr(null);
    (async () => {
      try {
        const act = await getActivity(user.uid, effort.activityId);
        if (!act) throw new Error("L'uscita di questo passaggio non esiste più");
        const s = streamCache.get(act.id) ?? (await loadStream(user.uid, act));
        streamCache.set(act.id, s);
        if (alive) setData({ s, d: derive(s) });
      } catch (e) {
        if (alive) setErr((e as Error).message);
      }
    })();
    return () => {
      alive = false;
    };
  }, [user.uid, effort.activityId]);

  const series = useMemo(() => {
    if (!data) return [];
    const { s, d } = data;
    const out: ChartSeries[] = [];
    if (s.hr) out.push({ key: 'hr', label: 'FC', unit: 'bpm', color: CHART_COLORS.hr, values: smoothTime(s.t, s.hr, 3), fmt: n0, avg: effort.avgHr, zones: zoneBands(HR_ZONES, settings.maxHr), backdrop: d.altS ?? s.alt });
    if (s.spd)
      out.push({
        key: 'spd',
        label: 'Velocità',
        unit: 'km/h',
        color: CHART_COLORS.spd,
        values: smoothTime(s.t, s.spd.map((v) => v * 3.6), 3),
        fmt: n1,
        avg: effort.avgSpeed * 3.6,
      });
    if (s.pow) out.push({ key: 'pow', label: 'Potenza', unit: 'W', color: CHART_COLORS.pow, values: smoothTime(s.t, s.pow, 3), fmt: n0, avg: effort.avgPower, zero: true, zones: zoneBands(POWER_ZONES, settings.ftp), backdrop: d.altS ?? s.alt });
    if (s.cad)
      out.push({ key: 'cad', label: 'Cadenza', unit: 'rpm', color: CHART_COLORS.cad, values: smoothTime(s.t, s.cad, 3), fmt: n0, avg: effort.avgCad, zero: true });
    if (d.grade)
      out.push({ key: 'grade', label: 'Pendenza', unit: '%', color: CHART_COLORS.grade, values: d.grade, shape: d.altS, fmt: n1, fill: true, avg: seg.avgGrade });
    return out;
  }, [data, effort, seg, settings.ftp, settings.maxHr]);

  return (
    <section className="act-section">
      <div className="act-section-head">
        <h2>Analizza prestazione</h2>
        <span className="muted">
          {rank === 1 ? 'Record' : `${rank}° passaggio`} · {shortDate(effort.startTime, effort.tzOffset)}
        </span>
      </div>
      {err ? (
        <p className="error">{err}</p>
      ) : !data ? (
        <div className="spinner" />
      ) : (
        <>
          {data.s.dist && (
            <ScrubChart x={data.s.dist} xFmt={(v) => `${km(v)} km`} from={effort.a} to={effort.b} series={series} panelHeight={66} />
          )}
          {(!data.s.pow || !data.s.cad) && (
            <p className="muted section-hint" style={{ marginTop: '.5rem' }}>
              {!data.s.pow && !data.s.cad
                ? 'Questa uscita è stata registrata senza misuratore di potenza e senza sensore di cadenza.'
                : !data.s.pow
                  ? 'Questa uscita è stata registrata senza misuratore di potenza.'
                  : 'Questa uscita è stata registrata senza sensore di cadenza.'}{' '}
              Tocca un passaggio con i watt nell'elenco per vederli nel grafico.
            </p>
          )}
          <div className="stat-grid">
            <Stat l="Tempo" v={duration(effort.elapsed)} />
            <Stat l="Velocità media" v={`${kmh(effort.avgSpeed)} km/h`} />
            {effort.maxSpeed != null && <Stat l="Velocità max" v={`${kmh(effort.maxSpeed)} km/h`} />}
            {effort.avgHr != null && <Stat l="FC media" v={`${effort.avgHr} bpm`} />}
            {effort.maxHr != null && <Stat l="FC max" v={`${effort.maxHr} bpm`} />}
            {effort.avgPower != null && <Stat l="Potenza media" v={`${effort.avgPower} W`} />}
            {effort.maxPower != null && <Stat l="Potenza max" v={`${effort.maxPower} W`} />}
            {effort.avgCad != null && <Stat l="Cadenza media" v={`${effort.avgCad} rpm`} />}
            {effort.vam != null && seg.avgGrade >= 2 && <Stat l="VAM" v={`${effort.vam} m/h`} />}
          </div>
          <p className="muted section-hint">
            Da <Link to={`/uscita/${effort.activityId}`}>{effort.activityName}</Link>
          </p>
        </>
      )}
    </section>
  );
}

const streamCache = new Map<string, Stream>();

function Stat({ l, v }: { l: string; v: string }) {
  return (
    <div className="stat">
      <div className="stat-l">{l}</div>
      <div className="stat-v">{v}</div>
    </div>
  );
}
