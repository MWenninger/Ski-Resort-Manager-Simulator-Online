// ToolState: Werkzeugwahl, Auswahl fürs Info-Fenster, Optionen mit Regeln (Mittelstation nur Gondel, Radiusgrenzen).
import { describe, expect, it } from 'vitest';
import { TERRAFORM_MAX_RADIUS, TERRAFORM_MIN_RADIUS } from '../core/tool-defaults';
import { ToolState } from './view';

describe('ToolState', () => {
  it('meldet Werkzeugwechsel einmal und nur bei Änderung; Abmelden wirkt', () => {
    const tools = new ToolState();
    const seen: string[] = [];
    const off = tools.onChange((tool) => seen.push(tool));
    tools.set('lift');
    tools.set('lift');
    tools.set('piste');
    off();
    tools.set('none');
    expect(seen).toEqual(['lift', 'piste']);
  });

  it('Auswahl: gleiche Anlage meldet nicht noch einmal, andere Art mit gleicher Id schon', () => {
    const tools = new ToolState();
    const seen: (string | null)[] = [];
    tools.onSelect((s) => seen.push(s ? `${s.kind}:${s.id}` : null));
    tools.select({ kind: 'lift', id: 'a' });
    tools.select({ kind: 'lift', id: 'a' });
    tools.select({ kind: 'piste', id: 'a' });
    tools.select(null);
    expect(seen).toEqual(['lift:a', 'piste:a', null]);
  });

  it('ein anderes Werkzeug als Info hebt die Auswahl auf, Info behält sie', () => {
    const tools = new ToolState();
    tools.set('info');
    tools.select({ kind: 'hut', id: 'h1' });
    tools.set('info');
    expect(tools.selection).not.toBeNull();
    tools.set('lift');
    expect(tools.selection).toBeNull();
  });

  it('Mittelstation gibt es nur bei der Gondel', () => {
    const tools = new ToolState();
    tools.setLiftOptions({ middle: true });
    expect(tools.liftOptions.middle).toBe(false);
    tools.setLiftOptions({ type: 'gondola', middle: true });
    expect(tools.liftOptions).toEqual({ type: 'gondola', middle: true });
    tools.setLiftOptions({ type: 'chair4' });
    expect(tools.liftOptions).toEqual({ type: 'chair4', middle: false });
  });

  it('Lift-Optionen: unveränderte Werte melden nichts', () => {
    const tools = new ToolState();
    let count = 0;
    tools.onLiftOptionsChange(() => count++);
    tools.setLiftOptions({ type: 'chair4' });
    tools.setLiftOptions({ middle: false });
    expect(count).toBe(0);
    tools.setLiftOptions({ type: 'gondola' });
    expect(count).toBe(1);
  });

  it('Gelände-Radius wird auf die Grenzen geklemmt und gerundet', () => {
    const tools = new ToolState();
    tools.setTerraformOptions({ radius: 1000 });
    expect(tools.terraformOptions.radius).toBe(TERRAFORM_MAX_RADIUS);
    tools.setTerraformOptions({ radius: -5 });
    expect(tools.terraformOptions.radius).toBe(TERRAFORM_MIN_RADIUS);
    tools.setTerraformOptions({ radius: 40.6 });
    expect(tools.terraformOptions.radius).toBe(41);
  });

  it('Pisten-Optionen ändern nur die genannten Felder', () => {
    const tools = new ToolState();
    const before = tools.pisteOptions;
    tools.setPisteOptions({ snap: !before.snap });
    expect(tools.pisteOptions).toEqual({ ...before, snap: !before.snap });
  });
});

describe('DriveMode (Fahrmodus)', () => {
  it('wechselt Ein- und Ausstieg, meldet Zuhörer, setzt Pause und Zeitfaktor beim Ausstieg zurück', async () => {
    const { DriveMode } = await import('./view');
    const drive = new DriveMode();
    const seen: boolean[] = [];
    const off = drive.onChange((on) => seen.push(on));
    drive.enter({ x: 1, z: 2, heading: 0 });
    drive.togglePause();
    drive.setBoost(20);
    expect(drive.active).toBe(true);
    expect(drive.start).toEqual({ x: 1, z: 2, heading: 0 });
    expect(drive.paused).toBe(true);
    drive.exit();
    expect(drive.active).toBe(false);
    expect(drive.paused).toBe(false);
    expect(drive.boost).toBe(1);
    drive.exit();
    off();
    expect(seen).toEqual([true, false]);
  });

  it('hält Warnungen fürs Fahr-HUD und leert sie beim Ausstieg', async () => {
    const { DriveMode } = await import('./view');
    const drive = new DriveMode();
    drive.enter();
    drive.setNotices([{ text: 'Parkplatz voll', level: 'warn' }]);
    expect(drive.notices).toEqual([{ text: 'Parkplatz voll', level: 'warn' }]);
    drive.exit();
    expect(drive.notices).toEqual([]);
  });

  it('Linse der Ich-Sicht gilt nur im Fahrmodus und fällt beim Verlassen weg', async () => {
    const { DriveMode } = await import('./view');
    const drive = new DriveMode();
    drive.setLens({ horizontalDeg: 125, strength: 0.6 });
    expect(drive.lens).toBeNull();
    drive.enter();
    drive.setLens({ horizontalDeg: 125, strength: 0.6 });
    expect(drive.lens).toEqual({ horizontalDeg: 125, strength: 0.6 });
    drive.exit();
    drive.enter();
    expect(drive.lens).toBeNull();
  });

  it('Ich-Sicht-Merker (echte Größe der Gäste) gilt nur im Fahrmodus und fällt beim Verlassen weg', async () => {
    const { DriveMode } = await import('./view');
    const drive = new DriveMode();
    drive.setEyeView(true);
    expect(drive.eyeView).toBe(false);
    drive.enter();
    drive.setEyeView(true);
    expect(drive.eyeView).toBe(true);
    drive.exit();
    drive.enter();
    expect(drive.eyeView).toBe(false);
  });
});
