// Netz aus Liften und Pisten für die Wegwahl der Gäste. Reine Funktion des Zustands
// (Lifte, Pisten, Gelände), wird nur neu berechnet, wenn sich Lifte oder Pisten ändern.
// Kein Three.js, kein DOM.
import { canTransfer, isInValley, withinConnectionRadius } from '../core/connect';
import { distance, liftRidePath, middleStationProgress, type RidePath } from '../core/geometry';
import { descentId, hasDescent, middleSectionId } from '../core/lift-ids';
import { SKILLS, type Difficulty, type GameState, type Id, type Lift, type Piste, type SkillLevel, type Vec2 } from '../core/state';
import type { Terrain } from '../core/terrain';
import { networkSignature } from './network-key';
import { buildBasePistes, buildPisteEdges, createRouteCollector, createTerminalCheck } from './network-routes';

// Der Netzschlüssel (Text und Zahlen) liegt in network-key.ts, die Strecken in network-routes.ts; hier bleiben die
// Typen, die Vorlieben und der Aufbau des Netzes. Die Namen bleiben von hier aus erreichbar.
export { networkHash, networkSignature } from './network-key';
export { MAX_ROUTE_PISTES, MAX_ROUTES_PER_LIFT } from './network-routes';

/**
 * Welche Schwierigkeiten ein Können fährt, mit Vorliebe als Gewicht (Startwerte fürs Balancing).
 * Zusammen mit den Anteilen der Könnensstufen (SKILL_WEIGHTS in sim.ts: 30 % Anfänger, 45 % Fortgeschrittene,
 * 25 % Experten) ergibt das bei freien Pisten aller drei Arten etwa 40 % blaue, 40 % rote und 20 % schwarze
 * Abfahrten (bis 0.4: blau 3, rot 2, schwarz 0,25 für Fortgeschrittene, blau 1, rot 3, schwarz 4 für Experten
 * und 35/45/20 % Können, rund 56/32/12 %). Anfänger fahren rot nur notfalls, Fortgeschrittene schwarz nur notfalls.
 */
export const PISTE_PREFERENCE: Record<SkillLevel, Partial<Record<Difficulty, number>>> = {
  beginner: { blue: 1, red: 0.25 },
  intermediate: { blue: 2, red: 3.5, black: 0.6 },
  expert: { blue: 0.5, red: 2, black: 4 },
};

/**
 * Talfahrt zu einem Lift (Eintrag des Netzes bergauf): Kopie mit vertauschten Stationen, ohne Mittelstation (v1 fährt
 * ohne Halt durch), ohne Pisten und Umstiege; Fahrlinie und Länge wie bergauf. `buildNetwork` legt sie nur bei
 * `hasDescent` an; die Simulation baut sie auch für eine gerade gesperrte Talfahrt, damit Fahrende zu Ende fahren.
 */
export function createDescent(info: LiftInfo): LiftInfo {
  const everyone = (): Record<SkillLevel, boolean> => ({ beginner: true, intermediate: true, expert: true });
  const { middle: _middle, ...rest } = info.lift;
  const downLift: Lift = { ...rest, id: descentId(info.lift.id), bottom: { ...info.lift.top }, top: { ...info.lift.bottom }, feeder: false };
  return {
    lift: downLift,
    baseId: info.lift.id,
    descent: true,
    ridePath: info.ridePath,
    cableLength: info.cableLength,
    inValley: false,
    pistes: [],
    middlePistes: [],
    middleProgress: null,
    suits: everyone(),
    ownSuits: everyone(),
    transfers: [],
  };
}

/**
 * Welche Schwierigkeiten ein Können hauptsächlich fährt (Gewicht mindestens die Hälfte des größten),
 * nach Vorliebe sortiert. Beispiel Experte: schwarz, rot. Für Meldungen („keine blaue Piste“).
 */
export function preferredDifficulties(skill: SkillLevel): Difficulty[] {
  const entries = (Object.entries(PISTE_PREFERENCE[skill]) as [Difficulty, number][]).sort((a, b) => b[1] - a[1]);
  const top = entries[0]?.[1] ?? 0;
  return entries.filter(([, weight]) => weight >= top / 2).map(([difficulty]) => difficulty);
}

