import { Decoder, Stream as FitStream, type RecordMesg } from '@garmin/fitsdk';
import type { Stream } from './stream';
import { haversine } from './metrics';

export interface ParsedFit {
  stream: Stream;
  startTime: number;
  tzOffset?: number;
  sport: string;
  subSport?: string;
  device?: string;
  totalAscent?: number;
  /** Inizio di ogni giro (lap), in secondi dall'inizio della registrazione. */
  laps?: number[];
}

export class NotAnActivityError extends Error {}

const SEMI = 180 / 2 ** 31;

export function parseFit(bytes: Uint8Array): ParsedFit {
  const fs = FitStream.fromByteArray(bytes);
  if (!Decoder.isFIT(fs)) throw new NotAnActivityError('Non è un file FIT');
  const decoder = new Decoder(fs);
  const { messages, errors } = decoder.read({
    applyScaleAndOffset: true,
    expandComponents: true,
    expandSubFields: true,
    convertTypesToStrings: true,
    convertDateTimesToDates: true,
    mergeHeartRates: true,
  });
  const fileType = messages.fileIdMesgs?.[0]?.type;
  if (fileType && fileType !== 'activity') throw new NotAnActivityError(`File FIT di tipo "${fileType}"`);
  const recs = (messages.recordMesgs ?? []).filter((r) => r.timestamp instanceof Date);
  if (recs.length < 2) {
    if (errors.length) throw errors[0];
    throw new NotAnActivityError('Nessun dato registrato');
  }

  // ordina e unisci campioni con lo stesso timestamp
  recs.sort((a, b) => +a.timestamp! - +b.timestamp!);
  const merged: RecordMesg[] = [];
  for (const r of recs) {
    const last = merged[merged.length - 1];
    if (last && +last.timestamp! === +r.timestamp!) Object.assign(last, r);
    else merged.push({ ...r });
  }

  const n = merged.length;
  const t0 = +merged[0].timestamp! / 1000;
  const t = new Float64Array(n);
  const ch = {
    dist: new Float64Array(n).fill(NaN),
    lat: new Float64Array(n).fill(NaN),
    lng: new Float64Array(n).fill(NaN),
    alt: new Float64Array(n).fill(NaN),
    hr: new Float64Array(n).fill(NaN),
    cad: new Float64Array(n).fill(NaN),
    pow: new Float64Array(n).fill(NaN),
    spd: new Float64Array(n).fill(NaN),
    temp: new Float64Array(n).fill(NaN),
  };
  for (let i = 0; i < n; i++) {
    const r = merged[i] as RecordMesg & { enhancedAltitude?: number; enhancedSpeed?: number };
    t[i] = +r.timestamp! / 1000 - t0;
    if (r.positionLat != null && r.positionLong != null) {
      const la = r.positionLat * SEMI;
      const lo = r.positionLong * SEMI;
      if (Math.abs(la) <= 90 && Math.abs(lo) <= 180 && !(la === 0 && lo === 0)) {
        ch.lat[i] = la;
        ch.lng[i] = lo;
      }
    }
    const alt = r.enhancedAltitude ?? r.altitude;
    if (alt != null && alt > -500 && alt < 9000) ch.alt[i] = alt;
    if (r.distance != null) ch.dist[i] = r.distance;
    const spd = r.enhancedSpeed ?? r.speed;
    if (spd != null && spd < 50) ch.spd[i] = spd;
    if (r.heartRate != null && r.heartRate > 0) ch.hr[i] = r.heartRate;
    if (r.cadence != null) ch.cad[i] = r.cadence;
    if (r.power != null && r.power < 4000) ch.pow[i] = r.power;
    if (r.temperature != null) ch.temp[i] = r.temperature;
  }

  const has = (a: Float64Array) => a.some(Number.isFinite);
  const stream: Stream = { n, t };

  if (has(ch.lat)) {
    fill(ch.lat);
    fill(ch.lng);
    stream.lat = ch.lat;
    stream.lng = ch.lng;
  }
  if (has(ch.dist)) {
    fill(ch.dist, 0);
    // la distanza non può diminuire
    for (let i = 1; i < n; i++) if (ch.dist[i] < ch.dist[i - 1]) ch.dist[i] = ch.dist[i - 1];
    stream.dist = ch.dist;
  } else if (stream.lat && stream.lng) {
    const d = new Float64Array(n);
    for (let i = 1; i < n; i++) d[i] = d[i - 1] + haversine(stream.lat[i - 1], stream.lng[i - 1], stream.lat[i], stream.lng[i]);
    stream.dist = d;
  } else if (has(ch.spd)) {
    const d = new Float64Array(n);
    for (let i = 1; i < n; i++) {
      const dt = t[i] - t[i - 1];
      d[i] = d[i - 1] + (dt <= 10 && Number.isFinite(ch.spd[i]) ? ch.spd[i] * dt : 0);
    }
    stream.dist = d;
  }
  if (has(ch.spd)) {
    fill(ch.spd, 0);
    stream.spd = ch.spd;
  } else if (stream.dist) {
    const s = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 2);
      const b = Math.min(n - 1, i + 2);
      const dt = t[b] - t[a];
      s[i] = dt > 0 && dt <= 20 ? (stream.dist[b] - stream.dist[a]) / dt : 0;
    }
    stream.spd = s;
  }
  if (has(ch.alt)) {
    fill(ch.alt);
    stream.alt = ch.alt;
  }
  if (has(ch.hr)) {
    fill(ch.hr);
    stream.hr = ch.hr;
  }
  if (ch.cad.some((v) => v > 0)) {
    zero(ch.cad);
    stream.cad = ch.cad;
  }
  if (ch.pow.some((v) => v > 0)) {
    zero(ch.pow);
    stream.pow = ch.pow;
  }
  if (has(ch.temp)) {
    fill(ch.temp);
    stream.temp = ch.temp;
  }

  const session = messages.sessionMesgs?.[0];
  const activity = messages.activityMesgs?.[0];
  const fileId = messages.fileIdMesgs?.[0];
  const startDate = session?.startTime instanceof Date ? session.startTime : merged[0].timestamp!;
  let tzOffset: number | undefined;
  if (activity?.localTimestamp != null && activity.timestamp instanceof Date) {
    const local = activity.localTimestamp as unknown;
    const localSec = local instanceof Date ? +local / 1000 : Number(local) + 631065600;
    const off = Math.round((localSec - +activity.timestamp / 1000) / 900) * 900;
    if (Math.abs(off) <= 14 * 3600) tzOffset = off;
  }
  const product = (fileId as { garminProduct?: string; product?: number | string } | undefined)?.garminProduct ?? fileId?.product;
  const device = [fileId?.manufacturer, product].filter((x) => x != null && x !== '').join(' ') || undefined;

  // giri (lap) registrati sul dispositivo: tasto Lap o giro automatico
  const lapStarts = (messages.lapMesgs ?? [])
    .map((l) => (l.startTime instanceof Date ? Math.max(0, Math.round((+l.startTime / 1000 - t0) * 10) / 10) : NaN))
    .filter((v) => Number.isFinite(v) && v < t[n - 1])
    .sort((a, b) => a - b)
    .filter((v, i, a) => i === 0 || v - a[i - 1] >= 1);
  if (lapStarts.length) lapStarts[0] = 0;

  return {
    stream,
    laps: lapStarts,
    startTime: Math.round(+startDate / 1000),
    tzOffset,
    sport: String(session?.sport ?? 'generic'),
    subSport: session?.subSport != null ? String(session.subSport) : undefined,
    device,
    totalAscent: session?.totalAscent ?? undefined,
  };
}

/** Riempie i NaN col valore precedente (o col successivo all'inizio). */
function fill(a: Float64Array, initial?: number) {
  let prev = NaN;
  for (let i = 0; i < a.length; i++) {
    if (Number.isFinite(a[i])) prev = a[i];
    else a[i] = prev;
  }
  const first = initial ?? a.find(Number.isFinite) ?? 0;
  for (let i = 0; i < a.length && !Number.isFinite(a[i]); i++) a[i] = first;
}

function zero(a: Float64Array) {
  for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) a[i] = 0;
}
