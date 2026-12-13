// Reine Rechnung zu den Skispuren des Fahrmodus (ohne three/DOM, ohne Zufall; W3d): Ringpuffer der Spurpunkte, Mindestabstand,
// Unterbrechungen, Verblassen mit Weg und Zeit, Querschnitt der Spur je Fahrzustand. Die Zeichnung steht in `trail-render.ts`.
//
// Querschnitt je Spurpunkt: vier Streifen mit je zwei Eckpunkten (links außen, links innen, rechts innen, rechts außen; „innen/außen“
// je Ski). Beim Carven sind es je Ski zwei scharfe, schmale Linien (die beiden Kanten des Skis, Alpha an beiden Rändern gleich).
// Beim Rutschen (Pflug, Bremsen, Überdrehen) werden aus den zwei Streifen je Ski ein breites, weiches Band: die Mitte (Skimitte)
// trägt das flache Alpha, die Ränder laufen auf 0 aus. `skid` (0 … 1, `ski-state.ts`) blendet stetig zwischen beiden.
import { clamp01, lerp, smoothstep } from '../core/math';
/** Qualitätsstufe (gleiche Werte wie `Quality` in `app/settings.ts`; reine Dateien lesen den Vertrag nicht). */
export type QualityName = 'low' | 'medium' | 'high';

/** Abstand der Skimitten von der Spurmitte (m): halber Skiabstand 0,12 m im Entwurf der Figur. */
export const SKI_HALF_SPACING = 0.12;
/** Abstand der beiden Kantenlinien eines Skis von der Skimitte (m): halbe Skibreite. */
export const SKI_EDGE_OFFSET = 0.045;
/** Breite einer scharfen Carving-Linie auf der Piste bzw. im Tiefschnee (m); nicht unter ~3 cm, sonst flimmert sie. */
export const LINE_WIDTH_PISTE = 0.03;
export const LINE_WIDTH_POWDER = 0.055;
/** Halbe Breite des weichen Rutschbandes je Ski (m). */
export const SKID_HALF_WIDTH_PISTE = 0.22;
export const SKID_HALF_WIDTH_POWDER = 0.3;
/** Halbe Breite des Rutschbandes je Ski beim Querstellen (m): die Ski liegen quer, das Band ist so breit wie ihre halbe Länge. */
export const SKID_HALF_WIDTH_BRAKE = 0.8;
/** Deckkraft der Bandmitte beim Querstellen (beide Bänder überlappen sich, daher flacher als das einfache Rutschband). */
export const SKID_ALPHA_BRAKE = 0.22;
/** Deckkraft einer Carving-Linie und der Mitte des Rutschbandes (Piste, Tiefschnee): die Rutschspur ist flacher. */
export const LINE_ALPHA_PISTE = 0.65;
export const LINE_ALPHA_POWDER = 0.85;
export const SKID_ALPHA_PISTE = 0.32;
export const SKID_ALPHA_POWDER = 0.5;
/** Spur unter diesem Tempo (m/s) wird nicht aufgezeichnet. */
export const TRAIL_MIN_SPEED = 1;
/** Springt der Fahrer weiter als so viele Meter vom letzten Spurpunkt weg (Rücksetzen, Teleport), reißt die Spur ab. */
export const TRAIL_JUMP_DISTANCE = 15;
/** Größte Zahl Spurpunkte, für die die Geometrie angelegt wird (Qualität „hoch“, `trailMax` in `app/settings.ts`). */
export const TRAIL_MAX_SAMPLES = 600;
/** Streifen und Eckpunkte je Spurpunkt. */
export const TRAIL_STRIPS = 4;
export const TRAIL_PROFILE_VERTS = TRAIL_STRIPS * 2;
/** Bis zu diesem Weg zurück (m) bleibt die Spur voll sichtbar; danach verblasst sie bis zum Ende der Spurlänge. */
export const TRAIL_FADE_START = 40;
/** Sekunden, nach denen eine Spur zu verblassen beginnt bzw. ganz weg ist (Anzeigezeit, steht in der Pause still). */
export const TRAIL_LIFE_FADE_START = 60;
export const TRAIL_LIFE_END = 150;

/** Einstellung der Spur je Qualitätsstufe. */
export interface TrailConfig {
  /** Länge der Spur hinter dem Fahrer (m) = Ringplätze × Abstand; 0 = aus. */
  readonly length: number;
  /** Mindestabstand der Spurpunkte (m). */
  readonly spacing: number;
  /** Zahl der Ringplätze (`trailMax` der Stufe, höchstens `TRAIL_MAX_SAMPLES`). */
  readonly capacity: number;
}

/** Abstand der Spurpunkte je Stufe (m): hoch feiner (glatte enge Kurven), niedrig gröber. */
export const TRAIL_SPACING: Readonly<Record<QualityName, number>> = { low: 2, medium: 1.2, high: 0.8 };

