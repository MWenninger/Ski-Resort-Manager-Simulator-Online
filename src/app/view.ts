// Vertrag für Darstellung und Oberfläche. Jedes Darstellungs-Modul ist eine
// ViewFactory: Sie bekommt den ViewContext und gibt ein ViewModule zurück,
// das pro Bild update() bekommt und am Ende der Sitzung dispose().
// Darstellungs-Module lesen game.state, schreiben aber nie hinein; Änderungen
// nur über game.execute(command).
import type * as THREE from 'three';
import type { Game } from '../core/game';
import { DEFAULT_HUT_TYPE } from '../core/huts';
import { DEFAULT_PISTE_WIDTH, TERRAFORM_DEFAULT_RADIUS, TERRAFORM_MAX_RADIUS, TERRAFORM_MIN_RADIUS } from '../core/tool-defaults';
import type { HutType, LiftType } from '../core/state';
import type { Terrain } from '../core/terrain';
import type { DisplayClock } from './display-clock';

/** Bau-Werkzeuge. Die Werkzeugleiste (src/ui/) wählt, die Bau-Werkzeuge (src/camera/) führen aus. */
export type ToolId = 'none' | 'lift' | 'piste' | 'edit' | 'hut' | 'garage' | 'hotel' | 'terraform' | 'land' | 'info' | 'demolish';

/**
 * Kürzel für die Werkzeuge (event.code). Nur die vier Werkzeuge der unteren Leiste haben eine Taste; alle übrigen (Hütte, Garage, Gelände, Abreißen und künftige) liegen im Bau-Menü rechts oben.
 */
export const TOOL_KEYS: Readonly<Record<string, ToolId>> = {
  KeyL: 'lift',
  KeyP: 'piste',
  KeyB: 'edit',
  KeyI: 'info',
};

/** Gewählte Anlage für das Info-Fenster (Werkzeug „Info“). */
export interface InfoSelection {
  readonly kind: 'lift' | 'piste' | 'hut' | 'garage' | 'hotel' | 'parking';
  readonly id: string;
}

/** Direkt baubare Lifttypen (inzwischen alle; der Alias bleibt für die Werkzeug-Optionen). */
export type BuildableLiftType = LiftType;

/** Einstellungen des Lift-Werkzeugs; das Auswahlfenster (src/ui/) setzt sie, src/camera/ liest sie. */
export interface LiftToolOptions {
  readonly type: BuildableLiftType;
  /** Nur bei Gondel: Klickfolge Tal → Mitte → Berg statt Tal → Berg. */
  readonly middle: boolean;
}

/** Einstellungen des Hütten-Werkzeugs; das Auswahlfenster (src/ui/hut-picker.ts) setzt sie, src/camera/ liest sie. */
export interface HutToolOptions {
  readonly type: HutType;
}

/** Einstellungen des Pisten-Werkzeugs (und beim Bearbeiten die neue Breite); das Bau-Fenster (src/ui/) setzt sie. */
export interface PisteToolOptions {
  /** Gewählte Breite in Metern (siehe PISTE_WIDTHS in src/resort/rules.ts). */
  readonly width: number;
  /** Zeichenmodus: einzelne Punkte klicken oder mit gedrückter Maustaste freihand ziehen. */
  readonly drawMode: PisteDrawMode;
  /** Automatisch an Lifte und Pisten andocken (Standard: an). */
  readonly snap: boolean;
}

/** Wie das Pisten-Werkzeug zeichnet. */
export type PisteDrawMode = 'click' | 'freehand';

/** Wie das Gelände-Werkzeug formt. */
export type TerraformToolMode = 'level' | 'raise' | 'lower';

/** Einstellungen des Gelände-Werkzeugs; das Fenster (src/ui/terraform-picker.ts) setzt sie. */
export interface TerraformToolOptions {
  readonly mode: TerraformToolMode;
  /** Pinselradius in Metern (20 bis 80). */
  readonly radius: number;
  /** Einebnen: Zielhöhe = Höhe am Strichanfang (sonst am Strichende). */
  readonly startHeight: boolean;
}

