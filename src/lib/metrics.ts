import type { Stream } from './stream';

/** Oltre questo intervallo tra due campioni consideriamo l'uscita in pausa. */
export const MAX_GAP = 10;
/** Sotto questa velocità (m/s) non si è in movimento. */
export const MOVING_SPEED = 0.5;
/** Finestra (metri) su cui si calcola la pendenza. */
export const GRADE_WINDOW_M = 50;

export const POWER_CURVE_DURATIONS = [
  1, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 300, 420, 480, 600, 900, 960, 1200, 1800, 2700, 3600, 5400, 7200, 10800,
  14400, 18000,
];

const isNum = (v: number) => Number.isFinite(v);

/** Media mobile centrata (±half campioni), ignora i NaN. */
export function smooth(a: Float64Array, half: number): Float64Array {
  const n = a.length;
  const out = new Float64Array(n);
  if (half <= 0) {
    out.set(a);
    return out;
  }
  let sum = 0;
  let cnt = 0;
  let lo = 0;
  let hi = -1;
  for (let i = 0; i < n; i++) {
    const L = Math.max(0, i - half);
    const H = Math.min(n - 1, i + half);
    while (hi < H) {
      hi++;
      if (isNum(a[hi])) {
        sum += a[hi];
        cnt++;
      }
    }
    while (lo < L) {
      if (isNum(a[lo])) {
        sum -= a[lo];
        cnt--;
      }
      lo++;
    }
    out[i] = cnt ? sum / cnt : NaN;
  }
  return out;
}

/** Media mobile su finestra temporale di `sec` secondi (all'indietro), per la visualizzazione. */
export function smoothTime(t: Float64Array, a: Float64Array, sec: number): Float64Array {
  if (sec <= 1) return a;
  const n = a.length;
  const out = new Float64Array(n);
  let sum = 0;
  let cnt = 0;
  let lo = 0;
  for (let i = 0; i < n; i++) {
    if (isNum(a[i])) {
      sum += a[i];
      cnt++;
    }
    while (t[i] - t[lo] >= sec) {
      if (isNum(a[lo])) {
        sum -= a[lo];
        cnt--;
      }
      lo++;
    }
    out[i] = cnt ? sum / cnt : NaN;
  }
  return out;
}

export interface Derived {
  /** Tempo in movimento cumulativo (s): le pause sono compresse. */
  mt: Float64Array;
  /** Altitudine smussata (m). */
  altS?: Float64Array;
  /** Pendenza (%) calcolata su ~50 m. */
  grade?: Float64Array;
  /** Peso in secondi di ciascun campione (0 se pausa). */
  w: Float64Array;
  /** Campione in movimento. */
  moving: Uint8Array;
}

export function derive(s: Stream): Derived {
  const n = s.n;
  const t = s.t;
  const w = new Float64Array(n);
  const mt = new Float64Array(n);
  const moving = new Uint8Array(n);
  // velocità sempre a zero (rulli senza sensore di velocità): non serve a capire se si pedala
  const spd = s.spd && s.spd.some((v) => v >= MOVING_SPEED) ? s.spd : undefined;
  for (let i = 0; i < n; i++) {
    const dt = i === 0 ? 1 : t[i] - t[i - 1];
    const gap = dt > MAX_GAP;
    w[i] = gap ? 0 : Math.max(0, dt);
    mt[i] = i === 0 ? 0 : mt[i - 1] + (gap ? 1 : Math.max(0, dt));
    let mov: boolean;
    if (spd) mov = spd[i] >= MOVING_SPEED;
    else if (s.pow || s.cad) mov = (s.pow?.[i] ?? 0) > 0 || (s.cad?.[i] ?? 0) > 0;
    else mov = true;
    moving[i] = mov && !gap ? 1 : 0;
  }
  const d: Derived = { mt, w, moving };
  if (s.alt) {
    // quota "a gradini" (vecchi dispositivi, export Strava): prima la raccordo, poi la smusso
    d.altS = smooth(s.dist ? destair(s.dist, s.alt) : s.alt, 3);
    if (s.dist) d.grade = gradeOf(s.dist, d.altS, GRADE_WINDOW_M);
  }
  return d;
}

