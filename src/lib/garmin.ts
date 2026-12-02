// Sincronizzazione con Garmin Connect (Personal API) attraverso il ponte Cloudflare (cartella worker/).
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';
import cfg from '../garmin-config.json';
import { allStartTimes, notifyActivitiesChanged, saveActivity } from './db';
import { ParsePool } from './parseClient';
import type { Activity } from './types';

export const garminProxyUrl: string = (cfg.proxyUrl || '').replace(/\/+$/, '');
export const garminConfigured = !!garminProxyUrl;

const DUP_WINDOW = 120;
const PAGE = 100;

export interface GarminProgress {
  phase: 'list' | 'import' | 'done';
  /** Uscite trovate su Garmin finora. */
  listed: number;
  /** Uscite da scaricare (non ancora presenti in Apex). */
  toImport: number;
  processed: number;
  imported: number;
  duplicates: number;
  skipped: number;
  errors: { name: string; error: string }[];
  current?: string;
  /** Pausa per i limiti di Garmin: secondi rimanenti. */
  waiting?: number;
}

interface GarminMeta {
  /** ID Garmin già scaricati che non sono attività importabili: non li riscarichiamo. */
  skipped?: number[];
  historyDone?: boolean;
  lastSyncAt?: number;
}

interface GarminActivity {
  activityId: number;
  activityName?: string;
  startTimeGMT?: string;
  beginTimestamp?: number;
}

const metaDoc = (uid: string) => doc(db, 'users', uid, 'meta', 'garmin');

export async function getGarminMeta(uid: string): Promise<GarminMeta> {
  const s = await getDoc(metaDoc(uid));
  return (s.data() as GarminMeta | undefined) ?? {};
}

class ProxyError extends Error {
  constructor(public status: number, message: string, public retryAfter?: number) {
    super(message);
  }
}

async function call(path: string): Promise<Response> {
  if (!garminConfigured) throw new Error('Collegamento Garmin non configurato (lancia collega-garmin.bat)');
  const user = auth.currentUser;
  if (!user) throw new Error('Accesso richiesto');
  const token = await user.getIdToken();
  let res: Response;
  try {
    res = await fetch(garminProxyUrl + path, { headers: { Authorization: `Bearer ${token}` } });
  } catch {
    throw new ProxyError(0, 'Ponte Garmin non raggiungibile (sei online?)');
  }
  if (!res.ok) {
    let msg = `Errore ${res.status}`;
    try {
      const b = (await res.json()) as { error?: string; detail?: string };
      if (b.error) msg = b.error + (b.detail ? ` — ${b.detail}` : '');
    } catch {
      /* risposta non JSON */
    }
    const ra = Number(res.headers.get('retry-after'));
    throw new ProxyError(res.status, msg, Number.isFinite(ra) && ra > 0 ? ra : undefined);
  }
  return res;
}

/** Ripete in caso di troppe richieste (429) o errori temporanei, con attese crescenti. */
async function withRetry<T>(fn: () => Promise<T>, onWait: (s?: number) => void, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      const st = e instanceof ProxyError ? e.status : -1;
      const temporary = st === 429 || st === 0 || st >= 500;
      if (!temporary || attempt >= 5 || signal?.aborted || st === 503) throw e;
      const wait = (e as ProxyError).retryAfter ?? Math.min(300, 15 * 2 ** attempt);
      for (let s = wait; s > 0; s--) {
        if (signal?.aborted) throw e;
        onWait(s);
        await new Promise((r) => setTimeout(r, 1000));
      }
      onWait(undefined);
    }
  }
}

export async function garminPing(): Promise<void> {
  await call('/api/ping');
}

function startOf(a: GarminActivity): number | undefined {
  if (typeof a.beginTimestamp === 'number') return Math.round(a.beginTimestamp / 1000);
  if (a.startTimeGMT) {
    const t = Date.parse(a.startTimeGMT.replace(' ', 'T') + 'Z');
    if (Number.isFinite(t)) return Math.round(t / 1000);
  }
  return undefined;
}

