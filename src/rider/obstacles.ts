// Hindernisse des Fahrmodus, reine Rechnung ohne Three.js und DOM.
//
// Hindernisse sind Kreise (Baumstämme) und gedrehte Rechtecke in der Karten-Ebene (x, z): Hütten (Haus, Veranda, Terrasse),
// Garagen, Hotels, Stationshallen samt Treppe/Podesten der Anstell-Zone, Ausstiegsrampe und Technikraum, Stützenfundamente
// (alle Lifte, auch der Schlepplift) und geparkte Autos (je ein Quader). Geländer, Gassen, Seile, Fahrzeuge und Gäste sind keine
// Hindernisse. Alle Maße stammen aus denselben Quellen wie die Zeichnung (`core/building-dims.ts`, `pylon-dims.ts`,
// `station-solids.ts`, `resort/parking-cars.ts`). Bäume und Autos kommen als fertige Listen herein (der Aufbau steht in
// `obstacle-source-render.ts`, weil reine Dateien keine reinen Dateien fremder Module lesen dürfen); Gebäude und Anlagen kommen
// aus dem Spielzustand.
//
// Zwei Wege der Kollision:
// - `collide`: Überlappungstest des Fahrer-Kreises, schiebt heraus und wirft zurück. Nur sicher in Schritten von höchstens
//   `MAX_COLLIDE_STEP` (1/120 s; bei 25 m/s 0,21 m, weniger als jeder Kollisionsradius).
// - `sweep` und `moveAndCollide`: bewegte Strecke gegen alle Hindernisse (Minkowski-Summe), tunneln auch bei großen
//   Zeitschritten nicht (0,1 s bei 25 m/s = 2,5 m, ganze Sekunden gehen ebenso).
import { LODGE_PORCH_EXTRA_WIDTH, SUMMIT_TERRACE_BACK, SUMMIT_TERRACE_EXTRA_WIDTH, SUMMIT_TERRACE_FRONT } from '../core/building-dims';
import { HOTEL_DEPTH, HOTEL_WIDTH } from '../core/hotel';
import { pylonFoundationWidth } from '../core/pylon-dims';
import { pylonSpotsFor } from '../core/pylon-spots';
import { exitRampLayout } from '../core/exit-ramp';
import { queueZoneLayout } from '../core/queue-zone';
import { stationFrame, toWorld, type StationFrame } from '../core/station-frame';
import { stationSolids } from '../core/station-solids';
import { STATION_SPECS, type StationRect } from '../core/station-specs';
import type { GameState, Garage, Hotel, Hut, Lift, LiftType } from '../core/state';
import type { Terrain } from '../core/terrain';
import {
  BOUNCE_RESTITUTION,
  BUILDING_DISPLAY_SCALE,
  CONTACT_SKIN,
  GARAGE_DEPTH,
  GARAGE_WIDTH,
  IMPACT_SPEED_FACTOR,
  LODGE_DEPTH,
  LODGE_PORCH_DEPTH,
  LODGE_WIDTHS,
  MAX_BOUNCES_PER_CALL,
  MAX_RESOLVE_PASSES,
  MIN_IMPACT_SPEED,
  OBSTACLE_CELL_SIZE,
  RIDER_RADIUS,
  SUMMIT_DEPTH,
  SUMMIT_WIDTH,
  TREE_TRUNK_RADIUS,
} from './obstacle-tuning';

/** Kreis-Hindernis (Felsbrocken über `setRocks`, sonst Tests und Sonderfälle; Stützen sind Rechtecke). Bäume liegen im Raster und haben kein Objekt. */
export interface CircleObstacle {
  readonly kind: 'circle';
  readonly x: number;
  readonly z: number;
  readonly r: number;
  /** Herkunft, z. B. `lift:lift-1:pylon`. */
  readonly tag: string;
}

/** Gedrehtes Rechteck: Mitte, Achse u (Einheitsvektor), Achse v = (−u.z, u.x), halbe Ausdehnung entlang u und v. */
export interface RectObstacle {
  readonly kind: 'rect';
  readonly x: number;
  readonly z: number;
  readonly ux: number;
  readonly uz: number;
  readonly hu: number;
  readonly hv: number;
  /** Herkunft, z. B. `hut:hut-1`, `lift:lift-1:station:bottom`. */
  readonly tag: string;
  /** Nur geparkte Autos: Nummer des Stellplatzes in der Belegungsreihenfolge; das Hindernis gilt nur, solange `ObstacleField.setParkedCars` mehr Autos meldet. */
  readonly slot?: number;
}

export type Obstacle = CircleObstacle | RectObstacle;

/** Baumpositionen als dichte Felder (`TreeSet` aus terrain/trees.ts erfüllt das, ebenso gefilterte Kopien). */
export interface TreePositions {
  readonly count: number;
  readonly x: ArrayLike<number>;
  readonly z: ArrayLike<number>;
}

/** Der Teil des Spielzustands, aus dem Gebäude und Anlagen als Hindernisse entstehen. */
export type ObstacleWorld = Pick<GameState, 'lifts' | 'huts' | 'garages' | 'hotels'>;

/** Tag eines Baums in Treffer-Ergebnissen. */
export const TREE_TAG = 'tree';

/** Wahlfreie Einstellungen der Kollisionsaufrufe. */
export interface CollideOptions {
  /** Hindernisse dieser Tags überspringen (z. B. die Halle der Station, an der man gerade einsteigt). Bäume haben `TREE_TAG`. */
  readonly ignore?: (tag: string) => boolean;
}