export class ToolState {
  private current: ToolId = 'none';
  private readonly listeners = new Set<(tool: ToolId) => void>();
  private lift: LiftToolOptions = { type: 'chair4', middle: false };
  private readonly liftListeners = new Set<(options: LiftToolOptions) => void>();
  private hut: HutToolOptions = { type: DEFAULT_HUT_TYPE };
  private readonly hutListeners = new Set<(options: HutToolOptions) => void>();
  private piste: PisteToolOptions = { width: DEFAULT_PISTE_WIDTH, drawMode: 'click', snap: true };
  private readonly pisteListeners = new Set<(options: PisteToolOptions) => void>();
  private terraform: TerraformToolOptions = { mode: 'level', radius: TERRAFORM_DEFAULT_RADIUS, startHeight: true };
  private readonly terraformListeners = new Set<(options: TerraformToolOptions) => void>();
  private selected: InfoSelection | null = null;
  private readonly selectListeners = new Set<(selection: InfoSelection | null) => void>();

  get selection(): InfoSelection | null {
    return this.selected;
  }

  /** Anlage fürs Info-Fenster wählen (null = nichts gewählt). */
  select(selection: InfoSelection | null): void {
    if (selection?.id === this.selected?.id && selection?.kind === this.selected?.kind) return;
    this.selected = selection;
    for (const listener of [...this.selectListeners]) listener(selection);
  }

  /** Rückgabe meldet den Zuhörer wieder ab. */
  onSelect(listener: (selection: InfoSelection | null) => void): () => void {
    this.selectListeners.add(listener);
    return () => this.selectListeners.delete(listener);
  }

  get liftOptions(): LiftToolOptions {
    return this.lift;
  }

  /** Lift-Einstellungen ändern (nur die genannten Felder). Mittelstation gibt es nur bei der Gondel. */
  setLiftOptions(change: Partial<LiftToolOptions>): void {
    const type = change.type ?? this.lift.type;
    const middle = type === 'gondola' && (change.middle ?? this.lift.middle);
    if (type === this.lift.type && middle === this.lift.middle) return;
    this.lift = { type, middle };
    for (const listener of [...this.liftListeners]) listener(this.lift);
  }

  /** Rückgabe meldet den Zuhörer wieder ab. */
  onLiftOptionsChange(listener: (options: LiftToolOptions) => void): () => void {
    this.liftListeners.add(listener);
    return () => this.liftListeners.delete(listener);
  }

  get hutOptions(): HutToolOptions {
    return this.hut;
  }

  /** Hüttentyp ändern. */
  setHutOptions(change: Partial<HutToolOptions>): void {
    const type = change.type ?? this.hut.type;
    if (type === this.hut.type) return;
    this.hut = { type };
    for (const listener of [...this.hutListeners]) listener(this.hut);
  }

  /** Rückgabe meldet den Zuhörer wieder ab. */
  onHutOptionsChange(listener: (options: HutToolOptions) => void): () => void {
    this.hutListeners.add(listener);
    return () => this.hutListeners.delete(listener);
  }

  get pisteOptions(): PisteToolOptions {
    return this.piste;
  }

  /** Piste-Einstellungen ändern (nur die genannten Felder). */
  setPisteOptions(change: Partial<PisteToolOptions>): void {
    const width = change.width ?? this.piste.width;
    const drawMode = change.drawMode ?? this.piste.drawMode;
    const snap = change.snap ?? this.piste.snap;
    if (width === this.piste.width && drawMode === this.piste.drawMode && snap === this.piste.snap) return;
    this.piste = { width, drawMode, snap };
    for (const listener of [...this.pisteListeners]) listener(this.piste);
  }

  /** Rückgabe meldet den Zuhörer wieder ab. */
  onPisteOptionsChange(listener: (options: PisteToolOptions) => void): () => void {
    this.pisteListeners.add(listener);
    return () => this.pisteListeners.delete(listener);
  }

  get terraformOptions(): TerraformToolOptions {
    return this.terraform;
  }

