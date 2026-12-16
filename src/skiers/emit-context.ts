// Gemeinsame Typen der Zeichen-Schritte der Gäste-Ansicht: Jeder Schritt (`emit-*.ts`) bekommt einen
// schmalen Kontext und setzt seine Figuren über `put`. Rein, kein Three.js; die Figur selbst zeichnet `figures-render.ts`.
import type { GameState, SkillLevel } from '../core/state';
import type { Terrain } from '../core/terrain';
import type { FlowSeeds } from './flow-seeds';
import type { NearGuests } from './guest-swing';

/** Seilanker eines Sessels (Welt): der Aufhängepunkt am Seil, um den Fahrzeug und sitzende Gäste gemeinsam vergrößert werden. */
export interface CableAnchor {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * Setzt eine Figur (stehend, bzw. mit `seated` sitzend mit Ursprung am Sitzpunkt) oder, weit weg, einen Punkt. Sitzende im Sessel
 * bekommen den Seilanker `anchor`: Sie werden wie das Fahrzeug um diesen Punkt mit demselben Faktor `k` vergrößert (`src/render/scale-by-distance.ts`: `k = scaleByDistance(Abstand des Ankers zur Kamera, Referenzabstand, min(GUEST_K_MAX, VEHICLE_K_MAX))`).
 */
export type PutFigure = (x: number, y: number, z: number, heading: number, skill: SkillLevel, seated?: boolean, anchor?: CableAnchor, lean?: number) => void;

/** Was jeder Schritt braucht: Zustand (nur lesen), Gelände, Anzeigezeit und die Setz-Funktion. */
export interface EmitContext {
  readonly put: PutFigure;
  readonly state: GameState;
  readonly terrain: Terrain;
  /**
   * Höhe der GEZEICHNETEN Bodenfläche (W2a: 20-m-Netz, im Fahrmodus das feine Netz um den Fahrer). Darauf liegt das Pistenband
   * (+1 cm); Abfahrende stehen hierauf statt auf `terrain.heightAt`, sonst steckten sie bis 0,3 m im Band oder schwebten darüber.
   */
  readonly ground: (x: number, z: number) => number;
  readonly displayTime: number;
  /**
   * Kann an (x, z) überhaupt etwas gezeichnet werden? Falsch nur, wenn schon der waagerechte Abstand zur Kamera die
   * Punkt-Reichweite übersteigt (`put` würde den Gast ohnehin weglassen); spart Höhenabfrage und Rechnung (W1L-f).
   */
  readonly near: (x: number, z: number) => boolean;
  /** Feste Werte der Strom-Figuren (W1L-f). */
  readonly seeds: FlowSeeds;
  /**
   * Schwünge der Gäste nahe dem Fahrer: gesetzt nur im Fahrmodus (`active`); `emitPistes` schwingt nahe Strom-Figuren aus und
   * trägt die nächsten für Spur und Staub ein. Fehlt der Wert (Tests), gibt es keine Schwünge.
   */
  readonly swing?: NearGuests | null;
  /** Sitz des Fahrmodus-Spielers (Lift, Fahrzeug, Platz): dort wird kein Gast gezeichnet. */
  readonly playerSeat?: { readonly liftId: string; readonly carrier: number; readonly seat: number } | null;
}
