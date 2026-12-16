// Bäume: Standorte aus dem Seed und Schneisen unter Pisten und Liften, am Parkplatz und an seiner Anfahrtsstraße.
// Reine Rechnung ohne Three.js, damit sie in Node testbar ist.
import { HOTEL_DEPTH, HOTEL_WIDTH, hotelStage } from '../core/hotel';
import { hashUnitNumber } from '../core/hash';
import { hutClearingRadius } from '../core/huts';
import { deriveSeed, createRng } from '../core/rng';
import { accessRoadPoints, parkingBlocks, ROAD_WIDTH } from '../core/parking';
import { exitRampLayout, QUEUE_LANE_WIDTH, queueZonePath, STATION_SPECS, stationFrame, toWorld, type StationKind } from '../core/station-layout';
import type { Garage, Hotel, Hut, Lift, ParkingLot, Piste, Vec2 } from '../core/state';
import type { Terrain, Zone } from '../core/terrain';
import { createNoise2D, fbm, smoothstep } from './noise';

/** Rasterabstand der Baum-Kandidaten in Metern. */
const TREE_SPACING = 10.5;
/** Zusätzlicher Abstand der Bäume zum Pistenrand in Metern. */
export const PISTE_CLEARING_MARGIN = 5;
/** Halbe Breite der Schneise unter einem Lift in Metern. */
export const LIFT_CLEARING_HALF_WIDTH = 10;
/** Halbe Breite der Schneise unter der öffentlichen Anfahrtsstraße: halbe Straßenbreite plus Rand wie bei Pisten (4 + 5 = 9 m). */
export const ROAD_CLEARING_HALF_WIDTH = ROAD_WIDTH / 2 + PISTE_CLEARING_MARGIN;
/** Um den Ankunftsort bleibt das Tal frei. */
const ARRIVAL_CLEARING = 320;
/** Rand um die Parkplatzflächen (m), in dem ebenfalls kein Baum steht, und Abstand der Räumstreifen (m, zugleich ihr Radius). */
const PARKING_CLEARING_MARGIN = 3;
const PARKING_CLEARING_STRIPE = 6;
/** Zellgröße des Suchrasters für Schneisen. */
const BUCKET = 100;

export interface TreeSet {
  count: number;
  /** Stabile Kandidaten-Id je Baum (Index im festen Kandidatenraster); bleibt gleich, auch wenn sich die Baumzahl ändert. */
  id: Uint32Array;
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  /** Größenfaktor (1 = etwa 15 m hoch). */
  scale: Float32Array;
  /** Drehung um die Hochachse. */
  rotation: Float32Array;
  /** Helligkeit 0..1 für leichte Farbunterschiede. */
  shade: Float32Array;
}

/**
 * Breite des Übergangs Wald → Matte in Metern (waagerecht), auf jeder Seite der Zonengrenze (Baumgrenze).
 * Rund 14 Baumreihen (Raster 10,5 m): genug, dass das Auslaufen als allmähliches Lichterwerden gelesen wird und nicht als Kante,
 * und deutlich schmaler als der Höhenverlauf der Walddichte (320 m), damit die Matte nicht zugewachsen wirkt.
 */
export const FOREST_TRANSITION_WIDTH = 150;
/** Anteil der Walddichte, der an der Zonengrenze noch übrig ist (vorher 0,12 mit hartem Abbruch auf 0). */
const TREELINE_DENSITY_FLOOR = 0.3;
/** So klein werden die Bäume am äußeren Rand des Übergangs in der Matte (Anteil der Normalgröße). */
const TRANSITION_MIN_SCALE = 0.7;
/** Kleinstes Gefälle, mit dem aus dem Höhenunterschied eine waagerechte Strecke geschätzt wird (verhindert riesige Streifen auf Flachstücken). */
const TRANSITION_MIN_SLOPE = 0.3;

