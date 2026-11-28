import { describe, expect, it } from 'vitest';
import { targetArrivalsPerHour } from '../economy/demand';
import { createEconomyModule } from '../economy';
import { createNewGameState } from '../app/sim-setup';
import { DIFFICULTIES, DIFFICULTY_ORDER, difficultySpec } from './difficulty';
import { createFixtureGame } from './testing/fixture';

describe('Schwierigkeitsgrad', () => {
  it('Stufen werden härter: weniger Geld, höhere Kosten, weniger Andrang, kleinerer Kreditrahmen', () => {
    const [easy, medium, hard] = DIFFICULTY_ORDER.map((key) => DIFFICULTIES[key]);
    for (const [a, b] of [[easy, medium], [medium, hard]] as const) {
      expect(b!.startBalance).toBeLessThan(a!.startBalance);
      expect(b!.operatingCostFactor).toBeGreaterThan(a!.operatingCostFactor);
      expect(b!.demandFactor).toBeLessThan(a!.demandFactor);
      expect(b!.loanLimit).toBeLessThan(a!.loanLimit);
    }
  });

  it('„leicht“ ist der bisherige Stand (2,5 Mio. €, Faktoren 1)', () => {
    expect(DIFFICULTIES.easy).toMatchObject({ startBalance: 2_500_000, operatingCostFactor: 1, demandFactor: 1, loanLimit: 3_000_000 });
  });

  it('neues Spiel: Startkapital und Stufe stehen im Zustand; ohne Angabe „leicht“', () => {
    expect(createNewGameState(1).difficulty).toBe('easy');
    const hard = createNewGameState(1, 'hard');
    expect(hard.difficulty).toBe('hard');
    expect(hard.economy.balance).toBe(DIFFICULTIES.hard.startBalance);
    expect(difficultySpec({})).toBe(DIFFICULTIES.easy);
  });

  it('Andrang skaliert mit dem Faktor der Stufe', () => {
    const { state } = createFixtureGame();
    const easy = targetArrivalsPerHour({ ...state, difficulty: 'easy' });
    expect(easy).toBeGreaterThan(0);
    expect(targetArrivalsPerHour({ ...state, difficulty: 'hard' })).toBeCloseTo(easy * DIFFICULTIES.hard.demandFactor, 6);
  });

  it('Kreditrahmen folgt der Stufe', () => {
    const game = createFixtureGame();
    game.register(createEconomyModule());
    game.state.difficulty = 'hard';
    expect(game.execute({ type: 'borrow', amount: DIFFICULTIES.hard.loanLimit + 1 }).ok).toBe(false);
    expect(game.execute({ type: 'borrow', amount: DIFFICULTIES.hard.loanLimit }).ok).toBe(true);
  });
});
