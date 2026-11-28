// Netzschlüssel: die einzige Stelle, die festlegt, welche Eingaben ein neues Netz auslösen.
// Zwei Darstellungen desselben Schlüssels liegen bewusst nebeneinander: der Text (`networkSignature`, für
// `Network.signature` und den Zwischenspeicher der Verbindungen) und zwei Zahlen (`networkHash`, für den Vergleich
// in jedem Simulationsschritt, ohne Text aufzubauen). Beide lesen dieselben Eingaben:
//   Lift:   Id, Typ, Talstation, Mittelstation (oder keine), Bergstation, Talfahrt-Schalter (`hasDescent`)
//   Piste:  Id, Breite, Zahl der Punkte, Lage jedes Punktes (in dieser Reihenfolge)
//   dazu:   Revision der Änderungsschicht des Geländes; im Text auch der abgerissene Bau (`excludeId`)
// Ein neuer Einflussfaktor muss in beiden Funktionen ergänzt werden; `network-key.test.ts` prüft für jede Eingabe,
// dass Text und Zahlen gemeinsam reagieren. Text und Zahlen selbst dürfen sich nicht ändern (Rechnung unverändert).
// Kein Three.js, kein DOM.
import { hasDescent } from '../core/lift-ids';
import type { GameState, Id } from '../core/state';

/**
 * Kennung der Bauten und des Geländes; ändert sie sich, wird das Netz neu berechnet. Der Lifttyp geht ein: inzwischen
 * hängt die Fahrlinie an der Stationslänge des Typs (`liftRidePath`), ein Ausbau ändert also Seillänge und Fahrzeit
 * (Kapazität und Tempo werden live aus LiftInfo.lift gelesen). Muss dieselben Eingaben berücksichtigen wie
 * `networkHash` (Paritätstest in `net-sync.test.ts`). Ob ein Lift eine Talfahrt hat
 * (`hasDescent`: Gondel ohne `descentAllowed: false`), geht ein; ein Ausbau zur Gondel ist nicht möglich. `terrainRevision` ist die Revision
 * der Änderungsschicht (`Terrain.revision`): Terraforming ändert Höhen und damit Schwierigkeit und Strecken.
 */
export function networkSignature(state: Pick<GameState, 'lifts' | 'pistes'>, excludeId?: Id, terrainRevision = 0): string {
  let signature = `t${terrainRevision}|${excludeId === undefined ? '' : `-${excludeId}|`}`;
  // Stationen mit aufnehmen: Verbindungen hängen am Abstand (Verbindungsradius), nicht nur an der Id.
  for (const lift of state.lifts) {
    const middle = lift.middle ? `${lift.middle.x.toFixed(1)},${lift.middle.z.toFixed(1)}` : '';
    signature += `${lift.id}:${lift.type}:${lift.bottom.x.toFixed(1)},${lift.bottom.z.toFixed(1)}:${middle}:${lift.top.x.toFixed(1)},${lift.top.z.toFixed(1)}${hasDescent(lift) ? ':d' : ''},`;
  }
  signature += '|';
  // Geometrie mit aufnehmen: eine geänderte Piste behält ihre Id.
  for (const piste of state.pistes) {
    // Reihenfolge und Lage jedes Punktes gehen ein (einfache laufende Mischung statt reiner Summe).
    let hash = 0;
    for (const p of piste.points) hash = (hash * 31 + Math.round(p.x * 10) * 7 + Math.round(p.z * 10)) % 1_000_000_007;
    signature += `${piste.id}:${piste.width}:${piste.points.length}:${hash},`;
  }
  return signature;
}

/**
 * Schneller Schlüssel der Bauten und des Geländes für den Vergleich in jedem Simulationsschritt: wie
 * `networkSignature`, aber als zwei Zahlen statt als Text (ohne String-Aufbau). Gleiche Eingaben ergeben gleiche
 * Zahlen; ändert sich eine Lage, eine Id, der Lifttyp, die Breite oder die Zahl der Punkte, ändern sich (praktisch sicher) beide.
 */
export function networkHash(state: Pick<GameState, 'lifts' | 'pistes'>, terrainRevision = 0): readonly [number, number] {
  let a = (terrainRevision | 0) + 0x9e3779b9;
  let b = state.lifts.length * 31 + state.pistes.length;
  const mix = (v: number): void => {
    const n = Math.round(v * 10) | 0;
    a = Math.imul(a ^ n, 0x01000193) + 0x7f4a7c15;
    b = (Math.imul(b, 31) + n) | 0;
  };
  const mixId = (id: string): void => {
    for (let i = 0; i < id.length; i++) {
      const c = id.charCodeAt(i);
      a = Math.imul(a ^ c, 0x01000193);
      b = (Math.imul(b, 131) + c) | 0;
    }
  };
  for (const lift of state.lifts) {
    mixId(lift.id);
    mixId(lift.type);
    mix(lift.bottom.x);
    mix(lift.bottom.z);
    mix(lift.top.x);
    mix(lift.top.z);
    if (lift.middle) {
      mix(lift.middle.x);
      mix(lift.middle.z);
    } else mix(-1);
    if (hasDescent(lift)) mix(-2);
  }
  for (const piste of state.pistes) {
    mixId(piste.id);
    mix(piste.width);
    mix(piste.points.length);
    for (const p of piste.points) {
      mix(p.x);
      mix(p.z);
    }
  }
  return [a, b];
}