/** Ergebnis der Kollision: korrigierte Position und Geschwindigkeit, Treffer und Stärke. */
export interface CollideResult {
  x: number;
  z: number;
  vx: number;
  vz: number;
  /** Mindestens ein echter Stoß (Annäherung senkrecht zum Hindernis über `MIN_IMPACT_SPEED`). */
  hit: boolean;
  /** Stärke des stärksten Stoßes: Annäherungsgeschwindigkeit senkrecht zum Hindernis in m/s (0 ohne Stoß). */
  strength: number;
  /** Tag des stärksten Treffers (`TREE_TAG` bei Bäumen), sonst leer. */
  source: string;
}

/** Erster Treffer einer Strecke. */
export interface SweepHit {
  /** Anteil der Strecke (0..1), an dem der Fahrer-Mittelpunkt das Hindernis berührt. */
  t: number;
  /** Flächennormale am Berührpunkt (zeigt vom Hindernis weg). */
  nx: number;
  nz: number;
  source: string;
}

interface Contact {
  nx: number;
  nz: number;
  pen: number;
  source: string;
}

// ---------------------------------------------------------------------------------------------------------------------
// Aufbau der Hindernisse aus dem Spielzustand

function rectAt(x: number, z: number, ux: number, uz: number, hu: number, hv: number, tag: string): RectObstacle {
  return { kind: 'rect', x, z, ux, uz, hu, hv, tag };
}

/** Rechteck eines Gebäudes mit Drehung `rotation` (Three.js: lokal +x = (cos r, −sin r), lokal +z = (sin r, cos r)); `offsetZ` verschiebt in lokaler z-Richtung. */
function buildingRect(position: { x: number; z: number }, rotation: number, halfWidth: number, halfDepth: number, offsetZ: number, tag: string): RectObstacle {
  const ux = Math.cos(rotation);
  const uz = -Math.sin(rotation);
  // v = (−uz, ux) = (sin r, cos r) = lokal +z.
  return rectAt(position.x + (-uz) * offsetZ, position.z + ux * offsetZ, ux, uz, halfWidth, halfDepth, tag);
}

function hutObstacles(hut: Hut): RectObstacle[] {
  const rotation = hut.rotation ?? 0;
  const tag = `hut:${hut.id}`;
  const s = BUILDING_DISPLAY_SCALE;
  if (hut.type === 'summit') {
    // Hauptbau plus Terrasse (Betonplatte mit Glasbrüstung, 1,2 m hoch) vorn, breiter als der Bau.
    const terraceDepth = SUMMIT_TERRACE_FRONT + SUMMIT_TERRACE_BACK;
    const terraceOffset = (SUMMIT_DEPTH * s) / 2 + ((SUMMIT_TERRACE_FRONT - SUMMIT_TERRACE_BACK) * s) / 2;
    return [
      buildingRect(hut.position, rotation, (SUMMIT_WIDTH * s) / 2, (SUMMIT_DEPTH * s) / 2, 0, tag),
      buildingRect(hut.position, rotation, ((SUMMIT_WIDTH + SUMMIT_TERRACE_EXTRA_WIDTH) * s) / 2, (terraceDepth * s) / 2, terraceOffset, `${tag}:terrace`),
    ];
  }
  const width = LODGE_WIDTHS[Math.min(Math.max(hut.level, 1), LODGE_WIDTHS.length) - 1] ?? LODGE_WIDTHS[0] ?? 10;
  // Haus und davor die Veranda (Bohlenboden mit Geländer und Pfosten), um `LODGE_PORCH_EXTRA_WIDTH` breiter als das Haus.
  const porchOffset = (LODGE_DEPTH * s) / 2 + (LODGE_PORCH_DEPTH * s) / 2;
  return [
    buildingRect(hut.position, rotation, (width * s) / 2, (LODGE_DEPTH * s) / 2, 0, tag),
    buildingRect(hut.position, rotation, ((width + LODGE_PORCH_EXTRA_WIDTH) * s) / 2, (LODGE_PORCH_DEPTH * s) / 2, porchOffset, `${tag}:porch`),
  ];
}

function garageObstacle(garage: Garage): RectObstacle {
  const s = BUILDING_DISPLAY_SCALE;
  return buildingRect(garage.position, garage.rotation ?? 0, (GARAGE_WIDTH * s) / 2, (GARAGE_DEPTH * s) / 2, 0, `garage:${garage.id}`);
}

function hotelObstacle(hotel: Hotel): RectObstacle {
  return buildingRect(hotel.position, hotel.rotation ?? 0, HOTEL_WIDTH / 2, HOTEL_DEPTH / 2, 0, `hotel:${hotel.id}`);
}

/** Rechteck in Stationskoordinaten (`side` rechts, `along` bergauf) als gedrehtes Hindernis: Achse u = Fahrtrichtung, v = rechts. */
function stationRectObstacle(frame: StationFrame, rect: StationRect, tag: string): RectObstacle {
  const center = toWorld(frame, (rect.side0 + rect.side1) / 2, (rect.along0 + rect.along1) / 2);
  return rectAt(center.x, center.z, frame.dir.x, frame.dir.z, (rect.along1 - rect.along0) / 2, (rect.side1 - rect.side0) / 2, tag);
}

