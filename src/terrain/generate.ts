// Berg-Erzeugung: Alpenberg aus dem Seed. Reine Simulation, kein Three.js, kein DOM.
// Ausrichtung (Vertrag): Tal Richtung +z (vorne), Gipfel Richtung -z (hinten).
// Die Höhen werden einmal in ein Raster (GRID_STEP Meter) vorberechnet; Abfragen
// interpolieren bilinear und sind dadurch billig. Darüber liegt die Änderungsschicht (Terraforming).
//
// Achtung bei jeder Änderung der Form (Höhen, Steilstufen, Plateaus, Felsstreifen, Steigungsgrenze, Zonen, Raster): Viele Tests hängen an den
// festen Koordinaten des Testbergs (Seed 4242) und müssen mitgezogen werden:
//   - `testing/test-resort.ts`: `LIFT_PLAN` (Lifttrassen x = −500…400; bei x = 500 ist die Trasse steiler als 80 %), Hütten- und Pistenwahl
//   - `resort/terraform.test.ts`: `FREE` (−1200, 800) und `PISTE_Z0`; `resort/garage.test.ts`, `resort/land.test.ts`: feste Orte
//   - `skiers/fingerprint.test.ts`: Kennzahlen und Zustandshash des Spielverlaufs (Zahlen nie anpassen, Regel im Projekt; Bedienung im Kopf der Datei)
//   - Messläufe und Erwartungen wie `economy/season-run.test.ts` (z. B. Zahl der Lifte), `terrain/*.test.ts` (Zonen, Baumgrenze)
// Der Fingerabdruck und alle Erwartungen dieser Dateien ändern sich damit gewollt gemeinsam; einen Sammelbruch also nicht einzeln flicken.
import { createRng, deriveSeed } from '../core/rng';
import type { Vec2 } from '../core/state';
import type { Terrain, Zone } from '../core/terrain';
import { parseCellKey, TERRAIN_BASE_WIDTH, TERRAIN_GRID_NX, TERRAIN_GRID_NZ, TERRAIN_GRID_STEP, TERRAIN_HALF_DEPTH, TERRAIN_HALF_WIDTH, TERRAIN_MAP_DEPTH, TERRAIN_MAP_WIDTH } from '../core/terrain-edits';
import { clamp, createNoise2D, fbm, ridged, smoothstep, type Noise2D } from './noise';

/**
 * Breite (x) und Tiefe (z) der Karte in Metern (Vertrag mit der Änderungsschicht in src/core/terrain-edits.ts). Die Karte ist
 * 6.000 m × 4.000 m: Die Grundkarte (BASE_WIDTH, mittlere 4.000 m) ist der Berg, wie er vor der Kartenerweiterung war; links und
 * rechts liegt je ein Streifen von 1.000 m zum Kaufen, der den Berg seitlich fortsetzt.
 */
export const MAP_WIDTH = TERRAIN_MAP_WIDTH;
export const MAP_DEPTH = TERRAIN_MAP_DEPTH;
export const BASE_WIDTH = TERRAIN_BASE_WIDTH;
/** Abstand der vorberechneten Höhenpunkte in Metern (Schlüssel der Änderungsschicht sind Indizes dieses Rasters). */
export const GRID_STEP = TERRAIN_GRID_STEP;
/** Höhenpunkte je Achse: x (Breite) und z (Tiefe). */
export const GRID_NX = TERRAIN_GRID_NX;
export const GRID_NZ = TERRAIN_GRID_NZ;

const HALF_X = TERRAIN_HALF_WIDTH;
const HALF_Z = TERRAIN_HALF_DEPTH;
const BASE_HALF = BASE_WIDTH / 2;
/** Die Erweiterungen links und rechts blenden ihre Zutaten (Seitentäler, Plateaus) von |x| = 1.700 bis 2.300 m ein, damit die Grundkarte unverändert bleibt. */
const WING_BLEND_START = BASE_HALF - 300;
const WING_BLEND_END = BASE_HALF + 300;
/** Ab diesem Gefälle ist Gelände Fels (Zone highAlpine), egal in welcher Höhe. */
export const CLIFF_SLOPE = 1.0;
/** Über diesem Gefälle kann nichts gebaut werden. */
export const MAX_BUILD_SLOPE = 0.9;
/** Über der Baumgrenze wird Gelände ab diesem Gefälle zu Fels. */
const ALPINE_ROCK_SLOPE = 0.85;
/** Gletscher nur, wo es nicht steiler ist. */
const GLACIER_MAX_SLOPE = 0.85;

/** Stützstellen des mittleren Gefälles über dem Abstand s vom Talrand (Meter, Gefälle). */
const PROFILE_KNOTS: readonly (readonly [number, number])[] = [
  [0, 0.03],
  [200, 0.2],
  [600, 0.46],
  [1400, 0.52],
  [2200, 0.45],
  [2600, 0.38],
  [3400, 0.34],
];
const PROFILE_LENGTH = 4500;
/**
 * Länge der Spaltentabellen (m ab Talrand). Der größte Abstand s auf der Karte ist Talrand (höchstens ~1.210 m) plus halbe
 * Kartentiefe (2.000 m), also unter 3.250 m; darüber liefert `columnAt` den letzten Wert. Kürzer als das Profil spart Rechenzeit.
 */
const COLUMN_LENGTH = 3300;

/**
 * Spaltenmodell (Variante B): Der Berg entsteht nicht aus einem festen Profil mit Querschwankung,
 * sondern aus einem Gefälle je Rasterspalte (x) entlang der Fallrichtung s. Grundgefälle ist rot (~31 %, oben etwas
 * flacher); dazu kommen je Berg 2–3 Steilstufen (schwarz, wandern quer über die Karte), und über einer Steilstufe
 * liegen 1–4 Plateaus (blau). Die Gesamthöhe bis S_TOP ist je Spalte fest (Höhe am Felsstreifen, keine Seitenwände);
 * die Steilstufen gleichen den Rest aus.
 */