/**
 * Scarica da Garmin le uscite che mancano in Apex.
 * mode 'all': scorre tutto lo storico. mode 'new': si ferma alla prima pagina senza novità.
 */
export async function syncGarmin(
  uid: string,
  mode: 'all' | 'new',
  onProgress: (p: GarminProgress) => void,
  signal?: AbortSignal,
): Promise<GarminProgress> {
  const prog: GarminProgress = {
    phase: 'list',
    listed: 0,
    toImport: 0,
    processed: 0,
    imported: 0,
    duplicates: 0,
    skipped: 0,
    errors: [],
  };
  const emit = () => onProgress({ ...prog, errors: [...prog.errors] });
  const onWait = (s?: number) => {
    prog.waiting = s;
    emit();
  };
  emit();

  const meta = await getGarminMeta(uid);
  const skippedIds = new Set(meta.skipped ?? []);
  const existing = await allStartTimes(uid);
  const isDup = (t: number) => {
    let lo = 0;
    let hi = existing.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const d = existing[mid] - t;
      if (Math.abs(d) <= DUP_WINDOW) return true;
      if (d < 0) lo = mid + 1;
      else hi = mid - 1;
    }
    return false;
  };
  const addExisting = (t: number) => {
    let i = existing.length;
    while (i > 0 && existing[i - 1] > t) i--;
    existing.splice(i, 0, t);
  };

  // 1) elenco (Garmin restituisce dalla più recente)
  const todo: GarminActivity[] = [];
  for (let start = 0; !signal?.aborted; start += PAGE) {
    const res = await withRetry(() => call(`/api/activities?start=${start}&limit=${PAGE}`), onWait, signal);
    const page = (await res.json()) as GarminActivity[];
    if (!Array.isArray(page) || page.length === 0) break;
    let fresh = 0;
    for (const a of page) {
      if (!a || typeof a.activityId !== 'number') continue;
      prog.listed++;
      const t = startOf(a);
      if (skippedIds.has(a.activityId)) continue;
      if (t != null && isDup(t)) {
        prog.duplicates++;
        continue;
      }
      todo.push(a);
      fresh++;
    }
    prog.toImport = todo.length;
    emit();
    if (page.length < PAGE) break;
    if (mode === 'new' && fresh === 0) break;
  }

  // 2) download e import, dalla più vecchia alla più recente
  todo.reverse();
  prog.phase = 'import';
  emit();
  const pool = new ParsePool(2);
  let newlySkipped = false;
  try {
    for (const a of todo) {
      if (signal?.aborted) break;
      const label = a.activityName || `Attività ${a.activityId}`;
      prog.current = label;
      emit();
      try {
        const res = await withRetry(() => call(`/api/activity/${a.activityId}/file`), onWait, signal);
        const fit = await firstFit(await res.blob());
        if (!fit) {
          prog.skipped++;
          skippedIds.add(a.activityId);
          newlySkipped = true;
        } else {
          const own = fit.byteOffset === 0 && fit.byteLength === fit.buffer.byteLength ? fit : fit.slice();
          const parsed = await pool.parse(`garmin-${a.activityId}.fit`, own);
          if (!parsed.ok) {
            if (parsed.skipped) {
              prog.skipped++;
              skippedIds.add(a.activityId);
              newlySkipped = true;
            } else prog.errors.push({ name: label, error: parsed.error });
          } else if (isDup(parsed.summary.startTime)) {
            prog.duplicates++;
          } else {
            const s = parsed.summary;
            s.source = 'garmin';
            s.sourceRef = String(a.activityId);
            if (a.activityName?.trim()) s.name = a.activityName.trim();
            await saveActivity(uid, s, parsed.stream);
            addExisting(s.startTime);
            prog.imported++;
            if (prog.imported % 10 === 0) notifyActivitiesChanged();
          }
        }
      } catch (e) {
        prog.errors.push({ name: label, error: (e as Error).message });
        // problemi del ponte o della chiave: inutile proseguire
        if (e instanceof ProxyError && (e.status === 401 || e.status === 403 || e.status === 502 || e.status === 503)) break;
      }
      prog.processed++;
      emit();
      if (newlySkipped && prog.processed % 20 === 0) {
        await saveMeta(uid, { skipped: [...skippedIds] });
        newlySkipped = false;
      }
    }
  } finally {
    pool.terminate();
  }

  const done = !signal?.aborted && prog.processed === todo.length;
  await saveMeta(uid, {
    skipped: [...skippedIds],
    lastSyncAt: Date.now(),
    ...(mode === 'all' && done ? { historyDone: true } : {}),
  });
  if (prog.imported > 0) notifyActivitiesChanged();
  prog.phase = 'done';
  prog.current = undefined;
  prog.waiting = undefined;
  emit();
  return prog;
}

