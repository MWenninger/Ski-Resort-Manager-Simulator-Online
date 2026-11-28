// Nachtarbeit der Raupen (planGrooming, reine Funktion).
import { describe, expect, it } from 'vitest';
import { CAT_METERS_PER_NIGHT } from './garage';
import { garageRadius, garageRadiusShare, GARAGE_RADIUS_FULL } from './garage';
import { garageLoads, groomWork, GROOM_SKIP_FROM, pistesWithoutGarage, planGrooming, planGroomingForGarages } from './grooming';
import type { Piste } from './state';

type P = Pick<Piste, 'id' | 'points' | 'width' | 'condition'>;

/** Gerade Piste der Länge `length` (m) in Breite `width`; Arbeit = length × width / 30. */
function piste(id: string, condition: number, length = 900, width = 30): P {
  return { id, points: [{ x: 0, z: 0 }, { x: 0, z: length }], width, condition };
}

describe('planGrooming', () => {
  it('ohne Raupen passiert nichts', () => {
    const plan = planGrooming([piste('piste-1', 10)], 0);
    expect(plan.steps).toEqual([]);
    expect(plan.meters).toBe(0);
  });

  it('eine Piste ganz zu präparieren kostet Länge × Breite / 30 Pistenmeter', () => {
    expect(groomWork(piste('a', 0, 900, 30))).toBeCloseTo(900, 9);
    expect(groomWork(piste('a', 0, 900, 60))).toBeCloseTo(1800, 9);
    const plan = planGrooming([piste('piste-1', 20, 900, 60)], 1);
    expect(plan.meters).toBeCloseTo(1800, 9);
    expect(plan.steps[0]?.amount).toBeCloseTo(80, 9);
  });

  it('mehr Raupen schaffen mehr Pistenmeter', () => {
    const pistes = Array.from({ length: 30 }, (_, i) => piste(`piste-${i + 1}`, 10));
    const one = planGrooming(pistes, 1);
    const three = planGrooming(pistes, 3);
    expect(one.meters).toBeCloseTo(CAT_METERS_PER_NIGHT, 6);
    expect(three.meters).toBeCloseTo(3 * CAT_METERS_PER_NIGHT, 6);
    expect(three.steps.length).toBeGreaterThan(one.steps.length);
  });

  it('die schlechteste Piste kommt zuerst, bei Gleichstand nach Id', () => {
    const pistes = [piste('piste-3', 50), piste('piste-1', 20), piste('piste-2', 20), piste('piste-4', 5)];
    const plan = planGrooming(pistes, 1);
    expect(plan.steps.map((s) => s.pisteId)).toEqual(['piste-4', 'piste-1', 'piste-2', 'piste-3']);
  });

  it('reicht der Rest nicht, wird die letzte Piste anteilig präpariert und die Nacht endet', () => {
    // Arbeit je Piste = 2/5 der Nachtleistung: zwei ganze Pisten, die dritte zur Hälfte
    const work = (CAT_METERS_PER_NIGHT * 2) / 5;
    const pistes = Array.from({ length: 10 }, (_, i) => piste(`piste-${i + 1}`, 0, work));
    const plan = planGrooming(pistes, 1);
    expect(plan.steps.length).toBe(3);
    expect(plan.steps[0]?.fraction).toBe(1);
    expect(plan.steps[1]?.fraction).toBe(1);
    const last = plan.steps[2];
    expect(last?.fraction).toBeCloseTo(0.5, 9);
    expect(last?.amount).toBeCloseTo(50, 9);
    expect(plan.meters).toBeCloseTo(CAT_METERS_PER_NIGHT, 6);
  });

  it('Pisten ab Zustand 95 werden nicht angefasst', () => {
    const plan = planGrooming([piste('piste-1', GROOM_SKIP_FROM), piste('piste-2', 100), piste('piste-3', GROOM_SKIP_FROM - 1)], 3);
    expect(plan.steps.map((s) => s.pisteId)).toEqual(['piste-3']);
  });

  it('zu wenige Raupen lassen Pisten ungepflegt', () => {
    const pistes = Array.from({ length: 12 }, (_, i) => piste(`piste-${i + 1}`, 0, 2500));
    const plan = planGrooming(pistes, 1);
    const groomed = new Set(plan.steps.map((s) => s.pisteId));
    expect(groomed.size).toBeLessThan(pistes.length);
  });

  it('ist deterministisch und verändert die Eingabe nicht', () => {
    const pistes = [piste('piste-2', 30), piste('piste-1', 30), piste('piste-3', 70)];
    const snapshot = JSON.stringify(pistes);
    const a = planGrooming(pistes, 1);
    const b = planGrooming([...pistes].reverse(), 1);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(JSON.stringify(pistes)).toBe(snapshot);
  });
});