/** Fallrichtungs-Abstand, bis zu dem die Höhe je Spalte fest ist (Meter ab Talrand). */
const COLUMN_S_TOP = 2900;
/** Relief gegenüber dem alten Profil (Höhe am Felsstreifen ~1.870 m statt ~2.060 m). */
const RELIEF_FACTOR = 0.75;
/** Grundgefälle unten und oben (je Spalte weich übergeblendet), dazu Schwankung des Grundgefälles. */
const BASE_SLOPE_BOTTOM = 0.31;
const BASE_SLOPE_TOP = 0.27;
const BASE_SLOPE_NOISE = 0.025;
/** Steilstufen: Anzahl, Lage (s), Mindestabstand, Breite, seitliche Wanderung. */
const STEP_COUNT: readonly [number, number] = [2, 3];
const STEP_CENTER_RANGE: readonly [number, number] = [1500, 2500];
const STEP_MIN_DISTANCE = 450;
const STEP_WIDTH_RANGE: readonly [number, number] = [300, 480];
const STEP_SHIFT_RANGE: readonly [number, number] = [120, 260];
/** Plateaus: Anzahl, Breite quer (x) und Länge (s); sie liegen direkt über einer Steilstufe. */
const SHELF_COUNT: readonly [number, number] = [1, 4];
const SHELF_RX_RANGE: readonly [number, number] = [720, 1200];
const SHELF_RS_RANGE: readonly [number, number] = [180, 320];
const SHELF_MIN_DISTANCE = 1100;
const SHELF_X_RANGE = 1300;
/** Abstand (m), in dem das Grundrauschen des Gefälles ausgewertet wird (dazwischen linear). */
const COLUMN_NOISE_STEP = 10;
/** Ein Plateau senkt das Gefälle bis auf diesen Wert (~10 %). */
const SHELF_SLOPE = 0.1;
/**
 * Gipfel: Ein Gipfel besteht aus einer sanften Flanke über den ganzen Radius (Anteil PEAK_FLANK_SHARE
 * der Höhe) und einem steilen Felskern (der Rest) im Umkreis von PEAK_CORE_RADIUS um die Spitze. Die Spitzen liegen am
 * oberen Kartenrand, damit unbebaubare Wände nur in den obersten rund 300 m entstehen; darunter bleibt der Berg befahrbar.
 */
const PEAK_FLANK_SHARE = 0.1;
/**
 * Felsstreifen am oberen Rand: Fels (Zone highAlpine) und Gefälle über 90 % gibt
 * es nur bei z < ROCK_BAND_Z, also in den obersten 250 m. Darunter wird das Gelände auf höchstens 90 % abgeflacht
 * (Variante B), damit dort überall gebaut werden kann (MAX_BUILD_SLOPE).
 */
export const ROCK_BAND_Z = -HALF_Z + 250;
/** Zielwert des Begrenzers (Luft, weil slopeAt zwischen den Rasterpunkten interpoliert und der Begrenzer bis etwa 8 % überschreitet). */
const SLOPE_LIMIT_TARGET = 0.83;
/**
 * Untere Kartenhälfte: ab z = LOWER_HALF_Z talwärts gibt es kein schwarzes Gelände (über 40 %), nur
 * blau und rot. Steilstufen liegen deshalb oberhalb (STEP_CENTER_RANGE); der Begrenzer fängt den Rest (Rauschen, Seitentäler)
 * mit dem Zielwert LOWER_SLOPE_TARGET ab (Luft, weil das Gefälle aus zentralen Differenzen höher ausfallen kann).
 */
export const LOWER_HALF_Z = 0;
export const LOWER_SLOPE_TARGET = 0.36;
const PEAK_CORE_RADIUS = 280;

interface SideValley {
  /** Seitental der Erweiterung: seine Wirkung wird zur Grundkarte hin ausgeblendet (`wingBlend`). */
  wing: boolean;
  x: number;
  depth: number;
  width: number;
  meander: number;
  phase: number;
}

interface Peak {
  x: number;
  z: number;
  height: number;
  radius: number;
}

interface MountainParams {
  floor: number;
  valleyEdge: number;
  profileScale: number;
  treeLine: number;
  rockLine: number;
  glacierLine: number;
  terracePeriod: number;
  terracePhase: number;
  sideValleys: SideValley[];
  peaks: Peak[];
  arrival: Vec2;
}

