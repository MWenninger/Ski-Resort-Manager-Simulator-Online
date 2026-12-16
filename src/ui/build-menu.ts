// Bau-Menü rechts oben (Gruppen mit aufklappbaren Knöpfen) und Werkzeugleiste unten Mitte. Beide setzen nur das aktive
// Werkzeug im ToolState; die Werkzeuge selbst führt src/camera/ aus.
import { GARAGE_COST } from '../core/garage';
import { HOTEL_BUILD_COST } from '../core/hotel';
import type { ToolId, ToolState } from '../app/view';
import { TOOL_KEYS } from '../app/view';
import { applyAffordability } from './affordable';
import { button, el } from './hud-dom';
import { icon } from './icons';

/** Eintrag im Bau-Menü rechts oben (ohne Tastenkürzel, außer den vier der unteren Leiste, die dort nur zur Info stehen). */
interface MenuEntry {
  id: Exclude<ToolId, 'none'>;
  label: string;
  hint: string;
  /** Fester Kaufpreis (nur Garage, Hotel): bei zu wenig Geld ist der Knopf ausgegraut, aber weiter wählbar. */
  cost?: number;
}

/** Gruppen des Bau-Menüs. Künftige Funktionen kommen hier als neuer Eintrag oder neue Gruppe hinein. */
const BUILD_MENU: readonly { title: string; entries: readonly MenuEntry[] }[] = [
  {
    title: 'Lifte und Pisten',
    entries: [
      { id: 'lift', label: 'Lift', hint: 'Lift bauen (Taste L)' },
      { id: 'piste', label: 'Piste', hint: 'Piste bauen (Taste P)' },
      { id: 'edit', label: 'Piste ändern', hint: 'Piste ändern (Taste B)' },
    ],
  },
  {
    title: 'Gebäude',
    entries: [
      { id: 'hut', label: 'Hütte', hint: 'Hütte bauen (Typ im Auswahlfenster)' },
      { id: 'garage', label: 'Garage', hint: 'Garage für Pistenraupen bauen', cost: GARAGE_COST },
      { id: 'hotel', label: 'Hotel', hint: 'Hotel im Skidorf bauen (Betten für Übernachtungsgäste)', cost: HOTEL_BUILD_COST },
    ],
  },
  {
    title: 'Gelände',
    entries: [
      { id: 'terraform', label: 'Gelände formen', hint: 'Gelände einebnen, anheben, absenken' },
      { id: 'land', label: 'Land kaufen', hint: 'Karte links und rechts erweitern (Blöcke zu 1.000 m)' },
    ],
  },
  {
    title: 'Verwalten',
    entries: [
      { id: 'info', label: 'Info', hint: 'Anlagen ansehen und umbenennen (Taste I)' },
      { id: 'demolish', label: 'Abreißen', hint: 'Anlage abreißen' },
    ],
  },
  {
    title: 'Fahren',
    entries: [{ id: 'drive', label: 'Fahren', hint: 'Auf eine Stelle im Gelände klicken: dort losfahren' }],
  },
];

/**
 * Werkzeuge der unteren Leiste: immer dieselben vier, unabhängig von der Gruppe im Bau-Menü.
 * Alles andere (Hütte, Garage, Gelände, Abreißen und künftige) nur über das Bau-Menü rechts oben.
 */
export const TOOLBAR_TOOLS: readonly Exclude<ToolId, 'none'>[] = ['lift', 'piste', 'edit', 'info'];

/** Index der Menü-Gruppe, die das Werkzeug enthält; null bei `none` oder unbekanntem Werkzeug. */
export function categoryOfTool(tool: ToolId): number | null {
  const index = BUILD_MENU.findIndex((group) => group.entries.some((entry) => entry.id === tool));
  return index < 0 ? null : index;
}

/** Tastenkürzel (Buchstabe) eines Werkzeugs aus TOOL_KEYS, sonst null. */
export function keyForTool(tool: ToolId): string | null {
  for (const [code, id] of Object.entries(TOOL_KEYS)) if (id === tool) return code.replace('Key', '');
  return null;
}

export interface BuildMenu {
  /** Werkzeugleiste unten Mitte. */
  toolbar: HTMLElement;
  /** Bau-Menü für die rechte Spalte. */
  menu: HTMLElement;
  /** Hebt das aktive Werkzeug hervor und merkt es als „zuletzt benutzt“ seiner Gruppe. */
  refreshTools(active: ToolId): void;
  /** Graut Knöpfe mit festem Kaufpreis nach dem Kontostand aus. */
  applyBalance(balance: number): void;
}

