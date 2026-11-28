// Talweg der Heimgehenden: Talfahrten im Netz und Restzeit-Plan ins Tal.
import { describe, expect, it } from 'vitest';
import { createLiftUsage, type Difficulty, type Lift, type LiftType, type Piste, type SkillLevel, type Vec2 } from '../core/state';
import { createFixtureTerrain } from '../core/testing/fixture';
import { isInValley } from '../core/connect';
import {
  buildNetwork,
  networkHash,
  networkSignature,
  reachableLifts,
  type LiftInfo,
  type Network,
} from './network';
import {
  baseLiftId,
  descentId,
  isDescentId,
  isMiddleSectionId,
} from '../core/lift-ids';
import { buildExitPlan, EXIT_UNSUITED_PENALTY, exitRest, exitStepsAt, exitStepsAtTop, pisteReachesValley } from './valley-exit';

const terrain = createFixtureTerrain();

function lift(id: string, type: LiftType, bottom: Vec2, top: Vec2, speed = 5, extra: Partial<Lift> = {}): Lift {
  return { id, type, bottom, top, capacityPerMinute: 100, speed, builtAt: 0, feeder: false, usage: createLiftUsage(0), ...extra };
}

function piste(id: string, points: Vec2[], difficulty: Difficulty = 'red'): Piste {
  return { id, points, difficulty, width: 30, builtAt: 0, condition: 100 };
}

/**
 * Testberg (Fixture-Hang, Tal ab z 200): Gondel vom Tal (z 300) bis z −400; Sessel von z −100 bis z −400, Bergstation
 * 60 m neben der Gondel-Bergstation (gleiche Höhe, Umstieg erlaubt). Die einzige Piste führt vom Sessel zurück zu seiner
 * Talstation (endet mitten am Berg).
 */
const GONDOLA = lift('g', 'gondola', { x: 0, z: 300 }, { x: 0, z: -400 }, 5);
const CHAIR = lift('c', 'chair6', { x: -300, z: -100 }, { x: -60, z: -400 });
const CHAIR_RUN = piste('p1', [
  { x: -100, z: -380 },
  { x: -250, z: -250 },
  { x: -300, z: -80 },
]);

function net(lifts: Lift[], pistes: Piste[]): Network {
  return buildNetwork({ lifts, pistes }, terrain);
}

function info(n: Network, id: string): LiftInfo {
  const found = n.liftById.get(id);
  if (!found) throw new Error(`kein Einstieg ${id}`);
  return found;
}

/** Folgt dem Plan ab dem Einstieg `startId` (jeweils der günstigste erlaubte Schritt) bis ins Tal: Ids der Schritte und ob das Tal erreicht ist. */
function followPlan(n: Network, startId: string, skill: SkillLevel): { steps: string[]; reached: boolean } {
  const plan = buildExitPlan(n, terrain);
  let current = info(n, startId);
  const steps: string[] = [current.lift.id];
  for (let i = 0; i < 20; i++) {
    if (current.descent) return { steps, reached: isInValley(terrain, current.lift.top) };
    const step = exitStepsAtTop(plan, n, terrain, current, skill)[0];
    if (!step) return { steps, reached: false };
    if (step.kind === 'lift') {
      current = step.info;
      steps.push(current.lift.id);
      continue;
    }
    steps.push(step.piste.piste.id);
    if (step.rest === 0) return { steps, reached: isInValley(terrain, step.piste.end) };
    const next = exitStepsAt(plan, n, terrain, step.piste.end, skill, exitRest(plan, current.lift.id, skill))[0];
    if (!next || next.kind !== 'lift') return { steps, reached: false };
    current = next.info;
    steps.push(current.lift.id);
  }
  return { steps, reached: false };
}