function createParams(seed: number): MountainParams {
  const rng = createRng(deriveSeed(seed, 'terrain'));
  const floor = 1015 + rng.range(-10, 35);
  // Zonengrenzen: um 250 m gesenkt, weil der Berg niedriger ist (Felsstreifen im Mittel ~1.890 m);
  // so bleiben oben offene Almen zwischen Baumgrenze und Felsstreifen.
  const treeLine = Math.round(rng.range(1640, 1760));
  const rockLine = treeLine + rng.range(330, 450);
  const glacierLine = rng.range(2130, 2250);

  // Seitentäler: 2–4 Stück, mit Mindestabstand quer über die Karte verteilt.
  const sideValleys: SideValley[] = [];
  const valleyCount = rng.int(2, 4);
  for (let attempt = 0; attempt < 60 && sideValleys.length < valleyCount; attempt++) {
    const x = rng.range(-1650, 1650);
    if (sideValleys.some((v) => Math.abs(v.x - x) < 650)) continue;
    sideValleys.push({
      wing: false,
      x,
      depth: rng.range(160, 270),
      width: rng.range(520, 720),
      meander: rng.range(80, 260),
      phase: rng.range(0, 100),
    });
  }

  // Gipfel: ein Hauptgipfel und 1–3 Nebengipfel, hinten auf der Karte.
  const peaks: Peak[] = [];
  const peakCount = rng.int(2, 4);
  for (let attempt = 0; attempt < 60 && peaks.length < peakCount; attempt++) {
    const main = peaks.length === 0;
    const x = rng.range(-1700, 1700);
    const z = main ? rng.range(-2080, -2010) : rng.range(-2070, -2000);
    if (peaks.some((p) => Math.hypot(p.x - x, p.z - z) < 700)) continue;
    peaks.push({
      x,
      z,
      height: main ? rng.range(820, 1020) : rng.range(360, 580),
      radius: main ? rng.range(1200, 1400) : rng.range(750, 950),
    });
  }

  // Erweiterungen links und rechts: eigener Zufallsstrom, damit die Würfe der Grundkarte unverändert bleiben.
  // Je Seite ein Seitental und ein Nebengipfel am oberen Rand, weit genug außen, dass die Grundkarte kaum etwas davon spürt.
  const wingRng = createRng(deriveSeed(seed, 'terrain-wings'));
  for (const side of [-1, 1]) {
    for (let attempt = 0; attempt < 30; attempt++) {
      const x = side * wingRng.range(BASE_HALF + 150, BASE_HALF + 850);
      if (sideValleys.some((v) => Math.abs(v.x - x) < 650)) continue;
      sideValleys.push({
        wing: true,
        x,
        depth: wingRng.range(160, 270),
        width: wingRng.range(420, 560),
        meander: wingRng.range(80, 260),
        phase: wingRng.range(0, 100),
      });
      break;
    }
    for (let attempt = 0; attempt < 30; attempt++) {
      const x = side * wingRng.range(BASE_HALF + 300, BASE_HALF + 800);
      const z = wingRng.range(-2070, -2000);
      if (peaks.some((p) => Math.hypot(p.x - x, p.z - z) < 700)) continue;
      peaks.push({ x, z, height: wingRng.range(420, 700), radius: wingRng.range(750, 950) });
      break;
    }
  }

  return {
    floor,
    valleyEdge: 1000 + rng.range(-40, 40),
    profileScale: rng.range(0.95, 1.08),
    treeLine,
    rockLine,
    glacierLine,
    terracePeriod: rng.range(190, 280),
    terracePhase: rng.range(0, Math.PI * 2),
    sideValleys,
    peaks,
    arrival: { x: Math.round(rng.range(-150, 150)), z: 1550 },
  };
}

/** Höhe über dem Talboden entlang der Fallrichtung, aus dem integrierten Gefälle. */
function buildProfile(scale: number): Float64Array {
  const table = new Float64Array(PROFILE_LENGTH + 1);
  let k = 0;
  let h = 0;
  for (let s = 1; s <= PROFILE_LENGTH; s++) {
    while (k < PROFILE_KNOTS.length - 2 && s > PROFILE_KNOTS[k + 1]![0]) k++;
    const [s0, g0] = PROFILE_KNOTS[k]!;
    const [s1, g1] = PROFILE_KNOTS[k + 1]!;
    const t = clamp((s - s0) / (s1 - s0), 0, 1);
    h += (g0 + (g1 - g0) * t) * scale;
    table[s] = h;
  }
  return table;
}

function profileAt(table: Float64Array, s: number): number {
  if (s <= 0) return 0;
  if (s >= PROFILE_LENGTH) return table[PROFILE_LENGTH]!;
  const i = Math.floor(s);
  const a = table[i]!;
  return a + (table[i + 1]! - a) * (s - i);
}

interface NoiseSet {
  edge: Noise2D;
  floor: Noise2D;
  lateral: Noise2D;
  column: Noise2D;
  meander: Noise2D;
  ridge: Noise2D;
  gully: Noise2D;
  detail: Noise2D;
  terrace: Noise2D;
  zone: Noise2D;
}

function createNoises(seed: number): NoiseSet {
  const n = (salt: string): Noise2D => createNoise2D(deriveSeed(seed, salt));
  return {
    edge: n('edge'),
    floor: n('floor'),
    lateral: n('lateral'),
    column: n('column'),
    meander: n('meander'),
    ridge: n('ridge'),
    gully: n('gully'),
    detail: n('detail'),
    terrace: n('terrace'),
    zone: n('zone'),
  };
}

interface Step {
  /** Lage der Mitte (s), Breite, seitliche Wanderung (Meter) und Phase des Wanderns. */
  center: number;
  width: number;
  shift: number;
  phase: number;
}

interface Shelf {
  /** Mitte (x, s) und Halbachsen quer (rx) und in Fallrichtung (rs). */
  x: number;
  s: number;
  rx: number;
  rs: number;
}

/** 0 auf der Grundkarte (|x| ≤ 1.700 m), 1 in der Erweiterung (|x| ≥ 2.300 m), dazwischen weich. */
function wingBlend(x: number): number {
  return smoothstep(WING_BLEND_START, WING_BLEND_END, Math.abs(x));
}

/** Glocke: 1 in der Mitte c, 0 außerhalb der Breite w, dazwischen Kosinus. */
function bump(u: number, c: number, w: number): number {
  const d = Math.abs(u - c) / (w / 2);
  return d >= 1 ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * d);
}

/** Höhe je Spalte (x-Index) in Metern über dem Talrand, bei jedem ganzen Meter s (0..COLUMN_LENGTH). */
type Columns = readonly Float32Array[];

/** Gewürfelte Merkmale des Geländes: Steilstufen (nach Lage sortiert) und Plateaus; `wingShelfStart` = Index des ersten Plateaus der Erweiterungen. */
interface Features {
  steps: Step[];
  shelves: Shelf[];
  wingShelfStart: number;
}

/**
 * Würfelt Steilstufen und Plateaus aus dem Seed. Zufallsströme `columns` (Grundkarte) und `columns-wings` (Erweiterungen),
 * Reihenfolge der Aufrufe unverändert (der Berg muss bitgleich bleiben).
 */
