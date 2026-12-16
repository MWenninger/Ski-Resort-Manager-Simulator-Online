// Gezeigtes Wetter der Sitzung: ein kleiner gemeinsamer Speicher, den `app/lighting.ts` je Bild setzt und andere Zeichnungen lesen
// (Schneefall im Fahrmodus, `rider/snowfall-render.ts`). Kein Zustand des Spiels, keine Uhr. Rechnung und Werte: `weather-model.ts`.
import { WEATHER_LOOKS, type WeatherKind, type WeatherLook } from './weather-model';

const shown: WeatherLook = { ...WEATHER_LOOKS.sunny };
let shownKind: WeatherKind = 'sunny';
let forced: WeatherKind | null = null;

/** Gezeigtes (geglättetes) Aussehen; nicht verändern. */
export function currentWeather(): Readonly<WeatherLook> {
  return shown;
}

/** Wetter des Tags (ohne Glättung), für Anzeigen und Dev-Haken. */
export function currentWeatherKind(): WeatherKind {
  return shownKind;
}

/** Setzt das gezeigte Aussehen (nur `lighting.ts`). */
export function setCurrentWeather(kind: WeatherKind, look: Readonly<WeatherLook>): void {
  shownKind = kind;
  Object.assign(shown, look);
}

/** Dev-Haken: ein Wetter erzwingen (null = wieder nach Seed und Tag). */
export function forcedWeather(): WeatherKind | null {
  return forced;
}

export function forceWeather(kind: WeatherKind | null): void {
  forced = kind;
}

/**
 * Nur im Entwicklungsmodus, Konsole:
 *   __weather.get()            Wetter des Tags und gezeigtes Aussehen
 *   __weather.force('snow')    Wetter erzwingen ('sunny' | 'cloudy' | 'snow'), gleitet in ≈ 3 s hinüber
 *   __weather.force(null)      wieder nach Seed und Tag (Einstellung „wechselnd“ bzw. „immer sonnig“ gilt)
 */
export interface WeatherDevApi {
  get(): { kind: WeatherKind; forced: WeatherKind | null; look: WeatherLook };
  force(kind: WeatherKind | null): void;
}

if (import.meta.env.DEV && typeof window !== 'undefined') {
  const api: WeatherDevApi = {
    get: () => ({ kind: shownKind, forced, look: { ...shown } }),
    force: (kind) => forceWeather(kind),
  };
  (window as unknown as { __weather?: WeatherDevApi }).__weather = api;
}
