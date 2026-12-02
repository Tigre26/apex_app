import { useEffect, useRef, useState } from 'react';
import { logout, useUser } from '../auth';
import { useMapStyle, useSettings } from '../settings';
import { MAP_STYLES } from '../lib/mapStyles';
import { applyTheme, COLOR_DEFS, DEFAULT_COLORS, resolveTheme, type CustomColors, type ThemeMode, type ThemeName } from '../lib/theme';
import type { Settings } from '../lib/types';
import { BikesCard } from '../components/Bikes';

export function SettingsPage() {
  const user = useUser();
  const { settings, save } = useSettings();
  const mapStyle = useMapStyle();
  const [ftp, setFtp] = useState('');
  const [weight, setWeight] = useState('');
  const [maxHr, setMaxHr] = useState('');
  const [saved, setSaved] = useState(false);
  // dal riquadro delle manutenzioni nella home: porto alla sezione bici
  useEffect(() => {
    if (location.hash === '#bici') requestAnimationFrame(() => document.getElementById('bici')?.scrollIntoView({ block: 'start' }));
  }, []);

  useEffect(() => {
    setFtp(settings.ftp ? String(settings.ftp) : '');
    setWeight(settings.weightKg ? String(settings.weightKg).replace('.', ',') : '');
    setMaxHr(settings.maxHr ? String(settings.maxHr) : '');
  }, [settings]);

  const num = (s: string) => {
    const v = parseFloat(s.replace(',', '.'));
    return Number.isFinite(v) && v > 0 ? v : undefined;
  };

  return (
    <div className="settings-page">
      <h1>Impostazioni</h1>
      <form
        className="card form"
        onSubmit={async (e) => {
          e.preventDefault();
          const s: Record<string, number | null> = {
            ftp: num(ftp) ?? null,
            weightKg: num(weight) ?? null,
            maxHr: num(maxHr) ?? null,
          };
          await save(s as never);
          setSaved(true);
          setTimeout(() => setSaved(false), 2000);
        }}
      >
        <label>
          FTP (W)
          <input inputMode="numeric" value={ftp} onChange={(e) => setFtp(e.target.value)} placeholder="es. 250" />
        </label>
        <label>
          Peso (kg)
          <input inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} placeholder="es. 70,5" />
        </label>
        <label>
          Frequenza cardiaca massima (bpm)
          <input inputMode="numeric" value={maxHr} onChange={(e) => setMaxHr(e.target.value)} placeholder="es. 185" />
        </label>
        <button className="btn primary">{saved ? 'Salvato' : 'Salva'}</button>
      </form>
      <BikesCard />
      <ThemeCard settings={settings} save={save} />
      <div className="card form">
        <h3>Mappa predefinita</h3>
        <p className="muted">Si usa nella mappa delle uscite e nelle anteprime della home e dei segmenti.</p>
        <div className="map-choice">
          {MAP_STYLES.map((m) => (
            <button
              key={m.id}
              type="button"
              className={'map-option' + (mapStyle === m.id ? ' on' : '')}
              onClick={() => save({ mapStyle: m.id })}
              aria-pressed={mapStyle === m.id}
            >
              <img src={m.tile(12, 2164, 1464)} alt="" loading="lazy" />
              <span>{m.label}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="card">
        <p>
          Accesso come <b>{user.email}</b>
        </p>
        <button className="btn ghost" onClick={logout}>
          Esci
        </button>
      </div>
    </div>
  );
}

const MODES: { v: ThemeMode; l: string }[] = [
  { v: 'dark', l: 'Scuro' },
  { v: 'light', l: 'Chiaro' },
  { v: 'auto', l: 'Automatico' },
];

function Swatch({ t }: { t: ThemeName | 'auto' }) {
  const c = (n: ThemeName) => DEFAULT_COLORS[n];
  const one = (n: ThemeName) => (
    <>
      <i style={{ background: c(n).card, width: '70%' }} />
      <i style={{ background: c(n).accent, width: '40%' }} />
      <i style={{ background: c(n).text, width: '55%', opacity: 0.6 }} />
    </>
  );
  if (t === 'auto')
    return (
      <span className="theme-swatch" style={{ background: `linear-gradient(135deg, ${c('light').bg} 50%, ${c('dark').bg} 50%)` }}>
        <i style={{ background: c('light').accent, width: '40%' }} />
        <i style={{ background: c('dark').accent, width: '40%', marginLeft: 'auto' }} />
      </span>
    );
  return (
    <span className="theme-swatch" style={{ background: c(t).bg }}>
      {one(t)}
    </span>
  );
}

/** Tema chiaro/scuro e colori di interfaccia, grafici e mappe. */
export function ThemeCard({ settings, save }: { settings: Settings; save: (s: Settings) => Promise<void> }) {
  const mode = settings.theme ?? 'dark';
  const name = resolveTheme(mode);
  // modifiche ai colori: si vedono subito, si salvano quando smetti di trascinare
  const [draft, setDraft] = useState<CustomColors | null>(null);
  const colors = draft ?? settings.colors ?? {};
  const custom = colors[name] ?? {};
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // palette "Personalizzati": i colori creati (anche quelli in uso nei due temi)
  const [pick, setPick] = useState<string | null>(null);
  const usedColors = (c: CustomColors) => [...Object.values(c.dark ?? {}), ...Object.values(c.light ?? {})].map((v) => v.toLowerCase());
  const palette = [...new Set([...usedColors(colors), ...(settings.palette ?? [])])].slice(0, 24);

  function setColors(next: CustomColors) {
    setDraft(next);
    applyTheme(mode, next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      // nella palette vanno solo i colori definitivi (non quelli intermedi mentre si trascina)
      const pal = [...new Set([...usedColors(next), ...(settings.palette ?? [])])].slice(0, 24);
      save({ colors: next, palette: pal }).then(() => setDraft(null));
    }, 700);
  }
  function setColor(k: string, v: string | null) {
    const mine = { ...custom };
    if (v && v.toLowerCase() !== DEFAULT_COLORS[name][k]) mine[k] = v;
    else delete mine[k];
    setColors({ ...colors, [name]: mine });
  }
  const groups = [...new Set(COLOR_DEFS.map((d) => d.group))];
  const changed = Object.keys(custom).length;

  return (
    <div className="card theme-card">
      <h3>Aspetto</h3>
      <div className="theme-choice" role="group" aria-label="Tema">
        {MODES.map((m) => (
          <button key={m.v} type="button" className={'theme-option' + (mode === m.v ? ' on' : '')} aria-pressed={mode === m.v} onClick={() => save({ theme: m.v })}>
            <Swatch t={m.v} />
            {m.l}
          </button>
        ))}
      </div>
      <p className="muted section-hint" style={{ marginTop: '.6rem' }}>
        {mode === 'auto' ? `Segue il telefono o il computer (ora: ${name === 'light' ? 'chiaro' : 'scuro'}). ` : ''}I colori qui sotto valgono per il
        tema {name === 'light' ? 'chiaro' : 'scuro'}: ogni tema ha i suoi.
      </p>
      <div className="color-group">
        <h4>Personalizzati</h4>
        {palette.length === 0 ? (
          <p className="muted section-hint">Qui compaiono i colori che crei: potrai usarli anche per altri dettagli.</p>
        ) : (
          <>
            <div className="palette">
              {palette.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={'palette-swatch' + (pick === c ? ' on' : '')}
                  style={{ background: c }}
                  aria-label={`Colore ${c}`}
                  aria-pressed={pick === c}
                  onClick={() => setPick(pick === c ? null : c)}
                />
              ))}
            </div>
            <p className="muted section-hint">
              {pick ? (
                <>
                  Tocca <b>Usa</b> accanto ai dettagli da colorare.{' '}
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => {
                      save({ palette: (settings.palette ?? []).filter((c) => c !== pick) });
                      setPick(null);
                    }}
                    disabled={usedColors(colors).includes(pick)}
                    title={usedColors(colors).includes(pick) ? 'È in uso: prima cambia i dettagli che lo usano' : undefined}
                  >
                    Togli dalla palette
                  </button>
                </>
              ) : (
                'Tocca un colore per usarlo anche su altri dettagli.'
              )}
            </p>
          </>
        )}
      </div>
      {groups.map((g) => (
        <div key={g} className="color-group">
          <h4>{g}</h4>
          {COLOR_DEFS.filter((d) => d.group === g).map((d) => {
            const val = custom[d.k] ?? DEFAULT_COLORS[name][d.k];
            return (
              <label key={d.k} className="color-row">
                <span>{d.l}</span>
                <button type="button" className="color-reset" disabled={!custom[d.k]} onClick={(e) => { e.preventDefault(); setColor(d.k, null); }}>
                  Predefinito
                </button>
                {pick && (
                  <button
                    type="button"
                    className="color-use"
                    disabled={val.toLowerCase() === pick}
                    onClick={(e) => {
                      e.preventDefault();
                      setColor(d.k, pick);
                    }}
                  >
                    <i style={{ background: pick }} /> Usa
                  </button>
                )}
                <input type="color" value={val} onChange={(e) => setColor(d.k, e.target.value)} aria-label={d.l} />
              </label>
            );
          })}
        </div>
      ))}
      {changed > 0 && (
        <button type="button" className="btn wide" onClick={() => setColors({ ...colors, [name]: {} })}>
          Ripristina tutti i colori del tema {name === 'light' ? 'chiaro' : 'scuro'}
        </button>
      )}
    </div>
  );
}