function rollFeatures(seed: number): Features {
  const rng = createRng(deriveSeed(seed, 'columns'));
  const steps: Step[] = [];
  const stepCount = rng.int(STEP_COUNT[0], STEP_COUNT[1]);
  for (let attempt = 0; attempt < 80 && steps.length < stepCount; attempt++) {
    const center = rng.range(STEP_CENTER_RANGE[0], STEP_CENTER_RANGE[1]);
    if (steps.some((q) => Math.abs(q.center - center) < STEP_MIN_DISTANCE)) continue;
    steps.push({
      center,
      width: rng.range(STEP_WIDTH_RANGE[0], STEP_WIDTH_RANGE[1]),
      shift: rng.range(STEP_SHIFT_RANGE[0], STEP_SHIFT_RANGE[1]),
      phase: rng.range(0, 100),
    });
  }
  steps.sort((a, b) => a.center - b.center);

  // Plateaus direkt über (bergwärts von) einer Steilstufe.
  const shelves: Shelf[] = [];
  const shelfCount = rng.int(SHELF_COUNT[0], SHELF_COUNT[1]);
  for (let attempt = 0; attempt < 40 && shelves.length < shelfCount; attempt++) {
    const step = steps[rng.int(0, steps.length - 1)]!;
    const x = rng.range(-SHELF_X_RANGE, SHELF_X_RANGE);
    const rs = rng.range(SHELF_RS_RANGE[0], SHELF_RS_RANGE[1]);
    const s = step.center + step.width / 2 + rs;
    if (shelves.some((q) => Math.abs(q.x - x) < SHELF_MIN_DISTANCE)) continue;
    shelves.push({ x, s, rx: rng.range(SHELF_RX_RANGE[0], SHELF_RX_RANGE[1]), rs });
  }

  // Plateaus der Erweiterungen (eigener Zufallsstrom, kleiner als die der Grundkarte, zur Grundkarte hin ausgeblendet).
  const wingRng = createRng(deriveSeed(seed, 'columns-wings'));
  const wingShelfStart = shelves.length;
  for (const side of [-1, 1]) {
    const step = steps[wingRng.int(0, steps.length - 1)]!;
    const rs = wingRng.range(SHELF_RS_RANGE[0], SHELF_RS_RANGE[1]);
    shelves.push({
      x: side * wingRng.range(BASE_HALF + 250, BASE_HALF + 700),
      s: step.center + step.width / 2 + rs,
      rx: wingRng.range(420, 620),
      rs,
    });
  }
  return { steps, shelves, wingShelfStart };
}

/** Baut aus den Merkmalen die Höhe je Spalte (aus dem Seed, ohne weiteren Zustand). */
function buildColumnHeights(noises: NoiseSet, profile: Float64Array, features: Features): Columns {
  const { steps, shelves, wingShelfStart } = features;
  const topHeight = profileAt(profile, COLUMN_S_TOP) * RELIEF_FACTOR;
  // Alles, was nicht von x abhängt, einmal vorab (spart Rechenzeit: 601 Spalten × 3.300 Meter).
  const ramp = new Float64Array(COLUMN_LENGTH + 1);
  const nominal = new Float64Array(COLUMN_LENGTH + 1);
  const along = shelves.map(() => new Float64Array(COLUMN_LENGTH + 1));
  for (let u = 1; u <= COLUMN_LENGTH; u++) {
    ramp[u] = smoothstep(0, 350, u);
    nominal[u] = BASE_SLOPE_BOTTOM + (BASE_SLOPE_TOP - BASE_SLOPE_BOTTOM) * smoothstep(300, COLUMN_S_TOP, u);
    shelves.forEach((shelf, q) => {
      along[q]![u] = 1 - smoothstep(0.6, 1.1, Math.abs((u - shelf.s) / shelf.rs));
    });
  }
  const columns: Float32Array[] = [];
  for (let i = 0; i < GRID_NX; i++) {
    const x = -HALF_X + i * GRID_STEP;
    const total = topHeight * (0.9 + 0.2 * (0.5 + 0.5 * noises.lateral(x / 1800, 0.7)));
    const base = new Float64Array(COLUMN_LENGTH + 1);
    const weight = new Float64Array(COLUMN_LENGTH + 1);
    // Je Spalte feste Größen vorab (spart Rauschaufrufe): Lage der Steilstufen und Breite der Plateaus quer.
    const centers = steps.map((step) => step.center + step.shift * noises.column(x / 1300, step.phase));
    const across = shelves.map(
      (shelf, q) => Math.exp(-(((x - shelf.x) / shelf.rx) ** 2) * 1.5) * (q >= wingShelfStart ? wingBlend(x) : 1),
    );
    // Das Grundrauschen ist auf 700 m glatt: nur alle COLUMN_NOISE_STEP Meter auswerten, dazwischen linear.
    const noiseNodes = new Float64Array(Math.ceil(COLUMN_LENGTH / COLUMN_NOISE_STEP) + 2);
    for (let k = 0; k < noiseNodes.length; k++) noiseNodes[k] = noises.column(x / 900, (k * COLUMN_NOISE_STEP) / 700);
    let fixed = 0;
    let weightSum = 0;
    for (let u = 1; u <= COLUMN_LENGTH; u++) {
      const node = Math.floor(u / COLUMN_NOISE_STEP);
      const t = (u - node * COLUMN_NOISE_STEP) / COLUMN_NOISE_STEP;
      const noise = noiseNodes[node]! + (noiseNodes[node + 1]! - noiseNodes[node]!) * t;
      let slope = 0.03 + (nominal[u]! + BASE_SLOPE_NOISE * noise - 0.03) * ramp[u]!;
      for (let q = 0; q < shelves.length; q++) {
        const a = along[q]![u]!;
        if (a > 0) slope -= (slope - SHELF_SLOPE) * across[q]! * a;
      }
      let k = 0;
      for (let q = 0; q < steps.length; q++) k += bump(u, centers[q]!, steps[q]!.width);
      base[u] = slope;
      weight[u] = k;
      if (u <= COLUMN_S_TOP) {
        fixed += slope;
        weightSum += k;
      }
    }
    // Zusatzgefälle der Steilstufen so wählen, dass die Höhe bei COLUMN_S_TOP genau `total` ist.
    const stepSlope = weightSum > 0 ? Math.max(0, (total - fixed) / weightSum) : 0;
    const column = new Float32Array(COLUMN_LENGTH + 1);
    let h = 0;
    for (let u = 1; u <= COLUMN_LENGTH; u++) {
      h += base[u]! + stepSlope * weight[u]!;
      column[u] = h;
    }
    columns.push(column);
  }
  return columns;
}

