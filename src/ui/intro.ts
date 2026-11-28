// Einführung und Werkzeug-Hinweise: eine kleine Karte oben in der Mitte führt beim ersten Spiel durch Lift und
// Piste (Schritt aus dem Zustand, `introStepIndex`); über der Werkzeugleiste steht ein Hinweis zum gewählten Werkzeug.
// Die Einführung läuft nur, bis sie beendet wird oder alle Schritte erledigt sind; das merkt sich der Browser (nicht der Spielstand).
import './help.css';
import type { ViewFactory } from '../app/view';
import { introStepIndex, INTRO_STEPS, TOOL_HINTS } from './intro-steps';

const STORAGE_KEY = 'ski-sim:intro-done';

function introDone(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function markIntroDone(): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, '1');
  } catch {
    // Dann erscheint sie beim nächsten Spiel noch einmal; nicht schlimm.
  }
}

export const createIntroView: ViewFactory = (ctx) => {
  const { game, tools, uiRoot } = ctx;

  // ---- Werkzeug-Hinweis ----
  const hint = document.createElement('div');
  hint.className = 'tool-hint';
  hint.hidden = true;
  uiRoot.append(hint);
  const showHint = (tool: Parameters<typeof tools.set>[0]): void => {
    const text = TOOL_HINTS[tool];
    hint.hidden = text === null;
    hint.textContent = text ?? '';
  };
  const offTool = tools.onChange(showHint);

  // ---- Einführung ----
  // Nur im ersten Spiel (solange nicht beendet) und nur, wenn noch nicht alles gebaut ist.
  let card: HTMLDivElement | null = null;
  let titleNode: HTMLElement | null = null;
  let textNode: HTMLElement | null = null;
  let closeButton: HTMLButtonElement | null = null;
  let shownStep = -1;
  const closeIntro = (): void => {
    markIntroDone();
    card?.remove();
    card = null;
  };
  if (!introDone() && introStepIndex(game.state) < INTRO_STEPS.length - 1) {
    card = document.createElement('div');
    card.className = 'card intro-card';
    card.setAttribute('role', 'status');
    titleNode = document.createElement('strong');
    textNode = document.createElement('p');
    closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'btn btn-quiet';
    closeButton.addEventListener('click', closeIntro);
    card.append(titleNode, textNode, closeButton);
    uiRoot.append(card);
  }

  return {
    name: 'intro',
    update() {
      if (!card || !titleNode || !textNode || !closeButton) return;
      const index = introStepIndex(game.state);
      if (index === shownStep) return;
      shownStep = index;
      const step = INTRO_STEPS[index];
      if (!step) return;
      titleNode.textContent = step.title;
      textNode.textContent = step.text;
      closeButton.textContent = index === INTRO_STEPS.length - 1 ? 'Los geht’s' : 'Einführung beenden';
    },
    dispose() {
      offTool();
      hint.remove();
      card?.remove();
    },
  };
};
