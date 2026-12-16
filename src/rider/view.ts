// Fahr-Ansicht (Pakete F0 bis F8): verlässt den Fahrmodus (Escape) und pausiert ihn
// (Leertaste; der Einstieg kommt über Knopf und Werkzeug „Fahren“), merkt die Bau-Kamera und stellt sie beim Verlassen wieder her.
// Tasten im Fahrmodus: A/D lenken (Pfeile gleichwertig), S bremst, W schiebt mit den Stöcken bzw. Hocke, E steigt am Lift ein bzw.
// (Gondel, Mittelstation) aus, R setzt auf den letzten Pistenpunkt zurück, M schaltet die Minikarte durch drei Zoomstufen (+/− und Mausrad über der Karte zoomen stufenlos), Umschalt
// hält im Lift den Zeitraffer, Leertaste pausiert, Escape beendet. Die Ansicht liest die Tasten, lässt die Fahrphysik je Bild in
// Teilschritten ≤ 1/120 s laufen, prüft nach jedem Teilschritt die Hindernisse (Bäume, Gebäude, Stützen), setzt die Figur (im Tiefschnee
// leicht eingesunken) und führt die Verfolgerkamera. Während einer Liftfahrt (`lift-ride.ts`) ruht die Physik: Position, Pose und
// Richtung kommen je Bild aus der Fahrt auf der Anzeigezeit. Dazu gehören Skispur, Schneestaub, schlankes HUD und Karten.
// Reine Darstellung, kein Spielzustand.
import { playerSeatIndex } from '../core/station-layout';
import * as THREE from 'three';
import { FIRST_PERSON_FOV_MAX, FIRST_PERSON_FOV_MIN, getSettings, onSettingsChange, riderColorHex, updateSettings, type Quality } from '../app/settings';
import { DRIVE_BOOST_FAST, DRIVE_TELEMETRY_IDLE, type DriveSurface, type ViewFactory } from '../app/view';
import { clamp } from '../core/math';
import { meshHeightAt } from '../terrain/mesh-grid';
import {
  advanceChase,
  chasePose,
  createChase,
  decayShake,
  dragChase,
  firstPersonNeckForward,
  firstPersonPitch,
  firstPersonViewAngle,
  fovFor,
  horizontalFov,
  rumbleOffset,
  shakeAmplitudeFor,
  shakeOffset,
  FP_FOV_PER_PIXEL,
  FP_RUMBLE_SCALE,
  FP_SHAKE_SCALE,
  toggleFirstPerson,
  verticalFov,
  wheelPixelsOf,
  zoomChase,
  type ChaseState,
} from './chase-camera';
import { isDriveKey, riderInputFromKeys, smoothSteer, steerTarget } from './controls';
import { stepWithObstacles } from './drive-step';
import { createRiderHud } from './hud-render';
import { abortRide, findBoardingOffer, isRideValid, requestExit, startRide, stepRide, type BoardingOffer, type Ride, type RideFrame } from './lift-ride';
import { FALL_IMPACT_STRENGTH } from './obstacle-tuning';
import { stationFloorRise } from './station-floor';
import { boardPrompt, createHintState, nextHints } from './lift-hint';
import { liftName } from '../core/names';
import { createRiderMap } from './map-render';
import { collide, createObstacleField } from './obstacles';
import { createObstacleSource, type ObstacleRegion, type ObstacleSource } from './obstacle-source-render';
import { createRider, fallRider, riderSpeed, standUp, type RiderState } from './physics';
import { RecoveryTracker } from './recovery';
import { createRiderFigure, RIDER_FIGURE_SCALE } from './rider-render';
import { FP_EYE_LOCAL } from './rider-dims';
import { lensStrength } from '../render/lens-model';
import { isPowder, sinkDepth } from './snow';
import { createSnowfall } from './snowfall-render';
import { createRoadMask } from './snow-cover';
import { createSpray } from './spray-render';
import { createBreath } from './breath-render';
import { isBreathing } from './breath-math';
import { createDragTrack } from './drag-track-render';
import { pickStart, type StartPoint } from './start';
import { groundNormal, groundSlope, type RiderEnv, type Vec3 } from './surface';
import { createTrail } from './trail-render';
import { MAX_FRAME_DT } from './tuning';