/** Dicke der Hallenwände als Hindernis (m, von außen nach innen). */
export const HALL_WALL_THICKNESS = 0.35;

/**
 * Hallenwände einer Seilbahnstation: Die Halle ist ein Gang, kein Klotz. Die Stirnseiten sind offen (dort laufen die
 * Fahrzeuge durch), die linke Wand ist ganz zu, die rechte hat die Öffnung der Anstell-Zone (Tal- und Mittelstation) bzw. des
 * Ausstiegs (Bergstation, für die Talfahrt). So erreicht der Fahrer die Ladelinie in der Halle auf der Schneerampe.
 */
export function hallWalls(type: LiftType, which: 'bottom' | 'middle' | 'top'): StationRect[] {
  const spec = STATION_SPECS[type];
  const half = spec.width / 2;
  const a0 = -spec.length / 2;
  const a1 = spec.length / 2;
  const wall = (side0: number, side1: number, along0: number, along1: number): StationRect => ({ side0, side1, along0, along1 });
  const left = wall(-half, -half + HALL_WALL_THICKNESS, a0, a1);
  const rightSide: [number, number] = [half - HALL_WALL_THICKNESS, half];
  const gap = which === 'top' ? exitRampLayout(type) : queueZoneLayout(type, which);
  const opening = which === 'top' ? (gap as ReturnType<typeof exitRampLayout>).hasRamp : (gap as ReturnType<typeof queueZoneLayout>).hasStair;
  if (!opening) return [left, wall(rightSide[0], rightSide[1], a0, a1)];
  const [o0, o1] = gap.opening;
  return [left, wall(rightSide[0], rightSide[1], a0, o0), wall(rightSide[0], rightSide[1], o1, a1)];
}

/**
 * Stationshallen (Tal, ggf. Mitte, Berg) mit Treppe und Podesten der Anstell-Zone bzw. Ausstiegsrampe und Technikraum sowie die
 * Fundamente der Stützen (gemeinsame Stützenliste `pylonSpotsFor`, auch Schlepplift). Der Mast steht ganz im quadratischen Fundament
 * (Kante 1,4 bis 2,3 m, 0,45 m über dem Gelände), das Fundament ist also das Hindernis.
 */
function liftObstacles(lift: Lift, terrain: Terrain): Obstacle[] {
  const out: Obstacle[] = [];
  const spec = STATION_SPECS[lift.type];
  const stations: ('bottom' | 'middle' | 'top')[] = lift.middle ? ['bottom', 'middle', 'top'] : ['bottom', 'top'];
  for (const which of stations) {
    const frame = stationFrame(lift, which);
    const tag = `lift:${lift.id}:station:${which}`;
    // Das Häuschen des Schleppliftes steht links der Fahrlinie (wie station-render.ts: Versatz (dir.z, −dir.x) = −right).
    if (spec.compact) {
      const cx = frame.center.x - frame.right.x * spec.houseOffset;
      const cz = frame.center.z - frame.right.z * spec.houseOffset;
      out.push(rectAt(cx, cz, frame.right.x, frame.right.z, spec.width / 2, spec.length / 2, tag));
    } else {
      for (const rect of hallWalls(lift.type, which)) out.push(stationRectObstacle(frame, rect, tag));
    }
    for (const solid of stationSolids(lift.type, which)) out.push(stationRectObstacle(frame, solid.rect, `${tag}:${solid.part}`));
  }
  const half = pylonFoundationWidth(lift.type) / 2;
  for (const spot of pylonSpotsFor(terrain, lift)) {
    out.push(rectAt(spot.x, spot.z, spot.dir.x, spot.dir.z, half, half, `lift:${lift.id}:pylon`));
  }
  return out;
}

/** Alle Gebäude und Anlagen des Zustands als Hindernisse (Anstell-Zonen-Gassen, Geländer und Parkplatz-Autos nicht: Autos setzt `setCars`). */
export function structureObstacles(world: ObstacleWorld, terrain: Terrain): Obstacle[] {
  const out: Obstacle[] = [];
  for (const lift of world.lifts) out.push(...liftObstacles(lift, terrain));
  for (const hut of world.huts) out.push(...hutObstacles(hut));
  for (const garage of world.garages) out.push(garageObstacle(garage));
  for (const hotel of world.hotels) out.push(hotelObstacle(hotel));
  return out;
}

/** Kennung der Bauten und des Geländes: ändert sie sich, werden die Gebäude-Hindernisse neu aufgebaut (Stützen hängen am Gelände). */
export function structureKey(world: ObstacleWorld, terrain: Terrain): string {
  let key = `r${terrain.revision}#`;
  for (const lift of world.lifts) {
    const m = lift.middle ? `${lift.middle.x},${lift.middle.z}` : '-';
    key += `${lift.id}:${lift.type}:${lift.bottom.x},${lift.bottom.z},${m},${lift.top.x},${lift.top.z}|`;
  }
  key += '#';
  for (const hut of world.huts) key += `${hut.id}:${hut.type}:${hut.level}:${hut.position.x},${hut.position.z}:${hut.rotation ?? 0}|`;
  key += '#';
  for (const garage of world.garages) key += `${garage.id}:${garage.position.x},${garage.position.z}:${garage.rotation ?? 0}|`;
  key += '#';
  for (const hotel of world.hotels) key += `${hotel.id}:${hotel.position.x},${hotel.position.z}:${hotel.rotation ?? 0}|`;
  return key;
}

