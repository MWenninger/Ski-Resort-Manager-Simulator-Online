// Kamera und Bau-Werkzeuge: schräge Draufsicht mit Verschieben, Drehen, Neigen und Zoom,
// Maus-auf-Gelände per Ray-Marching und die Werkzeuge Lift, Piste und Abreißen mit Vorschau.
// Die Kamera läuft auf Bildzeit (frameSeconds), also auch in der Pause. Gebaut wird nur über
// ctx.game.execute(command) in der Werkzeug-Maschine (tool-machine.ts), nie durch Schreiben in den Zustand.
//
// Steuerung: siehe input.ts. Tasten für die Werkzeuge (TOOL_KEYS in app/view.ts): L = Lift, P = Piste, B = Piste bearbeiten, I = Info, H = Höhenprofil an/aus (alle anderen Werkzeuge über das Bau-Menü rechts oben),
// Escape = laufende Eingabe abbrechen, sonst Werkzeug aus; Enter = Piste abschließen,
// Rücktaste = letzten Pistenpunkt entfernen. Pisten-Werkzeug im Freihand-Modus: Ziehen mit der linken Taste zeichnet.
import { closeOpenPanel } from '../ui/panel-manager';
import type { ViewFactory } from '../app/view';
import { downhillHeading } from './drive-heading';
import { CameraInput, type InputHandlers } from './input';
import { cancelOrToolOff as cancelOrToolOffRule, doubleClickFinishes, keyAction } from './keys';
import { ToolOverlay } from './overlay';
import { BuildGhost } from './ghost';
import { PreviewScheduler } from './preview-scheduler';
import { keyAxis, RigController } from './rig-controller';
import { bindBuildToasts, GarageRangeFeedback, outcomeToast } from './tool-feedback';
import { metersPerPixel } from './pick-radius';
import { ToolController, type ToolOutcome } from './tool-machine';
import type { ToolHost, ToolPreview } from './tool-preview';

/** Längste Bildzeit, die in die Kamerabewegung eingeht (nach Tab-Wechsel o. Ä.). */
const MAX_FRAME_SECONDS = 0.1;
const BUILDING_SPIN_SPEED = 1.8; // rad/s beim Halten von Y/X

