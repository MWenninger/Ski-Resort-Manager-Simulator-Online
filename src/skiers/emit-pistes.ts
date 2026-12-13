// Schritt 5 der Gäste-Ansicht: Abfahrende als Strom auf jeder Piste.
// W1L-f: feste Werte je Figur aus `FlowSeeds` (statt sechs Hashes je Bild), Punktsuche über `polylineTable`, und Figuren
// außerhalb der Punkt-Reichweite werden vor der Höhenabfrage übersprungen.
import { skillFromShares, skillsOrDefault, FLOW_SKI_SPEED } from './display-flow';
import type { EmitContext } from './emit-context';
import type { FlowState } from './flow-state';
import { polylineTable, seedAlong, seedLateral, tablePoint, type PointOut } from './flow-seeds';

/** Seitlicher Spielraum der Strom-Figuren auf der Piste (Anteil der Breite, wie in der Simulation). */
const FLOW_LANE_SHARE = 0.4;

const out: PointOut = { x: 0, z: 0, dirX: 0, dirZ: 1 };

export function emitPistes(ec: EmitContext, flows: FlowState): void {
  const { put, state, ground, displayTime, near, seeds } = ec;
  for (const piste of state.pistes) {
    const flow = flows.pisteFlows.get(piste.id);
    if (!flow || flow.shown <= 0 || piste.points.length < 2) continue;
    const table = polylineTable(piste.points);
    const skills = skillsOrDefault(flow.skills);
    const pisteSeeds = seeds.get(piste.id, flow.shown);
    for (let k = 0; k < flow.shown; k++) {
      const seed = pisteSeeds[k];
      if (!seed) continue;
      const along = seedAlong(seed, displayTime, table.length, FLOW_SKI_SPEED);
      const { x: px, z: pz, dirX, dirZ } = tablePoint(table, along, out);
      const offset = seedLateral(seed, along) * piste.width * FLOW_LANE_SHARE;
      const x = px - dirZ * offset;
      const z = pz + dirX * offset;
      if (!near(x, z)) continue;
      // Auf der gezeichneten Fläche, auf der auch das Pistenband liegt.
      put(x, ground(x, z), z, Math.atan2(dirX, dirZ), skillFromShares(seed.skill, skills));
    }
  }
}
