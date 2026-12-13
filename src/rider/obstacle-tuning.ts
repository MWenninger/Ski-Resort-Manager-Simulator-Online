// Stellgrößen der Hinderniskollision des Fahrmodus (alle Zahlen an einer Stelle, damit Anpassungen schnell gehen).
// Rein: nur `core`.
import { GARAGE_SCALE, HUT_SCALE, LODGE_PORCH_EXTENT } from '../core/building-dims';

/**
 * Radius eines Baumstamms in Metern (Kollisionskreis; die Krone zählt nicht). Der Stamm der Tanne ist am Fuß 0,7 m, der der Fichte
 * 0,6 m dick (Radius, `terrain/forest-render.ts`), je Baum mit dem Größenfaktor 0,75 bis 1,35 skaliert: 0,65 ist der Mittelwert
 * (vorher 0,5, am Fuß 0,1 bis 0,2 m zu schmal). Reine Dateien dürfen `terrain/` nicht lesen, deshalb steht der Wert hier; der Wächtertest
 * `obstacles-solids.test.ts` liest die Radien aus dem Quelltext der Wald-Darstellung und prüft den Zusammenhang.
 */
export const TREE_TRUNK_RADIUS = 0.65;
/** Radius des Fahrers in Metern (Kreis um die Position am Boden). */
export const RIDER_RADIUS = 0.4;
/** Kantenlänge der Rasterzellen des Baum-Hashs in Metern. */
export const OBSTACLE_CELL_SIZE = 20;

/** Anteil des Geschwindigkeitsanteils senkrecht zum Hindernis, der zurückgeworfen wird (0 = klebt, 1 = voll elastisch). */
export const BOUNCE_RESTITUTION = 0.3;
/** Das Tempo insgesamt wird bei einem Stoß mit diesem Faktor multipliziert (einmal je Aufruf, auch bei mehreren Hindernissen). */
export const IMPACT_SPEED_FACTOR = 0.5;
/** Unterhalb dieser Annäherungsgeschwindigkeit (m/s) senkrecht zum Hindernis gilt es nicht als Stoß (nur Herausschieben). */
export const MIN_IMPACT_SPEED = 0.05;
/** Ab dieser Annäherungsgeschwindigkeit (m/s) senkrecht zum Hindernis stürzt der Fahrer (leichtes Streifen nicht; Fahrmodus `view.ts`). */
export const FALL_IMPACT_STRENGTH = 5;
/** Abstand (m), um den die Position nach einem Treffer über die Hindernisfläche hinaus geschoben wird (gegen Zittern an der Kante). */
export const CONTACT_SKIN = 0.001;

/** Höchste Zahl von Abprallern innerhalb eines `moveAndCollide`-Aufrufs (danach bleibt der Rest der Zeit ungenutzt). */
export const MAX_BOUNCES_PER_CALL = 4;
/** Durchgänge der Überlappungs-Auflösung in `collide` (mehrere Hindernisse gleichzeitig, z. B. Baum in der Ecke eines Hauses). */
export const MAX_RESOLVE_PASSES = 4;
/**
 * Größter Zeitschritt (s), für den der reine Kreistest `collide` ohne `sweep` sicher ist: bei 34 m/s sind das 0,28 m je Schritt,
 * weniger als der kleinste Kollisionsradius (Baum 0,65 + Fahrer 0,4 m). `moveAndCollide` ist davon unabhängig.
 */
export const MAX_COLLIDE_STEP = 1 / 120;

// Gebäudemaße: eine Quelle der Wahrheit in `core/building-dims.ts` (Entwurfsmaße und Skalen der Darstellung); hier nur unter den
// Namen, die `obstacles.ts` kennt. Der Wächtertest `resort/building-dims.test.ts` hält sie mit den gebauten Modellen zusammen.

export { GARAGE_DEPTH, GARAGE_WIDTH, LODGE_DEPTH, LODGE_WIDTHS, SUMMIT_DEPTH, SUMMIT_WIDTH } from '../core/building-dims';

/** Vergrößerung der Hütten und Garagen in der Darstellung (`HUT_SCALE`, `GARAGE_SCALE`); `obstacles.ts` nimmt für beide einen Faktor, der Wächtertest verlangt, dass sie gleich sind. */
export const BUILDING_DISPLAY_SCALE = HUT_SCALE;
/** Skala der Garage in der Darstellung (nur für den Wächtertest gegen `BUILDING_DISPLAY_SCALE`). */
export const GARAGE_DISPLAY_SCALE = GARAGE_SCALE;
/** Veranda der Berghütte vor der Hauswand (+z, Tiefe abzüglich Überlappung). */
export const LODGE_PORCH_DEPTH = LODGE_PORCH_EXTENT;
