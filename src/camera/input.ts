// Eingabe auf dem Canvas und der Tastatur, übersetzt in Bedeutungen (verschieben, drehen, zoomen,
// klicken). Kennt weder Kamera noch Werkzeuge; der Aufrufer legt fest, was passiert.
//
// Steuerung (Entwurf):
//   Verschieben   WASD / Pfeiltasten; Ziehen mit rechter oder mittlerer Maustaste; Ziehen mit der
//                 linken Taste, wenn kein Werkzeug aktiv ist
//   Drehen        Q / E; Ziehen mit gedrückter Shift- oder Alt-Taste (waagerecht drehen, senkrecht neigen)
//   Neigen        T / F
//   Freihand      Pisten-Werkzeug im Freihand-Modus: linke Taste halten und ziehen zeichnet einen Strich (keine Kameraverschiebung)
//   Zoom          Mausrad (zum Mauszeiger hin), Bild auf / Bild ab

export interface InputHandlers {
  /** Verschieben durch Ziehen (Mausbewegung in Pixeln seit dem letzten Ereignis). */
  drag(dx: number, dy: number): void;
  /** Drehen/Neigen durch Ziehen mit Shift oder Alt. */
  rotateDrag(dx: number, dy: number): void;
  /** Mausrad; delta > 0 = wegzoomen. Position in Pixeln relativ zum Canvas. */
  wheel(delta: number, x: number, y: number): void;
  /** Linksklick (ohne Ziehen) bei aktivem Werkzeug. */
  click(x: number, y: number): void;
  /** Zweiter Linksklick kurz nach dem ersten, am selben Ort. */
  doubleClick(x: number, y: number): void;
  /** Rechtsklick ohne Ziehen bei aktivem Werkzeug. */
  secondaryClick(): void;
  /** Freihand-Modus: Maustaste gedrückt (Position relativ zum Canvas). */
  strokeStart(x: number, y: number): void;
  /** Freihand-Modus: Maus bewegt bei gedrückter Taste. */
  strokeMove(x: number, y: number): void;
  /** Freihand-Modus: Taste losgelassen, der Strich ist fertig. */
  strokeEnd(x: number, y: number): void;
  /** Freihand-Modus: Strich abgebrochen (Zeiger abgebrochen, Fenster verloren den Fokus). */
  strokeCancel(): void;
  /** Mausposition relativ zum Canvas; null = Zeiger hat das Canvas verlassen. */
  hover(x: number, y: number): void;
  hoverEnd(): void;
  /** Eine Taste wurde gedrückt (event.code). Rückgabe true = verarbeitet (preventDefault). */
  key(code: string, event: KeyboardEvent): boolean;
}

/** Ab so vielen Pixeln Bewegung gilt ein Druck als Ziehen und nicht mehr als Klick. */
export const CLICK_SLOP = 5;
/** Zweiter Klick innerhalb dieser Zeit (ms) und Strecke (Pixel) zählt als Doppelklick. */
export const DOUBLE_CLICK_MS = 400;
export const DOUBLE_CLICK_DISTANCE = 8;

export type DragMode = 'pan' | 'rotate' | 'click' | 'stroke';

/**
 * Was ein Maus-Druck auslöst: Shift oder Alt drehen, rechte und mittlere Taste verschieben, die linke
 * Taste klickt bei aktivem Werkzeug und verschiebt sonst. Mit `freehand` (Pisten-Werkzeug im Freihand-Modus)
 * zeichnet die linke Taste einen Strich ('stroke'), statt zu klicken; verschoben wird dann nie.
 * null = Taste wird nicht beachtet.
 */
export function pressMode(button: number, shiftKey: boolean, altKey: boolean, toolActive: boolean, freehand = false): DragMode | null {
  if (shiftKey || altKey) return 'rotate';
  if (button === 1 || button === 2) return 'pan';
  if (button === 0) return toolActive ? (freehand ? 'stroke' : 'click') : 'pan';
  return null;
}

/** Zählt ein Klick zur Zeit `time` (ms) am Ort (x, y) als Doppelklick zum vorigen Klick `last`? */
export function isDoubleClick(last: { time: number; x: number; y: number } | null, time: number, x: number, y: number): boolean {
  return last !== null && time - last.time <= DOUBLE_CLICK_MS && Math.hypot(x - last.x, y - last.y) <= DOUBLE_CLICK_DISTANCE;
}

