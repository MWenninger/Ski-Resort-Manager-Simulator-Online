// Seilführung und Stützenplanung der Seilbahnen, aus geometry.ts herausgelöst. Reine Mathematik.
import type { LiftLineSpec } from './geometry';
import type { Vec2, Vec3 } from './state';
import type { Terrain } from './terrain';

/** Abtastabstände (m) der Seilprüfungen: Bodenluft (`cableViolation`) und Seilhöhe (`cableTooHigh`). */
const CLEARANCE_SAMPLE_SPACING = 15;
const HEIGHT_SAMPLE_SPACING = 5;

/**
 * Mindestluft zwischen Seil und Gelände am Ausfahrtspunkt der Station (m). Liegt das Gelände dort höher (steiler Hang
 * bergwärts), wird die waagerechte Stationsstrecke verkürzt, bis diese Luft bleibt (das Seil steigt dann noch in der Halle).
 */
export const STATION_EXIT_MIN_CLEARANCE = 1;

/**
 * Entlastung der Mindestluft am Gebäude: Innerhalb von `radius` Metern (waagerecht) um den Ausfahrtspunkt
 * `at` einer Station sinkt die verlangte Luft linear von `clearance` (am Rand) auf STATION_EXIT_MIN_CLEARANCE (am
 * Ausfahrtspunkt); dort steht das Gebäude. Auch die Höchsthöhe des Seils gilt dort nicht (Seil am Gebäude befestigt).
 */
export interface ClearanceRelief {
  readonly at: Vec2;
  readonly radius: number;
}

/** Verlangte Luft an (x, z) bei Mindestluft `clearance` und Entlastungen `relief`. */
function requiredClearance(x: number, z: number, clearance: number, relief: readonly ClearanceRelief[] | undefined): number {
  let required = clearance;
  if (!relief) return required;
  for (const r of relief) {
    const d = Math.hypot(x - r.at.x, z - r.at.z);
    if (d >= r.radius) continue;
    const low = Math.min(clearance, STATION_EXIT_MIN_CLEARANCE);
    required = Math.min(required, low + ((clearance - low) * d) / Math.max(1e-9, r.radius));
  }
  return required;
}

/** Liegt (x, z) in einer Entlastung? */
function inRelief(x: number, z: number, relief: readonly ClearanceRelief[] | undefined): boolean {
  return relief !== undefined && relief.some((r) => Math.hypot(x - r.at.x, z - r.at.z) < r.radius);
}

// ---- Stützen und Seilführung ----
/** Abstand der Stützen, wenn sich das Seil ans Gelände schmiegt (m, waagerecht). */
const HUG_NODE_SPACING = 30;
/** Größte Gegenneigung: so steil darf das Seil zwischen zwei Stützen fallen (0.2 = 20 %). */
export const CABLE_MAX_DESCENT_SLOPE = 0.2;
/** Größter Stützenabstand (m, waagerecht). */
export const SUPPORT_MAX_SPACING = 120;
/** Stützen über dieser Höhe (m) brauchen einen engeren Abstand ... */
export const SUPPORT_TALL_HEIGHT = 25;
/** ... höchstens so viel (m, waagerecht), wenn eine der beiden Nachbarstützen höher als SUPPORT_TALL_HEIGHT ist. */
export const SUPPORT_TALL_SPACING = 60;
/** Ab dieser Stützenhöhe (m) kostet die Stütze einen Zuschlag (Preis in rules.ts). */
export const SUPPORT_SURCHARGE_FROM = 15;
/** Raster der Stützenplanung (m, waagerecht). */
const PLAN_NODE_SPACING = 10;
/** Stufen der Stützenhöhe in der Planung (von der Seilhöhe der Stationen bis zur Obergrenze). */
const PLAN_LEVELS = 16;
/** Zusätzliche Luft in der Planung (m) und deren zweiter Versuch: die Prüfung tastet an anderen Stellen ab. */
const PLAN_MARGINS: readonly number[] = [1, 3];

