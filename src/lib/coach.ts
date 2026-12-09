// Analisi dell'uscita con Gemini (Firebase AI Logic, Gemini Developer API: gratis, senza chiavi nell'app).
// L'app prepara i numeri (zone, profilo, giri, carico recente) e Gemini scrive il commento.
import { app } from '../firebase';
import { allActivities, getSettings, loadStream, notifyActivitiesChanged, updateActivity } from './db';
import { duration } from './format';
import { derive, rangeStats, tss, type Derived } from './metrics';
import { isBike } from './power';
import type { Stream } from './stream';
import type { Activity, Coach, Settings } from './types';
import { rideZones, type ZoneTime } from './zones';

/** Modelli da provare in ordine: se uno non c'è più o ha finito la quota gratuita del giorno si passa al successivo. */
const MODELS = ['gemini-flash-latest', 'gemini-3.6-flash', 'gemini-flash-lite-latest'];

/** Uscita che vale la pena analizzare: in bici, con potenza o cardio, almeno 10 minuti. */
export const canCoach = (a: Activity) => isBike(a) && (a.hasPower || a.hasHr) && a.movingTime >= 600;

const r0 = (v: number) => (Number.isFinite(v) ? String(Math.round(v)) : '-');
const pct = (f: number) => `${Math.round(f * 100)}%`;
const min = (sec: number) => `${Math.round(sec / 60)} min`;

function zonesText(title: string, zs: ZoneTime[], unit: string) {
  return (
    `${title}:\n` +
    zs
      .map((z) => `- ${z.k} ${z.name} (${z.from}-${Number.isFinite(z.to) ? z.to : '…'} ${unit}): ${min(z.sec)} (${pct(z.frac)})`)
      .join('\n')
  );
}

