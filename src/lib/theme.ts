// Tema chiaro/scuro e colori personalizzati.
// I colori dell'interfaccia sono variabili CSS; quelli dei grafici e delle mappe si leggono da PALETTE al momento del disegno.

import { setAppIcon } from './appIcon';

export type ThemeMode = 'dark' | 'light' | 'auto';
export type ThemeName = 'dark' | 'light';
/** Colori scelti dall'utente, per tema (solo quelli cambiati). */
export type CustomColors = Partial<Record<ThemeName, Record<string, string>>>;

export interface ColorDef {
  k: string;
  l: string;
  group: string;
  /** Variabile CSS corrispondente (colori dell'interfaccia). */
  css?: string;
}

export const COLOR_DEFS: ColorDef[] = [
  { k: 'accent', l: 'Colore principale (pulsanti, link)', group: 'Interfaccia', css: '--accent' },
  { k: 'accent2', l: 'Evidenziazione (record, selezioni)', group: 'Interfaccia', css: '--accent2' },
  { k: 'bg', l: 'Sfondo', group: 'Interfaccia', css: '--bg' },
  { k: 'card', l: 'Riquadri e finestre', group: 'Interfaccia', css: '--card' },
  { k: 'text', l: 'Testo', group: 'Interfaccia', css: '--text' },
  { k: 'line', l: 'Bordi e linee di separazione', group: 'Interfaccia', css: '--line' },
  { k: 'logo', l: "Icona dell'app", group: 'Interfaccia', css: '--logo' },
  { k: 'track', l: 'Traccia sulla mappa', group: 'Mappe' },
  { k: 'pow', l: 'Potenza', group: 'Grafici' },
  { k: 'hr', l: 'Frequenza cardiaca', group: 'Grafici' },
  { k: 'spd', l: 'Velocità', group: 'Grafici' },
  { k: 'cad', l: 'Cadenza', group: 'Grafici' },
  { k: 'temp', l: 'Temperatura', group: 'Grafici' },
  { k: 'alt', l: 'Altitudine e pendenza', group: 'Grafici' },
  { k: 'ride', l: 'Questa uscita', group: 'Analisi della potenza' },
  { k: 'all', l: 'Sempre', group: 'Analisi della potenza' },
  { k: 'weeks', l: '8 settimane', group: 'Analisi della potenza' },
  { k: 'year', l: "Quest'anno", group: 'Analisi della potenza' },
];

export const DEFAULT_COLORS: Record<ThemeName, Record<string, string>> = {
  dark: {
    accent: '#ff6a2b',
    accent2: '#ffd400',
    bg: '#0f1115',
    card: '#1b2029',
    text: '#e8ebf0',
    line: '#2a313d',
    logo: '#ff6a2b',
    track: '#ff6a2b',
    pow: '#b16cff',
    hr: '#ff5a5f',
    spd: '#3b9cff',
    cad: '#2ec4b6',
    temp: '#ffb020',
    alt: '#8b93a1',
    ride: '#fc5200',
    all: '#9b5cff',
    weeks: '#22d3ee',
    year: '#ffd400',
  },
  light: {
    accent: '#f05a1a',
    accent2: '#d99a00',
    bg: '#f2f3f5',
    card: '#ffffff',
    text: '#16191e',
    line: '#d7dbe1',
    logo: '#ff6a2b',
    track: '#ff5a14',
    pow: '#8e44e8',
    hr: '#e5383b',
    spd: '#1f7ae0',
    cad: '#139c8f',
    temp: '#d97a00',
    alt: '#6b7380',
    ride: '#f05a1a',
    all: '#8a4bf0',
    weeks: '#0aa5c0',
    year: '#d99a00',
  },
};

/** Colori in uso adesso (grafici, mappe): aggiornati da applyTheme. */
export const PALETTE: Record<string, string> = { ...DEFAULT_COLORS.dark };

let current: ThemeName = 'dark';
export const currentTheme = () => current;

const LS_KEY = 'apex:theme';

/** Tema effettivo: con "auto" segue il telefono o il computer. */
export function resolveTheme(mode: ThemeMode): ThemeName {
  if (mode === 'auto') return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  return mode;
}

let media: MediaQueryList | null = null;
let last: { mode: ThemeMode; colors?: CustomColors } = { mode: 'dark' };

export function applyTheme(mode: ThemeMode = 'dark', colors?: CustomColors) {
  last = { mode, colors };
  const name = resolveTheme(mode);
  current = name;
  const custom = colors?.[name] ?? {};
  const root = document.documentElement;
  root.dataset.theme = name;
  Object.assign(PALETTE, DEFAULT_COLORS[name], custom);
  for (const d of COLOR_DEFS) {
    if (!d.css) continue;
    if (custom[d.k]) root.style.setProperty(d.css, custom[d.k]);
    else root.style.removeProperty(d.css);
  }
  // colori derivati: seguono sfondo, riquadri e testo scelti
  root.classList.toggle('custom-surface', !!(custom.bg || custom.card || custom.text));
  root.classList.toggle('custom-line', !!custom.line);
  setFavicon(custom.logo);
  setAppIcon(custom.logo, custom.bg ?? DEFAULT_COLORS[name].bg);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', custom.bg ?? DEFAULT_COLORS[name].bg);
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({ mode, colors }));
  } catch {
    /* spazio pieno o modalità privata */
  }
  // in automatico segue i cambi del sistema (es. sera/mattina)
  if (!media && window.matchMedia) {
    media = window.matchMedia('(prefers-color-scheme: light)');
    media.addEventListener?.('change', () => last.mode === 'auto' && applyTheme(last.mode, last.colors));
  }
}

/** Icona nella scheda del browser, del colore scelto. */
function setFavicon(color?: string) {
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) return;
  if (!color) {
    link.href = '/icon.svg';
    return;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${color}"/><path d="M12 48 L28 18 L36 32 L42 24 L54 48 Z" fill="#fff"/><path d="M28 18 L33 27.5 L30 31 L26 26 Z" fill="#fff" fill-opacity=".75"/></svg>`;
  link.href = 'data:image/svg+xml,' + encodeURIComponent(svg);
}

/** All'avvio, prima di disegnare: l'ultimo tema usato su questo dispositivo. */
export function applySavedTheme() {
  try {
    const s = JSON.parse(localStorage.getItem(LS_KEY) ?? 'null') as { mode?: ThemeMode; colors?: CustomColors } | null;
    applyTheme(s?.mode ?? 'dark', s?.colors);
  } catch {
    applyTheme('dark');
  }
}
