// Entwurfsmaße der Gebäude (Berghütte, Gipfelrestaurant, Garage) an einer einzigen Stelle: die Modelle in
// `src/resort/hut-render.ts`, `hut-models.ts`, `garage-render.ts` und die Hindernisse des Fahrmodus (`src/rider/obstacles.ts`,
// Zahlen in `obstacle-tuning.ts`) lesen sie von hier. Maße in Metern, Front immer +z. Der Wächtertest
// `src/resort/building-dims.test.ts` vergleicht sie mit den Grenzen der gebauten Modelle.
// Reine Konstanten und Funktionen, kein Three.js, kein DOM. Das Hotel hat eigene, spielregelwirksame Maße (`core/hotel.ts`).

/** Vergrößerung der Hütten im Spiel (Entwurf × Faktor). Seit dem Maßstab-Umbau 1,0: der Entwurf ist die echte Größe. */
export const HUT_SCALE = 1;
/** Vergrößerung der Garage samt Raupen im Spiel (Entwurf × Faktor), ebenfalls 1,0. */
export const GARAGE_SCALE = 1;

/** Breite der Berghütte je Ausbaustufe (m); die Tiefe bleibt gleich, damit der Abstand zur Piste nicht schrumpft. */
export const LODGE_WIDTHS: readonly number[] = [10, 14, 18];
/** Tiefe des Berghütten-Hauses (m). */
export const LODGE_DEPTH = 8;
/** Tiefe der Veranda an der Vorderseite (m) und ihre Überlappung mit der Hauswand (m). */
export const LODGE_PORCH_DEPTH = 2.3;
export const LODGE_PORCH_OVERLAP = 0.3;
/** Die Veranda ist um so viel breiter als das Haus (m, insgesamt; je Seite die Hälfte). */
export const LODGE_PORCH_EXTRA_WIDTH = 1.4;

/** Gipfelrestaurant: Breite und Tiefe des Hauptbaus (m); die Terrasse ragt nach vorn darüber hinaus. */
export const SUMMIT_WIDTH = 13;
export const SUMMIT_DEPTH = 8.5;
/** Terrasse des Gipfelrestaurants (Betonplatte auf Sockelhöhe mit Glasbrüstung): um so viel breiter als der Hauptbau (m, insgesamt), reicht vorn `SUMMIT_TERRACE_FRONT` über die Vorderkante hinaus und hinten `SUMMIT_TERRACE_BACK` in den Hauptbau. */
export const SUMMIT_TERRACE_EXTRA_WIDTH = 1.2;
export const SUMMIT_ROOF_FRONT = 2.4;
export const SUMMIT_TERRACE_BACK = 0.5;
export const SUMMIT_TERRACE_FRONT = SUMMIT_ROOF_FRONT + 0.4;

/**
 * Garage: Halle (m) mit vier Toren. Die Breite folgt der Pistenraupe: ihr Räumschild ist 3,7 m breit, die lichte Torbreite
 * (`garageBayWidth`) muss mindestens 4 m betragen, damit sie hinausfährt (Wächtertest).
 */
export const GARAGE_WIDTH = 22;
export const GARAGE_DEPTH = 9;
export const GARAGE_BAYS = 4;
/** Breite der Pfeiler zwischen und neben den Toren (m). */
export const GARAGE_PIER = 0.9;
/** Breite des Räumschilds der Pistenraupe (m, Modell in `garage-render.ts`). */
export const CAT_BLADE_WIDTH = 3.7;

/** Lichte Breite eines Garagentors (m). */
export function garageBayWidth(): number {
  return (GARAGE_WIDTH - GARAGE_PIER * (GARAGE_BAYS + 1)) / GARAGE_BAYS;
}

/** Breite der Berghütte einer Stufe (m); ungültige Stufen werden auf 1 bis 3 begrenzt. */
export function lodgeWidth(level: number): number {
  const index = Math.min(Math.max(Math.round(level) || 1, 1), LODGE_WIDTHS.length) - 1;
  return LODGE_WIDTHS[index] ?? LODGE_WIDTHS[0] ?? 10;
}

/** Breite der Veranda einer Berghütte der Stufe `level` (m). */
export function lodgePorchWidth(level: number): number {
  return lodgeWidth(level) + LODGE_PORCH_EXTRA_WIDTH;
}

/** Ausdehnung der Veranda vor der Hauswand (m): Tiefe abzüglich Überlappung. */
export const LODGE_PORCH_EXTENT = LODGE_PORCH_DEPTH - LODGE_PORCH_OVERLAP;

// ------------------------------------------------------------------ Eingang und Terrasse der Hütten (Plan Zugang H)

