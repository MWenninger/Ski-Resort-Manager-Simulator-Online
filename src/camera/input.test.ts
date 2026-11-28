// Eingabe (input.ts) ohne Browser: reine Hilfsfunktionen und CameraInput mit nachgebauten
// Canvas-, Fenster- und Ereignis-Objekten (Node bringt EventTarget und Event mit).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CameraInput,
  CLICK_SLOP,
  keyCode,
  DOUBLE_CLICK_DISTANCE,
  DOUBLE_CLICK_MS,
  HELD_KEYS,
  isDoubleClick,
  pressMode,
  wheelPixels,
  type InputHandlers,
} from './input';

describe('pressMode', () => {
  it('linke Taste verschiebt ohne Werkzeug und klickt mit Werkzeug', () => {
    expect(pressMode(0, false, false, false)).toBe('pan');
    expect(pressMode(0, false, false, true)).toBe('click');
  });

  it('rechte und mittlere Taste verschieben immer', () => {
    for (const tool of [false, true]) {
      expect(pressMode(1, false, false, tool)).toBe('pan');
      expect(pressMode(2, false, false, tool)).toBe('pan');
    }
  });

  it('Shift oder Alt drehen, egal mit welcher Taste', () => {
    for (const button of [0, 1, 2]) {
      expect(pressMode(button, true, false, true)).toBe('rotate');
      expect(pressMode(button, false, true, false)).toBe('rotate');
    }
  });

  it('weitere Maustasten (Zurück/Vor) werden nicht beachtet', () => {
    expect(pressMode(3, false, false, true)).toBeNull();
    expect(pressMode(4, false, false, false)).toBeNull();
  });
});

describe('pressMode – Freihand', () => {
  it('linke Taste zeichnet mit Werkzeug im Freihand-Modus einen Strich', () => {
    expect(pressMode(0, false, false, true, true)).toBe('stroke');
    expect(pressMode(0, false, false, true, false)).toBe('click');
  });
  it('ohne Werkzeug verschiebt die linke Taste auch bei gesetztem Freihand-Flag', () => {
    expect(pressMode(0, false, false, false, true)).toBe('pan');
  });
  it('rechte und mittlere Taste verschieben, Shift/Alt drehen, auch im Freihand-Modus', () => {
    expect(pressMode(2, false, false, true, true)).toBe('pan');
    expect(pressMode(1, false, false, true, true)).toBe('pan');
    expect(pressMode(0, true, false, true, true)).toBe('rotate');
    expect(pressMode(0, false, true, true, true)).toBe('rotate');
  });
});

describe('isDoubleClick', () => {
  const last = { time: 1000, x: 50, y: 50 };
  it('erkennt den zweiten Klick kurz danach am selben Ort', () => {
    expect(isDoubleClick(last, 1000 + DOUBLE_CLICK_MS, 50 + DOUBLE_CLICK_DISTANCE, 50)).toBe(true);
  });
  it('nicht bei zu langer Pause, zu großem Abstand oder ohne vorigen Klick', () => {
    expect(isDoubleClick(last, 1001 + DOUBLE_CLICK_MS, 50, 50)).toBe(false);
    expect(isDoubleClick(last, 1100, 50 + DOUBLE_CLICK_DISTANCE + 1, 50)).toBe(false);
    expect(isDoubleClick(null, 1100, 50, 50)).toBe(false);
  });
});

describe('wheelPixels', () => {
  it('rechnet Zeilen- und Seitenmodus in Pixel um', () => {
    expect(wheelPixels(-120, 0)).toBe(-120);
    expect(wheelPixels(3, 1)).toBe(48);
    expect(wheelPixels(1, 2)).toBe(400);
  });
});

// ---- CameraInput mit Attrappen ----

/** Ersatz für HTMLElement: nur, was isTypingTarget liest. */
class FakeElement extends EventTarget {
  constructor(
    readonly tagName: string,
    readonly isContentEditable = false,
  ) {
    super();
  }
}

/** Canvas mit festem Rechteck (links 100, oben 50) und Pointer-Capture. */
class FakeCanvas extends EventTarget {
  readonly captured = new Set<number>();
  getBoundingClientRect(): { left: number; top: number } {
    return { left: 100, top: 50 };
  }
  setPointerCapture(id: number): void {
    this.captured.add(id);
  }
  hasPointerCapture(id: number): boolean {
    return this.captured.has(id);
  }
  releasePointerCapture(id: number): void {
    this.captured.delete(id);
  }
}

type Call = [string, ...unknown[]];

