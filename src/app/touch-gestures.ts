// iPad und andere Geräte mit Berührung (einfache Variante mit Tastatur und Trackpad): Safari zoomt beim Kneifen
// mit zwei Fingern sonst die ganze Seite. Die Gesten-Ereignisse von Safari (`gesturestart/-change/-end`) werden auf der ganzen
// Seite abgefangen; auf der 3D-Fläche wird das Kneifen zu einem Mausrad-Ereignis, damit Bau-Kamera und Fahrmodus wie mit dem
// Mausrad zoomen. Doppeltipp-Zoom und Gummiband-Scrollen verhindert das CSS (`touch-action`, `overscroll-behavior`).

/** Mausrad-Bildpunkte je Verdopplung des Fingerabstands (ln 2 · 833 ≈ 577); passt zur Bau-Kamera (`WHEEL_ZOOM` 0,0012). */
export const PINCH_WHEEL_PIXELS = 833;

/** Mausrad-Wert für eine Kneif-Änderung von `lastScale` auf `scale`: auseinander (größer) = hinein = negativ. */
export function pinchWheelDelta(lastScale: number, scale: number): number {
  if (!(lastScale > 0) || !(scale > 0)) return 0;
  // „+ 0“ macht aus −0 eine 0 (kein Zoom).
  return -Math.log(scale / lastScale) * PINCH_WHEEL_PIXELS + 0;
}

/** Was Safari bei Gesten liefert (nicht in den DOM-Typen von TypeScript). */
interface SafariGestureEvent extends Event {
  readonly scale: number;
  readonly clientX?: number;
  readonly clientY?: number;
}

/** Fängt das Kneifen der Seite ab und lenkt es auf der Zeichenfläche als Mausrad um. Rückgabe: Abmelden. */
export function installTouchGestures(canvas: HTMLCanvasElement, doc: Document = document): () => void {
  let lastScale = 1;
  let onCanvas = false;
  const start = (event: Event): void => {
    event.preventDefault();
    lastScale = 1;
    onCanvas = event.target === canvas;
  };
  const change = (event: Event): void => {
    event.preventDefault();
    if (!onCanvas) return;
    const gesture = event as SafariGestureEvent;
    const deltaY = pinchWheelDelta(lastScale, gesture.scale);
    lastScale = gesture.scale;
    if (deltaY === 0) return;
    const rect = canvas.getBoundingClientRect();
    canvas.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY,
        deltaMode: 0,
        clientX: gesture.clientX ?? rect.left + rect.width / 2,
        clientY: gesture.clientY ?? rect.top + rect.height / 2,
        cancelable: true,
        bubbles: true,
      }),
    );
  };
  const end = (event: Event): void => {
    event.preventDefault();
    onCanvas = false;
  };
  const options: AddEventListenerOptions = { passive: false };
  doc.addEventListener('gesturestart', start, options);
  doc.addEventListener('gesturechange', change, options);
  doc.addEventListener('gestureend', end, options);
  return () => {
    doc.removeEventListener('gesturestart', start);
    doc.removeEventListener('gesturechange', change);
    doc.removeEventListener('gestureend', end);
  };
}
