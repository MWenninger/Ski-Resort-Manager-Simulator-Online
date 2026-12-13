// Verdichtete Darstellung der Wartenden: gezeigte Zahl, Hysterese, Vorrücken, Platzwechsel, Kopffreiheit in der Halle.
import { describe, expect, it } from 'vitest';
import {
  hallClearHeight,
  queueEntry,
  queuePointAt,
  queueSlot,
  queueSlotCount,
  queueZonePath,
  SEATS_PER_CARRIER,
  STANDING_FIGURE_HEIGHT,
  STATION_SPECS,
  stationFrame,
  toWorld,
  type QueuePath,
} from '../core/station-layout';
import type { Lift, LiftType } from '../core/state';
import { shownCount } from './display-flow';
import {
  advanceShift,
  boardingInterval,
  boardingProgress,
  displayedQueueCount,
  overflowSlot,
  QUEUE_OVERFLOW_MAX,
  QUEUE_RATIO,
  queueFigureSlot,
  queueStationOf,
  queueStep,
  queueTicketBase,
} from './queue-flow';
import { queueEntryTargets, walkRouteFor, walkTargetFor } from './walk-routes';

const TYPES: readonly LiftType[] = ['drag', 'chair4', 'chair6', 'chair8', 'gondola'];

const slotsOf = (type: LiftType): number => queueSlotCount(queueZonePath(type, 'bottom'));
const total = (type: LiftType, waiting: number): number => {
  const shown = displayedQueueCount(waiting, slotsOf(type), SEATS_PER_CARRIER[type]);
  return shown.zone + shown.overflow;
};

describe('displayedQueueCount', () => {
  const type: LiftType = 'chair6';
  const seats = SEATS_PER_CARRIER[type];
  const slots = slotsOf(type);

  it('0 Wartende: keine Figur', () => {
    expect(displayedQueueCount(0, slots, seats)).toEqual({ zone: 0, overflow: 0 });
  });

  it('bis zu einer Sesselgruppe 1:1 (5 Wartende beim 6er: 5 Figuren)', () => {
    expect(displayedQueueCount(5, slots, seats)).toEqual({ zone: 5, overflow: 0 });
    expect(displayedQueueCount(seats, slots, seats)).toEqual({ zone: seats, overflow: 0 });
  });

  it('darüber 1 Figur je 3 Wartende: 60 Wartende beim 6er sind rund 24 Figuren', () => {
    expect(QUEUE_RATIO).toBe(3);
    // Mit genug Plätzen (40; die Reihe der Zone hat inzwischen nur rund 22).
    expect(displayedQueueCount(60, 40, seats)).toEqual({ zone: 24, overflow: 0 });
    expect(displayedQueueCount(seats + 1, slots, seats).zone).toBe(seats + 1);
    expect(displayedQueueCount(seats + 3, slots, seats).zone).toBe(seats + 1);
    expect(displayedQueueCount(seats + 4, slots, seats).zone).toBe(seats + 2);
  });

  it('3.000 Wartende: die Zone ist voll, dazu höchstens `QUEUE_OVERFLOW_MAX` Figuren Überlauf', () => {
    for (const t of TYPES) {
      const shown = displayedQueueCount(3000, slotsOf(t), SEATS_PER_CARRIER[t]);
      expect(shown.zone).toBe(slotsOf(t));
      expect(shown.overflow).toBe(QUEUE_OVERFLOW_MAX);
      expect(shown.zone + shown.overflow).toBe(slotsOf(t) + QUEUE_OVERFLOW_MAX);
    }
  });

  it('kein Überlauf mehr (inzwischen: nur die ersten Wartenden werden gezeigt), die Zone nie über ihre Plätze', () => {
    expect(QUEUE_OVERFLOW_MAX).toBe(0);
    const full = displayedQueueCount(seats + 3 * (slots - seats), slots, seats);
    expect(full).toEqual({ zone: slots, overflow: 0 });
    expect(displayedQueueCount(seats + 3 * (slots - seats + 1), slots, seats)).toEqual({ zone: slots, overflow: 0 });
    for (let n = 0; n < 1200; n += 7) {
      const shown = displayedQueueCount(n, slots, seats);
      expect(shown.zone).toBeLessThanOrEqual(slots);
      expect(shown.overflow).toBeLessThanOrEqual(QUEUE_OVERFLOW_MAX);
    }
  });

  it('wächst mit der Zahl der Wartenden (nie weniger Figuren bei mehr Wartenden)', () => {
    for (const t of TYPES) {
      let last = 0;
      for (let n = 0; n <= 800; n++) {
        const now = total(t, n);
        expect(now).toBeGreaterThanOrEqual(last);
        last = now;
      }
    }
  });
});