/** Baut Werkzeugleiste und Bau-Menü; `tools` wird zum Wählen und Abwählen gelesen und gesetzt. */
export function createBuildMenu(tools: ToolState): BuildMenu {
  // Werkzeugleiste unten Mitte: immer Lift, Piste, Piste ändern und Info (TOOLBAR_TOOLS, Tasten L, P, B, I), unabhängig vom
  // Bau-Menü. Alle anderen Werkzeuge wählt man nur dort.
  const toolbar = el('div', 'card hud-toolbar');
  const toolButtons: { id: ToolId; node: HTMLButtonElement }[] = [];
  const menuEntries = BUILD_MENU.flatMap((group) => group.entries);
  for (const id of TOOLBAR_TOOLS) {
    const entry = menuEntries.find((e) => e.id === id);
    if (!entry) continue;
    const key = keyForTool(entry.id);
    const node = button('btn btn-tool', entry.label, key ? `${entry.label} (${key})` : entry.hint, () =>
      tools.set(tools.active === entry.id ? 'none' : entry.id),
    );
    if (key) node.append(el('kbd', 'kbd', key));
    node.dataset.intro = `tool-${entry.id}`;
    toolbar.append(node);
    toolButtons.push({ id: entry.id, node });
  }
  /** Zuletzt benutztes Werkzeug je Gruppe (zunächst das erste): ein Klick auf den Gruppentitel schaltet es ein. */
  const lastTools: ToolId[] = BUILD_MENU.map((group) => group.entries[0]?.id ?? 'none');
  const categoryNodes: HTMLElement[] = [];
  const selectCategory = (index: number): void => {
    // Ist schon ein Werkzeug dieser Gruppe aktiv, bleibt es; sonst wird das zuletzt benutzte der Gruppe aktiv,
    // damit sein Auswahlfenster (Breite, Typ) erscheint.
    if (categoryOfTool(tools.active) !== index) tools.set(lastTools[index] ?? 'none');
  };

  // Bau-Menü (Kategorien, Knöpfe per „+“ aufklappbar)
  const buildMenu = el('div', 'card hud-menu');
  const menuTitle = el('div', 'hud-menu-title', 'Bauen');
  buildMenu.append(menuTitle);
  const menuButtons: { id: ToolId; node: HTMLButtonElement; hint: string; cost?: number }[] = [];
  /** Auf- und Zuklappen je Gruppe (Index wie BUILD_MENU). */
  const groupOpeners: ((open: boolean) => void)[] = [];
  for (const [groupIndex, group] of BUILD_MENU.entries()) {
    const section = el('div', 'hud-menu-group');
    const head = el('div', 'hud-menu-head');
    // Titel wählt das zuletzt benutzte Werkzeug der Gruppe, klappt die Knöpfe der Gruppe auf und die der anderen Gruppen
    // zu; der Pfeil rechts zeigt oder versteckt die Werkzeug-Knöpfe nur dieser Gruppe wie bisher.
    const list = el('div', 'hud-menu-list');
    list.hidden = true;
    const setOpen = (open: boolean): void => {
      list.hidden = !open;
      toggle.replaceChildren(icon(open ? 'chevron-up' : 'chevron-down'));
      toggle.title = `${group.title}: Knöpfe ${open ? 'verstecken' : 'anzeigen'}`;
      toggle.setAttribute('aria-label', toggle.title);
      toggle.setAttribute('aria-expanded', String(open));
    };
    const title = button('btn btn-ghost hud-menu-cat', group.title, `${group.title}: zuletzt benutztes Werkzeug wählen und Knöpfe zeigen`, () => {
      selectCategory(groupIndex);
      groupOpeners.forEach((openGroup, index) => openGroup(index === groupIndex));
    });
    groupOpeners.push(setOpen);
    const toggle = button('btn btn-ghost btn-icon', null, `${group.title}: Knöpfe anzeigen`, () => setOpen(list.hidden !== false), 'chevron-down');
    toggle.setAttribute('aria-expanded', 'false');
    head.append(title, toggle);
    categoryNodes.push(title);
    for (const entry of group.entries) {
      const node = button('btn', entry.label, entry.hint, () => tools.set(tools.active === entry.id ? 'none' : entry.id));
      list.append(node);
      menuButtons.push({ id: entry.id, node, hint: entry.hint, ...(entry.cost !== undefined ? { cost: entry.cost } : {}) });
    }
    section.append(head, list);
    buildMenu.append(section);
  }

  return {
    toolbar,
    menu: buildMenu,
    refreshTools(active) {
      // Merkt sich das Werkzeug als „zuletzt benutzt“ seiner Gruppe und hebt Gruppentitel, Menü- und Leistenknopf hervor.
      const owner = categoryOfTool(active);
      if (owner !== null) lastTools[owner] = active;
      categoryNodes.forEach((node, index) => node.classList.toggle('is-active', index === owner));
      for (const { id, node } of menuButtons) {
        node.classList.toggle('is-active', id === active);
        node.setAttribute('aria-pressed', String(id === active));
      }
      for (const { id, node } of toolButtons) {
        node.classList.toggle('is-active', id === active);
        node.setAttribute('aria-pressed', String(id === active));
      }
    },
    applyBalance(balance) {
      for (const entry of menuButtons) if (entry.cost !== undefined) applyAffordability(entry.node, entry.cost, balance, entry.hint);
    },
  };
}