/** Höhe der Spalte bei x im Abstand s (linear zwischen ganzen Metern). */
function columnAt(columns: Columns, x: number, s: number): number {
  const column = columns[Math.max(0, Math.min(GRID_NX - 1, Math.round((x + HALF_X) / GRID_STEP)))]!;
  if (s <= 0) return 0;
  if (s >= COLUMN_LENGTH) return column[COLUMN_LENGTH]!;
  const i = Math.floor(s);
  return column[i]! + (column[i + 1]! - column[i]!) * (s - i);
}

/** Seitentäler halb so tief wie früher, und zwar schon ab wenigen hundert Metern (nicht erst nach 1.700 m). */
const VALLEY_DEPTH_SCALE = 0.25;
const VALLEY_RAMP_END = 600;
/** Grate, Großrelief und Rinnen: Stärke gegenüber früher (60 m, 55 m, 18 m) und Einsatz ab dem Talrand statt erst oben. */
const RIDGE_AMPLITUDE = 15;
const DETAIL_AMPLITUDE = 13.75;
const GULLY_AMPLITUDE = 4.5;
const RIDGE_GULLY_RAMP_END = 1500;
/** Stärke der Stufen-Treppe gegenüber früher (ein Zehntel). */
const TERRACE_STRENGTH = 0.1;

/** Rohhöhe an einem Punkt (teuer; nur für das Vorberechnen des Rasters). */
function rawHeight(
  params: MountainParams,
  noises: NoiseSet,
  columns: Columns,
  x: number,
  z: number,
): number {
  const edge = params.valleyEdge + 170 * noises.edge(x / 1400, 0.37);
  const s = edge - z;
  const floor = params.floor + 14 * fbm(noises.floor, x / 1500, z / 1500, 2);
  const mountain = smoothstep(-150, 600, s);

  // Höhe aus dem Spaltenmodell (Grundgefälle, Steilstufen, Plateaus).
  let macro = columnAt(columns, x, s);

  // Seitentäler: nach oben tiefer, dadurch flachere Talböden (blaue Pisten) zwischen steileren Flanken.
  let carve = 0;
  for (const valley of params.sideValleys) {
    const cx = valley.x + valley.meander * noises.meander(s / 900, valley.phase);
    const dx = (x - cx) / valley.width;
    carve += VALLEY_DEPTH_SCALE * valley.depth * smoothstep(-100, VALLEY_RAMP_END, s) * Math.exp(-dx * dx) * (valley.wing ? wingBlend(x) : 1);
  }
  macro -= Math.min(carve, macro * 0.65);

  // Gipfel
  for (const peak of params.peaks) {
    const dx = x - peak.x;
    const dz = z - peak.z;
    const r2 = (dx * dx + dz * dz) / (peak.radius * peak.radius);
    if (r2 < 1) {
      // Konkave, sanfte Flanke, nach unten auslaufend; obendrauf ein steiler Felskern am Kartenrand.
      // Gipfelpunkt leicht abgerundet (kein Knick, sonst passt das Mesh dort schlecht).
      const r = Math.max(0, Math.sqrt(r2 + 0.0016) - 0.04);
      const f = 1 - r;
      macro += peak.height * PEAK_FLANK_SHARE * f * f;
      // Kern als Kegel (gleichmäßig steil, Gefälle rund 2 bis 2,5), nicht als Spitze: sonst entstünden senkrechte
      // Wände, die das Darstellungs-Mesh (20 m) nicht mehr abbildet.
      const core = Math.sqrt(dx * dx + dz * dz) / PEAK_CORE_RADIUS;
      if (core < 1) {
        // Spitze abgerundet, Fuß weich auslaufend (kein Knick zur Flanke): bis 0,8 gerade, danach quadratisch.
        const rr = Math.max(0, Math.sqrt(core * core + 0.0225) - 0.15);
        const g = rr < 0.8 ? (0.9 - rr) / 0.9 : ((1 - rr) * (1 - rr)) / 0.36;
        macro += peak.height * (1 - PEAK_FLANK_SHARE) * g;
      }
    }
  }

  // Grate in der Höhe.
  const ridgeAmp = RIDGE_AMPLITUDE * smoothstep(0, RIDGE_GULLY_RAMP_END, s);
  if (ridgeAmp > 0) macro += (ridged(noises.ridge, x / 1000, z / 1000, 3) - 0.3) * ridgeAmp;

  // Großräumige Unruhe, im Tal stark gedämpft.
  macro += DETAIL_AMPLITUDE * fbm(noises.detail, x / 1100, z / 1100, 4, 0.42) * (0.15 + 0.85 * mountain);

  // Steilstufen und Absätze: Höhe über eine monotone Treppenfunktion abbilden.
  if (macro > 0) {
    // Stärke und Lage der Stufen wandern, damit keine Höhenlinien-Streifen entstehen.
    // Oben, wo es ohnehin steil ist, schwächer, damit keine durchgehenden Wände entstehen.
    const fade = smoothstep(20, 150, macro) * (1 - 0.9 * smoothstep(500, 900, macro));
    const k = TERRACE_STRENGTH * clamp(0.25 + 0.3 * noises.terrace(x / 1300, z / 1300), 0, 0.55) * fade;
    const w = (Math.PI * 2) / params.terracePeriod;
    const phase = params.terracePhase + 2.2 * noises.terrace(x / 1100 + 40, z / 1100 - 40);
    macro -= (k / w) * Math.sin(w * macro + phase);
  }

  // Rinnen: längliche Furchen in Fallrichtung, nur oben.
  const gullyAmp = GULLY_AMPLITUDE * smoothstep(0, RIDGE_GULLY_RAMP_END, s);
  if (gullyAmp > 0) macro -= gullyAmp * ridged(noises.gully, x / 180, z / 500, 2);

  return floor + Math.max(0, macro);
}