describe('Hysterese gegen Flackern', () => {
  it('die gezeigte Zahl der Wartenden ändert sich erst bei mehr als 0,6 Abweichung des geglätteten Werts', () => {
    let shown = 60;
    // Schwankt der geglättete Wert um 60, bleibt die gezeigte Zahl und damit die Figurenzahl stehen.
    const figures = displayedQueueCount(shown, 52, 6).zone;
    for (const smoothed of [59.7, 60.3, 59.5, 60.5, 60.1, 59.6]) {
      shown = shownCount(shown, smoothed);
      expect(displayedQueueCount(shown, 52, 6).zone).toBe(figures);
    }
    expect(shown).toBe(60);
    expect(shownCount(shown, 61.2)).toBe(61);
  });
});

describe('Takt und Vorrücken', () => {
  it('Einstiegstakt: Gruppe je Kapazität (6er mit 40 Gästen/Min.: alle 9 Sekunden), nie unter einer Sekunde', () => {
    expect(boardingInterval(6, 40)).toBeCloseTo(9, 9);
    expect(boardingInterval(2, 100_000)).toBe(1);
  });

  it('Fortschritt der Takte ist stetig und nicht fallend; im ersten Drittel des Takts, danach steht er', () => {
    const interval = 9;
    expect(boardingProgress(0, interval)).toBe(0);
    expect(boardingProgress(interval, interval)).toBeCloseTo(1, 9);
    // Ab einem Drittel des Takts ist der Schritt fertig, bis zum nächsten Takt bleibt es dabei.
    expect(boardingProgress(interval / 3, interval)).toBeCloseTo(1, 9);
    expect(boardingProgress(interval * 0.9, interval)).toBeCloseTo(1, 9);
    let last = 0;
    for (let t = 0; t <= 5 * interval; t += 0.05) {
      const p = boardingProgress(t, interval);
      expect(p).toBeGreaterThanOrEqual(last - 1e-12);
      expect(p - last).toBeLessThan(0.1);
      last = p;
    }
    expect(boardingProgress(5 * interval, interval)).toBeCloseTo(5, 9);
  });

  it('der Zähler wächst je Takt um `step` (zusammengesetzte Teilschritte gleich einem großen Schritt)', () => {
    const interval = 9;
    const step = 2;
    let shift = 0;
    for (let t = 0; t < 4 * interval; t += 0.1) shift = advanceShift(shift, t, t + 0.1, interval, step);
    expect(shift).toBeCloseTo(4 * step, 6);
    expect(advanceShift(0, 0, 4 * interval, interval, step)).toBeCloseTo(4 * step, 9);
    // Pause: keine Zeit, kein Vorrücken.
    expect(advanceShift(3, 5, 5, interval, step)).toBe(3);
  });

  it('Schrittweite: eine Gruppe mal Belegung, geteilt durch die Verdichtung (höchstens 3)', () => {
    expect(queueStep(6, 1, 5, 5)).toBe(6);
    expect(queueStep(6, 1, 60, 24)).toBeCloseTo(6 / 2.5, 9);
    expect(queueStep(6, 1, 3000, 52)).toBeCloseTo(6 / QUEUE_RATIO, 9);
    expect(queueStep(6, 0.5, 5, 5)).toBe(3);
    expect(queueStep(6, 0, 60, 24)).toBe(0);
  });
});

