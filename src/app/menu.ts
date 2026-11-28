// Hauptmenü: neues Spiel, weiterspielen, Spielstände laden, exportieren oder löschen.
// Was angezeigt wird, berechnet buildMenuModel ohne DOM (testbar in Node); showMainMenu baut daraus die Oberfläche.
import { AUTOSAVE_SLOT, deleteSave, exportSave, importSave, listSaves, purgeIncompatibleSaves, type KeyValueStore } from '../core/save';
import { createHelpButton } from '../ui/help-panel';
import { createSettingsButton } from '../ui/settings-panel';
import type { GameDifficulty } from '../core/difficulty';
import { showDialog } from './dialog';
import { showDifficultyChoice } from './difficulty-dialog';
import { formatMoney, formatSavedAt, formatSaveProgress } from './format';

export type MenuChoice = { kind: 'new'; difficulty: GameDifficulty } | { kind: 'load'; slot: string };

const NO_SAVES_TEXT = 'Noch keine Spielstände.';

/** Marke an der Zwischenspeicherung. */
export const AUTO_SAVED_TEXT = 'automatisch gesichert';

/** Ein Eintrag der Spielstandliste, in drei Zeilen aufgeteilt (Name, Fortschritt und Geld, Zeitpunkt). */
export interface MenuSaveRow {
  slot: string;
  /** Zeile 1 (fett): Name des Spiels, ohne Zusatz. */
  title: string;
  /** Zwischenspeicherung: die Oberfläche zeigt neben dem Namen die Marke `AUTO_SAVED_TEXT`. */
  autoSaved: boolean;
  /** Zeile 2: „Saison und Tag · Kontostand“ */
  meta: string;
  /** Zeile 3 (klein, gedämpft): echte Uhrzeit des Speicherns. */
  savedAt: string;
}

export interface MenuModel {
  /** Platz für „Weiterspielen“ (neuester Spielstand); null = Knopf fehlt, „Neues Spiel“ ist der Hauptknopf. */
  continueSlot: string | null;
  saves: MenuSaveRow[];
  /** Einmaliger Hinweis (z. B. entfernte Spielstände älterer Version); null = keiner. */
  notice: string | null;
}

/** Hinweistext nach dem Entfernen alter Spielstände. */
export function removedSavesNotice(count: number): string | null {
  if (count <= 0) return null;
  return count === 1
    ? '1 Spielstand (ältere Version oder nicht lesbar) wurde entfernt.'
    : `${count} Spielstände (ältere Version oder nicht lesbar) wurden entfernt.`;
}

/** Name in der Rückfrage vor dem Löschen: die Zwischenspeicherung wird dort ausdrücklich genannt. */
export function deleteLabel(row: Pick<MenuSaveRow, 'title' | 'autoSaved'>): string {
  return row.autoSaved ? `${row.title} (${AUTO_SAVED_TEXT})` : row.title;
}

/** Text der Rückfrage vor dem Löschen. */
export function deleteSaveQuestion(label: string): string {
  return `„${label}“ wird endgültig gelöscht.`;
}

/** Inhalt des Hauptmenüs aus dem Speicher (Spielstände neueste zuerst). */
export function buildMenuModel(store: KeyValueStore, removedCount = 0): MenuModel {
  const saves = listSaves(store);
  return {
    notice: removedSavesNotice(removedCount),
    continueSlot: saves[0]?.slot ?? null,
    saves: saves.map((save) => ({
      slot: save.slot,
      title: save.name,
      autoSaved: save.slot === AUTOSAVE_SLOT,
      meta: `${formatSaveProgress(save)} · ${formatMoney(save.balance)}`,
      savedAt: formatSavedAt(save.savedAt),
    })),
  };
}

