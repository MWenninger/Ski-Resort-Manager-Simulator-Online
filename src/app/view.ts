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
export type ToolId = 'none' | 'lift' | 'piste' | 'edit' | 'hut' | 'garage' | 'hotel' | 'terraform' | 'land' | 'info' | 'demolish' | 'drive';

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
  private locked = false;
  private readonly listeners = new Set<(on: boolean) => void>();

  get active(): boolean {
    return this.on;
  }

  /** Gesperrt (Fahrmodus): der Modus geht sofort aus und lässt sich nicht einschalten, bis die Sperre fällt. */
  setLocked(locked: boolean): void {
    this.locked = locked;
    if (locked) this.set(false);
  }

  set(on: boolean): void {
    if (on && this.locked) return;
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

/** Startpunkt des Fahrmodus: Position, Blickrichtung (Winkel in der x-z-Ebene, 0 = +x, π/2 = +z). */
export interface DriveStart {
  readonly x: number;
  readonly z: number;
  readonly heading: number;
}

/** Untergrund des Fahrers (für Ton und Staub). */
export type DriveSurface = 'piste' | 'powder' | 'rock' | 'air' | 'lift';

/** Messwerte des Fahrers, die die Fahr-Ansicht je Bild setzt und Ton und Anzeigen lesen (nur Darstellung). */
export interface DriveTelemetry {
  /** Tempo in m/s. */
  readonly speed: number;
  readonly grounded: boolean;
  readonly braking: boolean;
  readonly surface: DriveSurface;
  /** Position des Fahrers (null = nicht im Fahrmodus): die Gelände-Ansicht richtet das feine Netz danach aus. */
  readonly x: number | null;
  readonly z: number | null;
  /** Sitzplatz des Fahrers im Sessel (nur während Warten/Einsteigen/Mitfahren im Sessel), sonst fehlend/null: die Gäste-Ansicht lässt ihn aus. */
  readonly seat?: DriveSeat | null;
}

/** Belegter Sitz: Lift, Fahrzeug (Nummer wie in `carrierPosition`) und Platz im Fahrzeug (0 = links, wie `emitRiders`). */
export interface DriveSeat {
  readonly liftId: string;
  readonly carrier: number;
  readonly seat: number;
}

export const DRIVE_TELEMETRY_IDLE: DriveTelemetry = { speed: 0, grounded: true, braking: false, surface: 'piste', x: null, z: null };

/** Kleine Meldung im Fahr-HUD (nur Text; Stufen wie bei den HUD-Warnungen: warn = Hinweis, bad = dringend). */
export interface DriveNotice {
  readonly text: string;
  readonly level: 'warn' | 'bad';
}

/**
 * Weitwinkel-Linse der Ich-Sicht (Panini, `render/lens-model.ts`): die Fahr-Ansicht setzt sie je Bild, die Sitzung reicht sie
 * an den Bildweg weiter. `horizontalDeg` = waagerechtes Sichtfeld, mit dem die Szene gerade gezeichnet wird; `strength` = d.
 */
export interface DriveLens {
  readonly horizontalDeg: number;
  readonly strength: number;
}

/** Zeitraffer der ganzen Welt beim Liftfahren (Fahrmodus); sonst 1 (Echtzeit). */
export const DRIVE_BOOST_FAST = 20;

/**
 * Fahrmodus: der Spieler fährt selbst Ski. Reine Darstellung, nicht Teil des Spielstands.
 * Solange er aktiv ist, läuft die Welt in Echtzeit (die Sitzung rechnet mit `boost` statt `state.speed`), die Kamera- und
 * Werkzeug-Eingabe schweigt. Die Sitzung stellt Zeit und Anzeigeuhr danach, die Fahr-Ansicht (`src/rider/`) setzt und liest ihn.
 */
/** Rechteck in Weltkoordinaten (m), in dem sich die gezeichnete Bodenfläche geändert hat. */
export interface GroundRegion {
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
}

export class DriveMode {
  private on = false;
  private startPoint: DriveStart | null = null;
  private isPaused = false;
  private boostFactor = 1;
  private data: DriveTelemetry = DRIVE_TELEMETRY_IDLE;
  private groundFn: ((x: number, z: number) => number) | null = null;
  private noticeList: readonly DriveNotice[] = [];
  private lensValue: DriveLens | null = null;
  private eyes = false;
  private readonly listeners = new Set<(active: boolean) => void>();
  private readonly groundListeners = new Set<(regions: readonly GroundRegion[]) => void>();

  get active(): boolean {
    return this.on;
  }

  /** Startpunkt des laufenden Fahrmodus (null = die Ansicht wählt selbst, z. B. die nächste Talstation). */
  get start(): DriveStart | null {
    return this.startPoint;
  }

  /** Pause im Fahrmodus (Leertaste): Welt und Fahrer stehen, unabhängig vom Spieltempo. */
  get paused(): boolean {
    return this.isPaused;
  }

  /** Zeitfaktor der Welt im Fahrmodus: 1 = Echtzeit, `DRIVE_BOOST_FAST` = Zeitraffer im Lift. */
  get boost(): number {
    return this.boostFactor;
  }

  enter(start: DriveStart | null = null): void {
    this.startPoint = start;
    this.isPaused = false;
    this.boostFactor = 1;
    if (this.on) {
      this.notify();
      return;
    }
    this.on = true;
    this.notify();
  }

  exit(): void {
    if (!this.on) return;
    this.on = false;
    this.startPoint = null;
    this.isPaused = false;
    this.boostFactor = 1;
    this.data = DRIVE_TELEMETRY_IDLE;
    this.noticeList = [];
    this.lensValue = null;
    this.eyes = false;
    this.notify();
  }

  /** Linse der Ich-Sicht (null = keine, rechtwinklig wie sonst); gilt nur, solange der Fahrmodus läuft. */
  get lens(): DriveLens | null {
    return this.on ? this.lensValue : null;
  }

  setLens(lens: DriveLens | null): void {
    this.lensValue = lens;
  }

  /**
   * Schaut man gerade durch die Augen des Fahrers (Ich-Sicht, nicht im Sturz)? Dann zeichnen Gäste und Liftfahrzeuge in echter Größe
   * (keine optische Vergrößerung der Strategieansicht, `render/scale-by-distance.ts`) und ferne Gäste als kleinere Punkte.
   */
  get eyeView(): boolean {
    return this.on && this.eyes;
  }

  setEyeView(on: boolean): void {
    this.eyes = on;
  }

  togglePause(): void {
    this.isPaused = !this.isPaused;
  }

  setBoost(boost: number): void {
    this.boostFactor = boost;
  }

  /** Messwerte des Fahrers (setzt die Fahr-Ansicht je Bild; außerhalb des Fahrmodus Ruhewerte). */
  get telemetry(): DriveTelemetry {
    return this.data;
  }

  setTelemetry(telemetry: DriveTelemetry): void {
    this.data = telemetry;
  }

  /**
   * Höhe der gerade GEZEICHNETEN Bodenfläche (feines 10-m-Netz um den Fahrer, sonst das 20-m-Netz). Die Gelände-Ansicht setzt sie,
   * die Fahrphysik fährt darauf, damit Zeichnung und Physik gemeinsam wechseln. Null = nicht gesetzt.
   */
  get groundHeight(): ((x: number, z: number) => number) | null {
    return this.groundFn;
  }

  setGroundHeight(fn: ((x: number, z: number) => number) | null): void {
    this.groundFn = fn;
  }

  /**
   * Die gezeichnete Bodenfläche hat sich in den Rechtecken geändert (Fein-Bereich gewechselt). Die Gelände-Ansicht meldet es
   * synchron beim Umschalten der Kacheln; Auflagen auf dem Boden (Pistenband, Gäste) setzen dort ihre Höhen neu.
   */
  groundChanged(regions: readonly GroundRegion[]): void {
    for (const listener of [...this.groundListeners]) listener(regions);
  }

  /** Hört auf `groundChanged`; Rückgabe meldet ab. */
  onGroundChange(listener: (regions: readonly GroundRegion[]) => void): () => void {
    this.groundListeners.add(listener);
    return () => this.groundListeners.delete(listener);
  }

  /** Warnungen fürs Fahr-HUD (setzt die Sitzung im Takt, weil `ui/` von `rider/` nicht importiert werden darf; nach dem Ausstieg leer). */
  get notices(): readonly DriveNotice[] {
    return this.noticeList;
  }

  setNotices(notices: readonly DriveNotice[]): void {
    this.noticeList = notices;
  }

  /** Rückgabe meldet den Zuhörer wieder ab; er hört auf Ein- und Ausstieg (auch auf einen neuen Startpunkt). */
  onChange(listener: (active: boolean) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener(this.on);
  }
}

/** Ziel-Gestell der Bau-Kamera (gleiche Felder wie `RigState` in `src/camera/rig.ts`; der Vertrag darf `camera/` nicht importieren). */
export interface CameraGoal {
  /** Zielpunkt waagerecht (die Höhe ergibt sich aus dem Gelände). */
  readonly x: number;
  readonly z: number;
  /** Abstand Kamera–Ziel in Metern. */
  readonly distance: number;
  /** Drehung um die Hochachse in Radiant (0 = Blick von +z nach −z). */
  readonly yaw: number;
  /** Zusatzneigung auf die vom Zoom abhängige Grundneigung in Radiant. */
  readonly pitchBias: number;
}

/**
 * Entwicklungs-Schnittstelle zur Bau-Kamera (nur Entwicklungsserver): die Kamera meldet beim Aufbau
 * eine Funktion an, die das Gestell sofort (ohne Gleiten) auf `goal` setzt; die Shell (`app/dev-hooks.ts`) ruft sie über `jump`.
 * Im Produktions-Build meldet sich niemand an, `jump` ist dann wirkungslos. Reine Darstellung, nicht Teil des Spielstands.
 */
export class CameraJump {
  private handler: ((goal: CameraGoal) => void) | null = null;

  /** Rückgabe meldet den Handler wieder ab. */
  register(handler: (goal: CameraGoal) => void): () => void {
    this.handler = handler;
    return () => {
      if (this.handler === handler) this.handler = null;
    };
  }

  /** Setzt die Kamera auf `goal`; false, wenn keine Kamera angemeldet ist. */
  jump(goal: CameraGoal): boolean {
    if (!this.handler) return false;
    this.handler(goal);
    return true;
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
  /** Fahrmodus (selbst Ski fahren): Zustand, Startpunkt, Pause und Zeitfaktor; die Sitzung stellt die Zeit danach. */
  readonly drive: DriveMode;
  /** Entwicklungs-Schnittstelle: Bau-Kamera sofort auf ein Gestell setzen (nur Entwicklungsserver). */
  readonly cameraJump: CameraJump;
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
