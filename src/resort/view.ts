// Darstellung von Liften und Pisten: erkennt neue und abgerissene Anlagen am Zustand,
// baut nur dann neu und bewegt die Sessel in jedem Bild (auf der Anzeigeuhr ctx.display). Dazu die Verbindungsstellen zwischen Lift und Piste
// am Boden (grün verbunden, rot knapp zu weit; Logik in src/core/connect.ts).
import * as THREE from 'three';
import type { ViewFactory } from '../app/view';
import { connectionLinks } from '../core/connect';
import { villageZone } from '../core/hotel';
import { parkingGuestCount } from '../core/parking';
import type { Garage, Hotel, Hut, Id, Lift, LiftType, Piste } from '../core/state';
import { createPermanentConnectionLines } from '../render/connection-render';
import { SyncSet } from '../render/sync-set';
import { PisteOverloadLabels } from './piste-labels';
import { conditionLevel, pisteCondition } from '../core/piste-condition';
import { createPisteShapeKey } from './piste-shape';
import { createGarageResources, createGarageVisual, type GarageVisual } from './garage-render';
import { createHotelResources, createHotelVisual, type HotelVisual } from './hotel-render';
import { HotelLabel } from './hotel-label';
import { createHutResources, createHutVisual, type HutVisual } from './hut-render';
import { createLiftResources, createLiftVisual, type LiftVisual } from './lift-render';
import { ParkingLabel } from './parking-label';
import { createParkingVisual } from './parking-render';
import { createPisteMaterial, createPisteVisual, type PisteVisual } from './piste-render';
import { VillageView } from './village-render';
import { UsageLabels } from './usage-labels';

/**
 * Live-Auslastung über den Talstationen und die Beschriftung „Parkplatz 23/100“ über dem Parkplatz.
 * Nach der Kamera aufbauen, damit die Labels zur aktuellen Ansicht passen.
 */
export const createLiftUsageView: ViewFactory = (ctx) => {
  const labels = new UsageLabels(ctx.uiRoot, ctx.terrain);
  const parkingLabel = new ParkingLabel(ctx.uiRoot, ctx.terrain);
  const hotelLabel = new HotelLabel(ctx.uiRoot, ctx.terrain);
  return {
    name: 'lift-usage',
    update(frameSeconds) {
      const state = ctx.game.state;
      labels.update(state.lifts, state.time, ctx.camera, ctx.canvas, frameSeconds);
      // Der Parkplatz zählt nur die Tagesgäste; Hotelgäste belegen Betten.
      parkingLabel.update(state.parking, parkingGuestCount(state.guests), ctx.camera, ctx.canvas, frameSeconds);
      hotelLabel.update(state.hotels, state.guests, ctx.camera, ctx.canvas, frameSeconds);
    },
    dispose() {
      labels.dispose();
      parkingLabel.dispose();
      hotelLabel.dispose();
    },
  };
};

/** Labels über überlasteten Pisten („Rot 2 · 130 %“), nur solange sie über 100 % ausgelastet sind. Nach der Kamera aufbauen. */
export const createPisteOverloadView: ViewFactory = (ctx) => {
  const labels = new PisteOverloadLabels(ctx.uiRoot, ctx.terrain);
  return {
    name: 'piste-overload',
    update(frameSeconds) {
      labels.update(ctx.game.state, ctx.camera, ctx.canvas, frameSeconds);
    },
    dispose() {
      labels.dispose();
    },
  };
};

