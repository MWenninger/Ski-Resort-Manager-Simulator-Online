import { describe, expect, it } from 'vitest';
import { VIEW_FACTORIES } from './modules';
import { createAudioView } from './audio';
import { createCameraView } from '../camera';
import { createLiftUsageView, createPisteOverloadView, createResortView } from '../resort/view';
import { createRiderView } from '../rider/view';
import { createSkiersView } from '../skiers/view';
import { createTerrainView } from '../terrain/view';
import { createFpsView } from '../ui/fps';
import { createHud } from '../ui';
import { createIntroView } from '../ui/intro';

describe('VIEW_FACTORIES', () => {
  it('Aufbau-Reihenfolge ist Vertrag: Gelände, Resort, Gäste, Kamera, Auslastung, Überlast, Ton, FPS, HUD, Einführung', () => {
    expect([...VIEW_FACTORIES]).toEqual([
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
    ]);
  });
});