/** Umstieg: Fußweg von einer Bergstation gerade hinüber zur Talstation (bzw. Mittelstation) eines anderen Lifts. */
export interface WalkLink {
  /** Wo der Weg beginnt (Bergstation). */
  readonly from: Vec2;
  /** Der Lift (bzw. Abschnitt), zu dessen Talstation der Weg führt. */
  readonly to: LiftInfo;
  /** Länge des Weges in Metern. */
  readonly length: number;
}

export interface LiftInfo {
  /**
   * Der Lift; beim Abschnitt ab der Mittelstation eine Kopie mit eigener Id, Talstation = Mittelstation, ohne Zubringer.
   * Bei der Talfahrt eine Kopie mit Id `<id>:down`, vertauschten Stationen (`bottom` = echte Bergstation, `top` = echte
   * Talstation), ohne Mittelstation und ohne Zubringer.
   */
  readonly lift: Lift;
  /** Id des echten Lifts im Zustand (beim Abschnitt ab der Mittelstation und bei der Talfahrt die der Gondel). */
  readonly baseId: Id;
  /** Talfahrt: Einstieg an der Bergstation, Fahrt bergab zur Talstation; fehlt bei allen Einstiegen bergauf. */
  readonly descent?: true;
  /**
   * Fahrlinie (Tal → ggf. Mitte → Berg), gleich wie in der Lift-Darstellung. Bei der Talfahrt dieselbe Linie wie bergauf
   * (nicht umgedreht); die Talfahrt läuft sie rückwärts (Fortschritt p liegt bei 1 − p der Linie).
   */
  readonly ridePath: RidePath;
  /** Länge der Fahrlinie in Metern (räumlich); Fortschritt 0 bis 1 bezieht sich darauf. */
  readonly cableLength: number;
  /** Liegt die Talstation im Tal (vom Ankunftsort aus zu Fuß erreichbar)? */
  readonly inValley: boolean;
  /** Befahrbare Pisten, die an der Bergstation beginnen. */
  readonly pistes: readonly PisteInfo[];
  /** Befahrbare Pisten, die an der Mittelstation beginnen (Ausstieg in der Mitte); leer ohne Mittelstation und beim Abschnitt. */
  readonly middlePistes: readonly PisteInfo[];
  /** Fortschritt (0 bis 1) der Mittelstation auf der Fahrlinie; null ohne Mittelstation und beim Abschnitt. */
  readonly middleProgress: number | null;
  /** Abschnitt Mittelstation → Bergstation mit eigener Schlange (Einstieg in der Mitte); fehlt ohne Mittelstation. */
  readonly middleSection?: LiftInfo;
  /** Gibt es oben (oder an der Mittelstation) eine passende Piste für das Können, auch über einen Umstieg in einen anderen Lift? */
  readonly suits: Readonly<Record<SkillLevel, boolean>>;
  /** Wie suits, aber nur mit den Pisten direkt an Berg- und Mittelstation. */
  readonly ownSuits: Readonly<Record<SkillLevel, boolean>>;
  /** Umstiege von der Bergstation zu Talstationen (bzw. Mittelstationen) anderer Lifte im Verbindungsradius. */
  readonly transfers: readonly WalkLink[];
}

/**
 * Eine befahrbare Strecke. Bei einer einzelnen Piste ist `piste` der Zustandseintrag. Führt die Strecke über
 * Abzweige oder Einmündungen über mehrere Pisten, ist `piste` ein zusammengesetzter Eintrag
 * (Id = Ids mit „>“ verbunden, Linienzug = Teilstücke hintereinander, schwerste Schwierigkeit, schmalste Breite),
 * der nicht im Zustand steht; `pisteIds` nennt die beteiligten echten Pisten.
 */
