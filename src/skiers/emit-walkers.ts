// Schritt 6 der Gäste-Ansicht: Fußgänger als Strom auf ihren Wegen.
// W1L-f: feste Werte je Figur aus `FlowSeeds`, Figuren außerhalb der Punkt-Reichweite ohne Höhenabfrage.
import { FLOW_WALK_SPEED, skillFromShares, skillsOrDefault } from './display-flow';
import type { EmitContext } from './emit-context';
import type { FlowState } from './flow-state';
import { polylineTable, seedAlong, seedLateral, tablePoint, type PointOut } from './flow-seeds';

/** Seitlicher Spielraum (m) der Fußgänger-Figuren neben der Mittellinie ihres Weges. */
const WALK_LANE_WIDTH = 3;

/** Länge (m) des Wegstücks vor der Hüttentür, auf dem die Figuren auf die Veranda steigen. */
const DOOR_CLIMB = 4;

/** Weicher Übergang 0 bis 1 (außerhalb begrenzt). */
function smooth(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
}

const out: PointOut = { x: 0, z: 0, dirX: 0, dirZ: 1 };

export function emitWalkers(ec: EmitContext, flows: FlowState): void {
  const { put, terrain, displayTime, near, seeds } = ec;
  for (const flow of flows.walkFlows.values()) {
    if (flow.shown <= 0 || flow.length <= 0) continue;
    const skills = skillsOrDefault(flow.skills);
    const table = polylineTable(flow.route.points);
    const walkSeeds = seeds.get(flow.route.key, flow.shown);
    // Weg zu einer Hüttentür: auf den letzten Metern steigen die Figuren auf den Boden der Veranda und gehen in der Lücke.
    const floor = flow.route.floor;
    const floorY = floor ? terrain.heightAt(floor.at.x, floor.at.z) + floor.rise : 0;
    for (let k = 0; k < flow.shown; k++) {
      const seed = walkSeeds[k];
      if (!seed) continue;
      const along = seedAlong(seed, displayTime, flow.length, FLOW_WALK_SPEED);
      const { x: px, z: pz, dirX, dirZ } = tablePoint(table, along, out);
      const climb = floor ? smooth((along - (flow.length - DOOR_CLIMB)) / DOOR_CLIMB) : 0;
      const offset = seedLateral(seed, along) * WALK_LANE_WIDTH * (1 - climb);
      const x = px - dirZ * offset;
      const z = pz + dirX * offset;
      if (!near(x, z)) continue;
      const ground = terrain.heightAt(x, z);
      put(x, climb > 0 ? ground + (floorY - ground) * climb : ground, z, Math.atan2(dirX, dirZ), skillFromShares(seed.skill, skills));
    }
  }
}
