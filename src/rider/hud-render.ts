// Schlankes HUD des Fahrmodus (Zeichendatei, DOM): Konto, Datum und Uhrzeit, Tempo in km/h, Pause- und Zeitraffer-Anzeige,
// Inspektionszeile, kompakte Tastenzeile (blendet sich aus), kleine Meldungen und Warnungen. Die normale Oberfläche (Karte, Bau-Menü, Werkzeugleiste,
// Knopfreihe, Legenden, Pause-Band) blendet `rider-hud.css` über die Klasse `drive-mode` an `uiRoot` aus; Dialoge bleiben.
// Unten rechts bleibt Platz für die Minikarte (andere Datei). Liest den Zustand, ändert ihn nie. Eigene DOM-Bausteine, weil
// zeichnende Dateien fremder Module (`ui/`) nicht importiert werden dürfen. Warnungen kommen fertig als Text (`info.warnings`),
// die Berechnung in `ui/warnings.ts` liegt in der Draw-Schicht des Moduls `ui` und gehört der Hauptsitzung.
import './rider-hud.css';
import { formatMoney } from '../app/format';
import { baseLiftId } from '../core/lift-ids';
import type { Game } from '../core/game';
import type { Id } from '../core/state';
import { pisteLoads } from '../skiers/load';
import { expectedWait } from '../skiers/guest-sim/tuning';
import {
  boostText,
  clockText,
  inspectLine,
  liftUtilization,
  RIDER_KEYS,
  selectNotices,
  speedKmh,
  waitingAtLift,
  type HudNotice,
  type InspectInput,
  type InspectSurface,
} from './inspect';
import { pisteAt } from './surface';

/** Klasse an `uiRoot`, solange das Fahr-HUD aktiv ist (die CSS-Regeln blenden darüber die normale Oberfläche aus). */
export const DRIVE_MODE_CLASS = 'drive-mode';

/** So lange (echte Sekunden) bleibt eine Meldung stehen. */
export const TOAST_SECONDS = 3.5;
/** Ab so vielen Sekunden Restdauer blendet die Meldung aus. */
/** Klasse der Tastenzeile, wenn sie ausgeblendet ist. */
export const KEYS_HIDDEN_CLASS = 'rider-hud-keys-hidden';
const FADE_SECONDS = 0.6;
/** So viele Meldungen stehen höchstens gleichzeitig da (die älteste weicht). */
export const MAX_TOASTS = 3;
/** So oft (echte Sekunden) werden Inspektionszeile und Warnungen neu berechnet (Auslastung, Schlangen). */
const REFRESH_INTERVAL = 0.25;
/** So lange (Fahrzeit in Sekunden, ohne Pause) steht die Tastenzeile nach dem Start und nach (neuem) Einsteigen bzw. Zurücksetzen. */
export const KEYS_START_SECONDS = 10;
export const KEYS_AGAIN_SECONDS = 6;
/** Bildzeit, falls `frameSeconds` fehlt. */
const DEFAULT_FRAME_SECONDS = 1 / 60;

/** Was die Fahr-Ansicht dem HUD je Bild meldet. */
export interface RiderHudInfo {
  /** Bildzeit in echten Sekunden (für Meldungen und Takt); fehlt = 1/60. */
  readonly frameSeconds?: number;
  /** Tempo in m/s. */
  readonly speed: number;
  /** Pause im Fahrmodus (`drive.paused`). */
  readonly paused: boolean;
  /** Zeitfaktor der Welt (`drive.boost`): 1 = Echtzeit. */
  readonly boost: number;
  /** Untergrund; bei `'lift'` fährt der Spieler gerade im Lift. */
  readonly surface: InspectSurface;
  /** Position des Fahrers (Weltkoordinaten x, z), daraus findet das HUD die Piste. */
  readonly x: number;
  readonly z: number;
  /** Gefälle an der Stelle (Bruchteil, 0,22 = 22 %); fehlt = keine Angabe in der Zeile. */
  readonly slope?: number;
  /** Lift, auf dem der Spieler fährt (Lift-, Abschnitts- oder Talfahrt-Id); nur bei `surface: 'lift'`. */
  readonly liftId?: Id | null;
  /** Warnungen als Text (die Hauptsitzung berechnet sie wie das HUD); fehlt = keine. */
  readonly warnings?: readonly HudNotice[];
}