export interface PisteInfo {
  /**
   * Bei einer einzelnen Piste der lebende Zustandseintrag, bei einer zusammengesetzten Strecke eine Kopie vom Bau des
   * Netzes: nur Id, Linienzug, Art und Breite gelten überall; `condition` und `builtAt` altern in der Kopie.
   * Den Zustand der Pisten liest man deshalb über `pisteIds` aus dem Spielzustand.
   */
  readonly piste: Piste;
  /**
   * Linienzug der Strecke beim Bau des Netzes. Bei einer einzelnen Piste dasselbe Array wie `piste.points`;
   * `editPiste` weist ein neues Array zu, ein altes Netz behält so die alte Geometrie (Abgleich in `reconcile`).
   */
  readonly points: readonly Vec2[];
  readonly length: number;
  readonly start: Vec2;
  readonly end: Vec2;
  readonly pisteIds: readonly Id[];
  /** Befahrene Länge (m) auf jeder beteiligten Piste, gleiche Reihenfolge wie `pisteIds` (für den Verschleiß). */
  readonly partLengths: readonly number[];
}

export interface Network {
  readonly signature: string;
  /** Die echten Lifte (ohne Abschnitte ab der Mittelstation). */
  readonly lifts: readonly LiftInfo[];
  /** Abschnitte Mittelstation → Bergstation der Gondeln mit Mittelstation. */
  readonly middleSections: readonly LiftInfo[];
  /** Alle Einstiege bergauf mit eigener Schlange: Lifte und Abschnitte ab der Mittelstation (ohne Talfahrten). */
  readonly boardable: readonly LiftInfo[];
  /**
   * Talfahrten der Gondeln mit erlaubter Talfahrt: Einstieg an der Bergstation, eigene Schlange. Bewusst nicht
   * in `boardable`, `valleyLifts`, `endLift`, `transfers` und `reachableLifts`: die normale Wahl kennt sie nicht, nur der
   * Talweg der Heimgehenden (`src/skiers/valley-exit.ts`).
   */
  readonly descents: readonly LiftInfo[];
  /** Talfahrt nach Id des echten Lifts. */
  readonly descentOf: ReadonlyMap<Id, LiftInfo>;
  /** Lifte, Abschnitte und Talfahrten nach Id. */
  readonly liftById: ReadonlyMap<Id, LiftInfo>;
  readonly pisteById: ReadonlyMap<Id, PisteInfo>;
  /** Talstationen (und Mittelstationen) im Tal, vom Tal aus zu Fuß erreichbar. */
  readonly valleyLifts: readonly LiftInfo[];
  /**
   * Einstieg am Ende einer Strecke (nach Id der Strecke): der nächste Lift bzw. Abschnitt, dessen Talstation im
   * Verbindungsradius des Endes liegt. Fehlt bei Enden im Tal ohne Station in der Nähe (dort stehen alle Tal-Lifte offen).
   */
  readonly endLift: ReadonlyMap<Id, LiftInfo>;
}

export function suitsSkill(skill: SkillLevel, difficulty: Difficulty): boolean {
  return (PISTE_PREFERENCE[skill][difficulty] ?? 0) > 0;
}

/** Wie `LiftInfo`, aber noch veränderlich: Umstiege und Eignung werden erst ergänzt, wenn alle Lifte angelegt sind. */
interface LiftDraft extends Omit<LiftInfo, 'suits' | 'transfers' | 'middleSection'> {
  suits: Record<SkillLevel, boolean>;
  transfers: WalkLink[];
  middleSection?: LiftDraft;
}

/**
 * Baut das Netz. Alle Verbindungen zwischen Lift und Piste gelten im gemeinsamen Verbindungsradius
 * CONNECTION_RADIUS (src/core/connect.ts). Eine Piste ist befahrbar, wenn ihr Ende im Radius einer Talstation
 * (oder Mittelstation) oder im Tal liegt; sonst endet sie im Nichts und wird nicht gewählt. Eine Piste gehört zu
 * jeder Bergstation im Radius ihres Anfangs. Umstiege: Liegt die Talstation eines Lifts im Radius der Bergstation
 * eines anderen (und nach der Höhenregel des Fußwegs `walkUphillOk` nicht zu hoch), gehen Gäste zu Fuß hinüber.
 * Mittelstation einer Gondel: Pisten mit Anfang im Radius gehören zur Mittelstation (Ausstieg in der Mitte,
 * `middlePistes`); ein Pistenende im Radius von ihr ist befahrbar, dort steigt man in den Abschnitt
 * Mittelstation → Bergstation (`middleSection`, eigene Schlange) wieder ein.
 * Abzweige und Einmündungen zwischen Pisten gelten bis PISTE_LINK_RADIUS.
 * excludeId: Bau, der gerade abgerissen wird (auch wenn er noch im Zustand steht).
 */