/**
 * Geschätzter waagerechter Abstand zur Zonengrenze Wald/Matte in Metern: negativ im Wald (darunter), positiv in der Matte (darüber),
 * 0 an der Baumgrenze. Die Grenze ist eine Höhenlinie der Basis (`treeLine`); der Abstand folgt aus dem Höhenunterschied
 * geteilt durch das örtliche Gefälle. Nutzt die Basishöhe wie `zoneAt`, Terraforming verschiebt die Grenze also nicht.
 */
export function treeLineDistance(terrain: Terrain, x: number, z: number): number {
  const rise = terrain.baseHeightAt(x, z) - terrain.treeLine;
  return rise / Math.max(TRANSITION_MIN_SLOPE, terrain.slopeAt(x, z));
}

/**
 * Wie weit der Boden an einem Punkt von Wald zu offener Matte übergegangen ist, 0..1: 0 = tiefer Wald, 1 = offene Matte, 0,5 genau an der Zonengrenze.
 * Läuft auf beiden Seiten der Grenze über `FOREST_TRANSITION_WIDTH` stetig, damit die Bodenfarbe nicht springt.
 * Gilt nur in den Zonen Wald und Matte (sonst 0 bzw. 1 für Hochalpin und Tal ohne Bedeutung).
 */
export function meadowBlend(terrain: Terrain, x: number, z: number, zone: Zone = terrain.zoneAt(x, z)): number {
  if (zone !== 'forest' && zone !== 'meadow') return zone === 'valley' ? 0 : 1;
  const d = treeLineDistance(terrain, x, z);
  return 0.5 + 0.5 * Math.sign(d) * smoothstep(0, FOREST_TRANSITION_WIDTH, Math.abs(d));
}

/**
 * Walddichte 0..1 an einem Punkt (ohne Zufall pro Baum): Gruppen, lichter zur Baumgrenze,
 * kaum in steilen Wänden. Auch für die Bodenfarbe unter dem Wald.
 * Zur Matte hin läuft die Dichte stetig aus: an der Zonengrenze ist noch `TREELINE_DENSITY_FLOOR` übrig, danach
 * fällt sie in der Matte über `FOREST_TRANSITION_WIDTH` auf 0 (statt hart abzubrechen).
 */
export function createForestDensity(terrain: Terrain, seed: number): (x: number, z: number) => number {
  const clump = createNoise2D(deriveSeed(deriveSeed(seed, 'trees'), 'clump'));
  const top = terrain.treeLine;
  return (x, z) => {
    const zone = terrain.zoneAt(x, z);
    const group = smoothstep(-0.3, 0.35, fbm(clump, x / 380, z / 380, 3));
    if (zone === 'valley') return 0.2 * smoothstep(0.7, 1, group);
    if (zone !== 'forest' && zone !== 'meadow') return 0;
    let p = 0.85 * (0.2 + 0.8 * group);
    if (zone === 'forest') {
      p *= 1 - (1 - TREELINE_DENSITY_FLOOR) * smoothstep(top - 320, top, terrain.heightAt(x, z));
    } else {
      p *= TREELINE_DENSITY_FLOOR * (1 - smoothstep(0, FOREST_TRANSITION_WIDTH, treeLineDistance(terrain, x, z)));
    }
    p *= 1 - smoothstep(0.6, 0.95, terrain.slopeAt(x, z));
    return p;
  };
}

/**
 * Junge Bäume und Einzelbäume (nur Darstellung und Hindernisse, keine Spielregel): Dort, wo der Wald licht wird (kleine Dichte), stehen
 * dazwischen junge Bäume (`YOUNG_SCALE_MIN` bis `YOUNG_SCALE_MAX` der Größe), nach außen immer mehr: der Waldrand läuft in der Höhe aus statt als Kante
 * (vorher waren alle Bäume 0,75- bis 1,35-fach). Einzelbäume stehen in der Matte hinter dem Übergangsstreifen bis `SOLITARY_MEADOW_END` m
 * von der Baumgrenze und im Tal abseits der Gruppen. Alles aus `hashUnitNumber(Kandidaten-Id, Salz)`, also stabil und ohne neue Zufallszahlen
 * aus dem Strom des Seeds (die bisherigen Standorte bleiben unverändert).
 */