// ---------------------------------------------------------------------------------------------------------------------
// Feld mit Raster-Hash für Bäume

interface StructureBox {
  readonly obstacle: Obstacle;
  readonly minX: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxZ: number;
  /** Stellplatznummer bei geparkten Autos, sonst −1. */
  readonly slot: number;
}

function boxOf(obstacle: Obstacle): StructureBox {
  const slot = obstacle.kind === 'rect' ? (obstacle.slot ?? -1) : -1;
  if (obstacle.kind === 'circle') {
    return { obstacle, minX: obstacle.x - obstacle.r, maxX: obstacle.x + obstacle.r, minZ: obstacle.z - obstacle.r, maxZ: obstacle.z + obstacle.r, slot };
  }
  const vx = -obstacle.uz;
  const vz = obstacle.ux;
  const ex = Math.abs(obstacle.ux) * obstacle.hu + Math.abs(vx) * obstacle.hv;
  const ez = Math.abs(obstacle.uz) * obstacle.hu + Math.abs(vz) * obstacle.hv;
  return { obstacle, minX: obstacle.x - ex, maxX: obstacle.x + ex, minZ: obstacle.z - ez, maxZ: obstacle.z + ez, slot };
}

/**
 * Hindernisfeld: Bäume in einem Raster-Hash (Zellen `OBSTACLE_CELL_SIZE`, kompakt als Zähl-Listen), Gebäude, Anlagen und geparkte
 * Autos in einem zweiten Raster-Hash über die Hüllquader (ein Eintrag je berührter Zelle, Mehrfachfunde je Anfrage werden mit einem
 * Zeitstempel unterdrückt). Bäume, Bauten und Autos werden getrennt neu aufgebaut, nur wenn sich ihre Kennung ändert; je Bild kostet
 * die Auflösung nur die Anfragen an die wenigen Zellen um den Fahrer.
 */
export class ObstacleField {
  private treeX = new Float64Array(0);
  private treeZ = new Float64Array(0);
  private gridMinX = 0;
  private gridMinZ = 0;
  private cols = 0;
  private rows = 0;
  /** Beginn der Baumliste je Zelle (Länge cols·rows + 1). */
  private cellStart = new Int32Array(1);
  private cellTrees = new Int32Array(0);
  private structures: StructureBox[] = [];
  private cars: StructureBox[] = [];
  /** Pistenausstattung (Schilder, Wegweiser, Netze); wie die Autos ein eigener Satz, damit er sich unabhängig ändert. */
  private gear: StructureBox[] = [];
  private rocks: StructureBox[] = [];
  private lastStructureKey: string | null = null;
  /** Wie viele Autos gerade stehen (Stellplätze `0 … parkedCars − 1`); ohne Meldung keines (`obstacle-source-render.ts` meldet je Bild). */
  private parkedCars = 0;
  // Raster der Bauten und Autos (gleiche Bauart wie der Baum-Hash, aber Einträge je berührter Zelle).
  private all: StructureBox[] = [];
  private sMinX = 0;
  private sMinZ = 0;
  private sCols = 0;
  private sRows = 0;
  private sCellStart = new Int32Array(1);
  private sCellItems = new Int32Array(0);
  private stamp = new Int32Array(0);
  private queryId = 0;

  /** Anzahl der Bäume im Hash. */
  get treeCount(): number {
    return this.treeX.length;
  }

  /** Die Gebäude- und Anlagen-Hindernisse (nur lesen; ohne Autos). */
  get structureList(): readonly Obstacle[] {
    return this.structures.map((s) => s.obstacle);
  }

  /** Anzahl der Hindernisse der Pistenausstattung. */
  get gearCount(): number {
    return this.gear.length;
  }

  /** Anzahl der Felsbrocken-Hindernisse (nur die um den Fahrer, siehe `obstacle-source-render.ts`). */
  get rockCount(): number {
    return this.rocks.length;
  }

  /** Anzahl der Auto-Hindernisse (alle Stellplätze, belegt oder nicht). */
  get carCount(): number {
    return this.cars.length;
  }

  /** Meldet, wie viele Autos stehen (`slot < n` zählt); billig, ohne Neuaufbau. */
  setParkedCars(n: number): void {
    this.parkedCars = n;
  }

