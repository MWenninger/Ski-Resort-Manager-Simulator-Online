// Schritt 5 der Gäste-Ansicht: Abfahrende als Strom auf jeder Piste.
// W1L-f: feste Werte je Figur aus `FlowSeeds` (statt sechs Hashes je Bild), Punktsuche über `polylineTable`, und Figuren
// außerhalb der Punkt-Reichweite werden vor der Höhenabfrage übersprungen.
import { skillFromShares, skillsOrDefault, FLOW_SKI_SPEED } from './display-flow';
import type { EmitContext } from './emit-context';
import type { FlowState } from './flow-state';
import { polylineTable, seedAlong, seedLateral, tablePoint, type PointOut } from './flow-seeds';
import { carveWeight, createSwingPose, guestSpeed, swingHeading, swingPose, LANE_WIDTH_SHARE } from './guest-swing';

/** Seitlicher Spielraum der Strom-Figuren auf der Piste (Anteil der Breite, wie in der Simulation). */
const FLOW_LANE_SHARE = LANE_WIDTH_SHARE;

const out: PointOut = { x: 0, z: 0, dirX: 0, dirZ: 1 };
const pose = createSwingPose();

export function emitPistes(ec: EmitContext, flows: FlowState): void {
  const { put, state, ground, displayTime, near, seeds } = ec;
  const swing = ec.swing && ec.swing.active ? ec.swing : null;
  for (let pisteIndex = 0; pisteIndex < state.pistes.length; pisteIndex++) {
    const piste = state.pistes[pisteIndex]!;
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
      const skill = skillFromShares(seed.skill, skills);
      // Nah an der Kamera: kurze Schwünge um die Linie mit passender Richtung und Kurvenlage; die nächsten Gäste bekommen Spur und Staub.
      const distanceSquared = swing ? swing.distanceSquaredTo(x, z) : Infinity;
      const weight = swing ? carveWeight(distanceSquared) : 0;
      if (swing && weight > 0) {
        const speed = guestSpeed(seed, swing.rate);
        swingPose(seed, along, piste.width, weight, speed, pose);
        const sx = px - dirZ * pose.offset;
        const sz = pz + dirX * pose.offset;
        const sy = ground(sx, sz);
        const heading = swingHeading(dirX, dirZ, pose.slope);
        put(sx, sy, sz, heading, skill, false, undefined, pose.lean);
        const slot = swing.claim(swing.distanceSquaredTo(sx, sz));
        if (slot) {
          slot.table = table;
          slot.seed = seed;
          slot.along = along;
          slot.width = piste.width;
          slot.speed = speed;
          slot.weight = weight;
          slot.x = sx;
          slot.y = sy;
          slot.z = sz;
          slot.dirX = dirX;
          slot.dirZ = dirZ;
          slot.heading = heading;
          slot.lean = pose.lean;
          slot.key = pisteIndex * 4096 + k;
        }
        continue;
      }
      // Auf der gezeichneten Fläche, auf der auch das Pistenband liegt.
      put(x, ground(x, z), z, Math.atan2(dirX, dirZ), skill);
    }
  }
}