export const YOUNG_SCALE_MIN = 0.28;
export const YOUNG_SCALE_MAX = 0.55;
/** Grundanteil junger Bäume mitten im Wald und zusätzlicher Anteil im lichten Saum. */
const YOUNG_BASE_SHARE = 0.04;
const YOUNG_FRINGE_SHARE = 0.55;
/** Einzelbäume: Dichte je Kandidat in der Matte (hinter dem Streifen) und im Tal; Matte endet `SOLITARY_MEADOW_END` m oberhalb der Baumgrenze (waagerechter Abstand). */
const SOLITARY_DENSITY = 0.018;
export const SOLITARY_MEADOW_END = 330;
/** Einzelbäume stehen nicht an Hängen steiler als dieses Gefälle. */
const SOLITARY_MAX_SLOPE = 0.5;
const SALT_YOUNG = 0x51a1;
const SALT_SOLITARY = 0x51a2;

/**
 * Stehen an diesem Punkt (nur) Einzelbäume? Matte hinter dem Übergangsstreifen bis `SOLITARY_MEADOW_END` oder Tal; dort gibt es keine Walddichte,
 * der Wald selbst bleibt auf den Streifen beschränkt (Wächter in `trees.test.ts`).
 */
export function isSolitarySpot(terrain: Terrain, x: number, z: number): boolean {
  const zone = terrain.zoneAt(x, z);
  if (terrain.slopeAt(x, z) > SOLITARY_MAX_SLOPE) return false;
  if (zone === 'valley') return true;
  if (zone !== 'meadow') return false;
  const d = treeLineDistance(terrain, x, z);
  return d >= FOREST_TRANSITION_WIDTH && d < SOLITARY_MEADOW_END;
}

/** Größenfaktor eines Baums an Höhe `h`: oben kleiner (wie bisher), in der Matte weiter kleiner bis `TRANSITION_MIN_SCALE`. */
function treeSizeFactor(terrain: Terrain, x: number, z: number, h: number): number {
  const top = terrain.treeLine;
  const nearTop = smoothstep(top - 250, top, h);
  const base = 1 - 0.35 * nearTop;
  if (terrain.zoneAt(x, z) !== 'meadow') return base;
  const out = smoothstep(0, FOREST_TRANSITION_WIDTH, treeLineDistance(terrain, x, z));
  return base * (1 - (1 - TRANSITION_MIN_SCALE) * out);
}

/** Rechteck in Metern (wie `TerrainBounds`), in dem Bäume neu bewertet werden. */
interface TreeRegion {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/**
 * Alle Baum-Kandidaten (je ein Zufallspunkt pro Rasterzelle, aus dem Seed) samt Bewertung am Gelände.
 * Die Zufallswerte stehen fest; nur ob und wo (Höhe, Größe) ein Baum steht, hängt vom Gelände ab.
 * Nach Terraforming genügt `update(region)`: nur Kandidaten im Bereich werden neu bewertet.
 */
export class TreeField {
  private readonly cellsX: number;
  private readonly cellsZ: number;
  private readonly halfX: number;
  private readonly halfZ: number;
  private readonly px: Float32Array;
  private readonly pz: Float32Array;
  private readonly roll: Float32Array;
  private readonly sizeRoll: Float32Array;
  private readonly rotation: Float32Array;
  private readonly shade: Float32Array;
  private readonly alive: Uint8Array;
  private readonly height: Float32Array;
  private readonly scale: Float32Array;
  private readonly density: (x: number, z: number) => number;