/** Gleitender Mittelwert über (2r+1)² Punkte eines Rasters nx × nz, getrennt nach Zeilen und Spalten. */
function boxBlur(src: Float32Array, nx: number, nz: number, r: number): Float32Array {
  const tmp = new Float32Array(nx * nz);
  const out = new Float32Array(nx * nz);
  /** `lines` Linien der Länge `length`; Linie `line` beginnt bei `line * lineStride`, die Punkte liegen `step` auseinander. */
  const pass = (from: Float32Array, to: Float32Array, lines: number, lineStride: number, step: number, length: number): void => {
    for (let line = 0; line < lines; line++) {
      const base = line * lineStride;
      let sum = 0;
      // Fenster am Rand gespiegelt geklemmt.
      for (let k = -r; k <= r; k++) sum += from[base + clamp(k, 0, length - 1) * step]!;
      for (let k = 0; k < length; k++) {
        to[base + k * step] = sum / (2 * r + 1);
        sum += from[base + Math.min(k + r + 1, length - 1) * step]! - from[base + Math.max(k - r, 0) * step]!;
      }
    }
  };
  pass(src, tmp, nz, nx, 1, nx);
  pass(tmp, out, nx, 1, nx, nz);
  return out;
}

/**
 * Hochgebirge nachformen: Über der Baumgrenze Grate und Wände etwas glätten (mehr befahrbare
 * Almen), über der Gletschergrenze Mulden zu flachen Gletscherbecken auffüllen.
 */
function shapeHighTerrain(heights: Float32Array, params: MountainParams): void {
  const smooth = boxBlur(boxBlur(heights, GRID_NX, GRID_NZ, 6), GRID_NX, GRID_NZ, 6);
  for (let k = 0; k < heights.length; k++) {
    const h = heights[k]!;
    const b = smooth[k]!;
    const alpine = smoothstep(params.treeLine - 200, params.treeLine + 250, b);
    let v = h + (b - h) * 0.45 * alpine;
    const ice = smoothstep(params.glacierLine - 200, params.glacierLine + 50, b);
    if (b > v) v += (b - v) * 0.8 * ice;
    heights[k] = v;
  }
}

/**
 * Höchstes Gefälle je Rasterzeile: im Felsstreifen keine Grenze, darunter SLOPE_LIMIT_TARGET, in der unteren Kartenhälfte
 * LOWER_SLOPE_TARGET (nur bis rot).
 */
function slopeLimitForRow(j: number): number {
  const z = -HALF_Z + j * GRID_STEP;
  if (z < ROCK_BAND_Z) return Infinity;
  return z >= LOWER_HALF_Z ? LOWER_SLOPE_TARGET : SLOPE_LIMIT_TARGET;
}

const LIMIT_PASSES = 12;
/**
 * Begrenzt das Gefälle je Rasterzeile auf `limitOf(Zeile)`: Senken und Täler werden so weit aufgefüllt, dass kein
 * Punkt mehr als Grenze × Abstand unter einem seiner acht Nachbarn liegt (obere Hülle über eine Abstandstransformation
 * mit Vorwärts- und Rückwärtslauf). Damit gilt die Grenze in beide Richtungen; das Gefälle aus zentralen Differenzen
 * bleibt höchstens etwa 8 % darüber. Zeilen ohne Grenze (Felsstreifen) bleiben unberührt und wirken nur als Quelle:
 * unter einer Felswand wird talwärts aufgeschüttet. Deterministisch, wenige Durchläufe.
 */
function limitSlopes(heights: Float32Array, limitOf: (row: number) => number): void {
  const nx = GRID_NX;
  const nz = GRID_NZ;
  const straight = GRID_STEP;
  const diagonal = GRID_STEP * Math.SQRT2;
  const limits = new Float64Array(nz);
  for (let j = 0; j < nz; j++) limits[j] = limitOf(j);
  const relax = (i: number, j: number, ni: number, nj: number, distance: number): boolean => {
    if (ni < 0 || nj < 0 || ni >= nx || nj >= nz) return false;
    const k = j * nx + i;
    const floor = heights[nj * nx + ni]! - limits[j]! * distance;
    if (heights[k]! >= floor) return false;
    heights[k] = floor;
    return true;
  };
  for (let pass = 0; pass < LIMIT_PASSES; pass++) {
    let changed = false;
    for (let j = 0; j < nz; j++) {
      if (!Number.isFinite(limits[j]!)) continue;
      for (let i = 0; i < nx; i++) {
        if (relax(i, j, i - 1, j, straight)) changed = true;
        if (relax(i, j, i - 1, j - 1, diagonal)) changed = true;
        if (relax(i, j, i, j - 1, straight)) changed = true;
        if (relax(i, j, i + 1, j - 1, diagonal)) changed = true;
      }
    }
    for (let j = nz - 1; j >= 0; j--) {
      if (!Number.isFinite(limits[j]!)) continue;
      for (let i = nx - 1; i >= 0; i--) {
        if (relax(i, j, i + 1, j, straight)) changed = true;
        if (relax(i, j, i + 1, j + 1, diagonal)) changed = true;
        if (relax(i, j, i, j + 1, straight)) changed = true;
        if (relax(i, j, i - 1, j + 1, diagonal)) changed = true;
      }
    }
    if (!changed) break;
  }
}

/** Gefälle aus Höhen per zentraler Differenzen (am Rand einseitig); an einem Rasterpunkt. */
function slopeOfCell(heightOf: (k: number) => number, i: number, j: number): number {
  const j0 = j > 0 ? j - 1 : j;
  const j1 = j < GRID_NZ - 1 ? j + 1 : j;
  const i0 = i > 0 ? i - 1 : i;
  const i1 = i < GRID_NX - 1 ? i + 1 : i;
  const gx = (heightOf(j * GRID_NX + i1) - heightOf(j * GRID_NX + i0)) / ((i1 - i0) * GRID_STEP);
  const gz = (heightOf(j1 * GRID_NX + i) - heightOf(j0 * GRID_NX + i)) / ((j1 - j0) * GRID_STEP);
  return Math.hypot(gx, gz);
}

