// Kredit-Fenster der Bank: Restschuld, Zins, Aufnehmen und Tilgen in Stufen.
// Ändert den Zustand nur über die Kommandos borrow und repay.
import './panel.css';
import { createCloseButton } from './close-button';
import { panelOpened, registerPanel } from './panel-manager';
import { formatMoney } from '../app/format';
import type { ViewContext } from '../app/view';
import { difficultySpec } from '../core/difficulty';
import { dailyInterest, LOAN_INTEREST_PER_DAY, LOAN_STEPS } from '../economy';

export interface LoanPanel {
  toggle(): void;
  /** Zeigt aktuelle Werte, wenn das Fenster offen ist. */
  refresh(): void;
  dispose(): void;
}

function makeButton(text: string, onClick: () => void): HTMLButtonElement {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = 'btn btn-quiet';
  node.textContent = text;
  node.addEventListener('click', () => {
    onClick();
    node.blur();
  });
  return node;
}

/** `host`: Spalte, in die das Fenster andockt (links unter der Status-Karte); ohne Angabe die Oberfläche selbst. */
export function createLoanPanel(ctx: ViewContext, host: HTMLElement = ctx.uiRoot): LoanPanel {
  const { game } = ctx;
  const economy = game.state.economy;
  const root = document.createElement('div');
  root.className = 'panel panel-loan';
  root.hidden = true;

  const title = document.createElement('h2');
  title.className = 'panel-title';
  title.textContent = 'Bank';
  const note = document.createElement('p');
  note.className = 'panel-note';
  note.textContent = `Zinsen ${(LOAN_INTEREST_PER_DAY * 100).toLocaleString('de-DE')} % pro Tag auf die Restschuld, gebucht bei Betriebsschluss. Kreditrahmen ${formatMoney(difficultySpec(ctx.game.state).loanLimit)}.`;
  const info = document.createElement('table');
  info.className = 'table table-values';
  const debtCell = document.createElement('td');
  const interestCell = document.createElement('td');
  const balanceCell = document.createElement('td');
  for (const [label, cell] of [
    ['Restschuld', debtCell],
    ['Zinsen pro Tag', interestCell],
    ['Kontostand', balanceCell],
  ] as const) {
    const tr = document.createElement('tr');
    const a = document.createElement('td');
    a.textContent = label;
    tr.append(a, cell);
    info.append(tr);
  }
  const error = document.createElement('p');
  error.className = 'panel-error';

  const run = (command: { type: 'borrow' | 'repay'; amount: number }): void => {
    const result = game.execute(command);
    error.textContent = result.ok ? '' : result.reason;
    refresh();
  };

  const borrowRow = document.createElement('div');
  borrowRow.className = 'panel-actions';
  const borrowButtons = LOAN_STEPS.map((amount) => {
    const node = makeButton(`+ ${formatMoney(amount)}`, () => run({ type: 'borrow', amount }));
    node.title = `${formatMoney(amount)} Kredit aufnehmen`;
    borrowRow.append(node);
    return { amount, node };
  });
  const repayRow = document.createElement('div');
  repayRow.className = 'panel-actions';
  const repayButtons = LOAN_STEPS.map((amount) => {
    const node = makeButton(`− ${formatMoney(amount)}`, () => run({ type: 'repay', amount }));
    node.title = `${formatMoney(amount)} tilgen`;
    repayRow.append(node);
    return { amount, node };
  });
  const repayAll = makeButton('Alles tilgen', () => run({ type: 'repay', amount: economy.loan }));
  repayRow.append(repayAll);
  const close = createCloseButton(() => {
    root.hidden = true;
  });

  const borrowLabel = document.createElement('p');
  borrowLabel.className = 'panel-sub';
  borrowLabel.textContent = 'Kredit aufnehmen';
  const repayLabel = document.createElement('p');
  repayLabel.className = 'panel-sub';
  repayLabel.textContent = 'Tilgen';
  // Die Knöpfe stehen vor dem langen Zinstext: bei niedrigem Fenster (720 px) bleiben sie ohne Blättern sichtbar.
  root.append(close, title, info, error, borrowLabel, borrowRow, repayLabel, repayRow, note);
  host.append(root);
  const unregister = registerPanel('loan', root, () => {
    root.hidden = true;
  });

  function refresh(): void {
    if (root.hidden) return;
    debtCell.textContent = formatMoney(economy.loan);
    interestCell.textContent = formatMoney(dailyInterest(economy.loan));
    balanceCell.textContent = formatMoney(economy.balance);
    const limit = difficultySpec(ctx.game.state).loanLimit;
    // Ausgegraut mit Grund im Titel; ohne Grund (aktiv) steht der übliche Titel.
    for (const { amount, node } of borrowButtons) {
      const over = economy.loan + amount > limit;
      node.disabled = over;
      node.title = over ? `Über dem Kreditrahmen von ${formatMoney(limit)}` : `${formatMoney(amount)} Kredit aufnehmen`;
    }
    for (const { amount, node } of repayButtons) {
      const noDebt = amount > economy.loan;
      node.disabled = noDebt || amount > economy.balance;
      node.title = noDebt ? 'Mehr als die Restschuld' : amount > economy.balance ? 'Nicht genug Geld auf dem Konto' : `${formatMoney(amount)} tilgen`;
    }
    repayAll.disabled = economy.loan <= 0 || economy.loan > economy.balance;
    repayAll.title = economy.loan <= 0 ? 'Keine Restschuld' : economy.loan > economy.balance ? 'Nicht genug Geld auf dem Konto' : 'Die gesamte Restschuld tilgen';
  }

  return {
    toggle() {
      root.hidden = !root.hidden;
      if (!root.hidden) panelOpened(root);
      error.textContent = '';
      refresh();
    },
    refresh,
    dispose() {
      unregister();
      root.remove();
    },
  };
}