  constructor(
    private readonly terrain: Terrain,
    seed: number,
  ) {
    const rng = createRng(deriveSeed(seed, 'trees'));
    this.density = createForestDensity(terrain, seed);
    this.halfX = terrain.width / 2;
    this.halfZ = terrain.depth / 2;
    this.cellsX = Math.floor(terrain.width / TREE_SPACING);
    this.cellsZ = Math.floor(terrain.depth / TREE_SPACING);
    const total = this.cellsX * this.cellsZ;
    this.px = new Float32Array(total);
    this.pz = new Float32Array(total);
    this.roll = new Float32Array(total);
    this.sizeRoll = new Float32Array(total);
    this.rotation = new Float32Array(total);
    this.shade = new Float32Array(total);
    this.alive = new Uint8Array(total);
    this.height = new Float32Array(total);
    this.scale = new Float32Array(total);
    for (let j = 0; j < this.cellsZ; j++) {
      for (let i = 0; i < this.cellsX; i++) {
        // Jeder Kandidat zieht immer gleich viele Zufallszahlen, damit die Folge stabil bleibt.
        const k = j * this.cellsX + i;
        this.px[k] = -this.halfX + (i + rng.next()) * TREE_SPACING;
        this.pz[k] = -this.halfZ + (j + rng.next()) * TREE_SPACING;
        this.roll[k] = rng.next();
        this.sizeRoll[k] = rng.next();
        this.rotation[k] = rng.next() * Math.PI * 2;
        this.shade[k] = rng.next();
      }
    }
    this.evaluate(0, 0, this.cellsX - 1, this.cellsZ - 1);
  }

  private evaluate(i0: number, j0: number, i1: number, j1: number): void {
    const arrival = this.terrain.arrival;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = j * this.cellsX + i;
        const x = this.px[k]!;
        const z = this.pz[k]!;
        this.alive[k] = 0;
        if (Math.hypot(x - arrival.x, z - arrival.z) < ARRIVAL_CLEARING) continue;
        const density = this.density(x, z);
        let solitary = false;
        if (this.roll[k]! >= density) {
          // Kein Wald: höchstens ein Einzelbaum (feste Würfe aus der Id, nicht aus dem Strom des Seeds).
          if (hashUnitNumber(k, SALT_SOLITARY) >= SOLITARY_DENSITY || !isSolitarySpot(this.terrain, x, z)) continue;
          solitary = true;
        }
        const h = this.terrain.heightAt(x, z);
        this.alive[k] = 1;
        this.height[k] = h;
        let size = (solitary ? 0.7 + 0.5 * this.sizeRoll[k]! : 0.75 + 0.6 * this.sizeRoll[k]!) * treeSizeFactor(this.terrain, x, z, h);
        // Junge Bäume: im lichten Saum (kleine Dichte) viele, im dichten Wald wenige; Einzelbäume nie.
        if (!solitary) {
          const fringe = 1 - smoothstep(0.1, 0.45, density);
          if (hashUnitNumber(k, SALT_YOUNG) < YOUNG_BASE_SHARE + YOUNG_FRINGE_SHARE * fringe) {
            size *= YOUNG_SCALE_MIN + (YOUNG_SCALE_MAX - YOUNG_SCALE_MIN) * hashUnitNumber(k, SALT_YOUNG + 1);
          }
        }
        this.scale[k] = size;
      }
    }
  }

  /** Bewertet nur die Kandidaten im Bereich neu (mit einer Zelle Rand). */
  update(region: TreeRegion): void {
    const atX = (value: number): number => Math.floor((value + this.halfX) / TREE_SPACING);
    const atZ = (value: number): number => Math.floor((value + this.halfZ) / TREE_SPACING);
    const i0 = Math.max(0, atX(region.x0) - 1);
    const j0 = Math.max(0, atZ(region.z0) - 1);
    const i1 = Math.min(this.cellsX - 1, atX(region.x1) + 1);
    const j1 = Math.min(this.cellsZ - 1, atZ(region.z1) + 1);
    if (i0 > i1 || j0 > j1) return;
    this.evaluate(i0, j0, i1, j1);
  }

  /** Die stehenden Bäume als dichte Felder, in Rasterreihenfolge. */
  toSet(): TreeSet {
    let count = 0;
    for (let k = 0; k < this.alive.length; k++) count += this.alive[k]!;
    const set: TreeSet = {
      count,
      id: new Uint32Array(count),
      x: new Float32Array(count),
      y: new Float32Array(count),
      z: new Float32Array(count),
      scale: new Float32Array(count),
      rotation: new Float32Array(count),
      shade: new Float32Array(count),
    };
    let n = 0;
    for (let k = 0; k < this.alive.length; k++) {
      if (this.alive[k] !== 1) continue;
      set.id[n] = k;
      set.x[n] = this.px[k]!;
      set.y[n] = this.height[k]!;
      set.z[n] = this.pz[k]!;
      set.scale[n] = this.scale[k]!;
      set.rotation[n] = this.rotation[k]!;
      set.shade[n] = this.shade[k]!;
      n++;
    }
    return set;
  }
}

