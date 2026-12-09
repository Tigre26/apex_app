import { describe, expect, it } from 'vitest';
import { derive, rangeStats } from '../metrics';
import type { Stream } from '../stream';

const ramp = (n: number, f: (i: number) => number) => Float64Array.from({ length: n }, (_, i) => f(i));

describe('metriche', () => {
  it('rulli con la velocità sempre a zero: conta il tempo pedalato', () => {
    const n = 1201;
    const s: Stream = { n, t: ramp(n, (i) => i), spd: new Float64Array(n), pow: ramp(n, () => 200), hr: ramp(n, () => 140) };
    const r = rangeStats(s, derive(s));
    expect(r.moving).toBe(1200);
    expect(r.avgHr).toBe(140);
  });

  it('con la velocità vera, da fermi non si è in movimento', () => {
    const n = 601;
    const s: Stream = { n, t: ramp(n, (i) => i), spd: ramp(n, (i) => (i < 300 ? 8 : 0)), pow: ramp(n, (i) => (i < 300 ? 200 : 0)) };
    expect(rangeStats(s, derive(s)).moving).toBe(299);
  });

  it('i giri divisi sul campione di confine sommano al totale', () => {
    const n = 1801;
    const s: Stream = { n, t: ramp(n, (i) => i), dist: ramp(n, (i) => i * 8), spd: ramp(n, () => 8) };
    const d = derive(s);
    const laps = [rangeStats(s, d, 0, 600), rangeStats(s, d, 600, 1200), rangeStats(s, d, 1200, 1800)];
    const all = rangeStats(s, d);
    expect(laps.map((l) => l.elapsed)).toEqual([600, 600, 600]);
    expect(laps.reduce((x, l) => x + l.elapsed, 0)).toBe(all.elapsed);
    expect(laps.reduce((x, l) => x + l.distance, 0)).toBe(all.distance);
  });
});
