import { describe, expect, it } from 'vitest';
import type { RiderState } from './physics';
import { PLANT_DURATION, PLANT_TOUCH } from './pose';
import { createPoleMark, plantAllowed, PoleMarkTracker, poleMarkAt, POLE_MARK_MAX, POLE_MARK_SLOTS, POLE_TIP_AHEAD, POLE_TIP_SIDE } from './pole-marks';

function rider(over: Partial<RiderState> = {}): RiderState {
  return { x: 10, y: 0, z: 20, vx: 8, vy: 0, vz: 0, heading: 0, edge: 0, tuck: false, braking: false, grounded: true, pisteId: null, pisteDistance: null, rock: false, pushing: false, pushPhase: 0, ...over };
}

describe('Stockeinsatz-Abdrücke', () => {
  it('Stockeinsatz erlaubt nur am Boden ohne Hocke, Schieben, Bremsen und Sturz', () => {
    expect(plantAllowed(rider())).toBe(true);
    for (const over of [{ tuck: true }, { pushing: true }, { braking: true }, { grounded: false }, { fallen: true }]) expect(plantAllowed(rider(over))).toBe(false);
  });

  it('die Spitze liegt vor dem Fahrer und seitlich; links (Seite 1) liegt links der Fahrtrichtung', () => {
    const mark = createPoleMark();
    // Fahrtrichtung +x (Winkel 0): rechts ist +z (−sin 0, cos 0 = (0, 1)), links −z.
    poleMarkAt(rider(), 1, 8, mark);
    expect(mark.x).toBeCloseTo(10 + POLE_TIP_AHEAD, 9);
    expect(mark.z).toBeCloseTo(20 - POLE_TIP_SIDE, 9);
    poleMarkAt(rider(), -1, 8, mark);
    expect(mark.z).toBeCloseTo(20 + POLE_TIP_SIDE, 9);
  });

  it('Schleifstreifen wächst mit dem Tempo, bleibt begrenzt', () => {
    const mark = createPoleMark();
    const slow = poleMarkAt(rider(), 1, 4, mark).length;
    const fast = poleMarkAt(rider(), 1, 12, mark).length;
    const veryFast = poleMarkAt(rider(), 1, 60, mark).length;
    expect(fast).toBeGreaterThan(slow);
    expect(veryFast).toBeLessThanOrEqual(0.5);
  });

  it('ein Schwungwechsel löst genau einen Abdruck aus, beim Berühren der Spitze; geradeaus keinen', () => {
    const tracker = new PoleMarkTracker();
    const mark = createPoleMark();
    // Gerade fahren: nichts.
    for (let i = 0; i < 30; i++) expect(tracker.step(rider({ edge: 0 }), 1 / 60, mark)).toBeNull();
    // Rechtsschwung beginnt: Einsatz startet im selben Bild (Zeit 0), Berührung nach PLANT_TOUCH × Dauer.
    let marks = 0;
    let at = -1;
    for (let i = 0; i < 60; i++) {
      const hit = tracker.step(rider({ edge: 0.5 }), 1 / 60, mark);
      if (hit) {
        marks += 1;
        at = i;
      }
    }
    expect(marks).toBe(1);
    expect(at * (1 / 60)).toBeGreaterThanOrEqual(PLANT_TOUCH * PLANT_DURATION - 1 / 60);
    expect(at * (1 / 60)).toBeLessThanOrEqual(PLANT_TOUCH * PLANT_DURATION + 2 / 60);
    // Der Schwung nach rechts setzt den rechten Stock (Seite −1): Spitze rechts (+z bei Winkel 0).
    expect(mark.z).toBeGreaterThan(20);
    // Gegenschwung: wieder genau ein Abdruck, links.
    marks = 0;
    for (let i = 0; i < 60; i++) if (tracker.step(rider({ edge: -0.5 }), 1 / 60, mark)) marks += 1;
    expect(marks).toBe(1);
    expect(mark.z).toBeLessThan(20);
  });

  it('zu langsam oder in der Bremse: kein Abdruck', () => {
    const tracker = new PoleMarkTracker();
    const mark = createPoleMark();
    let marks = 0;
    for (let i = 0; i < 90; i++) if (tracker.step(rider({ vx: 1, edge: i < 45 ? 0.5 : -0.5 }), 1 / 60, mark)) marks += 1;
    for (let i = 0; i < 90; i++) if (tracker.step(rider({ braking: true, edge: i < 45 ? 0.5 : -0.5 }), 1 / 60, mark)) marks += 1;
    expect(marks).toBe(0);
  });

  it('Stufen: niedrig keine, hoch höchstens der Puffer', () => {
    expect(POLE_MARK_SLOTS.low).toBe(0);
    expect(POLE_MARK_SLOTS.high).toBeLessThanOrEqual(POLE_MARK_MAX);
    expect(POLE_MARK_SLOTS.medium).toBeLessThan(POLE_MARK_SLOTS.high);
  });
});
