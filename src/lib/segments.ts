// Segmenti: tratti di strada creati da un'uscita, riconosciuti automaticamente in tutte le altre.
import {
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getCountFromServer,
  getDocs,
  increment,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';
import { allActivities, loadStream, saveActivityCells } from './db';
import { cellsAround, trackCells } from './cells';
import { derive, rangeStats } from './metrics';
import type { Stream } from './stream';
import type { Activity } from './types';

export interface Segment {
  id: string;
  name: string;
  createdAt: number;
  /** Uscita da cui è stato creato. */
  fromActivity: string;
  distance: number;
  elevGain: number;
  /** Pendenza media (%). */
  avgGrade: number;
  /** [lat, lng, lat, lng, ...] a passo costante (step metri). */
  points: number[];
  step: number;
  /** [sud, ovest, nord, est] */
  bbox: [number, number, number, number];
  /** Vecchio sistema (non più usato): uscite importate fino a questo istante già controllate. */
  scannedAt: number;
  /** Uscite già controllate per questo segmento (id). */
  checked?: string[];
  /** Uscite passate vicino al segmento ma senza passaggio contato, con il motivo (per capire le differenze con Strava). */
  misses?: Miss[];
  /** Versione del formato dei passaggi (vedi EFFORTS_VERSION). */
  v?: number;
  effortCount?: number;
  bestTime?: number;
}

export interface Miss {
  id: string;
  name: string;
  startTime: number;
  tzOffset?: number;
  why: string;
}

/** Un passaggio su un segmento (ogni volta che lo si percorre). */
export interface Effort {
  /** "{id uscita}_{indice di partenza}" (è anche l'id del documento). */
  id: string;
  activityId: string;
  activityName: string;
  /** Inizio del passaggio, secondi epoch. */
  startTime: number;
  tzOffset?: number;
  elapsed: number;
  avgSpeed: number;
  maxSpeed?: number;
  avgPower?: number;
  maxPower?: number;
  np?: number;
  avgHr?: number;
  maxHr?: number;
  avgCad?: number;
  vam?: number;
  /** Indici nello stream dell'uscita. */
  a: number;
  b: number;
}

/** Distanza del punto di partenza/arrivo per riconoscere un passaggio (m). */
const END_RADIUS = 50;
/** Scostamento massimo dalla traccia del segmento (m). */
const CORRIDOR = 50;
/** Quota minima dei punti del segmento che il passaggio deve toccare. */
const MIN_COVER = 0.85;

/**
 * Distanza progressiva calcolata dal GPS. La uso al posto di quella registrata dal ciclocomputer,
 * che col sensore di velocità (circonferenza della ruota sbagliata) può differire anche del 10-20%.
 */
function gpsDistance(lat: Float64Array, lng: Float64Array): Float64Array {
  // Conto solo gli spostamenti di almeno 15 m dall'ultimo punto fermo: così il "tremolio" del GPS
  // (soprattutto in salita, piano) non gonfia la distanza.
  const out = new Float64Array(lat.length);
  let anchor = 0;
  let total = 0;
  for (let i = 1; i < lat.length; i++) {
    const k = Math.cos((lat[i] * Math.PI) / 180) * 111_195;
    const dx = (lng[i] - lng[anchor]) * k;
    const dy = (lat[i] - lat[anchor]) * 111_195;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (Number.isFinite(d) && d >= 15) {
      total += d;
      anchor = i;
    }
    out[i] = total;
  }
  return out;
}

const segmentsCol = (uid: string) => collection(db, 'users', uid, 'segments');
const segmentDoc = (uid: string, id: string) => doc(db, 'users', uid, 'segments', id);
const effortsCol = (uid: string, sid: string) => collection(db, 'users', uid, 'segments', sid, 'efforts');

const segStart = (s: Segment): [number, number] => [s.points[0], s.points[1]];
const segEnd = (s: Segment): [number, number] => [s.points[s.points.length - 2], s.points[s.points.length - 1]];

/** Crea il segmento dal tratto a..b di un'uscita (indici dello stream). */
export function buildSegment(name: string, act: Activity, s: Stream, a: number, b: number): Omit<Segment, 'id'> {
  if (!s.lat || !s.lng || !s.dist) throw new Error('Questa uscita non ha la traccia GPS');
  if (b <= a) throw new Error('Tratto non valido');
  const distance = s.dist[b] - s.dist[a];
  if (distance < 100) throw new Error('Il tratto è troppo corto (minimo 100 m)');
  const step = Math.max(10, distance / 400);
  const points: number[] = [];
  let j = a;
  for (let d = 0; d <= distance; d += step) {
    const target = s.dist[a] + d;
    while (j < b && s.dist[j + 1] <= target) j++;
    const k = j < b ? j + 1 : j;
    const span = s.dist[k] - s.dist[j];
    const f = span > 0 ? (target - s.dist[j]) / span : 0;
    points.push(+(s.lat[j] + (s.lat[k] - s.lat[j]) * f).toFixed(6), +(s.lng[j] + (s.lng[k] - s.lng[j]) * f).toFixed(6));
  }
  points.push(+s.lat[b].toFixed(6), +s.lng[b].toFixed(6));
  let S = 90, W = 180, N = -90, E = -180;
  for (let i = 0; i < points.length; i += 2) {
    S = Math.min(S, points[i]);
    N = Math.max(N, points[i]);
    W = Math.min(W, points[i + 1]);
    E = Math.max(E, points[i + 1]);
  }
  const d = derive(s);
  const r = rangeStats(s, d, a, b);
  const alt = d.altS ?? s.alt;
  const dAlt = alt ? alt[b] - alt[a] : 0;
  return {
    name,
    createdAt: Date.now(),
    fromActivity: act.id,
    distance: Math.round(distance),
    elevGain: Math.round(r.elevGain || 0),
    avgGrade: +((dAlt / distance) * 100).toFixed(1),
    points,
    step,
    bbox: [S, W, N, E],
    scannedAt: 0,
  };
}

/**
 * Distanza (m) del punto (pLat, pLng) dal tratto di traccia tra i campioni i e i+1.
 * Serve con la registrazione "smart" dei Garmin, dove tra un punto e l'altro ci possono essere 50-100 m.
 * Restituisce anche f (0..1): dove cade la proiezione lungo il tratto.
 */
function edgeDist(lat: Float64Array, lng: Float64Array, i: number, pLat: number, pLng: number): { d: number; f: number } {
  const j = i + 1 < lat.length ? i + 1 : i;
  const k = Math.cos((pLat * Math.PI) / 180) * 111_195;
  const ax = (lng[i] - pLng) * k;
  const ay = (lat[i] - pLat) * 111_195;
  const bx = (lng[j] - pLng) * k;
  const by = (lat[j] - pLat) * 111_195;
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy;
  const f = len2 > 0 ? Math.max(0, Math.min(1, -(ax * vx + ay * vy) / len2)) : 0;
  const x = ax + vx * f;
  const y = ay + vy * f;
  return { d: Math.sqrt(x * x + y * y), f };
}

/** Trova i passaggi sul segmento in uno stream: coppie di indici [a, b]. */
export function findEfforts(seg: Segment, s: Stream): { a: number; b: number }[] {
  const { lat, lng } = s;
  if (!lat || !lng || s.n < 2) return [];
  const dist = gpsDistance(lat, lng);
  const [sLat, sLng] = segStart(seg);
  const [eLat, eLng] = segEnd(seg);
  const out: { a: number; b: number }[] = [];
  const last = s.n - 1;
  let i = 0;
  while (i < last) {
    // prossimo avvicinamento alla partenza: il punto più vicino di quel passaggio
    let a = -1;
    let bestA = Infinity;
    for (; i < last; i++) {
      const { d, f } = edgeDist(lat, lng, i, sLat, sLng);
      if (d < END_RADIUS) {
        if (d < bestA) {
          bestA = d;
          a = f > 0.5 ? i + 1 : i;
        }
      } else if (a >= 0) break;
    }
    if (a < 0) break;
    // arrivo: dopo almeno il 70% della lunghezza, entro il 150% + 200 m
    // (largo di proposito: a scartare i percorsi sbagliati ci pensa il controllo sulla traccia)
    const minD = dist[a] + seg.distance * 0.7;
    const maxD = dist[a] + seg.distance * 1.5 + 200;
    let b = -1;
    let bestB = Infinity;
    for (let j = a; j < last && dist[j] <= maxD; j++) {
      if (dist[j + 1] < minD) continue;
      const { d, f } = edgeDist(lat, lng, j, eLat, eLng);
      if (d < END_RADIUS) {
        if (d < bestB) {
          bestB = d;
          b = f > 0.5 ? j + 1 : j;
        }
      } else if (b >= 0) break;
    }
    if (b > a && followsPath(seg, lat, lng, dist, a, b)) {
      out.push({ a, b });
      i = Math.max(i, b);
    }
  }
  return out;
}

/** Il tratto a..b dello stream segue la traccia del segmento? */
function followsPath(seg: Segment, lat: Float64Array, lng: Float64Array, dist: Float64Array, a: number, b: number): boolean {
  const m = seg.points.length / 2;
  const from = Math.max(0, a - 1);
  const to = Math.min(lat.length - 1, b + 1);
  let p = from;
  let hits = 0;
  for (let k = 0; k < m; k++) {
    const pl = seg.points[2 * k];
    const pg = seg.points[2 * k + 1];
    const limit = dist[a] + Math.min(k * seg.step, seg.distance) * 1.5 + 250;
    let best = Infinity;
    let bestQ = p;
    for (let q = p; q < to && dist[q] <= limit; q++) {
      const { d } = edgeDist(lat, lng, q, pl, pg);
      if (d < best) {
        best = d;
        bestQ = q;
      }
    }
    if (best < CORRIDOR) {
      hits++;
      p = bestQ;
    }
  }
  return hits / m >= MIN_COVER;
}

/**
 * Versione del formato dei passaggi: con la 2 si salvano tutti i passaggi, non solo il migliore;
 * con la 3 si riconoscono anche le tracce con pochi punti (registrazione "smart"); con la 4 si usa la distanza GPS,
 * tolleranze più larghe e l'elenco delle uscite già controllate; con la 5 si annotano le uscite vicine non contate.
 * Cambiandola, i segmenti si ricontrollano da capo.
 */
export const EFFORTS_VERSION = 5;

/**
 * Perché un'uscita che passa vicino al segmento non ha (tutti) i passaggi? null se non c'entra.
 * found = passaggi riconosciuti nell'uscita.
 */
export function missReason(seg: Segment, s: Stream, found: number): string | null {
  const { lat, lng } = s;
  if (!lat || !lng || s.n < 2) return null;
  const dist = gpsDistance(lat, lng);
  const [sLat, sLng] = segStart(seg);
  const [eLat, eLng] = segEnd(seg);
  const dEndAt = new Float64Array(s.n);
  let dS = Infinity;
  let dE = Infinity;
  const entries: number[] = [];
  let inside = false;
  for (let i = 0; i < s.n - 1; i++) {
    const ds = edgeDist(lat, lng, i, sLat, sLng).d;
    const de = (dEndAt[i] = edgeDist(lat, lng, i, eLat, eLng).d);
    if (ds < dS) dS = ds;
    if (de < dE) dE = de;
    // ogni volta che entra nel raggio della partenza (esce quando si allontana del doppio)
    if (!inside && ds < END_RADIUS) {
      inside = true;
      entries.push(i);
    } else if (inside && ds > END_RADIUS * 2) inside = false;
  }
  // passaggi "in avanti": dopo la partenza arriva all'arrivo entro una distanza ragionevole
  let forward = 0;
  for (const i of entries) {
    const maxD = dist[i] + seg.distance * 1.5 + 200;
    for (let j = i; j < s.n - 1 && dist[j] <= maxD; j++)
      if (dist[j] >= dist[i] + seg.distance * 0.5 && dEndAt[j] < END_RADIUS) {
        forward++;
        break;
      }
  }
  const m = (d: number) => `${Math.round(d)} m`;
  if (found > 0) return forward > found ? `fa il segmento ${forward} volte, contati ${found} passaggi` : null;
  if (dS > 300 && dE > 300) return null;
  if (dS > END_RADIUS && dE > END_RADIUS) return `passa a ${m(dS)} dalla partenza e a ${m(dE)} dall'arrivo`;
  if (dS > END_RADIUS) return `passa a ${m(dS)} dalla partenza (serve meno di ${END_RADIUS} m)`;
  if (dE > END_RADIUS) return `passa a ${m(dE)} dall'arrivo (serve meno di ${END_RADIUS} m)`;
  if (!forward) return 'passa da partenza e arrivo, ma nel senso opposto o non di seguito';
  return "va dalla partenza all'arrivo, ma in mezzo la traccia si scosta dal segmento";
}

/** Tutti i passaggi del segmento in un'uscita, in ordine di percorrenza. */
export function effortsIn(seg: Segment, act: Activity, s: Stream): Effort[] {
  const found = findEfforts(seg, s);
  if (!found.length) return [];
  const d = derive(s);
  const out: Effort[] = [];
  for (const { a, b } of found) {
    const elapsed = s.t[b] - s.t[a];
    if (elapsed <= 0) continue;
    const r = rangeStats(s, d, a, b);
    const e: Effort = {
      id: `${act.id}_${a}`,
      activityId: act.id,
      activityName: act.name,
      startTime: Math.round(act.startTime + s.t[a]),
      elapsed: Math.round(elapsed),
      avgSpeed: seg.distance / elapsed,
      a,
      b,
    };
    if (act.tzOffset != null) e.tzOffset = act.tzOffset;
    if (s.pow && Number.isFinite(r.avgPower)) e.avgPower = Math.round(r.avgPower);
    if (s.pow && Number.isFinite(r.maxPower)) e.maxPower = Math.round(r.maxPower);
    if (s.pow && Number.isFinite(r.np)) e.np = Math.round(r.np);
    if (s.hr && Number.isFinite(r.avgHr)) e.avgHr = Math.round(r.avgHr);
    if (s.hr && Number.isFinite(r.maxHr)) e.maxHr = Math.round(r.maxHr);
    if (s.cad && Number.isFinite(r.avgCad)) e.avgCad = Math.round(r.avgCad);
    if (Number.isFinite(r.vam) && r.vam > 0) e.vam = Math.round(r.vam);
    if (Number.isFinite(r.maxSpeed)) e.maxSpeed = r.maxSpeed;
    out.push(e);
  }
  return out;
}

const overlaps = (x: [number, number, number, number], y: [number, number, number, number], m = 0.001) =>
  x[0] - m <= y[2] && y[0] - m <= x[2] && x[1] - m <= y[3] && y[1] - m <= x[3];

/**
 * L'uscita può passare sul segmento? Controllo veloce senza scaricare la traccia:
 * riquadro e, se l'uscita ha l'indice delle celle, passaggio vicino a partenza e arrivo.
 */
export function mayContain(seg: Segment, act: Activity): boolean {
  if (!act.bbox || !act.hasGps || !overlaps(seg.bbox, act.bbox)) return false;
  if (!act.cells) return true;
  const has = new Set(act.cells);
  const [sLat, sLng] = segStart(seg);
  const [eLat, eLng] = segEnd(seg);
  return cellsAround(sLat, sLng).some((c) => has.has(c)) && cellsAround(eLat, eLng).some((c) => has.has(c));
}

// ---------- Firestore ----------

export async function createSegment(uid: string, data: Omit<Segment, 'id'>): Promise<string> {
  const ref = doc(segmentsCol(uid));
  await setDoc(ref, { ...data, id: ref.id, v: EFFORTS_VERSION });
  return ref.id;
}

export async function listSegments(uid: string): Promise<Segment[]> {
  const snap = await getDocs(query(segmentsCol(uid), orderBy('createdAt', 'desc')));
  return snap.docs.map((d) => d.data() as Segment);
}

export async function getSegment(uid: string, id: string): Promise<Segment | null> {
  const s = await getDoc(segmentDoc(uid, id));
  return s.exists() ? (s.data() as Segment) : null;
}

export async function renameSegment(uid: string, id: string, name: string) {
  await updateDoc(segmentDoc(uid, id), { name });
}

const withId = (d: { id: string; data: () => unknown }): Effort => ({ ...(d.data() as Effort), id: d.id });

/**
 * Classifiche dei segmenti tenute in memoria (dal più veloce): si scaricano dal server una volta sola,
 * poi ogni passaggio salvato le aggiorna qui. Così la ricerca, la pagina del segmento e le uscite non le rileggono.
 */
const effortCache = new Map<string, Effort[]>();
const byTime = (x: Effort, y: Effort) => x.elapsed - y.elapsed;

/** La classifica in memoria, se c'è e (quando si sa) ha il numero giusto di passaggi. */
function cachedEfforts(sid: string, expect?: number | null): Effort[] | null {
  const c = effortCache.get(sid);
  return c && (expect == null || expect === c.length) ? c : null;
}

/** Passaggi dal più veloce. `expect`: quanti dovrebbero essere (dal segmento); se la memoria non torna, si riscarica. */
export async function listEfforts(uid: string, sid: string, expect?: number | null): Promise<Effort[]> {
  const c = cachedEfforts(sid, expect);
  if (c) return [...c];
  const snap = await getDocs(query(effortsCol(uid, sid), orderBy('elapsed', 'asc')));
  const list = snap.docs.map(withId);
  effortCache.set(sid, list);
  return [...list];
}

function addToCache(sid: string, list: Effort[]) {
  const c = effortCache.get(sid);
  if (!c) return;
  const ids = new Set(list.map((e) => e.id));
  effortCache.set(sid, c.filter((e) => !ids.has(e.id)).concat(list).sort(byTime));
}

async function deleteEfforts(uid: string, sid: string) {
  effortCache.set(sid, []);
  const snap = await getDocs(effortsCol(uid, sid));
  for (let i = 0; i < snap.docs.length; i += 400) {
    const batch = writeBatch(db);
    snap.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
}

export async function deleteSegment(uid: string, sid: string) {
  await deleteEfforts(uid, sid);
  effortCache.delete(sid);
  await deleteDoc(segmentDoc(uid, sid));
}

async function saveEfforts(uid: string, sid: string, list: Effort[]) {
  if (!list.length) return;
  const batch = writeBatch(db);
  for (const e of list) batch.set(doc(effortsCol(uid, sid), e.id), e);
  await batch.commit();
  addToCache(sid, list);
}

/** Aggiorna numero di passaggi e miglior tempo del segmento (dalla classifica in memoria). */
async function refreshSummary(uid: string, sid: string, extra: Partial<Segment> = {}) {
  const efforts = await listEfforts(uid, sid);
  await updateDoc(segmentDoc(uid, sid), {
    ...extra,
    effortCount: efforts.length,
    bestTime: efforts[0]?.elapsed ?? null,
  });
}

export interface ScanProgress {
  total: number;
  done: number;
  found: number;
}

/** Il segmento va ricontrollato da capo? (passaggi salvati nel formato vecchio) */
export const needsFullScan = (seg: Segment) => (seg.v ?? 1) < EFFORTS_VERSION;

/**
 * Cerca il segmento nelle uscite importate dopo l'ultimo controllo (o in tutte, con full).
 * Scarica solo gli stream delle uscite che passano nella zona.
 */
export async function scanSegment(
  uid: string,
  seg: Segment,
  onProgress: (p: ScanProgress) => void,
  opts: { full?: boolean; signal?: AbortSignal } = {},
): Promise<ScanProgress> {
  const full = opts.full || needsFullScan(seg);
  if (full) {
    await deleteEfforts(uid, seg.id);
    await updateDoc(segmentDoc(uid, seg.id), { checked: [], misses: [] });
  }
  // Controllo ogni uscita della zona non ancora controllata, qualunque sia l'ordine in cui è stata importata.
  const checked = new Set(full ? [] : seg.checked ?? []);
  // la classifica attuale in memoria (una lettura sola), poi la aggiorno man mano
  if (!full) await listEfforts(uid, seg.id, seg.effortCount);
  const acts = await allActivities(uid);
  // Tutte le uscite con il GPS, nessuna esclusa in anticipo: più lento la prima volta, ma non salta niente.
  const todo = acts.filter((a) => !checked.has(a.id) && a.hasGps);
  // salvo man mano le uscite controllate: se la ricerca si interrompe, riparte da dove era
  let pending: string[] = [];
  let misses: Miss[] = [];
  const flush = async () => {
    if (!pending.length && !misses.length) return;
    const ids = pending;
    const ms = misses;
    pending = [];
    misses = [];
    const upd: Record<string, unknown> = {};
    if (ids.length) upd.checked = arrayUnion(...ids);
    if (ms.length) upd.misses = arrayUnion(...ms);
    await updateDoc(segmentDoc(uid, seg.id), upd).catch(() => {});
  };
  const prog: ScanProgress = { total: todo.length, done: 0, found: 0 };
  onProgress({ ...prog });
  // Più uscite alla volta: lo scaricamento è la parte lenta.
  let next = 0;
  const worker = async () => {
    while (next < todo.length && !opts.signal?.aborted) {
      const act = todo[next++];
      try {
        const s = await loadStream(uid, act);
        // Uscita importata prima dell'indice: lo aggiungo, così le prossime ricerche la scartano subito.
        if (!act.cells && s.lat && s.lng) saveActivityCells(uid, act.id, trackCells(s.lat, s.lng)).catch(() => {});
        const list = effortsIn(seg, act, s);
        await saveEfforts(uid, seg.id, list);
        prog.found += list.length;
        pending.push(act.id);
        const why = missReason(seg, s, list.length);
        if (why) {
          const m: Miss = { id: act.id, name: act.name, startTime: act.startTime, why };
          if (act.tzOffset != null) m.tzOffset = act.tzOffset;
          misses.push(m);
        }
      } catch {
        /* uscita illeggibile: la riproverà la prossima ricerca */
      }
      prog.done++;
      onProgress({ ...prog });
      if (pending.length >= 20) await flush();
    }
  };
  await Promise.all(Array.from({ length: Math.min(SCAN_PARALLEL, todo.length) }, worker));
  await flush();
  // niente da controllare: nessuna scrittura
  if (full || todo.length) await refreshSummary(uid, seg.id, { v: EFFORTS_VERSION });
  return prog;
}

/**
 * Dopo un'importazione (Garmin o file) cerca i segmenti nelle uscite nuove, uno alla volta,
 * così classifiche e conteggi sono già aggiornati quando si apre un segmento.
 */
export async function scanNewRides(uid: string) {
  for (const seg of await listSegments(uid)) await startScan(uid, seg).catch(() => {});
}

const SCAN_PARALLEL = 6;

// ---------- Ricerca in sottofondo ----------
// La ricerca continua anche se si esce dalla pagina del segmento; la pagina, quando c'è, ne mostra l'avanzamento.

interface ScanJob {
  progress: ScanProgress | null;
  promise: Promise<void>;
  ac: AbortController;
}
const jobs = new Map<string, ScanJob>();
type ScanWatcher = (p: ScanProgress | null, running: boolean) => void;
/** Chi segue ogni segmento: resta anche fra una ricerca e l'altra (es. pagina aperta mentre arriva un'uscita nuova). */
const watchers = new Map<string, Set<ScanWatcher>>();

/** Avvia (o riprende, se è già in corso) la ricerca del segmento nelle uscite. */
export function startScan(uid: string, seg: Segment, full = false): Promise<void> {
  const running = jobs.get(seg.id);
  if (running && !full) return running.promise;
  running?.ac.abort();
  const job: ScanJob = { progress: null, promise: Promise.resolve(), ac: new AbortController() };
  const emit = (on: boolean) => watchers.get(seg.id)?.forEach((l) => l(job.progress, on));
  job.promise = scanSegment(
    uid,
    seg,
    (p) => {
      job.progress = p;
      emit(true);
    },
    { full, signal: job.ac.signal },
  )
    .then(() => undefined)
    .finally(() => {
      // una ricerca interrotta da una nuova non deve far credere che sia tutto finito
      if (jobs.get(seg.id) !== job) return;
      jobs.delete(seg.id);
      emit(false);
    });
  jobs.set(seg.id, job);
  emit(true);
  return job.promise;
}

/** Segue l'avanzamento della ricerca di un segmento. Restituisce la funzione per smettere. */
export function watchScan(sid: string, cb: ScanWatcher): () => void {
  let set = watchers.get(sid);
  if (!set) watchers.set(sid, (set = new Set()));
  set.add(cb);
  const job = jobs.get(sid);
  if (job) cb(job.progress, true);
  return () => {
    set!.delete(cb);
    if (!set!.size) watchers.delete(sid);
  };
}

export const isScanning = (sid: string) => jobs.has(sid);

export function stopScan(sid: string) {
  jobs.get(sid)?.ac.abort();
}

export interface ActivityEffort {
  segment: Segment;
  effort: Effort;
  /** Posizione nella classifica personale (1 = record). */
  rank: number;
  of: number;
}

/** Tutti i passaggi sui segmenti in un'uscita (calcolandoli al volo se l'uscita è più recente dell'ultimo controllo). */
export async function effortsForActivity(uid: string, act: Activity, s: Stream): Promise<ActivityEffort[]> {
  const segs = act.hasGps ? await listSegments(uid) : [];
  // I segmenti lontani dall'uscita non hanno passaggi: nessuna lettura dal server per quelli. Gli altri in parallelo.
  const near = segs.filter((seg) => !act.bbox || overlaps(seg.bbox, act.bbox, 0.002));
  const lists = await Promise.all(near.map((seg) => effortsOn(uid, seg, act, s)));
  return lists.flat().sort((x, y) => x.effort.a - y.effort.a);
}

async function effortsOn(uid: string, seg: Segment, act: Activity, s: Stream): Promise<ActivityEffort[]> {
  const out: ActivityEffort[] = [];
  {
    let mine: Effort[];
    const stale = needsFullScan(seg);
    let count = seg.effortCount ?? 0;
    if (!stale && (seg.checked ?? []).includes(act.id)) {
      const c = cachedEfforts(seg.id, seg.effortCount);
      if (c) mine = c.filter((e) => e.activityId === act.id);
      else {
        const snap = await getDocs(query(effortsCol(uid, seg.id), where('activityId', '==', act.id)));
        mine = snap.docs.map(withId);
      }
    } else {
      mine = effortsIn(seg, act, s);
      if (!stale) {
        if (mine.length) await saveEfforts(uid, seg.id, mine);
        await updateDoc(segmentDoc(uid, seg.id), { checked: arrayUnion(act.id) }).catch(() => {});
        if (mine.length) {
          if (cachedEfforts(seg.id)) await refreshSummary(uid, seg.id);
          else {
            // senza classifica in memoria aggiorno il riepilogo senza rileggerla
            const best = Math.min(...mine.map((e) => e.elapsed), seg.bestTime ?? Infinity);
            await updateDoc(segmentDoc(uid, seg.id), { effortCount: increment(mine.length), bestTime: best });
          }
          count += mine.length;
        }
      }
    }
    if (!mine.length) return out;
    const all = stale ? mine.slice().sort(byTime) : cachedEfforts(seg.id);
    for (const e of mine) {
      let rank: number;
      if (all) {
        const idx = all.findIndex((x) => x.id === e.id);
        rank = idx >= 0 ? idx + 1 : all.filter((x) => x.elapsed < e.elapsed).length + 1;
      } else {
        // posizione in classifica con un conteggio sul server (costa una lettura, non tutta la classifica)
        const n = await getCountFromServer(query(effortsCol(uid, seg.id), where('elapsed', '<', e.elapsed)));
        rank = n.data().count + 1;
      }
      out.push({ segment: seg, effort: e, rank, of: Math.max(all ? all.length : count, rank) });
    }
  }
  return out;
}
