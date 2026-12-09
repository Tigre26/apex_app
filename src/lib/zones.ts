// Zone di potenza (sulla FTP) e di frequenza cardiaca (sulla FC massima), e tempo passato in ciascuna.
import { smoothTime, type Derived } from './metrics';
import type { Stream } from './stream';

export interface ZoneDef {
  /** "Z1" ... */
  k: string;
  name: string;
  /** Limite superiore in frazione del riferimento (FTP o FC max); l'ultima zona non ha limite. */
  hi: number;
}

/** Le 7 zone classiche di potenza (Coggan), in % della FTP. */
export const POWER_ZONES: ZoneDef[] = [
  { k: 'Z1', name: 'Recupero', hi: 0.55 },
  { k: 'Z2', name: 'Fondo', hi: 0.75 },
  { k: 'Z3', name: 'Medio', hi: 0.9 },
  { k: 'Z4', name: 'Soglia', hi: 1.05 },
  { k: 'Z5', name: 'VO2max', hi: 1.2 },
  { k: 'Z6', name: 'Anaerobico', hi: 1.5 },
  { k: 'Z7', name: 'Neuromuscolare', hi: Infinity },
];

/** Le 5 zone di frequenza cardiaca, in % della FC massima. */
export const HR_ZONES: ZoneDef[] = [
  { k: 'Z1', name: 'Molto leggero', hi: 0.6 },
  { k: 'Z2', name: 'Leggero', hi: 0.7 },
  { k: 'Z3', name: 'Moderato', hi: 0.8 },
  { k: 'Z4', name: 'Intenso', hi: 0.9 },
  { k: 'Z5', name: 'Massimo', hi: Infinity },
];

/** Colore di ogni zona (Z1 grigio ... Z7 viola), uguale nelle barre e nei grafici. */
export const ZONE_COLORS = ['#8a94a6', '#3b82f6', '#22c55e', '#eab308', '#f97316', '#ef4444', '#a855f7'];

/** Una zona in watt o bpm, da disegnare come fascia sui grafici. */
export interface ZoneBand {
  k: string;
  color: string;
  from: number;
  to: number;
}

/** Fasce delle zone in watt o bpm (undefined se manca la FTP o la FC massima). */
export function zoneBands(defs: ZoneDef[], ref?: number): ZoneBand[] | undefined {
  if (!ref || !(ref > 0)) return undefined;
  return defs.map((z, i) => ({
    k: z.k,
    color: ZONE_COLORS[i],
    from: i ? defs[i - 1].hi * ref : 0,
    to: z.hi * ref,
  }));
}

export interface ZoneTime extends ZoneDef {
  /** Limiti in watt o bpm. */
  from: number;
  to: number;
  /** Secondi passati nella zona. */
  sec: number;
  frac: number;
}

/**
 * Tempo in ogni zona, contando solo i momenti in movimento.
 * Per la potenza si usa la media su 3 secondi, per togliere i picchi di un solo campione.
 */
export function timeInZones(values: Float64Array, d: Derived, ref: number, defs: ZoneDef[], skipZero = false): ZoneTime[] {
  const out: ZoneTime[] = defs.map((z, i) => ({
    ...z,
    from: i ? Math.round(defs[i - 1].hi * ref) : 0,
    to: Math.round(z.hi * ref),
    sec: 0,
    frac: 0,
  }));
  let total = 0;
  for (let i = 1; i < values.length; i++) {
    const v = values[i];
    const w = d.w[i];
    if (!d.moving[i] || !(w > 0) || !Number.isFinite(v)) continue;
    if (skipZero && v <= 0) continue;
    const f = v / ref;
    let z = defs.findIndex((x) => f < x.hi);
    if (z < 0) z = defs.length - 1;
    out[z].sec += w;
    total += w;
  }
  for (const z of out) z.frac = total ? z.sec / total : 0;
  return out;
}

/** Zone di potenza (media su 3 s) e di cardio di un'uscita (null se manca il dato o il riferimento). */
export function rideZones(s: Stream, d: Derived, ftp?: number, maxHr?: number) {
  return {
    power: s.pow && ftp ? timeInZones(smoothTime(s.t, s.pow, 3), d, ftp, POWER_ZONES) : null,
    hr: s.hr && maxHr ? timeInZones(s.hr, d, maxHr, HR_ZONES, true) : null,
  };
}
