// Bici, km percorsi e manutenzioni.
import type { Activity, Bike, Reminder } from './types';

/** Valore di Activity.bikeId per dire "nessuna bici" (es. un'uscita in prestito o a noleggio). */
export const NO_BIKE = 'none';

export const newId = () => Math.random().toString(36).slice(2, 10);

/** Uscita in bici all'aperto (i rulli e le uscite virtuali non vanno sulla bici predefinita). */
const outdoorRide = (a: Activity) =>
  a.sport === 'cycling' && a.subSport !== 'indoor_cycling' && a.subSport !== 'virtual_activity';

/** Bici usata in un'uscita: quella scelta, oppure la predefinita per le uscite in bici dalla sua data di partenza. */
export function rideBike(a: Activity, bikes: Bike[] | undefined): Bike | undefined {
  if (!bikes?.length || a.bikeId === NO_BIKE) return undefined;
  if (a.bikeId) return bikes.find((b) => b.id === a.bikeId);
  if (!outdoorRide(a)) return undefined;
  const d = bikes.find((b) => b.isDefault && !b.retired);
  return d && a.startTime >= d.since ? d : undefined;
}

/**
 * Km totali di ogni bici: km di partenza + uscite fatte con quella bici dopo la data di partenza
 * (quelle prima sono già comprese nei km di partenza).
 */
export function bikeTotals(bikes: Bike[] | undefined, acts: Activity[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const b of bikes ?? []) out.set(b.id, b.startKm);
  for (const a of acts) {
    const b = rideBike(a, bikes);
    if (!b || a.startTime < b.since || !(a.distance > 0)) continue;
    out.set(b.id, (out.get(b.id) ?? 0) + a.distance / 1000);
  }
  return out;
}

/** Km a cui scade la manutenzione e quanti ne mancano (negativo = in ritardo). */
export function reminderStatus(r: Reminder, total: number) {
  const due = r.doneKm + r.everyKm;
  return { due, left: due - total, frac: Math.min(1, Math.max(0, (total - r.doneKm) / r.everyKm)) };
}

/** Manutenzioni da fare (o quasi: mancano meno di 100 km o il 5%). */
export function dueReminders(bikes: Bike[] | undefined, totals: Map<string, number>) {
  const out: { bike: Bike; r: Reminder; left: number; due: number }[] = [];
  for (const bike of bikes ?? []) {
    if (bike.retired) continue;
    const total = totals.get(bike.id) ?? bike.startKm;
    for (const r of bike.reminders ?? []) {
      const s = reminderStatus(r, total);
      if (s.left <= Math.max(100, r.everyKm * 0.05)) out.push({ bike, r, left: s.left, due: s.due });
    }
  }
  return out.sort((a, b) => a.left - b.left);
}

/** Data (secondi) → "aaaa-mm-gg" per i campi data, e ritorno. */
export const toDateInput = (sec: number) => {
  const d = new Date(sec * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const fromDateInput = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return Math.round(new Date(y, (m || 1) - 1, d || 1).getTime() / 1000);
};