/** Bäume im Waldgürtel, nach oben lichter, in Gruppen; deterministisch aus deriveSeed(seed, 'trees'). */
export function placeTrees(terrain: Terrain, seed: number): TreeSet {
  return new TreeField(terrain, seed).toSet();
}

const hashBuffer = new Float64Array(1);
const hashWords = new Uint32Array(hashBuffer.buffer);

/** 32-Bit-Hash (FNV-artig) über die Bitmuster aller übergebenen Zahlen; anders als eine lineare Summe kollidiert eine Verschiebung einzelner Koordinaten nicht systematisch. */
function hashNumbers(values: Iterable<number>): string {
  let h = 2166136261;
  let g = 0x9e3779b9;
  for (const value of values) {
    hashBuffer[0] = value;
    for (const word of hashWords) {
      h = Math.imul(h ^ word, 16777619);
      g = Math.imul(g ^ (word + 0x7f4a7c15), 2246822519);
      g ^= g >>> 15;
    }
  }
  return `${(h >>> 0).toString(36)}${(g >>> 0).toString(36)}`;
}

function* pisteCoordinates(piste: Piste): Generator<number> {
  for (const p of piste.points) {
    yield p.x;
    yield p.z;
  }
}

/** Kennung der Pisten, Lifte, Hütten, Garagen und den Parkplatz; ändert sie sich, müssen die Schneisen neu berechnet werden. */
export function clearingKey(
  pistes: readonly Piste[],
  lifts: readonly Lift[],
  parking?: ParkingLot,
  buildings: readonly (Pick<Hut, 'id' | 'position'> & Partial<Pick<Hut, 'level'>>)[] = [],
  hotels: readonly (Pick<Hotel, 'id' | 'position' | 'beds'> & Partial<Pick<Hotel, 'rotation'>>)[] = [],
): string {
  let key = '';
  for (const piste of pistes) {
    key += `${piste.id}:${piste.width}:${piste.points.length}:${hashNumbers(pisteCoordinates(piste))}|`;
  }
  key += '#';
  for (const lift of lifts) {
    const middle = lift.middle ? `${lift.middle.x},${lift.middle.z}` : '-';
    // Der Lifttyp bestimmt die Größe der Anstell-Zone der Station.
    key += `${lift.id}:${lift.type}:${lift.bottom.x},${lift.bottom.z},${middle},${lift.top.x},${lift.top.z}|`;
  }
  if (parking) key += `#P${parking.position.x},${parking.position.z},${parking.capacity}`;
  key += '#';
  for (const building of buildings) key += `${building.id}:${building.position.x},${building.position.z}:${building.level ?? 1}|`;
  // Hotels: Lage, Drehung und Stufe (Hotel-Neubau und Ausbau lösen die Neuberechnung aus).
  key += '#H';
  for (const hotel of hotels) key += `${hotel.id}:${hotel.position.x},${hotel.position.z}:${hotel.rotation ?? 0}:${hotelStage(hotel)}|`;
  return key;
}

/** Waagerechter Abstand zum Quadrat von p zur Strecke a–b. */
function segmentDistanceSq(px: number, pz: number, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len2 = dx * dx + dz * dz;
  let t = len2 > 0 ? ((px - a.x) * dx + (pz - a.z) * dz) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const ex = a.x + dx * t - px;
  const ez = a.z + dz * t - pz;
  return ex * ex + ez * ez;
}

/** Suchraster über den Baum-Standorten, damit eine Schneise nur nahe Bäume prüft. */
export class TreeIndex {
  private readonly buckets = new Map<number, number[]>();