/** Naheklippebene der Kamera im Fahrmodus (m); die Bau-Kamera hat einen größeren Wert. Ich-Sicht näher (Hände in der Hocke). */
const DRIVE_CAMERA_NEAR = 0.25;
const FP_CAMERA_NEAR = 0.15;
/** Größe des Kopfknochens in der Ich-Sicht (Kopf, Helm, Brille fallen in einen Punkt; 0 vermeidet eine entartete Matrix). */
const FP_HEAD_SCALE = 1e-4;

const UP: Vec3 = { x: 0, y: 1, z: 0 };
/** Mund im Koordinatensystem des Kopfknochens (Figurmaße; der Kopf sitzt bei `HEAD_Y`, das Auge bei `FP_EYE_LOCAL`). */
const BREATH_MOUTH = { y: FP_EYE_LOCAL.y - 0.08, z: FP_EYE_LOCAL.z + 0.06 } as const;

function isTextTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

/** Untergrund des Fahrers für Ton, Staub und HUD (Reihenfolge: Luft, Fels, Tiefschnee, sonst Piste). */
function surfaceOf(state: RiderState): DriveSurface {
  if (!state.grounded) return 'air';
  if (state.rock) return 'rock';
  if (isPowder(state)) return 'powder';
  return 'piste';
}