  /** Baut den Baum-Hash aus einer Positionsliste neu auf (die Liste wird kopiert). */
  setTrees(trees: TreePositions): void {
    const n = trees.count;
    this.treeX = new Float64Array(n);
    this.treeZ = new Float64Array(n);
    if (n === 0) {
      this.cols = 0;
      this.rows = 0;
      this.cellStart = new Int32Array(1);
      this.cellTrees = new Int32Array(0);
      return;
    }
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (let k = 0; k < n; k++) {
      const x = trees.x[k] ?? 0;
      const z = trees.z[k] ?? 0;
      this.treeX[k] = x;
      this.treeZ[k] = z;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    this.gridMinX = minX;
    this.gridMinZ = minZ;
    this.cols = Math.floor((maxX - minX) / OBSTACLE_CELL_SIZE) + 1;
    this.rows = Math.floor((maxZ - minZ) / OBSTACLE_CELL_SIZE) + 1;
    const cellCount = this.cols * this.rows;
    const start = new Int32Array(cellCount + 1);
    const cellOf = new Int32Array(n);
    for (let k = 0; k < n; k++) {
      const c = Math.floor((this.treeZ[k]! - minZ) / OBSTACLE_CELL_SIZE) * this.cols + Math.floor((this.treeX[k]! - minX) / OBSTACLE_CELL_SIZE);
      cellOf[k] = c;
      start[c + 1]!++;
    }
    for (let c = 0; c < cellCount; c++) start[c + 1] = start[c + 1]! + start[c]!;
    const fill = start.slice(0, cellCount);
    const list = new Int32Array(n);
    for (let k = 0; k < n; k++) {
      const c = cellOf[k]!;
      list[fill[c]!++] = k;
    }
    this.cellStart = start;
    this.cellTrees = list;
  }

  /** Setzt die Gebäude- und Anlagen-Hindernisse direkt (Tests, Sonderfälle). */
  setStructures(obstacles: readonly Obstacle[]): void {
    this.structures = obstacles.map(boxOf);
    this.lastStructureKey = null;
    this.rebuildGrid();
  }

  /** Setzt die Auto-Hindernisse (Rechtecke mit `slot`); gilt, bis ein neuer Satz gesetzt wird. */
  setCars(cars: readonly RectObstacle[]): void {
    this.cars = cars.map(boxOf);
    this.rebuildGrid();
  }

  /** Setzt die Hindernisse der Pistenausstattung (Rechtecke ohne `slot`); gilt, bis ein neuer Satz gesetzt wird. */
  setGear(gear: readonly RectObstacle[]): void {
    this.gear = gear.map(boxOf);
    this.rebuildGrid();
  }

  /** Setzt die Felsbrocken-Hindernisse (Kreise); gilt, bis ein neuer Satz gesetzt wird. */
  setRocks(rocks: readonly CircleObstacle[]): void {
    this.rocks = rocks.map(boxOf);
    this.rebuildGrid();
  }

  /** Baut Gebäude und Anlagen neu auf, wenn sich `structureKey` geändert hat. Gibt zurück, ob neu gebaut wurde. */
  refreshStructures(world: ObstacleWorld, terrain: Terrain): boolean {
    const key = structureKey(world, terrain);
    if (key === this.lastStructureKey) return false;
    this.structures = structureObstacles(world, terrain).map(boxOf);
    this.lastStructureKey = key;
    this.rebuildGrid();
    return true;
  }

  /** Baut das Raster über Bauten und Autos neu auf (Zählsortierung: Einträge je berührter Zelle). */
  private rebuildGrid(): void {
    const all = [...this.structures, ...this.cars, ...this.gear, ...this.rocks];
    this.all = all;
    this.stamp = new Int32Array(all.length);
    this.queryId = 0;
    if (all.length === 0) {
      this.sCols = 0;
      this.sRows = 0;
      this.sCellStart = new Int32Array(1);
      this.sCellItems = new Int32Array(0);
      return;
    }
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (const b of all) {
      if (b.minX < minX) minX = b.minX;
      if (b.minZ < minZ) minZ = b.minZ;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.maxZ > maxZ) maxZ = b.maxZ;
    }
    this.sMinX = minX;
    this.sMinZ = minZ;
    this.sCols = Math.floor((maxX - minX) / OBSTACLE_CELL_SIZE) + 1;
    this.sRows = Math.floor((maxZ - minZ) / OBSTACLE_CELL_SIZE) + 1;
    const cellCount = this.sCols * this.sRows;
    const start = new Int32Array(cellCount + 1);
    const span = (b: StructureBox): [number, number, number, number] => [
      Math.floor((b.minX - minX) / OBSTACLE_CELL_SIZE),
      Math.floor((b.maxX - minX) / OBSTACLE_CELL_SIZE),
      Math.floor((b.minZ - minZ) / OBSTACLE_CELL_SIZE),
      Math.floor((b.maxZ - minZ) / OBSTACLE_CELL_SIZE),
    ];
    for (const b of all) {
      const [c0, c1, r0, r1] = span(b);
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) start[r * this.sCols + c + 1]!++;
    }
    for (let c = 0; c < cellCount; c++) start[c + 1] = start[c + 1]! + start[c]!;
    const fill = start.slice(0, cellCount);
    const items = new Int32Array(start[cellCount]!);
    all.forEach((b, index) => {
      const [c0, c1, r0, r1] = span(b);
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) items[fill[r * this.sCols + c]!++] = index;
    });
    this.sCellStart = start;
    this.sCellItems = items;
  }

  /** Ruft `onTree(x, z)` für alle Bäume in den Zellen, die das Rechteck berühren (Obermenge, genaue Prüfung macht der Aufrufer). */
  forEachTreeNear(minX: number, minZ: number, maxX: number, maxZ: number, onTree: (x: number, z: number) => void): void {
    if (this.cols === 0) return;
    const c0 = Math.max(0, Math.floor((minX - this.gridMinX) / OBSTACLE_CELL_SIZE));
    const c1 = Math.min(this.cols - 1, Math.floor((maxX - this.gridMinX) / OBSTACLE_CELL_SIZE));
    const r0 = Math.max(0, Math.floor((minZ - this.gridMinZ) / OBSTACLE_CELL_SIZE));
    const r1 = Math.min(this.rows - 1, Math.floor((maxZ - this.gridMinZ) / OBSTACLE_CELL_SIZE));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const cell = r * this.cols + c;
        for (let i = this.cellStart[cell]!; i < this.cellStart[cell + 1]!; i++) {
          const k = this.cellTrees[i]!;
          onTree(this.treeX[k]!, this.treeZ[k]!);
        }
      }
    }
  }

  /** Ruft `onStructure` für alle Bauten und (stehenden) Autos, deren Hüllquader das Rechteck berührt, je einmal. */
  forEachStructureNear(minX: number, minZ: number, maxX: number, maxZ: number, onStructure: (obstacle: Obstacle) => void): void {
    if (this.sCols === 0) return;
    const c0 = Math.max(0, Math.floor((minX - this.sMinX) / OBSTACLE_CELL_SIZE));
    const c1 = Math.min(this.sCols - 1, Math.floor((maxX - this.sMinX) / OBSTACLE_CELL_SIZE));
    const r0 = Math.max(0, Math.floor((minZ - this.sMinZ) / OBSTACLE_CELL_SIZE));
    const r1 = Math.min(this.sRows - 1, Math.floor((maxZ - this.sMinZ) / OBSTACLE_CELL_SIZE));
    if (this.queryId > 1_000_000_000) {
      this.stamp.fill(0);
      this.queryId = 0;
    }
    const query = ++this.queryId;
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const cell = r * this.sCols + c;
        for (let i = this.sCellStart[cell]!; i < this.sCellStart[cell + 1]!; i++) {
          const index = this.sCellItems[i]!;
          if (this.stamp[index] === query) continue;
          this.stamp[index] = query;
          const s = this.all[index]!;
          if (s.maxX < minX || s.minX > maxX || s.maxZ < minZ || s.minZ > maxZ) continue;
          if (s.slot >= this.parkedCars) continue;
          onStructure(s.obstacle);
        }
      }
    }
  }
}

