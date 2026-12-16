// Stockeinsatz-Abdrücke (rein, ohne three/DOM, ohne Zufall): Beim Stockeinsatz am Schwungwechsel (`pose.ts`: `updatePlant`,
// `PLANT_TOUCH`) setzt der Fahrer die Stockspitze in den Schnee; an dieser Stelle bleibt ein kleiner Abdruck, bei Tempo mit kurzem
// Schleifstreifen. Der Verfolger rechnet dieselbe Folge wie die Figur (gleiche Eingaben an `updatePlant`), liest aber nichts aus ihr.
// Die Zeichnung steht im Netz der Skispur (`trail-render.ts`, ein Zeichenaufruf).
import { clamp } from '../core/math';
import { createPlantState, PLANT_DURATION, PLANT_TOUCH, updatePlant, type PlantState } from './pose';
import { riderSpeed, type RiderState } from './physics';

/** Stockspitze beim Einsatz: so weit vor dem Fahrer (m) und seitlich der Mitte (m). */
export const POLE_TIP_AHEAD = 0.55;
export const POLE_TIP_SIDE = 0.5;
/** Größe des Abdrucks: Breite (m), Länge des Schleifstreifens je m/s Tempo, kleinste und größte Länge (m). */
export const POLE_MARK_WIDTH = 0.13;
export const POLE_MARK_DRAG_PER_SPEED = 0.04;
export const POLE_MARK_MIN_LENGTH = 0.12;
export const POLE_MARK_MAX_LENGTH = 0.5;
/** Deckkraft des Abdrucks vor dem Verblassen. */
export const POLE_MARK_ALPHA = 0.55;
/** Abdrücke im Ring je Qualitätsstufe (niedrig: keine). */
export const POLE_MARK_SLOTS: Readonly<Record<'low' | 'medium' | 'high', number>> = { low: 0, medium: 8, high: 16 };
/** Größte Zahl Abdrücke, für die der Puffer angelegt wird. */
export const POLE_MARK_MAX = 16;

/** Ein Abdruck: Spitze (x, z), Fahrtrichtung (Winkel wie `RiderState.heading`) und Länge des Schleifstreifens nach hinten (m). */
export interface PoleMark {
  x: number;
  z: number;
  heading: number;
  length: number;
}

export function createPoleMark(): PoleMark {
  return { x: 0, z: 0, heading: 0, length: 0 };
}

/** Darf jetzt ein Stock eingesetzt werden? Wie `plantAllowed` der Figur (nicht sitzend, nicht gestürzt, am Boden, keine Hocke/Schieben/Bremse). */
export function plantAllowed(state: RiderState): boolean {
  return state.fallen !== true && state.grounded && !state.tuck && !state.pushing && !state.braking;
}

/** Verfolgt den Stockeinsatz und meldet den Augenblick, in dem die Stockspitze den Schnee berührt. */
export class PoleMarkTracker {
  readonly plant: PlantState = createPlantState();

  /**
   * Ein Bild: führt den Einsatz nach; berührt die Spitze in diesem Bild den Schnee (der Fortschritt überschreitet `PLANT_TOUCH`),
   * liefert sie den Abdruck (in `out`), sonst null.
   */
  step(state: RiderState, dt: number, out: PoleMark): PoleMark | null {
    const touch = PLANT_TOUCH * PLANT_DURATION;
    const before = this.plant.time;
    const speed = riderSpeed(state);
    updatePlant(this.plant, state.edge, speed, dt, plantAllowed(state));
    const after = this.plant.time;
    if (!(before < touch && after >= touch && after < PLANT_DURATION)) return null;
    return poleMarkAt(state, this.plant.side, speed, out);
  }

  reset(): void {
    Object.assign(this.plant, createPlantState());
  }
}

/** Abdruck der Stockspitze für `side` (1 = linker Stock, −1 = rechter). Rechts der Fahrtrichtung ist (−sin h, cos h). */
export function poleMarkAt(state: RiderState, side: number, speed: number, out: PoleMark): PoleMark {
  const fx = Math.cos(state.heading);
  const fz = Math.sin(state.heading);
  out.x = state.x + fx * POLE_TIP_AHEAD + fz * side * POLE_TIP_SIDE;
  out.z = state.z + fz * POLE_TIP_AHEAD - fx * side * POLE_TIP_SIDE;
  out.heading = state.heading;
  out.length = clamp(POLE_MARK_MIN_LENGTH + POLE_MARK_DRAG_PER_SPEED * speed, POLE_MARK_MIN_LENGTH, POLE_MARK_MAX_LENGTH);
  return out;
}