describe('Netz: Talfahrten', () => {
  it('Gondel bekommt eine Talfahrt mit vertauschten Stationen, Sessel nicht', () => {
    const n = net([GONDOLA, CHAIR], [CHAIR_RUN]);
    expect(n.descents.map((d) => d.lift.id)).toEqual(['g:down']);
    const down = n.descentOf.get('g');
    expect(down).toBeDefined();
    expect(n.descentOf.has('c')).toBe(false);
    expect(down?.descent).toBe(true);
    expect(down?.baseId).toBe('g');
    expect(down?.lift.bottom).toEqual(GONDOLA.top);
    expect(down?.lift.top).toEqual(GONDOLA.bottom);
    expect(down?.lift.feeder).toBe(false);
    expect(down?.lift.middle).toBeUndefined();
    const up = info(n, 'g');
    expect(down?.ridePath).toBe(up.ridePath);
    expect(down?.cableLength).toBe(up.cableLength);
    expect(down?.middleProgress).toBeNull();
    expect(down?.pistes).toEqual([]);
    expect(down?.transfers).toEqual([]);
    expect(down?.inValley).toBe(false);
    expect(down?.suits).toEqual({ beginner: true, intermediate: true, expert: true });
    expect(n.liftById.get('g:down')).toBe(down);
  });

  it('Talfahrten fehlen in boardable, valleyLifts, endLift, Umstiegen und reachableLifts', () => {
    const n = net([GONDOLA, CHAIR], [CHAIR_RUN]);
    expect(n.boardable.some((b) => b.descent || isDescentId(b.lift.id))).toBe(false);
    expect(n.valleyLifts.some((b) => b.descent)).toBe(false);
    expect([...n.endLift.values()].some((b) => b.descent)).toBe(false);
    for (const b of n.boardable) expect(b.transfers.some((t) => t.to.descent)).toBe(false);
    // An der Gondel-Bergstation steigt man normal nirgends ein (die Talfahrt kennt nur der Talweg).
    expect(reachableLifts(n, terrain, GONDOLA.top).some((b) => b.descent)).toBe(false);
  });

  it('descentAllowed: false erzeugt keine Talfahrt; der Schalter ändert Signatur und Hash', () => {
    const blocked = { ...GONDOLA, descentAllowed: false };
    const n = net([blocked, CHAIR], [CHAIR_RUN]);
    expect(n.descents).toEqual([]);
    expect(n.liftById.has('g:down')).toBe(false);
    expect(net([{ ...GONDOLA, descentAllowed: true }], []).descents).toHaveLength(1);
    const open = { lifts: [GONDOLA, CHAIR], pistes: [CHAIR_RUN] };
    const closed = { lifts: [blocked, CHAIR], pistes: [CHAIR_RUN] };
    expect(networkSignature(closed)).not.toBe(networkSignature(open));
    expect(networkHash(closed)).not.toEqual(networkHash(open));
  });

  it('Gondel mit Mittelstation: eine Talfahrt ohne Halt über die ganze Linie, der Abschnitt bekommt keine', () => {
    const withMiddle = { ...GONDOLA, middle: { x: 0, z: -50 } };
    const n = net([withMiddle], []);
    expect(n.middleSections.map((m) => m.lift.id)).toEqual(['g:middle']);
    expect(n.descents.map((d) => d.lift.id)).toEqual(['g:down']);
    const down = info(n, 'g:down');
    expect(down.lift.middle).toBeUndefined();
    expect(down.cableLength).toBe(info(n, 'g').cableLength);
    const plan = buildExitPlan(n, terrain);
    // Vom Abschnitt ab der Mitte: hoch zur Bergstation, dort die eigene Talfahrt.
    expect(Number.isFinite(exitRest(plan, 'g:middle', 'beginner'))).toBe(true);
  });

  it('Ids: descentId, isDescentId, isMiddleSectionId, baseLiftId', () => {
    expect(descentId('x')).toBe('x:down');
    expect(isDescentId('x:down')).toBe(true);
    expect(isDescentId('x:middle')).toBe(false);
    expect(isMiddleSectionId('x:middle')).toBe(true);
    expect(isMiddleSectionId('x:down')).toBe(false);
    expect(baseLiftId('x:down')).toBe('x');
    expect(baseLiftId('x:middle')).toBe('x');
    expect(baseLiftId('x')).toBe('x');
  });
});

