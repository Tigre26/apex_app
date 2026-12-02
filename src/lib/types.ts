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
}


export const ACTIVITY_VERSION = 1;
