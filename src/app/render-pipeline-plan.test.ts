// Bildweg W1a: Durchgänge je Qualitätsstufe und Wächter, dass der Bildweg (WebGL) nur in der Sitzung angelegt wird.
import { describe, expect, it } from 'vitest';
import { listFiles, readText } from '../testing/node';
import { renderPlanFor, samePasses, TONE_MAPPING_EXPOSURE } from './render-pipeline-plan';
import { QUALITIES } from './settings';

describe('Bildweg je Qualitätsstufe', () => {
  it('niedrig: direkt zeichnen, kein Composer, keine Vollbild-Durchgänge', () => {
    const plan = renderPlanFor('low');
    expect(plan.composer).toBe(false);
    expect(plan.antiAlias).toBe('none');
    expect(plan.passes).toEqual(['scene']);
    expect(plan.fullscreenDraws).toBe(0);
  });

  it('mittel: Szene → OutputPass → FXAA (2 Vollbild-Zeichnungen)', () => {
    const plan = renderPlanFor('medium');
    expect(plan.composer).toBe(true);
    expect(plan.antiAlias).toBe('fxaa');
    expect(plan.passes).toEqual(['scene', 'output', 'fxaa']);
    expect(plan.fullscreenDraws).toBe(2);
  });

  it('hoch: Szene → OutputPass → SMAA (4 Vollbild-Zeichnungen: Ausgabe, Kanten, Gewichte, Mischen)', () => {
    const plan = renderPlanFor('high');
    expect(plan.composer).toBe(true);
    expect(plan.antiAlias).toBe('smaa');
    expect(plan.passes).toEqual(['scene', 'output', 'smaa']);
    expect(plan.fullscreenDraws).toBe(4);
  });

  it('Überschreibung der Kantenglättung ersetzt die Stufe', () => {
    expect(renderPlanFor('low', 'smaa').passes).toEqual(['scene', 'output', 'smaa']);
    expect(renderPlanFor('high', 'none').composer).toBe(false);
    expect(renderPlanFor('high', 'fxaa').fullscreenDraws).toBe(2);
  });

  it('Glättung kommt immer nach dem OutputPass (im Ausgabefarbraum)', () => {
    for (const quality of QUALITIES) {
      const { passes } = renderPlanFor(quality);
      expect(passes[0]).toBe('scene');
      if (passes.length > 1) expect(passes.indexOf('output')).toBeLessThan(passes.length - 1);
    }
  });

  it('Belichtung in einem schmalen Band um 1 (Farben verschieben sich nur leicht)', () => {
    expect(TONE_MAPPING_EXPOSURE).toBeGreaterThanOrEqual(1);
    expect(TONE_MAPPING_EXPOSURE).toBeLessThanOrEqual(1.25);
  });
});

describe('Bildweg nur im Browser', () => {
  it('render-pipeline.ts wird nur von der Sitzung importiert (Node-Tests bauen nie einen Composer)', () => {
    const importers = listFiles('src', (name) => name.endsWith('.ts'))
      .filter((path) => /from '\.\/render-pipeline'|from '\.\.\/app\/render-pipeline'/.test(readText(path)))
      .map((path) => path.replace(/^src\//, ''));
    expect(importers).toEqual(['app/session.ts']);
  });
});

describe('Nachbearbeitung im Bildweg', () => {
  const all = { ambientOcclusion: true, bloom: true, motionBlur: true };

  it('ohne Nachbearbeitung bleibt jede Stufe wie bisher', () => {
    expect(renderPlanFor('high').passes).toEqual(['scene', 'output', 'smaa']);
    expect(renderPlanFor('high').post).toEqual({ ambientOcclusion: false, bloom: false, motionBlur: false });
  });

  it('hoch mit allem: Szene → Verdeckung → Glanz → Mischen → OutputPass → SMAA (höchstens 9 Vollbild-Zeichnungen, davon 4 in halber bzw. Viertelauflösung)', () => {
    const plan = renderPlanFor('high', undefined, all);
    expect(plan.passes).toEqual(['scene', 'ao', 'bloom', 'combine', 'output', 'smaa']);
    expect(plan.fullscreenDraws).toBe(9);
  });

  it('Standard auf „hoch“ (Glanz und Unschärfe): ein Mischdurchgang und drei kleine Glanz-Durchgänge', () => {
    const plan = renderPlanFor('high', undefined, { ambientOcclusion: false, bloom: true, motionBlur: true });
    expect(plan.passes).toEqual(['scene', 'bloom', 'combine', 'output', 'smaa']);
    expect(plan.fullscreenDraws).toBe(8);
  });

  it('Nachbearbeitung erzwingt den Composer (auch ohne Kantenglättung), Mischen vor dem OutputPass', () => {
    const plan = renderPlanFor('high', 'none', { ambientOcclusion: false, bloom: false, motionBlur: true });
    expect(plan.composer).toBe(true);
    expect(plan.passes).toEqual(['scene', 'combine', 'output']);
    expect(samePasses(plan, renderPlanFor('high', 'none', { ambientOcclusion: false, bloom: false, motionBlur: true }))).toBe(true);
    expect(samePasses(plan, renderPlanFor('high', 'none', all))).toBe(false);
  });
});
