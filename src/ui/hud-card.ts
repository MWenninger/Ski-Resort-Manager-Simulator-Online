// Status-Karte oben links: Kontostand, Datum und Uhrzeit, Saison, Spieltempo, Kennzahlen (einklappbar), Ticketpreis und
// die Knöpfe Bank, Bilanz, Pisten und Fahren. Liest den Zustand; Aktionen gibt sie über `HudCardActions` weiter.
import { formatMoney } from '../app/format';
import { formatClock, isOpen } from '../core/day';
import { difficultySpec } from '../core/difficulty';
import type { Game } from '../core/game';
import { currentSeasonDay, formatDate, SEASON_DAYS } from '../core/season';
import type { GameSpeed } from '../core/state';
import { MAX_TICKET_PRICE, MIN_TICKET_PRICE } from '../economy';
import { arrivalsLimits } from '../economy/demand';
import { arrivalsLine } from './arrivals-text';
import { button, el, setText, stat } from './hud-dom';
import { icon, type IconName } from './icons';
import { attachSectionCollapse } from './picker-collapse';
import { OPENING_HOURS_TEXT, SEASON_RANGE_TEXT } from './rule-text';
import { formatSignedMoney, summarizeLastHour } from './stats';
import { satisfactionLevel, satisfactionText } from './warnings';

/** Höhe (px), unter der das HUD kompakt wird (nutzbar ab 1024 × 640); gleich dem `@media (max-height: …)` in `hud.css` (Test in `rule-text.test.ts`). */
export const COMPACT_HEIGHT = 700;

/** Schrittweite für den Ticketpreis in Euro. */
const TICKET_STEP = 5;

const SPEEDS: readonly { speed: GameSpeed; label: string; title: string; icon?: IconName }[] = [
  { speed: 0, label: 'Pause', title: 'Pause (Leertaste)', icon: 'pause' },
  { speed: 1, label: '1×', title: 'Normale Geschwindigkeit' },
  { speed: 3, label: '3×', title: 'Dreifache Geschwindigkeit' },
  { speed: 5, label: '5×', title: 'Fünffache Geschwindigkeit' },
  { speed: 10, label: '10×', title: 'Zehnfache Geschwindigkeit' },
];

/** Was die Karte nicht selbst erledigt: Tempo und Preis ändern, Fenster der Knopfreihe umschalten. */
export interface HudCardActions {
  setSpeed(speed: GameSpeed): void;
  changePrice(delta: number): void;
  togglePanel(panel: 'loan' | 'day' | 'pisteTypes'): void;
  /** Fahrmodus starten (Knopf „Fahren“). */
  startDriving(): void;
}

export interface HudCard {
  /** Die Karte (`card hud-card`) für die linke Spalte. */
  root: HTMLElement;
  /** Werte aus dem Zustand setzen (aus dem 0,2-s-Takt des HUD). */
  update(): void;
}