  constructor(private readonly trees: TreeSet) {
    for (let k = 0; k < trees.count; k++) {
      const key = this.key(Math.floor(trees.x[k]! / BUCKET), Math.floor(trees.z[k]! / BUCKET));
      let list = this.buckets.get(key);
      if (!list) {
        list = [];
        this.buckets.set(key, list);
      }
      list.push(k);
    }
  }

  private key(bx: number, bz: number): number {
    return (bx + 1000) * 4096 + (bz + 1000);
  }

  /** Markiert in `cleared` (1 = ausgeblendet) alle Bäume näher als `radius` an der Strecke a–b. */
  clearSegment(a: Vec2, b: Vec2, radius: number, cleared: Uint8Array): void {
    const r2 = radius * radius;
    const bx0 = Math.floor((Math.min(a.x, b.x) - radius) / BUCKET);
    const bx1 = Math.floor((Math.max(a.x, b.x) + radius) / BUCKET);
    const bz0 = Math.floor((Math.min(a.z, b.z) - radius) / BUCKET);
    const bz1 = Math.floor((Math.max(a.z, b.z) + radius) / BUCKET);
    for (let bz = bz0; bz <= bz1; bz++) {
      for (let bx = bx0; bx <= bx1; bx++) {
        const list = this.buckets.get(this.key(bx, bz));
        if (!list) continue;
        for (const k of list) {
          if (cleared[k] === 1) continue;
          if (segmentDistanceSq(this.trees.x[k]!, this.trees.z[k]!, a, b) < r2) cleared[k] = 1;
        }
      }
    }
  }
}

/**
 * Rand um die Halle einer Liftstation (m), wie neben Pisten (Kronen der Randbäume). Inzwischen (Maßstab 1,8 m, Hallen 7–11 m
 * breit) wird statt eines Kreises mit 18 m Radius eine Kapsel entlang der Stationsachse freigeräumt (`stationClearingRadius`):
 * ein Kreis um die Mitte deckte die langen, schmalen Hallen (bis 22 × 9 m) nur mit großem Überschuss zur Seite ab.
 */
export const STATION_CLEARING_MARGIN = PISTE_CLEARING_MARGIN;

/**
 * Radius der Rodungskapsel um die Achse einer Station (m): halbe Hallenbreite (beim Schlepplift samt seitlich versetztem
 * Häuschen) plus `STATION_CLEARING_MARGIN`; 4er 8,5 m, 6er und Gondel 9,5 m, 8er 10,5 m. Die Kapsel läuft von Hallenstirn zu
 * Hallenstirn und reicht an beiden Enden um den Radius darüber hinaus; Anstell-Zone und Ausstiegsrampe räumen eigene Kapseln frei.
 */
export function stationClearingRadius(type: Lift['type']): number {
  const spec = STATION_SPECS[type];
  return spec.houseOffset + spec.width / 2 + STATION_CLEARING_MARGIN;
}

/** Räumt die Halle einer Station frei: Kapsel entlang der Stationsachse (siehe `stationClearingRadius`). */
function clearStation(index: TreeIndex, lift: Pick<Lift, 'type' | 'bottom' | 'top' | 'middle'>, which: StationKind | 'top', cleared: Uint8Array): void {
  const frame = stationFrame(lift, which);
  const half = STATION_SPECS[lift.type].length / 2;
  index.clearSegment(toWorld(frame, 0, -half), toWorld(frame, 0, half), stationClearingRadius(lift.type), cleared);
}
/** Freie Fläche um eine Hütte ohne Typ (m): Berghütte Stufe 1 (10 × 8 m, Reichweite rund 10 m) plus Kronenrand; je Hüttentyp gilt `hutClearingRadius` (src/core/huts.ts). */
const HUT_CLEARING_RADIUS = 13;
/** Freie Fläche um eine Garage (m): Halle 22 × 9 m mit den Raupen vor den Toren (Reichweite rund 15 m) plus Kronenrand (Drehung egal). */
const GARAGE_CLEARING_RADIUS = 18;

