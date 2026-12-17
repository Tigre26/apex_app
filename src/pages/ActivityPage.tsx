import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import BackButton from '../components/BackButton';
import { LapsSection } from '../components/Laps';
import { useUser } from '../auth';
import { allActivities, deleteActivity, getActivity, loadStream, renameActivity } from '../lib/db';
import type { Activity } from '../lib/types';
import type { Stream } from '../lib/stream';
import { derive, rangeStats, smoothTime, tss, type Derived, type RangeStats } from '../lib/metrics';
import { DASH, dateAt, duration, km, kmh, n0, n1, n2, prettyDevice, sportFull } from '../lib/format';
import { Avatar, SportIcon } from '../components/Avatar';
import { effortsForActivity, type ActivityEffort } from '../lib/segments';
import { ActivityChart, type Range, type XMode } from '../components/ActivityChart';
import { ActivityMap, type MapHandle } from '../components/ActivityMap';
import { BikePicker } from '../components/Bikes';
import { CoachSection, ZonesSection } from '../components/Coach';
import { CHART_COLORS, ScrubChart, type ChartSeries } from '../components/ScrubChart';
import { StaticMap } from '../components/StaticMap';
import { PhotoAlbum } from '../components/PhotoAlbum';
import { useSettings } from '../settings';
import { HR_ZONES, POWER_ZONES, zoneBands } from '../lib/zones';
import { GRADE_LEGEND } from '../lib/colors';
import { PALETTE } from '../lib/theme';
import { PowerCurve, type CurveLine } from '../components/PowerCurve';
import { bestCurve, isBike, periodSets, PERIODS, rideCurve } from '../lib/power';


export function ActivityPage() {
  const { id } = useParams<{ id: string }>();
  const user = useUser();
  const navigate = useNavigate();
  const [act, setAct] = useState<Activity | null>(null);
  const [stream, setStream] = useState<Stream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selection, setSelection] = useState<Range | null>(null);
  const mapRef = useRef<MapHandle>(null);
  const mapBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    window.scrollTo(0, 0); // l'uscita si apre sempre dall'alto (mappa)
    setSelection(null);
    // passando a un'altra uscita non restano i dati della precedente
    setAct(null);
    setStream(null);
    setError(null);
    (async () => {
      try {
        const a = await getActivity(user.uid, id!);
        if (!alive) return;
        if (!a) return setError('Uscita non trovata');
        setAct(a);
        const s = await loadStream(user.uid, a);
        if (alive) setStream(s);
      } catch (e) {
        if (alive) setError((e as Error).message);
      }
    })();
    return () => {
      alive = false;
    };
  }, [user.uid, id]);

  const derived = useMemo(() => (stream ? derive(stream) : null), [stream]);

  if (error)
    return (
      <div className="empty-state">
        <p className="error">{error}</p>
        <Link to="/">Torna alle uscite</Link>
      </div>
    );
  if (!act) return <div className="spinner" />;

  const hover = (i: number | null) => mapRef.current?.setHover(i);
  const showOnMap = (r: Range) => {
    setSelection(r);
    mapBoxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="activity-page" key={act.id}>
      <div ref={mapBoxRef} className="act-top-map">
        <BackButton className={stream || act.preview ? 'on-map' : ''} />
        <PhotoAlbum
          activityId={act.id}
          mapHasButton={!!stream?.lat}
          map={(onAddPhoto) =>
            stream ? (
              <ActivityMap ref={mapRef} stream={stream} selection={selection} onAddPhoto={onAddPhoto} />
            ) : act.preview ? (
              <StaticMap preview={act.preview} />
            ) : (
              <div className="map map-empty">Nessun dato GPS</div>
            )
          }
        />
        {selection && (
          <button className="btn small act-map-clear" onClick={() => setSelection(null)}>
            Mostra tutta l'uscita
          </button>
        )}
      </div>

      {/* sul computer: mappa ferma a sinistra, dati a destra */}
      <div className="act-main">
      <ActivityHeader
        act={act}
        onRename={async (name) => {
          await renameActivity(user.uid, act.id, name);
          setAct({ ...act, name });
        }}
        onBike={setAct}
        onDelete={async () => {
          await deleteActivity(user.uid, act);
          navigate('/', { replace: true });
        }}
      />
      <MainStats act={act} />

      {stream && derived ? (
        <>
          <CoachSection act={act} stream={stream} onChange={setAct} />
          <ActivitySegments act={act} stream={stream} onPick={showOnMap} />
          <LapsSection act={act} stream={stream} derived={derived} onPick={setSelection} />
          <Sections act={act} stream={stream} derived={derived} onScrub={hover} />
          <ZonesSection stream={stream} derived={derived} />
          {act.hasPower && act.powerCurve && <ActivityPowerCurve act={act} />}
          <Analysis act={act} stream={stream} derived={derived} selection={selection} setSelection={setSelection} onHover={hover} />
          <OtherStats act={act} />
        </>
      ) : (
        <div className="spinner" />
      )}
      </div>
    </div>
  );
}

