// Gemeinsames Gerüst der Labels über der Szene: Aufteilung der HTML-Knoten (`LabelLayout`), Projektion der
// Ankerpunkte in den Bildschirm mit Kamera-Änderungserkennung (`LabelProjector`) und das Ein-Plakat-Label für Parkplatz und
// Hotels (`SingleBadgeLabel`). Vorher hatten Lift-, Pisten-, Parkplatz- und Hotel-Label je ein eigenes Gerüst. Die reine
// Entscheidung, welche Labels sichtbar bleiben, steht in label-layout.ts (rein, getestet). Liest nur.
import * as THREE from 'three';
import type { Terrain } from '../core/terrain';
import { chooseVisibleLabels, labelBox, labelVisible, LABEL_REFRESH_SECONDS, ndcToPixels, type ScreenBox } from './label-layout';
import './resort.css';

/** Ein Label im Bild, wie es eine Label-Klasse meldet. */
export interface PlacedLabel {
  /** Eindeutig je Quelle (z. B. Lift-Id). */
  readonly id: string;
  readonly node: HTMLElement;
  readonly priority: number;
  readonly depth: number;
  /** Ankerpunkt auf dem Bildschirm (px): unten mittig. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Sammelt die Labels aller Quellen (je Label-Klasse eine) und blendet überdeckte aus. Jede Quelle meldet nach dem
 * Platzieren ihre sichtbaren Labels; danach wird über alle Quellen neu entschieden (wenige Dutzend Labels, billig).
 */
export class LabelLayout {
  private readonly sources = new Map<string, readonly PlacedLabel[]>();
  private readonly suppressed = new WeakSet<HTMLElement>();
  private shown: ReadonlySet<string> = new Set();

  /** Neue Lage der Labels einer Quelle melden (nur die im Bild; ausgeblendete fehlen). */
  submit(source: string, labels: readonly PlacedLabel[]): void {
    this.sources.set(source, labels);
    this.apply();
  }

  /** Quelle abmelden (beim Aufräumen). */
  remove(source: string): void {
    this.sources.delete(source);
    this.apply();
  }

  private apply(): void {
    const boxes: ScreenBox[] = [];
    const all: { key: string; node: HTMLElement }[] = [];
    for (const [source, labels] of this.sources) {
      for (const label of labels) {
        const key = `${source}:${label.id}`;
        boxes.push(labelBox(key, label.priority, label.depth, label.x, label.y, label.width, label.height));
        all.push({ key, node: label.node });
      }
    }
    this.shown = chooseVisibleLabels(boxes, this.shown);
    for (const { key, node } of all) this.setSuppressed(node, !this.shown.has(key));
  }