describe('Arbeitsradius der Garagen', () => {
  it('Radius: 55 % mit einer Raupe, +15 % je weiterer, höchstens 100 % (500 m)', () => {
    expect(garageRadiusShare(0)).toBe(0);
    expect([1, 2, 3, 4].map(garageRadiusShare).map((x) => Math.round(x * 100))).toEqual([55, 70, 85, 100]);
    expect(garageRadiusShare(9)).toBe(1);
    expect(garageRadius(4)).toBe(GARAGE_RADIUS_FULL);
    expect(GARAGE_RADIUS_FULL).toBe(500);
  });

  const garage = (cats: number) => ({ id: 'garage-1', position: { x: 0, z: 0 }, cats });

  it('eine Piste, von der nur ein Teil im Radius liegt, wird ganz bearbeitet', () => {
    // beginnt 200 m neben der Garage (im Radius von 275 m), endet 900 m weiter (außerhalb)
    const long: P = { id: 'piste-1', points: [{ x: 200, z: 0 }, { x: 200, z: 900 }], width: 30, condition: 0 };
    const plan = planGroomingForGarages([long], [garage(1)]);
    expect(plan.steps).toHaveLength(1);
    expect(plan.steps[0]?.fraction).toBe(1);
  });

  it('Pisten außerhalb des Radius bleiben ungepflegt, der Radius wächst mit den Raupen', () => {
    const far: P = { id: 'piste-1', points: [{ x: 400, z: 0 }, { x: 400, z: 300 }], width: 30, condition: 0 };
    expect(planGroomingForGarages([far], [garage(1)]).steps).toHaveLength(0);
    expect(planGroomingForGarages([far], [garage(3)]).steps).toHaveLength(1);
    expect(planGroomingForGarages([far], [garage(0)]).steps).toHaveLength(0);
  });

  it('eine Piste im Bereich zweier Garagen wird nur einmal bearbeitet', () => {
    const shared: P = { id: 'piste-1', points: [{ x: 0, z: 100 }, { x: 0, z: 300 }], width: 30, condition: 0 };
    const plan = planGroomingForGarages([shared], [garage(1), { id: 'garage-2', position: { x: 50, z: 0 }, cats: 1 }]);
    expect(plan.steps).toHaveLength(1);
  });
});

