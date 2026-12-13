// Bodenhöhe des Fahrers in und an den Stationen (rein): Die Station steht am Boden, ihr Deck liegt `STATION_DECK_RISE`
// über dem hergerichteten Gelände, davor führt eine kurze Schneerampe hinauf (Anstell-Zone: Tal- und Mittelstation) bzw. hinunter
// (Ausstieg der Bergstation). Der Fahrer fährt auf der gezeichneten Fläche; diese Rechnung liefert, wie viel höher als das Gelände
// sie dort liegt (0 außerhalb), damit er nicht in Deck und Rampe steckt. Maße kommen nur aus `core` (Rampe, Öffnung, Halle).
import { exitRampLayout } from '../core/exit-ramp';
import { queueRampParts, queueZoneLayout, stationFloorHeight } from '../core/queue-zone';
import { stationFrame } from '../core/station-frame';
import { STATION_SPECS } from '../core/station-specs';
import type { Lift } from '../core/state';

/** Nur Stationen näher als so viel (m) zur Mitte werden betrachtet (größte Zone: Gassen und Rampe liegen innerhalb). */
const NEAR = 40;

function between(v: number, a: number, b: number): boolean {
  return v >= Math.min(a, b) && v <= Math.max(a, b);
}

function ramp(v: number, from: number, to: number): number {
  return to === from ? 1 : Math.min(1, Math.max(0, (v - from) / (to - from)));
}

/** Anstieg des Bodens über dem Gelände (m) an der Stelle (x, z) wegen der Stationen der Lifte; 0 fern aller Stationen. */
export function stationFloorRise(lifts: readonly Lift[], x: number, z: number): number {
  let rise = 0;
  for (const lift of lifts) {
    const type = lift.type;
    const spec = STATION_SPECS[type];
    if (spec.compact) continue;
    const deck = stationFloorHeight(type);
    const kinds: ('bottom' | 'middle' | 'top')[] = lift.middle ? ['bottom', 'middle', 'top'] : ['bottom', 'top'];
    for (const which of kinds) {
      const frame = stationFrame(lift, which);
      const dx = x - frame.center.x;
      const dz = z - frame.center.z;
      if (Math.abs(dx) > NEAR || Math.abs(dz) > NEAR) continue;
      const along = dx * frame.dir.x + dz * frame.dir.z;
      const side = dx * frame.right.x + dz * frame.right.z;
      const half = spec.width / 2;
      let local = 0;
      if (Math.abs(side) <= half && Math.abs(along) <= spec.length / 2) local = deck;
      if (which === 'top') {
        const exit = exitRampLayout(type);
        // Podest und Rampe liegen quer zur Wand über der Öffnung: Deck bis `rampTopSide`, dann steigt die Rampe nur in `side` ab.
        if (exit.hasRamp && between(along, exit.opening[0], exit.opening[1])) {
          if (side >= exit.side0 - 0.35 && side <= exit.rampTopSide) local = Math.max(local, deck);
          else if (side > exit.rampTopSide && side <= exit.side1) local = Math.max(local, deck * (1 - ramp(side, exit.rampTopSide, exit.side1)));
        }
      } else {
        const parts = queueRampParts(queueZoneLayout(type, which));
        if (parts) {
          // Rampe und Podest liegen quer zur rechten Wand über der Wandöffnung (nicht gespiegelt, auch an der Mittelstation): das Deck
          // reicht von der Wand (Hallenboden `half`) über das Podest bis zur Oberkante der Rampe, die Rampe steigt nur in `side`.
          const { ramp: slope, landing } = parts;
          if (between(along, slope.along0, slope.along1)) {
            if (side >= half && side <= landing.side1) local = Math.max(local, deck);
            else if (side > slope.side0 && side <= slope.side1) local = Math.max(local, deck * (1 - ramp(side, slope.side0, slope.side1)));
          }
        }
      }
      rise = Math.max(rise, local);
    }
  }
  return rise;
}
