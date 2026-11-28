import { describe, expect, it } from 'vitest';
import { TOOL_KEYS, ToolState } from '../app/view';
import { keyAction } from '../camera/keys';
import { TERRAFORM_MODES, terraformPickerText } from './terraform-picker';

describe('Gelände-Fenster', () => {
  it('Texte je Modus und Zielhöhen-Hinweis nur beim Einebnen', () => {
    const level = terraformPickerText({ mode: 'level', radius: 40, startHeight: true });
    expect(level.title).toBe('Gelände: Einebnen');
    expect(level.radius).toBe('Pinselradius 40 m');
    expect(level.heightHint).toContain('Anfang');
    expect(terraformPickerText({ mode: 'level', radius: 40, startHeight: false }).heightHint).toContain('Ende');
    expect(terraformPickerText({ mode: 'raise', radius: 40, startHeight: true }).heightHint).toBeNull();
    expect(level.price).toContain('4');
    expect(TERRAFORM_MODES.map((m) => m.mode)).toEqual(['level', 'raise', 'lower']);
  });

  it('ToolState begrenzt den Radius auf 20 bis 80 m und meldet Änderungen', () => {
    const tools = new ToolState();
    const seen: number[] = [];
    tools.onTerraformOptionsChange((o) => seen.push(o.radius));
    tools.setTerraformOptions({ radius: 500 });
    tools.setTerraformOptions({ radius: 3 });
    tools.setTerraformOptions({ radius: 3 });
    expect(seen).toEqual([80, 20]);
    expect(tools.terraformOptions.mode).toBe('level');
  });

  it('Das Gelände-Werkzeug hat kein Kürzel (Bau-Menü), Escape bricht ab', () => {
    expect(TOOL_KEYS['KeyN']).toBeUndefined();
    expect(keyAction('KeyN', 'none')).toBeNull();
    expect(keyAction('Escape', 'terraform')).toEqual({ kind: 'cancel' });
  });
});
