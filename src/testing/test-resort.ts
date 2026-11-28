// Test-Hilfe: ein Resort aus mehreren Liften, Pisten, Hütten und Parkplatz auf dem Berg
// (generateTerrain, fester Seed), ausschließlich über Kommandos gebaut. Nur für Tests.
// Kandidaten werden per Vorschau (quote) geprüft; was nicht baubar ist, wird übersprungen.
//
// Abhängigkeiten: diese Datei zieht die Module resort, skiers und economy sowie terrain (generateTerrain) herein,
// liegt deshalb in src/testing/ (Schicht „testing“ im Architekturtest). Die Start-Hotels (`ensureHotels`)
// legt sie bewusst NICHT an und baut auch keinen Umstieg; das zweite Szenario in
// `src/skiers/fingerprint.test.ts` ergänzt beides selbst, damit die Erwartungen der übrigen Tests gleich bleiben.
import type { Game } from '../core/game';
import type { GameDifficulty } from '../core/difficulty';
import type { LiftType, Vec2 } from '../core/state';
import type { Terrain } from '../core/terrain';
import { createInitialState } from '../core/initial-state';
import { pisteInGarageRange } from '../core/garage';
import { startGame } from '../app/sim-setup';
import { testMountain } from './mountain';

/** Fester Seed des Testbergs. */
export const TEST_SEED = 4242;

export interface TestResort {
  game: Game;
  terrain: Terrain;
  built: { lifts: number; pistes: number; huts: number; parkingUpgrades: number };
}

/** Liftplan: Lifttyp, x, Höhe der Talstation (z), Höhe der Bergstation (z), Mittelstation (z, nur Gondel). */
const LIFT_PLAN: ReadonlyArray<{ type: LiftType; x: number; bz: number; tz: number; mz?: number }> = [
  { type: 'chair4', x: -500, bz: 1000, tz: 300 },
  { type: 'chair6', x: -250, bz: 1050, tz: 200 },
  { type: 'chair8', x: 0, bz: 1050, tz: 150 },
  { type: 'gondola', x: 250, bz: 1050, tz: 0, mz: 500 },
  // Schlepplift bei x = 400: bei x = 500 ist die Trasse auf dem Berg inzwischen (Steilstufen) steiler als 80 %.
  { type: 'drag', x: 400, bz: 1000, tz: 500 },
];

/** Spiel auf dem Berg ohne Bauten (Wirtschaft, Gäste, Resort angemeldet), ohne Start-Hotels. */
export function createTestGame(balance = 50_000_000): { game: Game; terrain: Terrain } {
  const state = createInitialState(TEST_SEED, { balance, ticketPrice: 40 });
  return startGame(state, { hotels: false });
}

/**
 * Wie `createTestGame`, aber auf einer frischen Ansicht des je Testdatei einmal erzeugten Bergs (`testing/mountain.ts`):
 * spart die Bergerzeugung (rund 0,6 s). Gelände und Änderungsschicht gehören dem Spiel allein; Ergebnis bitgleich.
 * Tests zu Determinismus, Speichern/Laden und Fingerabdruck nehmen `createTestGame` (frisch erzeugt).
 */
export function createSharedTestGame(balance = 50_000_000): { game: Game; terrain: Terrain } {
  const state = createInitialState(TEST_SEED, { balance, ticketPrice: 40 });
  return startGame(state, { hotels: false, terrain: testMountain(TEST_SEED) });
}

/** Linienzug von oben nach unten neben dem Lift, mit seitlichem Versatz und leichtem Schlängeln. */
function pisteLine(x: number, tz: number, bz: number, offset: number, sway: number): Vec2[] {
  const pts: Vec2[] = [];
  const steps = Math.max(2, Math.round((bz - tz) / 150));
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    pts.push({ x: x + offset + sway * Math.sin(f * Math.PI * 2), z: tz + (bz - tz) * f });
  }
  return pts;
}