export function buildNetwork(state: Pick<GameState, 'lifts' | 'pistes'>, terrain: Terrain, excludeId?: Id): Network {
  const lifts = state.lifts.filter((lift) => lift.id !== excludeId);
  const bases = buildBasePistes(state.pistes, excludeId);
  const isTerminal = createTerminalCheck(lifts, terrain);
  const pisteInfos = new Map<Id, PisteInfo>();
  for (const info of bases) if (isTerminal(info.end)) pisteInfos.set(info.piste.id, info);
  const collect = createRouteCollector(bases, buildPisteEdges(bases, lifts, terrain), isTerminal);

  const { liftInfos, middleSections } = buildLiftInfos(lifts, terrain, collect, pisteInfos);
  const boardable: readonly LiftDraft[] = [...liftInfos, ...middleSections];

  // Talfahrten: Kopie mit vertauschten Stationen, ohne Mittelstation (v1 fährt ohne Halt durch), ohne
  // Pisten und Umstiege. Fahrlinie und Länge wie bergauf, damit die Talfahrt zum gezeichneten Seil passt.
  const descents: LiftInfo[] = [];
  for (const info of liftInfos) {
    if (hasDescent(info.lift)) descents.push(createDescent(info));
  }

  linkTransfers(liftInfos, boardable, terrain);
  propagateSuits(boardable);

  return {
    signature: networkSignature(state, excludeId, terrain.revision),
    lifts: liftInfos,
    middleSections,
    boardable,
    descents,
    descentOf: new Map(descents.map((info) => [info.baseId, info])),
    liftById: new Map([...boardable, ...descents].map((info) => [info.lift.id, info])),
    pisteById: pisteInfos,
    valleyLifts: boardable.filter((info) => info.inValley),
    endLift: findEndLifts(pisteInfos, boardable),
  };
}

/** Eignung der Strecken für ein Können: gibt es mindestens eine Strecke einer Art, die es fährt? */
function suitsOf(infos: readonly PisteInfo[]): Record<SkillLevel, boolean> {
  const suits = (skill: SkillLevel): boolean => infos.some((info) => suitsSkill(skill, info.piste.difficulty));
  return { beginner: suits('beginner'), intermediate: suits('intermediate'), expert: suits('expert') };
}

/**
 * Lifte und Abschnitte ab der Mittelstation (noch ohne Umstiege). Die Strecken ab Berg- und Mittelstation werden auch
 * in `pisteInfos` eingetragen (Reihenfolge: Lift für Lift, erst Bergstation, dann Mittelstation).
 */
function buildLiftInfos(
  lifts: readonly Lift[],
  terrain: Terrain,
  collect: (station: Vec2) => PisteInfo[],
  pisteInfos: Map<Id, PisteInfo>,
): { liftInfos: LiftDraft[]; middleSections: LiftDraft[] } {
  const middleSections: LiftDraft[] = [];
  const liftInfos = lifts.map((lift): LiftDraft => {
    const fromTop = collect(lift.top);
    const fromMiddle = lift.middle ? collect(lift.middle) : [];
    for (const info of [...fromTop, ...fromMiddle]) pisteInfos.set(info.piste.id, info);
    const ridePath = liftRidePath(terrain, lift);
    const ownSuits = suitsOf([...fromTop, ...fromMiddle]);
    // Bergstation und Abschnitt teilen sich die Umstiege (gleiches Array, in `linkTransfers` gefüllt).
    const transfers: WalkLink[] = [];
    let middleSection: LiftDraft | undefined;
    if (lift.middle) {
      // Abschnitt ab der Mittelstation: eigene Schlange und eigener Einstiegstakt (Kapazität wie die Gondel).
      // Kopie zum Bauzeitpunkt; Gondeln lassen sich nicht ausbauen, Kapazität und Tempo bleiben gleich.
      const { middle: _middle, ...rest } = lift;
      const sectionLift: Lift = { ...rest, id: middleSectionId(lift.id), bottom: { x: lift.middle.x, z: lift.middle.z }, feeder: false };
      const sectionPath = liftRidePath(terrain, sectionLift);
      const sectionSuits = suitsOf(fromTop);
      middleSection = {
        lift: sectionLift,
        baseId: lift.id,
        ridePath: sectionPath,
        cableLength: Math.max(1, sectionPath.length),
        inValley: isInValley(terrain, lift.middle),
        pistes: fromTop,
        middlePistes: [],
        middleProgress: null,
        suits: { ...sectionSuits },
        ownSuits: sectionSuits,
        transfers,
      };
      middleSections.push(middleSection);
    }
    return {
      lift,
      baseId: lift.id,
      ridePath,
      cableLength: Math.max(1, ridePath.length),
      inValley: isInValley(terrain, lift.bottom),
      pistes: fromTop,
      middlePistes: fromMiddle,
      middleProgress: lift.middle ? middleStationProgress(ridePath) : null,
      ...(middleSection ? { middleSection } : {}),
      suits: { ...ownSuits },
      ownSuits,
      transfers,
    };
  });
  return { liftInfos, middleSections };
}

