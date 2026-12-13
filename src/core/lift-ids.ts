// Id-Konvention der Lift-Abschnitte (Mittelstation, Talfahrt) und Lifttypen mit Talfahrt. Reine Funktionen, kein Three.js.
import type { Id, Lift, LiftType } from './state';

/**
 * Endung der Id des Abschnitts Mittelstation → Bergstation einer Gondel. Der Abschnitt ist kein eigener Lift im
 * Zustand, nur ein Eintrag im Netz mit eigener Schlange an der Mittelstation; Gäste in dieser Schlange oder auf
 * diesem Abschnitt tragen seine Id in `activity.liftId`.
 */
const MIDDLE_SECTION_SUFFIX = ':middle';

/**
 * Endung der Id der Talfahrt einer Gondel: Einstieg an der Bergstation, Fahrt zur Talstation, eigene Schlange.
 * Wie der Abschnitt kein eigener Lift im Zustand; Gäste in dieser Schlange oder Talfahrt tragen die Id in `activity.liftId`.
 */
const DESCENT_SUFFIX = ':down';

/** Lifttypen mit Talfahrt (Entscheidung: nur Gondeln; Sessel ließen sich hier ergänzen). */
export const DESCENT_LIFT_TYPES: readonly LiftType[] = ['gondola'];

/** Id des Abschnitts ab der Mittelstation zur Lift-Id. */
export function middleSectionId(liftId: Id): Id {
  return `${liftId}${MIDDLE_SECTION_SUFFIX}`;
}

/** Id der Talfahrt (Einstieg an der Bergstation) zur Lift-Id. */
export function descentId(liftId: Id): Id {
  return `${liftId}${DESCENT_SUFFIX}`;
}

/** Ist die Id die einer Talfahrt (`<id>:down`)? */
export function isDescentId(id: Id): boolean {
  return id.endsWith(DESCENT_SUFFIX);
}

/** Ist die Id die eines Abschnitts ab der Mittelstation (`<id>:middle`)? */
export function isMiddleSectionId(id: Id): boolean {
  return id.endsWith(MIDDLE_SECTION_SUFFIX);
}

/** Hat dieser Lift eine Talfahrt? Nur die Typen aus DESCENT_LIFT_TYPES, und nur ohne `descentAllowed: false`. */
export function hasDescent(lift: Pick<Lift, 'type' | 'descentAllowed'>): boolean {
  return DESCENT_LIFT_TYPES.includes(lift.type) && lift.descentAllowed !== false;
}

/** Id des echten Lifts zu einer Lift-, Abschnitts- oder Talfahrt-Id (für Anzeigen, Zählung und Abriss). */
export function baseLiftId(id: Id): Id {
  if (id.endsWith(MIDDLE_SECTION_SUFFIX)) return id.slice(0, -MIDDLE_SECTION_SUFFIX.length);
  if (id.endsWith(DESCENT_SUFFIX)) return id.slice(0, -DESCENT_SUFFIX.length);
  return id;
}