/** Baut das Resort (Startgeld, Parkplatz-Ausbauten, höchstens so viele Lifte). Der Aufrufer prüft `built`. `sharedMountain`: Berg aus dem Zwischenspeicher (siehe `createSharedTestGame`). */
export function buildTestResort(options: { balance?: number; parkingUpgrades?: number; maxLifts?: number; maxHuts?: number; difficulty?: GameDifficulty; loan?: number; sharedMountain?: boolean } = {}): TestResort {
  const { balance = 50_000_000, parkingUpgrades = 10, maxLifts = LIFT_PLAN.length, maxHuts = 3, difficulty, loan = 0, sharedMountain = false } = options;
  const { game, terrain } = sharedMountain ? createSharedTestGame(balance) : createTestGame(balance);
  if (difficulty) game.state.difficulty = difficulty;
  if (loan > 0 && !game.execute({ type: 'borrow', amount: loan }).ok) throw new Error('Kredit nicht möglich');
  const built = { lifts: 0, pistes: 0, huts: 0, parkingUpgrades: 0 };
  const parking = game.state.parking;
  if (!parking) throw new Error('Parkplatz fehlt');
  for (let i = 0; i < parkingUpgrades; i++) if (game.execute({ type: 'upgradeParking' }).ok) built.parkingUpgrades++;
  const pisteOffsets = [60, -60, 110, -110, 160, -160];
  const pisteSways = [0, 25, -25, 50, -50, 90, -90];
  for (const plan of LIFT_PLAN) {
    if (built.lifts >= maxLifts) break;
    const bottom = { x: plan.x, z: plan.bz };
    const top = { x: plan.x, z: plan.tz };
    const cmd = { type: 'buildLift' as const, liftType: plan.type, bottom, top, ...(plan.mz !== undefined ? { middle: { x: plan.x, z: plan.mz } } : {}) };
    if (!game.execute(cmd).ok) continue;
    built.lifts++;
    // bis zu drei Pisten je Lift: erste passende Kombination aus Versatz und Schlängeln
    let n = 0;
    for (const offset of pisteOffsets) {
      if (n >= 3) break;
      for (const sway of pisteSways) {
        const points = pisteLine(plan.x, plan.tz, plan.bz - 10, offset, sway);
        if (game.execute({ type: 'buildPiste', points }).ok) {
          n++;
          built.pistes++;
          break;
        }
      }
    }
  }
  // Hütten an Pisten (erste baubare Stelle je Kandidat)
  for (const piste of game.state.pistes) {
    if (built.huts >= maxHuts) break;
    const p = piste.points[Math.floor(piste.points.length / 2)];
    if (!p) continue;
    for (const dx of [40, -40, 55, -55]) {
      if (game.execute({ type: 'buildHut', position: { x: p.x + dx, z: p.z } }).ok) {
        built.huts++;
        break;
      }
    }
  }
  return { game, terrain, built };
}

/** Baut eine Garage an der ersten baubaren Stelle im Umkreis des Parkplatzes und kauft `cats` Raupen. Gibt die Id zurück. */
export function buildTestGarage(game: Game, cats = 0): string {
  const parking = game.state.parking;
  if (!parking) throw new Error('Parkplatz fehlt');
  // Stelle suchen, an der mit einer Raupe möglichst viele Pisten im Arbeitsradius liegen (näher am Parkplatz bei Gleichstand).
  let best: { position: { x: number; z: number }; covered: number } | null = null;
  for (let r = 150; r <= 1400; r += 50) {
    for (let a = 0; a < 24; a++) {
      const position = { x: parking.position.x + Math.cos((a * Math.PI) / 12) * r, z: parking.position.z + Math.sin((a * Math.PI) / 12) * r };
      if (!game.quote({ type: 'buildGarage', position }).ok) continue;
      const covered = game.state.pistes.filter((piste) => pisteInGarageRange(piste, { position, cats: 1 })).length;
      if (!best || covered > best.covered) best = { position, covered };
    }
  }
  const result = best ? game.execute({ type: 'buildGarage', position: best.position }) : null;
  const garageId = result?.ok ? result.id : undefined;
  if (!garageId) throw new Error('keine Stelle für die Garage');
  for (let i = 0; i < cats; i++) if (!game.execute({ type: 'buyCat', garageId }).ok) throw new Error('Raupenkauf fehlgeschlagen');
  return garageId;
}