/** Unveränderliche Basis aus dem Seed; wird von allen Geländen mit derselben Basis geteilt (nie kopiert). */
interface MountainBase {
  readonly seed: number;
  readonly heights: Float32Array;
  readonly slopes: Float32Array;
  readonly minHeight: number;
  readonly maxHeight: number;
  readonly treeLine: number;
  readonly rockLine: number;
  readonly glacierLine: number;
  readonly valleyTop: number;
  readonly arrival: Vec2;
  readonly zoneNoise: Noise2D;
}

function buildBase(seed: number): MountainBase {
  const params = createParams(seed);
  const noises = createNoises(seed);
  const profile = buildProfile(params.profileScale);
  const columns = buildColumnHeights(noises, profile, rollFeatures(seed));
  const nx = GRID_NX;
  const nz = GRID_NZ;
  const heights = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    const z = -HALF_Z + j * GRID_STEP;
    for (let i = 0; i < nx; i++) heights[j * nx + i] = rawHeight(params, noises, columns, -HALF_X + i * GRID_STEP, z);
  }
  shapeHighTerrain(heights, params);
  // Feinstes Detail glätten, damit das gröbere Darstellungs-Mesh (20 m) auf wenige Meter passt.
  heights.set(boxBlur(boxBlur(heights, nx, nz, 1), nx, nz, 1));
  limitSlopes(heights, slopeLimitForRow);
  let min = Infinity;
  let max = -Infinity;
  for (const h of heights) {
    if (h < min) min = h;
    if (h > max) max = h;
  }
  const slopes = new Float32Array(nx * nz);
  const heightOf = (k: number): number => heights[k]!;
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) slopes[j * nx + i] = slopeOfCell(heightOf, i, j);
  }
  return {
    seed,
    heights,
    slopes,
    minHeight: min,
    maxHeight: max,
    treeLine: params.treeLine,
    rockLine: params.rockLine,
    glacierLine: params.glacierLine,
    valleyTop: params.floor + 45,
    arrival: params.arrival,
    zoneNoise: noises.zone,
  };
}

/**
 * Das erzeugte Gelände: Basis aus dem Seed plus Änderungsschicht (Terraforming).
 * Methoden sind Pfeilfunktionen, damit man sie auch einzeln weitergeben kann.
 * Ohne Änderungen nehmen heightAt, slopeAt und isBuildable den Schnellpfad über die Basis (bitgleich zu vorher).
 */
export class MountainTerrain implements Terrain {
  readonly width = MAP_WIDTH;
  readonly depth = MAP_DEPTH;
  readonly seed: number;
  /** Tiefster und höchster Punkt der Basis (Änderungen bleiben unberücksichtigt; nur für Kamera und Nebel). */
  readonly minHeight: number;
  readonly maxHeight: number;
  readonly treeLine: number;
  readonly arrival: Vec2;
  /** Obergrenze der Talzone in Metern. */
  readonly valleyTop: number;
  /** Mittlere Felsgrenze (Alm → Hochalpin), örtlich ± 90 m. */
  readonly rockLine: number;
  /** Mittlere Gletschergrenze, örtlich ± 80 m. */
  readonly glacierLine: number;
  /** Höhen der Basis im Raster, Zeile für Zeile (z), Index = j * GRID_NX + i. */
  readonly heights: Float32Array;
  /** Gefälle der Basis im Raster (zentrale Differenzen). */
  readonly slopes: Float32Array;
  private readonly base: MountainBase;
  private readonly zoneNoise: Noise2D;
  private currentRevision = 0;
  /** Änderung je Rasterpunkt in Metern; null = keine Änderungen (Schnellpfad). */
  private deltaGrid: Float64Array | null = null;
  /** Rechteck (Meter) außerhalb dessen die Änderungen sicher 0 sind (geänderte Punkte plus eine Rasterzelle). */
  private deltaX0 = 0;
  private deltaX1 = 0;
  private deltaZ0 = 0;
  private deltaZ1 = 0;
  /** Gefälle aus der kombinierten Höhe; gleich `slopes`, solange es keine Änderungen gibt. */
  private combinedSlopes: Float32Array;

  constructor(source: number | MountainBase) {
    const base = typeof source === 'number' ? buildBase(source) : source;
    this.base = base;
    this.seed = base.seed;
    this.heights = base.heights;
    this.slopes = base.slopes;
    this.combinedSlopes = base.slopes;
    this.minHeight = base.minHeight;
    this.maxHeight = base.maxHeight;
    this.treeLine = base.treeLine;
    this.rockLine = base.rockLine;
    this.glacierLine = base.glacierLine;
    this.valleyTop = base.valleyTop;
    this.arrival = base.arrival;
    this.zoneNoise = base.zoneNoise;
  }

  get revision(): number {
    return this.currentRevision;
  }

  /** Gibt es übernommene Änderungen? */
  get hasDeltas(): boolean {
    return this.deltaGrid !== null;
  }

