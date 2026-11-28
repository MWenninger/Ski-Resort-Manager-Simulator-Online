// Auswahl des Schwierigkeitsgrads beim neuen Spiel: drei gleich große Karten mit den Kennzahlen,
// Abbrechen führt zurück. Tastatur wie bei allen Dialogen (dialog-keys.ts).
import { DIFFICULTIES, DIFFICULTY_ORDER, type DifficultySpec, type GameDifficulty } from '../core/difficulty';
import { openModal } from '../ui/modal-stack';
import { trapDialogFocus } from './dialog-keys';
import { formatMoney } from './format';

/** Abweichung eines Faktors vom Normalwert 1 als Text: „normal“, „+50 %“, „−15 %“. */
export function formatFactorChange(factor: number): string {
  const percent = Math.round((factor - 1) * 100);
  if (percent === 0) return 'normal';
  return percent > 0 ? `+${percent} %` : `−${-percent} %`;
}

/** Kennzahlen einer Stufe als Zeilen „Beschriftung / Wert“ für die Karte. */
export function difficultyFacts(spec: DifficultySpec): { label: string; value: string }[] {
  return [
    { label: 'Startkapital', value: formatMoney(spec.startBalance) },
    { label: 'Betriebskosten', value: formatFactorChange(spec.operatingCostFactor) },
    { label: 'Gäste', value: formatFactorChange(spec.demandFactor) },
    { label: 'Kredit bis', value: formatMoney(spec.loanLimit) },
  ];
}

/** Liefert die Wahl oder null bei Abbrechen (Knopf, Escape). */
export function showDifficultyChoice(host: HTMLElement): Promise<GameDifficulty | null> {
  return openModal<GameDifficulty | null>({
    host,
    kind: 'difficulty',
    boxClass: 'difficulty-dialog',
    cancel: { value: null },
    build: (box, done) => {
      const heading = document.createElement('h2');
      heading.textContent = 'Wie hart soll die Wirtschaft sein?';
      box.append(heading);

      const cards = document.createElement('div');
      cards.className = 'difficulty-cards';
      for (const key of DIFFICULTY_ORDER) {
        const spec = DIFFICULTIES[key];
        const option = document.createElement('button');
        option.type = 'button';
        option.className = key === 'easy' ? 'btn btn-option btn-primary difficulty-card' : 'btn btn-option difficulty-card';
        const name = document.createElement('span');
        name.className = 'difficulty-name';
        name.textContent = spec.label;
        option.append(name);
        for (const fact of difficultyFacts(spec)) {
          const line = document.createElement('span');
          line.className = 'difficulty-fact';
          const label = document.createElement('span');
          label.textContent = fact.label;
          const value = document.createElement('span');
          value.className = 'difficulty-value';
          value.textContent = fact.value;
          line.append(label, value);
          option.append(line);
        }
        option.addEventListener('click', () => done(key));
        cards.append(option);
      }
      box.append(cards);
      const row = document.createElement('div');
      row.className = 'dialog-buttons';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'btn';
      cancel.textContent = 'Abbrechen';
      cancel.addEventListener('click', () => done(null));
      row.append(cancel);
      box.append(row);
    },
    // Pfeiltasten wählen die Stufe, Enter bestätigt; vorbelegt ist „Leicht“.
    focus: (box) => trapDialogFocus(box, box.querySelector<HTMLButtonElement>('button.btn-primary')),
  });
}