/** Spur der Stufe `quality` mit `trailMax` Ringplätzen (aus `qualityProfile`): niedrig 300 m, mittel 360 m, hoch 480 m. */
export function trailConfig(quality: QualityName, trailMax: number): TrailConfig {
  const capacity = Math.min(TRAIL_MAX_SAMPLES, Math.max(0, Math.floor(trailMax)));
  const spacing = TRAIL_SPACING[quality];
  return { length: capacity * spacing, spacing, capacity };
}

/** Ein Punkt der Spur (Mitte zwischen den Skiern). */
export interface TrailSample {
  x: number;
  z: number;
  /** Skirichtung (rad, 0 = +x, π/2 = +z). */
  heading: number;
  /** Tiefschnee 0 … 1 (0 Piste, 1 Pulver). */
  powder: number;
  /** Rutschen 0 … 1 (0 Carven, 1 Rutschen), geglättet. */
  skid: number;
  /** Bremsen (Ski quer) 0 … 1, geglättet: verbreitert das Rutschband. */
  brake: number;
  /** Anzeigezeit der Aufzeichnung (s). */
  time: number;
}

/**
 * Ringpuffer der Spurpunkte. Plätze 0 … capacity − 1; `head` ist der Platz des neuesten Punktes. Jeder Punkt kennt seinen
 * zurückgelegten Weg (`along`) und ob er mit dem Vorgänger verbunden ist (`linked`); getrennt wird bei Pause, Luft und Sprung.
 */
export class TrailRing {
  capacity: number;
  count = 0;
  head = -1;
  /** Gesamtweg der aufgezeichneten Punkte (m). */
  distance = 0;
  readonly x: Float32Array;
  readonly z: Float32Array;
  readonly heading: Float32Array;
  readonly powder: Float32Array;
  readonly skid: Float32Array;
  readonly brake: Float32Array;
  readonly along: Float32Array;
  readonly born: Float64Array;
  readonly linked: Uint8Array;

  constructor(readonly maxCapacity: number, capacity = maxCapacity) {
    this.capacity = Math.min(capacity, maxCapacity);
    this.x = new Float32Array(maxCapacity);
    this.z = new Float32Array(maxCapacity);
    this.heading = new Float32Array(maxCapacity);
    this.powder = new Float32Array(maxCapacity);
    this.skid = new Float32Array(maxCapacity);
    this.brake = new Float32Array(maxCapacity);
    this.along = new Float32Array(maxCapacity);
    this.born = new Float64Array(maxCapacity);
    this.linked = new Uint8Array(maxCapacity);
  }

  /** Leert den Puffer; neue Größe optional. */
  reset(capacity = this.capacity): void {
    this.capacity = Math.min(Math.max(0, capacity), this.maxCapacity);
    this.count = 0;
    this.head = -1;
    this.distance = 0;
    this.linked.fill(0);
  }

  /** Darf an (x, z) ein neuer Punkt entstehen? Ja beim ersten Punkt und ab `spacing` Abstand zum letzten. */
  isFarEnough(x: number, z: number, spacing: number): boolean {
    if (this.head < 0) return true;
    return Math.hypot(x - this.x[this.head]!, z - this.z[this.head]!) >= spacing;
  }

  /** Liegt (x, z) so weit vom letzten Punkt weg, dass die Spur abreißen muss (Sprung, Rücksetzen)? */
  isJump(x: number, z: number): boolean {
    if (this.head < 0) return false;
    return Math.hypot(x - this.x[this.head]!, z - this.z[this.head]!) > TRAIL_JUMP_DISTANCE;
  }

  /**
   * Hängt einen Punkt an; `connect` verbindet ihn mit dem Vorgänger (nicht beim ersten Punkt und nicht nach einem Sprung).
   * Liefert den belegten Platz, bei Kapazität 0 -1. Der Aufrufer darf `sample` danach wiederverwenden.
   */
  push(sample: Readonly<TrailSample>, connect: boolean): number {
    if (this.capacity <= 0) return -1;
    const previous = this.head;
    const link = connect && previous >= 0 && !this.isJump(sample.x, sample.z);
    const slot = (previous + 1) % this.capacity;
    if (link) this.distance += Math.hypot(sample.x - this.x[previous]!, sample.z - this.z[previous]!);
    this.x[slot] = sample.x;
    this.z[slot] = sample.z;
    this.heading[slot] = sample.heading;
    this.powder[slot] = sample.powder;
    this.skid[slot] = sample.skid;
    this.brake[slot] = sample.brake;
    this.along[slot] = this.distance;
    this.born[slot] = sample.time;
    this.linked[slot] = link ? 1 : 0;
    this.head = slot;
    this.count = Math.min(this.capacity, this.count + 1);
    return slot;
  }

  /** Platz des Vorgängers von `slot` im Ring. */
  previousSlot(slot: number): number {
    return (slot - 1 + this.capacity) % this.capacity;
  }

  /** Ist der Platz belegt (nicht mehr leer und noch nicht überschrieben)? */
  isFilled(slot: number): boolean {
    if (slot < 0 || slot >= this.capacity || this.head < 0) return false;
    if (this.count >= this.capacity) return true;
    // Noch nicht voll: belegt sind die Plätze 0 … head.
    return slot <= this.head;
  }

