import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useUser } from '../auth';
import { runImport, type ImportProgress } from '../lib/importer';
import { GarminSyncCard } from '../components/GarminSync';
import { scanNewRides } from '../lib/segments';
import { coachNewRides } from '../lib/coach';

export function ImportPage() {
  const user = useUser();
  const [prog, setProg] = useState<ImportProgress | null>(null);
  const [running, setRunning] = useState(false);
  const [over, setOver] = useState(false);
  const [fatal, setFatal] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  async function start(files: File[]) {
    if (!files.length || running) return;
    setRunning(true);
    setFatal(null);
    const ac = new AbortController();
    abortRef.current = ac;
    let imported = 0;
    try {
      await runImport(
        user.uid,
        files,
        (p) => {
          imported = p.imported;
          setProg(p);
        },
        ac.signal,
      );
    } catch (e) {
      setFatal((e as Error).message);
    } finally {
      setRunning(false);
      // uscite nuove: aggiorno subito le classifiche dei segmenti
      if (imported > 0) scanNewRides(user.uid).catch(() => {}).finally(() => coachNewRides(user.uid));
    }
  }

  const pct = prog && prog.found ? Math.round((prog.processed / prog.found) * 100) : 0;

  return (
    <div className="import-page">
      <h1>Importa uscite</h1>
      <GarminSyncCard />
      <div
        className={'dropzone' + (over ? ' over' : '') + (running ? ' busy' : '')}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          start(Array.from(e.dataTransfer.files));
        }}
        onClick={() => !running && inputRef.current?.click()}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".fit,.FIT,.zip,.gz,application/zip,application/octet-stream"
          hidden
          onChange={(e) => {
            start(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />
        <div className="dropzone-title">{running ? 'Importazione in corso…' : 'Trascina qui i file o tocca per sceglierli'}</div>
        <div className="muted">
          File <b>.fit</b> o <b>.fit.gz</b>, oppure lo <b>ZIP intero</b> dell'export di Garmin Connect o di Strava. I doppioni
          vengono saltati.
        </div>
      </div>

      {prog && (
        <div className="card import-progress">
          {prog.phase === 'scan' && <p>Lettura degli archivi… {prog.current && <span className="muted">{prog.current}</span>}</p>}
          {prog.phase !== 'scan' && (
            <>
              <div className="progress">
                <div style={{ width: `${pct}%` }} />
              </div>
              <p>
                {prog.processed} di {prog.found} file {prog.current && <span className="muted">· {prog.current}</span>}
              </p>
            </>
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
            {prog.unsupported > 0 && (
              <li title="Per ora sono supportati solo i file FIT">
                <b>{prog.unsupported}</b> GPX/TCX ignorati
              </li>
            )}
            <li className={prog.errors.length ? 'error' : ''}>
              <b>{prog.errors.length}</b> errori
            </li>
          </ul>
          {running && (
            <button className="btn ghost small" onClick={() => abortRef.current?.abort()}>
              Interrompi
            </button>
          )}
          {prog.phase === 'done' && (
            <p>
              Fatto. <Link to="/">Vai alle uscite</Link>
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

      <div className="card help">
        <h3>Dove trovo i file</h3>
        <ul>
          <li>
            <b>Garmin Connect</b>: Account → Gestione dati → Esporta i tuoi dati. Arriva per email uno ZIP: trascinalo qui così
            com'è.
          </li>
          <li>
            <b>Strava</b>: Impostazioni → Il mio account → Scarica o elimina il tuo account → Richiedi archivio. Anche i nomi
            delle uscite vengono importati.
          </li>
          <li>
            <b>Singola uscita</b>: collega il Garmin al PC e prendi i file in <code>Garmin/Activity</code>.
          </li>
        </ul>
      </div>
    </div>
  );
}