describe('Platz einer Figur', () => {
  it('ohne Sprung: bei wachsendem Zähler rückt jede Figur stetig nach vorn (außer beim Wiederauftauchen hinten)', () => {
    const count = 24;
    const base = 7;
    let shift = 0;
    const ids = Array.from({ length: count }, (_, j) => base + j);
    let previous = ids.map((id) => queueFigureSlot(id, shift, count));
    const stepSize = 0.05;
    for (let i = 0; i < 2000; i++) {
      shift += stepSize;
      const now = ids.map((id) => queueFigureSlot(id, shift, count));
      now.forEach((slot, k) => {
        const before = previous[k] as number;
        const delta = before - slot;
        // Entweder um `stepSize` nach vorn gerückt oder (genau einmal je Durchlauf) von vorn nach hinten gesprungen.
        if (delta < -1) expect(delta).toBeCloseTo(stepSize - count, 6);
        else expect(delta).toBeCloseTo(stepSize, 6);
      });
      previous = now;
    }
  });

  it('die Figuren belegen die Plätze 0 bis count − 1 genau einmal (Abstand 1), die erste ganz vorn', () => {
    const count = 24;
    for (const shift of [0, 0.4, 3, 17.25, 100.9]) {
      const base = queueTicketBase(shift);
      const slots = Array.from({ length: count }, (_, j) => queueFigureSlot(base + j, shift, count)).sort((a, b) => a - b);
      expect(slots[0]).toBeGreaterThanOrEqual(0);
      expect(slots[count - 1]).toBeLessThan(count);
      for (let k = 1; k < count; k++) expect((slots[k] as number) - (slots[k - 1] as number)).toBeCloseTo(1, 9);
    }
  });

  it('wer vorn ankommt (Platz 0), taucht hinten am Eingang wieder auf', () => {
    const count = 10;
    expect(queueFigureSlot(5, 5, count)).toBe(0);
    expect(queueFigureSlot(5, 5.0001, count)).toBeGreaterThan(count - 0.01);
    expect(queueFigureSlot(5, 5.0001, count)).toBeLessThan(count);
    expect(queueFigureSlot(1, 0, 0)).toBe(0);
  });

  it('Plätze liegen auf dem Weg der Zone: gezeigte Figuren stehen zwischen Wartelinie und Zoneneingang', () => {
    for (const type of TYPES) {
      const path: QueuePath = queueZonePath(type, 'bottom');
      const slots = queueSlotCount(path);
      const front = queueSlot(path, 0);
      const back = queueSlot(path, slots - 1);
      const entry = queueEntry(type, 'bottom');
      expect(front.side).toBeCloseTo((path.points[path.points.length - 1] as { side: number }).side, 9);
      expect(Math.hypot(back.side - entry.side, back.along - entry.along)).toBeLessThan(1.6 + 1e-6);
    }
  });
});

describe('Überlauf-Traube', () => {
  it('steht hinter dem Zoneneingang, vom Weg der Schlange weg, ohne Überschneidung', () => {
    for (const type of TYPES) {
      const path = queueZonePath(type, 'bottom');
      const entry = queuePointAt(path, 0);
      const seen = new Set<string>();
      for (let i = 0; i < QUEUE_OVERFLOW_MAX; i++) {
        const slot = overflowSlot(i, entry);
        // gegen die Laufrichtung des ersten Wegstücks: Projektion auf die Laufrichtung liegt hinter dem Eingang
        const projected = (slot.side - entry.side) * entry.headingSide + (slot.along - entry.along) * entry.headingAlong;
        expect(projected).toBeLessThan(0);
        const key = `${slot.side.toFixed(3)},${slot.along.toFixed(3)}`;
        expect(seen.has(key)).toBe(false);
        seen.add(key);
      }
    }
  });
});

