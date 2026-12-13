// Terrassenplätze der Hütten (Plan Zugang H, nur Darstellung): Ein fester Anteil der Einkehrenden (`TERRACE_SHARE`, je Gast
// deterministisch aus der Id) sitzt für die ganze Einkehr sichtbar auf den Bänken bzw. Sofas der Veranda; ist die Terrasse voll,
// gehen weitere hinein (sie bleiben unsichtbar). Die Platzvergabe ist Darstellungsgedächtnis (nicht im Spielstand): Wer einen
// Platz hat, behält ihn, bis er nicht mehr einkehrt. Reine Klasse und Funktionen, kein Three.js.
import { terraceSeats, type TerraceSeat } from '../core/building-dims';
import { hashUnit } from '../core/hash';
import type { Hut, Id, Vec2 } from '../core/state';

/** Anteil der Einkehrenden, die draußen sitzen wollen (0,15 bis 0,25 laut Plan). */
export const TERRACE_SHARE = 0.2;

/** Will dieser Gast (feste Eigenschaft aus der Id) draußen sitzen? */
export function wantsTerrace(guestId: Id): boolean {
  return hashUnit(guestId, 'terrace') < TERRACE_SHARE;
}

/** Sitzplatz in Weltkoordinaten (Sitzpunkt, Höhe über dem Hüttenursprung, Blick in Bogenmaß). */
export interface WorldSeat {
  readonly x: number;
  readonly z: number;
  readonly rise: number;
  readonly heading: number;
}

/** Rechnet einen Sitz der Hütte (Hütten-Koordinaten, Front +z) mit Lage und Drehung der Hütte in die Welt um. */
export function seatInWorld(hut: Pick<Hut, 'position' | 'rotation'>, seat: TerraceSeat): WorldSeat {
  const rotation = hut.rotation ?? 0;
  const sin = Math.sin(rotation);
  const cos = Math.cos(rotation);
  const at: Vec2 = { x: hut.position.x + seat.x * cos + seat.z * sin, z: hut.position.z - seat.x * sin + seat.z * cos };
  return { x: at.x, z: at.z, rise: seat.y, heading: rotation + seat.heading };
}

const seatCache = new Map<string, readonly TerraceSeat[]>();

/** Sitzplätze der Terrasse einer Hütte (zwischengespeichert je Typ und Stufe). */
export function seatsOf(hut: Pick<Hut, 'type' | 'level'>): readonly TerraceSeat[] {
  const key = `${hut.type}:${hut.level}`;
  let seats = seatCache.get(key);
  if (!seats) {
    seats = terraceSeats(hut.type, hut.level);
    seatCache.set(key, seats);
  }
  return seats;
}

/** Vergibt die Terrassenplätze: je Hütte eine Belegung, je Gast höchstens ein Platz (oder die Absage „voll“). */
export class TerraceSeating {
  private readonly occupancy = new Map<Id, (Id | null)[]>();
  private readonly assigned = new Map<Id, { hutId: Id; slot: number }>();
  private seen = new Set<Id>();

  /** Beginnt ein Bild. */
  begin(): void {
    this.seen = new Set();
  }

  /**
   * Platz des Gasts an der Hütte (Index in `seatsOf`) oder −1, wenn die Terrasse voll ist. Wer einen Platz (oder eine Absage)
   * hat, behält ihn, solange er in jedem Bild erneut angefragt wird.
   */
  claim(hutId: Id, guestId: Id, capacity: number): number {
    this.seen.add(guestId);
    const known = this.assigned.get(guestId);
    if (known && known.hutId === hutId) return known.slot;
    let slots = this.occupancy.get(hutId);
    if (!slots) {
      slots = [];
      this.occupancy.set(hutId, slots);
    }
    let slot = -1;
    if (capacity > 0) {
      const start = Math.floor(hashUnit(guestId, 'terraceSlot') * capacity);
      for (let i = 0; i < capacity; i++) {
        const candidate = (start + i) % capacity;
        if (!slots[candidate]) {
          slots[candidate] = guestId;
          slot = candidate;
          break;
        }
      }
    }
    this.assigned.set(guestId, { hutId, slot });
    return slot;
  }

  /** Beendet das Bild: Plätze (und Absagen) von Gästen, die nicht mehr angefragt wurden, werden frei. */
  end(): void {
    for (const [guestId, entry] of this.assigned) {
      if (this.seen.has(guestId)) continue;
      const slots = this.occupancy.get(entry.hutId);
      if (slots && entry.slot >= 0 && slots[entry.slot] === guestId) slots[entry.slot] = null;
      this.assigned.delete(guestId);
    }
  }
}

/** Obergrenze der sitzenden Terrassenfiguren: Plätze aller Hütten (genügt immer, höchstens so viele wie Plätze). */
export function terraceSeatBound(huts: readonly Pick<Hut, 'type' | 'level'>[]): number {
  let n = 0;
  for (const hut of huts) n += seatsOf(hut).length;
  return n;
}
