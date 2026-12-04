import { describe, expect, it } from 'vitest';
import { derive } from '../metrics';
import type { Stream } from '../stream';
import { POWER_ZONES, timeInZones } from '../zones';

describe('zone', () => {
  it('conta i secondi in ogni zona di potenza', () => {
    const n = 601;
    const t = Float64Array.from({ length: n }, (_, i) => i);
    // 5 minuti a 150 W (Z2 con FTP 250) e 5 minuti a 280 W (Z5)
    const pow = Float64Array.from({ length: n }, (_, i) => (i <= 300 ? 150 : 280));
    const s: Stream = { n, t, pow, cad: Float64Array.from({ length: n }, () => 90) };
    const z = timeInZones(pow, derive(s), 250, POWER_ZONES);
    expect(z[1].sec).toBe(300);
    expect(z[4].sec).toBe(300);
    expect(z[1].from).toBe(138);
    expect(z[1].to).toBe(188);
    expect(z[1].frac).toBeCloseTo(0.5);
  });
});
