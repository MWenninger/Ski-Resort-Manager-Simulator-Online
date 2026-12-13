// Schritt 1 der Gäste-Ansicht: Fahrende je Lift, Abfahrende je Piste, Wartende je Anstell-Zone und Gehende je Weg
// nach Können zählen. Rein (kein Three.js), liest nur den Zustand.
import { baseLiftId, isDescentId } from '../core/lift-ids';
import type { GameState, Id, SkillLevel, Vec2 } from '../core/state';
import type { SkillCounts } from './display-flow';
import { currentPisteId } from './load';
import { guestWalkPoint, isWalkingActivity } from './motion';
import { hutDoorRoute, queueEntryTargets, walkAnchors, walkRouteFor, walkTargetFor, type WalkRoute } from './walk-routes';

export const emptyCounts = (): SkillCounts => ({ beginner: 0, intermediate: 0, expert: 0 });

/** Zählt einen Gast mit `skill` unter `id` (legt den Eintrag bei Bedarf an). */
export function countSkill(map: Map<Id, SkillCounts>, id: Id, skill: SkillLevel): void {
  let counts = map.get(id);
  if (!counts) {
    counts = emptyCounts();
    map.set(id, counts);
  }
  counts[skill]++;
}

/** Zählung eines Bildes: je Lift, Piste, Einstiegs-Id der Schlange und Fußweg; `flowed` = Gäste, die als Strom gezeigt werden. */
export interface GuestBins {
  readonly riders: Map<Id, SkillCounts>;
  readonly skiers: Map<Id, SkillCounts>;
  readonly queuers: Map<Id, SkillCounts>;
  readonly walkers: Map<string, { route: WalkRoute; counts: SkillCounts }>;
  readonly flowed: Set<Id>;
}

export function createGuestBins(): GuestBins {
  return { riders: new Map(), skiers: new Map(), queuers: new Map(), walkers: new Map(), flowed: new Set() };
}

/**
 * Zählt alle Gäste in `bins` (vorher geleert). `hasQueueZone`: ob hinter einer Einstiegs-Id eine Anstell-Zone gezeigt wird
 * (Wartende dort zählen als Statisten der Zone, nicht als einzelne Figur).
 */
export function countGuests(state: GameState, bins: GuestBins, hasQueueZone: (entryId: Id) => boolean): void {
  const { riders, skiers, queuers, walkers, flowed } = bins;
  riders.clear();
  skiers.clear();
  queuers.clear();
  walkers.clear();
  flowed.clear();
  const pisteIds = new Set(state.pistes.map((p) => p.id));
  let anchors: Vec2[] | null = null;
  let entries: Map<string, Vec2> | null = null;
  for (const guest of state.guests) {
    const a = guest.activity;
    // Talfahrende sitzen in unsichtbaren Gondeln talwärts; sie zählen nicht zur Belegung bergauf.
    if (a.kind === 'riding') {
      if (!isDescentId(a.liftId)) countSkill(riders, baseLiftId(a.liftId), guest.skill);
    } else if (a.kind === 'queueing') {
      // Wartende werden als Statisten in der Zone gezeigt (Zahl und Können hier gezählt, Schritt „Schlangen“).
      if (hasQueueZone(a.liftId)) countSkill(queuers, a.liftId, guest.skill);
    } else if (a.kind === 'skiing') {
      // Auf einer Strecke über mehrere Pisten (Kette) zählt die Teilpiste, auf der der Gast gerade fährt.
      const id = pisteIds.has(a.pisteId) ? a.pisteId : currentPisteId(a.pisteId, a.part);
      countSkill(skiers, id, guest.skill);
    } else if (isWalkingActivity(a)) {
      // Zu Fuß Gehende laufen als ruhiger Strom auf ihrem Weg (Anzeigeuhr), nicht mit dem Tempo der Simulation.
      anchors ??= walkAnchors(state);
      // Inzwischen steht die Position der Gehenden nicht mehr im Zustand, sondern folgt aus Start und Zeit (motion.ts).
      const here = guestWalkPoint(guest, state.time) ?? guest.position;
      // Wer zu einer Tal- oder Mittelstation geht, kommt am Eingang der Anstell-Zone an (die Simulation behält die Station).
      entries ??= queueEntryTargets(state.lifts);
      // Einkehrende gehen zur Tür der Hütte (nicht zum Ring um sie); ist die Hütte weg, gilt das Ziel der Simulation.
      const hut = a.kind === 'eating' ? state.huts.find((h) => h.id === a.hutId) : undefined;
      const route = hut ? hutDoorRoute(anchors, { x: here.x, z: here.z }, hut) : walkRouteFor(anchors, { x: here.x, z: here.z }, walkTargetFor(entries, a.target));
      if (route) {
        let entry = walkers.get(route.key);
        if (!entry) {
          entry = { route, counts: emptyCounts() };
          walkers.set(route.key, entry);
        }
        entry.counts[guest.skill]++;
        flowed.add(guest.id);
      }
    }
  }
}
