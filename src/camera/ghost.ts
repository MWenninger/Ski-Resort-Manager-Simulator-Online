// Graue Vorschau von Hütte (je nach gewähltem Typ), Garage und Hotel am Mauszeiger (Darstellung, ohne Zustand): dasselbe Modell wie im Spiel, aber
// in einem durchscheinenden Grau (rötlich, wenn der Bau abgelehnt würde), gedreht wie später gesetzt.
import * as THREE from 'three';
import { HOTEL_START_BEDS } from '../core/hotel';
import { DEFAULT_HUT_TYPE } from '../core/huts';
import type { Garage, Hotel, Hut, HutType } from '../core/state';
import type { Terrain } from '../core/terrain';
import { createGarageResources, createGarageVisual, type GarageResources, type GarageVisual } from '../resort/garage-render';
import { createHotelResources, createHotelVisual, type HotelResources, type HotelVisual } from '../resort/hotel-render';
import { createHutResources, createHutVisual, type HutResources, type HutVisual } from '../resort/hut-render';
import type { ToolPreview } from './tool-preview';

const GHOST_GRAY = 0xb9bec5;
const GHOST_RED = 0xd98a8a;

interface Ghost {
  readonly group: THREE.Group;
  dispose(): void;
}

export class BuildGhost {
  private readonly material = new THREE.MeshLambertMaterial({ color: GHOST_GRAY, transparent: true, opacity: 0.5, depthWrite: false });
  /** Hütten-Vorschau je Typ, beim ersten Bedarf gebaut; sichtbar ist nur der gewählte Typ. */
  private readonly huts = new Map<HutType, Ghost>();
  private hutResources: HutResources | null = null;
  private garage: (Ghost & { resources: GarageResources }) | null = null;
  private hotel: (Ghost & { resources: HotelResources }) | null = null;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly terrain: Terrain,
  ) {}

  /** Pro Bild: Vorschau nur beim Hütten-, Garagen- und Hotel-Werkzeug mit Maus über dem Gelände; `hutType` ist der gewählte Hüttentyp. */
  update(preview: ToolPreview | null, hutType: HutType = DEFAULT_HUT_TYPE): void {
    const tool = preview?.tool === 'hut' || preview?.tool === 'garage' || preview?.tool === 'hotel' ? preview.tool : null;
    const at = tool && preview?.hover ? preview.hover : null;
    for (const [type, ghost] of this.huts) if (type !== hutType) ghost.group.visible = false;
    this.show(this.hutGhost(hutType, tool === 'hut' && at !== null), tool === 'hut' ? at : null, preview);
    this.show(this.garageGhost(tool === 'garage' && at !== null), tool === 'garage' ? at : null, preview);
    this.show(this.hotelGhost(tool === 'hotel' && at !== null), tool === 'hotel' ? at : null, preview);
  }

  private show(ghost: Ghost | null, at: { x: number; z: number } | null, preview: ToolPreview | null): void {
    if (!ghost) return;
    ghost.group.visible = at !== null;
    if (!at || !preview) return;
    ghost.group.position.set(at.x, this.terrain.heightAt(at.x, at.z), at.z);
    ghost.group.rotation.y = preview.rotation;
    this.material.color.setHex(preview.status === 'invalid' ? GHOST_RED : GHOST_GRAY);
  }

  private grayOut(group: THREE.Group): void {
    group.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.material = this.material;
        object.renderOrder = 5;
      }
    });
  }

  private hutGhost(type: HutType, needed: boolean): Ghost | null {
    let ghost = this.huts.get(type) ?? null;
    if (!ghost && needed) {
      const resources = (this.hutResources ??= createHutResources());
      const fake: Hut = { id: 'ghost', type, level: 1, position: { x: 0, z: 0 }, builtAt: 0 };
      const visual: HutVisual = createHutVisual(fake, this.terrain, resources);
      this.grayOut(visual.group);
      this.scene.add(visual.group);
      ghost = { group: visual.group, dispose: () => visual.dispose() };
      this.huts.set(type, ghost);
    }
    return ghost;
  }

  private garageGhost(needed: boolean): Ghost | null {
    if (!this.garage && needed) {
      const resources = createGarageResources();
      const fake: Garage = { id: 'ghost', name: 'Garage', position: { x: 0, z: 0 }, cats: 0, builtAt: 0 };
      const visual: GarageVisual = createGarageVisual(fake, this.terrain, resources);
      visual.update(fake);
      this.grayOut(visual.group);
      this.scene.add(visual.group);
      this.garage = {
        group: visual.group,
        resources,
        dispose: () => {
          visual.dispose();
          resources.dispose();
        },
      };
    }
    return this.garage;
  }

  private hotelGhost(needed: boolean): Ghost | null {
    if (!this.hotel && needed) {
      const resources = createHotelResources();
      const fake: Hotel = { id: 'ghost', name: 'Hotel', position: { x: 0, z: 0 }, beds: HOTEL_START_BEDS, builtAt: 0 };
      const visual: HotelVisual = createHotelVisual(fake, this.terrain, resources);
      this.grayOut(visual.group);
      this.scene.add(visual.group);
      this.hotel = {
        group: visual.group,
        resources,
        dispose: () => {
          visual.dispose();
          resources.dispose();
        },
      };
    }
    return this.hotel;
  }

  dispose(): void {
    this.hotel?.dispose();
    this.hotel = null;
    for (const ghost of this.huts.values()) ghost.dispose();
    this.huts.clear();
    this.hutResources?.dispose();
    this.hutResources = null;
    this.garage?.dispose();
    this.garage = null;
    this.material.dispose();
  }
}