/** Neues leeres Hindernisfeld. */
export function createObstacleField(): ObstacleField {
  return new ObstacleField();
}

// ---------------------------------------------------------------------------------------------------------------------
// Geometrie: Kontakt (Überlappung) und Strecke gegen Kreis bzw. Rechteck

function circleContact(px: number, pz: number, radius: number, cx: number, cz: number, r: number, source: string, fallbackX: number, fallbackZ: number): Contact | null {
  const dx = px - cx;
  const dz = pz - cz;
  const reach = r + radius;
  const d2 = dx * dx + dz * dz;
  if (d2 >= reach * reach) return null;
  const d = Math.sqrt(d2);
  if (d < 1e-9) return { nx: fallbackX, nz: fallbackZ, pen: reach, source };
  return { nx: dx / d, nz: dz / d, pen: reach - d, source };
}

function rectContact(rect: RectObstacle, px: number, pz: number, radius: number): Contact | null {
  const ux = rect.ux;
  const uz = rect.uz;
  const vx = -uz;
  const vz = ux;
  const dx = px - rect.x;
  const dz = pz - rect.z;
  const lu = dx * ux + dz * uz;
  const lv = dx * vx + dz * vz;
  const eu = lu - Math.max(-rect.hu, Math.min(rect.hu, lu));
  const ev = lv - Math.max(-rect.hv, Math.min(rect.hv, lv));
  const d2 = eu * eu + ev * ev;
  let nu: number;
  let nv: number;
  let pen: number;
  if (d2 > 0) {
    const d = Math.sqrt(d2);
    if (d >= radius) return null;
    nu = eu / d;
    nv = ev / d;
    pen = radius - d;
  } else {
    // Mittelpunkt im Rechteck: durch die nächste Seite hinausschieben.
    const du = rect.hu - Math.abs(lu);
    const dv = rect.hv - Math.abs(lv);
    if (du < dv) {
      nu = lu < 0 ? -1 : 1;
      nv = 0;
      pen = du + radius;
    } else {
      nu = 0;
      nv = lv < 0 ? -1 : 1;
      pen = dv + radius;
    }
  }
  return { nx: nu * ux + nv * vx, nz: nu * uz + nv * vz, pen, source: rect.tag };
}

/** Strecke p + t·d (t 0..1) gegen einen Kreis; nur Annäherung. */
function sweepCircle(px: number, pz: number, dx: number, dz: number, cx: number, cz: number, rr: number): { t: number; nx: number; nz: number } | null {
  const a = dx * dx + dz * dz;
  if (a < 1e-18) return null;
  const fx = px - cx;
  const fz = pz - cz;
  const b = fx * dx + fz * dz;
  const c = fx * fx + fz * fz - rr * rr;
  if (c <= 0) return null; // Start im Kreis: Sache der Überlappungs-Auflösung.
  if (b >= 0) return null; // entfernt sich
  const disc = b * b - a * c;
  if (disc < 0) return null;
  const t = (-b - Math.sqrt(disc)) / a;
  if (t < 0 || t > 1) return null;
  const hx = fx + dx * t;
  const hz = fz + dz * t;
  return { t, nx: hx / rr, nz: hz / rr };
}