export const createResortView: ViewFactory = (ctx) => {
  const state = ctx.game.state;
  const root = new THREE.Group();
  root.name = 'resort';
  ctx.scene.add(root);

  const liftResources = createLiftResources();
  const pisteMaterial = createPisteMaterial();
  const hutResources = createHutResources();
  const garageResources = createGarageResources();
  const hotelResources = createHotelResources();
  const village = new VillageView(root, ctx.terrain);
  const parkingVisual = createParkingVisual(root, ctx.terrain);
  const connectionLines = createPermanentConnectionLines(ctx.terrain);
  root.add(connectionLines.object);
  /** Kennung von Liften und Pisten, zu der die Verbindungslinien zuletzt berechnet wurden. */
  let connectionKey = '';
  const rendererSize = new THREE.Vector2();
  let pisteCounter = 0;
  /** Form der gezeichneten Pisten (Breite, Punkte): geänderte Pisten werden neu gezeichnet. */
  const pisteShapes = new Map<Id, string>();
  // Die Zustandsstufe gehört dazu: wechselt sie, wird das Band neu gezeichnet (nicht bei jeder Zahl).
  const shapeOf = createPisteShapeKey((piste) => conditionLevel(pisteCondition(piste)));

  // Je Anlagenart ein Abgleich (SyncSet): anlegen, bei Typ/Stufe/Form ersetzen, entfernen, freigeben.
  const lifts = new SyncSet<Lift, LiftVisual & { type: LiftType }>({
    create: (lift) => ({ ...createLiftVisual(lift, ctx.terrain, liftResources), type: lift.type }),
    attach: (visual) => root.add(visual.group),
    // Ausgebaute Lifte (anderer Typ) neu zeichnen.
    isStale: (lift, visual) => visual.type !== lift.type,
  });
  const pistes = new SyncSet<Piste, PisteVisual>({
    create: (piste) => {
      pisteShapes.set(piste.id, shapeOf(piste));
      return createPisteVisual(piste, ctx.terrain, pisteMaterial, pisteCounter++);
    },
    attach: (visual) => root.add(visual.mesh),
    isStale: (piste) => pisteShapes.get(piste.id) !== shapeOf(piste),
  });
  const huts = new SyncSet<Hut, HutVisual>({
    create: (hut) => createHutVisual(hut, ctx.terrain, hutResources),
    attach: (visual) => root.add(visual.group),
    // Ausgebaute Hütten (andere Stufe) neu zeichnen.
    isStale: (hut, visual) => visual.level !== hut.level,
  });
  const garages = new SyncSet<Garage, GarageVisual>({
    create: (garage) => createGarageVisual(garage, ctx.terrain, garageResources),
    attach: (visual) => root.add(visual.group),
  });
  const hotels = new SyncSet<Hotel, HotelVisual>({
    create: (hotel) => createHotelVisual(hotel, ctx.terrain, hotelResources),
    attach: (visual) => root.add(visual.group),
  });

  /**
   * Terraforming: `terrainChanged` meldet den Änderungsbereich; nur Anlagen, die ihn berühren, werden neu gezeichnet.
   * Ändert sich die Revision ohne Ereignis (z. B. Laden), wird alles neu gebaut.
   */
  let drawnRevision = ctx.terrain.revision;
  let pendingBounds: { x0: number; z0: number; x1: number; z1: number }[] = [];
  const offTerrain = ctx.game.events.on('terrainChanged', (event) => pendingBounds.push(event.bounds));
  const disposeAll = (): void => {
    lifts.disposeAll();
    pistes.disposeAll();
    huts.disposeAll();
    garages.disposeAll();
    hotels.disposeAll();
  };

  const syncAll = (): void => {
    if (drawnRevision !== ctx.terrain.revision) {
      drawnRevision = ctx.terrain.revision;
      if (pendingBounds.length === 0) disposeAll();
      else {
        // Strecken können zwischen zwei Punkten durch den Bereich laufen: Rand = Länge des Abschnitts, deshalb dichte Stützpunkte.
        const dense = (pts: readonly { x: number; z: number }[]): { x: number; z: number }[] => {
          const out: { x: number; z: number }[] = [];
          for (let i = 0; i < pts.length; i++) {
            const a = pts[i]!;
            out.push(a);
            const b = pts[i + 1];
            if (!b) continue;
            const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 20);
            for (let k = 1; k < steps; k++) out.push({ x: a.x + ((b.x - a.x) * k) / steps, z: a.z + ((b.z - a.z) * k) / steps });
          }
          return out;
        };
        lifts.redrawTouched(state.lifts, pendingBounds, (l) => dense(l.middle ? [l.bottom, l.middle, l.top] : [l.bottom, l.top]), () => 45);
        pistes.redrawTouched(state.pistes, pendingBounds, (p) => dense(p.points), (p) => p.width / 2 + 20);
        huts.redrawTouched(state.huts, pendingBounds, (h) => [h.position], () => 40);
        garages.redrawTouched(state.garages, pendingBounds, (g) => [g.position], () => 40);
        hotels.redrawTouched(state.hotels, pendingBounds, (h) => [h.position], () => 50);
      }
      pendingBounds = [];
    }
    lifts.sync(state.lifts);
    pistes.sync(state.pistes);
    village.update(state.parking ? villageZone(state.parking.position) : null, ctx.tools.active === 'hotel');
    if (state.parking) parkingVisual.update(state.parking, parkingGuestCount(state.guests));
    else parkingVisual.clear();
    const key = `${ctx.terrain.revision}#${state.lifts.map((l) => l.id).join(',')}|${state.pistes.map((p) => `${p.id}:${shapeOf(p)}`).join(',')}`;
    if (key !== connectionKey) {
      connectionKey = key;
      connectionLines.set(connectionLinks(state, ctx.terrain));
    }
    huts.sync(state.huts);
    garages.sync(state.garages);
    for (const garage of state.garages) garages.get(garage.id)?.update(garage);
    hotels.sync(state.hotels);
    // Ausbau: die Stockwerke folgen den Betten (Geometrie wird nur bei Änderung getauscht).
    for (const hotel of state.hotels) hotels.get(hotel.id)?.update(hotel);
    applyShadows();
  };

  /** Schatten: Lifte, Hütten und Garagen werfen welche; Pisten empfangen sie. Einmal je Objekt. */
  const shadowed = new WeakSet<THREE.Object3D>();
  const markShadows = (object: THREE.Object3D, cast: boolean, receive: boolean): void => {
    if (shadowed.has(object)) return;
    shadowed.add(object);
    object.traverse((child) => {
      child.castShadow = cast;
      child.receiveShadow = receive;
    });
  };
  const applyShadows = (): void => {
    for (const visual of lifts.values()) markShadows(visual.group, true, true);
    for (const visual of huts.values()) markShadows(visual.group, true, true);
    for (const visual of garages.values()) markShadows(visual.group, true, true);
    for (const visual of hotels.values()) markShadows(visual.group, true, true);
    for (const visual of pistes.values()) markShadows(visual.mesh, false, true);
  };

  return {
    name: 'resort',
    update() {
      syncAll();
      ctx.renderer.getSize(rendererSize);
      connectionLines.setResolution(rendererSize.x, rendererSize.y);
      // Fahrzeuge laufen auf der Anzeigeuhr, nicht auf state.time: bei 1× ruhig, Pause hält sie an.
      for (const visual of lifts.values()) visual.update(ctx.display.time);
      parkingVisual.animate(ctx.display.time, ctx.game.state.economy.arrivalsPerHour);
    },
    dispose() {
      offTerrain();
      disposeAll();
      parkingVisual.dispose();
      connectionLines.dispose();
      garageResources.dispose();
      hotelResources.dispose();
      village.dispose();
      hutResources.dispose();
      root.removeFromParent();
      liftResources.dispose();
      pisteMaterial.dispose();
    },
  };
};