/** Eine vom Spiel gesetzte Stütze auf der Seiltrasse. */
export interface CableSupport {
  readonly x: number;
  readonly z: number;
  /** Seilhöhe der Fahrlinie (y). */
  readonly cableY: number;
  /** Seilhöhe über dem Gelände an der Stütze (m); der Stützenzuschlag rechnet damit. */
  readonly height: number;
}

/**
 * Größte Verletzung der Mindestluft entlang der geraden Linie a → b (Seilhöhen ya, yb): waagerechter Abstand von a
 * (m) der schlimmsten Stelle, oder null, wenn das Seil überall mindestens `clearance` Meter über dem Gelände bleibt.
 * Tastet etwa alle 15 m ab (wie die Prüfung der Bauregeln). `relaxNear`: Entlastung an den Stationen (siehe ClearanceRelief).
 */
export function cableViolation(
  terrain: Terrain,
  a: Vec3,
  b: Vec3,
  clearance: number,
  relaxNear?: readonly ClearanceRelief[],
): number | null {
  const horizontal = Math.hypot(b.x - a.x, b.z - a.z);
  const samples = Math.max(2, Math.ceil(horizontal / CLEARANCE_SAMPLE_SPACING));
  let worst = 0;
  let along: number | null = null;
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const x = a.x + (b.x - a.x) * t;
    const z = a.z + (b.z - a.z) * t;
    const over = terrain.heightAt(x, z) - (a.y + (b.y - a.y) * t - requiredClearance(x, z, clearance, relaxNear));
    if (over > worst) {
      worst = over;
      along = horizontal * t;
    }
  }
  return along;
}

/**
 * Hängt das gerade Seil a → b irgendwo höher als `maxHeight` (+ 1 m Spiel) über dem Gelände? Tastet etwa
 * alle 5 m ab. In den Entlastungen `relaxNear` (am Gebäude) gilt die Höchsthöhe nicht.
 */
export function cableTooHigh(terrain: Terrain, a: Vec3, b: Vec3, maxHeight: number, relaxNear?: readonly ClearanceRelief[]): boolean {
  const horizontal = Math.hypot(b.x - a.x, b.z - a.z);
  const samples = Math.max(2, Math.ceil(horizontal / HEIGHT_SAMPLE_SPACING));
  for (let i = 1; i < samples; i++) {
    const t = i / samples;
    const x = a.x + (b.x - a.x) * t;
    const z = a.z + (b.z - a.z) * t;
    if (inRelief(x, z, relaxNear)) continue;
    const ground = terrain.heightAt(x, z);
    if (a.y + (b.y - a.y) * t - ground > maxHeight + 1) return true;
  }
  return false;
}

/** Stützen für einen Seilabschnitt `start` → `end` (Ausfahrtspunkt einer Station bis Einfahrtspunkt der nächsten). */
export function planCableSegment(
  terrain: Terrain,
  start: Vec3,
  end: Vec3,
  spec: LiftLineSpec,
  relief: readonly ClearanceRelief[],
): { supports: CableSupport[] } {
  const straight = cableViolation(terrain, start, end, spec.clearance, relief);
  if (straight === null && !cableTooHigh(terrain, start, end, spec.maxSupportHeight, relief)) return { supports: [] };
  const attempt = (maxHeight: number, maxDescent: number): CableSupport[] | null => {
    for (const margin of PLAN_MARGINS) {
      const supports = planSupports(terrain, start, end, spec, margin, maxHeight, maxDescent, relief);
      if (!supports) continue;
      // Prüfung der fertigen Linie mit den Abtastpunkten der Bauregeln.
      const chain = [start, ...supports.map((s): Vec3 => ({ x: s.x, y: s.cableY, z: s.z })), end];
      let clear = true;
      for (let i = 1; i < chain.length && clear; i++) {
        const p = chain[i - 1];
        const q = chain[i];
        if (p && q && (cableViolation(terrain, p, q, spec.clearance, relief) !== null || cableTooHigh(terrain, p, q, maxHeight, relief))) {
          clear = false;
        }
      }
      if (clear) return supports;
    }
    return null;
  };
  const found = attempt(spec.maxSupportHeight, CABLE_MAX_DESCENT_SLOPE);
  if (found) return { supports: found };
  // Zu hoch oder zu steil: Seil ohne Gegenneigungsgrenze planen, die Stützen bleiben unter der Höchsthöhe.
  const relaxed = attempt(spec.maxSupportHeight, Infinity);
  if (relaxed) return { supports: relaxed };
  // Auch das geht nicht: das Seil schmiegt sich ans Gelände (dichte, niedrige Stützen).
  return { supports: hugTerrain(terrain, start, end, spec, relief) };
}