/**
 * Toglie i "gradini" della quota: alcuni dispositivi tengono la quota ferma per centinaia di metri e poi la
 * fanno saltare di colpo, e la pendenza risulta 0 con dei picchi. Ogni tratto a quota costante diventa un punto
 * a metà del tratto, e fra un punto e l'altro la quota sale (o scende) in modo lineare con la distanza.
 * Con una quota normale (che cambia a ogni campione) il risultato è praticamente uguale all'originale.
 */
export function destair(dist: Float64Array, alt: Float64Array): Float64Array {
  const n = alt.length;
  const ax: number[] = [];
  const ay: number[] = [];
  let i = 0;
  while (i < n) {
    if (!isNum(alt[i]) || !isNum(dist[i])) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < n && alt[j + 1] === alt[i] && isNum(dist[j + 1])) j++;
    const mid = (dist[i] + dist[j]) / 2;
    if (!ax.length || mid > ax[ax.length - 1]) {
      ax.push(mid);
      ay.push(alt[i]);
    }
    i = j + 1;
  }
  if (ax.length < 2) return alt;
  const out = new Float64Array(n);
  let k = 0;
  for (let q = 0; q < n; q++) {
    const x = dist[q];
    if (!isNum(x)) {
      out[q] = alt[q];
      continue;
    }
    while (k < ax.length - 2 && ax[k + 1] < x) k++;
    if (x <= ax[0]) out[q] = ay[0];
    else if (x >= ax[ax.length - 1]) out[q] = ay[ay.length - 1];
    else {
      const f = (x - ax[k]) / (ax[k + 1] - ax[k]);
      out[q] = ay[k] + f * (ay[k + 1] - ay[k]);
    }
  }
  return out;
}

export function gradeOf(dist: Float64Array, alt: Float64Array, window: number): Float64Array {
  const n = dist.length;
  const g = new Float64Array(n);
  const h = window / 2;
  let lo = 0;
  let hi = 0;
  let last = 0;
  for (let i = 0; i < n; i++) {
    while (lo < i && dist[lo] < dist[i] - h) lo++;
    if (hi < i) hi = i;
    while (hi < n - 1 && dist[hi + 1] <= dist[i] + h) hi++;
    const dd = dist[hi] - dist[lo];
    if (dd >= window * 0.4) {
      last = ((alt[hi] - alt[lo]) / dd) * 100;
      if (last > 35) last = 35;
      if (last < -35) last = -35;
    }
    g[i] = last;
  }
  return g;
}

/** Ricampiona a 1 Hz escludendo le pause (per NP e curva di potenza). */
export function resample1Hz(t: Float64Array, v: Float64Array, from = 0, to = t.length - 1): Float64Array {
  const out: number[] = [];
  if (to < from) return new Float64Array(0);
  out.push(isNum(v[from]) ? v[from] : 0);
  for (let i = from + 1; i <= to; i++) {
    const dt = Math.round(t[i] - t[i - 1]);
    if (dt <= 0) continue;
    const val = isNum(v[i]) ? v[i] : 0;
    const reps = dt > MAX_GAP ? 1 : dt;
    for (let k = 0; k < reps; k++) out.push(val);
  }
  return Float64Array.from(out);
}

export function normalizedPower(p1: Float64Array): number {
  if (p1.length < 30) return NaN;
  let sum = 0;
  for (let i = 0; i < 30; i++) sum += p1[i];
  let acc = 0;
  let cnt = 0;
  for (let i = 29; i < p1.length; i++) {
    if (i > 29) sum += p1[i] - p1[i - 30];
    const avg = sum / 30;
    acc += avg ** 4;
    cnt++;
  }
  return Math.pow(acc / cnt, 0.25);
}

/** Migliore media per ciascuna durata. Ritorna mappa durata(s) → watt. */
export function powerCurve(p1: Float64Array, durations = POWER_CURVE_DURATIONS): Record<string, number> {
  const n = p1.length;
  const pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + p1[i];
  const out: Record<string, number> = {};
  for (const d of durations) {
    if (d > n) break;
    let best = 0;
    for (let i = d; i <= n; i++) {
      const s = pre[i] - pre[i - d];
      if (s > best) best = s;
    }
    out[String(d)] = Math.round(best / d);
  }
  return out;
}

