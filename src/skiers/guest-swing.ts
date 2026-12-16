// Schwünge der Gäste nahe dem Fahrer (rein, ohne Three.js, ohne Zufall): Gäste im Strom auf der Piste fahren im Umkreis
// der Kamera kurze Schwünge um ihre Linie, mit passender Blickrichtung und Kurvenlage. Alles ist eine reine Funktion von Strecke
// (`along`), festen Werten der Figur (`FlowSeed`) und Abstand zur Kamera; Simulation und Fingerabdruck bleiben unberührt (die
// Gäste-Simulation kennt diese Schwünge nicht, `motion.ts` ist unverändert).
//
// Der Zusatz-Schwung wird mit dem Abstand eingeblendet (voll bis `CARVE_FULL_RANGE`, null ab `CARVE_OUT_RANGE`): kein Sprung, wenn
// ein Gast in den Umkreis fährt. Die Linie des Gastes (Spur, Staub, Figur) benutzt dieselbe Funktion `guestOffset`.
import { clamp, smoothstep } from '../core/math';
import { FLOW_SKI_SPEED } from './display-flow';
import { seedLateral, tablePoint, type FlowSeed, type PointOut, type PolylineTable } from './flow-seeds';

/** Qualitätsstufe (gleiche Werte wie `Quality` in `app/settings.ts`; reine Dateien lesen den Vertrag nicht). */
export type LifeQuality = 'low' | 'medium' | 'high';

/** Abstand zur Kamera (m): bis `CARVE_FULL_RANGE` voller Zusatz-Schwung, bis `CARVE_OUT_RANGE` ausgeblendet. */
export const CARVE_FULL_RANGE = 28;
export const CARVE_OUT_RANGE = 40;
/** Periode der Zusatz-Schwünge (m): kürzeste und Spanne darüber, je Figur fest. */
export const CARVE_PERIOD_MIN = 20;
export const CARVE_PERIOD_SPAN = 14;
/** Größte Amplitude des Zusatz-Schwungs (m) und Anteil der halben Pistenbreite, den er höchstens nutzt. */
export const CARVE_AMPLITUDE_MAX = 3.2;
export const CARVE_WIDTH_SHARE = 0.11;
/** Seitlicher Spielraum der Strom-Figuren (Anteil der Breite, wie in `emit-pistes.ts`) und größter Versatz (Anteil der Breite). */
export const LANE_WIDTH_SHARE = 0.4;
export const OFFSET_LIMIT_SHARE = 0.46;
/** Schrittweite (m) der Differenzen für Richtung und Krümmung. */
const SLOPE_STEP = 0.5;
/** Fallbeschleunigung (m/s²) für die Kurvenlage. */
const GRAVITY = 9.81;
/** Größte Kurvenlage (rad). */
export const LEAN_MAX = 0.62;

/** Wie viele Gäste je Stufe Spur und Staub bekommen (die nächsten), Länge und Punktabstand der Spur (m), Staub-Partikel. Niedrig: nichts. */
export interface GuestLifeLimits {
  readonly guests: number;
  readonly trailLength: number;
  readonly trailSpacing: number;
  readonly dust: number;
}

export const GUEST_LIFE_LIMITS: Readonly<Record<LifeQuality, GuestLifeLimits>> = {
  low: { guests: 0, trailLength: 0, trailSpacing: 2, dust: 0 },
  medium: { guests: 6, trailLength: 18, trailSpacing: 2, dust: 60 },
  high: { guests: 12, trailLength: 26, trailSpacing: 1.6, dust: 140 },
};

/** Gewicht des Zusatz-Schwungs 0 … 1 aus dem quadrierten Abstand (m²) zur Kamera. */
export function carveWeight(distanceSquared: number): number {
  if (distanceSquared >= CARVE_OUT_RANGE * CARVE_OUT_RANGE) return 0;
  if (distanceSquared <= CARVE_FULL_RANGE * CARVE_FULL_RANGE) return 1;
  return 1 - smoothstep(CARVE_FULL_RANGE, CARVE_OUT_RANGE, Math.sqrt(distanceSquared));
}

/** Zusatz-Schwung (m, rechts positiv) einer Figur bei Strecke `along` auf einer Piste der Breite `width`, ohne Abstandsgewicht. */
export function carveWave(seed: FlowSeed, along: number, width: number): number {
  const period = CARVE_PERIOD_MIN + ((seed.wavelength - 14) / 14) * CARVE_PERIOD_SPAN;
  const amplitude = Math.min(CARVE_AMPLITUDE_MAX, width * CARVE_WIDTH_SHARE) * (0.65 + 0.35 * seed.speed);
  return amplitude * Math.sin((along * 2 * Math.PI) / period + seed.phase * 1.7);
}

