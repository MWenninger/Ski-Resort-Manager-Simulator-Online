// Geld-Meldungen des HUD unter der Status-Karte (links): ein Eintrag je Bau-, Kauf- und Abriss-Ereignis in der Tabelle
// `HUD_TOAST_TEXTS` (Ereignis → Text und Art), dazu Anzeige, Alterung und Aufräumen. Die Buchung kommt von src/economy/.
// Die Bau-Meldungen oben in der Bildmitte (src/camera/toast-text.ts) haben eigene Texte; ui darf camera nicht importieren
// (src/architecture.test.ts), die Tabelle steht deshalb hier getrennt. `landBought` meldet hier den Betrag („Land gekauft“),
// die Kamera meldet zusätzlich den Block in der Bildmitte.
import { formatSignedMoney } from './stats';
import { groomedToastText } from './warnings';
import type { EventOf } from '../core/events';
import type { Game } from '../core/game';
import { hutSpec } from '../core/huts';
import type { GameState } from '../core/state';
import { LIFT_TYPE_SPECS } from '../resort';
import { el } from './hud-dom';
import { undoToastText } from './undo-model';

/** So lange (echte Sekunden) bleibt eine Geld-Meldung stehen. */
const TOAST_SECONDS = 3.5;
/** So viele Meldungen stehen höchstens gleichzeitig da. */
const MAX_TOASTS = 4;
/** Ab so vielen Sekunden Lebensdauer vor dem Ende blendet die Meldung aus. */
const FADE_SECONDS = 0.6;

/** Art der Meldung (Farbe): Einnahme, Ausgabe, Hinweis. */
export type ToastKind = 'plus' | 'minus' | 'info';

/** Eine Meldung: Text, Art und ob die Anzeige danach aufgefrischt wird (Standard: ja). */
export interface HudToast {
  text: string;
  kind: ToastKind;
  refresh?: boolean;
}

/** Ereignisse mit einer Meldung im HUD. */
export type HudToastEvent =
  | 'liftBuilt'
  | 'liftUpgraded'
  | 'pisteBuilt'
  | 'pisteEdited'
  | 'hutBuilt'
  | 'hutUpgraded'
  | 'garageBuilt'
  | 'hotelBuilt'
  | 'hotelUpgraded'
  | 'catBought'
  | 'catSold'
  | 'pistesGroomed'
  | 'terrainShaped'
  | 'parkingUpgraded'
  | 'landBought'
  | 'demolished'
  | 'buildUndone';

type ToastTable = { [K in HudToastEvent]: (event: EventOf<K>, state: GameState) => HudToast | null };

/** Namen der abgerissenen Anlagen („… abgerissen“). */
export const DEMOLISHED_NAMES: Readonly<Record<EventOf<'demolished'>['kind'], string>> = {
  lift: 'Lift',
  piste: 'Piste',
  hut: 'Hütte',
  garage: 'Garage',
  hotel: 'Hotel',
  parking: 'Parkplatz',
};

const spent = (cost: number, what: string): HudToast => ({ text: `${formatSignedMoney(-cost)} ${what}`, kind: 'minus' });

/** Meldungstext je Ereignis; `null` = keine Meldung. */
export const HUD_TOAST_TEXTS: ToastTable = {
  liftBuilt: (e) => spent(e.cost, 'Lift gebaut'),
  liftUpgraded: (e) => spent(e.cost, `Lift zum ${LIFT_TYPE_SPECS[e.to].name} ausgebaut`),
  pisteBuilt: (e) => spent(e.cost, 'Piste gebaut'),
  pisteEdited: (e) => (e.cost > 0 ? spent(e.cost, 'Piste geändert') : { text: 'Piste geändert', kind: 'info' }),
  hutBuilt: (e, state) => {
    const hut = state.huts.find((h) => h.id === e.hutId);
    return spent(e.cost, `${hut ? hutSpec(hut.type).name : 'Hütte'} gebaut`);
  },
  hutUpgraded: (e) => spent(e.cost, `Hütte ausgebaut (${e.seats} Plätze)`),
  garageBuilt: (e) => spent(e.cost, 'Garage gebaut'),
  hotelBuilt: (e) => spent(e.cost, 'Hotel gebaut'),
  hotelUpgraded: (e) => spent(e.cost, `Hotel ausgebaut (${e.beds} Betten)`),
  catBought: (e) => spent(e.cost, 'Raupe gekauft'),
  catSold: (e) => ({ text: `${formatSignedMoney(e.refund)} Raupe verkauft`, kind: 'plus' }),
  // Nachts, beim Tageswechsel: kurze Meldung, bei 0 Pisten keine; ohne Auffrischen (ändert kein Geld).
  pistesGroomed: (e) => (e.pistes <= 0 ? null : { text: groomedToastText(e.pistes, e.meters), kind: 'info', refresh: false }),
  terrainShaped: (e) => spent(e.cost, 'Gelände geformt'),
  parkingUpgraded: (e) => spent(e.cost, `Parkplatz ausgebaut (${e.capacity} Plätze)`),
  landBought: (e) => spent(e.cost, 'Land gekauft'),
  demolished: (e) => ({ text: `${formatSignedMoney(e.refund)} ${DEMOLISHED_NAMES[e.kind] ?? 'Piste'} abgerissen`, kind: 'plus' }),
  buildUndone: (e) => ({ text: undoToastText(e.refund), kind: 'plus' }),
};

const HUD_TOAST_EVENTS = Object.keys(HUD_TOAST_TEXTS) as HudToastEvent[];

export interface HudToasts {
  /** Behälter der Meldungen (hängt in der linken Spalte). */
  box: HTMLElement;
  /** Neue Meldung unten anfügen; die ältesten über `MAX_TOASTS` fallen weg. */
  push(text: string, kind: ToastKind): void;
  /** Meldungen altern lassen (echte Sekunden seit dem letzten Bild). */
  update(frameSeconds: number): void;
  dispose(): void;
}

/** Meldungen für die Bau-Ereignisse des Spiels; `refresh` frischt das HUD nach der Meldung auf. */
export function createHudToasts(game: Game, refresh: () => void): HudToasts {
  const box = el('div', 'hud-toasts');
  const toasts: { node: HTMLElement; age: number }[] = [];

  const push = (text: string, kind: ToastKind): void => {
    const node = el('div', `hud-toast hud-toast-${kind}`, text);
    box.append(node);
    toasts.push({ node, age: 0 });
    while (toasts.length > MAX_TOASTS) toasts.shift()?.node.remove();
  };

  const subscribe = <K extends HudToastEvent>(type: K): (() => void) =>
    game.events.on(type, (event) => {
      const toast = HUD_TOAST_TEXTS[type](event, game.state);
      if (!toast) return;
      push(toast.text, toast.kind);
      if (toast.refresh !== false) refresh();
    });
  const offs = HUD_TOAST_EVENTS.map((type) => subscribe(type));

  return {
    box,
    push,
    update(frameSeconds) {
      for (let i = toasts.length - 1; i >= 0; i--) {
        const toast = toasts[i];
        if (!toast) continue;
        toast.age += frameSeconds;
        if (toast.age >= TOAST_SECONDS) {
          toast.node.remove();
          toasts.splice(i, 1);
        } else if (toast.age >= TOAST_SECONDS - FADE_SECONDS) {
          toast.node.classList.add('hud-toast-fading');
        }
      }
    },
    dispose() {
      for (const off of offs) off();
      toasts.length = 0;
    },
  };
}
