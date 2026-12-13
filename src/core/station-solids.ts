// Massive Teile der Stationen neben der Halle als Grundrisse in Stationskoordinaten:
// Treppe und Podeste der Anstell-Zone (Tal- und Mittelstation), Podest und Rampe des Ausstiegs (Bergstation) und der Technikraum.
// Die Hindernisse des Fahrmodus (`src/rider/obstacles.ts`) machen daraus gedrehte Rechtecke; die Zeichnung liest dieselben Zahlen
// (`queue-zone-render.ts`, `station-render.ts`). Geländer, Gassen und Drehkreuze zählen nicht (durchfahrbar zwischen den Pfosten).
// Der Wächtertest `src/resort/station-solids.test.ts` vergleicht die Grundrisse mit den Ecken der gebauten Geometrie.
import { exitRampSolids } from './exit-ramp';
import { queueZoneSolids } from './queue-zone';
import { techRoomRect, type StationRect } from './station-specs';
import type { LiftType } from './state';

/** Art des massiven Teils (Teil des Hindernis-Tags). */
export type StationSolidPart = 'stair' | 'ramp' | 'room';

export interface StationSolid {
  readonly part: StationSolidPart;
  readonly rect: StationRect;
}

/** Massive Teile einer Station des Typs `type`: `bottom`/`middle` Treppe der Anstell-Zone, `top` Ausstiegsrampe; dazu der Technikraum (alle außer Schlepplift). */
export function stationSolids(type: LiftType, which: 'bottom' | 'middle' | 'top'): StationSolid[] {
  const out: StationSolid[] = [];
  const rects = which === 'top' ? exitRampSolids(type) : queueZoneSolids(type, which);
  for (const rect of rects) out.push({ part: which === 'top' ? 'ramp' : 'stair', rect });
  const room = techRoomRect(type);
  if (room) out.push({ part: 'room', rect: room });
  return out;
}
