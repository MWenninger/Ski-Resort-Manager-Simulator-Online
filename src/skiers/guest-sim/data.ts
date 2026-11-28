// Arbeitsdaten der Gästesimulation (nicht gespeichert, folgen aus dem Zustand), aus sim.ts herausgelöst.
import type { Guest, GuestActivity, Id, Piste, Vec3 } from '../../core/state';
import type { Network } from '../network';
import { EventQueue } from '../event-queue';

export type Walking = Extract<GuestActivity, { kind: 'walking' }>;
export type Leaving = Extract<GuestActivity, { kind: 'leaving' }>;
export type Eating = Extract<GuestActivity, { kind: 'eating' }>;
export type Skiing = Extract<GuestActivity, { kind: 'skiing' }>;

/** Arbeitsdaten der Simulation. Alles daraus folgt aus dem Zustand (siehe rebuildIndex); nichts davon wird gespeichert. */
export interface SimData {
  net: Network;
  /** Wartende je Lift, geordnet nach (since, laufende Nummer der Id); wird beim Einfügen und Entfernen gepflegt. */
  readonly queues: Map<Id, Guest[]>;
  /** Fahrende je Lift (bzw. Abschnitt), in Reihenfolge des Einstiegs (größter Fortschritt zuerst). */
  readonly riders: Map<Id, Guest[]>;
  /** Gäste, die gerade zu Fuß zur Talstation unterwegs sind, je Lift (zählen für die Wartezeit mit). */
  readonly incoming: Map<Id, number>;
  /** Gäste, die das Gebiet in diesem Schritt verlassen. */
  readonly gone: Set<Guest>;
  /** Auslastung je Piste (Gäste / Platz), zuletzt gezählt. */
  loads: ReadonlyMap<Id, number>;
  /** Alle Pisten des Zustands nach Id (für den Pistenzustand je Strecke). */
  pistes: ReadonlyMap<Id, Piste>;
  /** Schlechtester Pistenzustand je Strecke, im Schritt bei Bedarf gefüllt (routeCondition). */
  readonly conditionMemo: Map<Id, number>;
  /** Faktor der Wartezeit am Ende je Strecke (endWaitFactor), im Schritt bei Bedarf gefüllt. */
  readonly endWaitMemo: Map<Id, number>;
  /** Anziehung je Lift und Können (liftAppeal, `<liftId>|<skill>`), im Schritt bei Bedarf gefüllt. */
  readonly appealMemo: Map<string, number>;
  /**
   * Gondeln mit Mittelstation: Abstand (m entlang der Fahrlinie) der Fahrenden aus dem Tal zur Mittelstation, je Lift-Id
   * der kleinste Wert ab der Mitte (above, ≥ 0) und der größte davor (below, < 0). Für die gemeinsame Kapazität des
   * Abschnitts Mitte → Berg (boardLifts), je Schritt aus den Fahrenden-Listen gefüllt.
   */
  readonly middleAbove: Map<Id, number>;
  readonly middleBelow: Map<Id, number>;
  /** Gondeln mit Mittelstation: Zahl der Fahrenden zwischen Tal und Mitte, je Lift-Id. */
  readonly middleBelowCount: Map<Id, number>;
  /** Lifte, deren Schlange sich in diesem Schritt geändert hat (nur dort werden die Plätze neu verteilt). */
  readonly dirty: Set<Id>;
  /** Plätze in der Schlange je Lift (Ort der Stelle i), gültig für das aktuelle Netz. */
  readonly slots: Map<Id, Vec3[]>;
  readonly heap: EventQueue;
  /** Erzeugung des Eintrags je Gast; ältere Einträge der Warteschlange sind überholt. */
  readonly gens: WeakMap<Guest, number>;
  /** Kennung der Hütten für den Zwischenspeicher der Reichweiten (je Schritt höchstens einmal gebaut). */
  hutKey: string | null;
  /**
   * Gäste, die gerade bei einer Hütte einkehren (auch auf dem Weg zum Platz), je Hütten-Id. Vergleichswert für die
   * Sitzplätze (`hutIsFull`); ganz aus den Aktivitäten der Gäste ableitbar, `rebuildIndex` baut ihn neu auf.
   */
  readonly eaters: Map<Id, number>;
}

export function createData(net: Network): SimData {
  return {
    net,
    queues: new Map(),
    riders: new Map(),
    incoming: new Map(),
    gone: new Set(),
    loads: new Map(),
    pistes: new Map(),
    conditionMemo: new Map(),
    endWaitMemo: new Map(),
    appealMemo: new Map(),
    middleAbove: new Map(),
    middleBelow: new Map(),
    middleBelowCount: new Map(),
    dirty: new Set(),
    slots: new Map(),
    heap: new EventQueue(),
    gens: new WeakMap(),
    hutKey: null,
    eaters: new Map(),
  };
}
