// Schritt 3c der Gäste-Ansicht: Einsteigen. Je Tal- bzw. Mittelstation die Gruppe für das nächste
// Fahrzeug an der Einstiegslinie. Sie zeigt genau die Plätze, die `emitRiders` in diesem Fahrzeug (gleicher Umlauf `lap`) ab
// der Einstiegslinie sitzend zeigt.
import { carrierPosition, nextBoarding } from '../core/carrier-motion';
import { hashUnit } from '../core/hash';
import { SEATS_PER_CARRIER, toWorld, toWorldDir } from '../core/station-layout';
import { boardingGroupPose, boardingPhase, GONDOLA_ENTER_START, seatSide } from './boarding-flow';
import { seatOccupied, skillFromShares } from './display-flow';
import type { EmitContext } from './emit-context';
import type { FlowState } from './flow-state';
import { VISIBLE_FRACTION } from './lift-flow';

export function emitBoarding(ec: EmitContext, flows: FlowState): void {
  const { put, state, terrain, displayTime } = ec;
  for (const lift of state.lifts) {
    const flow = flows.liftFlows.get(lift.id);
    if (!flow || flow.fraction <= VISIBLE_FRACTION) continue;
    const seats = SEATS_PER_CARRIER[lift.type];
    for (const station of flow.boarding) {
      const middle = station.which === 'middle';
      // An der Mittelstation steigt nur ein, wer dort ansteht.
      if (middle && !((flows.queueFlows.get(`${lift.id}:middle`)?.shown ?? 0) > 0)) continue;
      const next = nextBoarding(displayTime, lift.speed, flow.layout, flow.length, station.loadLine);
      if (!next) continue;
      const tau = boardingPhase(next.wait, next.interval);
      const seatKey = middle ? `${lift.id}:middle` : lift.id;
      let members = 0;
      for (let seat = 0; seat < seats; seat++) if (seatOccupied(seatKey, next.index, next.lap, seat, flow.fraction)) members++;
      if (members === 0) continue;
      const cabinAlong =
        lift.type === 'gondola' && tau >= GONDOLA_ENTER_START
          ? carrierPosition(displayTime, lift.speed, flow.layout, flow.length, next.index).along - station.centerAlong
          : station.loadAlong;
      let rank = 0;
      for (let seat = 0; seat < seats; seat++) {
        if (!seatOccupied(seatKey, next.index, next.lap, seat, flow.fraction)) continue;
        const pose = boardingGroupPose(
          lift.type,
          tau,
          rank,
          members,
          seatSide(lift.type, seat),
          { side: station.waitSide, along: station.waitAlong },
          station.loadAlong,
          cabinAlong,
        );
        rank++;
        const at = toWorld(station.frame, pose.side, pose.along);
        const dir = toWorldDir(station.frame, pose.headingSide, pose.headingAlong);
        const y = lift.type === 'drag' ? terrain.heightAt(at.x, at.z) : station.deckY + (station.boardY - station.deckY) * pose.arrived;
        // Gleiches Können wie derselbe Platz im Sessel (Schritt 4), damit beim Einsteigen keine Farbe wechselt.
        const skill = skillFromShares(hashUnit(`${seatKey}:${next.index}:${next.lap}`, `skill${seat}`), flow.skills);
        put(at.x, y, at.z, Math.atan2(dir.x, dir.z), skill);
      }
    }
  }
}
