// Hilfefenster: Steuerung, Bauen in vier Schritten und die wichtigsten Regeln. Erreichbar über „Hilfe“ oben rechts
// im Spiel und im Hauptmenü. Texte stehen hier als Daten (testbar), das Fenster baut daraus die Oberfläche.
import './help.css';
import { createCloseButton } from './close-button';
import { icon } from './icons';
import { isModalOpen, openModal } from './modal-stack';
import {
  BLUE_MAX_PERCENT,
  CONNECTION_RADIUS_TEXT,
  HOTEL_BED_STEP,
  HOTEL_MAX_BEDS,
  HOTEL_MAX_UPGRADES,
  HOTEL_NIGHT_PRICE,
  HOTEL_START_BEDS,
  LODGE_SEATS,
  LODGING_PERCENT,
  OPENING_HOURS_TEXT,
  RED_MAX_PERCENT,
  REFUND_PERCENT,
  SEASON_DAYS_TEXT,
  WALK_UPHILL_TEXT,
  SEASON_RANGE_TEXT,
  SUMMIT_SEATS,
} from './rule-text';

/** Ein Stück Hilfetext: gewöhnlicher Text oder eine Taste (im Fenster als `kbd`-Marke). */
export interface HelpPart {
  kind: 'text' | 'key';
  text: string;
}

/** Zerlegt einen Hilfetext; Tasten stehen in geschweiften Klammern: „{Escape} bricht ab“. Ohne Klammern bleibt alles Text. */
export function parseHelpText(text: string): HelpPart[] {
  const parts: HelpPart[] = [];
  const pattern = /\{([^{}]+)\}/g;
  let last = 0;
  for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
    if (match.index > last) parts.push({ kind: 'text', text: text.slice(last, match.index) });
    parts.push({ kind: 'key', text: match[1] ?? '' });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push({ kind: 'text', text: text.slice(last) });
  return parts;
}

/** Text ohne die Klammern um die Tasten (für Tests und Vorlesehilfen). */
export function plainHelpText(text: string): string {
  return parseHelpText(text)
    .map((part) => part.text)
    .join('');
}

/** Fügt `text` in `target` ein; Tasten als `<kbd class="kbd">`. */
function appendHelpText(target: HTMLElement, text: string): void {
  for (const part of parseHelpText(text)) {
    if (part.kind === 'key') {
      const key = document.createElement('kbd');
      key.className = 'kbd';
      key.textContent = part.text;
      target.append(key);
    } else {
      target.append(part.text);
    }
  }
}

export interface HelpSection {
  title: string;
  /** Tabelle „Was / Wie“ (Steuerung); Tasten in `{…}`. */
  table?: readonly (readonly [string, string])[];
  /** Aufzählung; Tasten in `{…}`. */
  items?: readonly string[];
  /** Nummerierte statt Punkt-Liste. */
  ordered?: boolean;
}

