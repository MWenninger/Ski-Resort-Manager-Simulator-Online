// Rückmeldung der Bau-Werkzeuge (aus camera/index.ts herausgelöst): Toasts nach dem Bau aus den Ereignissen
// (Tabelle in toast-text.ts), Toast zu einem Werkzeug-Ergebnis und die Anzeige des Garagen-Arbeitsbereichs.
import * as THREE from 'three';
import type { ToolState } from '../app/view';
import { GARAGE_CAPACITY, garageRadius } from '../core/garage';
import type { Game } from '../core/game';
import { GarageRangeView, pistesInRange, rangeRing } from './garage-range';
import type { ToastKind } from './overlay';
import { BUILD_TOAST_EVENTS, BUILD_TOAST_TEXTS, demolishedToastText, type BuildToastEvent } from './toast-text';
import type { ToolOutcome } from './tool-controller';
import type { ToolPreview } from './tool-preview';

/** Eine Meldung: Text und Art. */
export interface ToastMessage {
  readonly text: string;
  readonly kind: ToastKind;
}

/** Meldung zu einem Werkzeug-Ergebnis (Abriss, Ablehnung); null = keine. Gebaut-Meldungen kommen aus den Ereignissen. */
export function outcomeToast(outcome: ToolOutcome): ToastMessage | null {
  switch (outcome.kind) {
    case 'demolished':
      return { text: demolishedToastText(outcome.target.name, outcome.refund), kind: 'ok' };
    case 'rejected':
      return { text: outcome.reason, kind: 'error' };
    default:
      return null;
  }
}

/**
 * Meldung „Gebaut: <Name> (−<Preis>)“ für jedes Bau-Ereignis der Tabelle anzeigen; der Zustand
 * ist beim Ereignis schon fortgeschrieben. Die Rückgabe meldet alle Zuhörer ab.
 */
export function bindBuildToasts(game: Pick<Game, 'events' | 'state'>, show: (text: string, kind: ToastKind) => void): () => void {
  const subscribe = <K extends BuildToastEvent>(type: K): (() => void) =>
    game.events.on(type, (event) => show(BUILD_TOAST_TEXTS[type](game.state, event), 'ok'));
  const offs = BUILD_TOAST_EVENTS.map((type) => subscribe(type));
  return () => {
    for (const off of offs) off();
  };
}

/** Kontext für den Garagen-Arbeitsbereich. */
export interface GarageRangeContext {
  readonly scene: THREE.Scene;
  readonly renderer: THREE.WebGLRenderer;
  readonly game: Pick<Game, 'state'>;
  readonly terrain: ConstructorParameters<typeof GarageRangeView>[1];
  readonly tools: Pick<ToolState, 'selection'>;
}

/**
 * Arbeitsbereich der Garage zeigen: ist eine Garage im Info-Fenster gewählt, ihr Radius als Kreis und ihre Pisten als
 * Linien; mit dem Garagen-Werkzeug die Pisten im Bereich der geplanten Garage mit voller Besetzung (den Kreis zeichnet
 * dort schon die Vorschau des Werkzeugs).
 */
export class GarageRangeFeedback {
  private readonly view: GarageRangeView;
  private readonly size = new THREE.Vector2();

  constructor(private readonly ctx: GarageRangeContext) {
    this.view = new GarageRangeView(ctx.scene, ctx.terrain);
  }

  update(current: ToolPreview | null): void {
    const { ctx } = this;
    ctx.renderer.getSize(this.size);
    this.view.setResolution(this.size.x, this.size.y);
    const { state } = ctx.game;
    if (current?.tool === 'garage') {
      const planned = current.hover ? { position: current.hover, cats: GARAGE_CAPACITY } : null;
      this.view.show(planned ? { ring: [], pistes: pistesInRange(state.pistes, planned).map((p) => p.points) } : null);
      return;
    }
    const selection = ctx.tools.selection;
    const selected = selection?.kind === 'garage' ? state.garages.find((g) => g.id === selection.id) : undefined;
    this.view.show(selected ? { ring: rangeRing(selected, garageRadius(selected.cats)), pistes: pistesInRange(state.pistes, selected).map((p) => p.points) } : null);
  }

  dispose(): void {
    this.view.dispose();
  }
}
