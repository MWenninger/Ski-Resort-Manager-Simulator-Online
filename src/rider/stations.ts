// Sprungziele des Fahrmodus (rein): alle Tal-, Mittel- und Bergstationen mit Name, Standort und Blickrichtung.
// Gebraucht von der Karte (Taste M); der Standort liegt wie der Start (`start.ts`) ein Stück neben der Halle.
import { stationFrame } from '../core/station-frame';
import { STATION_SPECS } from '../core/station-specs';
import { queueZoneBounds } from '../core/queue-zone';
import { exitRampLayout } from '../core/exit-ramp';
import { liftName } from '../core/names';
import type { GameState, Lift } from '../core/state';
import type { Terrain } from '../core/terrain';
import { startOffset } from './start';

export type StationKind = 'bottom' | 'middle' | 'top';

/** Seitlicher Abstand (m) zwischen dem Absetzpunkt und der äußersten Kante von Ausstiegsrampe (Bergstation) bzw. Anstell-Zone (Mittelstation). */
export const STATION_SIDE_CLEARANCE = 3;

export const STATION_KIND_LABELS: Readonly<Record<StationKind, string>> = {
  bottom: 'Talstation',
  middle: 'Mittelstation',
  top: 'Bergstation',
};

export interface JumpTarget {
  /** `<liftId>:<bottom|middle|top>`, eindeutig. */
  readonly id: string;
  readonly liftId: string;
  /** Anzeigename, z. B. „Sessellift 2 · Talstation“. */
  readonly label: string;
  readonly kind: StationKind;
  /** Standort der Figur beim Absetzen (nicht die Stationsmitte). */
  readonly x: number;
  readonly z: number;
  /** Blickrichtung (Winkel in der x-z-Ebene, 0 = +x, π/2 = +z): bergab, von der Station zur nächsttieferen. */
  readonly heading: number;
  /** Mitte der Station selbst (für Punkte auf der Karte). */
  readonly stationX: number;
  readonly stationZ: number;
}

/** Abstand vor der Talstation talwärts (m): halbe Hallenlänge plus Vorfeld (`startOffset`, wie der Start). */
export function stationOffset(lift: Pick<Lift, 'type'>): number {
  return startOffset(lift.type);
}

/**
 * Seitenlage (`side`, rechts positiv) des Absetzpunkts neben der Halle. Bergstation: rechts hinter der Ausstiegsrampe. Mittelstation:
 * die Anstell-Zone liegt rechts, der Punkt deshalb links der Halle; zweite Wahl jeweils die Gegenseite.
 */
function sideSpots(type: Lift['type'], kind: StationKind): number[] {
  const half = STATION_SPECS[type].width / 2;
  if (kind === 'top') {
    const ramp = exitRampLayout(type);
    const right = Math.max(half, ramp.hasRamp ? ramp.side1 : half) + STATION_SIDE_CLEARANCE;
    return [right, -(half + STATION_SIDE_CLEARANCE)];
  }
  const zone = queueZoneBounds(type, 'middle');
  return [-(half + STATION_SIDE_CLEARANCE), Math.max(half, zone.side1) + STATION_SIDE_CLEARANCE];
}

function targetFor(lift: Lift, kind: StationKind, terrain: Terrain): JumpTarget {
  const frame = stationFrame(lift, kind);
  // Bergab = gegen die Fahrtrichtung des Lifts.
  const downX = -frame.dir.x;
  const downZ = -frame.dir.z;
  const heading = Math.atan2(downZ, downX);
  const candidates: { x: number; z: number }[] = [];
  if (kind === 'bottom') {
    const d = stationOffset(lift);
    candidates.push({ x: frame.center.x + downX * d, z: frame.center.z + downZ * d });
  } else {
    // Mittel- und Bergstation: seitlich der Halle, außerhalb von Ausstiegsrampe bzw. Anstell-Zone (`sideSpots`).
    for (const side of sideSpots(lift.type, kind)) {
      candidates.push({ x: frame.center.x + frame.right.x * side, z: frame.center.z + frame.right.z * side });
    }
  }
  const spot = candidates.find((c) => terrain.contains(c.x, c.z)) ?? { x: frame.center.x, z: frame.center.z };
  return {
    id: `${lift.id}:${kind}`,
    liftId: lift.id,
    label: `${liftName(lift)} · ${STATION_KIND_LABELS[kind]}`,
    kind,
    x: spot.x,
    z: spot.z,
    heading,
    stationX: frame.center.x,
    stationZ: frame.center.z,
  };
}

/** Alle Sprungziele: Lifte in der Reihenfolge des Zustands, je Lift Tal → Mitte → Berg. */
export function jumpTargets(state: Pick<GameState, 'lifts'>, terrain: Terrain): JumpTarget[] {
  const out: JumpTarget[] = [];
  for (const lift of state.lifts) {
    out.push(targetFor(lift, 'bottom', terrain));
    if (lift.middle) out.push(targetFor(lift, 'middle', terrain));
    out.push(targetFor(lift, 'top', terrain));
  }
  return out;
}