/** Mausrad in Pixel: Zeilen- (deltaMode 1) und Seitenmodus (2) umrechnen, damit Maus und Touchpad ähnlich wirken. */
export function wheelPixels(deltaY: number, deltaMode: number): number {
  const scale = deltaMode === 1 ? 16 : deltaMode === 2 ? 400 : 1;
  return deltaY * scale;
}

interface Press {
  pointerId: number;
  button: number;
  mode: DragMode;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  moved: boolean;
}

/** Tasten, die gehalten werden, solange sie unten sind (für gleichmäßige Bewegung pro Bild). */
export const HELD_KEYS = [
  'KeyW', 'KeyA', 'KeyS', 'KeyD',
  'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight',
  'KeyQ', 'KeyE', 'KeyT', 'KeyF',
  'PageUp', 'PageDown',
  // Gebäude drehen (Hütte, Garage): der Buchstabe Y links herum, X rechts herum (nach dem gedruckten Buchstaben, nicht
  // nach der Tastenposition: bei deutscher Tastatur liegt Y dort, wo die US-Tastatur Z hat; siehe `keyCode`)
  'LetterY', 'LetterX',
] as const;

/** Code der Taste für die gehaltenen Tasten: Y und X nach dem Buchstaben (Layout-unabhängig), sonst `event.code`. */
export function keyCode(event: Pick<KeyboardEvent, 'code'> & { key?: string }): string {
  const key = event.key ?? '';
  const letter = key.length === 1 ? key.toLowerCase() : '';
  if (letter === 'y') return 'LetterY';
  if (letter === 'x') return 'LetterX';
  return event.code;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

export class CameraInput {
  /** Aktuell gehaltene Tasten (event.code). */
  readonly held = new Set<string>();
  /** Welcher gehaltene Schlüssel bei `keydown` zu welchem `event.code` gehört (Loslassen mit anderem `key`, z. B. Alt+X). */
  private readonly heldByCode = new Map<string, string>();
  /** Tasten, die seit dem letzten Bild gedrückt wurden (auch wenn sie schon wieder oben sind): ein kurzer Tipp bewegt mindestens ein Bild lang. */
  readonly tapped = new Set<string>();
  /** Shift gedrückt (für schnelleres Verschieben mit der Tastatur). */
  shiftHeld = false;

  private press: Press | null = null;
  private lastClick: { time: number; x: number; y: number } | null = null;
  private readonly cleanups: Array<() => void> = [];

  constructor(
    private readonly canvas: HTMLCanvasElement,
    /** Ist ein modales Fenster offen (Dialog, Hilfe, Einstellungen)? Dann gehört die Tastatur ihm. */
    private readonly modalOpen: () => boolean,
    private readonly handlers: InputHandlers,
    /** Ist ein Werkzeug aktiv? Dann baut die linke Taste, statt zu verschieben. */
    private readonly toolActive: () => boolean,
    /** Zeichnet die linke Taste gerade freihand (Pisten-Werkzeug im Freihand-Modus)? */
    private readonly freehandActive: () => boolean = () => false,
  ) {
    this.listen(canvas, 'pointerdown', this.onPointerDown);
    this.listen(canvas, 'pointermove', this.onPointerMove);
    this.listen(canvas, 'pointerup', this.onPointerUp);
    this.listen(canvas, 'pointercancel', this.onPointerCancel);
    this.listen(canvas, 'pointerleave', this.onPointerLeave);
    this.listen(canvas, 'contextmenu', (event: Event) => event.preventDefault());
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.cleanups.push(() => this.canvas.removeEventListener('wheel', this.onWheel));
    this.listen(window, 'keydown', this.onKeyDown);
    this.listen(window, 'keyup', this.onKeyUp);
    this.listen(window, 'blur', this.onBlur);
  }

  dispose(): void {
    for (const cleanup of this.cleanups) cleanup();
    this.cleanups.length = 0;
    this.held.clear();
    this.heldByCode.clear();
    this.tapped.clear();
    this.cancelStroke();
    this.press = null;
  }

  /** Läuft ein Freihand-Strich, wird er abgebrochen (und die Druck-Verfolgung beendet). */
  private cancelStroke(): void {
    if (this.press?.mode === 'stroke') this.handlers.strokeCancel();
  }

  /** Nach dem Auswerten der Tasten pro Bild aufrufen. */
  endFrame(): void {
    this.tapped.clear();
  }

  private listen<K extends string>(target: EventTarget, type: K, handler: (event: never) => void): void {
    const listener = handler as EventListener;
    target.addEventListener(type, listener);
    this.cleanups.push(() => target.removeEventListener(type, listener));
  }

  private position(event: MouseEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (this.press) return;
    // Ob ein Werkzeug aktiv ist, zählt nur für die linke Taste.
    const tool = event.button === 0 && this.toolActive();
    const mode = pressMode(event.button, event.shiftKey, event.altKey, tool, tool && this.freehandActive());
    if (mode === null) return;
    event.preventDefault();
    this.canvas.setPointerCapture(event.pointerId);
    this.press = {
      pointerId: event.pointerId,
      button: event.button,
      mode,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      moved: false,
    };
    if (mode === 'stroke') {
      const pos = this.position(event);
      this.handlers.strokeStart(pos.x, pos.y);
    }
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    const pos = this.position(event);
    const press = this.press;
    if (!press || press.pointerId !== event.pointerId) {
      this.handlers.hover(pos.x, pos.y);
      return;
    }
    const dx = event.clientX - press.lastX;
    const dy = event.clientY - press.lastY;
    press.lastX = event.clientX;
    press.lastY = event.clientY;
    if (Math.hypot(event.clientX - press.startX, event.clientY - press.startY) > CLICK_SLOP) press.moved = true;
    if (press.mode === 'stroke') this.handlers.strokeMove(pos.x, pos.y);
    else if (press.mode === 'pan' && press.moved) this.handlers.drag(dx, dy);
    else if (press.mode === 'rotate' && press.moved) this.handlers.rotateDrag(dx, dy);
    this.handlers.hover(pos.x, pos.y);
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    const press = this.press;
    if (!press || press.pointerId !== event.pointerId) return;
    this.press = null;
    if (this.canvas.hasPointerCapture(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId);
    const pos = this.position(event);
    if (press.mode === 'stroke') {
      this.handlers.strokeEnd(pos.x, pos.y);
      return;
    }
    if (press.moved) return;
    if (press.mode === 'click' && press.button === 0) {
      const last = this.lastClick;
      if (isDoubleClick(last, event.timeStamp, pos.x, pos.y)) {
        this.lastClick = null;
        this.handlers.doubleClick(pos.x, pos.y);
      } else {
        this.lastClick = { time: event.timeStamp, x: pos.x, y: pos.y };
        this.handlers.click(pos.x, pos.y);
      }
    } else if (press.mode === 'pan' && press.button === 2 && this.toolActive()) {
      this.handlers.secondaryClick();
    }
  };

  private readonly onPointerCancel = (event: PointerEvent): void => {
    if (this.press?.pointerId === event.pointerId) {
      this.cancelStroke();
      this.press = null;
    }
  };

  private readonly onPointerLeave = (): void => {
    if (!this.press) this.handlers.hoverEnd();
  };

  private readonly onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const pos = this.position(event);
    this.handlers.wheel(wheelPixels(event.deltaY, event.deltaMode), pos.x, pos.y);
  };

  private keysBlocked(event: KeyboardEvent): boolean {
    if (isTypingTarget(event.target)) return true;
    if (event.ctrlKey || event.metaKey) return true;
    // Offener Dialog: Tastatur gehört ihm.
    return this.modalOpen();
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    this.shiftHeld = event.shiftKey;
    const code = keyCode(event);
    if (this.keysBlocked(event)) return;
    if ((HELD_KEYS as readonly string[]).includes(code)) {
      this.held.add(code);
      this.heldByCode.set(event.code, code);
      this.tapped.add(code);
      event.preventDefault();
      return;
    }
    if (event.repeat && code !== 'Backspace') return;
    if (this.handlers.key(code, event)) event.preventDefault();
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.shiftHeld = event.shiftKey;
    this.held.delete(this.heldByCode.get(event.code) ?? keyCode(event));
    this.heldByCode.delete(event.code);
    // Unter macOS fehlt bei gedrückter Cmd-Taste oft das keyup der anderen Tasten: beim Loslassen von Cmd alles lösen.
    if (event.key === 'Meta') {
      this.held.clear();
      this.heldByCode.clear();
    }
  };

  private readonly onBlur = (): void => {
    this.held.clear();
    this.heldByCode.clear();
    this.shiftHeld = false;
    this.cancelStroke();
    this.press = null;
  };
}
