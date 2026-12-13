// Verdrahtung der Darstellung (Reihenfolge der Ansichten). Die Simulationsmodule stehen in `sim-setup.ts`.
import { createFpsView } from '../ui/fps';
import { createIntroView } from '../ui/intro';
import { createAudioView } from './audio';
import { createCameraView } from '../camera';
import { createLiftUsageView, createPisteOverloadView, createResortView } from '../resort/view';
import { createRiderView } from '../rider/view';
import { createSkiersView } from '../skiers/view';
import { createTerrainView } from '../terrain/view';
import { createHud } from '../ui';
import type { ViewFactory } from './view';

/** Darstellung in Aufbau-Reihenfolge; die Kamera nach dem Gelände, die Fahr-Ansicht gleich danach (sie übersteuert im Fahrmodus die Kamerapose), die Auslastungs-Labels nach der Kamera, die Oberfläche zuletzt. */
export const VIEW_FACTORIES: readonly ViewFactory[] = [
  createTerrainView,
  createResortView,
  createSkiersView,
  createCameraView,
  createRiderView,
  createLiftUsageView,
  createPisteOverloadView,
  createAudioView,
  createFpsView,
  createHud,
  createIntroView,
];