interface Rig {
  input: CameraInput;
  canvas: FakeCanvas;
  win: EventTarget;
  calls: Call[];
  setTool(active: boolean): void;
  setFreehand(active: boolean): void;
  setDialog(open: boolean): void;
  /** Rückgabe von handlers.key */
  keyResult: { value: boolean };
}

let rig: Rig;

function createRig(): Rig {
  const win = new EventTarget();
  vi.stubGlobal('window', win);
  vi.stubGlobal('HTMLElement', FakeElement);
  const canvas = new FakeCanvas();
  let toolActive = false;
  let freehand = false;
  let dialogOpen = false;
  const calls: Call[] = [];
  const keyResult = { value: true };
  const handlers: InputHandlers = {
    drag: (dx, dy) => calls.push(['drag', dx, dy]),
    rotateDrag: (dx, dy) => calls.push(['rotateDrag', dx, dy]),
    wheel: (delta, x, y) => calls.push(['wheel', delta, x, y]),
    click: (x, y) => calls.push(['click', x, y]),
    doubleClick: (x, y) => calls.push(['doubleClick', x, y]),
    secondaryClick: () => calls.push(['secondaryClick']),
    strokeStart: (x, y) => calls.push(['strokeStart', x, y]),
    strokeMove: (x, y) => calls.push(['strokeMove', x, y]),
    strokeEnd: (x, y) => calls.push(['strokeEnd', x, y]),
    strokeCancel: () => calls.push(['strokeCancel']),
    hover: (x, y) => calls.push(['hover', x, y]),
    hoverEnd: () => calls.push(['hoverEnd']),
    key: (code) => {
      calls.push(['key', code]);
      return keyResult.value;
    },
  };
  const input = new CameraInput(
    canvas as unknown as HTMLCanvasElement,
    () => dialogOpen,
    handlers,
    () => toolActive,
    () => freehand,
  );
  return {
    input,
    canvas,
    win,
    calls,
    keyResult,
    setTool: (active) => (toolActive = active),
    setFreehand: (active) => (freehand = active),
    setDialog: (open) => (dialogOpen = open),
  };
}

beforeEach(() => {
  rig = createRig();
});

afterEach(() => {
  rig.input.dispose();
  vi.unstubAllGlobals();
});

interface PointerInit {
  button?: number;
  x: number;
  y: number;
  shiftKey?: boolean;
  altKey?: boolean;
  pointerId?: number;
  time?: number;
}

/** Zeiger-Ereignis an das Canvas schicken; x/y sind Bildschirm-Koordinaten (clientX/clientY). */
function pointer(type: string, init: PointerInit): Event {
  const event = new Event(type, { cancelable: true });
  Object.assign(event, {
    button: init.button ?? 0,
    clientX: init.x,
    clientY: init.y,
    shiftKey: init.shiftKey ?? false,
    altKey: init.altKey ?? false,
    pointerId: init.pointerId ?? 1,
  });
  Object.defineProperty(event, 'timeStamp', { value: init.time ?? 0 });
  rig.canvas.dispatchEvent(event);
  return event;
}

/** Drücken, optional bewegen, loslassen. */
function press(init: PointerInit, moves: ReadonlyArray<{ x: number; y: number }> = []): void {
  pointer('pointerdown', init);
  let last = { x: init.x, y: init.y };
  for (const move of moves) {
    pointer('pointermove', { ...init, ...move });
    last = move;
  }
  pointer('pointerup', { ...init, ...last });
}

interface KeyInit {
  code: string;
  key?: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  repeat?: boolean;
  target?: EventTarget;
}

function key(type: 'keydown' | 'keyup', init: KeyInit): Event {
  const event = new Event(type, { cancelable: true });
  Object.assign(event, {
    code: init.code,
    key: init.key,
    shiftKey: init.shiftKey ?? false,
    ctrlKey: init.ctrlKey ?? false,
    metaKey: init.metaKey ?? false,
    repeat: init.repeat ?? false,
  });
  if (init.target) Object.defineProperty(event, 'target', { value: init.target });
  rig.win.dispatchEvent(event);
  return event;
}

const named = (name: string): Call[] => rig.calls.filter((call) => call[0] === name);