  private setSuppressed(node: HTMLElement, suppressed: boolean): void {
    if (this.suppressed.has(node) === suppressed) return;
    if (suppressed) this.suppressed.add(node);
    else this.suppressed.delete(node);
    node.style.visibility = suppressed ? 'hidden' : '';
  }
}

/** Was die Label-Klassen je Label für die Aufteilung festhalten. */
export interface LayoutFields {
  readonly node: HTMLElement;
  readonly visible: boolean;
  readonly priority: number;
  readonly depth: number;
  readonly x: number;
  readonly y: number;
  width: number;
  height: number;
}

/** Größe eines sichtbaren Labels messen, wenn sie noch fehlt (width 0: nach neuem Text). Liest das DOM einmal je Text. */
export function measureLabel(label: Pick<LayoutFields, 'node' | 'width' | 'height'>): void {
  if (label.width > 0) return;
  label.width = label.node.offsetWidth;
  label.height = label.node.offsetHeight;
}

/** Die Labels im Bild für die Aufteilung, Schlüssel = Id des Labels. */
export function placedLabels(labels: ReadonlyMap<string, LayoutFields>): PlacedLabel[] {
  const result: PlacedLabel[] = [];
  for (const [id, label] of labels) {
    if (!label.visible) continue;
    result.push({ id, node: label.node, priority: label.priority, depth: label.depth, x: label.x, y: label.y, width: label.width, height: label.height });
  }
  return result;
}

const layouts = new WeakMap<HTMLElement, LabelLayout>();

/** Die gemeinsame Aufteilung zu einer Oberfläche (eine je Spielsitzung, über `uiRoot`). */
export function labelLayoutFor(uiRoot: HTMLElement): LabelLayout {
  let layout = layouts.get(uiRoot);
  if (!layout) {
    layout = new LabelLayout();
    layouts.set(uiRoot, layout);
  }
  return layout;
}

/** Ein Label mit Ankerpunkt in der Szene; die Lage im Bild setzt `LabelProjector.place`. */
export interface HostedLabel extends LayoutFields {
  readonly anchor: THREE.Vector3;
  visible: boolean;
  priority: number;
  x: number;
  y: number;
  depth: number;
  /** Aktueller Text (leer bis zum ersten Setzen). */
  text: string;
}

/** Neues Label zu einem HTML-Knoten (noch unsichtbar, Größe 0 bis zur ersten Messung). */
export function createHostedLabel(node: HTMLElement, anchor: THREE.Vector3, priority: number): HostedLabel {
  return { node, anchor, text: '', visible: false, priority, width: 0, height: 0, x: 0, y: 0, depth: 0 };
}

/** Ankerpunkt nachführen (Terraforming ändert die Höhe); true, wenn er sich bewegt hat. */
export function moveAnchor(label: Pick<HostedLabel, 'anchor'>, x: number, y: number, z: number): boolean {
  if (label.anchor.x === x && label.anchor.z === z && Math.abs(label.anchor.y - y) <= 0.01) return false;
  label.anchor.set(x, y, z);
  return true;
}

/** Text eines Labels setzen; true, wenn er neu ist (dann muss die Größe neu gemessen werden). */
export function setLabelText(label: HostedLabel, text: string): boolean {
  if (text === label.text) return false;
  label.text = text;
  label.node.textContent = text;
  label.width = 0;
  return true;
}

/**
 * Projektion der Anker in den Bildschirm samt Takt: merkt sich Kamera und Bildgröße, damit bei ruhender Kamera und
 * unverändertem Text keine DOM-Arbeit entsteht, und setzt Sichtbarkeit und Lage der Label-Knoten.
 */
export class LabelProjector {
  private sinceRefresh = LABEL_REFRESH_SECONDS;
  private readonly lastCamera = new THREE.Matrix4();
  private readonly lastProjection = new THREE.Matrix4();
  private readonly projected = new THREE.Vector3();
  private readonly cameraSpace = new THREE.Vector3();
  private width = 0;
  private height = 0;

  /** Zählt die Zeit; true, wenn Texte und Farben jetzt neu gesetzt werden sollen (das erste Mal sofort). */
  refreshDue(frameSeconds: number): boolean {
    this.sinceRefresh += frameSeconds;
    if (this.sinceRefresh < LABEL_REFRESH_SECONDS) return false;
    this.sinceRefresh = 0;
    return true;
  }

  /** Muss neu platziert werden (Kamera oder Bild bewegt, oder `changed`)? Merkt sich dann den Stand. */
  needsPlacing(camera: THREE.PerspectiveCamera, canvas: HTMLCanvasElement, changed: boolean): boolean {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const moved = !this.lastCamera.equals(camera.matrixWorld) || !this.lastProjection.equals(camera.projectionMatrix) || width !== this.width || height !== this.height;
    if (!moved && !changed) return false;
    this.lastCamera.copy(camera.matrixWorld);
    this.lastProjection.copy(camera.projectionMatrix);
    this.width = width;
    this.height = height;
    return true;
  }

