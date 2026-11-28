// Simulation der Gäste: Ankunft, Wahl von Lift und Piste, Schlange, Liftfahrt, Abfahrt, Abreise.
// Kein Three.js, kein DOM. Zufall nur über ctx.rng, Zeit nur über state.time.
// Ereignisbasiert: Gäste auf der Piste, im Lift und zu Fuß werden nicht in jeder Spielsekunde bewegt. Beim Start
// einer Bewegung stehen Startzeit und Ankunftszeit fest (`since`, `until`, siehe motion.ts); der Gast steht mit seiner
// Weckzeit (`Guest.wake`) in einer Ereignis-Warteschlange (event-queue.ts) und wird erst dann angesehen (Ankunft,
// Teilpisten-Grenze, Hütte, Abreise ...). Schlangen und Einstieg laufen weiter im Sekundentakt.
// Alles Modul-interne (Warteschlange, Schlangen, Fahrende je Lift, Netz) folgt jederzeit aus dem GameState und wird beim
// ersten Schritt, nach dem Nachtsprung und dann neu aufgebaut (`rebuildIndex`), wenn die Gästeliste ein neues Array ist
// oder ihre Länge anders ist, als die Simulation sie kennt. Tauscht ein anderes Modul innerhalb eines Schritts einen Gast
// gegen einen anderen aus (gleiche Länge, gleiches Array), merkt die Simulation das nicht; heute tut das kein Modul.
import type { SimContext, SimModule } from '../core/game';
import type { EventOf } from '../core/events';
import { isOpen } from '../core/day';
import type { Guest, Id, Piste } from '../core/state';
import { buildNetwork, networkHash, type Network } from './network';
import { baseLiftId, isDescentId, middleSectionId } from '../core/lift-ids';
import { pisteLoads } from './load';
import { totalLiftUtilization } from '../core/lift-usage';
import { progressAt } from './motion';

import { LOAD_INTERVAL, liftFullMoodLoss } from './guest-sim/tuning';
import { createData, type SimData } from './guest-sim/data';
import { walksTo } from './guest-sim/net-lookup';
import { materialize } from './guest-sim/paths';
import { rideSeconds } from './guest-sim/timing';
import { detach, longestWait } from './guest-sim/registry';
import { scheduleNext } from './guest-sim/schedule';
import { updateSatisfaction } from './guest-sim/mood';
import { endEating, leave, rerouteOrLeave } from './guest-sim/actions';
import { boardLifts, placeQueues } from './guest-sim/boarding';
import { spawnGuests } from './guest-sim/arrivals';
import { rebuildIndex, reconcile, removeGone } from './guest-sim/rebuild';
import { processEvents } from './guest-sim/wake';

// Re-Exporte der Fassade: nur, was außerhalb von sim.ts und guest-sim/ (index.ts, Tests) heute benutzt wird.
export { guestPosition } from './guest-sim/paths';
export { skiSpeed } from './guest-sim/timing';
export {
  CROWD_AVOIDANCE,
  crowdFactor,
  EXIT_SEARCH_WINDOW,
  expectedWait,
  LIFT_FULL_SATURATED,
  LIFT_FULL_THRESHOLD,
  liftFullMoodLoss,
  MAX_GUESTS,
  MIN_SKI_SPEED,
  MOOD_LIFT_FULL_LOSS,
  SKILL_WEIGHTS,
} from './guest-sim/tuning';

