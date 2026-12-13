// Oberfläche der Sitzung: Kontostand, Einnahmen/Ausgaben, Gäste, Zeit, Tempo,
// Ticketpreis und die Werkzeugleiste. Liest den Zustand; ändert ihn nur über
// ctx.game.execute(command). Die Kürzel L/P/B/I und Escape wertet src/camera/ aus,
// die Leertaste (Pause/1×) wertet dieses Modul aus. Dieses Modul verdrahtet nur:
// Karte (`hud-card.ts`), Bau-Menü und Leiste (`build-menu.ts`), Meldungen (`hud-toasts.ts`),
// Warnungen und die Fenster (Bank, Bilanz, Pisten, Info, Auswahlfenster).
import './hud.css';
import type { ToolId, ViewFactory } from '../app/view';
import type { GameSpeed } from '../core/state';
import { MAX_TICKET_PRICE, MIN_TICKET_PRICE } from '../economy';
import { createBuildMenu } from './build-menu';
import { createDaySummaryPanel } from './day-summary';
import { button, el } from './hud-dom';
import { createHudCard } from './hud-card';
import { createHudToasts } from './hud-toasts';
import { icon } from './icons';
import { createInfoPanel } from './info-panel';
import { createHutPicker } from './hut-picker';
import { createLiftPicker } from './lift-picker';
import { createPistePicker } from './piste-picker';
import { createTerraformPicker } from './terraform-picker';
import { createLoanPanel } from './loan';
import { openModalCount } from './modal-stack';
import { createPauseBand } from './pause-band';
import { PANEL_SIDE } from './panel-layout';
import { createPisteTypesPanel } from './piste-types';
import { createUndoButton } from './undo-button';
import { isUndoKey as isUndoKeyEvent } from './undo-model';
import { computeWarnings, visibleWarnings, MAX_VISIBLE_WARNINGS, type GiveUpRecord } from './warnings';

// Bestehende Importe (Tests, andere Dateien) lesen diese Namen weiter aus dem Modul.
export { categoryOfTool, keyForTool, TOOLBAR_TOOLS } from './build-menu';
export { COMPACT_HEIGHT } from './hud-card';

/** So viele Abreise-Gründe (Aufgeber) werden für die Auswertung gemerkt. */
const MAX_GIVE_UPS = 50;
/** So oft (echte Sekunden) werden die Anzeigewerte höchstens neu gesetzt. */
const REFRESH_INTERVAL = 0.2;