describe('CameraInput – linke Maustaste', () => {
  it('verschiebt ohne Werkzeug die Kamera (erst nach der Klick-Toleranz) und klickt nicht', () => {
    press({ x: 200, y: 200 }, [
      { x: 202, y: 201 }, // innerhalb der Toleranz: noch kein Ziehen
      { x: 200 + CLICK_SLOP + 5, y: 200 },
      { x: 220, y: 210 },
    ]);
    expect(named('drag')).toEqual([
      ['drag', 8, -1],
      ['drag', 10, 10],
    ]);
    expect(named('click')).toEqual([]);
  });

  it('ein Klick ohne Werkzeug löst nichts aus', () => {
    press({ x: 200, y: 200 });
    expect(named('click')).toEqual([]);
    expect(named('drag')).toEqual([]);
  });

  it('klickt mit Werkzeug an der Position relativ zum Canvas', () => {
    rig.setTool(true);
    press({ x: 300, y: 250 });
    expect(named('click')).toEqual([['click', 200, 200]]);
    expect(rig.canvas.captured.size).toBe(0);
  });

  it('verschiebt mit Werkzeug nicht; Ziehen über die Toleranz hinaus ist auch kein Klick', () => {
    rig.setTool(true);
    press({ x: 300, y: 250 }, [{ x: 330, y: 250 }]);
    expect(named('drag')).toEqual([]);
    expect(named('click')).toEqual([]);
  });

  it('zweiter schneller Klick am selben Ort ist ein Doppelklick, der dritte wieder ein Klick', () => {
    rig.setTool(true);
    press({ x: 300, y: 250, time: 1000 });
    press({ x: 302, y: 251, time: 1200 });
    press({ x: 302, y: 251, time: 1300 });
    expect(rig.calls.filter((c) => c[0] === 'click' || c[0] === 'doubleClick').map((c) => c[0])).toEqual([
      'click',
      'doubleClick',
      'click',
    ]);
  });

  it('zu langsamer zweiter Klick bleibt ein einfacher Klick', () => {
    rig.setTool(true);
    press({ x: 300, y: 250, time: 1000 });
    press({ x: 300, y: 250, time: 1000 + DOUBLE_CLICK_MS + 1 });
    expect(named('doubleClick')).toEqual([]);
    expect(named('click')).toHaveLength(2);
  });
});