export function createHudCard(game: Game, actions: HudCardActions): HudCard {
  const state = game.state;
  const card = el('div', 'card hud-card');
  const balanceBox = el('div', 'stat');
  const balanceLabel = el('span', 'stat-label');
  balanceLabel.append(icon('coin'), 'Kontostand');
  balanceBox.append(balanceLabel);
  const balance = el('span', 'hud-balance');
  balanceBox.append(balance);
  const clock = el('span', 'hud-clock');
  clock.title = `Datum und Uhrzeit (Skibetrieb ${OPENING_HOURS_TEXT})`;
  const clockText = el('span', '');
  clock.append(icon('clock'), clockText);
  const seasonRow = el('div', 'hud-season');
  seasonRow.title = `Wintersaison: ${SEASON_RANGE_TEXT} · Schwierigkeit: ${difficultySpec(game.state).label}`;
  const seasonText = el('span', 'hud-season-text');
  const seasonBar = el('div', 'hud-season-bar');
  const seasonFill = el('div', 'hud-season-fill');
  seasonBar.append(seasonFill);
  seasonRow.append(seasonText, seasonBar);

  const income = stat('Einnahmen / Std.', 'hud-plus', 'coin');
  const expenses = stat('Ausgaben / Std.', 'hud-minus', 'coin');
  const guests = stat('Gäste im Gebiet', '', 'person');
  const arrivals = stat('Ankünfte / Std.', '', 'person');
  const satisfaction = stat('Zufriedenheit', '', 'smile');
  satisfaction.root.title = 'Durchschnittliche Stimmung der Gäste; beeinflusst, wie viele Gäste kommen';
  // Zeile „Andrang begrenzt durch …“: nur sichtbar, wenn etwas den Andrang bremst (arrivalsLine)
  const limit = el('div', 'stat hud-limit');
  limit.hidden = true;
  const limitLabelNode = el('span', 'stat-label');
  const limitLabel = el('span', '');
  limitLabelNode.append(icon('warning'), limitLabel);
  const limitValue = el('span', 'stat-value hud-limit-value');
  limit.append(limitLabelNode, limitValue);
  const grid = el('div', 'hud-grid');
  grid.append(income.root, expenses.root, guests.root, arrivals.root, satisfaction.root, limit);
  // Kennzahlen einklappbar (Zustand nur im Speicher der Oberfläche, nicht im Spielstand)
  const statsHead = el('div', 'hud-section-head');
  const statsToggle = el('button', 'btn btn-ghost btn-icon');
  statsToggle.type = 'button';
  statsHead.append(el('span', '', 'Kennzahlen'), statsToggle);
  // Kompakte Stufe (niedriges Fenster): Kennzahlen zunächst eingeklappt, damit Karte und Fenster nicht überlappen
  attachSectionCollapse('hud-stats', 'Kennzahlen', grid, statsToggle, window.innerHeight < COMPACT_HEIGHT);

  const ticketRow = el('div', 'hud-row');
  ticketRow.append(el('span', 'hud-row-label', 'Ticketpreis'));
  const ticketValue = el('span', 'hud-ticket-value');
  const ticketDownTitle = `Ticketpreis um ${TICKET_STEP} € senken`;
  const ticketUpTitle = `Ticketpreis um ${TICKET_STEP} € erhöhen`;
  const ticketDown = button('btn btn-icon', null, ticketDownTitle, () => actions.changePrice(-TICKET_STEP), 'minus');
  const ticketUp = button('btn btn-icon', null, ticketUpTitle, () => actions.changePrice(TICKET_STEP), 'plus');
  ticketRow.append(ticketDown, ticketValue, ticketUp);

  const speedGroup = el('div', 'segmented segmented-fill');
  speedGroup.setAttribute('role', 'group');
  speedGroup.setAttribute('aria-label', 'Spieltempo');
  speedGroup.dataset.intro = 'speed';
  const speedButtons = SPEEDS.map(({ speed, label, title, icon: iconName }) => {
    // Pause hat nur ein Symbol (aria-label = Titel), die übrigen Stufen zeigen ihre Zahl.
    const node = iconName
      ? button('btn', null, title, () => actions.setSpeed(speed), iconName)
      : button('btn', label, title, () => actions.setSpeed(speed));
    speedGroup.append(node);
    return { speed, node };
  });

  // Bank-Fenster, Tagesbilanz, Pisten und Fahren (die Schuld steht nur im Bank-Fenster, UI-2)
  const bankRow = el('div', 'hud-row');
  const bankGroup = el('div', 'hud-group hud-group-fill');
  const bankButton = button('btn', 'Bank', 'Kredit aufnehmen oder tilgen', () => actions.togglePanel('loan'));
  const summaryButton = button('btn', 'Bilanz', 'Tagesbilanz', () => actions.togglePanel('day'));
  const pistesButton = button('btn', 'Pisten', 'Pisten nach Art: Anzahl, Länge, Belegung', () => actions.togglePanel('pisteTypes'));
  const driveButton = button('btn', 'Fahren', 'Selbst Ski fahren; „Zurück zum Bauen“ oder Escape führt zurück', () => actions.startDriving());
  driveButton.dataset.intro = 'drive';
  bankGroup.append(bankButton, summaryButton, pistesButton, driveButton);
  bankRow.append(bankGroup);

  // Reihenfolge nach Wichtigkeit: Geld, Zeit und Saison, Tempo, Kennzahlen, Ticketpreis, Knöpfe.
  card.append(balanceBox, clock, seasonRow, speedGroup, statsHead, grid, ticketRow, bankRow);

  return {
    root: card,
    update() {
      const { economy } = state;
      setText(balance, formatMoney(economy.balance));
      balance.classList.toggle('hud-negative', economy.balance < 0);
      const flow = summarizeLastHour(economy.history, state.time);
      setText(income.value, formatSignedMoney(flow.income));
      setText(expenses.value, flow.expenses === 0 ? formatMoney(0) : formatSignedMoney(-flow.expenses));
      setText(guests.value, String(state.guests.length));
      setText(arrivals.value, state.season.ended ? '–' : String(Math.round(economy.arrivalsPerHour)));
      setText(satisfaction.value, satisfactionText(state.satisfaction));
      satisfaction.value.className = `stat-value hud-sat-${satisfactionLevel(state.satisfaction)}`;
      const limitLine = arrivalsLine(arrivalsLimits(state));
      limit.hidden = state.season.ended || !limitLine.visible;
      if (!limit.hidden) {
        setText(limitLabel, limitLine.label);
        setText(limitValue, limitLine.value);
        if (limit.title !== limitLine.title) limit.title = limitLine.title;
      }
      const day = currentSeasonDay(state);
      // Außerhalb der Öffnungszeit kommen keine Gäste und es läuft kein Lift: das steht sichtbar neben der Uhr.
      setText(clockText, `${formatDate(day)} · ${formatClock(state.time)}${isOpen(state.time) ? '' : ' · geschlossen'}`);
      setText(seasonText, `Saison ${state.season.number} · Tag ${day}/${SEASON_DAYS}`);
      seasonFill.style.width = `${(day / SEASON_DAYS) * 100}%`;
      setText(ticketValue, formatMoney(economy.ticketPrice));
      // Ausgegraut mit Grund im Titel (und im aria-label)
      const atMin = economy.ticketPrice <= MIN_TICKET_PRICE;
      const atMax = economy.ticketPrice >= MAX_TICKET_PRICE;
      ticketDown.disabled = atMin;
      ticketUp.disabled = atMax;
      ticketDown.title = atMin ? `Der Mindestpreis ${formatMoney(MIN_TICKET_PRICE)} ist erreicht` : ticketDownTitle;
      ticketUp.title = atMax ? `Der Höchstpreis ${formatMoney(MAX_TICKET_PRICE)} ist erreicht` : ticketUpTitle;
      ticketDown.setAttribute('aria-label', ticketDown.title);
      ticketUp.setAttribute('aria-label', ticketUp.title);
      for (const { speed, node } of speedButtons) {
        const active = state.speed === speed;
        node.classList.toggle('is-active', active);
        node.setAttribute('aria-pressed', String(active));
      }
    },
  };
}
