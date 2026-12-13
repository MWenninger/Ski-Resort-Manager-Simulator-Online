// Leistungstest per Knopf (im Einstellungsfenster): misst in der laufenden Ansicht die Bildzeit je Schritt, indem er
// Einstellungen nacheinander abschaltet, und zeigt eine Tabelle. Die Zeit kommt aus den Zeitstempeln von
// requestAnimationFrame (keine eigene Uhr). Alle Einstellungen werden am Ende exakt zurückgesetzt (auch bei Abbruch).
// Reine Logik: `app/bench-plan.ts`.
import {
  BENCH_STEP_MS,
  BENCH_STEPS,
  formatDiff,
  formatMs,
  formatReport,
  gainLine,
  environmentLine,
  makeResult,
  type BenchEnvironment,
  type BenchResult,
  type BenchStep,
} from '../app/bench-plan';
import { getSettings, updateSettings, type Settings } from '../app/settings';
import { setSkyExtras } from '../render/atmosphere';

export interface BenchSection {
  element: HTMLElement;
  /** Bricht einen laufenden Test ab (Fenster geschlossen) und stellt alles zurück. */
  dispose: () => void;
}

/** Wartet auf Animationsbilder und sammelt ihre Zeitstempel für `durationMs`; wirft bei Abbruch oder Hintergrund-Tab. */
function collectFrames(durationMs: number, signal: AbortSignal): Promise<number[]> {
  return new Promise((resolve, reject) => {
    const stamps: number[] = [];
    const tick = (time: number): void => {
      if (signal.aborted) return reject(new Error('Abgebrochen.'));
      if (document.hidden) return reject(new Error('Abgebrochen: Der Tab ist im Hintergrund, dort werden keine Bilder gezeichnet.'));
      stamps.push(time);
      if (stamps.length > 1 && time - stamps[0]! >= durationMs) return resolve(stamps);
      window.requestAnimationFrame(tick);
    };
    window.requestAnimationFrame(tick);
  });
}

function applyStep(base: Readonly<Settings>, step: BenchStep): void {
  updateSettings({ ...base, ...step.patch });
  setSkyExtras(step.skyExtras);
}

function cell(text: string, tag: 'td' | 'th' = 'td', numeric = false): HTMLTableCellElement {
  const c = document.createElement(tag);
  c.textContent = text;
  if (numeric) c.className = 'bench-num';
  return c;
}

