// Schritt 4 der Gäste-Ansicht: Fahrende in den Sesseln (sitzende Figur, Ursprung am Sitzpunkt) bzw. am Bügel
// (stehend; Gondel: in der geschlossenen Kabine, nicht gezeigt). Inzwischen erst ab der Einstiegslinie (vorher steht die Gruppe
// aus `emitBoarding` dort).
import { carrierPosition } from '../core/carrier-motion';
import { LIFT_LINE_SPECS, riderPoint } from '../core/geometry';
import { hashUnit } from '../core/hash';
import { LOAD_ALONG, SEAT_WIDTH, SEATS_PER_CARRIER } from '../core/station-layout';
import { seatOccupied, skillFromShares } from './display-flow';
import type { EmitContext } from './emit-context';
import type { FlowState } from './flow-state';
import { isChair, VISIBLE_FRACTION } from './lift-flow';

/** Kleinste Pfadlänge (m) als Nenner bei der Fahrerposition. */
const MIN_PATH_LENGTH = 1e-6;

export function emitRiders(ec: EmitContext, flows: FlowState): void {
  const { put, state, displayTime, playerSeat } = ec;
  for (const lift of state.lifts) {
    const flow = flows.liftFlows.get(lift.id);
    if (!flow || lift.type === 'gondola' || flow.fraction <= VISIBLE_FRACTION) continue;
    const seats = SEATS_PER_CARRIER[lift.type];
    const loadAlong = LOAD_ALONG[lift.type];
    for (let c = 0; c < flow.layout.count; c++) {
      const carrier = carrierPosition(displayTime, lift.speed, flow.layout, flow.length, c);
      // Ab der Ausstiegslinie der Bergstation sind die Fahrenden ausgestiegen (`emitExit` zeigt sie dort).
      if (!carrier.goingUp || carrier.turning || carrier.along < loadAlong || carrier.along >= flow.exit.line) continue;
      const seated = isChair(lift.type);
      let p: { x: number; y: number; z: number } | null = null;
      for (let seat = 0; seat < seats; seat++) {
        if (playerSeat && playerSeat.liftId === lift.id && playerSeat.carrier === c && playerSeat.seat === seat) continue;
        if (!seatOccupied(lift.id, c, carrier.lap, seat, flow.fraction)) continue;
        if (!p) p = riderPoint(flow.path, carrier.along / Math.max(MIN_PATH_LENGTH, flow.path.length));
        const side = flow.cableOffset + (seat - (seats - 1) / 2) * SEAT_WIDTH;
        const skill = skillFromShares(hashUnit(`${lift.id}:${c}:${carrier.lap}`, `skill${seat}`), flow.skills);
        // Seilanker: der Strang (nicht der Platz) über dem Sitzpunkt; Fahrzeug und Gäste wachsen um denselben Punkt.
        const anchor = seated ? { x: p.x + flow.rightX * flow.cableOffset, y: p.y + LIFT_LINE_SPECS[lift.type].riderOffset, z: p.z + flow.rightZ * flow.cableOffset } : undefined;
        put(p.x + flow.rightX * side, p.y, p.z + flow.rightZ * side, flow.heading, skill, seated, anchor);
      }
    }
  }
}
