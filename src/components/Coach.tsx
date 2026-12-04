import { useMemo, useState } from 'react';
import { useUser } from '../auth';
import { canCoach, coachRide } from '../lib/coach';
import { duration } from '../lib/format';
import type { Derived } from '../lib/metrics';
import type { Stream } from '../lib/stream';
import type { Activity } from '../lib/types';
import { rideZones, type ZoneTime } from '../lib/zones';
import { useSettings } from '../settings';

/** Commento dell'uscita scritto da Gemini. */
export function CoachSection({ act, stream, onChange }: { act: Activity; stream: Stream; onChange: (a: Activity) => void }) {
  const user = useUser();
  const { settings } = useSettings();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!act.coach && !canCoach(act)) return null;

  async function run() {
    setBusy(true);
    setError(null);
    try {
      const coach = await coachRide(user.uid, act, stream, settings);
      onChange({ ...act, coach });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const c = act.coach;
  return (
    <section className="act-section coach">
      <div className="act-section-head">
        <h2>Analisi dell'allenamento</h2>
        {c && (
          <button className="btn ghost small" disabled={busy} onClick={run}>
            {busy ? 'Analizzo…' : 'Rifai'}
          </button>
        )}
      </div>
      {c ? (
        <>
          {c.tipo && <div className="coach-tipo">{c.tipo}</div>}
          <p className="coach-sintesi">{c.sintesi}</p>
          {c.punti.length > 0 && (
            <ul className="coach-punti">
              {c.punti.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          )}
          {c.consiglio && (
            <p className="coach-consiglio">
              <b>Prossimi giorni:</b> {c.consiglio}
            </p>
          )}
          <p className="muted section-hint">Scritta da Gemini sui dati di potenza e cardio: è un parere automatico, prendila con giudizio.</p>
        </>
      ) : (
        <>
          <p className="muted section-hint">
            Gemini legge potenza, cardio, zone e giri e ti dice che allenamento hai fatto. Le uscite nuove vengono analizzate da sole dopo la
            sincronizzazione.
          </p>
          <button className="btn primary" disabled={busy} onClick={run}>
            {busy ? 'Analizzo…' : 'Analizza con Gemini'}
          </button>
        </>
      )}
      {error && <p className="error">{error}</p>}
      {!settings.ftp && !settings.maxHr && (
        <p className="muted section-hint">Per un'analisi più precisa inserisci FTP e FC massima nelle Impostazioni.</p>
      )}
    </section>
  );
}

const ZONE_COLORS = ['#8a94a6', '#3b82f6', '#22c55e', '#eab308', '#f97316', '#ef4444', '#a855f7'];

function ZoneBars({ zones, unit }: { zones: ZoneTime[]; unit: string }) {
  const top = Math.max(...zones.map((z) => z.frac), 0.0001);
  return (
    <div className="zones">
      {zones.map((z, i) => (
        <div className="zone-row" key={z.k}>
          <div className="zone-l">
            <b>{z.k}</b> {z.name}
            <small className="muted">
              {' '}
              {Number.isFinite(z.to) ? `${z.from}–${z.to}` : `> ${z.from}`} {unit}
            </small>
          </div>
          <div className="zone-bar">
            <i style={{ width: `${(z.frac / top) * 100}%`, background: ZONE_COLORS[i] }} />
          </div>
          <div className="zone-v">
            {z.sec >= 30 ? duration(z.sec) : '0'} <small className="muted">{Math.round(z.frac * 100)}%</small>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Tempo passato in ogni zona di potenza e di cardio. */
export function ZonesSection({ stream, derived }: { stream: Stream; derived: Derived }) {
  const { settings } = useSettings();
  const z = useMemo(() => rideZones(stream, derived, settings.ftp, settings.maxHr), [stream, derived, settings.ftp, settings.maxHr]);
  const missing = (stream.pow && !settings.ftp) || (stream.hr && !settings.maxHr);
  if (!z.power && !z.hr && !missing) return null;
  return (
    <section className="act-section">
      <div className="act-section-head">
        <h2>Zone</h2>
      </div>
      {z.power && (
        <>
          <h3 className="zones-title">Potenza (FTP {settings.ftp} W)</h3>
          <ZoneBars zones={z.power} unit="W" />
        </>
      )}
      {z.hr && (
        <>
          <h3 className="zones-title">Frequenza cardiaca (max {settings.maxHr} bpm)</h3>
          <ZoneBars zones={z.hr} unit="bpm" />
        </>
      )}
      {missing && (
        <p className="muted section-hint">
          {stream.pow && !settings.ftp ? 'Inserisci la FTP' : 'Inserisci la FC massima'} nelle Impostazioni per vedere
          {z.power || z.hr ? ' anche le altre zone.' : ' le zone.'}
        </p>
      )}
    </section>
  );
}
