// Einstiegspunkt: Renderer anlegen, dann abwechselnd Hauptmenü und Spielsitzung.
import * as THREE from 'three';
import { createMemoryStore, loadGame, type KeyValueStore } from './core/save';
import { installClickSound } from './app/click-sound';
import { isTablet, isTouchOnlyDevice, readDeviceSignals, showTouchOnlyNotice } from './app/device-check';
import { installTouchGestures } from './app/touch-gestures';
import { showDialog } from './app/dialog';
import { mountainName } from './app/format';
import { getSettings, hasStoredSettings, onSettingsChange, qualityProfile, updateSettings } from './app/settings';
import { showMainMenu } from './app/menu';
import { createNewGameState } from './app/sim-setup';
import { runSession, type SessionOptions } from './app/session';
import { TONE_MAPPING_EXPOSURE } from './app/render-pipeline-plan';
import { sessionStartErrorText } from './app/session-errors';

const canvasElement = document.querySelector<HTMLCanvasElement>('#scene');
const uiElement = document.querySelector<HTMLElement>('#ui');
if (!canvasElement || !uiElement) throw new Error('#scene oder #ui fehlt in index.html');
const canvas: HTMLCanvasElement = canvasElement;
const uiHost: HTMLElement = uiElement;

// Sparsam rendern, damit der Rechner nicht heiß läuft: keine Kantenglättung per MSAA und höchstens
// so viele Pixel pro CSS-Pixel, wie die Qualitätsstufe der Einstellungen erlaubt (Standard hoch: 1,5).
function createRenderer(): THREE.WebGLRenderer {
  try {
    return new THREE.WebGLRenderer({ canvas, antialias: false });
  } catch (error) {
    // Ohne WebGL (z. B. zu viele offene Tabs, Grafiktreiber) bliebe die Seite sonst weiß.
    void showDialog(uiHost, 'Grafik nicht verfügbar', 'Der Browser kann die 3D-Grafik nicht starten. Schließe andere Ski-Sim-Tabs oder Programme mit 3D-Grafik und lade die Seite neu.', [{ value: 'reload', label: 'Neu laden' }], 'reload').then(() => window.location.reload());
    throw error;
  }
}
const renderer = createRenderer();
// Geht der Grafik-Kontext während des Spiels verloren (Browser gibt ihn frei), erscheint eine Meldung; der Spielstand ist zwischengespeichert.
canvas.addEventListener('webglcontextlost', (event) => {
  event.preventDefault();
  void showDialog(uiHost, 'Grafik verloren', 'Der Browser hat die 3D-Grafik freigegeben (zum Beispiel wegen vieler offener Tabs). Lade die Seite neu; das Spiel wird regelmäßig zwischengespeichert und ist über „Weiterspielen“ erreichbar.', [{ value: 'reload', label: 'Neu laden' }], 'reload').then(() => window.location.reload());
});
let shownQuality: string | null = null;
const applyPixelRatio = (): void => {
  const { quality } = getSettings();
  if (quality === shownQuality) return; // Nur bei geänderter Stufe neu setzen (setSize leert die Zeichenfläche).
  shownQuality = quality;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, qualityProfile(quality).pixelRatio));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
};
applyPixelRatio();
onSettingsChange(applyPixelRatio);
renderer.setClearColor(0x9cc4e4);
// Bildweg W1a: Tone-Mapping Khronos PBR Neutral (erhält Farben, Schnee bleibt weiß); niedrig im Material-Shader, mittel/hoch im
// OutputPass des Composers (app/render-pipeline.ts). Ausgabe sRGB ist der Standard von three.
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = TONE_MAPPING_EXPOSURE;

/** Lokaler Speicher; sperrt der Browser ihn (blockierte Website-Daten, manche Privatmodi), läuft das Spiel ohne Speichern weiter. */
let storeIsTemporary = false;
function openStore(): KeyValueStore {
  try {
    const local = window.localStorage;
    local.getItem('ski-sim:probe');
    return local;
  } catch {
    storeIsTemporary = true;
    return createMemoryStore();
  }
}
const store = openStore();

// Klick-Ton für alle Knöpfe, auch im Hauptmenü und in Dialogen.
installClickSound();

/** Neuer Seed für einen neuen Berg. Nicht aus dem Spiel-Zufall, sonst wäre jeder Berg gleich. */
function randomSeed(): number {
  const values = new Uint32Array(1);
  crypto.getRandomValues(values);
  return (values[0] ?? 1) | 0;
}

/** Sitzung starten; wirft sie schon beim Aufbau, kommt eine Meldung und es geht zurück ins Hauptmenü. */
async function startSession(options: SessionOptions): Promise<void> {
  try {
    await runSession(options);
  } catch (error) {
    console.error(error);
    // Halb aufgebaute Sitzungen hinterlassen Oberfläche und Animationsschleife: wegräumen.
    renderer.setAnimationLoop(null);
    for (const leftover of uiHost.querySelectorAll('.session-ui')) leftover.remove();
    await showDialog(uiHost, 'Spiel konnte nicht gestartet werden', sessionStartErrorText(error), [{ value: 'ok', label: 'OK' }], 'ok');
  }
}

async function main(): Promise<never> {
  if (storeIsTemporary) {
    await showDialog(uiHost, 'Speichern nicht möglich', 'Der Browser sperrt den Speicher für diese Seite. Du kannst spielen, aber Spielstände gehen beim Neuladen verloren.', [{ value: 'ok', label: 'OK' }], 'ok');
  }
  for (;;) {
    const choice = await showMainMenu(uiHost, store);
    if (choice.kind === 'new') {
      const seed = randomSeed();
      // Ein neues Spiel startet pausiert (Pause-Band und Einführung sagen es); Laden behält das gespeicherte Tempo.
      const state = { ...createNewGameState(seed, choice.difficulty), speed: 0 as const };
      const gameSlot = `game-${(seed >>> 0).toString(16)}`;
      await startSession({ renderer, canvas, uiHost, store, state, gameSlot, name: mountainName(seed), now: Date.now });
      continue;
    }
    const loaded = loadGame(store, choice.slot);
    if (!loaded.ok) {
      await showDialog(uiHost, 'Laden fehlgeschlagen', loaded.reason, [{ value: 'ok', label: 'OK' }], 'ok');
      continue;
    }
    await startSession({
      renderer,
      canvas,
      uiHost,
      store,
      state: loaded.state,
      gameSlot: loaded.meta.gameSlot,
      name: loaded.meta.name,
      now: Date.now,
    });
  }
}

// iPad: Kneifen zoomt die Kamera statt der Seite; beim ersten Start Grafikstufe „mittel“.
const signals = readDeviceSignals();
if (isTablet(signals) && !hasStoredSettings()) updateSettings({ quality: 'medium' });
installTouchGestures(canvas);
// Handy und Tablet ohne Maus: Hinweis statt Spiel (mit „Trotzdem versuchen“ als Ausweg).
if (isTouchOnlyDevice(signals)) showTouchOnlyNotice(uiHost, () => void main());
else void main();
