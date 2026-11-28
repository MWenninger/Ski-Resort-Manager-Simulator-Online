// Ankunft der Gäste (Parkplatz und Hotels); aus sim.ts herausgelöst.
import type { SimContext } from '../../core/game';
import { bedsInUse, hotelDoor, hotelWithFreeBed } from '../../core/hotel';
import { parkingGuestCount, parkingGuestLimit, pointOnParking, TURNED_AWAY_PENALTY } from '../../core/parking';
import type { Guest, Hotel, Id, Vec2 } from '../../core/state';
import { BROWSE_DISTANCE, EPS, MAX_GUESTS, STAY_HOURS } from './tuning';
import type { SimData } from './data';
import { pickSkill } from './choice';
import { chooseLift, startWalk } from './actions';

// ---------------------------------------------------------------- Ankunft

/** Streuung der Ankunft am Hotel (m) im Koordinatensystem des Hotels: seitlich ± und in der Tiefe ±. */
const HOTEL_SPAWN_LATERAL = 8;
const HOTEL_SPAWN_DEPTH = 3;
/** Streuung um den Ankunftspunkt (m), wenn es keinen Parkplatz gibt (alte Tests). */
const ARRIVAL_SPREAD = 8;

/**
 * Gleichmäßige Ankünfte (kein Würfeln), damit die Einnahmen pro Stunde nicht schwanken. Mit Hotels kommt der
 * Anteil `economy.overnightShare` der Gäste als Hotelgast: gleichmäßig aufgeteilt über `lodgingCarry` (kein Zufall), am
 * Hotel mit den meisten freien Betten; die übrigen sind Tagesgäste auf dem Parkplatz. Ist der Parkplatz bzw. sind die Betten
 * voll, kommt der Gast nicht (kostet etwas Zufriedenheit). Ohne Hotels läuft alles wie ohne Hotels.
 */
export function spawnGuests(ctx: SimContext, data: SimData, count: number): void {
  // Ohne Ankünfte passiert nichts (kein Zufall, keine Zählung).
  if (count <= 0) return;
  const { state, rng, terrain } = ctx;
  const hotels = state.hotels;
  const share = hotels.length > 0 ? Math.min(1, Math.max(0, state.economy.overnightShare ?? 0)) : 0;
  // Belegung der Betten und Parkplätze einmal zählen (dieselben Regeln wie core/hotel.ts und core/parking.ts) und beim
  // Einfügen mitführen. Tagesgäste zählt immer `parkingGuestCount` (auch ohne Hotels: ein Gast mit `hotelId` parkt nie).
  const used: Map<Id, number> = hotels.length > 0 ? bedsInUse(state.guests) : new Map();
  let dayCount = parkingGuestCount(state.guests);
  const parkingLimit = state.parking ? parkingGuestLimit(state.parking) : Infinity;
  let parkingTurnedAway = 0;
  let bedsTurnedAway = 0;
  for (let i = 0; i < count && state.guests.length < MAX_GUESTS; i++) {
    let hotel: Hotel | null = null;
    if (share > 0) {
      const carry = (state.lodgingCarry ?? 0) + share;
      if (carry >= 1 - EPS) {
        state.lodgingCarry = carry - 1;
        hotel = hotelWithFreeBed(hotels, used);
        // Kein Bett frei: der Hotelgast kommt nicht.
        if (!hotel) {
          bedsTurnedAway++;
          continue;
        }
      } else state.lodgingCarry = carry;
    }
    // Parkplatz voll: der Tagesgast kommt nicht.
    if (!hotel && dayCount >= parkingLimit) {
      parkingTurnedAway++;
      continue;
    }
    const skill = pickSkill(rng.next());
    // Ankunft am Hotel (Hotelgast) bzw. auf dem Parkplatz; ohne Parkplatz (alte Tests) am Ankunftspunkt.
    let spot: Vec2;
    if (hotel) {
      // Streuung im Koordinatensystem des Hotels, damit sie mit der Drehung mitgeht.
      const door = hotelDoor(hotel);
      const lateral = rng.range(-HOTEL_SPAWN_LATERAL, HOTEL_SPAWN_LATERAL);
      const depth = rng.range(-HOTEL_SPAWN_DEPTH, HOTEL_SPAWN_DEPTH);
      const rotation = hotel.rotation ?? 0;
      spot = { x: door.x + lateral * Math.cos(rotation) + depth * Math.sin(rotation), z: door.z - lateral * Math.sin(rotation) + depth * Math.cos(rotation) };
    } else {
      spot = state.parking
        ? pointOnParking(state.parking, rng.next(), rng.next())
        : { x: terrain.arrival.x + rng.range(-ARRIVAL_SPREAD, ARRIVAL_SPREAD), z: terrain.arrival.z + rng.range(-ARRIVAL_SPREAD, ARRIVAL_SPREAD) };
    }
    const { x, z } = spot;
    // Der Aufenthalt zählt nur die Öffnungszeit (der Nachtsprung verschiebt die Zeitstempel), Betriebsschluss wirkt nicht.
    const stay = rng.range(STAY_HOURS[0], STAY_HOURS[1]) * 3600;
    const guest: Guest = {
      id: ctx.newId('guest'),
      skill,
      activity: { kind: 'walking', target: { x, z }, from: { x, z }, since: state.time },
      position: { x, y: terrain.heightAt(x, z), z },
      arrivedAt: state.time,
      departAt: state.time + stay,
      runs: 0,
      ...(hotel ? { hotelId: hotel.id } : {}),
    };
    state.guests.push(guest);
    if (hotel) used.set(hotel.id, (used.get(hotel.id) ?? 0) + 1);
    else dayCount++;
    // Neue Gäste starten an einem Zubringer (chooseLift nimmt bei runs = 0 nur Zubringer).
    if (!chooseLift(ctx, data, guest)) {
      // Nichts Passendes: kurz umschauen, dann neu entscheiden oder gehen.
      const angle = rng.range(-Math.PI / 3, Math.PI / 3);
      startWalk(ctx, data, guest, { x: x + Math.sin(angle) * BROWSE_DISTANCE, z: z - Math.cos(angle) * BROWSE_DISTANCE });
    }
    ctx.events.emit({ type: 'guestArrived', guestId: guest.id, ...(hotel ? { hotelId: hotel.id } : {}) });
  }
  const turnedAway = parkingTurnedAway + bedsTurnedAway;
  if (turnedAway > 0) {
    state.satisfaction = Math.max(0, state.satisfaction - TURNED_AWAY_PENALTY * turnedAway);
    for (let i = 0; i < parkingTurnedAway; i++) ctx.events.emit({ type: 'guestTurnedAway', reason: 'parkingFull' });
    for (let i = 0; i < bedsTurnedAway; i++) ctx.events.emit({ type: 'guestTurnedAway', reason: 'bedsFull' });
  }
}
