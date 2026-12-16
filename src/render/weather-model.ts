// Wetter je Tag (plan-update-ipad.md Teil 3), rein ohne three und DOM: sonnig, bewölkt oder Schneefall, fest aus
// Seed und Tagesnummer (`core/day.ts` `dayNumber`), dazu das Aussehen je Wetter (Faktoren auf Licht, Wolkendecke, Dunst, Schneefall)
// und der Talnebel am Morgen. Reine Darstellung: nichts davon wirkt auf die Simulation, der Spielstand kennt kein Wetter.
// Angewandt in `app/lighting.ts` (Licht, Himmel, Atmosphäre) und `rider/snowfall-render.ts` (Flocken, über `render/weather.ts`).
import { OPEN_SECONDS } from '../core/day';
import { clamp01, lerp, smoothstep } from '../core/math';
import { hashUnitNumber } from '../core/hash';
import { deriveSeed } from '../core/rng';
import { CLOUD_COVER } from './sky-model';

export type WeatherKind = 'sunny' | 'cloudy' | 'snow';
export const WEATHER_KINDS: readonly WeatherKind[] = ['sunny', 'cloudy', 'snow'];

/**
 * Anteile der Wetter (Summe 1): meist sonnig, gut ein Viertel bewölkt, jeder fünfte Tag mit Schneefall. Der erste Tag eines Spiels ist
 * immer sonnig (erster Eindruck; `FIRST_DAY_SUNNY`).
 */
export const WEATHER_SHARES: Readonly<Record<WeatherKind, number>> = { sunny: 0.52, cloudy: 0.28, snow: 0.2 };

/** Aussehen eines Wetters; alle Faktoren sind 1 bzw. die Werte von heute bei „sonnig“ (dann sieht alles aus wie vor G5). */
export interface WeatherLook {
  /** Faktor auf die Stärke der Sonne. */
  sun: number;
  /** Faktor auf die Stärke des Himmelslichts (bedeckt etwas heller, damit Schnee nicht grau wird). */
  sky: number;
  /** 0 bis 1: wie stark Himmelslicht, Dunst- und Himmelsfarben zu einem neutralen Grau gehen (bedeckter Himmel). */
  gray: number;
  /** Wolkendecke des Himmels (0 bis 1; sonnig = `CLOUD_COVER`). */
  cloudCover: number;
  /** Stärke der Wolkenschatten am Boden (0 = keine; Anteil, um den das Licht unter einer Wolke sinkt). */
  cloudShadow: number;
  /** Bedeckung der Wolkenschatten am Boden (0 bis 1; 0,45 ≈ 29 % des Bodens im Schatten). */
  shadowCover: number;
  /** Wetterdunst ohne Landgrenze (1/m am Talboden) und seine Skalenhöhe (m): Sicht bei Schneefall. */
  mist: number;
  mistHeight: number;
  /** Faktor auf den Talnebel am Morgen (0 bis 1). */
  morningFog: number;
  /** Anteil des Schneefalls (0 bis 1) an der eingestellten Flockenzahl. */
  snowfall: number;
  /** Faktor auf den Glanz (Bloom). */
  bloom: number;
}

/** Wolkenschatten an sonnigen Tagen: dezent (das Licht sinkt unter einer Wolke um ein gutes Viertel). */
export const CLOUD_SHADOW_SUNNY = 0.28;

export const WEATHER_LOOKS: Readonly<Record<WeatherKind, Readonly<WeatherLook>>> = {
  sunny: { sun: 1, sky: 1, gray: 0, cloudCover: CLOUD_COVER, cloudShadow: CLOUD_SHADOW_SUNNY, shadowCover: 0.45, mist: 0, mistHeight: 2500, morningFog: 1, snowfall: 0, bloom: 1 },
  cloudy: { sun: 0.45, sky: 1.12, gray: 0.45, cloudCover: 0.68, cloudShadow: 0.2, shadowCover: 0.5, mist: 6e-5, mistHeight: 2500, morningFog: 0.6, snowfall: 0.25, bloom: 0.35 },
  snow: { sun: 0.12, sky: 1.3, gray: 0.85, cloudCover: 1, cloudShadow: 0, shadowCover: 0.5, mist: 2.6e-4, mistHeight: 2500, morningFog: 0, snowfall: 1, bloom: 0 },
};