function isTextInput(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

export const createHud: ViewFactory = (ctx) => {
  const { game, tools } = ctx;
  const state = game.state;

  // Die Teile rufen `refresh` erst nach dem Aufbau auf (Klicks, Ereignisse); `refresh` steht weiter unten.
  const toasts = createHudToasts(game, () => refresh());

  const setSpeed = (speed: GameSpeed): void => {
    game.execute({ type: 'setSpeed', speed });
    refresh();
  };

  const changePrice = (delta: number): void => {
    const price = Math.min(MAX_TICKET_PRICE, Math.max(MIN_TICKET_PRICE, state.economy.ticketPrice + delta));
    const result = game.execute({ type: 'setTicketPrice', price });
    if (!result.ok) toasts.push(result.reason, 'info');
    refresh();
  };

  // Karte oben links
  const card = createHudCard(game, {
    setSpeed,
    changePrice,
    togglePanel: (panel) => (panel === 'loan' ? loanPanel : panel === 'day' ? daySummary : pisteTypes).toggle(),
    // Der Startpunkt (nächster Zubringer, sonst Parkplatz) wird von der Fahr-Ansicht gewählt.
    startDriving: () => {
      if (ctx.modalOpen() || ctx.drive.active) return;
      ctx.drive.enter();
    },
  });
  const warningBox = el('div', 'hud-warnings');
  // Linke Spalte: Status-Karte, darunter Warnungen und Geld-Meldungen, darunter die Fenster Bilanz, Bank und Pisten.
  // Der feste Teil (Karte) liegt oben und verschiebt sich nie; was wechselt, hängt darunter.
  const below = el('div', 'hud-below');
  below.append(warningBox, toasts.box);
  const leftColumn = el('div', 'hud-left');
  leftColumn.append(card.root, below);

  // Werkzeugleiste unten Mitte und rechte Spalte oben: Bau-Menü, darunter das Auswahlfenster des aktiven Werkzeugs.
  const buildMenu = createBuildMenu(tools);
  const rightColumn = el('div', 'hud-right');
  rightColumn.append(buildMenu.menu);
  // Rückgängig (letzter Bau): Knopf rechts in der Werkzeugleiste, nur sichtbar, solange er möglich ist.
  const undo = createUndoButton(game, (text) => toasts.push(text, 'info'), () => refresh());
  buildMenu.toolbar.append(undo.node);
  ctx.uiRoot.append(leftColumn, buildMenu.toolbar, rightColumn);
  const pauseBand = createPauseBand(ctx.uiRoot);
  // Auswahlfenster (Lifttyp, Piste, Gelände) unter dem Menü, nur bei aktivem Werkzeug sichtbar.
  const liftPicker = createLiftPicker(rightColumn, tools, game);
  const hutPicker = createHutPicker(rightColumn, tools, game);
  const pistePicker = createPistePicker(rightColumn, tools);
  const terraformPicker = createTerraformPicker(rightColumn, tools);
  // Fenster docken am Rand an: Bilanz, Bank, Pisten links, Info rechts unter dem Bau-Menü.
  const columnFor = (id: keyof typeof PANEL_SIDE): HTMLElement => (PANEL_SIDE[id] === 'left' ? leftColumn : rightColumn);
  const loanPanel = createLoanPanel(ctx, columnFor('loan'));
  const daySummary = createDaySummaryPanel(ctx, columnFor('day'));
  const pisteTypes = createPisteTypesPanel(ctx, columnFor('pisteTypes'));
  const infoPanel = createInfoPanel(ctx, columnFor('info'));
  const giveUps: GiveUpRecord[] = [];

  let warningKey = '';
  let warningsExpanded = false;
  const renderWarnings = (): void => {
    const warnings = computeWarnings(state, giveUps, ctx.terrain);
    const key = `${warningsExpanded}|${warnings.map((w) => `${w.level}:${w.text}`).join('|')}`;
    if (key === warningKey) return;
    warningKey = key;
    const { shown, hidden } = visibleWarnings(warnings, warningsExpanded);
    const nodes: HTMLElement[] = shown.map((w) => {
      const notice = el('div', `notice notice-${w.level}`);
      notice.title = w.text;
      notice.append(icon('warning'), el('span', '', w.text));
      return notice;
    });
    // Mehr als drei: „+ n weitere“ klappt alle auf, „Weniger anzeigen“ wieder zu.
    if (hidden > 0 || (warningsExpanded && warnings.length > MAX_VISIBLE_WARNINGS)) {
      const label = warningsExpanded ? 'Weniger anzeigen' : `+ ${hidden} weitere`;
      const title = warningsExpanded ? 'Nur die wichtigsten Warnungen zeigen' : 'Alle Warnungen anzeigen';
      const more = button('btn btn-ghost hud-warnings-more', label, title, () => {
        warningsExpanded = !warningsExpanded;
        renderWarnings();
      });
      more.setAttribute('aria-expanded', String(warningsExpanded));
      nodes.push(more);
    }
    warningBox.replaceChildren(...nodes);
  };

  const refresh = (): void => {
    card.update();
    undo.refresh();
    // Menü-Knöpfe mit festem Kaufpreis ausgrauen (im Takt und bei jeder Meldung).
    buildMenu.applyBalance(state.economy.balance);
    renderWarnings();
    infoPanel.refresh();
    daySummary.refresh();
    loanPanel.refresh();
    pisteTypes.refresh();
    pauseBand.update(state.speed, state.time);
  };

  // Ereignisse: Aufgeber für die Warnungen, Tempo; die Geld-Meldungen zu Bau und Abriss kommen aus `hud-toasts.ts`
  // (Buchung kommt von src/economy/).
  const unsubscribe: (() => void)[] = [
    game.events.on('guestGaveUp', (event) => {
      giveUps.push({ time: state.time, reason: event.reason, ...(event.skill ? { skill: event.skill } : {}) });
      while (giveUps.length > MAX_GIVE_UPS) giveUps.shift();
    }),
    game.events.on('speedChanged', refresh),
    tools.onChange((active: ToolId) => buildMenu.refreshTools(active)),
  ];

  // Leertaste: Pause <-> 1×
  const onKeyDown = (event: KeyboardEvent): void => {
    // Strg/Cmd+Z: letzten Bau rückgängig machen (nicht beim Tippen und nicht bei offenem Dialog).
    if (!ctx.drive.active && isUndoKeyEvent(event) && !event.repeat && !isTextInput(event.target) && openModalCount() === 0) {
      undo.handleKey(event);
      return;
    }
    if (ctx.drive.active) return;
    if (event.code !== 'Space' || event.repeat) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (isTextInput(event.target)) return;
    if (openModalCount() > 0) return;
    event.preventDefault();
    setSpeed(state.speed === 0 ? 1 : 0);
  };
  window.addEventListener('keydown', onKeyDown);

  refresh();
  buildMenu.refreshTools(tools.active);

  let sinceRefresh = 0;
  return {
    name: 'hud',
    update(frameSeconds) {
      toasts.update(frameSeconds);
      sinceRefresh += frameSeconds;
      if (sinceRefresh < REFRESH_INTERVAL) return;
      sinceRefresh = 0;
      refresh();
    },
    dispose() {
      window.removeEventListener('keydown', onKeyDown);
      for (const off of unsubscribe) off();
      toasts.dispose();
      pauseBand.dispose();
      leftColumn.remove();
      buildMenu.toolbar.remove();
      rightColumn.remove();
      liftPicker.dispose();
      hutPicker.dispose();
      pistePicker.dispose();
      terraformPicker.dispose();
      loanPanel.dispose();
      daySummary.dispose();
      pisteTypes.dispose();
      infoPanel.dispose();
    },
  };
};