/** Strecke gegen den Quader [−bu, bu] × [−bv, bv] (lokale Koordinaten); Eintritt von außen, liefert Zeit und lokale Normale. */
function sweepBox(pu: number, pv: number, du: number, dv: number, bu: number, bv: number): { t: number; nu: number; nv: number } | null {
  let tEnter = -Infinity;
  let tExit = Infinity;
  let nu = 0;
  let nv = 0;
  for (let axis = 0; axis < 2; axis++) {
    const p = axis === 0 ? pu : pv;
    const d = axis === 0 ? du : dv;
    const b = axis === 0 ? bu : bv;
    if (Math.abs(d) < 1e-12) {
      if (Math.abs(p) > b) return null;
      continue;
    }
    let t1 = (-b - p) / d;
    let t2 = (b - p) / d;
    // Eintrittsfläche liegt auf der Seite, von der die Strecke kommt: gegen die Bewegungsrichtung.
    const sign = d > 0 ? -1 : 1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tEnter) {
      tEnter = t1;
      nu = axis === 0 ? sign : 0;
      nv = axis === 1 ? sign : 0;
    }
    if (t2 < tExit) tExit = t2;
    if (tEnter > tExit) return null;
  }
  if (tEnter < 0 || tEnter > 1) return null;
  return { t: tEnter, nu, nv };
}

/** Strecke gegen ein Rechteck, aufgebläht um den Fahrerradius (gerundetes Rechteck). Nur Annäherung. */
function sweepRect(rect: RectObstacle, px: number, pz: number, dx: number, dz: number, radius: number): { t: number; nx: number; nz: number } | null {
  const ux = rect.ux;
  const uz = rect.uz;
  const vx = -uz;
  const vz = ux;
  const lu = (px - rect.x) * ux + (pz - rect.z) * uz;
  const lv = (px - rect.x) * vx + (pz - rect.z) * vz;
  const du = dx * ux + dz * uz;
  const dv = dx * vx + dz * vz;
  // Start schon überlappend: nur zählen, wenn die Bewegung hinein zeigt (dann t = 0); sonst darf der Fahrer herausgleiten.
  const start = rectContact(rect, px, pz, radius);
  if (start) {
    return start.nx * dx + start.nz * dz < 0 ? { t: 0, nx: start.nx, nz: start.nz } : null;
  }
  let best: { t: number; nx: number; nz: number } | null = null;
  const consider = (t: number, nx: number, nz: number): void => {
    if (!best || t < best.t) best = { t, nx, nz };
  };
  const boxA = sweepBox(lu, lv, du, dv, rect.hu + radius, rect.hv);
  if (boxA) consider(boxA.t, boxA.nu * ux + boxA.nv * vx, boxA.nu * uz + boxA.nv * vz);
  const boxB = sweepBox(lu, lv, du, dv, rect.hu, rect.hv + radius);
  if (boxB) consider(boxB.t, boxB.nu * ux + boxB.nv * vx, boxB.nu * uz + boxB.nv * vz);
  for (const su of [-1, 1]) {
    for (const sv of [-1, 1]) {
      const cx = rect.x + su * rect.hu * ux + sv * rect.hv * vx;
      const cz = rect.z + su * rect.hu * uz + sv * rect.hv * vz;
      const hit = sweepCircle(px, pz, dx, dz, cx, cz, radius);
      if (hit) consider(hit.t, hit.nx, hit.nz);
    }
  }
  return best;
}

// ---------------------------------------------------------------------------------------------------------------------
// Kollision

/** Alle Überlappungen des Fahrer-Kreises mit Bäumen und Bauten. */
function contactsAt(field: ObstacleField, x: number, z: number, radius: number, options: CollideOptions | undefined): Contact[] {
  const out: Contact[] = [];
  const ignore = options?.ignore;
  if (!ignore || !ignore(TREE_TAG)) {
    const reach = radius + TREE_TRUNK_RADIUS;
    field.forEachTreeNear(x - reach, z - reach, x + reach, z + reach, (tx, tz) => {
      const contact = circleContact(x, z, radius, tx, tz, TREE_TRUNK_RADIUS, TREE_TAG, 1, 0);
      if (contact) out.push(contact);
    });
  }
  field.forEachStructureNear(x - radius, z - radius, x + radius, z + radius, (obstacle) => {
    if (ignore && ignore(obstacle.tag)) return;
    const contact =
      obstacle.kind === 'circle' ? circleContact(x, z, radius, obstacle.x, obstacle.z, obstacle.r, obstacle.tag, 1, 0) : rectContact(obstacle, x, z, radius);
    if (contact) out.push(contact);
  });
  return out;
}

/** Erster Treffer der Strecke (x, z) → (x + dx, z + dz) gegen alle Hindernisse. Start in einem Hindernis zählt nur bei Bewegung hinein (t = 0). */
export function sweep(
  field: ObstacleField,
  x: number,
  z: number,
  dx: number,
  dz: number,
  radius: number = RIDER_RADIUS,
  options?: CollideOptions,
): SweepHit | null {
  const ignore = options?.ignore;
  let best: SweepHit | null = null;
  const consider = (t: number, nx: number, nz: number, source: string): void => {
    if (!best || t < best.t) best = { t, nx, nz, source };
  };
  const minX = Math.min(x, x + dx) - radius - TREE_TRUNK_RADIUS;
  const maxX = Math.max(x, x + dx) + radius + TREE_TRUNK_RADIUS;
  const minZ = Math.min(z, z + dz) - radius - TREE_TRUNK_RADIUS;
  const maxZ = Math.max(z, z + dz) + radius + TREE_TRUNK_RADIUS;
  if (!ignore || !ignore(TREE_TAG)) {
    const rr = radius + TREE_TRUNK_RADIUS;
    field.forEachTreeNear(minX, minZ, maxX, maxZ, (tx, tz) => {
      const hit = sweepCircle(x, z, dx, dz, tx, tz, rr);
      if (hit) consider(hit.t, hit.nx, hit.nz, TREE_TAG);
    });
  }
  field.forEachStructureNear(minX - 1, minZ - 1, maxX + 1, maxZ + 1, (obstacle) => {
    if (ignore && ignore(obstacle.tag)) return;
    const hit = obstacle.kind === 'circle' ? sweepCircle(x, z, dx, dz, obstacle.x, obstacle.z, obstacle.r + radius) : sweepRect(obstacle, x, z, dx, dz, radius);
    if (hit) consider(hit.t, hit.nx, hit.nz, obstacle.tag);
  });
  return best;
}

