// Schritt 5 der Gäste-Ansicht: Abfahrende als Strom auf jeder Piste.
import { pointAlongPolyline, polylineLength } from '../core/geometry';
import { hashUnit } from '../core/hash';
import { flowAlong, flowLateral, skillFromShares, skillsOrDefault } from './display-flow';
import type { EmitContext } from './emit-context';
import type { FlowState } from './flow-state';

/** Seitlicher Spielraum der Strom-Figuren auf der Piste (Anteil der Breite, wie in der Simulation). */
const FLOW_LANE_SHARE = 0.4;

export function emitPistes(ec: EmitContext, flows: FlowState): void {
  const { put, state, terrain, displayTime } = ec;
  for (const piste of state.pistes) {
    const flow = flows.pisteFlows.get(piste.id);
    if (!flow || flow.shown <= 0 || piste.points.length < 2) continue;
    const length = polylineLength(piste.points);
    const skills = skillsOrDefault(flow.skills);
    for (let k = 0; k < flow.shown; k++) {
      const key = `${piste.id}#${k}`;
      const along = flowAlong(key, displayTime, length);
      const { point, direction } = pointAlongPolyline(piste.points, along);
      const offset = flowLateral(key, along) * piste.width * FLOW_LANE_SHARE;
      const x = point.x - direction.z * offset;
      const z = point.z + direction.x * offset;
      put(x, terrain.heightAt(x, z), z, Math.atan2(direction.x, direction.z), skillFromShares(hashUnit(key, 'skill'), skills));
    }
  }
}
