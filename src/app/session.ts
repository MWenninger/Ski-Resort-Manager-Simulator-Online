// Eine Spielsitzung: Szene aufbauen, Simulation und Darstellung laufen lassen,
// speichern, beim Verlassen nachfragen. Endet, wenn der Spieler ins Hauptmenü geht.
import * as THREE from 'three';
import { Game } from '../core/game';
import { createHelpButton } from '../ui/help-panel';
import { createProfileButton, createProfileLegend } from '../ui/profile-panel';
import { openModalCount } from '../ui/modal-stack';
import { createSettingsButton } from '../ui/settings-panel';
import { computeWarnings, type GiveUpRecord } from '../ui/warnings';
import { CAMERA_NEAR, cameraFar, createLighting } from './lighting';
import { GAME_SECONDS_PER_REAL_SECOND, SIM_STEP, FixedStepClock } from '../core/loop';
import type { KeyValueStore } from '../core/save';
import { buildSeasonSummary } from '../core/season';
import type { GameState } from '../core/state';
import { showDialog } from './dialog';
import { installDevHooks } from './dev-hooks';
import { DisplayClock } from './display-clock';
import { FrameProfile } from './frame-profile';
import { createRenderPipeline, type RenderPipeline } from './render-pipeline';
import { showSeasonEnd } from './season-end';
import {
  autosaveOnLeave,
  autosaveOnVisibility,
  budgetExceeded,
  driveClockSeconds,
  driveDisplayRate,
  driveNoticesDue,
  frameSecondsSince,
  saveBeforeExit,
  shouldLeaveDrive,
  shouldShowSeasonEnd,
  simBudgetMs,
  skipFrame,
} from './session-decisions';
import { runTeardown, updateViews, type UpdatableView } from './session-errors';
import { createSaver } from './session-saving';
import { VIEW_FACTORIES } from './modules';
import { startGame } from './sim-setup';
import { CameraJump, DriveMode, ProfileMode, ToolState, type ConfirmRequest, type ViewContext, type ViewModule } from './view';

/** Höchstzahl gemerkter Aufgeber für die Warnungen im Fahrmodus (wie im HUD). */
const MAX_DRIVE_GIVE_UPS = 50;
/** Startwert des Warnungs-Takts: sofort fällig (beim Einstieg erscheinen die Warnungen im ersten Bild). */
const DRIVE_NOTICE_START = Number.POSITIVE_INFINITY;

/** Rückfrage als Dialog: nur „ja“ bestätigt; Escape und Abbrechen verneinen, bei Abriss ist „Abbrechen“ vorbelegt. */
async function askConfirm(host: HTMLElement, request: ConfirmRequest): Promise<boolean> {
  const answer = await showDialog<'yes' | 'no'>(
    host,
    request.title,
    request.text,
    [
      { value: 'no', label: request.cancelLabel },
      { value: 'yes', label: request.confirmLabel, style: request.danger ? 'danger' : 'primary' },
    ],
    'no',
  );
  return answer === 'yes';
}

export interface SessionOptions {
  renderer: THREE.WebGLRenderer;
  canvas: HTMLCanvasElement;
  uiHost: HTMLElement;
  store: KeyValueStore;
  state: GameState;
  /** Speicherplatz dieses Spiels. */
  gameSlot: string;
  name: string;
  /** Echte Uhrzeit in ms, nur für den Zeitstempel der Spielstände. */
  now: () => number;
}