/** Abschnitt „Leistung“ mit Knopf „Leistung messen“, Fortschritt, Tabelle und „Ergebnis kopieren“. */
export function createBenchSection(): BenchSection {
  const element = document.createElement('div');
  element.className = 'bench';

  const heading = document.createElement('h3');
  heading.textContent = 'Leistung';
  const intro = document.createElement('p');
  intro.className = 'settings-hint';
  intro.textContent = `Misst etwa ${Math.round((BENCH_STEPS.length * BENCH_STEP_MS) / 1000)} Sekunden lang die Bildzeit und schaltet dabei nacheinander Grafikteile ab, um den größten Bremser zu finden. Das Spiel läuft weiter; bitte nichts bedienen. Danach gilt wieder Ihre Einstellung.`;

  const buttons = document.createElement('div');
  buttons.className = 'bench-buttons';
  const start = document.createElement('button');
  start.type = 'button';
  start.className = 'btn';
  start.textContent = 'Leistung messen';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'btn';
  cancel.textContent = 'Abbrechen';
  cancel.hidden = true;
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'btn';
  copy.textContent = 'Ergebnis kopieren';
  copy.hidden = true;
  buttons.append(start, cancel, copy);

  const status = document.createElement('p');
  status.className = 'settings-hint bench-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');

  const resultBox = document.createElement('div');
  resultBox.className = 'bench-result';
  const fallback = document.createElement('textarea');
  fallback.className = 'bench-fallback';
  fallback.readOnly = true;
  fallback.hidden = true;
  fallback.setAttribute('aria-label', 'Ergebnis als Text');

  element.append(heading, intro, buttons, status, resultBox, fallback);

  let controller: AbortController | null = null;
  let reportText = '';
  // Falls die Seite mitten im Test verlassen wird: gespeicherte Einstellungen nicht verändert zurücklassen.
  let restoreOnLeave: (() => void) | null = null;
  const onPageHide = (): void => restoreOnLeave?.();
  window.addEventListener('pagehide', onPageHide);

  const render = (results: readonly BenchResult[], env: BenchEnvironment): void => {
    resultBox.replaceChildren();
    const table = document.createElement('table');
    table.className = 'bench-table';
    const head = document.createElement('tr');
    head.append(cell('Schritt', 'th'), cell('ms/Bild', 'th', true), cell('Bilder/s', 'th', true), cell('Differenz ms', 'th', true));
    const thead = document.createElement('thead');
    thead.append(head);
    const body = document.createElement('tbody');
    for (const r of results) {
      const tr = document.createElement('tr');
      const label = cell(r.step.label);
      label.title = r.step.detail;
      tr.append(label, cell(formatMs(r.medianMs), 'td', true), cell(r.fps.toFixed(1).replace('.', ','), 'td', true), cell(r.step.id === 'base' ? '–' : formatDiff(r.diffMs), 'td', true));
      body.append(tr);
    }
    table.append(thead, body);
    const gain = document.createElement('p');
    gain.className = 'bench-gain';
    gain.textContent = gainLine(results);
    const env1 = document.createElement('p');
    env1.className = 'settings-hint';
    env1.textContent = environmentLine(env);
    const note = document.createElement('p');
    note.className = 'settings-hint';
    note.textContent = 'Die Stufen „Mittel“, „Niedrig“ und „Alles zusammen“ ändern mehrere Dinge zugleich. Über 60 Bilder/s zeigt die Messung nicht (Bildschirmfrequenz).';
    resultBox.append(table, gain, env1, note);
  };

  const run = async (): Promise<void> => {
    const base: Settings = { ...getSettings() };
    const env: BenchEnvironment = { quality: base.quality, width: window.innerWidth, height: window.innerHeight, pixelRatio: window.devicePixelRatio };
    const abort = new AbortController();
    controller = abort;
    start.disabled = true;
    cancel.hidden = false;
    copy.hidden = true;
    fallback.hidden = true;
    resultBox.replaceChildren();
    const results: BenchResult[] = [];
    restoreOnLeave = () => {
      updateSettings({ ...base });
      setSkyExtras(true);
    };
    try {
      let baseMs: number | null = null;
      for (let i = 0; i < BENCH_STEPS.length; i += 1) {
        const step = BENCH_STEPS[i]!;
        status.textContent = `Schritt ${i + 1} von ${BENCH_STEPS.length}: ${step.label} …`;
        applyStep(base, step);
        const stamps = await collectFrames(BENCH_STEP_MS, abort.signal);
        const result = makeResult(step, stamps, baseMs);
        if (baseMs === null) baseMs = result.medianMs;
        results.push(result);
      }
      status.textContent = 'Fertig.';
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Der Test ist fehlgeschlagen.';
    } finally {
      restoreOnLeave?.();
      restoreOnLeave = null;
      controller = null;
      start.disabled = false;
      cancel.hidden = true;
    }
    if (results.length > 0) {
      render(results, env);
      reportText = formatReport(results, env);
      copy.hidden = false;
      if (results.length < BENCH_STEPS.length) status.textContent += ' Teilergebnis bis zum Abbruch.';
    }
  };

  start.addEventListener('click', () => void run());
  cancel.addEventListener('click', () => controller?.abort());
  copy.addEventListener('click', () => {
    const showFallback = (): void => {
      fallback.value = reportText;
      fallback.hidden = false;
      fallback.focus();
      fallback.select();
      status.textContent = 'Kopieren nicht möglich: Text ist markiert, bitte mit Strg+C bzw. Cmd+C kopieren.';
    };
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (!clipboard) return showFallback();
    clipboard.writeText(reportText).then(
      () => {
        status.textContent = 'Ergebnis in die Zwischenablage kopiert.';
      },
      showFallback,
    );
  });

  return {
    element,
    dispose: () => {
      controller?.abort();
      window.removeEventListener('pagehide', onPageHide);
    },
  };
}
