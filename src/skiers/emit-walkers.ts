// Schritt 6 der Gäste-Ansicht: Fußgänger als Strom auf ihren Wegen.
import { pointAlongPolyline } from '../core/geometry';
import { hashUnit } from '../core/hash';
import { flowLateral, skillFromShares, skillsOrDefault, walkAlong } from './display-flow';
import type { EmitContext } from './emit-context';
import type { FlowState } from './flow-state';

/** Seitlicher Spielraum (m) der Fußgänger-Figuren neben der Mittellinie ihres Weges. */
const WALK_LANE_WIDTH = 3;

export function emitWalkers(ec: EmitContext, flows: FlowState): void {
  const { put, terrain, displayTime } = ec;
  for (const flow of flows.walkFlows.values()) {
    if (flow.shown <= 0 || flow.length <= 0) continue;
    const skills = skillsOrDefault(flow.skills);
    for (let k = 0; k < flow.shown; k++) {
      const key = `${flow.route.key}#${k}`;
      const along = walkAlong(key, displayTime, flow.length);
      const { point, direction } = pointAlongPolyline(flow.route.points, along);
      const offset = flowLateral(key, along) * WALK_LANE_WIDTH;
      const x = point.x - direction.z * offset;
      const z = point.z + direction.x * offset;
      put(x, terrain.heightAt(x, z), z, Math.atan2(direction.x, direction.z), skillFromShares(hashUnit(key, 'skill'), skills));
    }
  }
}
