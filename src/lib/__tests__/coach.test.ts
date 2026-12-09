import { describe, expect, it } from 'vitest';
import { rideFacts } from '../coach';
import { derive } from '../metrics';
import type { Stream } from '../stream';
import type { Activity } from '../types';

describe('dati per Gemini', () => {
  it('separa salita e discesa, così il calo di watt in discesa non sembra stanchezza', () => {
    // 50 minuti di salita al 6% a 250 W, poi 50 minuti di discesa al -6% a 40 W
    const n = 6001;
    const half = 3000;
    const t = Float64Array.from({ length: n }, (_, i) => i);
    const spd = Float64Array.from({ length: n }, (_, i) => (i <= half ? 4 : 12));
    const dist = new Float64Array(n);
    const alt = new Float64Array(n);
    for (let i = 1; i < n; i++) {
      dist[i] = dist[i - 1] + spd[i];
      alt[i] = alt[i - 1] + spd[i] * (i <= half ? 0.06 : -0.06);
    }
    const pow = Float64Array.from({ length: n }, (_, i) => (i <= half ? 250 : 40));
    const hr = Float64Array.from({ length: n }, (_, i) => (i <= half ? 160 : 120));
    const s: Stream = { n, t, dist, alt, spd, pow, hr };
    const act = { name: 'Prova', startTime: 1_800_000_000, distance: dist[n - 1], elevGain: 720, elapsedTime: n - 1 } as Activity;
    const txt = rideFacts(act, s, derive(s), { ftp: 250 } as never, []);
    expect(txt).toMatch(/- Salita: prima metà 50 min, 250 W, 160 bpm \| seconda metà: quasi niente/);
    expect(txt).toMatch(/- Discesa: prima metà: quasi niente \| seconda metà 50 min, 40 W, 120 bpm/);
    expect(txt).toMatch(/salita, pendenza 6\.0%/);
    expect(txt).toMatch(/discesa, pendenza -6\.0%/);
    // con le discese escluse non resta abbastanza seconda metà per una deriva cardiaca falsata
    expect(txt).not.toMatch(/Deriva cardiaca/);
  });
});