  /** Gelände-Einstellungen ändern (nur die genannten Felder); der Radius wird auf 20 bis 80 m begrenzt. */
  setTerraformOptions(change: Partial<TerraformToolOptions>): void {
    const mode = change.mode ?? this.terraform.mode;
    const radius = Math.min(TERRAFORM_MAX_RADIUS, Math.max(TERRAFORM_MIN_RADIUS, Math.round(change.radius ?? this.terraform.radius)));
    const startHeight = change.startHeight ?? this.terraform.startHeight;
    if (mode === this.terraform.mode && radius === this.terraform.radius && startHeight === this.terraform.startHeight) return;
    this.terraform = { mode, radius, startHeight };
    for (const listener of [...this.terraformListeners]) listener(this.terraform);
  }

  /** Rückgabe meldet den Zuhörer wieder ab. */
  onTerraformOptionsChange(listener: (options: TerraformToolOptions) => void): () => void {
    this.terraformListeners.add(listener);
    return () => this.terraformListeners.delete(listener);
  }

  get active(): ToolId {
    return this.current;
  }

  set(tool: ToolId): void {
    if (tool === this.current) return;
    this.current = tool;
    if (tool !== 'info') this.select(null);
    for (const listener of [...this.listeners]) listener(tool);
  }

  /** Rückgabe meldet den Zuhörer wieder ab. */
  onChange(listener: (tool: ToolId) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

/**
 * Schalter „Höhenprofil“ (Taste H, Knopf oben rechts): Boden als Karte mit Höhenlinien und Steilheitsfarben, Bäume aus.
 * Reine Darstellung, nicht Teil des Spielstands. Die Darstellung des Geländes hört mit `onChange`, Taste, Knopf und Legende setzen ihn.
 */
export class ProfileMode {
  private on = false;
  private readonly listeners = new Set<(on: boolean) => void>();

  get active(): boolean {
    return this.on;
  }

  set(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    for (const listener of [...this.listeners]) listener(on);
  }

  toggle(): void {
    this.set(!this.on);
  }

  /** Rückgabe meldet den Zuhörer wieder ab. */
  onChange(listener: (on: boolean) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

/** Rückfrage vor einer nicht umkehrbaren Handlung; die Sitzung zeigt sie als modalen Dialog (Escape und „Abbrechen“ = nein). */
export interface ConfirmRequest {
  readonly title: string;
  readonly text: string;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  /** Rote Bestätigung (Abreißen); dann ist „Abbrechen“ vorbelegt, damit Enter nichts Gefährliches tut. */
  readonly danger: boolean;
}

export interface ViewContext {
  readonly scene: THREE.Scene;
  /** Eine Kamera pro Sitzung; gesteuert von src/camera/. */
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  /** Zeichenfläche; Maus-Ereignisse für Kamera und Werkzeuge hier abgreifen. */
  readonly canvas: HTMLCanvasElement;
  /** Container für die Oberfläche dieser Sitzung (über dem Bild, wird am Ende geleert). */
  readonly uiRoot: HTMLElement;
  /** Ist ein modales Fenster offen (Dialog, Hilfe, Einstellungen)? Die Kamera lässt dann die Tastatur in Ruhe. */
  readonly modalOpen: () => boolean;
  /** Öffnet die Rückfrage und liefert true nur bei Bestätigung (Bau-Werkzeuge: Abreißen teurer Anlagen, Landkauf). */
  readonly confirm: (request: ConfirmRequest) => Promise<boolean>;
  readonly game: Game;
  readonly terrain: Terrain;
  readonly tools: ToolState;
  /** Höhenprofil-Modus an/aus (Taste H). */
  readonly profile: ProfileMode;
  /**
   * Anzeigeuhr für rein darstellende Bewegung (Sessel, Figuren), entkoppelt vom Spieltempo.
   * Die Sitzung stellt sie einmal pro Bild weiter, die Darstellungs-Module lesen nur `display.time`.
   */
  readonly display: DisplayClock;
}

export interface ViewModule {
  readonly name: string;
  /** Einmal pro Bild. frameSeconds: echte Sekunden seit dem letzten Bild. */
  update(frameSeconds: number): void;
  /** Alles entfernen: Objekte aus der Szene, Geometrien/Materialien freigeben, DOM und Zuhörer abbauen. */
  dispose(): void;
}

export type ViewFactory = (ctx: ViewContext) => ViewModule;
