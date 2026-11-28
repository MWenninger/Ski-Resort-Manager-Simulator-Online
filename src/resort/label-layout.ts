// Gemeinsame Aufteilung des Bildschirms für die Labels über der Szene (Lift-Auslastung, Pisten-Überlast, Parkplatz).
// Bei großem Kameraabstand rücken die Labels zusammen und überdecken sich. Dann bleibt je Stelle nur das wichtigste
// sichtbar: Überlast-Warnung vor Parkplatz vor Lift-Auslastung, unter Lift-Labels die vollen zuerst.
// Die Entscheidung ist eine reine Funktion (chooseVisibleLabels, getestet). Diese Datei ist rein (kein DOM, kein Three.js);
// die HTML-Knoten und die Projektion in den Bildschirm stehen in label-host-render.ts. Labels, die ausweichen müssen,
// werden dort nur unsichtbar (visibility), damit ihre Größe messbar bleibt.

/** Vorrang der Label-Arten: größer gewinnt. Lift-Labels bekommen je nach Auslastung bis zu +2 dazu. */
export const LABEL_PRIORITY = {
  /** Überlastete Piste: Warnung, soll nie verdeckt werden. */
  overload: 300,
  /** Parkplatz: Orientierung, nur ein Label. */
  parking: 200,
  /** Hotels (Skidorf): knapp unter dem Parkplatz. */
  hotel: 199,
  /** Live-Auslastung eines Lifts. */
  lift: 100,
} as const;

/** Zuschlag auf LABEL_PRIORITY.lift nach Farbstufe: volle Lifte sind wichtiger als leere. */
export const LIFT_LEVEL_BONUS = { low: 0, mid: 1, high: 2 } as const;

/** Mindestabstand (px) zwischen zwei sichtbaren Labels. */
export const LABEL_GAP = 3;

/** Rechteck eines Labels auf dem Bildschirm (px, y nach unten) mit Vorrang und Abstand zur Kamera. */
export interface ScreenBox {
  readonly id: string;
  readonly priority: number;
  /** Abstand zur Kamera (m); bei gleichem Vorrang gewinnt das nähere Label. */
  readonly depth: number;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * Rechteck eines Labels, das mit dem unteren Rand mittig über dem Ankerpunkt steht
 * (wie `translate(-50%, -100%)` in den Label-Klassen).
 */
export function labelBox(id: string, priority: number, depth: number, anchorX: number, anchorY: number, width: number, height: number): ScreenBox {
  return { id, priority, depth, left: anchorX - width / 2, top: anchorY - height, right: anchorX + width / 2, bottom: anchorY };
}

/** Überdecken sich zwei Rechtecke (mit `gap` px Mindestabstand)? Berühren mit genau `gap` Abstand zählt nicht. */
export function boxesOverlap(a: ScreenBox, b: ScreenBox, gap = LABEL_GAP): boolean {
  return a.left < b.right + gap && b.left < a.right + gap && a.top < b.bottom + gap && b.top < a.bottom + gap;
}

/**
 * Welche Labels sichtbar bleiben: der Reihe nach (Vorrang absteigend, bei Gleichstand zuerst die schon sichtbaren,
 * dann das nähere, dann nach Id) wird jedes Label genommen, das kein schon genommenes überdeckt.
 * `previous` (die zuletzt sichtbaren) verhindert, dass zwei gleich wichtige Labels beim Drehen der Kamera hin und her
 * wechseln. Reine Funktion.
 */
export function chooseVisibleLabels(boxes: readonly ScreenBox[], previous: ReadonlySet<string> = new Set(), gap = LABEL_GAP): Set<string> {
  const order = [...boxes].sort(
    (a, b) =>
      b.priority - a.priority ||
      Number(previous.has(b.id)) - Number(previous.has(a.id)) ||
      a.depth - b.depth ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const shown: ScreenBox[] = [];
  for (const box of order) {
    if (shown.some((other) => boxesOverlap(box, other, gap))) continue;
    shown.push(box);
  }
  return new Set(shown.map((box) => box.id));
}

/** So oft (echte Sekunden) werden Zahlen und Farben der Labels neu gesetzt (etwa 4 × pro Sekunde). */
export const LABEL_REFRESH_SECONDS = 0.25;

/** Weiter als so weit (m) von der Kamera werden Lift- und Pisten-Labels ausgeblendet. */
export const MAX_LABEL_DISTANCE = 5000;

/**
 * Ist das Label sichtbar? Nicht hinter der Kamera (`cameraSpaceZ` < 0), nicht weiter als `maxDistance` weg, im Bild (kleiner
 * Rand von 5 %). Reine Funktion.
 */
export function labelVisible(cameraSpaceZ: number, distance: number, ndcX: number, ndcY: number, maxDistance = MAX_LABEL_DISTANCE): boolean {
  return cameraSpaceZ < 0 && distance <= maxDistance && Math.abs(ndcX) <= 1.05 && Math.abs(ndcY) <= 1.05;
}

/** Normierte Gerätekoordinaten (−1 bis 1, y nach oben) in Bildschirm-Pixel (y nach unten), auf ganze Pixel gerundet. */
export function ndcToPixels(ndcX: number, ndcY: number, width: number, height: number): { x: number; y: number } {
  return { x: Math.round((ndcX + 1) * 0.5 * width), y: Math.round((1 - ndcY) * 0.5 * height) };
}