describe('CameraInput – rechte und mittlere Maustaste, Drehen', () => {
  it('Rechtsklick ohne Bewegung bei aktivem Werkzeug meldet secondaryClick', () => {
    rig.setTool(true);
    press({ button: 2, x: 300, y: 250 });
    expect(named('secondaryClick')).toHaveLength(1);
    expect(named('click')).toEqual([]);
  });

  it('Rechtsklick ohne Werkzeug tut nichts', () => {
    press({ button: 2, x: 300, y: 250 });
    expect(named('secondaryClick')).toEqual([]);
  });

  it('Ziehen mit rechter Taste verschiebt (auch mit Werkzeug) und ist kein Rechtsklick', () => {
    rig.setTool(true);
    press({ button: 2, x: 300, y: 250 }, [{ x: 320, y: 250 }]);
    expect(named('drag')).toEqual([['drag', 20, 0]]);
    expect(named('secondaryClick')).toEqual([]);
  });

  it('Ziehen mit mittlerer Taste verschiebt', () => {
    press({ button: 1, x: 300, y: 250 }, [{ x: 300, y: 280 }]);
    expect(named('drag')).toEqual([['drag', 0, 30]]);
  });

  it('Ziehen mit Shift dreht und neigt statt zu verschieben', () => {
    rig.setTool(true);
    press({ x: 300, y: 250, shiftKey: true }, [{ x: 290, y: 260 }]);
    expect(named('rotateDrag')).toEqual([['rotateDrag', -10, 10]]);
    expect(named('drag')).toEqual([]);
    expect(named('click')).toEqual([]);
  });

  it('weitere Maustasten werden ignoriert und nicht abgefangen', () => {
    const down = pointer('pointerdown', { button: 3, x: 300, y: 250 });
    expect(down.defaultPrevented).toBe(false);
    expect(rig.canvas.captured.size).toBe(0);
  });

  it('das Kontextmenü des Browsers wird unterdrückt', () => {
    const event = new Event('contextmenu', { cancelable: true });
    rig.canvas.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('ein zweiter Zeiger während eines Drucks wird ignoriert', () => {
    pointer('pointerdown', { x: 300, y: 250, pointerId: 1 });
    pointer('pointerdown', { button: 2, x: 400, y: 250, pointerId: 2 });
    pointer('pointermove', { x: 330, y: 250, pointerId: 1 });
    expect(named('drag')).toEqual([['drag', 30, 0]]);
  });

  it('pointercancel beendet den Druck ohne Klick', () => {
    rig.setTool(true);
    pointer('pointerdown', { x: 300, y: 250 });
    pointer('pointercancel', { x: 300, y: 250 });
    pointer('pointerup', { x: 300, y: 250 });
    expect(named('click')).toEqual([]);
  });
});

describe('CameraInput – Mauszeiger und Mausrad', () => {
  it('meldet die Position relativ zum Canvas und hoverEnd beim Verlassen', () => {
    pointer('pointermove', { x: 150, y: 80 });
    pointer('pointerleave', { x: 0, y: 0 });
    expect(rig.calls).toEqual([['hover', 50, 30], ['hoverEnd']]);
  });

  it('kein hoverEnd beim Verlassen, solange gezogen wird', () => {
    pointer('pointerdown', { x: 300, y: 250 });
    pointer('pointerleave', { x: 0, y: 0 });
    expect(named('hoverEnd')).toEqual([]);
  });

  it('Mausrad zoomt zur Mausposition und wird abgefangen', () => {
    const event = new Event('wheel', { cancelable: true });
    Object.assign(event, { deltaY: 2, deltaMode: 1, clientX: 130, clientY: 70 });
    rig.canvas.dispatchEvent(event);
    expect(rig.calls).toEqual([['wheel', 32, 30, 20]]);
    expect(event.defaultPrevented).toBe(true);
  });
});

describe('CameraInput – Tastatur', () => {
  it('gehaltene Tasten: held und tapped, ein kurzer Tipp wirkt bis zum Bildende', () => {
    const down = key('keydown', { code: 'KeyW' });
    expect(down.defaultPrevented).toBe(true);
    expect(rig.input.held.has('KeyW')).toBe(true);
    key('keyup', { code: 'KeyW' });
    expect(rig.input.held.has('KeyW')).toBe(false);
    expect(rig.input.tapped.has('KeyW')).toBe(true);
    rig.input.endFrame();
    expect(rig.input.tapped.size).toBe(0);
    expect(named('key')).toEqual([]);
  });

  it('alle Bewegungstasten gelten als gehalten', () => {
    for (const code of HELD_KEYS) key('keydown', { code });
    expect([...rig.input.held].sort()).toEqual([...HELD_KEYS].sort());
  });

  it('andere Tasten gehen an handlers.key; true fängt die Taste ab, false nicht', () => {
    expect(key('keydown', { code: 'KeyL' }).defaultPrevented).toBe(true);
    rig.keyResult.value = false;
    expect(key('keydown', { code: 'KeyJ' }).defaultPrevented).toBe(false);
    expect(named('key')).toEqual([
      ['key', 'KeyL'],
      ['key', 'KeyJ'],
    ]);
  });

  it('Tastenwiederholung zählt nur bei der Rücktaste', () => {
    key('keydown', { code: 'Escape', repeat: true });
    key('keydown', { code: 'Backspace', repeat: true });
    expect(named('key')).toEqual([['key', 'Backspace']]);
  });

  it('Shift merkt sich das schnelle Verschieben', () => {
    key('keydown', { code: 'ShiftLeft', shiftKey: true });
    expect(rig.input.shiftHeld).toBe(true);
    key('keyup', { code: 'ShiftLeft', shiftKey: false });
    expect(rig.input.shiftHeld).toBe(false);
  });

  it('mit Strg oder Cmd gehören Tasten dem Browser', () => {
    key('keydown', { code: 'KeyW', ctrlKey: true });
    key('keydown', { code: 'KeyL', metaKey: true });
    expect(rig.input.held.size).toBe(0);
    expect(named('key')).toEqual([]);
  });

  it('bei offenem Dialog gehört die Tastatur dem Dialog (auch Escape)', () => {
    rig.setDialog(true);
    key('keydown', { code: 'Escape' });
    key('keydown', { code: 'KeyA' });
    expect(named('key')).toEqual([]);
    expect(rig.input.held.size).toBe(0);
  });

  it('beim Tippen in Eingabefeldern wird nichts ausgelöst', () => {
    for (const target of [new FakeElement('INPUT'), new FakeElement('TEXTAREA'), new FakeElement('SELECT'), new FakeElement('DIV', true)]) {
      key('keydown', { code: 'KeyL', target });
      key('keydown', { code: 'KeyW', target });
    }
    expect(named('key')).toEqual([]);
    expect(rig.input.held.size).toBe(0);
    // Ein gewöhnliches Element blockiert nicht.
    key('keydown', { code: 'KeyL', target: new FakeElement('BUTTON') });
    expect(named('key')).toEqual([['key', 'KeyL']]);
  });

  it('Fokusverlust lässt alle Tasten los und beendet den Druck', () => {
    rig.setTool(true);
    key('keydown', { code: 'KeyD', shiftKey: true });
    pointer('pointerdown', { x: 300, y: 250 });
    rig.win.dispatchEvent(new Event('blur'));
    expect(rig.input.held.size).toBe(0);
    expect(rig.input.shiftHeld).toBe(false);
    pointer('pointerup', { x: 300, y: 250 });
    expect(named('click')).toEqual([]);
  });

  it('nach dispose kommen keine Ereignisse mehr an', () => {
    rig.input.dispose();
    key('keydown', { code: 'KeyL' });
    pointer('pointermove', { x: 150, y: 80 });
    const wheel = new Event('wheel', { cancelable: true });
    Object.assign(wheel, { deltaY: 1, deltaMode: 0, clientX: 0, clientY: 0 });
    rig.canvas.dispatchEvent(wheel);
    expect(rig.calls).toEqual([]);
  });
});

describe('CameraInput – Freihand-Strich', () => {
  const named2 = named;

  it('meldet Anfang, jede Bewegung und Ende (relativ zum Canvas), ohne Klick und ohne Verschieben', () => {
    rig.setTool(true);
    rig.setFreehand(true);
    press({ x: 300, y: 250 }, [
      { x: 302, y: 251 }, // schon die erste kleine Bewegung zählt (keine Klick-Toleranz)
      { x: 340, y: 270 },
    ]);
    expect(named2('strokeStart')).toEqual([['strokeStart', 200, 200]]);
    expect(named2('strokeMove')).toEqual([
      ['strokeMove', 202, 201],
      ['strokeMove', 240, 220],
    ]);
    expect(named2('strokeEnd')).toEqual([['strokeEnd', 240, 220]]);
    expect(named('drag')).toEqual([]);
    expect(named('click')).toEqual([]);
    expect(named('rotateDrag')).toEqual([]);
    expect(rig.canvas.captured.size).toBe(0);
  });

  it('ein Druck ohne Bewegung beginnt und beendet einen Strich (kein Klick)', () => {
    rig.setTool(true);
    rig.setFreehand(true);
    press({ x: 300, y: 250 });
    expect(named2('strokeStart')).toHaveLength(1);
    expect(named2('strokeEnd')).toHaveLength(1);
    expect(named('click')).toEqual([]);
  });

  it('rechte Taste verschiebt auch im Freihand-Modus, der Strich bleibt unberührt', () => {
    rig.setTool(true);
    rig.setFreehand(true);
    press({ button: 2, x: 300, y: 250 }, [{ x: 330, y: 250 }]);
    expect(named('drag')).toEqual([['drag', 30, 0]]);
    expect(named2('strokeStart')).toEqual([]);
  });

  it('Pointer-Abbruch und Fenster-Fokusverlust brechen den Strich ab, danach kein strokeEnd', () => {
    rig.setTool(true);
    rig.setFreehand(true);
    pointer('pointerdown', { x: 300, y: 250 });
    pointer('pointercancel', { x: 300, y: 250 });
    pointer('pointerup', { x: 310, y: 250 });
    pointer('pointerdown', { x: 300, y: 250 });
    rig.win.dispatchEvent(new Event('blur'));
    pointer('pointerup', { x: 310, y: 250 });
    expect(named2('strokeCancel')).toHaveLength(2);
    expect(named2('strokeEnd')).toEqual([]);
  });

  it('ohne Freihand-Flag bleibt es beim Klick-Modus', () => {
    rig.setTool(true);
    press({ x: 300, y: 250 }, [{ x: 330, y: 250 }]);
    expect(named2('strokeStart')).toEqual([]);
    expect(named('click')).toEqual([]);
  });
});

describe('CameraInput – Drehtasten mit Alt', () => {
  it('Loslassen von X nach gedrücktem Alt (key „≈“) löst die gehaltene Taste', () => {
    key('keydown', { code: 'KeyX', key: 'x' });
    expect(rig.input.held.has('LetterX')).toBe(true);
    key('keyup', { code: 'KeyX', key: '≈' });
    expect(rig.input.held.has('LetterX')).toBe(false);
  });
});

describe('keyCode – Y und X nach dem Buchstaben', () => {
  it('der Buchstabe Y gilt unabhängig von der Tastenposition (deutsche Tastatur: Code KeyZ)', () => {
    expect(keyCode({ code: 'KeyZ', key: 'y' })).toBe('LetterY');
    expect(keyCode({ code: 'KeyY', key: 'y' })).toBe('LetterY');
    expect(keyCode({ code: 'KeyX', key: 'X' })).toBe('LetterX');
    // der Buchstabe Z auf deutscher Tastatur (Code KeyY) dreht nicht
    expect(keyCode({ code: 'KeyY', key: 'z' })).toBe('KeyY');
    expect(keyCode({ code: 'ArrowUp', key: 'ArrowUp' })).toBe('ArrowUp');
  });
});