/** Umstiege: Ziele sind Talstationen und Mittelstationen (Abschnitte) anderer Lifte im Verbindungsradius der Bergstation. */
function linkTransfers(liftInfos: readonly LiftDraft[], boardable: readonly LiftDraft[], terrain: Terrain): void {
  for (const info of liftInfos) {
    const top = info.lift.top;
    for (const other of boardable) {
      if (other.baseId === info.baseId) continue;
      if (canTransfer(terrain, top, other.lift.bottom)) info.transfers.push({ from: top, to: other, length: distance(top, other.lift.bottom) });
    }
  }
}

/** Eine Bergstation „passt“ auch, wenn man über einen Umstieg zu einem Lift kommt, der oben eine passende Piste hat. */
function propagateSuits(boardable: readonly LiftDraft[]): void {
  for (let changed = true; changed; ) {
    changed = false;
    for (const info of boardable) {
      for (const skill of SKILLS) {
        if (!info.suits[skill] && info.transfers.some((t) => t.to.suits[skill])) {
          info.suits[skill] = true;
          changed = true;
        }
      }
    }
  }
}

/** Einstieg am Ende jeder Strecke: der nächste Lift bzw. Abschnitt, dessen Talstation im Verbindungsradius des Endes liegt. */
function findEndLifts(pisteInfos: ReadonlyMap<Id, PisteInfo>, boardable: readonly LiftInfo[]): Map<Id, LiftInfo> {
  const endLift = new Map<Id, LiftInfo>();
  for (const info of pisteInfos.values()) {
    let best: LiftInfo | undefined;
    let bestDistance = Infinity;
    for (const lift of boardable) {
      const d = distance(lift.lift.bottom, info.end);
      if (withinConnectionRadius(lift.lift.bottom, info.end) && d < bestDistance) {
        best = lift;
        bestDistance = d;
      }
    }
    if (best) endLift.set(info.piste.id, best);
  }
  return endLift;
}

/** Ein Ziel zu Fuß: der Lift (bzw. Abschnitt) und die Länge des geraden Weges zur Talstation. */
export interface Destination {
  readonly info: LiftInfo;
  readonly length: number;
}

/** Lifte, die von einem Pistenende aus zu Fuß zu erreichen sind (im Tal alle Tal-Lifte, sonst im Verbindungsradius). */
export function destinationsFrom(network: Network, terrain: Terrain, point: Vec2): Destination[] {
  return reachableLifts(network, terrain, point).map((info) => ({ info, length: distance(point, info.lift.bottom) }));
}

/** Lifte, deren Talstation (bzw. Mittelstation, als Abschnitt) von diesem Punkt aus zu Fuß erreichbar ist. */
export function reachableLifts(network: Network, terrain: Terrain, point: Vec2): LiftInfo[] {
  const result = isInValley(terrain, point) ? [...network.valleyLifts] : [];
  for (const info of network.boardable) {
    if (!result.includes(info) && withinConnectionRadius(info.lift.bottom, point)) result.push(info);
  }
  return result;
}
