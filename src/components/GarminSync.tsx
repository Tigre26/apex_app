import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useUser } from '../auth';
import { garminConfigured, getGarminMeta, syncGarmin, type GarminProgress } from '../lib/garmin';
import { scanNewRides } from '../lib/segments';

/** Pannello "Garmin Connect" nella pagina Importa. */
export function GarminSyncCard() {
  const user = useUser();
  const [prog, setProg] = useState<GarminProgress | null>(null);
  const [running, setRunning] = useState(false);
  const [fatal, setFatal] = useState<string | null>(null);
  const [historyDone, setHistoryDone] = useState<boolean | null>(null);
  const [lastSync, setLastSync] = useState<number | undefined>();
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!garminConfigured) return;
    getGarminMeta(user.uid)
      .then((m) => {
        setHistoryDone(!!m.historyDone);
        setLastSync(m.lastSyncAt);
      })
      .catch(() => setHistoryDone(false));
  }, [user.uid, running]);

  if (!garminConfigured)
    return (
      <div className="card">
        <h3>Garmin Connect</h3>
        <p className="muted">
          Il collegamento automatico non è ancora configurato: sul PC lancia <code>collega-garmin.bat</code>.
        </p>
      </div>
    );

  async function start(mode: 'all' | 'new') {
    if (running) return;
    setRunning(true);
    setFatal(null);
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const p = await syncGarmin(user.uid, mode, setProg, ac.signal);
      if (p.imported > 0) scanNewRides(user.uid).catch(() => {});
    } catch (e) {
      setFatal((e as Error).message);
    } finally {
      setRunning(false);
    }
  }

  const pct = prog && prog.toImport ? Math.round((prog.processed / prog.toImport) * 100) : 0;

  return (
    <div className="card">
      <h3>Garmin Connect</h3>
      <p className="muted">
        {historyDone
          ? 'Lo storico è già stato importato. Le uscite nuove arrivano da sole quando apri l\'app.'
          : 'Scarica da Garmin tutte le tue uscite. Le uscite già presenti vengono saltate.'}
        {lastSync ? ` Ultima sincronizzazione: ${new Date(lastSync).toLocaleString('it-IT')}.` : ''}
      </p>
      <div className="row-buttons">
        <button className="btn primary" disabled={running} onClick={() => start('new')}>
          Cerca uscite nuove
        </button>
        <button className="btn" disabled={running} onClick={() => start('all')}>
          {historyDone ? 'Ricontrolla tutto lo storico' : 'Importa tutto lo storico'}
        </button>
        {running && (
          <button className="btn ghost small" onClick={() => abortRef.current?.abort()}>
            Interrompi
          </button>
        )}
      </div>

      {prog && (
        <div className="import-progress">
          {prog.phase === 'list' && <p>Elenco delle uscite su Garmin… {prog.listed} trovate</p>}
          {prog.phase !== 'list' && prog.toImport > 0 && (
            <>
              <div className="progress">
                <div style={{ width: `${pct}%` }} />
              </div>
              <p>
                {prog.processed} di {prog.toImport} {prog.current && <span className="muted">· {prog.current}</span>}
              </p>
            </>
          )}
          {prog.waiting != null && (
            <p className="muted">Garmin chiede di rallentare: riprendo tra {prog.waiting} s…</p>
          )}
          <ul className="import-counts">
            <li>
              <b>{prog.imported}</b> importate
            </li>
            <li>
              <b>{prog.duplicates}</b> già presenti
            </li>
            <li>
              <b>{prog.skipped}</b> non attività
            </li>
            <li className={prog.errors.length ? 'error' : ''}>
              <b>{prog.errors.length}</b> errori
            </li>
          </ul>
          {prog.phase === 'done' && (
            <p>
              {prog.imported > 0 ? (
                <>
                  Fatto. <Link to="/">Vai alle uscite</Link>
                </>
              ) : (
                'Nessuna uscita nuova.'
              )}
            </p>
          )}
          {prog.errors.length > 0 && (
            <details>
              <summary>Dettaglio errori</summary>
              <ul className="error-list">
                {prog.errors.slice(0, 200).map((e, i) => (
                  <li key={i}>
                    <b>{e.name}</b>: {e.error}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      {fatal && <p className="error">{fatal}</p>}
    </div>
  );
}

/** All'apertura dell'app, se lo storico è già stato importato, cerca in silenzio le uscite nuove. */
export function GarminAutoSync() {
  const user = useUser();
  const [msg, setMsg] = useState<string | null>(null);
  const busy = useRef(false);

  useEffect(() => {
    if (!garminConfigured) return;
    const run = async () => {
      if (busy.current || document.visibilityState !== 'visible') return;
      busy.current = true;
      try {
        const meta = await getGarminMeta(user.uid);
        if (!meta.historyDone) return;
        // non più di una volta ogni 2 minuti
        if (meta.lastSyncAt && Date.now() - meta.lastSyncAt < 2 * 60_000) return;
        const p = await syncGarmin(user.uid, 'new', () => {});
        if (p.imported > 0) scanNewRides(user.uid).catch(() => {});
        if (p.imported > 0) setMsg(p.imported === 1 ? '1 uscita nuova da Garmin' : `${p.imported} uscite nuove da Garmin`);
      } catch {
        /* silenzioso: si può sempre sincronizzare a mano da Importa */
      } finally {
        busy.current = false;
      }
    };
    run();
    // l'app installata resta aperta in background: cerco anche quando torna in primo piano
    document.addEventListener('visibilitychange', run);
    window.addEventListener('focus', run);
    return () => {
      document.removeEventListener('visibilitychange', run);
      window.removeEventListener('focus', run);
    };
  }, [user.uid]);

  if (!msg) return null;
  return (
    <div className="garmin-toast" role="status">
      <span>{msg}</span>
      <Link className="btn small primary" to="/" onClick={() => setMsg(null)}>
        Vedi
      </Link>
      <button className="btn small ghost" onClick={() => setMsg(null)} aria-label="Chiudi">
        ✕
      </button>
    </div>
  );
}