/**
 * Seitlicher Versatz (m, rechts der Fahrtrichtung positiv) der Figur: die gewohnte Spur samt langsamem Pendeln (`seedLateral`)
 * plus der Zusatz-Schwung mit `weight`. Begrenzt auf `OFFSET_LIMIT_SHARE` der Pistenbreite.
 */
export function guestOffset(seed: FlowSeed, along: number, width: number, weight: number): number {
  const base = seedLateral(seed, along) * width * LANE_WIDTH_SHARE;
  const extra = weight > 0 ? weight * carveWave(seed, along, width) : 0;
  const limit = width * OFFSET_LIMIT_SHARE;
  return clamp(base + extra, -limit, limit);
}

/** Haltung der Figur im Schwung. */
export interface SwingPose {
  /** Seitlicher Versatz (m, rechts positiv). */
  offset: number;
  /** Steigung des Versatzes je Meter Strecke (Tangens der Gierdrehung gegen die Pistenrichtung). */
  slope: number;
  /** Kurvenlage (rad, rechts positiv; Vorzeichen wie `RiderState.edge`). */
  lean: number;
}

export function createSwingPose(): SwingPose {
  return { offset: 0, slope: 0, lean: 0 };
}

/**
 * Versatz, Richtung und Kurvenlage zur Strecke `along`: Richtung aus der Steigung des Versatzes, Kurvenlage aus der Querbeschleunigung
 * `speed² · Versatz''` (m/s², `speed` in m/s wirklicher Zeit). Mittlere Differenzen, ohne Zuteilung (schreibt in `out`).
 */
export function swingPose(seed: FlowSeed, along: number, width: number, weight: number, speed: number, out: SwingPose = createSwingPose()): SwingPose {
  const before = guestOffset(seed, along - SLOPE_STEP, width, weight);
  const here = guestOffset(seed, along, width, weight);
  const after = guestOffset(seed, along + SLOPE_STEP, width, weight);
  out.offset = here;
  out.slope = (after - before) / (2 * SLOPE_STEP);
  const curvature = (after - 2 * here + before) / (SLOPE_STEP * SLOPE_STEP);
  out.lean = clamp(Math.atan((speed * speed * curvature) / GRAVITY), -LEAN_MAX, LEAN_MAX);
  return out;
}

/**
 * Blickrichtung (Winkel um die Hochachse, 0 = +z wie `emit-pistes.ts`) aus der Pistenrichtung (dirX, dirZ) und der Steigung des
 * Versatzes: die Tangente ist die Richtung plus Querrichtung × Steigung, Querrichtung (−dirZ, dirX) = rechts.
 */
export function swingHeading(dirX: number, dirZ: number, slope: number): number {
  return Math.atan2(dirX - dirZ * slope, dirZ + dirX * slope);
}

/** Punkt der Pistenmittellinie unter einer Figur samt Richtung und Gewicht des Zusatz-Schwungs dort. */
export interface GuestPoint {
  /** Punkt der Mittellinie der Piste (der Versatz kommt aus `guestOffset`). */
  x: number;
  z: number;
  /** Richtung der Piste hier. */
  dirX: number;
  dirZ: number;
  /** Gewicht 0 … 1 aus dem Abstand dieses Punktes zur Kamera (`carveWeight`). */
  weight: number;
}

const pointBuffer: PointOut = { x: 0, z: 0, dirX: 0, dirZ: 1 };

/** Mittellinienpunkt und Gewicht der Figur (Abstand ihres Punktes mit gewohntem Versatz, wie `emit-pistes.ts`) bei Strecke `along` für eine Kamera bei (cx, cz); schreibt in `out`. */
export function guestPointAt(table: PolylineTable, seed: FlowSeed, along: number, width: number, cx: number, cz: number, out: GuestPoint): GuestPoint {
  const { x: px, z: pz, dirX, dirZ } = tablePoint(table, along, pointBuffer);
  const base = seedLateral(seed, along) * width * LANE_WIDTH_SHARE;
  const x = px - dirZ * base;
  const z = pz + dirX * base;
  const dx = x - cx;
  const dz = z - cz;
  out.x = px;
  out.z = pz;
  out.dirX = dirX;
  out.dirZ = dirZ;
  out.weight = carveWeight(dx * dx + dz * dz);
  return out;
}

