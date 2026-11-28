// Live-Auslastung über jeder Talstation: kleines HTML-Label „tatsächlich / max P/h“, in die Szene projiziert.
// Text und Farbe werden nur alle LABEL_REFRESH_SECONDS neu gesetzt; die Lage nur, wenn sich die Kamera
// bewegt hat oder der Text neu ist (keine DOM-Arbeit in jedem Bild bei ruhender Kamera).
// Liest nur den Zustand; die Zählung rechnet usage.ts (Simulation, ohne Three.js).
// Überdecken sich Labels (große Entfernung), blendet die gemeinsame Aufteilung (label-layout.ts) die unwichtigeren aus.
import * as THREE from 'three';
import type { Id, Lift } from '../core/state';
import type { Terrain } from '../core/terrain';
import { LABEL_PRIORITY, LIFT_LEVEL_BONUS, MAX_LABEL_DISTANCE } from './label-layout';
import { createHostedLabel, labelLayoutFor, LabelProjector, moveAnchor, placedLabels, setLabelText, type HostedLabel, type LabelLayout } from './label-host-render';
import { boardingsPerHour, maxPerHour, usageLevel, usageText } from '../core/lift-usage';
import './resort.css';

/** Label so hoch über dem Gelände der Talstation (m). */
const LABEL_HEIGHT = 22;

export class UsageLabels {
  private readonly root = document.createElement('div');
  private readonly labels = new Map<Id, HostedLabel>();
  private readonly projector = new LabelProjector();
  private readonly layout: LabelLayout;

  constructor(
    uiRoot: HTMLElement,
    private readonly terrain: Terrain,
  ) {
    this.root.className = 'resort-usage';
    uiRoot.append(this.root);
    this.layout = labelLayoutFor(uiRoot);
  }

  update(lifts: readonly Lift[], time: number, camera: THREE.PerspectiveCamera, canvas: HTMLCanvasElement, frameSeconds: number): void {
    const textChanged = this.projector.refreshDue(frameSeconds) ? this.refresh(lifts, time) : false;
    if (!this.projector.needsPlacing(camera, canvas, textChanged)) return;
    for (const label of this.labels.values()) this.projector.place(label, camera, MAX_LABEL_DISTANCE);
    this.layout.submit(LAYOUT_SOURCE, placedLabels(this.labels));
  }

  dispose(): void {
    this.root.remove();
    this.labels.clear();
    this.layout.remove(LAYOUT_SOURCE);
  }

  /** Labels anlegen/entfernen und Text/Farbe setzen. true, wenn sich etwas geändert hat. */
  private refresh(lifts: readonly Lift[], time: number): boolean {
    let changed = false;
    const alive = new Set<Id>();
    for (const lift of lifts) {
      alive.add(lift.id);
      let label = this.labels.get(lift.id);
      if (!label) {
        const node = document.createElement('div');
        node.className = 'resort-usage-label';
        node.hidden = true;
        this.root.append(node);
        const { x, z } = lift.bottom;
        label = createHostedLabel(node, new THREE.Vector3(x, this.terrain.heightAt(x, z) + LABEL_HEIGHT, z), LABEL_PRIORITY.lift);
        this.labels.set(lift.id, label);
        changed = true;
      }
      // Anker nachführen (Terraforming ändert die Höhe unter der Talstation).
      if (moveAnchor(label, lift.bottom.x, this.terrain.heightAt(lift.bottom.x, lift.bottom.z) + LABEL_HEIGHT, lift.bottom.z)) changed = true;
      const max = maxPerHour(lift);
      const actual = boardingsPerHour(lift.usage, time);
      if (setLabelText(label, usageText(actual, max))) {
        const level = usageLevel(actual, max);
        label.node.dataset['level'] = level;
        label.priority = LABEL_PRIORITY.lift + LIFT_LEVEL_BONUS[level];
        changed = true;
      }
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
const LAYOUT_SOURCE = 'lift';
