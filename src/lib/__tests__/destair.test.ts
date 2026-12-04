import { describe, expect, it } from 'vitest';
import { destair, gradeOf } from '../metrics';

describe('quota a gradini', () => {
  it('una salita al 6% registrata a gradini di 24 m dà di nuovo circa il 6%', () => {
    const n = 2001; // un campione ogni metro, 2 km
    const dist = Float64Array.from({ length: n }, (_, i) => i);
    const alt = Float64Array.from({ length: n }, (_, i) => Math.floor((i * 0.06) / 24) * 24);
    const raw = gradeOf(dist, alt, 50);
    expect(raw[1000]).toBe(0); // senza correzione: piatto fra un gradino e l'altro
    const g = gradeOf(dist, destair(dist, alt), 50);
    for (const i of [500, 1000, 1500]) expect(g[i]).toBeCloseTo(6, 0);
  });
  it('lascia com\'è una quota normale', () => {
    const dist = Float64Array.from({ length: 100 }, (_, i) => i * 5);
    const alt = Float64Array.from({ length: 100 }, (_, i) => 100 + i * 0.37);
    const out = destair(dist, alt);
    expect(out[50]).toBeCloseTo(alt[50], 6);
  });
});