/** Läuft, bis der Spieler ins Hauptmenü zurückkehrt. */
export function runSession(options: SessionOptions): Promise<void> {
  const { renderer, canvas, uiHost, store, state, gameSlot, name, now } = options;

  // Aufbau und Betrieb in einem try: Wirft der Aufbau, wird wie bei `finish` aufgeräumt und der Fehler weitergereicht.
  let finished = false;
  let resolveDone: () => void = () => {};
  const done = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });
  let gameH: Game | null = null;
  let lightingH: ReturnType<typeof createLighting> | null = null;
  let uiRootH: HTMLElement | null = null;
  let sceneH: THREE.Scene | null = null;
  let profileControl: ReturnType<typeof createProfileButton> | null = null;
  let disposeLegend: (() => void) | null = null;
  let offDayEnded: (() => void) | null = null;
  let offGaveUp: (() => void) | null = null;
  let offDevHooks: (() => void) | null = null;
  let pipelineH: RenderPipeline | null = null;
  const views: ViewModule[] = [];
  // Platzhalter, die nach dem Aufbau echt belegt werden (Browser-Ereignisse).
  let onBeforeUnload: ((event: BeforeUnloadEvent) => void) | null = null;
  let onPageHide: (() => void) | null = null;
  let onVisibility: (() => void) | null = null;
  let onResize: (() => void) | null = null;

  /** Räumt alles Erzeugte auf (auch einen halb fertigen Aufbau) und beendet die Sitzung; nur einmal wirksam. */
  const finish = (): void => {
    if (finished) return;
    finished = true;
    try {
      runTeardown([
        () => renderer.setAnimationLoop(null),
        profileControl && (() => profileControl?.dispose()),
        disposeLegend,
        offDayEnded,
        offGaveUp,
        offDevHooks,
        onBeforeUnload && (() => window.removeEventListener('beforeunload', onBeforeUnload as EventListener)),
        onPageHide && (() => window.removeEventListener('pagehide', onPageHide as EventListener)),
        onVisibility && (() => document.removeEventListener('visibilitychange', onVisibility as EventListener)),
        onResize && (() => window.removeEventListener('resize', onResize as EventListener)),
        ...[...views].reverse().map((view) => () => view.dispose()),
        lightingH && (() => lightingH?.dispose()),
        gameH && (() => gameH?.dispose()),
        pipelineH && (() => pipelineH?.dispose()),
        sceneH && (() => sceneH?.clear()),
        uiRootH && (() => uiRootH?.remove()),
        () => renderer.clear(),
      ]);
    } finally {
      resolveDone();
    }
  };

  try {
  // Startfolge (Gelände, Änderungsschicht, Parkplatz, Start-Hotels, Spiel, Module) steht in `sim-setup.ts`.
  const { game, terrain } = startGame(state);
  gameH = game;

  const scene = new THREE.Scene();
  sceneH = scene;
  const camera = new THREE.PerspectiveCamera(45, 1, CAMERA_NEAR, cameraFar(terrain));
  const lighting = createLighting(scene, renderer, terrain, camera, state.seed);
  // Bildweg W1a: Tone-Mapping und Kantenglättung je Qualitätsstufe (render-pipeline.ts).
  // Die Linse der Ich-Sicht kommt aus dem Fahrmodus (`ctx` entsteht erst unten; gelesen wird erst beim Zeichnen).
  // Tempo für die Bewegungsunschärfe (nur „hoch“); nicht in der Pause, nicht im Zeitraffer und nicht im Lift.
  const blurSpeed = (): number => {
    const drive = ctx.drive;
    return drive.active && !drive.paused && drive.boost <= 1 && !drive.telemetry.seat ? drive.telemetry.speed : 0;
  };
  const pipeline = createRenderPipeline(renderer, scene, camera, () => ctx.drive.lens, () => ctx.drive.active, blurSpeed);
  pipelineH = pipeline;
  lightingH = lighting;

  const uiRoot = document.createElement('div');
  uiRoot.className = 'session-ui';
  uiRootH = uiRoot;
  uiHost.append(uiRoot);

  const ctx: ViewContext = { scene, camera, renderer, canvas, uiRoot, modalOpen: () => openModalCount() > 0, confirm: (request) => askConfirm(uiRoot, request), game, terrain, tools: new ToolState(), profile: new ProfileMode(), drive: new DriveMode(), cameraJump: new CameraJump(), display: new DisplayClock() };
  // Jede Ansicht sofort eintragen: wirft eine spätere Fabrik, räumt `finish` die bereits erzeugten auf.
  // Bildzeit-Messung (nur Entwicklungsserver): Dauer je Abschnitt und je Ansicht in ms.
  const frameProfile = import.meta.env.DEV ? new FrameProfile() : null;
  const frameParts: Record<string, number> = {};
  const lap = (part: string, start: number): number => {
    const end = performance.now();
    frameParts[part] = (frameParts[part] ?? 0) + end - start;
    return end;
  };
  for (const factory of VIEW_FACTORIES) {
    const view = factory(ctx);
    if (!frameProfile) {
      views.push(view);
      continue;
    }
    const part = `view:${view.name}`;
    views.push({ name: view.name, update: (seconds) => { const start = performance.now(); try { view.update(seconds); } finally { lap(part, start); } }, dispose: () => view.dispose() });
  }
  // Entwicklungs-Haken `__renderStats`, `__grafik`, `__frameStats` (Konsole); im Produktions-Build fällt das samt Datei weg.
  if (import.meta.env.DEV) offDevHooks = installDevHooks(ctx, frameProfile ?? undefined, () => pipeline.frame);

  // Speichern, Zwischenspeichern und der Merker für ungespeicherte Änderungen (session-saving.ts).
  const saver = createSaver({
    store,
    gameSlot,
    name,
    state,
    revision: () => game.revision,
    now,
    notify: (title, message) => {
      void showDialog(uiRoot, title, message, [{ value: 'ok', label: 'OK' }], 'ok');
    },
    isFinished: () => finished,
  });
  const { isDirty, save, autosave, hasOwnSave, removeOwnAutosave } = saver;

  // Zusätzlich zum Zeitintervall: bei jedem Tagesende zwischenspeichern (es gibt keinen Speichern-Knopf mehr).
  // Betriebsschluss im Fahrmodus: Merker für die Schleife (sie verlässt den Fahrmodus, bevor die Darstellung den Nachtsprung sieht).
  let dayEndedInFrame = false;
  offDayEnded = game.events.on('dayEnded', () => {
    dayEndedInFrame = true;
    if (autosaveOnLeave(isDirty())) autosave();
  });
  // Warnungen fürs Fahr-HUD (`ui/` darf von `rider/` nicht importiert werden): die Sitzung rechnet sie wie die HUD-Karte und
  // reicht nur Texte über `ctx.drive`. Aufgeber merkt sie sich selbst (wie `ui/index.ts`).
  const giveUps: GiveUpRecord[] = [];
  offGaveUp = game.events.on('guestGaveUp', (event) => {
    giveUps.push({ time: state.time, reason: event.reason, ...(event.skill ? { skill: event.skill } : {}) });
    while (giveUps.length > MAX_DRIVE_GIVE_UPS) giveUps.shift();
  });
  let noticeClock = DRIVE_NOTICE_START;

  // Browser-Ereignisse
  onBeforeUnload = (event: BeforeUnloadEvent): void => {
    if (!autosaveOnLeave(isDirty())) return;
    autosave();
    event.preventDefault();
  };
  onPageHide = (): void => {
    if (autosaveOnLeave(isDirty())) autosave();
  };
  onVisibility = (): void => {
    if (autosaveOnVisibility(document.visibilityState, isDirty())) autosave();
  };
  onResize = (): void => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    renderer.setSize(width, height, false);
    pipeline.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  window.addEventListener('beforeunload', onBeforeUnload);
  window.addEventListener('pagehide', onPageHide);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('resize', onResize);
  onResize();

  // Spielschleife: Simulation in festen Schritten, Zeichnen pro Bild.
  const clock = new FixedStepClock();
  let dialogOpen = false;
  let lastFrame: number | null = null;
  const failedViews = new Set<UpdatableView>();
  /** Saisonende: Bilanz zeigen und wählen lassen. Das Spiel steht (Saison beendet, dialogOpen). */
  const handleSeasonEnd = async (): Promise<void> => {
    dialogOpen = true;
    // Schlägt das Speichern fehl, erscheint die Fehlermeldung, und die Wahl wird nach deren Schließen erneut angeboten
    // (nicht bei jedem Bild, sonst stapeln sich die Fenster).
    for (;;) {
      const choice = await showSeasonEnd(uiRoot, buildSeasonSummary(state));
      if (choice.kind === 'continue') {
        game.execute({ type: 'startNextSeason' });
        game.execute({ type: 'setSpeed', speed: 1 });
        dialogOpen = false;
        return;
      }
      // „Speichern und beenden“: Spielstand ablegen, dann zurück ins Hauptmenü.
      if (save()) {
        finish();
        return;
      }
    }
  };

  renderer.setAnimationLoop((timestamp: number) => {
    // Bildrate begrenzen (spart Strom und Wärme, die Simulation läuft über frameSeconds unverändert weiter).
    if (skipFrame(timestamp, lastFrame)) return;
    const frameSeconds = frameSecondsSince(timestamp, lastFrame);
    lastFrame = timestamp;
    for (const key of Object.keys(frameParts)) delete frameParts[key];
    let mark = frameProfile ? performance.now() : 0;
    let stepsDone = 0;
    // Fahrmodus: die Welt läuft in Echtzeit (Zeitfaktor der Sitzung), `state.speed` bleibt unberührt und kommt beim Verlassen zurück.
    const driving = ctx.drive.active;
    const steps = dialogOpen
      ? 0
      : driving
        ? clock.advance(driveClockSeconds(frameSeconds, ctx.drive.boost, ctx.drive.paused, GAME_SECONDS_PER_REAL_SECOND), 1)
        : clock.advance(frameSeconds, state.speed);
    const budgetMs = simBudgetMs(frameSeconds * 1000);
    const budgetStart = performance.now();
    for (let i = 0; i < steps; i++) {
      game.step(SIM_STEP);
      stepsDone++;
      // Ein Schritt kostet bei vielen Gästen über 1 ms, die Zeitmessung nur Mikrosekunden: nach jedem Schritt prüfen.
      // Bei Überschreitung verfällt der Rest dieses Bildes.
      if (budgetExceeded(i, steps, performance.now() - budgetStart, budgetMs)) {
        clock.reset();
        break;
      }
    }
    if (frameProfile) mark = lap('sim', mark);
    // Betriebsschluss oder Saisonende: zurück ins Management, bevor die Darstellung den Sprung auf den nächsten Morgen als Fahrer
    // erlebt und bevor das Saisonfenster erscheint (die Tagesbilanz öffnet sich dabei nicht von selbst).
    if (shouldLeaveDrive(ctx.drive.active, dayEndedInFrame, state.season.ended)) ctx.drive.exit();
    dayEndedInFrame = false;
    if (saver.autosaveIsDue()) autosave();
    if (shouldShowSeasonEnd(state.season.ended, dialogOpen)) {
      handleSeasonEnd().catch(() => {
        // Nach `finish` ist die Sitzung zu: keinen Dialog mehr zeigen (`finish` hat `done` bereits aufgelöst).
        if (finished) return;
        // Wirft Fenster oder Speichern, bleibt sonst das Spiel für immer angehalten: Fenster freigeben und melden.
        // Erst nach dem Schließen der Meldung wieder freigeben, sonst stapeln sich die Fenster in jedem Bild.
        dialogOpen = true;
        void showDialog(uiRoot, 'Saisonende fehlgeschlagen', 'Die Saisonbilanz konnte nicht angezeigt werden. Nach „OK“ läuft das Spiel weiter und versucht es erneut.', [{ value: 'ok', label: 'OK' }], 'ok').then(() => {
          dialogOpen = false;
        });
      });
    }
    // Anzeigeuhr: einmal pro Bild, nach den Schritten; Sessel und Figuren laufen darauf, nicht auf state.time.
    ctx.display.advance(frameSeconds, state.speed, state.time, ctx.drive.active ? driveDisplayRate(ctx.drive.boost, ctx.drive.paused) : undefined);
    // Warnungen fürs Fahr-HUD im Takt (nur im Fahrmodus; beim Einstieg sofort).
    if (ctx.drive.active) {
      noticeClock += frameSeconds;
      if (driveNoticesDue(noticeClock)) {
        noticeClock = 0;
        ctx.drive.setNotices(computeWarnings(state, giveUps, terrain).map((w) => ({ text: w.text, level: w.level })));
      }
    } else {
      noticeClock = DRIVE_NOTICE_START;
    }
    if (frameProfile) lap('session', mark);
    updateViews(views, frameSeconds, failedViews, (error) => {
      // Eine Ansicht wirft: einmal melden und sichern, das Bild läuft mit den übrigen Ansichten weiter.
      console.error('Fehler in einer Ansicht', error);
      if (isDirty()) autosave();
      void showDialog(uiRoot, 'Fehler in der Darstellung', 'Ein Teil der Darstellung ist ausgefallen. Das Spiel wurde zwischengespeichert; speichere und starte es am besten neu.', [{ value: 'ok', label: 'OK' }], 'ok');
    });
    if (frameProfile) mark = performance.now();
    // Nahe Schattenkarte folgt im Fahrmodus dem Fahrer.
    const rider = ctx.drive.active ? ctx.drive.telemetry : null;
    lighting.update(state.time, frameSeconds, rider?.x ?? null, rider?.z ?? null);
    if (frameProfile) mark = lap('lighting', mark);
    pipeline.render(frameSeconds * 1000);
    if (frameProfile) {
      lap('render', mark);
      frameProfile.record({ interval: frameSeconds * 1000, parts: { ...frameParts }, steps: stepsDone });
    }
  });

  {
    // Höhenprofil (Taste H): Knopf in der Knopfreihe oben rechts und Legende unten links.
    profileControl = createProfileButton(ctx.profile);
    disposeLegend = createProfileLegend(uiRoot, ctx.profile);
    const profileButton = profileControl.button;
    const buttons = document.createElement('div');
    buttons.className = 'session-buttons';

    const menuButton = document.createElement('button');
    menuButton.type = 'button';
    menuButton.className = 'btn';
    menuButton.title = 'Spielstand speichern und zum Hauptmenü zurückkehren';
    menuButton.textContent = 'Speichern und beenden';
    menuButton.addEventListener('click', () => {
      if (dialogOpen) return;
      // Die Zwischenspeicherung nur löschen, wenn der Stand sicher im eigenen Platz liegt: ungeänderte Spiele, die aus der
      // Zwischenspeicherung geladen wurden, sind sonst nirgends gespeichert.
      if (saveBeforeExit(isDirty(), hasOwnSave())) {
        if (!save()) return;
      }
      removeOwnAutosave();
      finish();
    });

    buttons.append(menuButton, createHelpButton(uiRoot), profileButton, createSettingsButton(uiRoot));
    uiRoot.append(buttons);
  }
  } catch (error) {
    finish();
    throw error;
  }
  return done;
}