/** Tempo der Figur in m/s wirklicher Zeit: Anzeigetempo (aus der Spanne, `seed.speed`) mal Anzeigefaktor (Anzeigezeit je wirklicher Sekunde). */
export function guestSpeed(seed: FlowSeed, displayRate: number): number {
  const [min, max] = FLOW_SKI_SPEED;
  return (min + (max - min) * seed.speed) * Math.max(0, displayRate);
}

/** Ein naher Gast mit allem, was Spur und Staub brauchen (Platz wird wiederverwendet, kein Zuteilen je Bild). */
export interface NearGuest {
  table: PolylineTable | null;
  seed: FlowSeed | null;
  /** Strecke auf der Piste (m), Breite (m), Tempo (m/s wirklicher Zeit), Gewicht des Zusatz-Schwungs. */
  along: number;
  width: number;
  speed: number;
  weight: number;
  /** Lage, Richtung der Piste (dirX, dirZ), Kurvenlage und quadrierter Abstand zur Kamera. */
  x: number;
  y: number;
  z: number;
  dirX: number;
  dirZ: number;
  heading: number;
  lean: number;
  distanceSquared: number;
  /** Fortlaufende Nummer im Bild: Zufallsschlüssel für Staub (stabil je Gast, solange die Reihenfolge der Figuren gleich bleibt). */
  key: number;
}

function createNearGuest(): NearGuest {
  return {
    table: null, seed: null, along: 0, width: 0, speed: 0, weight: 0, x: 0, y: 0, z: 0,
    dirX: 0, dirZ: 1, heading: 0, lean: 0, distanceSquared: 0, key: 0,
  };
}

/** Fest angelegte Plätze der nahen Gäste (größte Zahl über alle Stufen, `GUEST_LIFE_LIMITS`). */
export const MAX_NEAR_SLOTS = 16;

/**
 * Die nächsten Gäste um die Kamera (höchstens `max`), sortiert nach Abstand. `claim` gibt einen Platz zum Füllen, wenn noch Platz
 * ist oder der Gast näher als der entfernteste ist.
 */
export class NearGuests {
  /** Kamera (x, z), Anzeigefaktor (Anzeigezeit je wirklicher Sekunde) und Zahl der Gäste im Bild. */
  cx = 0;
  cz = 0;
  rate = 1;
  count = 0;
  active = false;
  private max = 0;
  private readonly slots: NearGuest[];

  constructor() {
    this.slots = Array.from({ length: MAX_NEAR_SLOTS }, createNearGuest);
  }

  /** Beginnt ein Bild; `max` = 0 oder `active` = false lässt die Liste leer. */
  begin(active: boolean, cx: number, cz: number, rate: number, max: number): void {
    this.active = active;
    this.cx = cx;
    this.cz = cz;
    this.rate = rate;
    this.max = Math.min(MAX_NEAR_SLOTS, Math.max(0, Math.floor(max)));
    this.count = 0;
  }

  /** Quadrierter waagerechter Abstand zur Kamera. */
  distanceSquaredTo(x: number, z: number): number {
    const dx = x - this.cx;
    const dz = z - this.cz;
    return dx * dx + dz * dz;
  }

  /** Gast `index` (nach Abstand, 0 = nächster). */
  at(index: number): Readonly<NearGuest> {
    return this.slots[index]!;
  }

  /**
   * Nimmt einen Gast auf, falls er unter die nächsten `max` gehört; liefert den Platz zum Füllen oder null (setzt dessen
   * `distanceSquared` und hält die Reihenfolge nach Abstand).
   */
  claim(distanceSquared: number): NearGuest | null {
    if (this.max <= 0) return null;
    if (this.count >= this.max && distanceSquared >= this.slots[this.count - 1]!.distanceSquared) return null;
    // Platz für den Neuen: letzten (entferntesten) verdrängen bzw. hinten anhängen, dann nach vorn einsortieren.
    let index = this.count < this.max ? this.count++ : this.count - 1;
    const entry = this.slots[index]!;
    while (index > 0 && this.slots[index - 1]!.distanceSquared > distanceSquared) {
      this.slots[index] = this.slots[index - 1]!;
      index--;
    }
    this.slots[index] = entry;
    entry.distanceSquared = distanceSquared;
    return entry;
  }
}
