import { describe, expect, it } from 'vitest';
import { bikeTotals, dueReminders, NO_BIKE, rideBike } from '../bikes';
import type { Activity, Bike } from '../types';

const day = 86400;
const ride = (id: string, t: number, km: number, extra: Partial<Activity> = {}) =>
  ({ id, startTime: t, distance: km * 1000, sport: 'cycling', ...extra }) as Activity;

const bikes: Bike[] = [
  { id: 'corsa', name: 'Corsa', startKm: 4500, since: 10 * day, isDefault: true, reminders: [{ id: 'c', name: 'Catena', everyKm: 3000, doneKm: 4000 }] },
  { id: 'mtb', name: 'MTB', startKm: 100, since: 0 },
];

describe('bici', () => {
  const acts = [
    ride('vecchia', 5 * day, 80), // prima della data: già nei km iniziali
    ride('a', 11 * day, 100),
    ride('b', 12 * day, 50, { bikeId: 'mtb' }),
    ride('c', 13 * day, 60, { subSport: 'indoor_cycling' }), // rulli: non sulla predefinita
    ride('d', 14 * day, 70, { bikeId: NO_BIKE }),
    ride('e', 15 * day, 10, { sport: 'running' }),
  ];
  it('assegna le uscite alla bici giusta', () => {
    expect(rideBike(acts[1], bikes)?.id).toBe('corsa');
    expect(rideBike(acts[2], bikes)?.id).toBe('mtb');
    expect(rideBike(acts[3], bikes)).toBeUndefined();
    expect(rideBike(acts[4], bikes)).toBeUndefined();
    expect(rideBike(acts[5], bikes)).toBeUndefined();
  });
  it('somma i km dalla data di partenza', () => {
    const t = bikeTotals(bikes, acts);
    expect(t.get('corsa')).toBe(4600);
    expect(t.get('mtb')).toBe(150);
  });
  it('trova le manutenzioni vicine o scadute', () => {
    const t = bikeTotals(bikes, [...acts, ride('lunga', 20 * day, 2350)]);
    const d = dueReminders(bikes, t);
    expect(d).toHaveLength(1);
    expect(d[0].due).toBe(7000);
    expect(d[0].left).toBe(50);
  });
});
