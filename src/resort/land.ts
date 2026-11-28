// Landkauf (Kartenerweiterung): Preis eines Blocks nach Lage, Handler des Kommandos `buyLand` und die Prüfung
// „liegt das Bauvorhaben auf eigenem Land“ für die Bauregeln. Reine Simulation, kein Three.js, kein DOM.
import type { Quote } from '../core/commands';
import type { CommandHandler } from '../core/game';
import {
  addBlock,
  blockBounds,
  blockId,
  evaluateLandPurchase,
  LAND_BLOCK_SIZE,
  parseBlockId,
  type LandState,
} from '../core/land';
import type { Terrain } from '../core/terrain';

/**
 * Preis eines Blocks (Euro): Grundpreis 60.000 € × (1 + 1,2 × Flachanteil + 1,0 × Höhenlage − 1,5 × Felsanteil), auf 5.000 € gerundet
 * und auf 50.000 bis 150.000 € begrenzt. Gemessen an acht Seeds liegen die Blöcke zwischen 90.000 € und 130.000 € (ganz flache Talblöcke
 * 130.000 €, die übrigen meist 90.000 bis 115.000 €).
 * - Flachanteil: Anteil der Messpunkte (10 × 10 je Block) mit höchstens 30 % Gefälle: Flaches Land lässt sich besser bebauen.
 * - Höhenlage: mittlere Höhe des Blocks, 0 am tiefsten und 1 am höchsten Punkt der Karte (hohe Lagen sind begehrt).
 * - Felsanteil: Anteil der Messpunkte, die Fels sind (Zone Hochalpin): nutzloses Land ist billiger. Fels gibt es nur im
 *   Felsstreifen ganz oben, also höchstens in den oberen Blöcken.
 * Gemessen wird an der Basis aus dem Seed (ohne Änderungsschicht): Terraforming verändert den Preis nicht.
 */
export const LAND_BASE_PRICE = 60_000;
export const LAND_FLAT_BONUS = 1.2;
export const LAND_ALTITUDE_BONUS = 1.0;
export const LAND_ROCK_DISCOUNT = 1.5;
export const LAND_MIN_PRICE = 50_000;
export const LAND_MAX_PRICE = 150_000;
const PRICE_STEP = 5_000;
/** Messpunkte je Achse und Block, Abstand der Differenzenquotienten für das Gefälle (m) und Grenze für „flach“. */
const SAMPLES_PER_AXIS = 10;
const SLOPE_PROBE = 25;
const FLAT_SLOPE = 0.3;

/** Rechnet den Preis aus den drei Maßzahlen (0 bis 1); getrennt, damit sich die Formel ohne Gelände prüfen lässt. */
export function landPriceFor(flat: number, altitude: number, rock: number): number {
  const raw = LAND_BASE_PRICE * (1 + LAND_FLAT_BONUS * flat + LAND_ALTITUDE_BONUS * altitude - LAND_ROCK_DISCOUNT * rock);
  const rounded = Math.round(raw / PRICE_STEP) * PRICE_STEP;
  return Math.min(LAND_MAX_PRICE, Math.max(LAND_MIN_PRICE, rounded));
}

/** Maßzahlen eines Blocks aus der Basis des Geländes. */
export function landMetrics(terrain: Terrain, cx: number, rz: number): { flat: number; altitude: number; rock: number } {
  const bounds = blockBounds(cx, rz);
  const cell = LAND_BLOCK_SIZE / SAMPLES_PER_AXIS;
  const span = Math.max(1, terrain.maxHeight - terrain.minHeight);
  let flat = 0;
  let rock = 0;
  let height = 0;
  let count = 0;
  for (let j = 0; j < SAMPLES_PER_AXIS; j++) {
    for (let i = 0; i < SAMPLES_PER_AXIS; i++) {
      const x = bounds.x0 + (i + 0.5) * cell;
      const z = bounds.z0 + (j + 0.5) * cell;
      const h = terrain.baseHeightAt(x, z);
      const gx = (terrain.baseHeightAt(x + SLOPE_PROBE, z) - terrain.baseHeightAt(x - SLOPE_PROBE, z)) / (2 * SLOPE_PROBE);
      const gz = (terrain.baseHeightAt(x, z + SLOPE_PROBE) - terrain.baseHeightAt(x, z - SLOPE_PROBE)) / (2 * SLOPE_PROBE);
      if (Math.hypot(gx, gz) <= FLAT_SLOPE) flat++;
      if (terrain.zoneAt(x, z) === 'highAlpine') rock++;
      height += h;
      count++;
    }
  }
  return { flat: flat / count, altitude: Math.min(1, Math.max(0, (height / count - terrain.minHeight) / span)), rock: rock / count };
}

const priceCache = new WeakMap<Terrain, Map<string, number>>();

/** Preis des Blocks; je Gelände einmal gerechnet und gemerkt (die Vorschau fragt ihn bei jeder Mausbewegung). */
export function landPrice(terrain: Terrain, cx: number, rz: number): number {
  let prices = priceCache.get(terrain);
  if (!prices) {
    prices = new Map();
    priceCache.set(terrain, prices);
  }
  const id = blockId(cx, rz);
  let price = prices.get(id);
  if (price === undefined) {
    const m = landMetrics(terrain, cx, rz);
    price = landPriceFor(m.flat, m.altitude, m.rock);
    prices.set(id, price);
  }
  return price;
}

/** Prüfung für `buyLand`: gültiger Block, noch nicht im Besitz, grenzt an eigenes Land; Kosten = Preis. */
export function evaluateBuyLand(terrain: Terrain, land: LandState | undefined, id: string): Quote {
  const block = parseBlockId(id);
  if (!block) return { ok: false, cost: 0, reason: 'Unbekannter Landblock' };
  const check = evaluateLandPurchase(land, block.cx, block.rz);
  if (!check.ok) return { ok: false, cost: 0, reason: check.reason };
  return { ok: true, cost: landPrice(terrain, block.cx, block.rz) };
}

export const buyLandHandler: CommandHandler<'buyLand'> = {
  type: 'buyLand',
  quote: (ctx, command) => evaluateBuyLand(ctx.terrain, ctx.state.land, command.blockId),
  apply: (ctx, command, quote) => {
    const block = parseBlockId(command.blockId);
    if (!block) return undefined;
    addBlock(ctx.state.land, block.cx, block.rz);
    ctx.events.emit({ type: 'landBought', blockId: command.blockId, cost: quote.cost });
    return undefined;
  },
};