/** Rand um die Ausstiegsrampe einer Bergstation (m), in dem ebenfalls kein Baum steht. */
export const QUEUE_CLEARING_MARGIN = 3;
/**
 * Rand um Gassen, Gehweg und Treppe der Anstell-Zone (m), wie neben Pisten (`PISTE_CLEARING_MARGIN`): Die unterste Kronenstufe
 * einer Tanne hat 4,6 m Radius (bei Größenfaktor bis 1,35 rund 6 m, src/terrain/forest-render.ts); mit 3 m hingen die Kronen der
 * Randbäume über die äußeren Gassen, seit die Rodung der Zone dem Weg folgt.
 */
export const QUEUE_ZONE_CLEARING_MARGIN = PISTE_CLEARING_MARGIN;

/**
 * Räumt die Anstell-Zone einer Tal- bzw. Mittelstation frei: entlang des Weges der Wartenden (`queueZonePath`:
 * Gassen, Gehweg, Treppenläufe, Wendepodest, Podest) je Wegstück eine Kapsel mit halber Gassenbreite plus
 * `QUEUE_ZONE_CLEARING_MARGIN` als Radius. Die Geländer liegen an den Gassenrändern, die Treppenläufe (1,6 m) sind schmaler als
 * eine Gasse: so ist die ganze L-förmige Zone samt Rand frei, aber nicht mehr das umschließende Rechteck mit runden Enden wie
 * bis 1.6.4 (die Kapsel um das Rechteck reichte seitlich gut 10 m über die Gassen hinaus).
 */
function clearQueueZone(index: TreeIndex, lift: Pick<Lift, 'type' | 'bottom' | 'top' | 'middle'>, which: StationKind, cleared: Uint8Array): void {
  const frame = stationFrame(lift, which);
  const points = queueZonePath(lift.type, which).points;
  const radius = QUEUE_LANE_WIDTH / 2 + QUEUE_ZONE_CLEARING_MARGIN;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a && b) index.clearSegment(toWorld(frame, a.side, a.along), toWorld(frame, b.side, b.along), radius, cleared);
  }
}

/**
 * Räumt die Ausstiegsrampe an der Bergstation frei: vom Podest an der Wandöffnung bis zum Rampenfuß (quer zur
 * Wand) mit Rand, als Kapsel um die Mittellinie der Rampe (halbe Breite plus `QUEUE_CLEARING_MARGIN` als Radius). Der Schlepplift hat keine Rampe.
 */
function clearExitRamp(index: TreeIndex, lift: Pick<Lift, 'type' | 'bottom' | 'top' | 'middle'>, cleared: Uint8Array): void {
  const ramp = exitRampLayout(lift.type);
  if (!ramp.hasRamp) return;
  const frame = stationFrame(lift, 'top');
  index.clearSegment(
    toWorld(frame, ramp.side0, ramp.gateAlong),
    toWorld(frame, ramp.side1 + QUEUE_CLEARING_MARGIN, ramp.gateAlong),
    ramp.width / 2 + QUEUE_CLEARING_MARGIN,
    cleared,
  );
}

/** Rand um den Hotel-Grundriss (m), in dem ebenfalls kein Baum steht (wie der Rand neben Pisten). */
export const HOTEL_CLEARING_MARGIN = 5;

/**
 * Räumt den Grundriss eines Hotels (`HOTEL_WIDTH` × `HOTEL_DEPTH`, gedreht wie die Darstellung: lokal +x ist (cos r, −sin r))
 * samt Rand frei: eine Kapsel um die Längsachse (Strecke der halben Breite, Radius halbe Tiefe plus Rand) deckt das ganze
 * Rechteck mit Rand ab und überschreitet es nur an den kurzen Enden etwas.
 */
function clearHotel(index: TreeIndex, hotel: Pick<Hotel, 'position'> & Partial<Pick<Hotel, 'rotation'>>, cleared: Uint8Array): void {
  const rotation = hotel.rotation ?? 0;
  const half = HOTEL_WIDTH / 2;
  const ax = Math.cos(rotation) * half;
  const az = -Math.sin(rotation) * half;
  const a = { x: hotel.position.x - ax, z: hotel.position.z - az };
  const b = { x: hotel.position.x + ax, z: hotel.position.z + az };
  index.clearSegment(a, b, HOTEL_DEPTH / 2 + HOTEL_CLEARING_MARGIN, cleared);
}

