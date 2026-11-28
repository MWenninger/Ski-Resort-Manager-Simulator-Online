// Anstell-Zone einer Station für die Gäste-Ansicht: Welche Station hinter einer Einstiegs-Id steht, und die
// zwischengespeicherte Lage der Zone mit der geglätteten Zahl der Wartenden. Rein bis auf `terrain.heightAt`, kein Three.js.
import type { Id, Lift } from '../core/state';
import {
  queueSlotCount,
  queueStairFoot,
  queueZonePath,
  stationFloorHeight,
  stationFrame,
  toWorld,
  type QueuePath,
  type StationFrame,
  type StationKind,
} from '../core/station-layout';
import type { Terrain } from '../core/terrain';
import type { SkillCounts } from './display-flow';
import { emptyCounts } from './flow-count';
import { queueStationOf } from './queue-flow';

/** Eine Anstell-Zone gibt es an Tal- und Mittelstation (Mittelstation nur mit `lift.middle`); heute für Lifte und `<id>:middle`. */
export interface QueueStation {
  lift: Lift;
  which: StationKind;
}

/**
 * Schlange an einer Station: geglättete und gezeigte Zahl der Wartenden (mit Hysterese), Können, Zähler des Vorrückens und die
 * Lage der Zone (zwischengespeichert nach Typ, Lage und Gelände-Revision).
 */
export interface QueueFlow {
  key: string;
  lift: Lift;
  which: StationKind;
  path: QueuePath;
  frame: StationFrame;
  /** Absolute Höhe des Decks der Station (m). */
  deckY: number;
  /** Absolute Höhe des Geländes am Treppenfuß (m): Treppe und Podeste rechnen ab hier (`queueStairHeight`). */
  stairFootY: number;
  slots: number;
  smoothed: number;
  shown: number;
  /** Vorrücken in Plätzen (siehe `advanceShift`) und die Anzeigezeit, bis zu der er fortgeschrieben ist. */
  shift: number;
  shiftTime: number | null;
  skills: SkillCounts;
  seen: number;
}

/** Station mit Anstell-Zone hinter einer Einstiegs-Id (null: keine Zone); je Bild zwischengespeichert (`reset`). */
export interface StationResolver {
  (entryId: Id): QueueStation | null;
  reset(): void;
}

export function createStationResolver(getLifts: () => readonly Lift[]): StationResolver {
  const cache = new Map<Id, QueueStation | null>();
  const resolve = (entryId: Id): QueueStation | null => {
    const cached = cache.get(entryId);
    if (cached !== undefined) return cached;
    let station: QueueStation | null = null;
    const parsed = queueStationOf(entryId);
    if (parsed) {
      const lift = getLifts().find((l) => l.id === parsed.liftId);
      if (lift && (parsed.which === 'bottom' || lift.middle)) station = { lift, which: parsed.which };
    }
    cache.set(entryId, station);
    return station;
  };
  return Object.assign(resolve, { reset: () => cache.clear() });
}

/** Schlüssel der Lage einer Anstell-Zone (Typ, Station, Lage der Stationen, Gelände-Revision). */
export function queueFlowKey(station: QueueStation, terrainRevision: number): string {
  const { lift, which } = station;
  return `${lift.type}:${which}:${lift.bottom.x},${lift.bottom.z}:${lift.top.x},${lift.top.z}:${lift.middle ? `${lift.middle.x},${lift.middle.z}` : ''}:${terrainRevision}`;
}

/** Zone der Station: bleibt `existing` gültig (gleicher Schlüssel), wird es mit dem aktuellen Lift zurückgegeben, sonst neu gerechnet (Zähler bleiben). */
export function queueFlowFor(terrain: Terrain, station: QueueStation, existing: QueueFlow | undefined, frame: number): QueueFlow {
  const { lift, which } = station;
  const key = queueFlowKey(station, terrain.revision);
  if (existing && existing.key === key) {
    existing.lift = lift;
    return existing;
  }
  const path = queueZonePath(lift.type, which);
  const origin = stationFrame(lift, which);
  const foot = queueStairFoot(path.layout);
  const footAt = toWorld(origin, foot.side, foot.along);
  return {
    key,
    lift,
    which,
    path,
    frame: origin,
    deckY: terrain.heightAt(origin.center.x, origin.center.z) + stationFloorHeight(lift.type),
    stairFootY: terrain.heightAt(footAt.x, footAt.z),
    slots: queueSlotCount(path),
    smoothed: existing?.smoothed ?? 0,
    shown: existing?.shown ?? 0,
    shift: existing?.shift ?? 0,
    shiftTime: existing?.shiftTime ?? null,
    skills: existing?.skills ?? emptyCounts(),
    seen: frame,
  };
}
