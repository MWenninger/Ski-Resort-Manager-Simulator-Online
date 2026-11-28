// Info-Fenster zum Werkzeug „Info“: Klick auf Lift, Piste, Hütte, Hotel, Garage oder Parkplatz zeigt Auslastung live, Kapazität und
// bei Liften den Zubringer-Schalter und den Ausbau; beim Parkplatz und beim Hotel Belegung und Ausbau. Ändert den Zustand nur über die
// Kommandos setFeeder, setDescent, upgradeLift, upgradeParking, upgradeHotel, upgradeHut, buyCat, sellCat und renameObject.
// Die Zeilen (reine Daten) stehen in `info-rows.ts`; hier nur das Fenster. Die Namen werden für bestehende Importe weitergereicht.
import './panel.css';
import { createCloseButton } from './close-button';
import { panelOpened, registerPanel } from './panel-manager';
import { formatMoney } from '../app/format';
import type { InfoSelection, ViewContext } from '../app/view';
import type { Command, CommandResult } from '../core/commands';
import { PARKING_UPGRADE_STEP, parkingGuestCount } from '../core/parking';
import { HOTEL_BED_STEP, bedsInUse, occupiedBeds, totalBeds } from '../core/hotel';
import { hutName, liftName, MAX_NAME_LENGTH, pisteName } from '../core/names';
import type { LiftType } from '../core/state';
import { totalCats, CAT_COST, CAT_METERS_PER_NIGHT, catSellValue, pisteInAnyGarageRange, pisteInGarageRange } from '../core/garage';
import { garageLoads, pistesWithoutGarage } from '../core/grooming';
import { garageLoadRows } from './garage-load';
import { hutMaxLevel, hutSpec, hutUpgradeSeats } from '../core/huts';
import { LIFT_UPGRADE_TARGETS } from '../core/lifts';
import { LIFT_TYPE_SPECS } from '../resort';
import { hasDescent } from '../core/lift-ids';
import { connectionsOf, pisteUsage } from '../skiers';
import { NUMBER_FORMAT } from '../core/format';
import {
  GARAGE_HINT,
  garageInfoRows,
  hasDescentSwitch,
  hotelInfoRows,
  hutInfoRows,
  liftGuestCounts,
  liftInfoRows,
  parkingInfoRows,
  pisteInfoRows,
  type InfoRow,
} from './info-rows';

export * from './info-rows';

export interface InfoPanel {
  dispose(): void;
  /** Werte auffrischen (aus dem Bildtakt des HUD). */
  refresh(): void;
}

/** Bedienelemente des gerade gebauten Fensters; `emptyHandles()` ist der Zustand ohne Fenster. */
interface Handles {
  cells: HTMLElement[];
  feederBox: HTMLInputElement | null;
  descentBox: HTMLInputElement | null;
  upgradeButton: HTMLButtonElement | null;
  buyCatButton: HTMLButtonElement | null;
  sellCatButton: HTMLButtonElement | null;
  garageHint: HTMLElement | null;
  /** Ausbau-Knöpfe eines Lifts, je möglichem Ziel-Typ einer (nicht erlaubte werden versteckt). */
  liftUpgradeButtons: { type: LiftType; node: HTMLButtonElement }[];
  errorLine: HTMLElement | null;
  titleElement: HTMLElement | null;
  nameInput: HTMLInputElement | null;
}

function emptyHandles(): Handles {
  return {
    cells: [],
    feederBox: null,
    descentBox: null,
    upgradeButton: null,
    buyCatButton: null,
    sellCatButton: null,
    garageHint: null,
    liftUpgradeButtons: [],
    errorLine: null,
    titleElement: null,
    nameInput: null,
  };
}

