import {
  Bytes,
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocFromCache,
  getDocs,
  getDocsFromCache,
  getDocsFromServer,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentSnapshot,
} from 'firebase/firestore';
import { db } from '../firebase';
import type { Activity, Settings } from './types';
import { decodeStream, type Stream } from './stream';
import type { ParsedActivity } from './parseClient';
import { deleteActivityPhotos } from './photos';

/** Evento lanciato quando vengono importate uscite nuove: l'elenco si ricarica. */
export const ACTIVITIES_CHANGED = 'apex:activities-changed';
export const notifyActivitiesChanged = () => {
  actCache = null;
  window.dispatchEvent(new Event(ACTIVITIES_CHANGED));
};

/**
 * Elenco completo delle uscite tenuto in memoria per qualche minuto: lo usano la ricerca, l'analisi,
 * la curva di potenza di ogni uscita e i segmenti. Senza, ogni pagina rileggerebbe dal server centinaia di documenti.
 */
let actCache: { uid: string; at: number; p: Promise<Activity[]> } | null = null;
const CACHE_MS = 10 * 60_000;
/** Aggiorna l'uscita anche nella copia in memoria (null = cancellata). */
function patchCache(id: string, fields: Partial<Activity> | null) {
  if (fields) fields = { ...fields, updatedAt: fields.updatedAt ?? Date.now() };
  const c = actCache;
  if (!c) return;
  c.p = c.p.then((l) => (fields ? l.map((a) => (a.id === id ? { ...a, ...fields } : a)) : l.filter((a) => a.id !== id)));
}

/** Limite di un documento Firestore: 1 MiB. Teniamo margine. */
const PART_SIZE = 900_000;

const activitiesCol = (uid: string) => collection(db, 'users', uid, 'activities');
const streamDoc = (uid: string, id: string, part = 0) =>
  doc(db, 'users', uid, 'streams', part === 0 ? id : `${id}~${part}`);
const settingsDoc = (uid: string) => doc(db, 'users', uid, 'meta', 'settings');

export async function saveActivity(uid: string, summary: ParsedActivity, stream: Uint8Array): Promise<Activity> {
  const parts = Math.max(1, Math.ceil(stream.length / PART_SIZE));
  const now = Date.now();
  const act: Activity = { ...summary, streamParts: parts, streamBytes: stream.length, importedAt: now, updatedAt: now };
  const batch = writeBatch(db);
  for (let p = 0; p < parts; p++) {
    batch.set(streamDoc(uid, act.id, p), {
      part: p,
      parts,
      data: Bytes.fromUint8Array(stream.subarray(p * PART_SIZE, (p + 1) * PART_SIZE)),
    });
  }
  batch.set(doc(activitiesCol(uid), act.id), act);
  await batch.commit();
  actCache = null;
  return act;
}

/** Una traccia non cambia mai: se è già nella memoria del telefono non la riscarico. */
async function streamPart(uid: string, id: string, p: number): Promise<DocumentSnapshot> {
  const ref = streamDoc(uid, id, p);
  try {
    const s = await getDocFromCache(ref);
    if (s.exists()) return s;
  } catch {
    /* non in memoria */
  }
  return getDoc(ref);
}

export async function loadStream(uid: string, act: Activity): Promise<Stream> {
  const snaps = await Promise.all(Array.from({ length: act.streamParts }, (_, p) => streamPart(uid, act.id, p)));
  const chunks = snaps.map((s) => {
    if (!s.exists()) throw new Error('Dati dell\'uscita mancanti');
    return (s.data().data as Bytes).toUint8Array();
  });
  const total = chunks.reduce((a, c) => a + c.length, 0);
  const all = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    all.set(c, off);
    off += c.length;
  }
  return decodeStream(all);
}

export async function getActivity(uid: string, id: string): Promise<Activity | null> {
  // già nell'elenco in memoria: nessuna lettura
  const c = actCache;
  if (c && c.uid === uid) {
    const found = (await c.p.catch(() => [] as Activity[])).find((a) => a.id === id);
    if (found) return found;
  }
  const s = await getDoc(doc(activitiesCol(uid), id));
  return s.exists() ? (s.data() as Activity) : null;
}

/** Orari di inizio di tutte le uscite già salvate (per evitare doppioni). */
export async function allStartTimes(uid: string): Promise<number[]> {
  return (await allActivities(uid, true)).map((a) => a.startTime).sort((a, b) => a - b);
}