export const HELP_SECTIONS: readonly HelpSection[] = [
  {
    title: 'Steuerung',
    table: [
      ['Ansicht verschieben', '{WASD} oder {Pfeiltasten} ({Shift} schneller), rechte Maustaste ziehen'],
      ['Zoomen', 'Mausrad (zum Mauszeiger hin)'],
      ['Drehen und Neigen', '{Q} und {E} drehen, {T} und {F} neigen, oder {Shift}/{Alt} gedrückt halten und ziehen'],
      ['Werkzeuge', '{L} Lift, {P} Piste, {B} Piste ändern, {I} Info; alle Werkzeuge auch im Bau-Menü rechts oben und in der Leiste unten'],
      ['Höhenprofil', '{H} schaltet die Karte mit Höhenlinien (alle 20 m) und Steilheitsfarben (blau, rot, schwarz) an und aus; Bäume sind dann ausgeblendet, schraffierte Flächen lassen sich nicht bebauen. Auch Knopf oben rechts'],
      ['Abbrechen', '{Escape} bricht die Eingabe ab, noch einmal {Escape} schaltet das Werkzeug aus; auch rechte Maustaste'],
      ['Piste', 'Punkte klicken, Doppelklick oder {Enter} schließt ab, {Rücktaste} nimmt den letzten Punkt zurück'],
      ['Rückgängig', 'Direkt nach dem Bau einer Anlage (Lift, Piste, Hütte, Garage, Hotel) erscheint unten der Knopf „Rückgängig“ ({Strg}+{Z} oder {Cmd}+{Z}): die Anlage verschwindet, der volle Preis kommt zurück. Nur bis zur nächsten Aktion, höchstens eine Spielstunde lang; nach dem Laden eines Spielstands nicht'],
      ['Tempo', 'Ein neues Spiel startet pausiert. {Leertaste} für Pause und 1×; Knöpfe Pause, 1×, 3×, 5×, 10× links oben'],
    ],
  },
  {
    title: 'So baust du dein Skigebiet',
    ordered: true,
    items: [
      'Lift bauen: Talstation im Tal, Bergstation oben am Hang. Nur Zubringer-Lifte (Standard bei Talstation im Tal) bringen Gäste ins Gebiet; sie gehen vom Parkplatz geradeaus zur Talstation.',
      `Piste bauen: Von der Bergstation talwärts klicken. Die Farbe folgt dem Gefälle: blau bis ${BLUE_MAX_PERCENT} %, rot bis ${RED_MAX_PERCENT} %, schwarz darüber.`,
      `Anbinden: Lift, Piste und Station müssen höchstens ${CONNECTION_RADIUS_TEXT} m auseinander liegen, sonst wechseln Gäste nicht hinüber. Zu Fuß gehen sie dabei höchstens ${WALK_UPHILL_TEXT} bergauf (je nachdem, was mehr ist). Grüne gestrichelte Linien am Boden zeigen die Verbindungen, eine rote Linie zeigt „zu weit“ oder „zu steil“.`,
      'Talfahrt: Führt keine Piste ins Tal, nimmt eine Gondel Heimgehende talwärts mit (im Info-Fenster der Gondel mit „Talfahrt erlaubt“ abschaltbar); ohne Talfahrt und ohne Piste ins Tal warnt dich das Spiel (rot je Lift mit Grund, gelb, wenn Gäste nur mit der Gondel hinunterkommen).',
      `Ausbauen: weitere Lifte, Pisten in allen drei Farben, Hütten (Berghütte mit ${LODGE_SEATS[0]} Plätzen, im Info-Fenster in zwei Stufen auf ${LODGE_SEATS[1]} und ${LODGE_SEATS[2]} Plätze ausbaubar; Gipfelrestaurant mit ${SUMMIT_SEATS} Plätzen nur über der Baumgrenze; ist eine Hütte voll, fahren Gäste weiter; Einnahmen je Gast), Garage mit Pistenraupen (Pflege), Parkplatz-Ausbau und Hotels.`,
      `Skidorf: Rund ${LODGING_PERCENT} % der Gäste übernachten. Sie brauchen ein Bett, wohnen in den Hotels der markierten Dorfzone neben dem Parkplatz und gehen von dort zur Talstation; fehlen Betten, kommen sie nicht. Drei Hotels (je ${HOTEL_START_BEDS} Betten) stehen schon; weitere baust du im Bau-Menü (Gebäude) nur in der Dorfzone, ausbauen kannst du sie im Info-Fenster (+${HOTEL_BED_STEP} Betten, höchstens ${HOTEL_MAX_UPGRADES} Stufen bis ${HOTEL_MAX_BEDS} Betten).`,
    ],
  },
  {
    title: 'Geld und Regeln',
    items: [
      `Einnahmen: Tagesticket (Preis links einstellbar), Hütten, Parkgebühr und Übernachtungen (${HOTEL_NIGHT_PRICE} € je belegtem Bett bei Betriebsschluss). Ausgaben: Bau, Betrieb der Lifte, Hütten und Hotels, Zinsen.`,
      'Das Konto darf ins Minus gehen, dann ist Bauen gesperrt. Die Bank (Knopf „Bank“) gibt Kredit gegen Zinsen.',
      `Skitag: ${OPENING_HOURS_TEXT}. Danach kommt die Tagesbilanz und die Zeit springt auf den nächsten Morgen. Eine Saison dauert ${SEASON_DAYS_TEXT} Skitage, vom ${SEASON_RANGE_TEXT.replace(' bis ', ' bis zum ')}.`,
      'Mehr Gäste kommen bei Abwechslung (blaue, rote und schwarze Pisten), guter Zufriedenheit und passendem Preis. Lange Schlangen und volle Lifte senken die Zufriedenheit.',
      'Gäste wählen ihren Lift nach Kapazität, Fußweg und Schlange und danach, wie voll die Pisten dahinter sind: Ist ein Gebiet überlaufen, weichen sie auf Lifte mit freiem Platz aus, auch wenn der Weg weiter ist.',
      'Die Warnungen links unter der Anzeige sagen dir, was als Nächstes fehlt.',
      `Abreißen erstattet ${REFUND_PERCENT} % der Baukosten; bei teuren Anlagen fragt ein Dialog vorher nach. Parkplatz und Start-Hotels lassen sich nur ausbauen, nicht abreißen.`,
    ],
  },
  {
    title: 'Fahren',
    table: [
      ['Einsteigen', 'Knopf „Fahren“ links oben (Bank, Bilanz, Pisten, Fahren): du startest an der nächsten Talstation, sonst am Parkplatz. Oder Werkzeug „Fahren“ im Bau-Menü rechts oben (Gruppe Fahren): eine Stelle im Gelände anklicken (nicht im Fels), dort geht es bergab los'],
      ['Lenken und bremsen', '{A} und {D} lenken, {S} bremst (Pflug). Die Pfeiltasten gehen auch'],
      ['Stöcke und Hocke', '{W} schiebt dich langsam (bis etwa 29 km/h) mit den Stöcken an, im Flachen und leicht bergauf; schneller geht {W} in die Hocke: mehr Tempo, dafür träger beim Lenken'],
      ['Lift', 'Auf die Rampe an der Talstation fahren, dort steigt {E} ein (man wird durchs Drehkreuz gezogen); {Umschalt} gedrückt halten im Lift ist Zeitraffer'],
      ['Zurücksetzen', '{R} setzt dich auf die Piste zurück'],
      ['Karte', '{M} oder ein Klick auf die Minikarte öffnet die große Karte, das Spiel hält solange an. Mausrad zoomt, Ziehen verschiebt, ein Klick auf Lift oder Piste zeigt Infos. {M} oder {Escape} schließt sie; die Minikarte zoomt mit {+} und {−}'],
      ['Pause', '{Leertaste} hält die Welt an und führt sie wieder weiter'],
      ['Kamera', 'Maus ziehen dreht und neigt die Kamera, Mausrad ändert den Abstand. {C} wechselt in die Ich-Sicht und zurück (auch im Lift)'],
      ['Zurück', 'Der Knopf „Zurück zum Bauen“ oben rechts oder {Escape} führt zurück ins Bauen; um 16:30 geht es von selbst zurück. Die Welt läuft beim Fahren in Echtzeit'],
    ],
  },
  {
    title: 'Speichern',
    items: [
      'Das Spiel sichert von selbst (regelmäßig, am Ende jedes Skitags und beim Schließen des Tabs). „Speichern und beenden“ legt den Stand ab und führt ins Hauptmenü.',
      'Im Hauptmenü kannst du Spielstände laden, löschen, als Datei exportieren und wieder importieren.',
    ],
  },
];