/** `host`: Spalte, in die das Fenster andockt (rechts unter dem Bau-Menü); ohne Angabe die Oberfläche selbst. */
export function createInfoPanel(ctx: ViewContext, host: HTMLElement = ctx.uiRoot): InfoPanel {
  const { game, tools } = ctx;
  const state = game.state;
  const root = document.createElement('div');
  root.className = 'panel info-panel';
  root.hidden = true;
  host.append(root);

  let current: InfoSelection | null = null;
  let h: Handles = emptyHandles();

  const rowsFor = (selection: InfoSelection): InfoRow[] | null => {
    if (selection.kind === 'lift') {
      const lift = state.lifts.find((l) => l.id === selection.id);
      if (!lift) return null;
      // Schlange an der Talstation und ggf. an der Mittelstation zusammen; die Talfahrt hat eine eigene Zeile.
      const { queue, descent } = liftGuestCounts(state.guests, lift.id);
      return liftInfoRows(lift, state.time, queue, connectionsOf(state, ctx.terrain, lift.id), descent);
    }
    if (selection.kind === 'piste') {
      const piste = state.pistes.find((p) => p.id === selection.id);
      if (!piste) return null;
      return pisteInfoRows(piste, state.time, 0, connectionsOf(state, ctx.terrain, piste.id), totalCats(state.garages), pisteInAnyGarageRange(piste, state.garages), state.garages.filter((g) => pisteInGarageRange(piste, g)).reduce((sum, g) => sum + g.cats, 0), pisteUsage(state.guests, state.pistes).get(piste.id));
    }
    if (selection.kind === 'garage') {
      const garage = state.garages.find((g) => g.id === selection.id);
      if (!garage) return null;
      const load = garageLoads(state.pistes, state.garages).find((l) => l.garageId === garage.id);
      if (!load) return garageInfoRows(garage);
      const covered = new Set(load.covered);
      return garageInfoRows(garage, garageLoadRows(load, state.pistes.filter((p) => covered.has(p.id)), pistesWithoutGarage(state.pistes, state.garages)));
    }
    if (selection.kind === 'parking') return state.parking ? parkingInfoRows(state.parking, parkingGuestCount(state.guests)) : null;
    if (selection.kind === 'hotel') {
      const hotel = state.hotels.find((x) => x.id === selection.id);
      if (!hotel) return null;
      const used = bedsInUse(state.guests);
      return hotelInfoRows(hotel, used.get(hotel.id) ?? 0, occupiedBeds(state.hotels, state.guests), totalBeds(state.hotels));
    }
    const hut = state.huts.find((x) => x.id === selection.id);
    if (!hut) return null;
    const eating = state.guests.filter((g) => g.activity.kind === 'eating' && g.activity.hutId === hut.id).length;
    return hutInfoRows(hut, eating);
  };

  const titleFor = (selection: InfoSelection): string => {
    if (selection.kind === 'lift') {
      const lift = state.lifts.find((l) => l.id === selection.id);
      return lift ? liftName(lift) : 'Lift';
    }
    if (selection.kind === 'piste') {
      const piste = state.pistes.find((p) => p.id === selection.id);
      return piste ? pisteName(piste) : 'Piste';
    }
    if (selection.kind === 'garage') return state.garages.find((g) => g.id === selection.id)?.name ?? 'Garage';
    if (selection.kind === 'hotel') return state.hotels.find((x) => x.id === selection.id)?.name ?? 'Hotel';
    if (selection.kind === 'parking') return 'Parkplatz';
    const hut = state.huts.find((x) => x.id === selection.id);
    return hut ? hutName(hut) : 'Hütte';
  };

  const hide = (): void => {
    current = null;
    root.hidden = true;
    root.replaceChildren();
    h = emptyHandles();
  };

  /** Führt ein Kommando aus; eine Ablehnung steht in der Fehlerzeile des Fensters. */
  const run = (command: Command): CommandResult => {
    const result = game.execute(command);
    if (h.errorLine) h.errorLine.textContent = result.ok ? '' : result.reason;
    return result;
  };

  /** Ruhiger Knopf (`btn-quiet`), der ein Kommando ausführt und den Fokus abgibt; `refreshAfter` frischt das Fenster gleich auf. */
  const actionButton = (command: () => Command, refreshAfter: boolean): HTMLButtonElement => {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = 'btn btn-quiet';
    node.addEventListener('click', () => {
      run(command());
      node.blur();
      if (refreshAfter) update();
    });
    return node;
  };

  /** Zeile mit Kontrollkästchen (`panel-check`); die Änderung führt das Kommando mit dem neuen Wert aus. */
  const checkRow = (text: string, command: (checked: boolean) => Command, refreshAfter: boolean): HTMLInputElement => {
    const label = document.createElement('label');
    label.className = 'panel-check';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.addEventListener('change', () => {
      run(command(box.checked));
      box.blur();
      if (refreshAfter) update();
    });
    const span = document.createElement('span');
    span.textContent = text;
    label.append(box, span);
    root.append(label);
    return box;
  };

  /** Umbenennen: Enter oder Verlassen des Feldes übernimmt den Namen. */
  const addRenameRow = (selection: InfoSelection): void => {
    const row = document.createElement('div');
    row.className = 'panel-rename';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'panel-input';
    input.maxLength = MAX_NAME_LENGTH;
    input.value = titleFor(selection);
    input.setAttribute('aria-label', 'Name');
    const commit = (): void => {
      const result = run({ type: 'renameObject', id: selection.id, name: input.value });
      if (!result.ok) input.value = titleFor(selection);
      update();
    };
    input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Enter') {
        commit();
        input.blur();
      } else if (event.key === 'Escape') {
        input.value = titleFor(selection);
        input.blur();
      }
    });
    input.addEventListener('change', commit);
    row.append(input);
    h.nameInput = input;
    root.append(row);
  };

  /** Bedienelemente je Anlagenart unter der Tabelle. */
  const addActions = (selection: InfoSelection): void => {
    const id = selection.id;
    if (selection.kind === 'lift') {
      h.feederBox = checkRow('Zubringer (hier starten neue Gäste)', (feeder) => ({ type: 'setFeeder', liftId: id, feeder }), false);
      const liftNow = state.lifts.find((l) => l.id === id);
      if (liftNow && hasDescentSwitch(liftNow)) {
        h.descentBox = checkRow('Talfahrt erlaubt (Heimgehende fahren talwärts mit)', (allowed) => ({ type: 'setDescent', liftId: id, allowed }), true);
      }
      // Je ein Knopf für jeden Typ, auf den ein Lift ausgebaut werden kann; update() zeigt nur die erlaubten.
      const targets = new Set<LiftType>(Object.values(LIFT_UPGRADE_TARGETS).flat());
      for (const type of targets) {
        const node = actionButton(() => ({ type: 'upgradeLift', liftId: id, toType: type }), true);
        root.append(node);
        h.liftUpgradeButtons.push({ type, node });
      }
    } else if (selection.kind === 'garage') {
      const hint = document.createElement('p');
      hint.className = 'panel-note';
      root.append(hint);
      h.garageHint = hint;
      h.buyCatButton = actionButton(() => ({ type: 'buyCat', garageId: id }), true);
      root.append(h.buyCatButton);
      h.sellCatButton = actionButton(() => ({ type: 'sellCat', garageId: id }), true);
      root.append(h.sellCatButton);
    } else if (selection.kind === 'parking') {
      h.upgradeButton = actionButton(() => ({ type: 'upgradeParking' }), false);
      root.append(h.upgradeButton);
    } else if (selection.kind === 'hotel') {
      h.upgradeButton = actionButton(() => ({ type: 'upgradeHotel', hotelId: id }), false);
      root.append(h.upgradeButton);
    } else if (selection.kind === 'hut' && hutSpec(state.huts.find((x) => x.id === id)?.type ?? 'lodge').upgradeCost > 0) {
      h.upgradeButton = actionButton(() => ({ type: 'upgradeHut', hutId: id }), false);
      root.append(h.upgradeButton);
    }
  };

  const build = (selection: InfoSelection): void => {
    const rows = rowsFor(selection);
    if (!rows) {
      hide();
      return;
    }
    current = selection;
    panelOpened(root);
    root.replaceChildren();
    h = emptyHandles();
    const title = document.createElement('h2');
    title.className = 'panel-title';
    title.textContent = titleFor(selection);
    h.titleElement = title;
    root.append(title);
    if (selection.kind === 'lift' || selection.kind === 'piste' || selection.kind === 'garage' || selection.kind === 'hut' || selection.kind === 'hotel') addRenameRow(selection);
    const table = document.createElement('table');
    table.className = 'table table-values';
    for (const row of rows) {
      const tr = document.createElement('tr');
      const a = document.createElement('td');
      a.textContent = row.label;
      const b = document.createElement('td');
      tr.append(a, b);
      table.append(tr);
      h.cells.push(b);
    }
    root.append(table);
    addActions(selection);
    h.errorLine = document.createElement('p');
    h.errorLine.className = 'panel-error';
    root.append(h.errorLine);
    root.append(createCloseButton(() => tools.select(null)));
    root.hidden = false;
    update();
  };

  /** Ein Knopf nach dem Ergebnis von `quote`: Text, ob wählbar, Tooltip mit dem Grund der Ablehnung. */
  const applyQuote = (node: HTMLButtonElement, quote: { ok: boolean; reason?: string }, text: string): void => {
    node.textContent = text;
    node.disabled = !quote.ok;
    node.title = quote.ok ? '' : (quote.reason ?? '');
  };

  const updateGarage = (garageId: string): void => {
    const { buyCatButton, sellCatButton, garageHint } = h;
    if (!buyCatButton || !sellCatButton || !garageHint) return;
    const garage = state.garages.find((g) => g.id === garageId);
    const total = totalCats(state.garages);
    garageHint.textContent = `${GARAGE_HINT} Pistenmeter pro Nacht (alle Garagen): ${NUMBER_FORMAT.format(total * CAT_METERS_PER_NIGHT)}.`;
    if (!garage) return;
    applyQuote(buyCatButton, game.quote({ type: 'buyCat', garageId: garage.id }), `Raupe kaufen (${formatMoney(CAT_COST)})`);
    applyQuote(sellCatButton, game.quote({ type: 'sellCat', garageId: garage.id }), `Raupe verkaufen (+${formatMoney(catSellValue())})`);
  };

  const updateParking = (): void => {
    if (!h.upgradeButton) return;
    const quote = game.quote({ type: 'upgradeParking' });
    applyQuote(h.upgradeButton, quote, quote.ok ? `Ausbau um ${PARKING_UPGRADE_STEP} Plätze · ${formatMoney(quote.cost)}` : 'Ausbau nicht möglich');
  };

  const updateHut = (hutId: string): void => {
    if (!h.upgradeButton) return;
    const hut = state.huts.find((x) => x.id === hutId);
    const quote = game.quote({ type: 'upgradeHut', hutId });
    const text =
      quote.ok && hut
        ? `Ausbauen: +${hutUpgradeSeats(hut.type, hut.level)} Plätze · ${formatMoney(quote.cost)}`
        : hut && hut.level >= hutMaxLevel(hut.type)
          ? 'Voll ausgebaut'
          : 'Ausbau nicht möglich';
    applyQuote(h.upgradeButton, quote, text);
  };

  const updateHotel = (hotelId: string): void => {
    if (!h.upgradeButton) return;
    const quote = game.quote({ type: 'upgradeHotel', hotelId });
    applyQuote(h.upgradeButton, quote, quote.ok ? `Ausbau um ${HOTEL_BED_STEP} Betten · ${formatMoney(quote.cost)}` : 'Ausbau nicht möglich');
  };

  const updateLift = (liftId: string): void => {
    const lift = state.lifts.find((l) => l.id === liftId);
    if (!lift) return;
    if (h.feederBox && h.feederBox.checked !== lift.feeder) h.feederBox.checked = lift.feeder;
    if (h.descentBox && h.descentBox.checked !== hasDescent(lift)) h.descentBox.checked = hasDescent(lift);
    for (const { type, node } of h.liftUpgradeButtons) {
      if (!LIFT_UPGRADE_TARGETS[lift.type].includes(type)) {
        node.hidden = true;
        continue;
      }
      const quote = game.quote({ type: 'upgradeLift', liftId: lift.id, toType: type });
      node.hidden = false;
      applyQuote(node, quote, `Ausbau zum ${LIFT_TYPE_SPECS[type].name} · ${formatMoney(quote.cost)}`);
    }
  };

  const update = (): void => {
    if (!current) return;
    const rows = rowsFor(current);
    if (!rows) {
      tools.select(null);
      return;
    }
    if (h.titleElement) {
      const title = titleFor(current);
      if (h.titleElement.textContent !== title) h.titleElement.textContent = title;
      if (h.nameInput && document.activeElement !== h.nameInput && h.nameInput.value !== title) h.nameInput.value = title;
    }
    rows.forEach((row, i) => {
      const cell = h.cells[i];
      if (!cell) return;
      if (cell.textContent !== row.value) cell.textContent = row.value;
      cell.dataset['level'] = row.level ?? '';
      cell.className = row.level ? `info-level-${row.level}` : '';
    });
    if (current.kind === 'garage') updateGarage(current.id);
    else if (current.kind === 'parking') updateParking();
    else if (current.kind === 'hut') updateHut(current.id);
    else if (current.kind === 'hotel') updateHotel(current.id);
    else if (current.kind === 'lift') updateLift(current.id);
  };

  const off = tools.onSelect((selection) => {
    if (selection) build(selection);
    else hide();
  });
  const unregister = registerPanel('info', root, () => tools.select(null));
  if (tools.selection) build(tools.selection);

  return {
    refresh: update,
    dispose() {
      off();
      unregister();
      root.remove();
    },
  };
}