/** Der erste Tag eines Spiels ist immer sonnig. */
export const FIRST_DAY_SUNNY = true;

/** Wetter am Tag `day` (Tagesnummer ab 1) der Welt `seed`: deterministisch, ohne Zustand, nie `Math.random`. */
export function weatherForDay(seed: number, day: number): WeatherKind {
  if (FIRST_DAY_SUNNY && day <= 1) return 'sunny';
  const u = hashUnitNumber(Math.floor(day), deriveSeed(seed, 'weather'));
  if (u < WEATHER_SHARES.sunny) return 'sunny';
  if (u < WEATHER_SHARES.sunny + WEATHER_SHARES.cloudy) return 'cloudy';
  return 'snow';
}

/** Stärke des Morgennebels je Tag (0,55 bis 1): nicht jeder Morgen ist gleich dicht. */
export function morningFogStrength(seed: number, day: number): number {
  return 0.55 + 0.45 * hashUnitNumber(Math.floor(day), deriveSeed(seed, 'morning-fog'));
}

/** Aussehen am Tag `day` der Welt `seed`; `alwaysSunny` (Schalter „immer sonnig“) ergibt immer das sonnige Aussehen. */
export function weatherLookForDay(seed: number, day: number, alwaysSunny: boolean): WeatherLook {
  const kind = alwaysSunny ? 'sunny' : weatherForDay(seed, day);
  const look = { ...WEATHER_LOOKS[kind] };
  look.morningFog *= morningFogStrength(seed, day);
  return look;
}

const KEYS = Object.keys(WEATHER_LOOKS.sunny) as (keyof WeatherLook)[];

/** Mischt zwei Aussehen (t = 0 → a, 1 → b), schreibt nach `out`. */
export function mixWeatherLook(a: Readonly<WeatherLook>, b: Readonly<WeatherLook>, t: number, out: WeatherLook): WeatherLook {
  const k = clamp01(t);
  for (const key of KEYS) out[key] = lerp(a[key], b[key], k);
  return out;
}

/** Zeitkonstante (s Anzeigezeit), mit der das gezeigte Wetter dem Wetter des Tags folgt (der Nachtsprung soll nicht springen). */
export const WEATHER_BLEND_TAU = 1.5;

/** Ein Bild weiter: das gezeigte Aussehen `shown` gleitet zum Ziel `target` (exponentiell geglättet). */
export function stepWeatherLook(shown: WeatherLook, target: Readonly<WeatherLook>, frameSeconds: number): WeatherLook {
  const dt = Number.isFinite(frameSeconds) && frameSeconds > 0 ? frameSeconds : 0;
  return mixWeatherLook(shown, target, 1 - Math.exp(-dt / WEATHER_BLEND_TAU), shown);
}

// --- Talnebel am Morgen -----------------------------------------------------------------------------------------------------

/**
 * Talnebel am Morgen: Dichte am Talboden (1/m) und Skalenhöhe (m). Bei 8:30 dicht im Tal (waagerecht 1 km: Durchlass ≈ 0,3), 375 m
 * darüber nur noch ein Achtel davon (Talboden der Testberge ≈ 0–80 m über der tiefsten Stelle, Kartenmitte ≈ 200 m); aufgelöst bis `MORNING_FOG_CLEAR` (10:30). Wirkt ohne Landgrenze (auch auf eigenem Land).
 */
export const MORNING_FOG_DENSITY = 1.2e-3;
export const MORNING_FOG_HEIGHT = 180;
/** Ab Öffnung (8:30) bis so viele Sekunden später löst sich der Nebel auf (2 h → 10:30). */
export const MORNING_FOG_CLEAR = 2 * 3600;

/** Anteil des Morgennebels (0 bis 1) zur Uhrzeit `secondsOfDay` (Sekunden seit Mitternacht): 1 bis 8:30, 0 ab 10:30. */
export function morningFogAmount(secondsOfDay: number): number {
  return 1 - smoothstep(OPEN_SECONDS, OPEN_SECONDS + MORNING_FOG_CLEAR, secondsOfDay);
}
