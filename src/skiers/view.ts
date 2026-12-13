// Darstellung der Gäste: kleine Low-Poly-Figuren als InstancedMesh (Jacke, Kopf, Ski). Liest nur game.state, schreibt nie hinein.
// Inzwischen nur noch die Verdrahtung und der Ablauf je Bild; die Teile stehen in eigenen Dateien:
//   figures-render.ts  Instanzpool (Figuren, sitzende Figuren, ferne Punkte) mit Kapazitätsgrenze; Stufenwahl nach Kameraabstand lod.ts
//   flow-count.ts      Schritt 1: Gäste je Lift, Piste, Schlange und Weg nach Können zählen
//   flow-state.ts      Schritt 2: Ströme dem Zustand nachführen (geglättet) und Obergrenze der Figuren summieren
//   lift-flow.ts, queue-station.ts  Lage der Lifte und Anstell-Zonen (zwischengespeichert)
//   emit-*.ts          Schritte 3 bis 6: Gäste mit fester Position, Schlangen (3b), Einsteigen (3c), Ausstieg (3d), Fahrende im Lift (4),
//                      Abfahrende (5), Fußgänger (6)
// Wer ansteht, geht, isst oder abreist, steht an seiner Position aus dem Zustand
// (geglättet). Fahrende und Abfahrende wären bei 240 Spielsekunden je echter Sekunde nur Blitze; sie werden als
// ruhiger Strom auf der Anzeigeuhr gezeigt (src/skiers/display-flow.ts): Figuren sitzen in den gezeichneten Sesseln
// bzw. fahren die Piste hinab, Anzahl und Können folgen geglättet den Gästen im Zustand je Lift und je Piste.
// Figuren nur im Umkreis der Kamera, weiter weg je Gast ein Punkt, jenseits `guestDotRange` gar nichts.
import type { ViewFactory } from '../app/view';
import { smoothToward } from '../app/display-clock';
import { getSettings, onSettingsChange, qualityProfile } from '../app/settings';
import { emitBoarding } from './emit-boarding';
import type { EmitContext } from './emit-context';
import { emitExit } from './emit-exit';
import { emitGuests } from './emit-guests';
import { TerraceSeating, terraceSeatBound } from './terrace-seating';
import { emitPistes } from './emit-pistes';
import { emitQueues } from './emit-queues';
import { emitRiders } from './emit-riders';
import { emitWalkers } from './emit-walkers';
import { meshHeightAt } from '../terrain/mesh-grid';
import { createFigurePool, type FigureRanges } from './figures-render';
import { FlowSeeds } from './flow-seeds';
import { countGuests, createGuestBins } from './flow-count';
import { advanceFlows, createFlowState } from './flow-state';
import { createStationResolver } from './queue-station';

/** So schnell folgt die angezeigte Position der simulierten (1/s). */
const SMOOTHING = 12;

export const createSkiersView: ViewFactory = (ctx) => {
  const { scene, game, terrain, camera, renderer } = ctx;

  const ranges: { figure: number; dot: number } = { figure: 0, dot: 0 };
  const setRanges = (quality: Parameters<typeof qualityProfile>[0]): void => {
    const profile = qualityProfile(quality);
    ranges.figure = profile.guestFigureRange;
    ranges.dot = profile.guestDotRange;
  };
  setRanges(getSettings().quality);
  const offSettings = onSettingsChange((settings) => setRanges(settings.quality));

  const pool = createFigurePool(scene, camera, (): FigureRanges => ranges);
  const flows = createFlowState();
  const terrace = new TerraceSeating();
  // Feste Werte der Strom-Figuren je Schlüssel (W1L-f), einmal statt in jedem Bild gehasht.
  const seeds = new FlowSeeds();
  const bins = createGuestBins();
  const stationOf = createStationResolver(() => game.state.lifts);
  const hasQueueZone = (entryId: string): boolean => stationOf(entryId) !== null;
  // Gezeichnete Bodenfläche, auf der auch das Pistenband liegt; im Fahrmodus das feine Netz der Gelände-Ansicht.
  const ground = (x: number, z: number): number => (ctx.drive.groundHeight ? ctx.drive.groundHeight(x, z) : meshHeightAt(terrain, x, z));

  return {
    name: 'skiers',
    update(frameSeconds) {
      flows.frame++;
      const state = game.state;
      const displayTime = ctx.display.time;
      const seconds = Math.max(0, frameSeconds);

      // 1. Zählen, 2. Ströme nachführen (beides mit Obergrenze der Figuren), dann Platz im Pool schaffen.
      stationOf.reset();
      countGuests(state, bins, hasQueueZone);
      const bound = advanceFlows(state, terrain, flows, bins, stationOf, displayTime, seconds, smoothToward);
      // Bildhöhe in CSS-Pixeln: `setSize(…, false)` lässt den Canvas vom Layout bestimmen, daher `clientHeight`.
      pool.begin(bound.all, bound.seated + Math.min(state.guests.length, terraceSeatBound(state.huts)), {
        heightPx: renderer.domElement.clientHeight || 900,
        pixelRatio: renderer.getPixelRatio(),
        realScale: ctx.drive?.eyeView === true,
      });

      // 3 bis 6. Figuren setzen.
      const ec: EmitContext = { put: pool.put, near: pool.near, seeds, state, terrain, ground, displayTime, playerSeat: ctx.drive.active ? ctx.drive.telemetry.seat : null };
      emitGuests(ec, flows, bins.flowed, hasQueueZone, Math.min(1, seconds * SMOOTHING), terrace);
      emitQueues(ec, flows);
      emitBoarding(ec, flows);
      emitExit(ec, flows);
      emitRiders(ec, flows);
      emitPistes(ec, flows);
      emitWalkers(ec, flows);
      pool.end();
    },
    dispose() {
      pool.dispose();
      offSettings();
      flows.shown.clear();
      flows.liftFlows.clear();
      flows.queueFlows.clear();
      flows.pisteFlows.clear();
      flows.walkFlows.clear();
    },
  };
};
