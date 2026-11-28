// Pause-Band oben mittig: zeigt ein stehendes Spiel, solange das Tempo 0 ist.
// Liegt auf der HUD-Ebene, fängt keine Klicks und wird von Meldungen (Toast) überdeckt, nicht umgekehrt.
import { OPEN_SECONDS } from '../core/day';
import { icon } from './icons';

/** Das Band erscheint genau dann, wenn das Spiel steht (Tempo 0). */
export function pauseBandVisible(speed: number): boolean {
  return speed === 0;
}

/** Text des Bands mitten im Spiel. */
export const PAUSE_BAND_TEXT = 'Pausiert – Leertaste zum Fortsetzen';

/** Text des Bands bei einem frischen Spiel (Tag 1, Öffnungszeit, noch nichts gelaufen): das neue Spiel startet pausiert. */
export const PAUSE_BAND_START_TEXT = 'Pausiert – Leertaste oder Tempo-Knopf zum Start';

/** Welcher Text zum Stand passt: Spielzeit noch genau am Skitag-Beginn = das Spiel hat noch nicht gelaufen. */
export function pauseBandText(time: number): string {
  return time === OPEN_SECONDS ? PAUSE_BAND_START_TEXT : PAUSE_BAND_TEXT;
}

export interface PauseBand {
  /** Zeigt oder versteckt das Band nach dem aktuellen Tempo. */
  update(speed: number, time: number): void;
  dispose(): void;
}

/** Hängt das Band an `parent` (die Oberfläche der Sitzung). */
export function createPauseBand(parent: HTMLElement): PauseBand {
  const node = document.createElement('div');
  node.className = 'hud-pause';
  node.setAttribute('role', 'status');
  const text = document.createElement('span');
  text.textContent = PAUSE_BAND_TEXT;
  node.append(icon('pause'), text);
  node.hidden = true;
  parent.append(node);
  return {
    update(speed, time) {
      const visible = pauseBandVisible(speed);
      const label = pauseBandText(time);
      if (text.textContent !== label) text.textContent = label;
      if (node.hidden === visible) node.hidden = !visible;
    },
    dispose() {
      node.remove();
    },
  };
}