/** Welche Bäume liegen in einer Schneise? 1 = ausblenden. */
export function computeClearing(
  trees: TreeSet,
  index: TreeIndex,
  pistes: readonly Piste[],
  lifts: readonly Lift[],
  parking?: ParkingLot,
  huts: readonly (Pick<Hut, 'position'> & Partial<Pick<Hut, 'type' | 'level'>>)[] = [],
  garages: readonly Pick<Garage, 'position'>[] = [],
  hotels: readonly (Pick<Hotel, 'position'> & Partial<Pick<Hotel, 'rotation'>>)[] = [],
): Uint8Array {
  const cleared = new Uint8Array(trees.count);
  for (const piste of pistes) {
    const radius = piste.width / 2 + PISTE_CLEARING_MARGIN;
    for (let i = 1; i < piste.points.length; i++) {
      const a = piste.points[i - 1];
      const b = piste.points[i];
      if (a && b) index.clearSegment(a, b, radius, cleared);
    }
    // Einzelner Punkt (sollte nicht vorkommen): trotzdem freiräumen.
    const only = piste.points[0];
    if (piste.points.length === 1 && only) index.clearSegment(only, only, radius, cleared);
  }
  for (const lift of lifts) {
    // Mit Mittelstation zwei Abschnitte (Tal → Mitte → Berg).
    const stations = lift.middle ? [lift.bottom, lift.middle, lift.top] : [lift.bottom, lift.top];
    for (let i = 1; i < stations.length; i++) {
      const a = stations[i - 1];
      const b = stations[i];
      if (a && b) index.clearSegment(a, b, LIFT_CLEARING_HALF_WIDTH, cleared);
    }
  }
  // Stationen: Kapsel entlang der Stationsachse; Hütten und Garagen: Kreis um den Mittelpunkt.
  for (const lift of lifts) {
    const kinds: (StationKind | 'top')[] = lift.middle ? ['bottom', 'middle', 'top'] : ['bottom', 'top'];
    for (const which of kinds) clearStation(index, lift, which, cleared);
    // Anstell-Zone hinter der Talstation und neben der Mittelstation.
    clearQueueZone(index, lift, 'bottom', cleared);
    if (lift.middle) clearQueueZone(index, lift, 'middle', cleared);
    // Ausstiegsrampe neben der Bergstation.
    clearExitRamp(index, lift, cleared);
  }
  for (const hut of huts) index.clearSegment(hut.position, hut.position, hut.type ? hutClearingRadius(hut.type, hut.level ?? 1) : HUT_CLEARING_RADIUS, cleared);
  for (const garage of garages) index.clearSegment(garage.position, garage.position, GARAGE_CLEARING_RADIUS, cleared);
  for (const hotel of hotels) clearHotel(index, hotel, cleared);
  if (parking) {
    // Parkplatz: jede Fläche mit Rand frei räumen (Streifen in z-Richtung, dicht genug für lückenlose Abdeckung).
    for (const block of parkingBlocks(parking)) {
      for (let x = block.x0 - PARKING_CLEARING_MARGIN; x <= block.x1 + PARKING_CLEARING_MARGIN + 1e-6; x += PARKING_CLEARING_STRIPE) {
        index.clearSegment({ x, z: block.z0 - PARKING_CLEARING_MARGIN }, { x, z: block.z1 + PARKING_CLEARING_MARGIN }, PARKING_CLEARING_STRIPE, cleared);
      }
    }
    // Öffentliche Anfahrtsstraße des Parkplatzes.
    const access = accessRoadPoints(parking);
    for (let i = 1; i < access.length; i++) {
      const a = access[i - 1];
      const b = access[i];
      if (a && b) index.clearSegment(a, b, ROAD_CLEARING_HALF_WIDTH, cleared);
    }
  }
  return cleared;
}
