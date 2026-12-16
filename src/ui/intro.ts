// Einführung und Werkzeug-Hinweise (Schnell-Einführung inzwischen): eine kleine Karte oben in der Mitte führt in fünf
// kurzen Schritten durch Lift, Piste, Start und Fahren (Schritt aus `introStepIndex`), der passende Knopf leuchtet (`data-intro`).
// Sie erscheint in jeder neuen Welt (noch ohne Lift) einmal; „Überspringen“ oder „Fertig“ merkt sich der Browser je Welt (Seed),
// nicht der Spielstand. In der Hilfe startet „Einführung neu starten“ sie wieder; dann blättert man mit „Weiter“ selbst.
// Über der Werkzeugleiste steht ein Hinweis zum gewählten Werkzeug.
import './help.css';
import type { ToolId, ViewFactory } from '../app/view';
import { setIntroRestart } from './help-panel';
import { introStepIndex, introStorageKey, INTRO_STEPS, TOOL_HINTS } from './intro-steps';

const HIGHLIGHT_CLASS = 'intro-highlight';

function readDone(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeDone(key: string): void {
  try {
    window.localStorage.setItem(key, '1');
  } catch {
    // Dann erscheint sie beim nächsten Laden dieser Welt noch einmal; nicht schlimm.
  }
}

export const createIntroView: ViewFactory = (ctx) => {
  const { game, tools, uiRoot, drive } = ctx;
  const storageKey = introStorageKey(game.state.seed);

  // ---- Werkzeug-Hinweis ----
  const hint = document.createElement('div');
  hint.className = 'tool-hint';
  hint.hidden = true;
  uiRoot.append(hint);
  let tool: ToolId = 'none';
  const showHint = (next: ToolId): void => {
    tool = next;
    const text = TOOL_HINTS[next];
    hint.hidden = text === null;
    hint.textContent = text ?? '';
  };
  const offTool = tools.onChange(showHint);

  // ---- Einführung ----
  let card: HTMLDivElement | null = null;
  let titleNode: HTMLElement | null = null;
  let textNode: HTMLElement | null = null;
  let nextButton: HTMLButtonElement | null = null;
  let closeButton: HTMLButtonElement | null = null;
  let shownStep = -1;
  let highlighted: Element | null = null;
  /** Das Spiel lief schon (Tempo über 0); bleibt wahr, damit Schritt 4 beim Pausieren nicht zurückspringt. */
  let started = false;
  /** Neu gestartet aus der Hilfe: man blättert selbst (`manualStep`), der Zustand schiebt nur weiter, nie zurück. */
  let manual = false;
  let manualStep = 0;

  const setHighlight = (target: string | undefined): void => {
    highlighted?.classList.remove(HIGHLIGHT_CLASS);
    highlighted = target ? uiRoot.querySelector(`[data-intro="${target}"]`) : null;
    highlighted?.classList.add(HIGHLIGHT_CLASS);
  };
  const closeIntro = (): void => {
    writeDone(storageKey);
    setHighlight(undefined);
    card?.remove();
    card = null;
    shownStep = -1;
  };
  const openIntro = (): void => {
    if (card) return;
    card = document.createElement('div');
    card.className = 'card intro-card';
    card.setAttribute('role', 'status');
    titleNode = document.createElement('strong');
    textNode = document.createElement('p');
    const row = document.createElement('div');
    row.className = 'intro-buttons';
    nextButton = document.createElement('button');
    nextButton.type = 'button';
    nextButton.className = 'btn';
    nextButton.textContent = 'Weiter';
    nextButton.addEventListener('click', () => {
      nextButton?.blur();
      manualStep = Math.min(manualStep + 1, INTRO_STEPS.length - 1);
    });
    closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'btn btn-quiet';
    closeButton.addEventListener('click', closeIntro);
    row.append(nextButton, closeButton);
    card.append(titleNode, textNode, row);
    uiRoot.append(card);
    shownStep = -1;
  };
  // Nur in einer neuen Welt (noch kein Lift), solange sie dort nicht weggeklickt wurde.
  if (!readDone(storageKey) && game.state.lifts.length === 0) openIntro();
  setIntroRestart(() => {
    manual = true;
    manualStep = 0;
    openIntro();
  });
  // Wer in den Fahrmodus geht, hat den letzten Schritt erledigt.
  const offDrive = drive.onChange((active) => {
    if (active && card && shownStep === INTRO_STEPS.length - 1) closeIntro();
  });

  return {
    name: 'intro',
    update() {
      if (game.state.speed > 0) started = true;
      if (!card || !titleNode || !textNode || !closeButton || !nextButton) return;
      const auto = introStepIndex({ state: game.state, tool, started });
      if (manual) manualStep = Math.max(manualStep, auto);
      const index = manual ? manualStep : auto;
      if (index === shownStep) return;
      shownStep = index;
      const step = INTRO_STEPS[index];
      if (!step) return;
      const last = index === INTRO_STEPS.length - 1;
      titleNode.textContent = step.title;
      textNode.textContent = step.text;
      nextButton.hidden = !manual || last;
      closeButton.textContent = last ? 'Fertig' : 'Überspringen';
      setHighlight(step.target);
    },
    dispose() {
      offTool();
      offDrive();
      setIntroRestart(null);
      setHighlight(undefined);
      hint.remove();
      card?.remove();
    },
  };
};
