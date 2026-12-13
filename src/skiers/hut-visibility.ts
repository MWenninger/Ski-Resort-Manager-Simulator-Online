// Sichtbarkeit der Einkehrenden an der Hütte (Plan Zugang H, nur Darstellung; die Simulation bleibt unverändert):
// Ein Gast in der Aktivität `eating` (ab der Ankunft am Ring um die Hütte, `until` gesetzt) ist im Haus und wird nicht
// gezeichnet. In den letzten Sekunden vor `until` kommt er aus der Tür und geht zu seiner Ringstelle (`ring`, die Position,
// an der die Simulation ihn weiterführt), damit die Darstellung am Ende nicht springt. Reine Funktionen, kein Three.js.
import type { Vec2 } from '../core/state';
import { WALK_SPEED } from './motion';

/** Eingabe der Entscheidung: Spielzeit, Ende der Einkehr, Tür der Hütte und die Ringstelle des Gasts (Sim-Position). */
export interface HutGuestInput {
  readonly time: number;
  readonly until: number;
  readonly door: Vec2;
  readonly ring: Vec2;
}

/** Was von einem Einkehrenden zu sehen ist: nichts (drinnen), auf dem Weg von der Tür zum Ring oder am Ring stehend. */
export type HutGuestShow =
  | { readonly kind: 'hidden' }
  | { readonly kind: 'walking'; readonly x: number; readonly z: number; readonly heading: number; readonly fromDoor: number }
  | { readonly kind: 'standing'; readonly x: number; readonly z: number; readonly heading: number };

/** Dauer (Spielsekunden) des Wegs von der Tür zum Ring in der Gehgeschwindigkeit der Simulation. */
export function exitSeconds(door: Vec2, ring: Vec2): number {
  return Math.hypot(ring.x - door.x, ring.z - door.z) / WALK_SPEED;
}

/** Entscheidet, ob und wo ein einkehrender Gast (mit gesetztem `until`) zur Zeit `time` gezeichnet wird. */
export function hutGuestShow(input: HutGuestInput): HutGuestShow {
  const { time, until, door, ring } = input;
  const dx = ring.x - door.x;
  const dz = ring.z - door.z;
  const length = Math.hypot(dx, dz);
  const heading = length > 1e-6 ? Math.atan2(dx, dz) : 0;
  const duration = length / WALK_SPEED;
  if (time >= until) return { kind: 'standing', x: ring.x, z: ring.z, heading };
  if (duration <= 0 || time < until - duration) return { kind: 'hidden' };
  const along = Math.min(1, Math.max(0, (time - (until - duration)) / duration));
  return { kind: 'walking', x: door.x + dx * along, z: door.z + dz * along, heading, fromDoor: along * length };
}