  setDeltas = (deltas: Readonly<Record<string, number>>, revision: number): void => {
    this.currentRevision = revision;
    const nx = GRID_NX;
    const nz = GRID_NZ;
    let grid: Float64Array | null = null;
    const changed: number[] = [];
    let i0 = nx;
    let i1 = -1;
    let j0 = nz;
    let j1 = -1;
    for (const key of Object.keys(deltas)) {
      const value = deltas[key]!;
      const cell = parseCellKey(key);
      if (!cell || !Number.isFinite(value) || value === 0) continue;
      grid ??= new Float64Array(nx * nz);
      const k = cell.iz * nx + cell.ix;
      grid[k] = value;
      changed.push(k);
      if (cell.ix < i0) i0 = cell.ix;
      if (cell.ix > i1) i1 = cell.ix;
      if (cell.iz < j0) j0 = cell.iz;
      if (cell.iz > j1) j1 = cell.iz;
    }
    this.deltaGrid = grid;
    // Am Kartenrand wirkt die Änderung über die Klemmung auch außerhalb der Karte: dort offen lassen.
    this.deltaX0 = i0 <= 0 ? -Infinity : -HALF_X + (i0 - 1) * GRID_STEP;
    this.deltaX1 = i1 >= nx - 1 ? Infinity : -HALF_X + (i1 + 1) * GRID_STEP;
    this.deltaZ0 = j0 <= 0 ? -Infinity : -HALF_Z + (j0 - 1) * GRID_STEP;
    this.deltaZ1 = j1 >= nz - 1 ? Infinity : -HALF_Z + (j1 + 1) * GRID_STEP;
    if (!grid) {
      this.combinedSlopes = this.base.slopes;
      return;
    }
    // Gefälle nur um geänderte Punkte neu rechnen (zentrale Differenzen reichen einen Punkt weit).
    const heights = this.base.heights;
    const heightOf = (k: number): number => heights[k]! + grid[k]!;
    const slopes = this.base.slopes.slice();
    const done = new Uint8Array(nx * nz);
    for (const k of changed) {
      const ci = k % nx;
      const cj = (k - ci) / nx;
      for (let j = Math.max(0, cj - 1); j <= Math.min(nz - 1, cj + 1); j++) {
        for (let i = Math.max(0, ci - 1); i <= Math.min(nx - 1, ci + 1); i++) {
          const m = j * nx + i;
          if (done[m]) continue;
          done[m] = 1;
          slopes[m] = slopeOfCell(heightOf, i, j);
        }
      }
    }
    this.combinedSlopes = slopes;
  };

  withDeltas = (deltas: Readonly<Record<string, number>>, revision = this.currentRevision + 1): MountainTerrain => {
    const terrain = new MountainTerrain(this.base);
    terrain.setDeltas(deltas, revision);
    return terrain;
  };

  contains = (x: number, z: number): boolean => Math.abs(x) <= HALF_X && Math.abs(z) <= HALF_Z;

  heightAt = (x: number, z: number): number => {
    const grid = this.deltaGrid;
    const h = sample(this.base.heights, x, z);
    // Außerhalb des geänderten Rechtecks ist die Änderung 0: Basis unverändert zurückgeben (schnell und bitgleich).
    if (grid === null || x <= this.deltaX0 || x >= this.deltaX1 || z <= this.deltaZ0 || z >= this.deltaZ1) return h;
    return h + sample(grid, x, z);
  };

  baseHeightAt = (x: number, z: number): number => sample(this.base.heights, x, z);

  slopeAt = (x: number, z: number): number => sample(this.combinedSlopes, x, z);

  /** Gefälle der Basis (ohne Änderungen), für die Zonen. */
  baseSlopeAt = (x: number, z: number): number => sample(this.base.slopes, x, z);

  /** Örtliche Felsgrenze (Alm → Hochalpin). */
  rockLineAt = (x: number, z: number): number => this.rockLine + 90 * this.zoneNoise(x / 600, z / 600);

  /** Örtliche Gletschergrenze. */
  glacierLineAt = (x: number, z: number): number => this.glacierLine + 80 * this.zoneNoise(x / 450 + 50, z / 450);

  /** Zone der Basis: Terraforming ändert die Zone nicht (Fels bleibt Fels). */
  zoneAt = (x: number, z: number): Zone => this.zoneFor(x, z, this.baseHeightAt(x, z), this.baseSlopeAt(x, z));

  /** Zone, wenn Höhe und Gefälle schon bekannt sind (spart Abfragen). */
  zoneFor(x: number, z: number, h: number, slope: number): Zone {
    if (h < this.valleyTop) return 'valley';
    // Fels nur im Felsstreifen ganz oben (ROCK_BAND_Z); darunter Wald oder Matte, auch an steilen Stellen.
    if (z >= ROCK_BAND_Z) return h < this.treeLine ? 'forest' : 'meadow';
    if (slope >= CLIFF_SLOPE) return 'highAlpine';
    if (h < this.treeLine) return 'forest';
    if (slope >= ALPINE_ROCK_SLOPE || h >= this.rockLineAt(x, z)) return 'highAlpine';
    return 'meadow';
  }

  /** Liegt hier Gletscher? (nur für Darstellung, nach der Basis; Gletscher ist bebaubar, solange nicht zu steil) */
  isGlacier = (x: number, z: number): boolean =>
    this.baseHeightAt(x, z) >= this.glacierLineAt(x, z) && this.baseSlopeAt(x, z) < GLACIER_MAX_SLOPE;

  /**
   * Bebaubar: auf der Karte und nicht zu steil (kombiniertes Gefälle). Mit Änderungen bleibt Fels der Basis
   * (Gefälle ≥ CLIFF_SLOPE) unbebaubar, auch wenn er eingeebnet wäre.
   */
  isBuildable = (x: number, z: number): boolean => {
    if (!this.contains(x, z)) return false;
    if (this.deltaGrid === null) return this.slopeAt(x, z) <= MAX_BUILD_SLOPE;
    return this.slopeAt(x, z) <= MAX_BUILD_SLOPE && this.baseSlopeAt(x, z) < CLIFF_SLOPE;
  };
}

/** Bilineare Interpolation im Raster; außerhalb der Karte auf den Rand geklemmt. */
function sample(grid: Float32Array | Float64Array, x: number, z: number): number {
  const maxI = GRID_NX - 1;
  const maxJ = GRID_NZ - 1;
  const fx = clamp((x + HALF_X) / GRID_STEP, 0, maxI);
  const fz = clamp((z + HALF_Z) / GRID_STEP, 0, maxJ);
  let i = Math.floor(fx);
  let j = Math.floor(fz);
  if (i >= maxI) i = maxI - 1;
  if (j >= maxJ) j = maxJ - 1;
  const tx = fx - i;
  const tz = fz - j;
  const k = j * GRID_NX + i;
  const h00 = grid[k]!;
  const h10 = grid[k + 1]!;
  const h01 = grid[k + GRID_NX]!;
  const h11 = grid[k + GRID_NX + 1]!;
  return h00 + (h10 - h00) * tx + (h01 - h00) * tz + (h00 - h10 - h01 + h11) * tx * tz;
}

export function generateMountain(seed: number): MountainTerrain {
  return new MountainTerrain(seed);
}
