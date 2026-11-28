// Schritt 3b der Gäste-Ansicht: Schlangen als Statisten auf den Plätzen der Anstell-Zone
// (verdichtet, Wartende ohne eigene Figur).
import { queuePointAt, queueSlot, queueStairHeight, SEATS_PER_CARRIER, toWorld, toWorldDir } from '../core/station-layout';
import { hashUnit } from '../core/hash';
import { skillFromShares, skillsOrDefault } from './display-flow';
import type { EmitContext } from './emit-context';
import type { FlowState } from './flow-state';
import { displayedQueueCount, overflowSlot, queueFigureSlot, queueTicketBase } from './queue-flow';

export function emitQueues(ec: EmitContext, flows: FlowState): void {
  const { put, terrain } = ec;
  for (const [entryId, flow] of flows.queueFlows) {
    if (flow.shown <= 0) continue;
    const { lift, path, frame: origin } = flow;
    const seats = SEATS_PER_CARRIER[lift.type];
    const { zone, overflow } = displayedQueueCount(flow.shown, flow.slots, seats);
    const skills = skillsOrDefault(flow.skills);
    const ticketBase = queueTicketBase(flow.shift);
    for (let j = 0; j < zone; j++) {
      const ticket = ticketBase + j;
      const pose = queueSlot(path, queueFigureSlot(ticket, flow.shift, zone));
      const at = toWorld(origin, pose.side, pose.along);
      const dir = toWorldDir(origin, pose.headingSide, pose.headingAlong);
      // Gassen und Gehweg auf dem Gelände, Treppe, Podeste und Deck ab dem Treppenfuß wie das Modell (lift-stations.ts).
      const y = pose.rise > 0 ? queueStairHeight(pose.rise, flow.stairFootY, flow.deckY) : terrain.heightAt(at.x, at.z);
      const skill = skillFromShares(hashUnit(`${entryId}:q#${ticket}`, 'skill'), skills);
      put(at.x, y, at.z, Math.atan2(dir.x, dir.z), skill);
    }
    if (overflow > 0) {
      // Überlauf-Traube hinter dem Zoneneingang, die Figuren schauen zum Eingang.
      const entry = queuePointAt(path, 0);
      const dir = toWorldDir(origin, entry.headingSide, entry.headingAlong);
      for (let i = 0; i < overflow; i++) {
        const slot = overflowSlot(i, entry);
        const at = toWorld(origin, slot.side, slot.along);
        const skill = skillFromShares(hashUnit(`${entryId}:o#${i}`, 'skill'), skills);
        put(at.x, terrain.heightAt(at.x, at.z), at.z, Math.atan2(dir.x, dir.z), skill);
      }
    }
  }
}