export function showMainMenu(host: HTMLElement, store: KeyValueStore): Promise<MenuChoice> {
  return new Promise((resolve) => {
    const menu = document.createElement('div');
    menu.className = 'menu';
    host.append(menu);

    const choose = (choice: MenuChoice): void => {
      menu.remove();
      resolve(choice);
    };

    /** Spielstand als Datei speichern (Download im Browser). */
    const exportToFile = async (slot: string): Promise<void> => {
      const result = exportSave(store, slot);
      if (!result.ok) {
        await showDialog(host, 'Exportieren fehlgeschlagen', result.reason, [{ value: 'ok', label: 'OK' }], 'ok');
        return;
      }
      const url = URL.createObjectURL(new Blob([result.text], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = result.fileName;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    /** Spielstand aus einer Datei lesen; bei belegtem Platz wird vorher gefragt. */
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.json,application/json';
    fileInput.hidden = true;
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (!file) return;
      let text: string;
      try {
        text = await file.text();
      } catch {
        await showDialog(host, 'Importieren fehlgeschlagen', 'Die Datei konnte nicht gelesen werden.', [{ value: 'ok', label: 'OK' }], 'ok');
        return;
      }
      let result = importSave(store, text);
      if (!result.ok && 'conflict' in result) {
        const answer = await showDialog(
          host,
          'Spielstand ersetzen?',
          `Für dieses Spiel gibt es schon den Spielstand „${result.name}“. Er wird durch die Datei ersetzt.`,
          [
            { value: 'cancel', label: 'Abbrechen' },
            { value: 'replace', label: 'Ersetzen', style: 'danger' },
          ],
          'cancel',
        );
        if (answer !== 'replace') return;
        result = importSave(store, text, true);
      }
      if (!result.ok) {
        await showDialog(host, 'Importieren fehlgeschlagen', result.reason, [{ value: 'ok', label: 'OK' }], 'ok');
        return;
      }
      render();
    });

    // Spielstände älterer Version sind nicht ladbar (keine Migrationen bis 1.0): beim Öffnen entfernen, einmal melden.
    let removed = purgeIncompatibleSaves(store);
    const render = (): void => {
      const model = buildMenuModel(store, removed);
      removed = 0;
      menu.replaceChildren();
      const panel = document.createElement('div');
      panel.className = 'menu-panel';

      const title = document.createElement('h1');
      title.textContent = 'Ski-Sim';
      const subtitle = document.createElement('p');
      subtitle.className = 'subtitle';
      subtitle.textContent = 'Bau dein eigenes Skigebiet in den Alpen.';

      const actions = document.createElement('div');
      actions.className = 'menu-actions';
      const continueSlot = model.continueSlot;
      if (continueSlot !== null) {
        actions.append(button('Weiterspielen', 'primary', () => choose({ kind: 'load', slot: continueSlot })));
      }
      actions.append(button('Neues Spiel', continueSlot !== null ? undefined : 'primary', async () => {
        const difficulty = await showDifficultyChoice(host);
        if (difficulty !== null) choose({ kind: 'new', difficulty });
      }));

      const heading = document.createElement('div');
      heading.className = 'menu-saves-head';
      const headingText = document.createElement('h2');
      headingText.textContent = 'Spielstände';
      heading.append(headingText, button('Importieren …', undefined, () => fileInput.click()));
      const list = document.createElement('ul');
      list.className = 'save-list';
      if (model.saves.length === 0) {
        const empty = document.createElement('li');
        empty.className = 'empty';
        empty.textContent = NO_SAVES_TEXT;
        list.append(empty);
      }
      for (const save of model.saves) list.append(saveRow(save));

      panel.append(title, subtitle);
      if (model.notice !== null) {
        const notice = document.createElement('p');
        notice.className = 'menu-notice';
        notice.textContent = model.notice;
        panel.append(notice);
      }
      panel.append(actions, heading, list);
      const corner = document.createElement('div');
      corner.className = 'menu-settings';
      corner.append(createHelpButton(host), createSettingsButton(host));
      menu.append(panel, corner, fileInput);
    };

    const saveRow = (save: MenuSaveRow): HTMLLIElement => {
      const row = document.createElement('li');
      const info = document.createElement('div');
      info.className = 'save-info';
      const nameLine = document.createElement('div');
      nameLine.className = 'save-name';
      const name = document.createElement('span');
      name.className = 'save-title';
      name.textContent = save.title;
      nameLine.append(name);
      if (save.autoSaved) {
        const mark = document.createElement('span');
        mark.className = 'save-mark';
        mark.textContent = AUTO_SAVED_TEXT;
        nameLine.append(mark);
      }
      const meta = document.createElement('div');
      meta.className = 'save-meta';
      meta.textContent = save.meta;
      const time = document.createElement('div');
      time.className = 'save-time';
      time.textContent = save.savedAt;
      info.append(nameLine, meta, time);
      const actions = document.createElement('div');
      actions.className = 'save-actions';
      actions.append(
        button('Laden', undefined, () => choose({ kind: 'load', slot: save.slot })),
        button('Exportieren', undefined, () => void exportToFile(save.slot)),
        button('Löschen', 'danger', async () => {
          const answer = await showDialog(
            host,
            'Spielstand löschen?',
            deleteSaveQuestion(deleteLabel(save)),
            [
              { value: 'cancel', label: 'Abbrechen' },
              { value: 'delete', label: 'Löschen', style: 'danger' },
            ],
            'cancel',
          );
          if (answer === 'delete') {
            deleteSave(store, save.slot);
            render();
          }
        }),
      );
      row.append(info, actions);
      return row;
    };

    render();
  });
}

function button(label: string, style: 'primary' | 'danger' | undefined, onClick: () => void): HTMLButtonElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = label;
  element.className = style ? `btn btn-${style}` : 'btn';
  element.addEventListener('click', onClick);
  return element;
}
