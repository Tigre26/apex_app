import type { CustomColors, ThemeMode } from './theme';
import type { MapStyle } from './mapStyles';

export type ActivitySource = 'fit' | 'strava' | 'garmin';

/** Documento /users/{uid}/activities/{id}. Lo stream completo sta in /users/{uid}/streams/{id}. */
export interface Activity {
  id: string;
  /** Versione dell'algoritmo di calcolo (per eventuali ricalcoli futuri). */
  v: number;
  source: ActivitySource;
  sourceRef?: string;
  name: string;
  sport: string;
  subSport?: string;
  /** Bici usata (id di Settings.bikes, o "none"); assente = la predefinita, se è un'uscita in bici. */
  bikeId?: string;
  device?: string;
  /** Inizio, secondi epoch UTC. */
  startTime: number;
  /** Differenza dell'ora locale del dispositivo rispetto a UTC (s), se nota. */
  tzOffset?: number;
  elapsedTime: number;
  movingTime: number;
  distance: number;
  elevGain: number;
  avgSpeed: number;
  maxSpeed: number;
  avgPower?: number;
  maxPower?: number;
  np?: number;
  kj?: number;
  avgHr?: number;
  maxHr?: number;
  avgCad?: number;
  avgTemp?: number;
  powerCurve?: Record<string, number>;
  /** Versione della curva di potenza (2 = con 8 e 16 minuti). */
  pcV?: number;
  hasGps: boolean;
  hasPower: boolean;
  hasHr: boolean;
  /** [sud, ovest, nord, est] */
  bbox?: [number, number, number, number];
  /** Traccia semplificata per le anteprime: [lat, lng, lat, lng, ...] */
  preview?: number[];
  /**
   * Inizio di ogni giro (lap) in secondi dall'inizio dello stream. [] = nessun giro;
   * assente = uscita importata prima che l'app leggesse i giri.
   */
  laps?: number[];
  /** Celle geografiche attraversate (vedi lib/cells.ts). */
  cells?: number[];
  streamParts: number;
  streamBytes: number;
  samples: number;
  importedAt: number;
  /** Ultima modifica (ms): serve a scaricare dal server solo le uscite cambiate. */
  updatedAt?: number;
  /** Commento dell'uscita scritto da Gemini. */
  coach?: Coach;
}

/** Analisi di un'uscita fatta da Gemini (vedi lib/coach.ts). */
export interface Coach {
  /** Tipo di allenamento in poche parole ("Fondo lungo", "Ripetute in soglia"...). */
  tipo: string;
  sintesi: string;
  punti: string[];
  consiglio: string;
  /** Quando è stata fatta (ms) e con quale modello. */
  at: number;
  model: string;
}

export interface Settings {
  ftp?: number;
  weightKg?: number;
  maxHr?: number;
  /** Tipo di mappa predefinito. */
  mapStyle?: MapStyle;
  /** Tema: scuro, chiaro o come il sistema. */
  theme?: ThemeMode;
  /** Colori personalizzati per tema. */
  colors?: CustomColors;
  /** Colori creati dall'utente, da riusare su altri dettagli (più recenti prima). */
  palette?: string[];
  /** Le mie bici, con i km e le manutenzioni. */
  bikes?: Bike[];
}

/** Manutenzione da ripetere ogni tot km (catena, gomme...). */
export interface Reminder {
  id: string;
  name: string;
  everyKm: number;
  /** Km totali della bici quando è stata fatta l'ultima volta. */
  doneKm: number;
  /** Scadenza (km) per cui è già partita la notifica. */
  notifiedDue?: number;
}

export interface Bike {
  id: string;
  name: string;
  /** Km della bici alla data di partenza. */
  startKm: number;
  /** Data di partenza (secondi): da qui si sommano le uscite. */
  since: number;
  isDefault?: boolean;
  retired?: boolean;
  reminders?: Reminder[];
  /** Diario di manutenzione: lavori fatti e lavori programmati. */
  log?: LogEntry[];
}

/** Voce del diario di manutenzione di una bici. */
export interface LogEntry {
  id: string;
  /** Cosa è stato fatto (o cosa c'è da fare). */
  text: string;
  /** Data (secondi): del lavoro fatto, o entro cui farlo se programmato. */
  date?: number;
  /** Km della bici: quando è stato fatto, o a cui farlo se programmato. */
  km?: number;
  /** Lavoro programmato, ancora da fare. */
  planned?: boolean;
  /** Per i programmati: notifica già mandata. */
  notified?: boolean;
}


export const ACTIVITY_VERSION = 1;
