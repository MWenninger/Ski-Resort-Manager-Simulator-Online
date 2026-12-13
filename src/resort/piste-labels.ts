// Label über überlasteten Pisten: „Rot 2 · 130 %“ in Warnfarbe, nur solange die Auslastung über 100 % liegt.
// Gleiche Technik wie die Lift-Labels (usage-labels.ts, Gerüst in label-host-render.ts): HTML-Knoten, in die Szene projiziert; Text nur
// alle LABEL_REFRESH_SECONDS neu gesetzt, Lage nur bei bewegter Kamera oder neuem Text. Die Zählung liefert
// src/skiers/load.ts (Simulation, ohne Three.js).
import * as THREE from 'three';
import { pointAlongPolyline, polylineLength } from '../core/geometry';
import type { GameState, Id } from '../core/state';
import type { Terrain } from '../core/terrain';
import { overloadedPistes, overloadText } from '../skiers/load';
import { LABEL_PRIORITY, MAX_LABEL_DISTANCE } from './label-layout';
import { createHostedLabel, labelLayoutFor, LabelProjector, moveAnchor, placedLabels, setLabelText, type HostedLabel, type LabelLayout } from './label-host-render';
import './resort.css';

export { labelVisible } from './label-layout';

/** Label so hoch über dem Gelände der Pistenmitte (m): nur ein paar Gästehöhen (1,8 m) über dem Band, keine Anlage darunter. */
export const PISTE_LABEL_HEIGHT = 8;
const LABEL_HEIGHT = PISTE_LABEL_HEIGHT;

export class PisteOverloadLabels {
  private readonly root = document.createElement('div');
  private readonly labels = new Map<Id, HostedLabel>();
  private readonly projector = new LabelProjector();
  private readonly layout: LabelLayout;

  constructor(
    uiRoot: HTMLElement,
    private readonly terrain: Terrain,
  ) {
    this.root.className = 'resort-usage resort-overload';
    uiRoot.append(this.root);
    this.layout = labelLayoutFor(uiRoot);
  }

  update(state: Pick<GameState, 'pistes' | 'guests'>, camera: THREE.PerspectiveCamera, canvas: HTMLCanvasElement, frameSeconds: number): void {
    const changed = this.projector.refreshDue(frameSeconds) ? this.refresh(state) : false;
    if (!this.projector.needsPlacing(camera, canvas, changed)) return;
    for (const label of this.labels.values()) this.projector.place(label, camera, MAX_LABEL_DISTANCE);
    this.layout.submit(LAYOUT_SOURCE, placedLabels(this.labels));
  }

  dispose(): void {
    this.root.remove();
    this.labels.clear();
    this.layout.remove(LAYOUT_SOURCE);
  }

  /** Labels für überlastete Pisten anlegen, aktualisieren und entfernen. true, wenn sich etwas geändert hat. */
  private refresh(state: Pick<GameState, 'pistes' | 'guests'>): boolean {
    let changed = false;
    const alive = new Set<Id>();
    for (const { piste, name, load } of overloadedPistes(state.guests, state.pistes)) {
      alive.add(piste.id);
      const middle = pointAlongPolyline(piste.points, polylineLength(piste.points) / 2).point;
      const anchorY = this.terrain.heightAt(middle.x, middle.z) + LABEL_HEIGHT;
      let label = this.labels.get(piste.id);
      if (!label) {
        const node = document.createElement('div');
        node.className = 'resort-usage-label resort-overload-label';
        node.hidden = true;
        this.root.append(node);
        label = createHostedLabel(node, new THREE.Vector3(middle.x, anchorY, middle.z), LABEL_PRIORITY.overload);
        this.labels.set(piste.id, label);
        changed = true;
      }
      // Anker nachführen: eine geänderte oder durch Terraforming angehobene Piste zieht die Beschriftung mit.
      if (moveAnchor(label, middle.x, anchorY, middle.z)) changed = true;
      if (setLabelText(label, overloadText(name, load))) changed = true;
    }
    for (const [id, label] of this.labels) {
      if (alive.has(id)) continue;
      label.node.remove();
      this.labels.delete(id);
      changed = true;
    }
    return changed;
  }
}

/** Name dieser Quelle in der gemeinsamen Aufteilung. */
const LAYOUT_SOURCE = 'overload';