/** Wendet den Stoß auf die Geschwindigkeit an: Normalanteil mit `BOUNCE_RESTITUTION` zurück; liefert die Annäherungsgeschwindigkeit (0, wenn kein Stoß). */
function bounce(result: CollideResult, nx: number, nz: number, halve: boolean): number {
  const vn = result.vx * nx + result.vz * nz;
  if (vn >= 0) return 0;
  // Tangentialanteil bleibt, Normalanteil kehrt sich um und wird auf BOUNCE_RESTITUTION verkleinert.
  result.vx += -vn * nx + -vn * BOUNCE_RESTITUTION * nx;
  result.vz += -vn * nz + -vn * BOUNCE_RESTITUTION * nz;
  if (halve) {
    result.vx *= IMPACT_SPEED_FACTOR;
    result.vz *= IMPACT_SPEED_FACTOR;
  }
  return -vn;
}

function newResult(x: number, z: number, vx: number, vz: number): CollideResult {
  return { x, z, vx, vz, hit: false, strength: 0, source: '' };
}

function registerImpact(result: CollideResult, approach: number, source: string): void {
  if (approach < MIN_IMPACT_SPEED) return;
  result.hit = true;
  if (approach > result.strength) {
    result.strength = approach;
    result.source = source;
  }
}

/**
 * Überlappungs-Auflösung ohne Strecke: schiebt den Fahrer-Kreis aus allen Hindernissen, wirft den Normalanteil der Geschwindigkeit
 * mit `BOUNCE_RESTITUTION` zurück und halbiert das Tempo (einmal je Aufruf). Der Aufrufer ruft in Schritten von höchstens
 * `MAX_COLLIDE_STEP`; für beliebige Schritte `moveAndCollide` verwenden.
 */
export function collide(
  field: ObstacleField,
  pos: { readonly x: number; readonly z: number },
  vel: { readonly x: number; readonly z: number },
  radius: number = RIDER_RADIUS,
  options?: CollideOptions,
): CollideResult {
  const result = newResult(pos.x, pos.z, vel.x, vel.z);
  resolveOverlaps(field, result, radius, options, true);
  return result;
}

function resolveOverlaps(field: ObstacleField, result: CollideResult, radius: number, options: CollideOptions | undefined, firstImpactHalves: boolean): void {
  let halve = firstImpactHalves && !result.hit;
  for (let pass = 0; pass < MAX_RESOLVE_PASSES; pass++) {
    const contacts = contactsAt(field, result.x, result.z, radius, options);
    if (contacts.length === 0) return;
    for (const c of contacts) {
      const push = c.pen + CONTACT_SKIN;
      result.x += c.nx * push;
      result.z += c.nz * push;
      const approach = bounce(result, c.nx, c.nz, halve);
      if (approach >= MIN_IMPACT_SPEED) halve = false;
      registerImpact(result, approach, c.source);
    }
  }
}

/**
 * Bewegt den Fahrer um `dt` Sekunden mit `vel` und kollidiert dabei mit allen Hindernissen: Strecke gegen die Hindernisse
 * (`sweep`), am Treffer anhalten, Stoß anwenden, mit der Restzeit weiter (höchstens `MAX_BOUNCES_PER_CALL` Abpraller), zuletzt
 * Überlappungen auflösen. Tunnelt bei keiner Schrittweite. Das Tempo wird je Aufruf höchstens einmal halbiert.
 */
export function moveAndCollide(
  field: ObstacleField,
  pos: { readonly x: number; readonly z: number },
  vel: { readonly x: number; readonly z: number },
  dt: number,
  radius: number = RIDER_RADIUS,
  options?: CollideOptions,
): CollideResult {
  const result = newResult(pos.x, pos.z, vel.x, vel.z);
  let remaining = dt;
  let halve = true;
  for (let i = 0; i < MAX_BOUNCES_PER_CALL && remaining > 0; i++) {
    const dx = result.vx * remaining;
    const dz = result.vz * remaining;
    const hit = sweep(field, result.x, result.z, dx, dz, radius, options);
    if (!hit) {
      result.x += dx;
      result.z += dz;
      remaining = 0;
      break;
    }
    result.x += dx * hit.t + hit.nx * CONTACT_SKIN;
    result.z += dz * hit.t + hit.nz * CONTACT_SKIN;
    remaining *= 1 - hit.t;
    const approach = bounce(result, hit.nx, hit.nz, halve);
    if (approach >= MIN_IMPACT_SPEED) halve = false;
    registerImpact(result, approach, hit.source);
  }
  // Restliche Überlappungen (Ecken, mehrere Hindernisse, Start im Hindernis) auflösen; der Stoß zählt dann nicht doppelt.
  resolveOverlaps(field, result, radius, options, halve);
  return result;
}