/**
 * Seil, das dem Gelände folgt: Stützen alle HUG_NODE_SPACING Meter in Mindesthöhe; wo das Seil zwischen zwei Stützen
 * das Gelände zu nah berührt, werden beide Stützen angehoben (höchstens bis zur Höchsthöhe).
 */
function hugTerrain(terrain: Terrain, start: Vec3, end: Vec3, spec: LiftLineSpec, relief: readonly ClearanceRelief[]): CableSupport[] {
  const length = Math.hypot(end.x - start.x, end.z - start.z);
  const n = Math.max(2, Math.ceil(length / HUG_NODE_SPACING));
  const nodes: Vec3[] = [];
  const ground: number[] = [];
  for (let k = 0; k <= n; k++) {
    const x = start.x + ((end.x - start.x) * k) / n;
    const z = start.z + ((end.z - start.z) * k) / n;
    const g = terrain.heightAt(x, z);
    ground.push(g);
    nodes.push(k === 0 ? start : k === n ? end : { x, z, y: g + spec.lineHeight });
  }
  for (let pass = 0; pass < 40; pass++) {
    let changed = false;
    for (let k = 1; k <= n; k++) {
      const p = nodes[k - 1];
      const q = nodes[k];
      if (!p || !q || cableViolation(terrain, p, q, spec.clearance + 0.5, relief) === null) continue;
      for (const i of [k - 1, k]) {
        const node = nodes[i];
        if (!node || i === 0 || i === n) continue;
        const ceiling = (ground[i] ?? 0) + spec.maxSupportHeight;
        if (node.y < ceiling) {
          nodes[i] = { ...node, y: Math.min(ceiling, node.y + 1) };
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  const supports: CableSupport[] = [];
  for (let k = 1; k < n; k++) {
    const node = nodes[k];
    if (node) supports.push({ x: node.x, z: node.z, cableY: node.y, height: node.y - (ground[k] ?? 0) });
  }
  return supports;
}

/**
 * Wählt Zwischenstützen für das Seil von `start` nach `end` (Optimierung über ein 10-m-Raster und Höhenstufen):
 * gerade Seilstücke von Stütze zu Stütze, überall mindestens `clearance` + `margin` über dem Gelände, Stützenabstand
 * höchstens SUPPORT_MAX_SPACING (bei Stützen über SUPPORT_TALL_HEIGHT höchstens SUPPORT_TALL_SPACING), Seil fällt
 * höchstens `maxDescent`. Wenige und niedrige Stützen sind günstiger. Null, wenn es keine Lösung gibt.
 */
function planSupports(
  terrain: Terrain,
  start: Vec3,
  end: Vec3,
  spec: LiftLineSpec,
  margin: number,
  maxHeight: number,
  maxDescent: number,
  relief: readonly ClearanceRelief[],
): CableSupport[] | null {
  const length = Math.hypot(end.x - start.x, end.z - start.z);
  const n = Math.max(1, Math.ceil(length / PLAN_NODE_SPACING));
  const ds = length / n;
  const ground: number[] = [];
  // Verlangte Luft und Höchsthöhe je Rasterpunkt (am Gebäude entlastet).
  const clearanceAt: number[] = [];
  const ceilingAt: number[] = [];
  for (let k = 0; k <= n; k++) {
    const x = start.x + ((end.x - start.x) * k) / n;
    const z = start.z + ((end.z - start.z) * k) / n;
    ground.push(terrain.heightAt(x, z));
    clearanceAt.push(requiredClearance(x, z, spec.clearance, relief));
    ceilingAt.push(inRelief(x, z, relief) ? Infinity : maxHeight);
  }
  const startHeight = start.y - (ground[0] ?? 0);
  const endHeight = end.y - (ground[n] ?? 0);
  const levels: number[] = [];
  const top = Math.max(spec.lineHeight, maxHeight);
  for (let i = 0; i < PLAN_LEVELS; i++) levels.push(spec.lineHeight + ((top - spec.lineHeight) * i) / (PLAN_LEVELS - 1));
  const H = levels.length;
  const best = new Float64Array((n + 1) * H).fill(Infinity);
  const prevNode = new Int32Array((n + 1) * H).fill(-1);
  best[0] = 0;
  const yOf = (k: number, level: number): number => (k === 0 ? start.y : k === n ? end.y : (ground[k] ?? 0) + (levels[level] ?? 0));
  for (let k = 0; k < n; k++) {
    const levelsHere = k === 0 ? 1 : H;
    for (let li = 0; li < levelsHere; li++) {
      const base = best[k * H + li] ?? Infinity;
      if (!Number.isFinite(base)) continue;
      const yi = yOf(k, li);
      const hi = k === 0 ? startHeight : (levels[li] ?? spec.lineHeight);
      let need = -Infinity;
      // Obergrenze: das Seil hängt auch zwischen den Stützen nirgends höher als maxHeight über dem Gelände (1 m Luft).
      let cap = Infinity;
      for (let j = k + 1; j <= n; j++) {
        const run = (j - k) * ds;
        if (run > SUPPORT_MAX_SPACING + 1e-9) break;
        if (j > k + 1) {
          const m = j - 1;
          need = Math.max(need, ((ground[m] ?? 0) + (clearanceAt[m] ?? spec.clearance) + margin - yi) / ((m - k) * ds));
          cap = Math.min(cap, ((ground[m] ?? 0) + (ceilingAt[m] ?? maxHeight) - 1 - yi) / ((m - k) * ds));
        }
        if (need > cap + 1e-9) break;
        const targets = j === n ? 1 : H;
        for (let lj = 0; lj < targets; lj++) {
          const hj = j === n ? endHeight : (levels[lj] ?? spec.lineHeight);
          const slope = (yOf(j, lj) - yi) / run;
          if (slope < need - 1e-9 || slope > cap + 1e-9 || slope < -maxDescent) continue;
          if (run > SUPPORT_TALL_SPACING + 1e-9 && (hi > SUPPORT_TALL_HEIGHT || hj > SUPPORT_TALL_HEIGHT)) continue;
          // Kosten: jede Stütze etwas, hohe Stützen nach Zuschlag (1 Einheit ≈ 1 m Stützenhöhe über 15 m).
          const cost = base + (j === n ? 0 : 0.5 + Math.max(0, hj - SUPPORT_SURCHARGE_FROM));
          const index = j * H + lj;
          if (cost < (best[index] ?? Infinity) - 1e-9) {
            best[index] = cost;
            prevNode[index] = k * H + li;
          }
        }
      }
    }
  }
  const endIndex = n * H;
  if (!Number.isFinite(best[endIndex] ?? Infinity)) return null;
  const supports: CableSupport[] = [];
  let index = prevNode[endIndex] ?? -1;
  while (index > 0) {
    const k = Math.floor(index / H);
    const li = index % H;
    if (k === 0) break;
    const x = start.x + ((end.x - start.x) * k) / n;
    const z = start.z + ((end.z - start.z) * k) / n;
    supports.push({ x, z, cableY: yOf(k, li), height: levels[li] ?? spec.lineHeight });
    index = prevNode[index] ?? -1;
  }
  return supports.reverse();
}