describe('Talweg-Plan', () => {
  it('Sessel mit Piste mitten am Berg: Weg über Sessel, Fußweg und Gondel-Talfahrt', () => {
    const n = net([GONDOLA, CHAIR], [CHAIR_RUN]);
    const plan = buildExitPlan(n, terrain);
    for (const skill of ['beginner', 'intermediate', 'expert'] as const) {
      const rest = exitRest(plan, 'c', skill);
      expect(Number.isFinite(rest)).toBe(true);
      // Sessel, 60 m zu Fuß, Gondel talwärts.
      expect(rest).toBeGreaterThan(exitRest(plan, 'g:down', skill));
      expect(followPlan(n, 'c', skill)).toEqual({ steps: ['c', 'g:down'], reached: true });
    }
    // Talfahrt: nur die Fahrzeit (Talstation im Tal).
    const down = info(n, 'g:down');
    expect(exitRest(plan, 'g:down', 'intermediate')).toBeCloseTo(down.cableLength / GONDOLA.speed, 6);
    // Am Pistenende (bei der Sessel-Talstation) geht es zum Sessel.
    const steps = exitStepsAt(plan, n, terrain, CHAIR_RUN.points[2] as Vec2, 'intermediate');
    expect(steps[0]?.kind === 'lift' && steps[0].info.lift.id).toBe('c');
    expect(pisteReachesValley(info(n, 'c'), 'intermediate', terrain)).toBe(false);
  });

  it('ohne Gondel gibt es keinen Weg ins Tal (Infinity), ebenso bei gesperrter Talfahrt', () => {
    const plan = buildExitPlan(net([CHAIR], [CHAIR_RUN]), terrain);
    expect(exitRest(plan, 'c', 'intermediate')).toBe(Infinity);
    const blocked = buildExitPlan(net([{ ...GONDOLA, descentAllowed: false }, CHAIR], [CHAIR_RUN]), terrain);
    expect(exitRest(blocked, 'c', 'expert')).toBe(Infinity);
    expect(exitRest(blocked, 'unbekannt', 'expert')).toBe(Infinity);
  });

  it('an der Gondel-Bergstation steht die eigene Talfahrt zur Wahl', () => {
    const n = net([GONDOLA, CHAIR], [CHAIR_RUN]);
    const plan = buildExitPlan(n, terrain);
    const steps = exitStepsAtTop(plan, n, terrain, info(n, 'g'), 'beginner');
    const own = steps.find((s) => s.kind === 'lift' && s.info.lift.id === 'g:down');
    expect(own?.kind === 'lift' && own.length).toBe(0);
    expect(steps[0]).toBe(own);
  });

  const VALLEY_RUN = (difficulty: Difficulty): Piste =>
    piste(
      'p2',
      [
        { x: -80, z: -390 },
        { x: -150, z: -50 },
        { x: -200, z: 250 },
      ],
      difficulty,
    );

  it('mit passender Talpiste ist die Piste günstiger als die Gondel', () => {
    const n = net([GONDOLA, CHAIR], [CHAIR_RUN, VALLEY_RUN('red')]);
    const plan = buildExitPlan(n, terrain);
    const chair = info(n, 'c');
    expect(pisteReachesValley(chair, 'intermediate', terrain)).toBe(true);
    const steps = exitStepsAtTop(plan, n, terrain, chair, 'intermediate');
    expect(steps[0]?.kind).toBe('piste');
    expect(steps[0]?.kind === 'piste' && steps[0].piste.piste.id).toBe('p2');
    expect(steps[0]?.rest).toBe(0);
    expect(steps.some((s) => s.kind === 'lift' && s.info.lift.id === 'g:down')).toBe(true);
    // Alle erlaubten Schritte führen zu echt kleinerer Restzeit.
    for (const s of steps) expect(s.rest).toBeLessThan(exitRest(plan, 'c', 'intermediate'));
  });

  it('Anfänger mit nur schwarzer Talpiste nimmt die Gondel, Experte die Piste', () => {
    const n = net([GONDOLA, CHAIR], [CHAIR_RUN, VALLEY_RUN('black')]);
    const plan = buildExitPlan(n, terrain);
    const chair = info(n, 'c');
    expect(pisteReachesValley(chair, 'beginner', terrain)).toBe(false);
    expect(pisteReachesValley(chair, 'expert', terrain)).toBe(true);
    const beginner = exitStepsAtTop(plan, n, terrain, chair, 'beginner');
    expect(beginner[0]?.kind === 'lift' && beginner[0].info.lift.id).toBe('g:down');
    const black = beginner.find((s) => s.kind === 'piste' && s.piste.piste.id === 'p2');
    expect(black?.cost).toBeGreaterThan(EXIT_UNSUITED_PENALTY);
    const expert = exitStepsAtTop(plan, n, terrain, chair, 'expert');
    expect(expert[0]?.kind === 'piste' && expert[0].piste.piste.id).toBe('p2');
  });

  it('Umweg über zwei Lifte: oberer Sessel ohne Umstieg zur Gondel kommt über den unteren Sessel ins Tal', () => {
    // Zweiter Sessel weit rechts, Bergstation 260 m von der Gondel entfernt; seine Piste endet am ersten Sessel.
    const far = lift('c2', 'chair6', { x: 300, z: -50 }, { x: 250, z: -300 });
    const farRun = piste('p3', [
      { x: 230, z: -280 },
      { x: 0, z: -200 },
      { x: -290, z: -120 },
    ]);
    const n = net([GONDOLA, CHAIR, far], [CHAIR_RUN, farRun]);
    const plan = buildExitPlan(n, terrain);
    expect(info(n, 'c2').transfers).toEqual([]);
    const rest = exitRest(plan, 'c2', 'intermediate');
    expect(Number.isFinite(rest)).toBe(true);
    expect(rest).toBeGreaterThan(exitRest(plan, 'c', 'intermediate'));
    expect(followPlan(n, 'c2', 'intermediate')).toEqual({ steps: ['c2', 'p3', 'c', 'g:down'], reached: true });
  });

  it('Plan je Netz zwischengespeichert', () => {
    const n = net([GONDOLA, CHAIR], [CHAIR_RUN]);
    expect(buildExitPlan(n, terrain)).toBe(buildExitPlan(n, terrain));
  });
});
