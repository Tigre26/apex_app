import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useUser } from '../auth';
import { updateActivity } from '../lib/db';
import { DASH, duration, km, kmh, n0, n1, n2 } from '../lib/format';
import { fetchGarminLaps, garminConfigured } from '../lib/garmin';
import { rangeStats, smoothTime, type Derived, type RangeStats } from '../lib/metrics';
import type { Stream } from '../lib/stream';
import type { Activity } from '../lib/types';
import { useSettings } from '../settings';
import { HR_ZONES, POWER_ZONES, zoneBands } from '../lib/zones';
import type { Range } from './ActivityChart';
import { CHART_COLORS, ScrubChart, type ChartSeries } from './ScrubChart';

interface Lap extends Range {
  stats: RangeStats;
}

/** Indici [a, b] di ogni giro nello stream, dai tempi di inizio. */
function lapRanges(s: Stream, starts: number[]): Range[] {
  const idx = (sec: number) => {
    let lo = 0;
    let hi = s.n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (s.t[mid] < sec) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const out: Range[] = [];
  for (let k = 0; k < starts.length; k++) {
    const a = idx(starts[k]);
    // il campione di confine chiude un giro e apre il successivo: rangeStats conta da a+1, quindi niente secondi persi
    const b = k + 1 < starts.length ? Math.max(a, idx(starts[k + 1])) : s.n - 1;
    if (b > a) out.push({ a, b });
  }
  return out;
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

/**
 * Giri (lap) registrati sul Garmin: elenco con le medie di ciascuno;
 * toccandone uno si apre la sua analisi (potenza, FC, cadenza, dislivello) e il tratto si colora sulla mappa.
 */
export function LapsSection({
  act,
  stream,
  derived,
  onPick,
}: {
  act: Activity;
  stream: Stream;
  derived: Derived;
  onPick: (r: Range | null) => void;
}) {
  const user = useUser();
  const [starts, setStarts] = useState<number[] | undefined>(act.laps);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const detailRef = useRef<HTMLDivElement>(null);

  // Uscita importata prima che l'app leggesse i giri: li riprendo dal file originale su Garmin (una volta sola).
  useEffect(() => {
    setStarts(act.laps);
    setPicked(null);
    if (act.laps !== undefined || !garminConfigured) return;
    let alive = true;
    setLoading(true);
    setFailed(false);
    fetchGarminLaps(act)
      .then((l) => {
        updateActivity(user.uid, act.id, { laps: l }).catch(() => {});
        if (alive) setStarts(l);
      })
      .catch(() => alive && setFailed(true))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.uid, act.id]);

  const laps: Lap[] = useMemo(
    () => (starts && starts.length >= 2 ? lapRanges(stream, starts).map((r) => ({ ...r, stats: rangeStats(stream, derived, r.a, r.b) })) : []),
    [stream, derived, starts],
  );

  if (starts === undefined) {
    if (loading) return <LapsShell><p className="muted">Leggo i lap da Garmin…</p></LapsShell>;
    return (
      <LapsShell>
        <p className="muted section-hint">
          {failed
            ? 'Non sono riuscito a leggere i lap da Garmin: riprova più tardi.'
            : "Quest'uscita è stata importata prima che l'app leggesse i lap. Per vederli reimporta il suo file (o lo ZIP dell'export) da Importa: l'uscita non si duplica, si aggiungono solo i lap."}
        </p>
      </LapsShell>
    );
  }
  if (laps.length < 2) return null;

  const hasPow = !!stream.pow;
  const hasHr = !!stream.hr;
  const hasCad = !!stream.cad;
  const pick = (i: number) => {
    const next = picked === i ? null : i;
    setPicked(next);
    onPick(next == null ? null : { a: laps[next].a, b: laps[next].b });
    if (next != null) requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
  };

  return (
    <LapsShell count={laps.length}>
      <div className="laps-wrap">
        <table className="laps-table">
          <thead>
            <tr>
              <th>Lap</th>
              <th>Tempo</th>
              <th>Km</th>
              <th>km/h</th>
              {hasPow && <th>W</th>}
              {hasHr && <th>bpm</th>}
              {hasCad && <th>rpm</th>}
              <th>Salita</th>
            </tr>
          </thead>
          <tbody>
            {laps.map((l, i) => (
              <tr key={i} className={picked === i ? 'on' : ''} onClick={() => pick(i)}>
                <td>
                  <b>{i + 1}</b>
                </td>
                <td>{duration(l.stats.elapsed)}</td>
                <td>{km(l.stats.distance)}</td>
                <td>{kmh(l.stats.avgSpeed)}</td>
                {hasPow && <td>{n0(l.stats.avgPower)}</td>}
                {hasHr && <td>{n0(l.stats.avgHr)}</td>}
                {hasCad && <td>{n0(l.stats.avgCad)}</td>}
                <td>{n0(l.stats.elevGain)} m</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted section-hint">Tocca un lap per vederne l'analisi e il tratto sulla mappa.</p>
      <div ref={detailRef}>
        {picked != null && laps[picked] && (
          <LapDetail
            n={picked + 1}
            lap={laps[picked]}
            act={act}
            stream={stream}
            derived={derived}
            onClose={() => pick(picked)}
          />
        )}
      </div>
    </LapsShell>
  );
}

function LapsShell({ count, children }: { count?: number; children: ReactNode }) {
  return (
    <section className="act-section">
      <div className="act-section-head">
        <h2>Lap</h2>
        {count ? <span className="muted">{count} lap</span> : null}
      </div>
      {children}
    </section>
  );
}

/** Analisi di un giro: medie e grafici di potenza, FC, cadenza e quota sul solo tratto del giro. */
function LapDetail({
  n,
  lap,
  act,
  stream,
  derived,
  onClose,
}: {
  n: number;
  lap: Lap;
  act: Activity;
  stream: Stream;
  derived: Derived;
  onClose: () => void;
}) {
  const { settings } = useSettings();
  const s = lap.stats;
  const x = stream.dist ?? stream.t;
  const xFmt = stream.dist ? (v: number) => `${km(v)} km` : (v: number) => duration(v);

  const series = useMemo(() => {
    const out: ChartSeries[] = [];
    const sm = (a: Float64Array, sec: number) => smoothTime(stream.t, a, sec);
    if (stream.pow) out.push({ key: 'pow', label: 'Potenza', unit: 'W', color: CHART_COLORS.pow, values: sm(stream.pow, 3), fmt: n0, avg: s.avgPower, zero: true, zones: zoneBands(POWER_ZONES, settings.ftp), backdrop: derived.altS ?? stream.alt });
    if (stream.hr) out.push({ key: 'hr', label: 'FC', unit: 'bpm', color: CHART_COLORS.hr, values: sm(stream.hr, 3), fmt: n0, avg: s.avgHr, zones: zoneBands(HR_ZONES, settings.maxHr), backdrop: derived.altS ?? stream.alt });
    if (stream.cad) out.push({ key: 'cad', label: 'Cadenza', unit: 'rpm', color: CHART_COLORS.cad, values: sm(stream.cad, 3), fmt: n0, avg: s.avgCad, zero: true });
    if (stream.spd) out.push({ key: 'spd', label: 'Velocità', unit: 'km/h', color: CHART_COLORS.spd, values: sm(stream.spd.map((v) => v * 3.6), 3), fmt: n1, avg: s.avgSpeed * 3.6, zero: true });
    const alt = derived.altS ?? stream.alt;
    if (alt) out.push({ key: 'alt', label: 'Quota', unit: 'm', color: CHART_COLORS.alt, values: alt, fmt: n0, fill: true });
    return out;
  }, [stream, derived, s, settings.ftp, settings.maxHr]);

  const w = settings.weightKg;
  const ftp = settings.ftp;
  return (
    <div className="lap-detail card">
      <div className="lap-detail-head">
        <h3>Lap {n}</h3>
        <button className="btn small ghost" onClick={onClose}>
          Chiudi
        </button>
      </div>
      <div className="stat-grid">
        <Stat v={duration(s.elapsed)} l="Tempo" />
        <Stat v={km(s.distance)} u="km" l="Distanza" />
        <Stat v={kmh(s.avgSpeed)} u="km/h" l="Velocità media" />
        <Stat v={kmh(s.maxSpeed)} u="km/h" l="Velocità max" />
        {act.hasPower && stream.pow && (
          <>
            <Stat v={n0(s.avgPower)} u="W" l="Potenza media" />
            <Stat v={n0(s.np)} u="W" l="Normalizzata" />
            <Stat v={n0(s.maxPower)} u="W" l="Potenza max" />
            {w ? <Stat v={n2(s.avgPower / w)} u="W/kg" l="W/kg" /> : null}
            {ftp ? <Stat v={n0((s.avgPower / ftp) * 100)} u="%" l="Della FTP" /> : null}
            <Stat v={n0(s.kj)} u="kJ" l="Lavoro" />
          </>
        )}
        {stream.hr && (
          <>
            <Stat v={n0(s.avgHr)} u="bpm" l="FC media" />
            <Stat v={n0(s.maxHr)} u="bpm" l="FC max" />
            {settings.maxHr ? <Stat v={n0((s.avgHr / settings.maxHr) * 100)} u="%" l="Della FC max" /> : null}
          </>
        )}
        {stream.cad && <Stat v={n0(s.avgCad)} u="rpm" l="Cadenza media" />}
        <Stat v={n0(s.elevGain)} u="m" l="Salita" />
        <Stat v={n0(s.elevLoss)} u="m" l="Discesa" />
        {s.distance > 0 && <Stat v={n1(s.avgGrade)} u="%" l="Pendenza media" />}
        {s.vam > 0 && s.avgGrade >= 2 && <Stat v={n0(s.vam)} u="m/h" l="VAM" />}
      </div>
      {series.length > 0 && <ScrubChart x={x} xFmt={xFmt} from={lap.a} to={lap.b} series={series} panelHeight={76} />}
      {(!stream.pow || !stream.cad) && (
        <p className="muted section-hint">
          {!stream.pow && !stream.cad
            ? 'Uscita registrata senza misuratore di potenza e senza sensore di cadenza.'
            : !stream.pow
              ? 'Uscita registrata senza misuratore di potenza.'
              : 'Uscita registrata senza sensore di cadenza.'}
        </p>
      )}
    </div>
  );
}
