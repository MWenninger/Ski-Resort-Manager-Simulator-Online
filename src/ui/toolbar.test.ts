import { describe, expect, it } from 'vitest';
import { categoryOfTool, keyForTool, TOOLBAR_TOOLS } from './index';

describe('Bau-Menü und untere Leiste (UI-3)', () => {
  it('ordnet Werkzeuge ihrer Menü-Gruppe zu', () => {
    expect(categoryOfTool('lift')).toBe(0);
    expect(categoryOfTool('edit')).toBe(0);
    expect(categoryOfTool('hut')).toBe(1);
    expect(categoryOfTool('terraform')).toBe(2);
    expect(categoryOfTool('info')).toBe(3);
    expect(categoryOfTool('demolish')).toBe(3);
    expect(categoryOfTool('drive')).toBe(4);
    expect(categoryOfTool('none')).toBeNull();
  });

  it('kennt die Tastenkürzel nur für die vier Schnellwerkzeuge', () => {
    expect(keyForTool('lift')).toBe('L');
    expect(keyForTool('info')).toBe('I');
    expect(keyForTool('demolish')).toBeNull();
    expect(keyForTool('drive')).toBeNull();
  });

  it('die untere Leiste zeigt immer Lift, Piste, Piste ändern und Info, mit Kürzeln L, P, B, I', () => {
    expect([...TOOLBAR_TOOLS]).toEqual(['lift', 'piste', 'edit', 'info']);
    expect(TOOLBAR_TOOLS.map((tool) => keyForTool(tool))).toEqual(['L', 'P', 'B', 'I']);
  });

  it('Abreißen und alle weiteren Werkzeuge stehen nicht in der Leiste, aber im Bau-Menü (Gruppe Verwalten: Info, Abreißen)', () => {
    for (const tool of ['hut', 'garage', 'terraform', 'demolish'] as const) {
      expect(TOOLBAR_TOOLS).not.toContain(tool);
      expect(categoryOfTool(tool)).not.toBeNull();
    }
    expect(categoryOfTool('demolish')).toBe(categoryOfTool('info'));
  });
});