const syncKey = (uid: string) => `apex:acts-sync:${uid}`;
/** Margine sugli orologi dei vari dispositivi: rileggo anche le uscite cambiate nell'ultimo giorno. */
const CLOCK_MARGIN = 86_400_000;

/**
 * Elenco completo delle uscite spendendo il meno possibile:
 * le uscite già viste si leggono dalla memoria del telefono; dal server arrivano solo quelle nuove o cambiate
 * dall'ultima volta, più un conteggio per accorgersi di uscite cancellate altrove. Se qualcosa non torna, rilettura completa.
 */
async function syncActivities(uid: string): Promise<Activity[]> {
  const col = activitiesCol(uid);
  const saved = localStorage.getItem(syncKey(uid));
  if (saved != null) {
    try {
      const since = Math.max(0, Number(saved) - CLOCK_MARGIN);
      const cached = await getDocsFromCache(col);
      const [delta, count] = await Promise.all([
        getDocsFromServer(query(col, where('updatedAt', '>=', since))),
        getCountFromServer(col),
      ]);
      const map = new Map(cached.docs.map((d) => [d.id, d.data() as Activity]));
      for (const d of delta.docs) map.set(d.id, d.data() as Activity);
      if (map.size === count.data().count) return remember(uid, [...map.values()]);
    } catch {
      /* offline o memoria non disponibile: sotto */
    }
  }
  // prima volta (o qualcosa non torna): tutto dal server; offline Firestore risponde con la memoria del telefono
  const snap = await getDocs(col);
  const list = snap.docs.map((d) => d.data() as Activity);
  return snap.metadata.fromCache ? list : remember(uid, list);
}

function remember(uid: string, list: Activity[]): Activity[] {
  let max = 0;
  for (const a of list) if ((a.updatedAt ?? 0) > max) max = a.updatedAt!;
  localStorage.setItem(syncKey(uid), String(max));
  return list;
}

/** Tutte le uscite (solo i riepiloghi, senza stream). `fresh`: controlla comunque le novità sul server. */
export async function allActivities(uid: string, fresh = false): Promise<Activity[]> {
  const c = actCache;
  if (fresh || !c || c.uid !== uid || Date.now() - c.at > CACHE_MS) {
    const p = syncActivities(uid);
    const entry = { uid, at: Date.now(), p };
    actCache = entry;
    p.catch(() => {
      if (actCache === entry) actCache = null;
    });
  }
  // copia dell'elenco: chi lo riordina non tocca quello in memoria
  return [...(await actCache!.p)];
}

export async function renameActivity(uid: string, id: string, name: string) {
  await updateDoc(doc(activitiesCol(uid), id), { name, updatedAt: Date.now() });
  patchCache(id, { name });
}

export async function deleteActivity(uid: string, act: Activity) {
  const batch = writeBatch(db);
  for (let p = 0; p < act.streamParts; p++) batch.delete(streamDoc(uid, act.id, p));
  batch.delete(doc(activitiesCol(uid), act.id));
  await batch.commit();
  await deleteActivityPhotos(uid, act.id).catch(() => {});
  patchCache(act.id, null);
}

export async function getSettings(uid: string): Promise<Settings> {
  const s = await getDoc(settingsDoc(uid));
  return (s.data() as Settings | undefined) ?? {};
}

export async function saveSettings(uid: string, settings: Settings) {
  // solo i campi passati, sostituiti per intero (così si possono anche togliere i colori personalizzati)
  await setDoc(settingsDoc(uid), settings, { mergeFields: Object.keys(settings) });
}

/** Verifica che l'utente sia il proprietario (le regole negano tutto agli altri). */
export async function checkAccess(uid: string): Promise<'ok' | 'denied'> {
  try {
    await getDocsFromServer(query(activitiesCol(uid), limit(1)));
    return 'ok';
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === 'permission-denied') return 'denied';
    // offline o altro errore temporaneo: lasciamo entrare, la cache locale è comunque solo sua
    return 'ok';
  }
}


/** Salva l'indice delle celle di un'uscita importata prima che esistesse. */
export async function saveActivityCells(uid: string, id: string, cells: number[]) {
  await updateDoc(doc(activitiesCol(uid), id), { cells, updatedAt: Date.now() });
  patchCache(id, { cells });
}

/** Aggiorna alcuni campi di un'uscita (ricalcoli). */
export async function updateActivity(uid: string, id: string, fields: Partial<Activity>) {
  await updateDoc(doc(activitiesCol(uid), id), { ...fields, updatedAt: Date.now() } as Record<string, unknown>);
  patchCache(id, fields);
}
