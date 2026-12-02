import { trackCells } from './cells';
import { ACTIVITY_VERSION, type Activity, type ActivitySource } from './types';
import type { Stream } from './stream';
import { derive, powerCurve, rangeStats, resample1Hz } from './metrics';

export interface SummaryInput {
  stream: Stream;
  startTime: number;
  tzOffset?: number;
  sport: string;
  subSport?: string;
  device?: string;
  totalAscent?: number;
  laps?: number[];
  name?: string;
  source: ActivitySource;
  sourceRef?: string;
}

export const activityId = (startTime: number) => `a${startTime}`;

export function summarize(inp: SummaryInput): Omit<Activity, 'streamParts' | 'streamBytes' | 'importedAt'> {
  const s = inp.stream;
  const d = derive(s);
  const r = rangeStats(s, d);
  const a: Omit<Activity, 'streamParts' | 'streamBytes' | 'importedAt'> = {
    id: activityId(inp.startTime),
    v: ACTIVITY_VERSION,
    source: inp.source,
    name: inp.name ?? defaultName(inp.sport, inp.startTime, inp.tzOffset),
    sport: inp.sport,
    startTime: inp.startTime,
    elapsedTime: Math.round(r.elapsed),
    movingTime: Math.round(r.moving),
    distance: Math.round(r.distance),
    elevGain: Math.round(inp.totalAscent ?? r.elevGain),
    avgSpeed: r.avgSpeed,
    maxSpeed: r.maxSpeed,
    hasGps: !!s.lat,
    hasPower: !!s.pow,
    hasHr: !!s.hr,
    samples: s.n,
  };
  if (inp.sourceRef) a.sourceRef = inp.sourceRef;
  // un giro solo è l'uscita intera: non serve
  a.laps = inp.laps && inp.laps.length >= 2 ? inp.laps : [];
  if (inp.subSport) a.subSport = inp.subSport;
  if (inp.device) a.device = inp.device;
  if (inp.tzOffset != null) a.tzOffset = inp.tzOffset;
  if (s.pow) {
    a.avgPower = Math.round(r.avgPower);
    a.maxPower = Math.round(r.maxPower);
    if (Number.isFinite(r.np)) a.np = Math.round(r.np);
    a.kj = Math.round(r.kj);
    a.powerCurve = powerCurve(resample1Hz(s.t, s.pow));
    a.pcV = 2;
  }
  if (Number.isFinite(r.avgHr)) {
    a.avgHr = Math.round(r.avgHr);
    a.maxHr = Math.round(r.maxHr);
  }
  if (Number.isFinite(r.avgCad)) a.avgCad = Math.round(r.avgCad);
  if (Number.isFinite(r.avgTemp)) a.avgTemp = Math.round(r.avgTemp);
  if (s.lat && s.lng) {
    let S = 90, W = 180, N = -90, E = -180;
    for (let i = 0; i < s.n; i++) {
      if (s.lat[i] < S) S = s.lat[i];
      if (s.lat[i] > N) N = s.lat[i];
      if (s.lng[i] < W) W = s.lng[i];
      if (s.lng[i] > E) E = s.lng[i];
    }
    a.bbox = [S, W, N, E].map((v) => +v.toFixed(5)) as Activity['bbox'];
    a.preview = previewTrack(s.lat, s.lng, 120);
    a.cells = trackCells(s.lat, s.lng);
  }
  return a;
}

function previewTrack(lat: Float64Array, lng: Float64Array, points: number): number[] {
  const n = lat.length;
  const step = Math.max(1, Math.floor(n / points));
  const out: number[] = [];
  for (let i = 0; i < n; i += step) out.push(+lat[i].toFixed(4), +lng[i].toFixed(4));
  out.push(+lat[n - 1].toFixed(4), +lng[n - 1].toFixed(4));
  return out;
}

const SPORT_NAMES: Record<string, string> = {
  cycling: 'Giro',
  running: 'Corsa',
  walking: 'Camminata',
  hiking: 'Escursione',
  swimming: 'Nuotata',
  training: 'Allenamento',
  e_biking: 'Giro in e-bike',
};

export function defaultName(sport: string, startTime: number, tzOffset?: number): string {
  const date = new Date((startTime + (tzOffset ?? 0)) * 1000);
  const hour = tzOffset != null ? date.getUTCHours() : new Date(startTime * 1000).getHours();
  const base = SPORT_NAMES[sport] ?? 'Attività';
  const fem = base === 'Corsa' || base === 'Camminata' || base === 'Escursione' || base === 'Nuotata' || base === 'Attività';
  let part: string;
  if (hour < 5) part = fem ? 'notturna' : 'notturno';
  else if (hour < 12) part = fem ? 'mattutina' : 'mattutino';
  else if (hour < 18) part = fem ? 'pomeridiana' : 'pomeridiano';
  else if (hour < 22) part = 'serale';
  else part = fem ? 'notturna' : 'notturno';
  return `${base} ${part}`;
}