export function createSkiersSim(): SimModule {
  let cached: Network | null = null;
  let cachedHash: readonly [number, number] | null = null;
  let data: SimData | null = null;
  /** Pisten nach Id, neu aufgebaut mit dem Netz (gleiche Objekte wie im Zustand, Bearbeiten ändert sie nur an Ort und Stelle). */
  let pisteLookup: ReadonlyMap<Id, Piste> = new Map();
  /** Gästeliste und -zahl, wie die Simulation sie kennt; weicht der Zustand ab, wird neu aufgebaut. */
  let trackedGuests: Guest[] | null = null;
  let trackedCount = 0;
  let needsRebuild = true;
  /** Aus `state.loadSnapshot` abgeleitete Belegung (Zwischenspeicher nach Objekt). */
  let loadsFor: object | null = null;
  let loadsCache: ReadonlyMap<Id, number> = new Map();

  /** Netz, Arbeitsdaten und Verzeichnisse auf den Stand des Zustands bringen (bei Bedarf neu aufbauen). */
  const ensure = (ctx: SimContext): SimData => {
    const state = ctx.state;
    const hash = networkHash(state, ctx.terrain.revision);
    const oldNet = cached;
    let changed = false;
    if (!cached || !cachedHash || hash[0] !== cachedHash[0] || hash[1] !== cachedHash[1]) {
      cached = buildNetwork(state, ctx.terrain);
      pisteLookup = new Map(state.pistes.map((piste) => [piste.id, piste]));
      cachedHash = hash;
      changed = true;
    }
    if (!data) data = createData(cached);
    data.net = cached;
    data.pistes = pisteLookup;
    if (changed) data.slots.clear();
    if (needsRebuild || trackedGuests !== state.guests || trackedCount !== state.guests.length) {
      rebuildIndex(ctx, data);
      needsRebuild = false;
      trackedGuests = state.guests;
      trackedCount = state.guests.length;
      reconcile(ctx, data, oldNet);
    } else if (changed) reconcile(ctx, data, oldNet);
    return data;
  };

  const loadsOf = (snapshot: { pistes: Record<Id, number> }): ReadonlyMap<Id, number> => {
    if (loadsFor !== snapshot) {
      loadsFor = snapshot;
      loadsCache = new Map(Object.entries(snapshot.pistes));
    }
    return loadsCache;
  };

  const onDemolished = (ctx: SimContext, event: EventOf<'demolished'> | EventOf<'buildUndone'>): void => {
    const current = ensure(ctx);
    // Netz ohne den abgerissenen Bau, auch wenn er noch im Zustand steht.
    const oldNet = current.net;
    const net = buildNetwork(ctx.state, ctx.terrain, event.targetId);
    current.net = net;
    // Beim nächsten Schritt aus dem Zustand neu aufbauen.
    cachedHash = null;
    // Der Lift ist beim Ereignis schon aus dem Zustand; seine Stationen stehen im Ereignis.
    const demolishedBottom = event.bottom ?? null;
    // Auch wer an der Mittelstation ansteht oder dorthin geht, ist betroffen; ebenso, wer zur Bergstation geht (Talfahrt).
    const demolishedMiddle = event.middle ?? null;
    const demolishedTop = event.top ?? null;
    for (const guest of [...ctx.state.guests]) {
      const a = guest.activity;
      const hit =
        (event.kind === 'lift' && (a.kind === 'queueing' || a.kind === 'riding') && baseLiftId(a.liftId) === event.targetId) ||
        (event.kind === 'lift' && a.kind === 'walking' && (walksTo(demolishedBottom, a.target) || walksTo(demolishedMiddle, a.target) || walksTo(demolishedTop, a.target))) ||
        (event.kind === 'piste' && a.kind === 'skiing' && a.pisteId === event.targetId) ||
        (event.kind === 'hut' && a.kind === 'eating' && a.hutId === event.targetId);
      if (!hit) continue;
      // Aus dem Sessel bzw. von der Piste auf den Boden, dann neu entscheiden.
      materialize(ctx, oldNet, guest);
      detach(current, oldNet, guest);
      guest.position.y = ctx.terrain.heightAt(guest.position.x, guest.position.z);
      if (a.kind === 'eating') endEating(ctx, current, guest, false);
      // An, in oder auf dem Weg zur Talfahrt: der Gast wollte heim und reist ab; alle anderen entscheiden neu.
      else if (((a.kind === 'queueing' || a.kind === 'riding') && isDescentId(a.liftId)) || (a.kind === 'walking' && walksTo(demolishedTop, a.target))) {
        leave(ctx, current, guest);
      } else rerouteOrLeave(ctx, current, guest);
    }
  };

  /**
   * Netz geändert (Talfahrt erlaubt bzw. gesperrt, Piste bearbeitet, Gelände geformt, Lift ausgebaut): Netz sofort neu
   * bauen und abgleichen (`reconcile` mit dem alten Netz), nicht erst im nächsten Schritt. So hängt ein Spielstand
   * zwischen Kommando und Schritt nicht vom Zeitpunkt des Speicherns ab: nach dem Laden fehlt das alte Netz.
   * Beim Sperren der Talfahrt verlassen Wartende die Schlange; Fahrende fahren zu Ende (rideInfo). Neubauten brauchen
   * das nicht (sie fügen nur hinzu, nichts verschwindet aus dem Netz), Abrisse gleichen in `onDemolished` ab.
   */
  const onNetChanged = (ctx: SimContext): void => {
    if (!data) return;
    ensure(ctx);
  };

  /** Ausbau eines Lifts ändert das Tempo: Fahrende rechnen ab jetzt mit dem neuen Tempo weiter. */
  const onUpgraded = (ctx: SimContext, event: EventOf<'liftUpgraded'>): void => {
    if (!data) return;
    const now = ctx.state.time;
    for (const id of [event.liftId, middleSectionId(event.liftId)]) {
      const info = data.net.liftById.get(id);
      const list = data.riders.get(id);
      if (!info || !list) continue;
      for (const guest of list) {
        const a = guest.activity;
        if (a.kind !== 'riding') continue;
        const p = progressAt(a, now);
        a.progress = p;
        a.since = now;
        a.until = now + rideSeconds(info, p);
        scheduleNext(ctx, data, guest, now);
      }
    }
  };

  return {
    name: 'skiers',
    init(ctx) {
      ctx.events.on('demolished', (event) => onDemolished(ctx, event));
      // Rückgängig wirkt für die Gäste wie ein Abriss.
      ctx.events.on('buildUndone', (event) => onDemolished(ctx, event));
      // Erst das Netz mit dem neuen Lifttyp (Fahrlinie), dann die Fahrzeiten der Fahrenden darauf rechnen.
      ctx.events.on('liftUpgraded', (event) => {
        onNetChanged(ctx);
        onUpgraded(ctx, event);
      });
      ctx.events.on('liftDescentChanged', () => onNetChanged(ctx));
      ctx.events.on('pisteEdited', () => onNetChanged(ctx));
      ctx.events.on('terrainChanged', () => onNetChanged(ctx));
      // Nachtsprung und neue Saison verschieben alle Zeiten der Gäste: Warteschlange neu aufbauen.
      ctx.events.on('dayStarted', () => {
        needsRebuild = true;
      });
    },
    systems: [
      {
        name: 'skiers',
        tick(ctx, dt) {
          const state = ctx.state;
          const d = ensure(ctx);
          const slot = Math.floor(state.time / LOAD_INTERVAL);
          let slotChanged = false;
          if (state.loadSnapshot?.slot !== slot) {
            slotChanged = true;
            const loads = pisteLoads(state.guests, state.pistes);
            state.loadSnapshot = { slot, pistes: Object.fromEntries(loads), liftUtilization: totalLiftUtilization(state.lifts, state.time) };
          }
          d.loads = loadsOf(state.loadSnapshot);
          d.conditionMemo.clear();
          d.endWaitMemo.clear();
          d.appealMemo.clear();
          d.hutKey = null;
          // Gäste kommen nur während der Öffnungszeit (8:30 bis 16:30) und nur, wenn es einen Zubringer gibt.
          const hasFeeder = state.lifts.some((lift) => lift.feeder);
          const expected = hasFeeder && isOpen(state.time) ? Math.max(0, state.economy.arrivalsPerHour) * (dt / 3600) : 0;
          // Der Bruchteil einer Ankunft steht im Zustand (arrivalCarry), damit Speichern und Laden nichts ändert.
          const carry = (state.arrivalCarry ?? 0) + expected;
          const arrivals = Math.floor(carry);
          state.arrivalCarry = carry - arrivals;
          const before = state.guests.length;
          spawnGuests(ctx, d, arrivals);
          trackedCount += state.guests.length - before;
          processEvents(ctx, d);
          boardLifts(ctx, d, dt);
          placeQueues(ctx, d);
          trackedCount -= removeGone(ctx, d);
          if (slotChanged) updateSatisfaction(ctx, d.net, Math.max(dt, LOAD_INTERVAL), liftFullMoodLoss(state.loadSnapshot.liftUtilization, longestWait(d)));
        },
      },
    ],
  };
}