describe('Auslastung der Garagen (garageLoads)', () => {
  const g = (id: string, x: number, cats: number) => ({ id, position: { x, z: 0 }, cats });
  /** Piste nahe der Garage bei x=0, Arbeit = `work` Pistenmeter (Länge = Arbeit bei Breite 30). */
  const near = (id: string, condition: number, work: number, x = 0): P => ({ id, points: [{ x, z: 20 }, { x, z: 20 + work }], width: 30, condition });

  it('Bedarf der Nacht durch Kapazität: nur Pisten unter 95 zählen', () => {
    const pistes = [near('piste-1', 50, 900), near('piste-2', 100, 900), near('piste-3', GROOM_SKIP_FROM, 900)];
    const [load] = garageLoads(pistes, [g('garage-1', 0, 1)]);
    expect(load?.capacity).toBe(CAT_METERS_PER_NIGHT);
    expect(load?.nightWork).toBeCloseTo(900, 6);
    expect(load?.load).toBeCloseTo(900 / CAT_METERS_PER_NIGHT, 9);
    // voller Aufwand zählt alle drei Pisten
    expect(load?.fullWork).toBeCloseTo(2700, 6);
    expect(load?.fullLoad).toBeCloseTo(2700 / CAT_METERS_PER_NIGHT, 9);
    expect(load?.assigned).toEqual(['piste-1', 'piste-2', 'piste-3']);
    expect(load?.covered).toEqual(['piste-1', 'piste-2', 'piste-3']);
  });

  it('über 100 %: Bedarf übersteigt die Kapazität, die Nacht plant nur die Kapazität', () => {
    const work = CAT_METERS_PER_NIGHT * 0.6;
    const pistes = [near('piste-1', 0, work), near('piste-2', 10, work)];
    const [load] = garageLoads(pistes, [g('garage-1', 0, 1)]);
    expect(load?.load).toBeCloseTo(1.2, 9);
    expect(load?.plannedWork).toBeCloseTo(CAT_METERS_PER_NIGHT, 6);
    // mit zwei Raupen reicht es
    const [two] = garageLoads(pistes, [g('garage-1', 0, 2)]);
    expect(two?.load).toBeCloseTo(0.6, 9);
  });

  it('Garage ohne Raupe: keine Kapazität, keine Pisten, Last 0', () => {
    const [load] = garageLoads([near('piste-1', 0, 900)], [g('garage-1', 0, 0)]);
    expect(load).toMatchObject({ capacity: 0, covered: [], assigned: [], load: 0, fullLoad: 0, nightWork: 0 });
  });

  it('Pisten in zwei Reichweiten gehören der Garage mit der kleineren Nummer; Rest fließt zur nächsten', () => {
    const shared = near('piste-1', 0, 900);
    const loads = garageLoads([shared], [g('garage-2', 50, 1), g('garage-1', 0, 1)]);
    // Ergebnis in der Reihenfolge der übergebenen Garagen
    expect(loads.map((l) => l.garageId)).toEqual(['garage-2', 'garage-1']);
    const [second, first] = loads;
    expect(first?.assigned).toEqual(['piste-1']);
    expect(first?.nightWork).toBeCloseTo(900, 6);
    expect(second?.assigned).toEqual([]);
    expect(second?.covered).toEqual(['piste-1']);
    expect(second?.nightWork).toBe(0);
  });

  it('Bedarf, den die erste Garage nicht schafft, fällt der zweiten zu (wie planGroomingForGarages)', () => {
    const work = CAT_METERS_PER_NIGHT * 0.8;
    const pistes = [near('piste-1', 0, work), near('piste-2', 10, work)];
    const garages = [g('garage-1', 0, 1), g('garage-2', 30, 1)];
    const [first, second] = garageLoads(pistes, garages);
    expect(first?.nightWork).toBeCloseTo(2 * work, 6); // sieht beide, plant piste-1 ganz, piste-2 zu 20 %
    // piste-2 ist angebrochen (eingeplant) und für die zweite Garage damit weg: Bedarf 0
    expect(second?.nightWork).toBe(0);
    const plan = planGroomingForGarages(pistes, garages);
    expect(plan.steps.map((s) => s.pisteId)).toEqual(['piste-1', 'piste-2']);
    expect((first?.plannedWork ?? 0) + (second?.plannedWork ?? 0)).toBeCloseTo(plan.meters, 6);
  });

  it('Summe der geplanten Meter entspricht der Nachtpflege, auch mit mehreren Garagen', () => {
    const pistes = Array.from({ length: 8 }, (_, i) => near(`piste-${i + 1}`, i * 10, 3000, i * 40));
    const garages = [g('garage-1', 0, 2), g('garage-2', 200, 1), g('garage-3', 400, 3)];
    const loads = garageLoads(pistes, garages);
    const plan = planGroomingForGarages(pistes, garages);
    expect(loads.reduce((sum, l) => sum + l.plannedWork, 0)).toBeCloseTo(plan.meters, 6);
  });

  it('pistesWithoutGarage: Pisten außerhalb jeder Reichweite', () => {
    const farAway = near('piste-9', 0, 300, 5000);
    const result = pistesWithoutGarage([near('piste-1', 0, 300), farAway], [g('garage-1', 0, 1), g('garage-2', 3000, 0)]);
    expect(result.map((p) => p.id)).toEqual(['piste-9']);
  });
});