async function saveMeta(uid: string, m: GarminMeta) {
  await setDoc(metaDoc(uid), m, { merge: true });
}

/** Garmin manda uno ZIP con dentro il file originale; prendiamo il primo .fit. */
async function firstFit(blob: Blob): Promise<Uint8Array | null> {
  const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
  // non è uno ZIP: magari è già il FIT ("..FIT" all'offset 8)
  if (!(head[0] === 0x50 && head[1] === 0x4b)) return new Uint8Array(await blob.arrayBuffer());
  // la libreria degli ZIP si carica solo quando serve: l'avvio dell'app resta leggero
  const { BlobReader, Uint8ArrayWriter, ZipReader, configure } = await import('@zip.js/zip.js');
  configure({ useWebWorkers: false });
  const reader = new ZipReader(new BlobReader(blob));
  try {
    for (const e of await reader.getEntries()) {
      if (!e.directory && /\.fit$/i.test(e.filename)) return await e.getData!(new Uint8ArrayWriter());
    }
    return null;
  } finally {
    await reader.close();
  }
}

const ymd = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 10);

/**
 * Giri (lap) di un'uscita importata prima che l'app li leggesse: riscarico da Garmin il file originale.
 * Restituisce [] se Garmin non ha l'uscita o non ci sono giri; lancia un errore se Garmin non risponde.
 */
export async function fetchGarminLaps(act: Activity): Promise<number[]> {
  let id = act.source === 'garmin' && act.sourceRef && /^\d+$/.test(act.sourceRef) ? act.sourceRef : null;
  if (!id) {
    // uscita arrivata da file: la cerco fra quelle di Garmin dello stesso giorno (±1)
    const day = act.startTime + (act.tzOffset ?? 0);
    const res = await call(`/api/activities?startDate=${ymd(day - 86400)}&endDate=${ymd(day + 86400)}&limit=50`);
    const list = (await res.json()) as GarminActivity[];
    const hit = Array.isArray(list)
      ? list.find((a) => a && typeof a.activityId === 'number' && Math.abs((startOf(a) ?? -1e12) - act.startTime) <= DUP_WINDOW)
      : undefined;
    if (!hit) return [];
    id = String(hit.activityId);
  }
  const res = await call(`/api/activity/${id}/file`);
  const fit = await firstFit(await res.blob());
  if (!fit) return [];
  const pool = new ParsePool(1);
  try {
    const own = fit.byteOffset === 0 && fit.byteLength === fit.buffer.byteLength ? fit : fit.slice();
    const parsed = await pool.parse(`garmin-${id}.fit`, own);
    if (!parsed.ok) return [];
    // stesso inizio dell'uscita salvata: altrimenti i tempi dei giri non tornerebbero
    if (Math.abs(parsed.summary.startTime - act.startTime) > 2) return [];
    return parsed.summary.laps ?? [];
  } finally {
    pool.terminate();
  }
}