const HELP_BUTTON_TEXT = 'Hilfe';

/** Knopf „Hilfe“, öffnet das Fenster in `host`. */
export function createHelpButton(host: HTMLElement): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn';
  button.title = 'Hilfe: Steuerung, Bauen und Regeln';
  button.append(icon('help'), HELP_BUTTON_TEXT);
  button.addEventListener('click', () => {
    button.blur();
    void showHelp(host);
  });
  return button;
}

/** Neustart der Einführung, solange ein Spiel läuft (setzt `intro.ts`); null = kein Spiel, kein Knopf. */
let introRestart: (() => void) | null = null;

/** Meldet, wie die Einführung neu startet (null beim Verlassen des Spiels). */
export function setIntroRestart(restart: (() => void) | null): void {
  introRestart = restart;
}

/** Zeigt das Hilfefenster modal; Escape oder „×“ beendet es. */
export function showHelp(host: HTMLElement): Promise<void> {
  if (isModalOpen('help')) return Promise.resolve();
  return openModal<void>({
    host,
    kind: 'help',
    backdropClass: 'help-backdrop',
    boxClass: 'help-dialog',
    ariaLabel: 'Hilfe',
    cancel: { value: undefined },
    escape: 'stop',
    backdropClick: true,
    build: (box, close) => {
      const title = document.createElement('h2');
      title.textContent = 'Hilfe';
      box.append(title);
      for (const section of HELP_SECTIONS) {
        const heading = document.createElement('h3');
        heading.textContent = section.title;
        box.append(heading);
        if (section.table) {
          const table = document.createElement('table');
          table.className = 'table help-table';
          for (const [what, how] of section.table) {
            const tr = document.createElement('tr');
            const a = document.createElement('th');
            a.scope = 'row';
            a.textContent = what;
            const b = document.createElement('td');
            appendHelpText(b, how);
            tr.append(a, b);
            table.append(tr);
          }
          box.append(table);
        }
        if (section.items) {
          const list = document.createElement(section.ordered ? 'ol' : 'ul');
          list.className = 'help-list';
          for (const item of section.items) {
            const li = document.createElement('li');
            appendHelpText(li, item);
            list.append(li);
          }
          box.append(list);
        }
      }
      const restart = introRestart;
      if (restart) {
        const again = document.createElement('button');
        again.type = 'button';
        again.className = 'btn';
        again.textContent = 'Einführung neu starten';
        again.addEventListener('click', () => {
          close(undefined);
          restart();
        });
        box.append(again);
      }
      box.prepend(createCloseButton(() => close(undefined)));
    },
  });
}