/** Indice del primo campione con tempo >= sec. */
function idxAt(s: Stream, sec: number) {
  let lo = 0;
  let hi = s.n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (s.t[mid] < sec) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Terreno di un campione: salita, pianura o discesa (soglia ±2%). */
type Terrain = 'salita' | 'pianura' | 'discesa';
const terrainOf = (g: number): Terrain => (g >= 2 ? 'salita' : g <= -2 ? 'discesa' : 'pianura');

/** Andamento dell'uscita a blocchi di tempo in movimento (per riconoscere ripetute, salite, discese, calo finale). */
function profile(s: Stream, d: Derived, moving: number) {
  const bin = Math.max(60, Math.ceil(moving / 45 / 60) * 60);
  type Row = { p: number; pw: number; h: number; hw: number; alt: number; g: number; gw: number; up: number; down: number; coast: number; mov: number };
  const rows: Row[] = [];
  for (let i = 1; i < s.n; i++) {
    if (!d.moving[i]) continue;
    const k = Math.floor(d.mt[i] / bin);
    const r = (rows[k] ??= { p: 0, pw: 0, h: 0, hw: 0, alt: NaN, g: 0, gw: 0, up: 0, down: 0, coast: 0, mov: 0 });
    const w = d.w[i];
    r.mov += w;
    if (s.pow) {
      r.p += s.pow[i] * w;
      r.pw += w;
      if (!(s.pow[i] > 0)) r.coast += w;
    }
    if (s.hr && s.hr[i] > 0) {
      r.h += s.hr[i] * w;
      r.hw += w;
    }
    if (d.grade && Number.isFinite(d.grade[i])) {
      r.g += d.grade[i] * w;
      r.gw += w;
    }
    if (d.altS) {
      const da = d.altS[i] - d.altS[i - 1];
      if (Number.isFinite(da)) {
        if (da > 0) r.up += da;
        else r.down -= da;
      }
      r.alt = d.altS[i];
    }
  }
  const lines = rows
    .map((r, k) => {
      if (!r) return null;
      const parts = [];
      if (r.gw) parts.push(terrainOf(r.g / r.gw), `pendenza ${(r.g / r.gw).toFixed(1)}%`);
      if (d.altS) parts.push(`+${r0(r.up)}/-${r0(r.down)} m`, `quota ${r0(r.alt)} m`);
      if (r.pw) parts.push(`${r0(r.p / r.pw)} W`);
      if (r.pw && r.mov) parts.push(`${pct(r.coast / r.mov)} senza pedalare`);
      if (r.hw) parts.push(`${r0(r.h / r.hw)} bpm`);
      return `${(k * bin) / 60}-${((k + 1) * bin) / 60}': ${parts.join(', ')}`;
    })
    .filter(Boolean);
  return `Andamento a blocchi di ${bin / 60} minuti di movimento:\n${lines.join('\n')}`;
}

/** Potenza e cardio per tipo di terreno, nella prima e nella seconda metà: così si confronta salita con salita e pianura con pianura. */
function terrainSplit(s: Stream, d: Derived) {
  if (!d.grade || (!s.pow && !s.hr)) return null;
  const total = d.mt[s.n - 1];
  const acc: Record<string, { t: number; p: number; pw: number; h: number; hw: number }> = {};
  for (let i = 1; i < s.n; i++) {
    if (!d.moving[i] || !Number.isFinite(d.grade[i])) continue;
    const key = `${terrainOf(d.grade[i])}|${d.mt[i] < total / 2 ? 1 : 2}`;
    const x = (acc[key] ??= { t: 0, p: 0, pw: 0, h: 0, hw: 0 });
    const w = d.w[i];
    x.t += w;
    if (s.pow) {
      x.p += s.pow[i] * w;
      x.pw += w;
    }
    if (s.hr && s.hr[i] > 0) {
      x.h += s.hr[i] * w;
      x.hw += w;
    }
  }
  const lines: string[] = [];
  for (const ter of ['salita', 'pianura', 'discesa'] as Terrain[]) {
    const halves = [1, 2].map((h) => {
      const label = h === 1 ? 'prima metà' : 'seconda metà';
      const x = acc[`${ter}|${h}`];
      if (!x || x.t < 60) return `${label}: quasi niente`;
      const parts = [min(x.t)];
      if (x.pw) parts.push(`${r0(x.p / x.pw)} W`);
      if (x.hw) parts.push(`${r0(x.h / x.hw)} bpm`);
      return `${label} ${parts.join(', ')}`;
    });
    lines.push(`- ${ter[0].toUpperCase()}${ter.slice(1)}: ${halves.join(' | ')}`);
  }
  return `Potenza e cardio per terreno (salita ≥2%, discesa ≤-2%), prima e seconda metà del tempo in movimento:\n${lines.join('\n')}`;
}

/** Deriva cardiaca: rapporto potenza/cardio nella prima e nella seconda metà, escluse le discese (lì non si spinge e il confronto sarebbe falsato). */
function decoupling(s: Stream, d: Derived) {
  if (!s.pow || !s.hr) return null;
  const total = d.mt[s.n - 1];
  if (total < 40 * 60) return null;
  const half = [
    { p: 0, h: 0, w: 0 },
    { p: 0, h: 0, w: 0 },
  ];
  for (let i = 1; i < s.n; i++) {
    if (!d.moving[i] || !(s.hr[i] > 0)) continue;
    if (d.grade && d.grade[i] <= -2) continue;
    const x = half[d.mt[i] < total / 2 ? 0 : 1];
    x.p += s.pow[i] * d.w[i];
    x.h += s.hr[i] * d.w[i];
    x.w += d.w[i];
  }
  if (!half[0].h || !half[1].h || half[0].w < 600 || half[1].w < 600) return null;
  const r1 = half[0].p / half[0].h;
  const r2 = half[1].p / half[1].h;
  return ((r1 - r2) / r1) * 100;
}

function recentLoad(all: Activity[], act: Activity, ftp?: number) {
  const out: string[] = [];
  for (const days of [7, 28]) {
    const from = act.startTime - days * 86400;
    const list = all.filter((a) => isBike(a) && a.startTime >= from && a.startTime < act.startTime);
    const km = list.reduce((s, a) => s + a.distance, 0) / 1000;
    const h = list.reduce((s, a) => s + a.movingTime, 0) / 3600;
    const load = ftp ? list.reduce((s, a) => s + (a.np ? tss(a.np, a.movingTime, ftp).tss || 0 : 0), 0) : 0;
    out.push(`Nei ${days} giorni prima: ${list.length} uscite, ${r0(km)} km, ${h.toFixed(1)} ore${load ? `, TSS totale ${r0(load)}` : ''}`);
  }
  return out.join('\n');
}

/** Tutti i numeri dell'uscita, in testo, da dare a Gemini. */
export function rideFacts(act: Activity, s: Stream, d: Derived, st: Settings, all: Activity[]): string {
  const all0 = rangeStats(s, d);
  const L: string[] = [];
  const when = new Date(act.startTime * 1000);
  L.push(`Uscita: "${act.name}" del ${when.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}`);
  L.push(`Tipo: ${act.subSport === 'indoor_cycling' || act.subSport === 'virtual_activity' ? 'rulli / indoor' : act.subSport ?? 'strada'}`);
  L.push(`Distanza ${(act.distance / 1000).toFixed(1)} km, dislivello ${r0(act.elevGain)} m, tempo in movimento ${duration(all0.moving)}, totale ${duration(act.elapsedTime)}`);
  L.push(`Velocità media ${(all0.avgSpeed * 3.6).toFixed(1)} km/h`);
  if (st.ftp) L.push(`FTP del ciclista: ${st.ftp} W`);
  if (st.weightKg) L.push(`Peso: ${st.weightKg} kg`);
  if (st.maxHr) L.push(`FC massima del ciclista: ${st.maxHr} bpm`);
  if (s.pow) {
    const t = tss(all0.np, all0.moving, st.ftp ?? 0);
    L.push(
      `Potenza media ${r0(all0.avgPower)} W, normalizzata ${r0(all0.np)} W, massima ${r0(all0.maxPower)} W, lavoro ${r0(all0.kj)} kJ` +
        (st.ftp ? `, IF ${t.if.toFixed(2)}, TSS ${r0(t.tss)}` : '') +
        (st.weightKg ? `, ${(all0.np / st.weightKg).toFixed(2)} W/kg normalizzati` : ''),
    );
    if (all0.avgPower > 0) L.push(`Indice di variabilità (NP/media): ${(all0.np / all0.avgPower).toFixed(2)}`);
  }
  if (s.hr) L.push(`Cardio medio ${r0(all0.avgHr)} bpm, massimo ${r0(all0.maxHr)} bpm`);
  if (Number.isFinite(all0.avgCad)) L.push(`Cadenza media ${r0(all0.avgCad)} rpm`);
  if (Number.isFinite(all0.avgTemp)) L.push(`Temperatura media ${r0(all0.avgTemp)} °C`);
  const z = rideZones(s, d, st.ftp, st.maxHr);
  if (z.power) L.push(zonesText('Tempo nelle zone di potenza', z.power, 'W'));
  if (z.hr) L.push(zonesText('Tempo nelle zone di cardio', z.hr, 'bpm'));
  const dec = decoupling(s, d);
  if (dec != null) L.push(`Deriva cardiaca (potenza/cardio, seconda metà rispetto alla prima, discese escluse): ${dec.toFixed(1)}%`);
  const ts = terrainSplit(s, d);
  if (ts) L.push(ts);
  if (act.powerCurve) {
    const pc = act.powerCurve;
    const best = Object.keys(pc)
      .map(Number)
      .sort((a, b) => a - b)
      .filter((k) => pc[k] > 0)
      .map((k) => `${k < 60 ? `${k}s` : `${k / 60}'`} ${r0(pc[k])} W`);
    if (best.length) L.push(`Migliori potenze dell'uscita: ${best.join(', ')}`);
  }
  if (act.laps && act.laps.length >= 2 && act.laps.length <= 40) {
    const rows = act.laps.map((start, k) => {
      const a = idxAt(s, start);
      const b = k + 1 < act.laps!.length ? Math.max(a, idxAt(s, act.laps![k + 1]) - 1) : s.n - 1;
      const r = rangeStats(s, d, a, b);
      const parts = [duration(r.elapsed), `${(r.distance / 1000).toFixed(1)} km`];
      if (d.altS) parts.push(`pendenza media ${r.avgGrade.toFixed(1)}%`, `+${r0(r.elevGain)}/-${r0(r.elevLoss)} m`);
      if (s.pow) parts.push(`${r0(r.avgPower)} W medi`, `NP ${r0(r.np)} W`);
      if (s.hr) parts.push(`${r0(r.avgHr)} bpm`);
      return `Giro ${k + 1}: ${parts.join(', ')}`;
    });
    L.push(`Giri (lap) premuti sul ciclocomputer:\n${rows.join('\n')}`);
  }
  L.push(profile(s, d, all0.moving));
  L.push(recentLoad(all, act, st.ftp));
  return L.join('\n');
}

const PROMPT = `Sei un allenatore di ciclismo esperto. Analizza l'uscita qui sotto usando i dati di potenza e di frequenza cardiaca.
Scrivi in italiano, in modo semplice e diretto, dando del tu al ciclista. Non inventare dati che non ci sono.
- "tipo": che allenamento è stato, in 2-4 parole (es. "Fondo lungo", "Medio in salita", "Ripetute VO2max", "Uscita di recupero", "Gara / uscita di gruppo").
- "sintesi": 2-3 frasi su cosa è stato fatto e con che intensità.
- "punti": da 3 a 5 osservazioni brevi e concrete (zone in cui è stato più tempo, ripetute o salite riconosciute con i loro numeri, gestione dello sforzo, deriva cardiaca, cadenza, confronto col carico dei giorni prima).
- "consiglio": 1-2 frasi su cosa fare nei prossimi giorni (recupero o prossimo allenamento).

IMPORTANTE, IL TERRENO: prima di giudicare la potenza guarda sempre pendenza e dislivello di quel tratto.
In discesa, e spesso in pianura dopo una salita, è normale che i watt calino molto (si spinge poco o si smette di pedalare): NON è stanchezza né calo di forma.
Non dire mai che il ciclista cala o è affaticato nel finale se nel finale c'è discesa o meno salita: confronta solo tratti con terreno simile
(salita con salita, pianura con pianura) usando la tabella "per terreno". Parla di affaticamento solo se, a parità di terreno, la potenza scende o il cardio sale.

DATI DELL'USCITA
`;

async function generate(facts: string): Promise<Omit<Coach, 'at'>> {
  const { getAI, getGenerativeModel, GoogleAIBackend, Schema } = await import('firebase/ai');
  const ai = getAI(app, { backend: new GoogleAIBackend() });
  const schema = Schema.object({
    properties: {
      tipo: Schema.string(),
      sintesi: Schema.string(),
      punti: Schema.array({ items: Schema.string() }),
      consiglio: Schema.string(),
    },
  });
  let lastErr: unknown;
  for (const name of MODELS) {
    try {
      const model = getGenerativeModel(ai, {
        model: name,
        generationConfig: { responseMimeType: 'application/json', responseSchema: schema, temperature: 0.4 },
      });
      const res = await model.generateContent(PROMPT + facts);
      const j = JSON.parse(res.response.text());
      return {
        tipo: String(j.tipo ?? '').trim(),
        sintesi: String(j.sintesi ?? '').trim(),
        punti: Array.isArray(j.punti) ? j.punti.map(String).filter(Boolean).slice(0, 6) : [],
        consiglio: String(j.consiglio ?? '').trim(),
        model: name,
      };
    } catch (e) {
      lastErr = e;
      // modello inesistente o senza quota: provo il successivo; altri errori (servizio spento, rete) li riporto subito
      if (!/not found|404|not supported|no longer available|quota|429|RESOURCE_EXHAUSTED/i.test(String((e as Error)?.message ?? e))) break;
    }
  }
  throw new Error(coachError(lastErr));
}

/** Errore di Gemini in parole semplici. */
function coachError(e: unknown): string {
  const m = String((e as Error)?.message ?? e);
  if (/api-not-enabled|not been used|disabled|SERVICE_DISABLED|PERMISSION_DENIED/i.test(m))
    return "Gemini non è ancora attivo nel progetto Firebase: apri la console di Firebase, sezione AI Logic, e premi Inizia scegliendo Gemini Developer API.";
  if (/quota|429|RESOURCE_EXHAUSTED/i.test(m)) return 'Gemini ha raggiunto il limite gratuito: riprova tra un po’.';
  if (/network|fetch|offline/i.test(m)) return 'Connessione assente: riprova quando sei online.';
  return `Gemini non ha risposto: ${m}`;
}

/** Analizza un'uscita e salva il commento sull'uscita. */
export async function coachRide(uid: string, act: Activity, stream?: Stream, settings?: Settings): Promise<Coach> {
  const s = stream ?? (await loadStream(uid, act));
  const st = settings ?? (await getSettings(uid));
  const all = await allActivities(uid);
  const facts = rideFacts(act, s, derive(s), st, all);
  const coach: Coach = { ...(await generate(facts)), at: Date.now() };
  await updateActivity(uid, act.id, { coach });
  return coach;
}

let running = false;
/** Dopo una sincronizzazione: analizza le uscite degli ultimi 3 giorni che non hanno ancora il commento. */
export async function coachNewRides(uid: string, max = 3) {
  if (running) return;
  running = true;
  try {
    const now = Date.now() / 1000;
    const list = (await allActivities(uid))
      .filter((a) => !a.coach && canCoach(a) && a.startTime > now - 3 * 86400)
      .sort((a, b) => b.startTime - a.startTime)
      .slice(0, max);
    if (!list.length) return;
    const st = await getSettings(uid);
    for (const a of list) await coachRide(uid, a, undefined, st);
    notifyActivitiesChanged();
  } catch {
    // in automatico non disturbo: si può sempre ripetere dal pulsante nella pagina dell'uscita
  } finally {
    running = false;
  }
}