export function elevationGain(alt: Float64Array, from = 0, to = alt.length - 1, thr = 1): number {
  let gain = 0;
  let ref = alt[from];
  for (let i = from + 1; i <= to; i++) {
    const a = alt[i];
    if (!isNum(a)) continue;
    if (!isNum(ref)) {
      ref = a;
      continue;
    }
    if (a - ref >= thr) {
      gain += a - ref;
      ref = a;
    } else if (ref - a >= thr) {
      ref = a;
    }
  }
  return gain;
}

export interface RangeStats {
  from: number;
  to: number;
  elapsed: number;
  moving: number;
  distance: number;
  elevGain: number;
  elevLoss: number;
  avgGrade: number;
  avgSpeed: number;
  maxSpeed: number;
  avgPower: number;
  maxPower: number;
  np: number;
  kj: number;
  avgHr: number;
  maxHr: number;
  avgCad: number;
  /** Velocità ascensionale media (m/h). */
  vam: number;
  avgTemp: number;
}

/** Statistiche su un tratto [from, to] (indici inclusi). */
export function rangeStats(s: Stream, d: Derived, from = 0, to = s.n - 1): RangeStats {
  from = Math.max(0, Math.min(from, s.n - 1));
  to = Math.max(from, Math.min(to, s.n - 1));
  const t = s.t;
  let movingTime = 0;
  let pw = 0, pSum = 0, pMax = 0;
  let hw = 0, hSum = 0, hMax = 0;
  let cw = 0, cSum = 0;
  let tw = 0, tSum = 0;
  let sMax = 0;
  for (let i = from + 1; i <= to; i++) {
    const w = d.w[i];
    if (d.moving[i]) movingTime += w;
    if (s.pow) {
      pSum += s.pow[i] * w;
      pw += w;
      if (s.pow[i] > pMax) pMax = s.pow[i];
    }
    if (s.hr && isNum(s.hr[i]) && s.hr[i] > 0 && d.moving[i]) {
      hSum += s.hr[i] * w;
      hw += w;
      if (s.hr[i] > hMax) hMax = s.hr[i];
    }
    if (s.cad && s.cad[i] > 0) {
      cSum += s.cad[i] * w;
      cw += w;
    }
    if (s.temp && isNum(s.temp[i])) {
      tSum += s.temp[i] * w;
      tw += w;
    }
  }
  if (s.spd) {
    const ss = smooth(s.spd, 1);
    for (let i = from; i <= to; i++) if (ss[i] > sMax) sMax = ss[i];
  }
  const distance = s.dist ? s.dist[to] - s.dist[from] : 0;
  let gain = 0;
  let loss = 0;
  if (d.altS) {
    gain = elevationGain(d.altS, from, to);
    const inv = new Float64Array(to - from + 1);
    for (let i = from; i <= to; i++) inv[i - from] = -d.altS[i];
    loss = elevationGain(inv);
  }
  const dAlt = d.altS ? d.altS[to] - d.altS[from] : 0;
  let np = NaN;
  let kj = 0;
  if (s.pow) {
    const p1 = resample1Hz(t, s.pow, from, to);
    np = normalizedPower(p1);
    for (let i = 0; i < p1.length; i++) kj += p1[i];
    kj /= 1000;
  }
  const activeTime = d.mt[to] - d.mt[from];
  return {
    from,
    to,
    elapsed: t[to] - t[from],
    moving: movingTime,
    distance,
    elevGain: gain,
    elevLoss: loss,
    avgGrade: distance > 0 ? (dAlt / distance) * 100 : 0,
    avgSpeed: movingTime > 0 ? distance / movingTime : 0,
    maxSpeed: sMax,
    avgPower: pw ? pSum / pw : NaN,
    maxPower: s.pow ? pMax : NaN,
    np,
    kj,
    avgHr: hw ? hSum / hw : NaN,
    maxHr: hw ? hMax : NaN,
    avgCad: cw ? cSum / cw : NaN,
    vam: activeTime > 0 && d.altS ? (Math.max(0, dAlt) / activeTime) * 3600 : 0,
    avgTemp: tw ? tSum / tw : NaN,
  };
}

/** Intensity Factor e Training Stress Score. */
export function tss(np: number, durationSec: number, ftp: number): { if: number; tss: number } {
  if (!ftp || !isNum(np)) return { if: NaN, tss: NaN };
  const intensity = np / ftp;
  return { if: intensity, tss: ((durationSec * np * intensity) / (ftp * 3600)) * 100 };
}

export function haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371008.8;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLng = (lng2 - lng1) * toRad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}
