// Maße der Fahrerfigur (rein): eine Quelle für Zeichnung (`rider-render.ts`, `rider-figure-render.ts`), Bein-IK
// (`rider-ik.ts`), Tests und Messlauf. Alle Längen im Entwurfsmaß (m); gezeichnet wird mit
// `RIDER_FIGURE_SCALE` vergrößert. Ursprung der stehenden Figur auf der Ski-Unterseite, Blick in +z, lokal +x ist links.

/** Vergrößerung der Figur gegenüber dem Entwurf (1 = ~1,75 m): 1,03 ergibt rund 1,8 m (Maßstab-Plan, Leitplanke 1). */
export const RIDER_FIGURE_SCALE = 1.03;

// --- Beine ---
export const THIGH = 0.42;
export const SHIN = 0.42;
/** Radius des Oberschenkels an der Hüfte (die sitzende Figur liegt mit dieser Unterkante auf dem Polster, `lift-ride.ts`). */
export const THIGH_RADIUS = 0.095;
/** Höhe des Knöchels über der Ski-Unterseite (Ski 0,03 + Bindung/Sohle 0,01 + Knöchel im Schuh 0,09). */
export const ANKLE_HEIGHT = 0.13;
/** Seitlicher Abstand der Hüftgelenke von der Beckenmitte. */
export const HIP_X = 0.1;
/** Seitlicher Abstand jeder Skimitte vom Ursprung (halber Skiabstand; `trail-math.ts` SKI_HALF_SPACING 0,12 spurt genau dort). */
export const SKI_X = 0.12;

// --- Oberkörper ---
export const SHOULDER_X = 0.2;
/** Schultergelenk über der Beckenmitte (G-F: 3 cm tiefer als vorher, die Schulterkugel steht nicht mehr über die Trapez-Schräge). */
export const SHOULDER_Y = 0.4;
export const UPPER_ARM = 0.28;
export const FOREARM = 0.26;
/** Halsansatz über der Taille (Ursprung des Kopfes im Rumpf). */
export const HEAD_Y = 0.5;
/**
 * Augenpunkt der Ich-Sicht im Kopfknochen (Entwurfsmaß; Kopfmitte bei y 0,14, Brille 0,137 bis 0,197): auf Augenhöhe hinter dem
 * Glas. Der Kopf (mit Helm, Brille, Schlauchtuch und Kragen) ist in der Ich-Sicht ausgeblendet; Rumpf, Arme, Stöcke und Ski bleiben.
 */
export const FP_EYE_LOCAL = { x: 0, y: 0.155, z: 0.09 } as const;
/**
 * Hüfthöhe sitzend über dem Ursprung. Der Ursprung der sitzenden Figur liegt an der Unterkante des Gesäßes (Hüfte minus
 * `THIGH_RADIUS` ≈ 0): der Aufrufer (`lift-ride.ts`, `RIDER_SEAT_SINK`) setzt ihn auf das Polster.
 */
export const SEATED_HIP_HEIGHT = 0.1;

// --- Ski ---
/** Dicke des Skis unter der Bindung; die Unterseite liegt auf y = 0 des Ski-Knochens, also auf der Fahrfläche. */
export const SKI_THICKNESS = 0.03;
/** Ende des Skis (z, hinter der Bindung) und Beginn der hinteren Aufbiegung. */
export const SKI_TAIL = -0.7;
export const SKI_TAIL_FLAT = -0.64;
/** Beginn der Schaufel (vorderste flache Stelle) und Spitze. */
export const SKI_TIP_FLAT = 0.8;
export const SKI_TIP = 0.98;
/** Höhe der Spitze und des Endes über der Lauffläche. */
export const SKI_TIP_RISE = 0.085;
export const SKI_TAIL_RISE = 0.025;
/** Halbe Breite an Schaufel/Ende und an der Taille (Taillierung). */
export const SKI_HALF_WIDTH_END = 0.045;
export const SKI_HALF_WIDTH_WAIST = 0.036;

/** Halbe Skibreite an der Stelle z (Taillierung als Parabel zwischen Ende und Schaufel). */
export function skiHalfWidth(z: number): number {
  const t = (z - SKI_TAIL_FLAT) / (SKI_TIP_FLAT - SKI_TAIL_FLAT);
  const u = Math.min(1, Math.max(0, t)) * 2 - 1;
  return SKI_HALF_WIDTH_WAIST + (SKI_HALF_WIDTH_END - SKI_HALF_WIDTH_WAIST) * u * u;
}

/** Höhe der Lauffläche über y = 0 an der Stelle z (flach zwischen Ende und Schaufel, davor/dahinter aufgebogen). */
export function skiBaseHeight(z: number): number {
  if (z > SKI_TIP_FLAT) {
    const t = Math.min(1, (z - SKI_TIP_FLAT) / (SKI_TIP - SKI_TIP_FLAT));
    return SKI_TIP_RISE * t * t;
  }
  if (z < SKI_TAIL_FLAT) {
    const t = Math.min(1, (SKI_TAIL_FLAT - z) / (SKI_TAIL_FLAT - SKI_TAIL));
    return SKI_TAIL_RISE * t * t;
  }
  return 0;
}

/** Ein Punkt der Lauffläche (im Ski-Raum), der den Schnee berühren kann; `pos` gruppiert für den Messlauf. */
export interface SkiContactPoint {
  readonly pos: 'tail' | 'mid' | 'tip';
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Stützstellen entlang des flachen Teils der Lauffläche (Ende … Schaufelbeginn). */
const CONTACT_Z: readonly { pos: SkiContactPoint['pos']; z: number }[] = [
  { pos: 'tail', z: SKI_TAIL_FLAT },
  { pos: 'mid', z: -0.32 },
  { pos: 'mid', z: 0 },
  { pos: 'mid', z: 0.3 },
  { pos: 'mid', z: 0.56 },
  { pos: 'tip', z: SKI_TIP_FLAT },
];

/**
 * Kontaktpunkte der Lauffläche je Ski: beide Kanten an jeder Stützstelle. Die IK legt den Ski so, dass der tiefste davon genau auf
 * der Fläche liegt; Tests und Messlauf prüfen dieselben Punkte.
 */
export const SKI_CONTACT_POINTS: readonly SkiContactPoint[] = CONTACT_Z.flatMap(({ pos, z }) => {
  const w = skiHalfWidth(z);
  return [
    { pos, x: -w, y: 0, z },
    { pos, x: w, y: 0, z },
  ];
});