  /**
   * Besteht zwischen `slot` und seinem Vorgänger ein Band? Nicht, wenn der Punkt getrennt ist, nicht belegt ist oder
   * (bei vollem Ring) der älteste Punkt ist, dessen Vorgänger bereits der neueste ist.
   */
  segmentActive(slot: number): boolean {
    if (!this.isFilled(slot) || this.linked[slot] === 0) return false;
    if (this.count >= this.capacity && slot === (this.head + 1) % this.capacity) return false;
    return this.count > 1;
  }

  /** Weg zwischen dem Punkt und dem Fahrer (m): wie weit zurück die Spur liegt. */
  age(slot: number): number {
    return Math.max(0, this.distance - this.along[slot]!);
  }
}

/**
 * Sichtbarkeit einer Spurstelle 0 … 1 nach ihrem Weg zurück (m) bei Spurlänge `length`: bis `TRAIL_FADE_START` voll (scharfe Linien
 * brauchen volle Deckkraft, solange sie größer als ein Bildpunkt sind), danach glatt auf 0 am Ende.
 */
export function trailFade(age: number, length: number): number {
  if (length <= 0) return 0;
  if (length <= TRAIL_FADE_START) return clamp01(1 - age / length);
  const t = clamp01(1 - (age - TRAIL_FADE_START) / (length - TRAIL_FADE_START));
  return t * t * (3 - 2 * t);
}

/** Sichtbarkeit nach dem Alter in Anzeigesekunden: bis `TRAIL_LIFE_FADE_START` voll, bis `TRAIL_LIFE_END` auf 0. */
export function lifeFade(seconds: number): number {
  return 1 - smoothstep(TRAIL_LIFE_FADE_START, TRAIL_LIFE_END, seconds);
}

/** Grundfarbe der Spur (RGB 0 … 1, vor Beleuchtung): auf der Piste hell bläulich-grau, im Tiefschnee dunkler und blauer. */
export function trailTint(powder: number, out: Float32Array | number[], offset = 0): void {
  const p = clamp01(powder);
  out[offset] = 0.42 - 0.12 * p;
  out[offset + 1] = 0.54 - 0.13 * p;
  out[offset + 2] = 0.72 - 0.12 * p;
}

/**
 * Querschnitt der Spur eines Punktes: für jeden der 8 Eckpunkte die Querlage (m, positiv = rechts der Fahrtrichtung, von der Mitte
 * zwischen den Skiern) und die Deckkraft vor dem Verblassen. Schreibt in `lateral`/`alpha` (je mindestens 8 Plätze), ohne Zuteilung.
 * Eckpunkte: 0,1 linker Ski äußere Linie (außen, innen); 2,3 linker Ski innere Linie; 4,5 und 6,7 ebenso für den rechten Ski.
 */
export function trailProfile(powder: number, skid: number, lateral: Float32Array | number[], alpha: Float32Array | number[], brake = 0): void {
  const p = clamp01(powder);
  const s = clamp01(skid);
  const b = clamp01(brake) * s;
  const lineWidth = lerp(LINE_WIDTH_PISTE, LINE_WIDTH_POWDER, p);
  const skidWidth = lerp(lerp(SKID_HALF_WIDTH_PISTE, SKID_HALF_WIDTH_POWDER, p), SKID_HALF_WIDTH_BRAKE, b);
  const lineAlpha = lerp(LINE_ALPHA_PISTE, LINE_ALPHA_POWDER, p);
  const skidAlpha = lerp(lerp(SKID_ALPHA_PISTE, SKID_ALPHA_POWDER, p), SKID_ALPHA_BRAKE, b);
  const halfLine = lineWidth / 2;
  const centerAlpha = lerp(lineAlpha, skidAlpha, s);
  const edgeAlpha = lineAlpha * (1 - s);
  for (let ski = 0; ski < 2; ski++) {
    const c = ski === 0 ? -SKI_HALF_SPACING : SKI_HALF_SPACING;
    const o = ski * 4;
    // Äußere Linie: Carven [c − E − w/2, c − E + w/2], Rutschen [c − W, c].
    lateral[o] = lerp(c - SKI_EDGE_OFFSET - halfLine, c - skidWidth, s);
    lateral[o + 1] = lerp(c - SKI_EDGE_OFFSET + halfLine, c, s);
    // Innere Linie: Carven [c + E − w/2, c + E + w/2], Rutschen [c, c + W].
    lateral[o + 2] = lerp(c + SKI_EDGE_OFFSET - halfLine, c, s);
    lateral[o + 3] = lerp(c + SKI_EDGE_OFFSET + halfLine, c + skidWidth, s);
    alpha[o] = edgeAlpha;
    alpha[o + 1] = centerAlpha;
    alpha[o + 2] = centerAlpha;
    alpha[o + 3] = edgeAlpha;
  }
}

/** Vorstufe für die Zeichnung: soll jetzt aufgezeichnet werden (Spur an, am Boden, schnell genug)? Den Untergrund prüft `onSnow`. */
export function isRecording(grounded: boolean, speed: number, config: TrailConfig): boolean {
  return config.capacity > 0 && grounded && speed > TRAIL_MIN_SPEED;
}
