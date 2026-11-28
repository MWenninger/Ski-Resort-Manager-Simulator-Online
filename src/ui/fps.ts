// Bildraten-Anzeige: kleine Zahl oben in der Mitte, nur wenn in den Einstellungen eingeschaltet.
import './settings.css';
import { getSettings } from '../app/settings';
import type { ViewFactory } from '../app/view';

/** Mittelwert über so viele Sekunden, damit die Zahl lesbar bleibt. */
const WINDOW_SECONDS = 0.5;

export const createFpsView: ViewFactory = (ctx) => {
  const node = document.createElement('div');
  node.className = 'fps-counter';
  node.hidden = true;
  ctx.uiRoot.append(node);
  let seconds = 0;
  let frames = 0;
  return {
    name: 'fps',
    update(frameSeconds) {
      const visible = getSettings().showFps;
      node.hidden = !visible;
      if (!visible) {
        seconds = 0;
        frames = 0;
        return;
      }
      seconds += frameSeconds;
      frames++;
      if (seconds >= WINDOW_SECONDS) {
        node.textContent = `${Math.round(frames / seconds)} Bilder/s`;
        seconds = 0;
        frames = 0;
      }
    },
    dispose() {
      node.remove();
    },
  };
};