export interface RiderHud {
  /** Ein: Klasse `drive-mode` an `uiRoot`, Fahr-HUD sichtbar. Aus: wieder die normale Oberfläche, Meldungen weg. */
  setActive(on: boolean): void;
  /** Aktualisiert Anzeigen (je Bild); ohne `setActive(true)` ohne Wirkung. */
  update(info: RiderHudInfo): void;
  /** Tastenzeile für `seconds` Fahrzeit (Standard `KEYS_AGAIN_SECONDS`) einblenden; sie blendet danach weich aus. */
  showKeys(seconds?: number): void;
  /**
   * Kleine Meldung („Lift schließt gleich“, „Zurückgesetzt“); nur sichtbar, solange das HUD aktiv ist. Mit `group` ersetzt sie eine
   * vorhandene Meldung derselben Gruppe (Mausrad: „Sichtfeld 130°“ stapelt sich nicht).
   */
  toast(text: string, group?: string): void;
  /**
   * Feste Einblendung unten mittig, solange der Fahrer auf der Rampe einer Station steht (inzwischen): `key` und Text,
   * z. B. „E“ und „einsteigen: Sessellift 3“; null blendet sie aus.
   */
  setPrompt(prompt: { readonly key: string; readonly text: string } | null): void;
  /** Entfernt alles und stellt `uiRoot` wieder her. */
  dispose(): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

interface ToastEntry {
  text: string;
  readonly group?: string;
  left: number;
}

export function createRiderHud(uiRoot: HTMLElement, deps: { game: Game; onExit?: () => void }): RiderHud {
  const state = deps.game.state;
  let active = false;
  let sinceRefresh = REFRESH_INTERVAL;
  let lastLine = '';
  let noticeKey = '';
  let toastKey = '';
  let keysLeft = KEYS_START_SECONDS;
  const toasts: ToastEntry[] = [];

  const root = el('div', 'rider-hud');
  root.hidden = true;

  // Links oben: Konto und Uhr, darunter Warnungen und Meldungen.
  const left = el('div', 'rider-hud-left');
  const card = el('div', 'card rider-hud-card');
  const balance = el('span', 'rider-hud-balance');
  const clock = el('span', 'rider-hud-clock');
  card.append(balance, clock);
  const notices = el('div', 'rider-hud-notices');
  const toastBox = el('div', 'rider-hud-toasts');
  left.append(card, notices, toastBox);

  // Rechts oben: Knopf zurück ins Bauen (für Tastaturen ohne Escape, z. B. am iPad).
  const exit = el('button', 'btn rider-hud-exit', 'Zurück zum Bauen');
  exit.type = 'button';
  exit.title = 'Zurück zum Bauen (Escape)';
  exit.setAttribute('aria-label', 'Fahrmodus beenden, zurück zum Bauen');
  const onExitClick = (): void => {
    // Fokus abgeben, sonst löst die Leertaste (Pause) beim nächsten Fahren den Knopf aus.
    exit.blur();
    deps.onExit?.();
  };
  exit.addEventListener('click', onExitClick);

  // Oben mittig: Pause.
  const pause = el('div', 'rider-hud-pause');
  pause.setAttribute('role', 'status');
  pause.hidden = true;
  pause.append(el('span', 'rider-hud-pause-title', 'Pause'), el('span', 'rider-hud-pause-hint', 'Leertaste: weiter'));

  // Unten mittig: Tempo, Zeitraffer, Inspektionszeile, Tastenleiste.
  const bottom = el('div', 'rider-hud-bottom');
  const speedBox = el('div', 'rider-hud-speed');
  const kmh = el('span', 'rider-hud-kmh', '0');
  speedBox.append(kmh, el('span', 'rider-hud-unit', 'km/h'));
  const boost = el('div', 'rider-hud-boost');
  boost.hidden = true;
  const inspect = el('div', 'rider-hud-inspect');
  const prompt = el('div', 'rider-hud-prompt');
  prompt.setAttribute('role', 'status');
  prompt.hidden = true;
  const promptKey = el('span', 'kbd rider-hud-prompt-key');
  const promptText = el('span', 'rider-hud-prompt-text');
  prompt.append(promptKey, promptText);
  const keys = el('div', 'rider-hud-keys');
  keys.setAttribute('aria-hidden', 'true');
  for (const hint of RIDER_KEYS) {
    const item = el('span', 'rider-hud-key');
    item.append(el('span', 'kbd', hint.key), el('span', 'rider-hud-key-text', hint.text));
    keys.append(item);
  }
  bottom.append(prompt, speedBox, boost, inspect, keys);

  root.append(left, exit, pause, bottom);
  uiRoot.append(root);

  function renderNotices(list: readonly HudNotice[]): void {
    const shown = selectNotices(list);
    const key = shown.map((n) => `${n.level}:${n.text}`).join('|');
    if (key === noticeKey) return;
    noticeKey = key;
    const nodes = shown.map((n) => {
      const node = el('div', `notice notice-${n.level} rider-hud-notice`);
      node.title = n.text;
      node.append(el('span', '', n.text));
      return node;
    });
    notices.replaceChildren(...nodes);
  }

  function renderToasts(): void {
    const key = toasts.map((t) => `${t.text}:${t.left < FADE_SECONDS ? 'f' : ''}`).join('|');
    if (key === toastKey) return;
    toastKey = key;
    toastBox.replaceChildren(
      ...toasts.map((t) => el('div', `rider-hud-toast${t.left < FADE_SECONDS ? ' rider-hud-toast-fading' : ''}`, t.text)),
    );
  }

  /** Inspektionseingabe aus Untergrund, Position und Zustand (Auslastung der Piste, Schlange des Lifts). */
  function inspectInput(info: RiderHudInfo): InspectInput {
    if (info.surface === 'lift') {
      const id = info.liftId ? baseLiftId(info.liftId) : null;
      const lift = id ? state.lifts.find((l) => l.id === id) : undefined;
      if (!lift) return { kind: 'lift' };
      const waiting = waitingAtLift(state.guests, lift.id);
      return {
        kind: 'lift',
        lift,
        queueSeconds: waiting === 0 ? 0 : expectedWait(waiting, lift.capacityPerMinute),
        utilization: liftUtilization(lift, state.time),
      };
    }
    if (info.surface === 'piste') {
      const hit = pisteAt(state.pistes, info.x, info.z);
      if (!hit) return { kind: 'piste', ...(info.slope !== undefined ? { slope: info.slope } : {}) };
      const load = pisteLoads(state.guests, state.pistes).get(hit.piste.id);
      return {
        kind: 'piste',
        piste: hit.piste,
        ...(info.slope !== undefined ? { slope: info.slope } : {}),
        ...(load !== undefined ? { load } : {}),
      };
    }
    return { kind: info.surface };
  }

  return {
    setActive(on) {
      if (on === active) return;
      active = on;
      root.hidden = !on;
      uiRoot.classList.toggle(DRIVE_MODE_CLASS, on);
      sinceRefresh = REFRESH_INTERVAL;
      if (on) {
        keysLeft = KEYS_START_SECONDS;
        keys.classList.remove(KEYS_HIDDEN_CLASS);
      }
      if (!on) {
        toasts.length = 0;
        renderToasts();
        pause.hidden = true;
        prompt.hidden = true;
        lastLine = '';
      }
    },

    update(info) {
      if (!active) return;
      const dt = info.frameSeconds ?? DEFAULT_FRAME_SECONDS;
      // Jedes Bild: billige Werte (setText schreibt nur bei Änderung).
      setText(balance, formatMoney(state.economy.balance));
      balance.classList.toggle('rider-hud-negative', state.economy.balance < 0);
      setText(clock, clockText(state));
      setText(kmh, String(speedKmh(info.speed)));
      if (pause.hidden === info.paused) pause.hidden = !info.paused;
      const boostLabel = boostText(info.boost);
      boost.hidden = boostLabel === '';
      setText(boost, boostLabel);
      // Tastenzeile: zählt nur Fahrzeit (nicht in der Pause) und blendet danach weich aus.
      if (!info.paused && keysLeft > 0) keysLeft -= dt;
      keys.classList.toggle(KEYS_HIDDEN_CLASS, keysLeft <= 0);
      // Meldungen altern.
      let changed = false;
      for (const t of toasts) t.left -= dt;
      while (toasts.length > 0 && (toasts[0]?.left ?? 0) <= 0) {
        toasts.shift();
        changed = true;
      }
      if (changed || toasts.length > 0) renderToasts();
      // Im Takt: Inspektionszeile und Warnungen (Auslastung und Schlangen brauchen eine Zählung über alle Gäste).
      sinceRefresh += dt;
      if (sinceRefresh < REFRESH_INTERVAL) return;
      sinceRefresh = 0;
      const line = inspectLine(inspectInput(info));
      // In der Luft bleibt die letzte Zeile stehen.
      if (line !== '') lastLine = line;
      setText(inspect, lastLine);
      renderNotices(info.warnings ?? []);
    },

    showKeys(seconds = KEYS_AGAIN_SECONDS) {
      keysLeft = Math.max(keysLeft, seconds);
      keys.classList.remove(KEYS_HIDDEN_CLASS);
    },

    toast(text, group) {
      if (!active || text === '') return;
      // Gleicher Text (bzw. gleiche Gruppe) erneuert die vorhandene Meldung, statt sie zu verdoppeln.
      const existing = toasts.find((t) => (group !== undefined ? t.group === group : t.text === text));
      if (existing) {
        existing.text = text;
        existing.left = TOAST_SECONDS;
      } else toasts.push(group !== undefined ? { text, group, left: TOAST_SECONDS } : { text, left: TOAST_SECONDS });
      while (toasts.length > MAX_TOASTS) toasts.shift();
      renderToasts();
    },

    setPrompt(next) {
      const show = active && next !== null;
      if (prompt.hidden === show) prompt.hidden = !show;
      if (next) {
        setText(promptKey, next.key);
        setText(promptText, next.text);
      }
    },

    dispose() {
      active = false;
      toasts.length = 0;
      exit.removeEventListener('click', onExitClick);
      uiRoot.classList.remove(DRIVE_MODE_CLASS);
      root.remove();
    },
  };
}
