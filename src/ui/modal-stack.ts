// Genau ein modales Fenster zugleich (Dialog, Schwierigkeitswahl, Saisonende, Hilfe, Einstellungen).
// Wer sich öffnet, schließt vorher alle anderen offenen modalen Fenster (deren Versprechen werden mit dem Abbruchwert
// aufgelöst) und räumt verwaiste Abdunklungen im Host weg. So kann kein Fenster zurückbleiben, das Klicks schluckt,
// und „schon offen“-Prüfungen hängen nicht an einem veralteten DOM-Element.
// Die Verwaltung ist reine Logik (testbar ohne Browser); das DOM kommt nur als kleine Schnittstelle herein.
// `openModal` baut dazu die gemeinsame Hülle aller modalen Fenster (Abdunklung, Box, Escape, Aufräumen).
import { closeOpenPanel } from './panel-manager';

/** Was die Verwaltung vom Host braucht: alle Abdunklungen finden und entfernen. */
export interface ModalHost {
  querySelectorAll(selector: string): Iterable<{ remove(): void }>;
}

interface ModalEntry {
  kind: string;
  /** Schließt das Fenster und löst sein Versprechen auf; null = muss vom Spieler beantwortet werden (Saisonende). */
  dismiss: (() => void) | null;
  backdrop: { remove(): void };
}

const entries = new Set<ModalEntry>();

/** Abdunklungen der Modale, die nie weggeräumt werden (Gerätehinweis liegt über allem und bleibt). */
const ORPHAN_SELECTOR = '.dialog-backdrop:not(.device-backdrop)';

/**
 * Meldet ein neues modales Fenster an. Alle schließbaren offenen Fenster werden zuerst geschlossen, verwaiste Abdunklungen
 * im Host entfernt. Rückgabe: Abmeldung, beim Schließen des Fensters aufzurufen.
 * `backdrop` ist die Abdunklung des neuen Fensters (darf noch nicht im Host hängen oder muss hier angemeldet werden).
 */
export function beginModal(
  host: ModalHost,
  kind: string,
  backdrop: { remove(): void },
  dismiss: (() => void) | null,
): () => void {
  for (const entry of [...entries]) entry.dismiss?.();
  const alive = new Set<unknown>([backdrop, ...[...entries].map((entry) => entry.backdrop)]);
  for (const node of [...host.querySelectorAll(ORPHAN_SELECTOR)]) {
    if (!alive.has(node)) node.remove();
  }
  const entry: ModalEntry = { kind, dismiss, backdrop };
  entries.add(entry);
  return () => {
    entries.delete(entry);
  };
}

/** Ist ein modales Fenster dieser Art gerade offen? */
export function isModalOpen(kind: string): boolean {
  return [...entries].some((entry) => entry.kind === kind);
}

/** Anzahl offener modaler Fenster (das HUD sperrt damit die Leertaste; auch für Tests). */
export function openModalCount(): number {
  return entries.size;
}

/** Schließt alle schließbaren modalen Fenster. */
export function closeAllModals(): void {
  for (const entry of [...entries]) entry.dismiss?.();
}

/** Beschreibung eines modalen Fensters für `openModal`; der Inhalt kommt aus `build`. */
export interface ModalWindowOptions<T> {
  host: HTMLElement;
  /** Art für `isModalOpen` und `beginModal`. */
  kind: string;
  /** Zusätzliche Klasse der Abdunklung (neben `dialog-backdrop`). */
  backdropClass?: string;
  /** Zusätzliche Klasse der Box (neben `dialog`). */
  boxClass?: string;
  /** `aria-label` der Box. */
  ariaLabel?: string;
  /**
   * Abbruchwert für Escape, Klick daneben und das Öffnen eines anderen Fensters; `null` = muss vom Spieler beantwortet
   * werden (Saisonende: kein Escape, wird nie von einem anderen Fenster geschlossen).
   */
  cancel: { value: T } | null;
  /** Wie Escape weitergegeben wird: `immediate` (Standard, auch spätere Zuhörer am Fenster) oder `stop`. */
  escape?: 'immediate' | 'stop';
  /** Klick auf die Abdunklung (daneben) bricht ab; nur mit `cancel`. */
  backdropClick?: boolean;
  /** Füllt die Box; `close(wert)` beendet das Fenster und liefert den Wert. */
  build: (box: HTMLElement, close: (value: T) => void) => void;
  /** Nach dem Einhängen: Fokusführung; die Rückgabe wird beim Schließen aufgerufen. */
  focus?: (box: HTMLElement) => () => void;
}

/**
 * Öffnet ein modales Fenster und liefert den Wert, mit dem es geschlossen wird. Schließt vorher offene Fenster
 * (Bilanz, Bank, Pisten, Info) und alle anderen modalen Fenster; schließt nur einmal.
 */
export function openModal<T>(options: ModalWindowOptions<T>): Promise<T> {
  const { host, kind, cancel } = options;
  // Ein modales Fenster steht über allem: offene Fenster (Bilanz, Bank, Pisten, Info) gehen vorher zu.
  closeOpenPanel();
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = options.backdropClass ? `dialog-backdrop ${options.backdropClass}` : 'dialog-backdrop';
    const box = document.createElement('div');
    box.className = options.boxClass ? `dialog ${options.boxClass}` : 'dialog';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    if (options.ariaLabel) box.setAttribute('aria-label', options.ariaLabel);

    let release = (): void => {};
    let endModal = (): void => {};
    let closed = false;
    const close = (value: T): void => {
      if (closed) return;
      closed = true;
      window.removeEventListener('keydown', onKey, true);
      release();
      endModal();
      backdrop.remove();
      resolve(value);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || !cancel) return;
      // Zuerst und allein: das Escape gehört dem Fenster, nicht der Kamera dahinter (Werkzeug aus, Fenster zu).
      if (options.escape === 'stop') event.stopPropagation();
      else event.stopImmediatePropagation();
      close(cancel.value);
    };

    options.build(box, close);
    backdrop.append(box);
    // Genau ein modales Fenster: andere schließen, verwaiste Abdunklungen wegräumen; die Abmeldung räumt bei jedem Weg des Schließens auf.
    endModal = beginModal(host, kind, backdrop, cancel ? () => close(cancel.value) : null);
    host.append(backdrop);
    if (cancel) {
      window.addEventListener('keydown', onKey, true);
      if (options.backdropClick) {
        backdrop.addEventListener('pointerdown', (event) => {
          if (event.target === backdrop) close(cancel.value);
        });
      }
    }
    if (options.focus) release = options.focus(box);
  });
}
