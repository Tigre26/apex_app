import { describe, expect, it } from 'vitest';
import { Encoder, Profile } from '@garmin/fitsdk';
import { parseFit } from '../fit';
import { summarize } from '../summarize';

/** FIT sintetico di 30 minuti con un giro ogni 10 minuti (tasto Lap). */
function fitWithLaps(lapEvery: number | null) {
  const start = new Date('2026-06-14T07:00:00Z');
  const enc = new Encoder() as unknown as { onMesg(n: number, m: Record<string, unknown>): void; close(): Uint8Array };
  enc.onMesg(Profile.MesgNum.FILE_ID, { type: 'activity', manufacturer: 'garmin', product: 3843, timeCreated: start, serialNumber: 1 });
  let lapStart = start;
  for (let i = 0; i < 1800; i++) {
    const ts = new Date(start.getTime() + i * 1000);
    enc.onMesg(Profile.MesgNum.RECORD, {
      timestamp: ts,
      positionLat: Math.round((45.8 + i * 1e-4) * (2 ** 31 / 180)),
      positionLong: Math.round(9.1 * (2 ** 31 / 180)),
      distance: i * 8,
      altitude: 250 + i * 0.1,
      power: 200 + (i % 600 < 300 ? 50 : 0),
      heartRate: 140,
      cadence: 88,
    });
    if (lapEvery && (i + 1) % lapEvery === 0) {
      enc.onMesg(Profile.MesgNum.LAP, { timestamp: ts, startTime: lapStart, totalElapsedTime: (ts.getTime() - lapStart.getTime()) / 1000 });
      lapStart = new Date(ts.getTime() + 1000);
    }
  }
  const end = new Date(start.getTime() + 1799 * 1000);
  enc.onMesg(Profile.MesgNum.SESSION, { timestamp: end, startTime: start, sport: 'cycling', totalElapsedTime: 1799, totalTimerTime: 1799 });
  return enc.close();
}

describe('giri (lap)', () => {
  it('legge l\'inizio di ogni giro', () => {
    const p = parseFit(fitWithLaps(600));
    expect(p.laps).toEqual([0, 600, 1200]);
    expect(summarize({ ...p, source: 'fit' }).laps).toEqual([0, 600, 1200]);
  });
  it('un giro solo (o nessuno) non conta', () => {
    expect(summarize({ ...parseFit(fitWithLaps(1800)), source: 'fit' }).laps).toEqual([]);
    expect(summarize({ ...parseFit(fitWithLaps(null)), source: 'fit' }).laps).toEqual([]);
  });
});