/** Höhe (m) der Veranda-Bohlen über dem Hüttenursprung (Mitte der Platte; Oberkante liegt 0,11 m höher). */
export const LODGE_PORCH_HEIGHT = 0.9;
/** Oberkante des Verandabodens über dem Hüttenursprung (m). */
export const LODGE_FLOOR_RISE = LODGE_PORCH_HEIGHT + 0.11;
/** Oberkante der Terrasse des Gipfelrestaurants über dem Hüttenursprung (m, Sockelhöhe). */
export const SUMMIT_DECK_HEIGHT = 1.2;
/** Breite der Lücke im Geländer bzw. in der Brüstung vor der Tür (m): hier gehen die Gäste hinein. */
export const HUT_DOOR_GAP = 1.8;
/** Abstand (m) des Türpunkts vor der Hauswand (auf der Veranda bzw. Terrasse). */
export const HUT_DOOR_OFFSET = 0.6;

/** Tischmitten (x, m) der Berghütte je Stufe auf der Veranda; je Tisch zwei Bänke vorn und hinten. */
export const LODGE_TABLE_X: readonly (readonly number[])[] = [
  [-2.8, 2.6],
  [-5.4, -2.8, 2.6, 5.4],
  [-7.2, -5.0, -2.8, 2.6, 4.8, 7.0],
];
/** Mitte der Veranda in z (m, Hütten-Koordinaten). */
export const LODGE_PORCH_CENTER_Z = LODGE_DEPTH / 2 + LODGE_PORCH_DEPTH / 2 - LODGE_PORCH_OVERLAP;
/** Lage der beiden Bänke eines Tisches relativ zur Verandamitte (m): hinten an der Hauswand und vorn. */
export const LODGE_BENCH_DZ: readonly [number, number] = [-0.75, 0.95];
/** Länge einer Bank (m); darauf sitzen zwei Gäste. */
export const LODGE_BENCH_LENGTH = 1.8;
/** Sitzhöhe der Bänke über dem Hüttenursprung (m, Oberkante). */
export const LODGE_BENCH_TOP = LODGE_PORCH_HEIGHT + 0.55;

/** Gipfelrestaurant: Mitten der Loungetische (x, m) und Lage ihrer Reihe vor der Hauptbau-Kante (m). */
export const SUMMIT_TABLE_X: readonly number[] = [-5.2, -2.9, 2.9, 5.2];
export const SUMMIT_LOUNGE_Z = SUMMIT_DEPTH / 2 + 1.4;
/** Sitzabstand der Loungesofas vom Tisch (m) und Oberkante des Polsters über dem Hüttenursprung (m). */
export const SUMMIT_SOFA_DZ = 0.95;
export const SUMMIT_SOFA_TOP = SUMMIT_DECK_HEIGHT + 0.36;

/** Ein Sitzplatz der Terrasse in Hütten-Koordinaten: Sitzpunkt (x, z, y über dem Ursprung) und Blick (0 = zur Vorderseite +z, π = zur Hauswand). */
export interface TerraceSeat {
  readonly x: number;
  readonly z: number;
  readonly y: number;
  readonly heading: number;
}

/** Sitzplätze der Terrasse (Bänke und Sofas): Berghütte 8/16/24 je Stufe, Gipfelrestaurant 8. `lodge` und `summit` nach Hüttentyp. */
export function terraceSeats(type: 'lodge' | 'summit', level = 1): TerraceSeat[] {
  const seats: TerraceSeat[] = [];
  if (type === 'summit') {
    for (const x of SUMMIT_TABLE_X) {
      seats.push({ x, z: SUMMIT_LOUNGE_Z - SUMMIT_SOFA_DZ, y: SUMMIT_SOFA_TOP, heading: 0 });
      seats.push({ x, z: SUMMIT_LOUNGE_Z + SUMMIT_SOFA_DZ, y: SUMMIT_SOFA_TOP, heading: Math.PI });
    }
    return seats;
  }
  const index = Math.min(Math.max(Math.round(level) || 1, 1), LODGE_TABLE_X.length) - 1;
  for (const x of LODGE_TABLE_X[index] ?? []) {
    LODGE_BENCH_DZ.forEach((dz, side) => {
      for (const sx of [-1, 1]) seats.push({ x: x + sx * LODGE_BENCH_LENGTH * 0.25, z: LODGE_PORCH_CENTER_Z + dz, y: LODGE_BENCH_TOP, heading: side === 0 ? 0 : Math.PI });
    });
  }
  return seats;
}

/** Höhe des Bodens vor der Tür (Veranda bzw. Terrasse) über dem Hüttenursprung (m). */
export function hutFloorRise(type: 'lodge' | 'summit'): number {
  return type === 'summit' ? SUMMIT_DECK_HEIGHT : LODGE_FLOOR_RISE;
}