describe('Größe der Figuren in der Halle', () => {
  // Inzwischen werden die Figuren in der Halle nicht mehr verkleinert (vorher `hallFigureScale`/`queueFigureScale`):
  // Die Station ist so hoch gebaut, dass die stehende Figur in voller Größe unter dem Sturz Platz hat.
  it('jeder Platz auf dem Deck hat Kopffreiheit für die volle Figur (4er, 6er, 8er, Gondel)', () => {
    for (const type of ['chair4', 'chair6', 'chair8', 'gondola'] as const) {
      const path = queueZonePath(type, 'bottom');
      let deckSlots = 0;
      for (let i = 0; i < queueSlotCount(path); i++) {
        if (queueSlot(path, i).kind !== 'deck') continue;
        deckSlots++;
        expect(hallClearHeight(type)).toBeGreaterThan(STANDING_FIGURE_HEIGHT + 0.4);
      }
      expect(deckSlots).toBeGreaterThan(0);
      expect(STATION_SPECS[type].wall - STATION_SPECS[type].deck).toBeGreaterThan(STANDING_FIGURE_HEIGHT);
    }
  });
});

describe('Einstiegs-Ids', () => {
  it('Lift und Mittelstation haben eine Zone, die Talfahrt ab der Bergstation nicht', () => {
    expect(queueStationOf('lift-3')).toEqual({ liftId: 'lift-3', which: 'bottom' });
    expect(queueStationOf('lift-3:middle')).toEqual({ liftId: 'lift-3', which: 'middle' });
    expect(queueStationOf('lift-3:down')).toBeNull();
  });
});

describe('Gehende laufen zum Zoneneingang', () => {
  const lift = {
    id: 'lift-1',
    type: 'chair6',
    bottom: { x: 100, z: 250 },
    top: { x: 100, z: -150 },
  } as unknown as Lift;

  it('Ziel Talstation wird zum Zoneneingang, andere Ziele bleiben', () => {
    const entries = queueEntryTargets([lift]);
    const entry = queueEntry('chair6', 'bottom');
    const expected = toWorld(stationFrame(lift, 'bottom'), entry.side, entry.along);
    const target = walkTargetFor(entries, { x: lift.bottom.x, z: lift.bottom.z });
    expect(target).toEqual(expected);
    // Der Eingang liegt am äußeren Ende der Reihe rechts neben der Station (Fahrtrichtung −z: rechts = +x).
    expect(target.x).toBeGreaterThan(lift.bottom.x + STATION_SPECS.chair6.width / 2 + 12);
    const elsewhere = { x: 5, z: 5 };
    expect(walkTargetFor(entries, elsewhere)).toBe(elsewhere);
  });

  it('der Weg vom Parkplatz endet am Zoneneingang, die Simulation behält die Talstation als Ziel', () => {
    const entries = queueEntryTargets([lift]);
    const anchors = [{ x: 0, z: 1000 }];
    const simTarget = { x: lift.bottom.x, z: lift.bottom.z };
    const route = walkRouteFor(anchors, { x: 10, z: 900 }, walkTargetFor(entries, simTarget));
    expect(route).not.toBeNull();
    const end = route?.points[route.points.length - 1];
    const entry = queueEntry('chair6', 'bottom');
    expect(end).toEqual(toWorld(stationFrame(lift, 'bottom'), entry.side, entry.along));
    expect(simTarget).toEqual({ x: 100, z: 250 });
  });

  it('Mittelstation einer Gondel: Ziel dort wird zum Eingang der Mittelstations-Zone', () => {
    const gondola = {
      id: 'lift-2',
      type: 'gondola',
      bottom: { x: 0, z: 400 },
      middle: { x: 0, z: 0 },
      top: { x: 0, z: -400 },
    } as unknown as Lift;
    const entries = queueEntryTargets([gondola]);
    const entry = queueEntry('gondola', 'middle');
    expect(walkTargetFor(entries, { x: 0, z: 0 })).toEqual(toWorld(stationFrame(gondola, 'middle'), entry.side, entry.along));
  });
});