export const createRiderView: ViewFactory = (ctx) => {
  const { camera, terrain, game, drive, tools, canvas, scene, display } = ctx;

  // --- Umgebung der Physik: gezeichnete Fläche, Pisten frisch aus dem Zustand ---
  // Eine Höhenquelle: der Boden kommt von der Gelände-Ansicht (feines Netz um den Fahrer, sonst das 20-m-Netz), das Pistenband
  // liegt als Auflage 1 cm darauf (`resort/piste-render.ts`). Der Fahrer fährt also auf der gezeichneten Fläche, auch auf der Piste.
  const groundBase = (x: number, z: number): number => (drive.groundHeight ? drive.groundHeight(x, z) : meshHeightAt(terrain, x, z));
  // Deck und Schneerampen der Stationen liegen über dem Gelände: der Fahrer steckt nicht darin.
  const heightAt = (x: number, z: number): number => groundBase(x, z) + stationFloorRise(game.state.lifts, x, z);
  const env: RiderEnv = {
    terrain,
    heightAt,
    get pistes() {
      return game.state.pistes;
    },
  };

  // --- Figur, Spur, Staub (Qualität aus den Einstellungen, geführt über den Änderungs-Zuhörer) ---
  let quality: Quality = getSettings().quality;
  const figure = createRiderFigure(riderColorHex(getSettings().riderColor));
  figure.group.visible = false;
  scene.add(figure.group);
  // Spur und Staub gibt es nur auf Schnee: Fels meldet die Physik, Straße und Parkplatz die Maske aus dem Spielzustand.
  const road = createRoadMask(() => game.state.parking);
  const trail = createTrail(scene, heightAt, () => quality, road);
  trail.setVisible(false);
  const spray = createSpray(scene, () => quality, road);
  spray.setVisible(false);
  // Atemhauch im Stand und Schlepplift-Spur (nur im Fahrmodus sichtbar).
  const breath = createBreath(scene, () => quality);
  breath.setVisible(false);
  const dragTrack = createDragTrack(scene, {
    lifts: () => game.state.lifts,
    terrainRevision: () => terrain.revision,
    ground: groundBase,
    onGroundChange: (listener) => drive.onGroundChange(listener),
    quality: () => quality,
  });
  // Schneefall um die Kamera: nur solange der Fahrmodus läuft (`update` blendet ihn sonst aus), auch in der Liftfahrt.
  const snowfall = createSnowfall(scene, () => quality);
  snowfall.setVisible(false);
  const offSettings = onSettingsChange((settings) => {
    quality = settings.quality;
    figure.setJacketColor(riderColorHex(settings.riderColor));
  });

  // --- Hindernisse: erst beim ersten Einstieg aufgebaut (die Baumstandorte kosten Zeit) ---
  const field = createObstacleField();
  let source: ObstacleSource | null = null;
  let pendingRegions: ObstacleRegion[] = [];
  let obstacleKey = '';
  /** Geländerevision, für die die Baumstandorte zuletzt abgeglichen wurden (Rückfall wie `terrain/view.ts`: ohne gemeldete Bereiche die ganze Karte). */
  let regionsRevision = terrain.revision;
  const offTerrain = game.events.on('terrainChanged', (event) => {
    if (source) pendingRegions.push(event.bounds);
  });
  const refreshObstacles = (force: boolean, at?: { x: number; z: number }): void => {
    if (!source) {
      source = createObstacleSource(terrain, game.state.seed, field);
      regionsRevision = terrain.revision;
    }
    if (regionsRevision !== terrain.revision) {
      regionsRevision = terrain.revision;
      if (pendingRegions.length === 0) pendingRegions.push({ x0: -terrain.width / 2, z0: -terrain.depth / 2, x1: terrain.width / 2, z1: terrain.depth / 2 });
    }
    if (pendingRegions.length > 0) {
      source.applyRegions(pendingRegions);
      pendingRegions = [];
      force = true;
    }
    // Geparkte Autos gelten nur, solange sie stehen (wie die Darstellung); eine Zahl je Bild, kein Neuaufbau.
    source.syncParked(game.state);
    const key = `${game.commandRevision}/${terrain.revision}`;
    if (force || key !== obstacleKey) {
      obstacleKey = key;
      source.refresh(game.state);
    }
    // Felsbrocken nur um den Fahrer (neu erst beim Zellenwechsel, siehe `syncRocks`).
    if (at) source.syncRocks(game.state, at.x, at.z);
  };

  // --- Zustand des Fahrmodus ---
  let start: StartPoint | null = null;
  let saved: { fov: number; near: number; far: number } | null = null;
  let rider: RiderState | null = null;
  let chase: ChaseState | null = null;
  let lastChase: ChaseState | null = null;
  let steer = 0;
  let shake = 0;
  let shakeTime = 0;
  /** Summe der echten Bildzeiten seit dem Einstieg (Takt des Rücksetz-Merkers; keine Uhr). */
  let clockTime = 0;
  /** Tiefe, um die die Figur im Tiefschnee eingesunken gezeichnet wird (m, nur Darstellung). */
  let sink = 0;
  /** Laufende Liftfahrt (null = der Fahrer fährt selbst). */
  let ride: Ride | null = null;
  let seated = false;
  let shiftHeld = false;
  const held = new Set<string>();
  const recovery = new RecoveryTracker();
  const hint = createHintState();
  let offerClock = 0;

  // Maus: Ziehen dreht frei um die Figur.
  let dragPointer: number | null = null;
  let lastX = 0;
  let lastY = 0;

  // --- HUD und Karten ---
  const hud = createRiderHud(ctx.uiRoot, { game, onExit: () => { if (drive.active) drive.exit(); } });

  /** Fahrer an einen Punkt setzen (Start, Zurücksetzen, Absetzen nach dem Lift, Sprung); Anfangstempo in Blickrichtung. */
  const placeAt = (x: number, z: number, heading: number, vx = 0, vz = 0): void => {
    rider = createRider(env, x, z, heading);
    // Steht der Punkt in einer Stationshalle (Gondel: Halle reicht über den Startabstand hinaus), ruhig herausschieben.
    const free = collide(field, rider, { x: 0, z: 0 });
    rider.x = free.x;
    rider.z = free.z;
    rider.y = heightAt(rider.x, rider.z);
    const normal = groundNormal(heightAt, rider.x, rider.z);
    rider.vx = vx;
    rider.vz = vz;
    rider.vy = -(normal.x * vx + normal.z * vz) / normal.y;
    chase = createChase(heading, chase ?? lastChase);
    steer = 0;
    shake = 0;
    sink = 0;
    seated = false;
    figure.setFallen(false);
    figure.snap(rider, normal, false, heightAt);
    figure.group.visible = true;
    trail.reset();
    spray.reset();
    breath.reset();
  };

  const placeRider = (): void => {
    start = drive.start ?? pickStart(game.state, terrain.arrival);
    refreshObstacles(true);
    ride = null;
    clockTime = 0;
    offerClock = 0;
    Object.assign(hint, createHintState());
    recovery.reset();
    held.clear();
    placeAt(start.x, start.z, start.heading);
    trail.setVisible(true);
    spray.setVisible(true);
    breath.setVisible(true);
  };

  /** Beendet eine laufende Liftfahrt ohne den Fahrer zu setzen: Zeitraffer aus, Spur und Staub wieder sichtbar. */
  const endRide = (): void => {
    if (!ride) return;
    ride = null;
    seated = false;
    if (drive.boost !== 1) drive.setBoost(1);
    trail.reset();
    trail.setVisible(true);
    spray.setVisible(true);
    breath.setVisible(true);
  };

  /** Springt an einen Punkt (R); eine laufende Liftfahrt wird abgebrochen. */
  const teleport = (x: number, z: number, heading: number): void => {
    refreshObstacles(false);
    endRide();
    placeAt(x, z, heading);
  };

  const map = createRiderMap(ctx.uiRoot, { terrain, getState: () => game.state });
  // Große Karte (M, Klick auf die Minikarte, inzwischen): solange sie offen ist, hält das Spiel an. Wer vorher schon
  // pausiert hatte, bleibt nach dem Schließen pausiert.
  let pausedByMap = false;
  const offMapChange = map.onFullChange((open) => {
    held.clear();
    endDrag();
    if (open) {
      pausedByMap = !drive.paused;
      if (pausedByMap) drive.togglePause();
    } else {
      if (pausedByMap && drive.paused) drive.togglePause();
      pausedByMap = false;
    }
  });

  const endDrag = (): void => {
    if (dragPointer !== null) {
      try {
        if (canvas.hasPointerCapture(dragPointer)) canvas.releasePointerCapture(dragPointer);
      } catch {
        // Die Zeiger-Erfassung ist schon weg: nichts zu tun.
      }
    }
    dragPointer = null;
  };

  const enter = (): void => {
    saved = { fov: camera.fov, near: camera.near, far: camera.far };
    camera.near = DRIVE_CAMERA_NEAR;
    camera.updateProjectionMatrix();
    tools.set('none');
    placeRider();
  };
  const leave = (): void => {
    endDrag();
    held.clear();
    shiftHeld = false;
    ride = null;
    seated = false;
    figure.group.visible = false;
    figure.bones.head.scale.setScalar(1);
    drive.setLens(null);
    drive.setEyeView(false);
    trail.reset();
    trail.setVisible(false);
    spray.setVisible(false);
    breath.setVisible(false);
    if (saved) {
      camera.fov = saved.fov;
      camera.near = saved.near;
      camera.far = saved.far;
      camera.updateProjectionMatrix();
    }
    saved = null;
    start = null;
    rider = null;
    // Abstand und Drehung der Kamera gelten auch beim nächsten Fahren (so wie eingestellt, so bleibt sie).
    lastChase = chase;
    chase = null;
    // Die Bau-Kamera (`camera/`) setzt ihre Pose im nächsten Bild selbst wieder.
  };

  const offChange = drive.onChange((active) => {
    hud.setActive(active);
    map.setVisible(active);
    if (active && !saved) enter();
    else if (active && saved) placeRider();
    else if (!active && saved) leave();
  });

  // --- Lift ---
  const findOffer = (): BoardingOffer | null =>
    rider ? findBoardingOffer(game.state, terrain, { x: rider.x, z: rider.z }, { time: game.state.time, displayTime: display.time }) : null;

  /** Taste E: einsteigen (an einer Station), bzw. an der Mittelstation einer Gondel aussteigen. */
  const onLiftKey = (): void => {
    if (!rider || drive.paused) return;
    // Gestürzt: erst aufstehen (Physik: nach ~1,5 s im Stand), dann in den Lift.
    if (!ride && rider.fallen === true) return;
    if (ride) {
      if (requestExit(ride, display.time)) hud.toast('Aussteigen an der Mittelstation');
      return;
    }
    const offer = findOffer();
    if (!offer) {
      hud.toast('Kein Lift in Reichweite: auf die Rampe zum Drehkreuz fahren');
      return;
    }
    if (!offer.open) {
      hud.toast('Lifte geschlossen');
      return;
    }
    const next = startRide(offer, display.time, { x: rider.x, y: rider.y, z: rider.z });
    if (!next) {
      hud.toast('Der Lift steht');
      return;
    }
    ride = next;
    hud.setPrompt(null);
    hud.showKeys();
    held.clear();
    steer = 0;
    trail.reset();
    trail.setVisible(false);
    spray.setVisible(false);
    breath.setVisible(false);
    if (offer.closingSoon) hud.toast('Lift schließt gleich');
  };

  /** Taste R: zurück auf den letzten Pistenpunkt (sonst den Startpunkt der Fahrt). */
  const onResetKey = (): void => {
    if (!rider || !start || drive.paused) return;
    if (ride) {
      hud.toast('Im Lift nicht möglich');
      return;
    }
    const point = recovery.recoveryPoint(start);
    teleport(point.x, point.z, point.heading);
    hud.showKeys();
    hud.toast('Zurückgesetzt');
  };

  // --- Tasten ---
  /** Zoom-Taste: +1 hinein (+, =, Ziffernblock +), −1 heraus (−, _, Ziffernblock −), sonst 0. */
  const zoomDirectionOf = (event: KeyboardEvent): 1 | -1 | 0 => {
    if (event.key === '+' || event.key === '=' || event.code === 'NumpadAdd') return 1;
    if (event.key === '-' || event.key === '_' || event.code === 'NumpadSubtract') return -1;
    return 0;
  };
  const blocked = (event: KeyboardEvent): boolean => event.ctrlKey || event.metaKey || event.altKey || isTextTarget(event.target) || ctx.modalOpen();
  const onKeyDown = (event: KeyboardEvent): void => {
    // Der Umschalt-Zustand zählt immer (auch bei offenem Fenster), sonst bliebe der Zeitraffer hängen.
    shiftHeld = event.shiftKey === true;
    if (blocked(event)) return;
    // Große Karte offen: nur M und Escape (schließen); alles andere ruht, das Spiel steht.
    if (drive.active && map.isFullOpen()) {
      if (event.code === 'Escape' || event.code === 'KeyM') {
        event.preventDefault();
        if (event.repeat) return;
        if (event.code === 'Escape') map.handleEscape();
        else map.closeFull();
      }
      return;
    }
    if (drive.active && isDriveKey(event.code)) {
      event.preventDefault();
      held.add(event.code);
      return;
    }
    if (!drive.active) return;
    // Karten-Zoom: nach Zeichen (`key`), damit „+“ und „−“ auf jeder Tastaturbelegung gehen; ein Druck = ein Schritt.
    const zoom = zoomDirectionOf(event);
    if (zoom !== 0) {
      event.preventDefault();
      if (!event.repeat) map.zoomStep(zoom);
      return;
    }
    if (event.repeat) return;
    switch (event.code) {
      case 'Escape':
        event.preventDefault();
        drive.exit();
        break;
      case 'Space':
        event.preventDefault();
        drive.togglePause();
        break;
      case 'KeyE':
        event.preventDefault();
        onLiftKey();
        break;
      case 'KeyR':
        event.preventDefault();
        onResetKey();
        break;
      case 'KeyC':
        // Ich-Sicht an/aus (auch im Lift); Drehung und Blickwinkel per Maus bleiben.
        event.preventDefault();
        if (chase) hud.toast(toggleFirstPerson(chase) ? 'Ich-Sicht' : 'Verfolgersicht');
        break;
      case 'KeyM':
        event.preventDefault();
        map.openFull();
        break;
      default:
        break;
    }
  };
  // Loslassen zählt immer, auch mit offenem Fenster oder Strg dazwischen (sonst bliebe die Taste hängen).
  const onKeyUp = (event: KeyboardEvent): void => {
    held.delete(event.code);
    shiftHeld = event.shiftKey === true;
  };
  const onBlur = (): void => {
    held.clear();
    shiftHeld = false;
    endDrag();
  };
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);

  // --- Maus ---
  const onPointerDown = (event: PointerEvent): void => {
    if (!drive.active || event.button !== 0 || ctx.modalOpen() || dragPointer !== null) return;
    event.preventDefault();
    dragPointer = event.pointerId;
    lastX = event.clientX;
    lastY = event.clientY;
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // Ohne Erfassung zieht es trotzdem, solange der Zeiger über der Zeichenfläche bleibt.
    }
  };
  const onPointerMove = (event: PointerEvent): void => {
    if (dragPointer === null || event.pointerId !== dragPointer || !chase) return;
    dragChase(chase, event.clientX - lastX, event.clientY - lastY);
    lastX = event.clientX;
    lastY = event.clientY;
  };
  const onPointerEnd = (event: PointerEvent): void => {
    if (event.pointerId === dragPointer) endDrag();
  };
  const onWheel = (event: WheelEvent): void => {
    if (!drive.active || ctx.modalOpen() || !chase) return;
    event.preventDefault();
    if (chase.firstPerson) {
      // Ich-Sicht: das Mausrad stellt das Sichtfeld (gespeicherte Einstellung, auch im Einstellungsfenster), nach unten weiter.
      const before = getSettings().firstPersonViewAngle;
      const next = before + wheelPixelsOf(event.deltaY, event.deltaMode) * FP_FOV_PER_PIXEL;
      const angle = Math.round(Math.min(FIRST_PERSON_FOV_MAX, Math.max(FIRST_PERSON_FOV_MIN, next)));
      if (angle !== before) {
        updateSettings({ firstPersonViewAngle: angle });
        hud.toast(`Sichtfeld ${angle}°`, 'fov');
      }
      return;
    }
    zoomChase(chase, event.deltaY, event.deltaMode);
  };
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerEnd);
  canvas.addEventListener('pointercancel', onPointerEnd);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  // --- Ein Bild im Fahrmodus ---

  /** Ein Bild Physik und Hindernisse (`drive-step.ts`); gibt die Stärke des stärksten Stoßes zurück (m/s). */
  const stepWorld = (state: RiderState, dt: number): number => {
    steer = smoothSteer(steer, steerTarget(held), dt, riderSpeed(state));
    return stepWithObstacles(state, riderInputFromKeys(held, steer), env, field, dt).strength;
  };

  /** Übernimmt ein Bild der Liftfahrt in den Fahrerzustand (die Physik ruht, alles ist Funktion der Anzeigezeit). */
  const applyRideFrame = (state: RiderState, frame: RideFrame): void => {
    state.x = frame.x;
    state.y = frame.y;
    state.z = frame.z;
    state.vx = 0;
    state.vy = 0;
    state.vz = 0;
    state.heading = frame.heading;
    state.edge = 0;
    state.tuck = false;
    state.pushing = false;
    state.braking = false;
    state.grounded = true;
    state.pisteId = null;
    state.pisteDistance = null;
    state.rock = false;
    standUp(state);
  };

  /** Ein Bild der Liftfahrt: Gültigkeit prüfen, Fahrt rechnen, am Ende den Fahrer absetzen; setzt den Zeitraffer. */
  const updateRide = (state: RiderState): void => {
    if (!ride) return;
    if (!isRideValid(ride, game.state, terrain)) {
      // Der Lift wurde umgebaut oder abgerissen: dort absetzen, wo die Figur gerade ist.
      const exit = abortRide(ride, display.time);
      endRide();
      placeAt(exit.x, exit.z, exit.heading);
      hud.toast('Lift nicht mehr verfügbar');
      return;
    }
    const frame = stepRide(ride, display.time);
    if (frame.done && frame.exit) {
      const exit = frame.exit;
      endRide();
      placeAt(exit.x, exit.z, exit.heading, exit.vx, exit.vz);
      return;
    }
    applyRideFrame(state, frame);
    seated = frame.pose === 'seated';
    figure.group.visible = frame.pose !== 'cabin';
    const want = shiftHeld && frame.boostAllowed && !ctx.modalOpen() ? DRIVE_BOOST_FAST : 1;
    if (drive.boost !== want) drive.setBoost(want);
  };

  /** Ein Bild des freien Fahrens: Physik, Hindernisse, Spur, Staub, Rücksetz-Merker und Hinweise an Stationen. */
  const updateFree = (state: RiderState, dt: number): void => {
    if (drive.boost !== 1) drive.setBoost(1);
    if (drive.paused) {
      // In der Pause wirkt E nicht: auch keine Einblendung.
      hud.setPrompt(null);
      return;
    }
    refreshObstacles(false, state);
    const strength = stepWorld(state, dt);
    if (strength > 0) shake = Math.max(shake, shakeAmplitudeFor(strength));
    // Harter Aufprall auf ein Hindernis wirft den Fahrer um (Aufstehen übernimmt die Physik).
    if (strength >= FALL_IMPACT_STRENGTH) fallRider(state);
    recovery.record(clockTime, { x: state.x, z: state.z, heading: state.heading, grounded: state.grounded, pisteId: state.pisteId });
    trail.update(state, dt);
    spray.update(state, dt);
    // Hinweise an Stationen im Takt (die Suche geht über alle Lifte).
    offerClock -= dt;
    if (offerClock <= 0) {
      offerClock = 0.25;
      const offer = findOffer();
      for (const text of nextHints(hint, offer, 0.25)) hud.toast(text);
      // Feste Einblendung „E einsteigen“, solange der Fahrer auf der Rampe steht (inzwischen).
      const lift = offer ? game.state.lifts.find((l) => l.id === offer.liftId) : undefined;
      hud.setPrompt(boardPrompt(offer, lift ? liftName(lift) : '', state.fallen === true));
    }
  };

  const lookTarget = new THREE.Vector3();
  const mouth = new THREE.Vector3();
  const mouthAhead = new THREE.Vector3();
  const eyePoint = new THREE.Vector3();
  const headQuat = new THREE.Quaternion();
  const eyeLocal = new THREE.Vector3();
  return {
    name: 'rider',
    update(frameSeconds) {
      if (!drive.active || !rider || !chase) {
        snowfall.setVisible(false);
        dragTrack.update(false);
        return;
      }
      dragTrack.update(true);
      const dt = clamp(Number.isFinite(frameSeconds) ? frameSeconds : 0, 0, MAX_FRAME_DT);
      clockTime += dt;
      if (ctx.modalOpen()) held.clear();

      if (ride) updateRide(rider);
      else updateFree(rider, dt);
      // Fahrt oder Absetzen können den Fahrerzustand ersetzt haben.
      const state = rider;
      const current = chase;
      const riding = ride !== null;
      figure.setFallen(state.fallen === true);

      const normal = state.grounded && !seated ? groundNormal(heightAt, state.x, state.z) : UP;
      // Bein-IK: jeder Ski liegt auf der gezeichneten Fläche, nur beim freien Fahren am Boden.
      figure.update(state, normal, dt, seated, !riding && state.grounded ? heightAt : null);
      // Im Tiefschnee sinkt die Figur etwas ein (nur Darstellung; Physik und Kamera bleiben auf der Fläche).
      if (riding) sink = 0;
      else if (!drive.paused) sink = sinkDepth(state, sink, dt);
      figure.group.position.y = state.y - sink;

      // Ich-Sicht: Augenpunkt aus dem Kopfknochen der gezeichneten Figur (Lage und Drehung, ohne seine Größe: der Kopf ist
      // ausgeblendet); die Kamera glättet ihn als Versatz zur Figur (`advanceFirstPerson`) und macht so jede Bewegung weich mit.
      let eye: { x: number; y: number; z: number } | undefined;
      if (current.firstPerson) {
        figure.group.updateMatrixWorld(true);
        const head = figure.bones.head;
        head.getWorldPosition(eyePoint);
        head.getWorldQuaternion(headQuat);
        eyeLocal.set(FP_EYE_LOCAL.x, FP_EYE_LOCAL.y, FP_EYE_LOCAL.z).multiplyScalar(RIDER_FIGURE_SCALE).applyQuaternion(headQuat);
        eyePoint.add(eyeLocal);
        // Beim Blick nach unten senkt sich der Kopf: das Auge wandert vor die Brust (sonst schneidet die nahe Ebene den Rumpf auf).
        const neck = firstPersonNeckForward(firstPersonPitch(current, riding));
        eyePoint.x += Math.cos(state.heading) * neck;
        eyePoint.z += Math.sin(state.heading) * neck;
        eye = { x: eyePoint.x, y: eyePoint.y, z: eyePoint.z };
      }
      const chaseTarget = { ...state, ...(riding ? { seated: true } : {}), ...(eye ? { eye } : {}) };
      advanceChase(current, chaseTarget, dt, heightAt);
      // Kopf ausblenden, solange man durch die eigenen Augen schaut (im Sturz zeigt die Kamera die ganze Figur von hinten).
      const ownEyes = current.firstPerson && current.fpFall < 0.5;
      figure.bones.head.scale.setScalar(ownEyes ? FP_HEAD_SCALE : 1);
      drive.setEyeView(ownEyes);
      shakeTime += dt;
      shake = decayShake(shake, dt);
      const pose = chasePose(current, chaseTarget, heightAt);
      // In der Ich-Sicht (Kamera im Kopf) wirken Stoß-Wackler und Tempo-Rütteln nur gedämpft.
      const eyes = current.firstPerson ? 1 - clamp(current.fpFall, 0, 1) : 0;
      const wobble = shakeOffset(shake * (1 - eyes * (1 - FP_SHAKE_SCALE)), shakeTime);
      const rumble = rumbleOffset(current, clockTime);
      const rumbleScale = 1 - eyes * (1 - FP_RUMBLE_SCALE);
      camera.position.set(
        pose.position.x + wobble.x + rumble.x * rumbleScale,
        pose.position.y + wobble.y + rumble.y * rumbleScale,
        pose.position.z + wobble.z + rumble.z * rumbleScale,
      );
      // Sichtfeld: Ich-Sicht waagerecht aus der Einstellung (plus Tempo), gezeichnet rechtwinklig und durch die Panini-Linse des
      // Bildwegs entzerrt (`render/lens-model.ts`); Verfolgersicht wie die Bau-Kamera plus Tempo. Im Sturz weich dazwischen.
      const chaseFov = fovFor(current, saved ? saved.fov : camera.fov);
      let fov = chaseFov;
      if (current.firstPerson) {
        const fall = clamp(current.fpFall, 0, 1);
        const eyeFov = verticalFov(firstPersonViewAngle(current, getSettings().firstPersonViewAngle), camera.aspect);
        fov = eyeFov + (chaseFov - eyeFov) * fall;
        const horizontal = horizontalFov(fov, camera.aspect);
        const strength = lensStrength(horizontal) * (1 - fall);
        drive.setLens(strength > 1e-3 ? { horizontalDeg: horizontal, strength } : null);
      } else {
        drive.setLens(null);
      }
      if (Math.abs(fov - camera.fov) > 1e-3) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      const near = ownEyes ? FP_CAMERA_NEAR : DRIVE_CAMERA_NEAR;
      if (camera.near !== near) {
        camera.near = near;
        camera.updateProjectionMatrix();
      }
      lookTarget.set(pose.target.x, pose.target.y, pose.target.z);
      camera.lookAt(lookTarget);
      // Mitneigen der Ich-Sicht um die Blickachse (`camera.up` bleibt: die Bau-Kamera teilt sich die Kamera).
      if (pose.roll) camera.rotateZ(pose.roll);
      camera.updateMatrixWorld();
      // Schneefall folgt der Kamera (Lage im Shader aus `cameraPosition`); in der Pause steht die Zeit still.
      snowfall.setVisible(true);
      snowfall.update(drive.paused ? 0 : dt);

      // Atemhauch im Stand: Mund und Blickrichtung aus dem Kopfknochen; in der Ich-Sicht keine Wolke.
      const breathing = isBreathing(riding ? 0 : riderSpeed(state), state.grounded, state.fallen === true, riding);
      if (!ownEyes && (breathing || breath.particleCount() > 0)) {
        figure.group.updateMatrixWorld(true);
        const head = figure.bones.head;
        head.localToWorld(mouth.set(0, BREATH_MOUTH.y, BREATH_MOUTH.z));
        head.localToWorld(mouthAhead.set(0, BREATH_MOUTH.y, BREATH_MOUTH.z + 1));
        mouthAhead.sub(mouth).normalize();
        breath.update(drive.paused ? 0 : dt, breathing, true, mouth, mouthAhead);
      } else breath.update(0, false, !ownEyes, mouth, mouthAhead);

      // Messwerte für Ton und Anzeigen, HUD und Karte.
      const surface: DriveSurface = riding ? 'lift' : surfaceOf(state);
      drive.setTelemetry({
        speed: riding ? 0 : riderSpeed(state),
        grounded: state.grounded,
        braking: !riding && state.braking,
        surface,
        x: state.x,
        z: state.z,
        seat: ride ? { liftId: ride.offer.liftId, carrier: ride.index, seat: playerSeatIndex(ride.setup.lift.type) } : null,
      });
      hud.update({
        frameSeconds: dt,
        speed: riding ? 0 : riderSpeed(state),
        // Unter der großen Karte kein Pausenband (die Karte sagt selbst, wie man sie schließt).
        paused: drive.paused && !map.isFullOpen(),
        boost: drive.boost,
        surface,
        x: state.x,
        z: state.z,
        slope: groundSlope(heightAt, state.x, state.z),
        liftId: ride ? ride.offer.liftId : null,
        warnings: drive.notices,
      });
      map.setRider(state.x, state.z, state.heading);
      map.update(dt);
    },
    dispose() {
      offChange();
      offMapChange();
      offSettings();
      offTerrain();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerEnd);
      canvas.removeEventListener('pointercancel', onPointerEnd);
      canvas.removeEventListener('wheel', onWheel);
      if (saved) leave();
      trail.dispose();
      spray.dispose();
      breath.dispose();
      dragTrack.dispose();
      snowfall.dispose();
      map.dispose();
      hud.dispose();
      figure.dispose();
      if (drive.active) drive.exit();
      drive.setTelemetry(DRIVE_TELEMETRY_IDLE);
    },
  };
};