/** Verdrahtung: Kamera-Steuerung (rig-controller.ts), Werkzeug-Maschine, Vorschau-Zeitplan (preview-scheduler.ts) und Rückmeldung (tool-feedback.ts). */
export const createCameraView: ViewFactory = (ctx) => {
  const { terrain, camera, canvas, game, tools } = ctx;

  // Start: Parkplatz (bzw. Ankunftsort) sichtbar im unteren Bilddrittel, darüber der Berg.
  const rig = new RigController(terrain, camera, canvas, game.state.parking?.position ?? terrain.arrival);

  // Host der Werkzeuge: das Spiel plus die Bildschirm-Auflösung am Geländepunkt (für bildschirmrelative Pick-Radien).
  const toolHost: ToolHost = {
    get state() {
      return game.state;
    },
    terrain,
    quote: (command) => game.quote(command),
    execute: (command) => game.execute(command),
    metersPerPixelAt: (point) => {
      const distance = Math.hypot(camera.position.x - point.x, camera.position.y - terrain.heightAt(point.x, point.z), camera.position.z - point.z);
      return metersPerPixel(distance, canvas.clientHeight, camera.fov);
    },
  };
  const controller = new ToolController(toolHost);
  controller.setConfirmations(true);
  controller.setTool(tools.active);
  controller.setLiftOptions(tools.liftOptions);
  controller.setHutOptions(tools.hutOptions);
  controller.setPisteOptions(tools.pisteOptions);
  controller.setTerraformOptions(tools.terraformOptions);
  const overlay = new ToolOverlay(ctx.scene, ctx.uiRoot, terrain, ctx.renderer);
  const ghost = new BuildGhost(ctx.scene, terrain);
  const garageRange = new GarageRangeFeedback({ scene: ctx.scene, renderer: ctx.renderer, game, terrain, tools });

  let pointer: { x: number; y: number } | null = null;
  let hoverGround: { x: number; z: number } | null = null;
  let preview: ToolPreview | null = null;
  const scheduler = new PreviewScheduler(game.commandRevision);

  /** Läuft eine Rückfrage, nimmt die Kamera bis zur Antwort keine weiteren Klicks an (Doppelklick). */
  let confirming = false;
  const showOutcome = (outcome: ToolOutcome): void => {
    scheduler.markDirty();
    if (outcome.kind === 'confirm') {
      confirming = true;
      void ctx.confirm(outcome.request).then((yes) => {
        confirming = false;
        if (yes) showOutcome(controller.confirmed(outcome));
      });
      return;
    }
    if (outcome.kind === 'drive') {
      // Werkzeug „Fahren“: Fahrmodus an der Klickstelle starten, Blick bergab; das Werkzeug schaltet sich dabei aus.
      tools.set('none');
      ctx.drive.enter({ x: outcome.x, z: outcome.z, heading: downhillHeading(terrain, outcome.x, outcome.z) });
      return;
    }
    if (outcome.kind === 'selected') {
      tools.select(outcome.target ? { kind: outcome.target.kind, id: outcome.target.id } : null);
      return;
    }
    // Die Meldung „Gebaut: …“ kommt aus den Ereignissen (bindBuildToasts), dort stehen Name und Preis.
    const message = outcomeToast(outcome);
    if (message) overlay.toast(message.text, message.kind);
  };

  // Nur im Entwicklungsserver: die Haken `__grafik.go` stellen die Kamera sofort auf feste Punkte (app/dev-hooks.ts).
  const offJump = import.meta.env.DEV ? ctx.cameraJump.register((goal) => rig.jumpTo({ ...goal })) : null;

  const unsubscribeToasts = bindBuildToasts(game, (text, kind) => overlay.toast(text, kind));

  /** Escape bzw. Rechtsklick: laufende Eingabe abbrechen, sonst Werkzeug ausschalten. */
  const cancelOrToolOff = (): void => {
    if (cancelOrToolOffRule(controller, (tool) => tools.set(tool)) === 'cancelled') scheduler.markDirty();
  };

  const handlers: InputHandlers = {
    drag: (dx, dy) => { if (!ctx.drive.active) rig.drag(dx, dy); },
    rotateDrag: (dx, dy) => { if (!ctx.drive.active) rig.rotateDrag(dx, dy); },
    wheel: (delta, x, y) => { if (!ctx.drive.active) rig.wheel(delta, x, y); },
    click(x, y) {
      if (confirming || ctx.drive.active) return;
      const ground = rig.groundAt(x, y);
      if (!ground) return;
      showOutcome(controller.click(ground));
      // Beim Bearbeiten zeigt das Bau-Fenster die Breite der gewählten Piste.
      if (controller.tool === 'edit' && controller.editing !== null) tools.setPisteOptions({ width: controller.editingWidth });
    },
    doubleClick(x, y) {
      if (doubleClickFinishes(controller.tool)) {
        showOutcome(controller.finish());
        return;
      }
      // Bei Lift und Abreißen zählt der zweite schnelle Klick wie ein normaler Klick.
      handlers.click(x, y);
    },
    strokeStart(x, y) {
      const ground = rig.groundAt(x, y);
      if (!ground) return;
      controller.strokeStart(ground);
      scheduler.markDirty();
    },
    strokeMove(x, y) {
      const ground = rig.groundAt(x, y);
      if (!ground) return;
      controller.strokeMove(ground);
      scheduler.markDirty();
    },
    strokeEnd(x, y) {
      showOutcome(controller.strokeEnd(rig.groundAt(x, y)));
    },
    strokeCancel() {
      controller.cancel();
      scheduler.markDirty();
    },
    secondaryClick: cancelOrToolOff,
    hover(x, y) {
      pointer = { x, y };
    },
    hoverEnd() {
      pointer = null;
      hoverGround = null;
      controller.hover(null);
      scheduler.markDirty();
    },
    key(code) {
      // Kürzel und Bedeutung der Tasten: app/view.ts (TOOL_KEYS), keys.ts (keyAction).
      const action = keyAction(code, controller.tool);
      if (!action) return false;
      switch (action.kind) {
        case 'tool':
          tools.set(action.tool);
          break;
        case 'cancel':
          // Ein offenes Fenster (Bilanz, Bank, Pisten, Info) schließt zuerst; erst dann wirkt Escape auf das Werkzeug.
          if (!closeOpenPanel()) cancelOrToolOff();
          break;
        case 'finish':
          showOutcome(controller.finish());
          break;
        case 'undo':
          controller.undo();
          scheduler.markDirty();
          break;
        case 'profile':
          ctx.profile.toggle();
          break;
      }
      return true;
    },
  };

  const input = new CameraInput(canvas, () => ctx.modalOpen() || ctx.drive.active, handlers, () => tools.active !== 'none', () => tools.active === 'terraform' || (tools.active === 'piste' && tools.pisteOptions.drawMode === 'freehand'));

  const updateCursor = (): void => {
    canvas.style.cursor = tools.active === 'none' ? '' : 'crosshair';
  };
  updateCursor();
  const offTools = tools.onChange((tool) => {
    controller.setTool(tool);
    hoverGround = null;
    preview = null;
    scheduler.markDirty();
    updateCursor();
  });
  const offPisteOptions = tools.onPisteOptionsChange((options) => {
    controller.setPisteOptions(options);
    scheduler.markDirty();
  });
  const offTerraformOptions = tools.onTerraformOptionsChange((options) => {
    controller.setTerraformOptions(options);
    scheduler.markDirty();
  });
  const offHutOptions = tools.onHutOptionsChange((options) => {
    controller.setHutOptions(options);
    scheduler.markDirty();
  });
  const offLiftOptions = tools.onLiftOptionsChange((options) => {
    controller.setLiftOptions(options);
    scheduler.markDirty();
  });

  return {
    name: 'camera',

    update(frameSeconds) {
      const dt = Math.min(Math.max(frameSeconds, 0), MAX_FRAME_SECONDS);
      const isDown = (k: string): boolean => input.held.has(k) || input.tapped.has(k);
      rig.applyKeys(dt, isDown, input.shiftHeld);
      if (tools.active === 'hut' || tools.active === 'garage' || tools.active === 'hotel') {
        // Gebäude drehen, stufenlos solange die Taste gehalten wird: links herum Y, rechts herum X.
        const spin = keyAxis(isDown, ['LetterX'], ['LetterY']);
        if (spin !== 0) {
          controller.rotateBuilding(spin * BUILDING_SPIN_SPEED * dt);
          scheduler.markDirty();
        }
      }
      input.endFrame();
      rig.smooth(dt);

      if (tools.active !== 'none') {
        // Geländepunkt unter der Maus jedes Bild neu bestimmen (die Kamera kann sich bewegen).
        const ground = pointer ? rig.groundAt(pointer.x, pointer.y) : null;
        const moved =
          (ground === null) !== (hoverGround === null) ||
          (ground !== null && hoverGround !== null && Math.hypot(ground.x - hoverGround.x, ground.z - hoverGround.z) > 0.5);
        if (moved) {
          hoverGround = ground ? { x: ground.x, z: ground.z } : null;
          controller.hover(hoverGround);
          scheduler.markDirty();
        }
        // Teure Vorschauen (lange Seilbahn) nach einer Mausbewegung erst nach `previewDelay` neu rechnen.
        if (scheduler.advance(dt, game.commandRevision)) {
          const started = performance.now();
          preview = controller.preview();
          scheduler.computed(performance.now() - started, game.commandRevision);
        }
      } else {
        preview = null;
      }
      overlay.update(preview, pointer, camera);
      garageRange.update(preview);
      ghost.update(preview, tools.hutOptions.type);
    },

    dispose() {
      offJump?.();
      unsubscribeToasts();
      offTools();
      offLiftOptions();
      offHutOptions();
      offTerraformOptions();
      offPisteOptions();
      input.dispose();
      overlay.dispose();
      ghost.dispose();
      garageRange.dispose();
      canvas.style.cursor = '';
    },
  };
};