function DeviceIcon() {
  return (
    <svg className="sport-icon" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="4" y="9" width="10" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="9" cy="17" r="1.3" fill="currentColor" />
      <path d="M15 7a5 5 0 0 1 4 4M15 3a9 9 0 0 1 8 8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function ActivityHeader({
  act,
  onRename,
  onDelete,
  onBike,
}: {
  onBike: (a: Activity) => void;
  act: Activity;
  onRename: (n: string) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(act.name);
  const user = useUser();
  return (
    <div className="activity-header">
      <div className="activity-header-main">
        <div className="feed-head">
          <Avatar user={user} size={52} />
          <div className="feed-who">
            <div className="feed-name">{user.displayName ?? 'Io'}</div>
            <div className="feed-meta">
              <SportIcon sport={act.sport} /> {dateAt(act.startTime, act.tzOffset)}
            </div>
          </div>
        </div>
        {editing ? (
          <form
            className="rename"
            onSubmit={async (e) => {
              e.preventDefault();
              if (name.trim()) await onRename(name.trim());
              setEditing(false);
            }}
          >
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
            <button className="btn primary">Salva</button>
            <button type="button" className="btn ghost" onClick={() => setEditing(false)}>
              Annulla
            </button>
          </form>
        ) : (
          <h1 onClick={() => setEditing(true)} title="Tocca per rinominare">
            {act.name}
          </h1>
        )}
        <BikePicker act={act} onChange={onBike} />
        <div className="activity-tags">
          <span>
            <SportIcon sport={act.sport} /> {sportFull(act.sport, act.subSport)}
          </span>
          {act.device && (
            <span>
              <DeviceIcon /> {prettyDevice(act.device)}
            </span>
          )}
        </div>
      </div>
      <div className="activity-header-actions">
        <button className="btn ghost small" onClick={() => setEditing(true)}>
          Rinomina
        </button>
        <button
          className="btn ghost small danger"
          onClick={() => {
            if (confirm(`Eliminare "${act.name}"?`)) onDelete();
          }}
        >
          Elimina
        </button>
      </div>
    </div>
  );
}

function Stat({ v, u, l }: { v: string; u?: string; l: string }) {
  return (
    <div className="stat">
      <div className="stat-l">{l}</div>
      <div className="stat-v">
        {v}
        {u && v !== DASH && <small> {u}</small>}
      </div>
    </div>
  );
}

/** I dati principali, subito sotto la mappa (come Strava). */
function MainStats({ act }: { act: Activity }) {
  return (
    <div className="stat-grid main-stats">
      <Stat v={km(act.distance)} u="km" l="Distanza" />
      <Stat v={n0(act.elevGain)} u="m" l="Dislivello positivo" />
      <Stat v={duration(act.movingTime)} l="Tempo in movimento" />
      {act.hasPower ? <Stat v={n0(act.avgPower)} u="W" l="Potenza media" /> : <Stat v={kmh(act.maxSpeed)} u="km/h" l="Velocità max" />}
      <Stat v={kmh(act.avgSpeed)} u="km/h" l="Velocità media" />
      {act.hasHr ? <Stat v={n0(act.avgHr)} u="bpm" l="FC media" /> : <Stat v={duration(act.elapsedTime)} l="Tempo totale" />}
      {act.avgCad != null && <Stat v={n0(act.avgCad)} u="rpm" l="Cadenza media" />}
      {act.hasPower && <Stat v={n0(act.kj)} u="kJ" l="Lavoro" />}
    </div>
  );
}

/** Dati secondari, in fondo. */
function OtherStats({ act }: { act: Activity }) {
  return (
    <Section title="Altri dati">
      <div className="stat-grid">
        <Stat v={duration(act.elapsedTime)} l="Tempo totale" />
        {act.avgTemp != null && <Stat v={n0(act.avgTemp)} u="°C" l="Temperatura media" />}
        {act.device && <Stat v={prettyDevice(act.device) ?? DASH} l="Dispositivo" />}
      </div>
    </Section>
  );
}

function Section({ title, children, extra }: { title: string; children: ReactNode; extra?: ReactNode }) {
  return (
    <section className="act-section">
      <div className="act-section-head">
        <h2>{title}</h2>
        {extra}
      </div>
      {children}
    </section>
  );
}

/** Curva di potenza dell'uscita, a confronto con i migliori di sempre, delle ultime 8 settimane e di quest'anno. */
function ActivityPowerCurve({ act }: { act: Activity }) {
  const user = useUser();
  const [others, setOthers] = useState<Activity[] | null>(null);
  useEffect(() => {
    let alive = true;
    // stesso tipo di attività: le uscite in bici con le bici, la corsa con la corsa
    const same = (a: Activity) => a.hasPower && !!a.powerCurve && a.sport === act.sport && isBike(a) === isBike(act);
    allActivities(user.uid)
      .then((l) => alive && setOthers(l.filter(same)))
      .catch(() => alive && setOthers([]));
    return () => {
      alive = false;
    };
  }, [user.uid, act]);

  const lines = useMemo(() => {
    const out: CurveLine[] = [{ k: 'ride', label: 'Questa uscita', color: PALETTE.ride, curve: rideCurve(act), main: true }];
    if (!others) return out;
    // l'uscita stessa conta nei migliori (se è un record, la percentuale è 100%)
    const list = others.some((a) => a.id === act.id) ? others : [...others, act];
    const sets = periodSets(list);
    for (const p of PERIODS) out.push({ k: p.k, label: p.l, color: p.color, curve: bestCurve(sets[p.k]), dash: p.k === 'weeks' ? '6 4' : undefined });
    return out;
  }, [act, others]);

  return (
    <Section title="Curva di potenza">
      <PowerCurve lines={lines} pct={others ? { of: 'ride', vs: 'all' } : undefined} />
      <FtpFromRide act={act} />
      <p className="muted section-hint">
        Per ogni durata, la migliore potenza media di questa uscita e i tuoi migliori di sempre, delle ultime 8 settimane e di
        quest'anno. La colonna % confronta l'uscita con il migliore di sempre.
      </p>
    </Section>
  );
}

/** Calcolo della FTP dal miglior 8 minuti (CP8) dell'uscita: solo premendo il pulsante, e la FTP si cambia solo se confermi. */
function FtpFromRide({ act }: { act: Activity }) {
  const { settings, save } = useSettings();
  const [res, setRes] = useState<{ cp8: number; ftp: number } | null>(null);
  const [saved, setSaved] = useState(false);
  const cp8 = act.powerCurve?.['480'];
  if (!isBike(act)) return null;
  if (!cp8)
    return (
      <p className="muted section-hint">
        {act.movingTime < 480 ? "Uscita troppo corta per il calcolo della FTP dagli 8 minuti." : "Il miglior 8 minuti di quest'uscita non è ancora calcolato: reimportala per poter stimare la FTP."}
      </p>
    );
  const cur = settings.ftp;
  return (
    <div className="ftp-calc">
      {!res ? (
        <button type="button" className="btn" onClick={() => { setSaved(false); setRes({ cp8, ftp: Math.round(cp8 * 0.9) }); }}>
          Calcola la FTP da quest'uscita
        </button>
      ) : saved ? (
        <p>✓ FTP aggiornata a <b>{res.ftp} W</b>: la usano analisi, zone e carico.</p>
      ) : (
        <div className="ftp-result">
          <p>
            Miglior 8 minuti (CP8): <b>{n0(res.cp8)} W</b> → FTP stimata <b>{res.ftp} W</b> <span className="muted">(90% del CP8)</span>
            {cur ? <>. Adesso è {cur} W ({res.ftp >= cur ? '+' : ''}{res.ftp - cur} W).</> : '. Non hai ancora una FTP impostata.'}
          </p>
          <p className="muted section-hint">Vale se in quest'uscita hai fatto 8 minuti a tutta; altrimenti la stima viene più bassa del vero.</p>
          {res.ftp === cur ? (
            <p className="muted">È uguale alla FTP che hai già.</p>
          ) : (
            <p>Vuoi aggiornare la tua FTP a {res.ftp} W?</p>
          )}
          <div className="row-buttons">
            {res.ftp !== cur && (
              <button type="button" className="btn primary" onClick={async () => { await save({ ftp: res.ftp }); setSaved(true); }}>
                Sì, aggiorna
              </button>
            )}
            <button type="button" className="btn ghost" onClick={() => setRes(null)}>
              {res.ftp === cur ? 'Chiudi' : 'No, lascia com’è'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Segmenti percorsi in questa uscita (ogni passaggio); toccandone uno si mostra il tratto sulla mappa. */
function ActivitySegments({ act, stream, onPick }: { act: Activity; stream: Stream; onPick: (r: Range) => void }) {
  const user = useUser();
  const [list, setList] = useState<ActivityEffort[] | null>(null);
  useEffect(() => {
    if (!stream.lat) return;
    let alive = true;
    effortsForActivity(user.uid, act, stream)
      .then((l) => alive && setList(l))
      .catch(() => alive && setList([]));
    return () => {
      alive = false;
    };
  }, [user.uid, act, stream]);
  if (!stream.lat) return null;
  return (
    <Section
      title="Segmenti"
      extra={
        <Link className="btn small primary" to={`/uscita/${act.id}/nuovo-segmento`}>
          + Crea segmento
        </Link>
      }
    >
      {!list ? (
        <p className="muted">Cerco i segmenti…</p>
      ) : list.length === 0 ? (
        <p className="muted">
          Nessun segmento in questa uscita. Premi <b>Crea segmento</b> per sceglierne uno sulla mappa.
        </p>
      ) : (
        <ul className="act-segments">
          {list.map(({ segment, effort, rank, of }) => (
            <li key={effort.id}>
              <button className="act-seg-row" onClick={() => onPick({ a: effort.a, b: effort.b })} title="Mostra il tratto sulla mappa">
                <span className={'rank' + (rank === 1 ? ' pr' : rank <= 3 ? ' top' : '')}>{rank === 1 ? 'PR' : `${rank}°`}</span>
                <span className="act-seg-name">
                  <b>{segment.name}</b>
                  <small className="muted">
                    {km(segment.distance)} km · {n1(segment.avgGrade)}% · {rank}° di {of}
                  </small>
                </span>
                <span className="act-seg-time">
                  <b>{duration(effort.elapsed)}</b>
                  <small className="muted">
                    {kmh(effort.avgSpeed)} km/h{effort.avgPower ? ` · ${effort.avgPower} W` : ''}
                  </small>
                </span>
              </button>
              <Link className="act-seg-link" to={`/segmento/${segment.id}`} aria-label={`Classifica di ${segment.name}`}>
                ›
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/** Asse x dei grafici: distanza se c'è, altrimenti tempo. */
export function xAxis(s: Stream): { x: Float64Array; fmt: (v: number) => string } {
  if (s.dist) return { x: s.dist, fmt: (v) => `${km(v)} km` };
  return { x: s.t, fmt: (v) => duration(v) };
}

/** Sezioni Potenza, Dislivello, Velocità, FC, Cadenza e Temperatura: grafico scorribile e, sotto, media e massima. */
function Sections({ act, stream, derived, onScrub }: { act: Activity; stream: Stream; derived: Derived; onScrub: (i: number | null) => void }) {
  const { settings } = useSettings();
  const all = useMemo(() => rangeStats(stream, derived), [stream, derived]);
  const { x, fmt } = useMemo(() => xAxis(stream), [stream]);
  const sm = (a: Float64Array, sec: number) => smoothTime(stream.t, a, sec);

  const power = useMemo(() => (stream.pow ? sm(stream.pow, 5) : null), [stream]);
  const speed = useMemo(() => (stream.spd ? sm(stream.spd.map((v) => v * 3.6), 5) : null), [stream]);
  const hr = useMemo(() => (stream.hr ? sm(stream.hr, 3) : null), [stream]);
  const cad = useMemo(() => (stream.cad ? sm(stream.cad, 3) : null), [stream]);
  // la temperatura del sensore oscilla molto: media mobile di 5 minuti
  const temp = useMemo(() => (stream.temp ? sm(stream.temp, 300) : null), [stream]);
  const tempRange = useMemo(() => {
    if (!temp) return null;
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of temp) {
      if (!Number.isFinite(v)) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    return Number.isFinite(lo) ? { lo, hi } : null;
  }, [temp]);
  // cadenza massima (oltre 200 rpm sono letture sbagliate) e tempo passato a pedalare
  const cadInfo = useMemo(() => {
    const c = stream.cad;
    if (!c) return null;
    let max = 0;
    let pedal = 0;
    for (let i = 1; i < stream.n; i++) {
      const dt = stream.t[i] - stream.t[i - 1];
      if (c[i] > max && c[i] <= 200) max = c[i];
      if (c[i] > 0 && dt > 0 && dt <= 10) pedal += dt;
    }
    return { max, pedal };
  }, [stream]);
  const alt = derived.altS ?? stream.alt;
  const altRange = useMemo(() => {
    if (!alt) return null;
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of alt) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    return { lo, hi };
  }, [alt]);

  const chart = (s: ChartSeries) => <ScrubChart x={x} xFmt={fmt} series={[s]} panelHeight={130} onScrub={onScrub} />;
  const t = tss(all.np, all.moving, settings.ftp ?? 0);

  return (
    <>
      {power && (
        <Section title="Potenza">
          {chart({ key: 'pow', label: 'Potenza', unit: 'W', color: CHART_COLORS.pow, values: power, fmt: n0, avg: all.avgPower, zero: true, zones: zoneBands(POWER_ZONES, settings.ftp), backdrop: alt ?? undefined })}
          <div className="stat-grid">
            <Stat v={n0(all.avgPower)} u="W" l="Media" />
            <Stat v={n0(all.maxPower)} u="W" l="Massima" />
            <Stat v={n0(all.np)} u="W" l="Normalizzata" />
            {settings.weightKg ? <Stat v={n2(all.np / settings.weightKg)} u="W/kg" l="NP per kg" /> : null}
            {settings.ftp ? <Stat v={n2(t.if)} l="Intensità (IF)" /> : null}
            {settings.ftp ? <Stat v={n0(t.tss)} l="Carico (TSS)" /> : null}
          </div>
        </Section>
      )}
      {alt && altRange && (
        <Section title="Dislivello">
          {chart({ key: 'alt', label: 'Quota', unit: 'm', color: CHART_COLORS.alt, values: alt, fmt: n0, fill: true })}
          <div className="stat-grid">
            <Stat v={n0(act.elevGain)} u="m" l="Salita" />
            <Stat v={n0(all.elevLoss)} u="m" l="Discesa" />
            <Stat v={n0(altRange.hi)} u="m" l="Quota massima" />
            <Stat v={n0(altRange.lo)} u="m" l="Quota minima" />
          </div>
        </Section>
      )}
      {speed && (
        <Section title="Velocità">
          {chart({ key: 'spd', label: 'Velocità', unit: 'km/h', color: CHART_COLORS.spd, values: speed, fmt: n1, avg: all.avgSpeed * 3.6, zero: true })}
          <div className="stat-grid">
            <Stat v={kmh(all.avgSpeed)} u="km/h" l="Media" />
            <Stat v={kmh(all.maxSpeed)} u="km/h" l="Massima" />
            <Stat v={duration(all.moving)} l="In movimento" />
          </div>
        </Section>
      )}
      {hr && (
        <Section title="Frequenza cardiaca">
          {chart({ key: 'hr', label: 'FC', unit: 'bpm', color: CHART_COLORS.hr, values: hr, fmt: n0, avg: all.avgHr, zones: zoneBands(HR_ZONES, settings.maxHr), backdrop: alt ?? undefined })}
          <div className="stat-grid">
            <Stat v={n0(all.avgHr)} u="bpm" l="Media" />
            <Stat v={n0(all.maxHr)} u="bpm" l="Massima" />
            {settings.maxHr ? <Stat v={n0((all.avgHr / settings.maxHr) * 100)} u="%" l="Della FC max" /> : null}
          </div>
        </Section>
      )}
      {cad && cadInfo && (
        <Section title="Cadenza">
          {chart({ key: 'cad', label: 'Cadenza', unit: 'rpm', color: CHART_COLORS.cad, values: cad, fmt: n0, avg: all.avgCad, zero: true })}
          <div className="stat-grid">
            <Stat v={n0(all.avgCad)} u="rpm" l="Media (pedalando)" />
            <Stat v={n0(cadInfo.max)} u="rpm" l="Massima" />
            <Stat v={duration(cadInfo.pedal)} l="Tempo pedalato" />
            {all.moving > 0 ? <Stat v={n0(Math.min(100, (cadInfo.pedal / all.moving) * 100))} u="%" l="Del tempo in movimento" /> : null}
          </div>
        </Section>
      )}
      {temp && tempRange && (
        <Section title="Temperatura">
          {chart({ key: 'temp', label: 'Temperatura', unit: '°C', color: CHART_COLORS.temp, values: temp, fmt: n1, avg: all.avgTemp })}
          <div className="stat-grid">
            <Stat v={n0(all.avgTemp)} u="°C" l="Media" />
            <Stat v={n1(tempRange.hi)} u="°C" l="Massima" />
            <Stat v={n1(tempRange.lo)} u="°C" l="Minima" />
          </div>
          <p className="muted section-hint">Media su 5 minuti, per togliere le oscillazioni del sensore.</p>
        </Section>
      )}
    </>
  );
}

const SMOOTHING = [
  { v: 1, l: '1s' },
  { v: 3, l: '3s' },
  { v: 10, l: '10s' },
  { v: 30, l: '30s' },
];

/** Analisi dettagliata: tutti i canali insieme, selezione di un tratto e creazione dei segmenti. */
function Analysis({
  act,
  stream,
  derived,
  selection,
  setSelection,
  onHover,
}: {
  act: Activity;
  stream: Stream;
  derived: Derived;
  selection: Range | null;
  setSelection: (r: Range | null) => void;
  onHover: (i: number | null) => void;
}) {
  const [xMode, setXMode] = useState<XMode>(stream.dist ? 'dist' : 'time');
  const [smoothing, setSmoothing] = useState(3);
  const [zoom, setZoom] = useState<Range | null>(null);
  const [touchSelect, setTouchSelect] = useState(false);
  const coarse = useMemo(() => matchMedia('(pointer: coarse)').matches, []);
  const navigate = useNavigate();

  const stats = useMemo(
    () => (selection ? rangeStats(stream, derived, selection.a, selection.b) : rangeStats(stream, derived)),
    [stream, derived, selection],
  );

  /** Apre l'editor del segmento partendo dal tratto selezionato. */
  function createFromSelection(sel: Range) {
    const a = Math.min(sel.a, sel.b);
    const b = Math.max(sel.a, sel.b);
    navigate(`/uscita/${act.id}/nuovo-segmento?a=${a}&b=${b}`);
  }

  return (
    <Section title="Analisi">
      <p className="muted section-hint">
        Seleziona un tratto sul grafico ({coarse ? 'premi "Seleziona tratto" e trascina' : 'trascina col mouse'}) per vederne
        le medie o crearne un segmento.
      </p>
      <div className="analysis-chart">
        <AveragesBar stats={stats} selection={!!selection} act={act} />
        <div className="chart-controls">
          {stream.dist && (
            <div className="seg">
              <button className={xMode === 'dist' ? 'on' : ''} onClick={() => setXMode('dist')}>
                Distanza
              </button>
              <button className={xMode === 'time' ? 'on' : ''} onClick={() => setXMode('time')}>
                Tempo
              </button>
            </div>
          )}
          <div className="seg" title="Smussatura delle tracce">
            {SMOOTHING.map((s) => (
              <button key={s.v} className={smoothing === s.v ? 'on' : ''} onClick={() => setSmoothing(s.v)}>
                {s.l}
              </button>
            ))}
          </div>
          {coarse && (
            <button className={'btn small' + (touchSelect ? ' primary' : '')} onClick={() => setTouchSelect(!touchSelect)}>
              {touchSelect ? 'Selezione attiva' : 'Seleziona tratto'}
            </button>
          )}
          {selection && (
            <>
              <button className="btn small" onClick={() => setZoom(selection)}>
                Zoom sul tratto
              </button>
              {stream.lat && (
                <button className="btn small primary" onClick={() => createFromSelection(selection)}>
                  Crea segmento
                </button>
              )}
              <button className="btn small ghost" onClick={() => setSelection(null)}>
                Annulla selezione
              </button>
            </>
          )}
          {zoom && (
            <button className="btn small ghost" onClick={() => setZoom(null)}>
              Vista intera
            </button>
          )}
        </div>
        <ActivityChart
          stream={stream}
          derived={derived}
          xMode={xMode}
          smoothing={smoothing}
          selection={selection}
          zoom={zoom}
          touchSelect={touchSelect}
          onHover={onHover}
          onSelect={setSelection}
        />
        {derived.grade && (
          <div className="grade-legend">
            <span className="muted">Pendenza</span>
            {GRADE_LEGEND.map((g) => (
              <span key={g.label}>
                <i style={{ background: g.color }} />
                {g.label}
              </span>
            ))}
          </div>
        )}
      </div>
    </Section>
  );
}

function AveragesBar({ stats, selection, act }: { stats: RangeStats; selection: boolean; act: Activity }) {
  const { settings } = useSettings();
  const w = settings.weightKg;
  const items: [string, string, string][] = [];
  items.push([duration(selection ? stats.elapsed : stats.moving), '', selection ? 'Tempo' : 'In movimento']);
  if (stats.distance) items.push([km(stats.distance), 'km', 'Distanza']);
  items.push([kmh(stats.avgSpeed), 'km/h', 'Velocità']);
  if (act.hasPower) {
    items.push([n0(stats.avgPower), 'W', 'Potenza']);
    items.push([n0(stats.np), 'W', 'NP']);
    if (w) items.push([n2(stats.avgPower / w), 'W/kg', 'W/kg']);
  }
  if (act.hasHr) items.push([n0(stats.avgHr), 'bpm', 'Cardio']);
  if (Number.isFinite(stats.avgCad)) items.push([n0(stats.avgCad), 'rpm', 'Cadenza']);
  if (stats.elevGain || selection) items.push([n0(stats.elevGain), 'm', 'Salita']);
  if (selection && stats.distance) items.push([n1(stats.avgGrade), '%', 'Pendenza']);
  if (selection && stats.vam > 0) items.push([n0(stats.vam), 'm/h', 'VAM']);
  return (
    <div className={'averages' + (selection ? ' is-selection' : '')}>
      <div className="averages-title">{selection ? 'Tratto selezionato' : 'Medie uscita'}</div>
      <div className="averages-items">
        {items.map(([v, u, l]) => (
          <div key={l} className="avg">
            <b>{v}</b>
            {u && v !== DASH && <small> {u}</small>}
            <span>{l}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