  /** Sichtbarkeit und Lage eines Labels setzen (Anker unten mittig); `maxDistance` begrenzt die Sichtweite. */
  place(label: HostedLabel, camera: THREE.PerspectiveCamera, maxDistance = Infinity): void {
    this.cameraSpace.copy(label.anchor).applyMatrix4(camera.matrixWorldInverse);
    const distance = this.cameraSpace.length();
    this.projected.copy(label.anchor).project(camera);
    const visible = labelVisible(this.cameraSpace.z, distance, this.projected.x, this.projected.y, maxDistance);
    if (visible !== label.visible) {
      label.visible = visible;
      label.node.hidden = !visible;
    }
    if (!visible) return;
    const { x, y } = ndcToPixels(this.projected.x, this.projected.y, this.width, this.height);
    label.node.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
    label.x = x;
    label.y = y;
    label.depth = distance;
    measureLabel(label);
  }
}

/** Aussehen und Aufteilung eines Ein-Plakat-Labels. */
export interface BadgeSpec {
  /** Klasse des Containers (lässt Klicks durch) und des Labels, des Zeichens davor und dessen Text („P“, „H“). */
  readonly rootClass: string;
  readonly nodeClass: string;
  readonly markClass: string;
  readonly markText: string;
  readonly priority: number;
  /** Name dieser Quelle in der gemeinsamen Aufteilung (zugleich Id des einen Labels). */
  readonly source: string;
  /** Label so hoch über dem Gelände des Ankers (m). */
  readonly height: number;
}

/** Was ein Ein-Plakat-Label pro Bild braucht; Anker und Text werden nur bei Bedarf berechnet. */
export interface BadgeTarget {
  /** Ändert sich, wenn der Anker neu berechnet werden muss (Lage der Objekte, Geländerevision). */
  readonly key: string;
  anchorAt(): { readonly x: number; readonly z: number };
  text(): string;
}

/**
 * Ein einzelnes Label mit Zeichen und Text („P Parkplatz 23/100“, „H Hotels 120/300“) in jeder Zoomstufe sichtbar, damit man
 * Parkplatz und Dorf auch in der Übersicht findet. Unterklassen liefern Anker und Text je Bild.
 */
export class SingleBadgeLabel {
  private readonly node = document.createElement('div');
  private readonly text = document.createElement('span');
  private readonly projector = new LabelProjector();
  private readonly label: HostedLabel;
  private readonly layout: LabelLayout;
  private anchorKey = '';

  constructor(
    uiRoot: HTMLElement,
    private readonly terrain: Terrain,
    private readonly spec: BadgeSpec,
  ) {
    // Eigener Container wie bei den Lift-Labels: lässt Klicks durch.
    const root = document.createElement('div');
    root.className = spec.rootClass;
    this.node.className = spec.nodeClass;
    const mark = document.createElement('span');
    mark.className = spec.markClass;
    mark.textContent = spec.markText;
    this.node.append(mark, this.text);
    this.node.hidden = true;
    root.append(this.node);
    uiRoot.append(root);
    this.layout = labelLayoutFor(uiRoot);
    this.label = createHostedLabel(this.node, new THREE.Vector3(), spec.priority);
  }

  /** Zeigt das Label zu `target` (Anker, Text, Platzierung) und meldet es der Aufteilung. */
  protected show(target: BadgeTarget, camera: THREE.PerspectiveCamera, canvas: HTMLCanvasElement, frameSeconds: number): void {
    let changed = false;
    const key = `${target.key}@${this.terrain.revision}`;
    if (key !== this.anchorKey) {
      this.anchorKey = key;
      const { x, z } = target.anchorAt();
      this.label.anchor.set(x, this.terrain.heightAt(x, z) + this.spec.height, z);
      changed = true;
    }
    if (this.projector.refreshDue(frameSeconds)) {
      const text = target.text();
      if (this.text.textContent !== text) {
        this.text.textContent = text;
        this.label.width = 0;
        changed = true;
      }
    }
    if (!this.projector.needsPlacing(camera, canvas, changed)) return;
    this.projector.place(this.label, camera);
    this.layout.submit(this.spec.source, placedLabels(new Map([[this.spec.source, this.label]])));
  }

  /** Nichts anzuzeigen (Parkplatz oder Hotels fehlen): Label ausblenden und aus der Aufteilung nehmen. */
  protected hide(): void {
    if (this.label.visible) {
      this.label.visible = false;
      this.node.hidden = true;
    }
    this.anchorKey = '';
    this.layout.remove(this.spec.source);
  }

  dispose(): void {
    this.layout.remove(this.spec.source);
    this.node.parentElement?.remove();
  }
}
