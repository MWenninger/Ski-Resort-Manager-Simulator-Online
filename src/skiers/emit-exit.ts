// Schritt 3d der Gäste-Ansicht: Ausstieg. Fahrzeuge, die in den letzten Sekunden die Ausstiegslinie der
// Bergstation erreicht haben, lassen ihre Fahrenden (dieselben Plätze, dasselbe Können wie in `emitRiders`) aussteigen und über
// die Rampe gleiten. Gondelgäste werden dort erst sichtbar.
import { hashUnit } from '../core/hash';
import { queueHeight, SEATS_PER_CARRIER, toWorld, toWorldDir } from '../core/station-layout';
import { seatOccupied, skillFromShares } from './display-flow';
import type { EmitContext } from './emit-context';
import { exitFigurePose, exitPhase, exitState } from './exit-flow';
import type { FlowState } from './flow-state';
import { VISIBLE_FRACTION } from './lift-flow';

export function emitExit(ec: EmitContext, flows: FlowState): void {
  const { put, state, terrain, displayTime } = ec;
  for (const lift of state.lifts) {
    const flow = flows.liftFlows.get(lift.id);
    if (!flow || flow.fraction <= VISIBLE_FRACTION) continue;
    const seats = SEATS_PER_CARRIER[lift.type];
    for (let c = 0; c < flow.layout.count; c++) {
      const out = exitState(displayTime, lift.speed, flow.layout, c, flow.exit.line);
      if (!out) continue;
      const tau = exitPhase(out.elapsed);
      let rank = 0;
      // Von rechts nach links (höchster Platz zuerst), damit sich die Spuren nicht kreuzen.
      for (let seat = seats - 1; seat >= 0; seat--) {
        if (!seatOccupied(lift.id, c, out.lap, seat, flow.fraction)) continue;
        const pose = exitFigurePose(lift.type, tau, rank, seat);
        rank++;
        const at = toWorld(flow.exit.frame, pose.side, pose.along);
        const dir = toWorldDir(flow.exit.frame, pose.headingSide, pose.headingAlong);
        const ground = terrain.heightAt(at.x, at.z);
        const y = queueHeight(pose.rise, ground, flow.exit.deckY);
        const skill = skillFromShares(hashUnit(`${lift.id}:${c}:${out.lap}`, `skill${seat}`), flow.skills);
        put(at.x, y, at.z, Math.atan2(dir.x, dir.z), skill);
      }
    }
  }
}
