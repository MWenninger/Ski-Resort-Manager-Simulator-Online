// Gemeinsame Typen der Zeichen-Schritte der Gäste-Ansicht: Jeder Schritt (`emit-*.ts`) bekommt einen
// schmalen Kontext und setzt seine Figuren über `put`. Rein, kein Three.js; die Figur selbst zeichnet `figures-render.ts`.
import type { GameState, SkillLevel } from '../core/state';
import type { Terrain } from '../core/terrain';

/** Setzt eine Figur (stehend, bzw. mit `seated` sitzend mit Ursprung am Sitzpunkt) oder, weit weg, einen Punkt. */
export type PutFigure = (x: number, y: number, z: number, heading: number, skill: SkillLevel, seated?: boolean) => void;

/** Was jeder Schritt braucht: Zustand (nur lesen), Gelände, Anzeigezeit und die Setz-Funktion. */
export interface EmitContext {
  readonly put: PutFigure;
  readonly state: GameState;
  readonly terrain: Terrain;
  readonly displayTime: number;
}
