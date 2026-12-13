// Zustandsmaschine der Bau-Werkzeuge (Lift, Piste, Gelände, Gebäude, Land, Abreißen, Fahren): reine Logik ohne three und DOM.
// Sie bekommt Geländepunkte (Klick, Mausposition) und erzeugt Kommandos. Sie schreibt nie selbst in den Spielzustand,
// sondern nur über host.execute(command). Die Vorschau berechnet tool-preview.ts (Aufteilung von tool-machine.ts).
import type { Command } from '../core/commands';
import { blockAtPoint, blockId } from '../core/land';
import { simplifyStroke } from '../core/polyline';
import type { HutType, Id, Vec2 } from '../core/state';
import type { ConfirmRequest, HutToolOptions, LiftToolOptions, PisteToolOptions, TerraformToolOptions, ToolId } from '../app/view';
import { TERRAFORM_DEFAULT_RADIUS } from '../core/tool-defaults';
import { DEFAULT_HUT_TYPE } from '../core/huts';
import { PISTE_MIN_LENGTH, PISTE_WIDTH } from '../resort/rules';
import { demolishConfirmRequest, demolishNeedsConfirm, landConfirmRequest } from './confirm';
import { findDemolishTarget, type DemolishTarget } from './picking';
import {
  buildPreview,
  findPiste,
  grabRadiusAt,
  isFreehand,
  liftCommand,
  MIN_PISTE_POINTS,
  nearestEditPoint,
  pickRadiusAt,
  pisteCommand,
  STROKE_MAX_POINTS,
  STROKE_MIN_SPACING,
  STROKE_TOLERANCE,
  terraformCommand,
  wantsMiddle,
  type ToolHost,
  type ToolPreview,
} from './tool-preview';

export type ToolOutcome =
  | { kind: 'none' }
  /** Punkt gesetzt, es geht weiter */
  | { kind: 'progress' }
  | { kind: 'built'; command: Command; id?: Id; cost: number }
  | { kind: 'demolished'; command: Command; target: DemolishTarget; refund: number }
  /** Info-Werkzeug: Anlage unter dem Klick (kind/id) oder null, wenn dort nichts steht */
  | { kind: 'selected'; target: DemolishTarget | null }
  | { kind: 'rejected'; reason: string }
  /** Werkzeug „Fahren“: Startpunkt im Gelände gewählt (die Kamera startet den Fahrmodus). */
  | { kind: 'drive'; x: number; z: number }
  /** Rückfrage nötig (nur mit `setConfirmations(true)`): nach „Ja“ führt `confirmed` das Kommando aus. */
  | { kind: 'confirm'; request: ConfirmRequest; command: Command; target?: DemolishTarget };

/** Punkte der Piste beim Abschließen: gesetzte Punkte plus Mauszeiger, sofern er mehr als 0,5 m vom letzten abweicht. */
export function pisteFinishPoints(placed: readonly Vec2[], hover: Vec2 | null): Vec2[] {
  const points = placed.map((p) => ({ x: p.x, z: p.z }));
  const last = points[points.length - 1];
  if (hover && last && Math.hypot(hover.x - last.x, hover.z - last.z) > 0.5) points.push({ x: hover.x, z: hover.z });
  return points;
}

export class ToolController {
  private current: ToolId = 'none';
  private placed: Vec2[] = [];
  private hoverPoint: Vec2 | null = null;
  private lift: LiftToolOptions = { type: 'chair4', middle: false };
  private hutType: HutType = DEFAULT_HUT_TYPE;
  private pisteOpts: PisteToolOptions = { width: PISTE_WIDTH, drawMode: 'click', snap: true };
  private terraformOpts: TerraformToolOptions = { mode: 'level', radius: TERRAFORM_DEFAULT_RADIUS, startHeight: true };
  /** Freihand-Modus: Mausspur (Geländepunkte) des laufenden Strichs; null = kein Strich in Arbeit. */
  private stroke: Vec2[] | null = null;
  /** Bearbeiten: gewählte Piste, ihre Arbeitskopie, der gegriffene Punkt und die gewünschte Breite. */
  private editId: Id | null = null;
  private editPoints: Vec2[] = [];
  private grab: number | null = null;
  private editWidth: number = PISTE_WIDTH;
  /** Drehung der Hütte bzw. Garage vor dem Setzen (Bogenmaß), bleibt zwischen den Gebäuden erhalten. */
  private rotation = 0;

  /** Mit Rückfragen vor teurem Abriss und Landkauf (die Kamera schaltet es ein; die reine Maschine ohne bleibt direkt). */
  private confirmations = false;

  constructor(private readonly host: ToolHost) {}

  setConfirmations(on: boolean): void {
    this.confirmations = on;
  }

  /** Nach der Bestätigung: das zurückgestellte Kommando ausführen. */
  confirmed(outcome: Extract<ToolOutcome, { kind: 'confirm' }>): ToolOutcome {
    return this.run(outcome.command, outcome.target);
  }

  get liftOptions(): LiftToolOptions {
    return this.lift;
  }

  /** Lifttyp und Mittelstation (aus dem Auswahlfenster). Eine angefangene Eingabe behält nur die Talstation. */
  setLiftOptions(options: LiftToolOptions): void {
    if (options.type === this.lift.type && options.middle === this.lift.middle) return;
    this.lift = { type: options.type, middle: options.type === 'gondola' && options.middle };
    if (this.current === 'lift') this.placed = this.placed.slice(0, 1);
  }

  get hutOptions(): HutToolOptions {
    return { type: this.hutType };
  }

  /** Hüttentyp (aus dem Auswahlfenster). */
  setHutOptions(options: HutToolOptions): void {
    this.hutType = options.type;
  }

  get pisteOptions(): PisteToolOptions {
    return this.pisteOpts;
  }

  /** Breite (aus dem Bau-Fenster). Beim Bearbeiten gilt die Breite für die gewählte Piste. */
  setPisteOptions(options: Partial<PisteToolOptions>): void {
    const drawMode = options.drawMode ?? this.pisteOpts.drawMode;
    const width = options.width ?? this.pisteOpts.width;
    // Beim Umschalten des Zeichenmodus eine angefangene Piste verwerfen (Klickpunkte bzw. Strich).
    if (drawMode !== this.pisteOpts.drawMode && this.current === 'piste') {
      this.placed = [];
      this.stroke = null;
    }
    this.pisteOpts = { width, drawMode, snap: options.snap ?? this.pisteOpts.snap };
    if (this.current === 'edit' && this.editId !== null) this.editWidth = width;
  }

  get terraformOptions(): TerraformToolOptions {
    return this.terraformOpts;
  }

  /** Modus, Radius und Zielhöhen-Regel des Gelände-Werkzeugs (aus dem Fenster). Ein laufender Strich bleibt. */
  setTerraformOptions(options: TerraformToolOptions): void {
    this.terraformOpts = { mode: options.mode, radius: options.radius, startHeight: options.startHeight };
  }

  /** Freihand: Maustaste gedrückt, der Strich beginnt an diesem Geländepunkt. */
  strokeStart(point: Vec2): void {
    if (!isFreehand(this.current, this.pisteOpts)) return;
    this.placed = [];
    this.stroke = [{ x: point.x, z: point.z }];
  }

  /** Freihand: Maus bewegt; der Punkt wird nur aufgenommen, wenn er weit genug vom letzten entfernt ist. */
  strokeMove(point: Vec2): void {
    const stroke = this.stroke;
    const last = stroke?.[stroke.length - 1];
    if (!stroke || !last) return;
    if (Math.hypot(point.x - last.x, point.z - last.z) >= STROKE_MIN_SPACING) stroke.push({ x: point.x, z: point.z });
  }

  /** Die vereinfachte Linie des laufenden Strichs (leer ohne Strich). */
  get strokePoints(): Vec2[] {
    return this.stroke ? simplifyStroke(this.stroke, STROKE_TOLERANCE, STROKE_MAX_POINTS) : [];
  }

  /**
   * Freihand: Taste losgelassen. Der Endpunkt wird übernommen, die Spur vereinfacht und mit derselben Prüfung
   * wie im Klick-Modus gebaut; bei Ablehnung wird die Spur verworfen. `point` null = letzter Punkt gilt.
   */
  strokeEnd(point: Vec2 | null): ToolOutcome {
    const stroke = this.stroke;
    this.stroke = null;
    if (!stroke || !isFreehand(this.current, this.pisteOpts)) return { kind: 'none' };
    const last = stroke[stroke.length - 1];
    if (point && (!last || Math.hypot(point.x - last.x, point.z - last.z) > 0.5)) stroke.push({ x: point.x, z: point.z });
    const points = simplifyStroke(stroke, STROKE_TOLERANCE, STROKE_MAX_POINTS);
    // Gelände: auch ein einzelner Klick ist ein Strich (ein Punkt, ein Kreis).
    if (this.current === 'terraform') return points.length < 1 ? { kind: 'none' } : this.run(terraformCommand(this.host, this.terraformOpts, points));
    if (points.length < MIN_PISTE_POINTS) return { kind: 'rejected', reason: `Strich zu kurz (Piste mind. ${PISTE_MIN_LENGTH} m)` };
    return this.run(pisteCommand(this.pisteOpts, points));
  }

  /** Breite der bearbeiteten Piste (für die Anzeige im Bau-Fenster). */
  get editingWidth(): number {
    return this.editWidth;
  }

  /** Piste, die gerade bearbeitet wird (Id) oder null. */
  get editing(): Id | null {
    return this.editId;
  }

  private editCommand(): Command | null {
    if (this.editId === null) return null;
    return { type: 'editPiste', pisteId: this.editId, points: [...this.editPoints], width: this.editWidth, ...(this.pisteOpts.snap ? {} : { snap: false }) };
  }

  get tool(): ToolId {
    return this.current;
  }

  /** Schon gesetzte Punkte (Kopie). */
  get points(): Vec2[] {
    return [...this.placed];
  }

  /** Wechselt das Werkzeug und verwirft angefangene Eingaben. */
  setTool(tool: ToolId): void {
    this.current = tool;
    this.placed = [];
    this.stroke = null;
    this.clearEdit();
  }

  /** Gebäude vor dem Setzen drehen (Hütte, Garage, Hotel). */
  rotateBuilding(delta: number): void {
    this.rotation = Math.atan2(Math.sin(this.rotation + delta), Math.cos(this.rotation + delta));
  }

  private clearEdit(): void {
    this.editId = null;
    this.editPoints = [];
    this.grab = null;
  }

  /** Mauspunkt auf dem Gelände (null = Maus nicht über dem Gelände). */
  hover(point: Vec2 | null): void {
    this.hoverPoint = point ? { x: point.x, z: point.z } : null;
  }

  /** Linksklick auf das Gelände. */
  click(point: Vec2): ToolOutcome {
    const p: Vec2 = { x: point.x, z: point.z };
    switch (this.current) {
      case 'lift': {
        const bottom = this.placed[0];
        if (!bottom) {
          this.placed = [p];
          return { kind: 'progress' };
        }
        if (wantsMiddle(this.lift) && this.placed.length === 1) {
          this.placed.push(p);
          return { kind: 'progress' };
        }
        return this.run(liftCommand(this.lift, bottom, p, wantsMiddle(this.lift) ? this.placed[1] : undefined));
      }
      case 'piste':
        this.placed.push(p);
        return { kind: 'progress' };
      case 'edit': {
        if (this.editId === null) {
          const piste = findPiste(this.host, p);
          if (!piste) return { kind: 'rejected', reason: 'Hier steht keine Piste' };
          this.editId = piste.id;
          this.editPoints = piste.points.map((q) => ({ x: q.x, z: q.z }));
          this.editWidth = piste.width;
          this.grab = null;
          return { kind: 'progress' };
        }
        if (this.grab !== null) {
          this.editPoints[this.grab] = p;
          this.grab = null;
          return { kind: 'progress' };
        }
        const index = nearestEditPoint(this.editPoints, p, grabRadiusAt(this.host, p));
        if (index !== null) this.grab = index;
        else this.editPoints.push(p);
        return { kind: 'progress' };
      }
      case 'hut':
        return this.run({ type: 'buildHut', position: p, rotation: this.rotation, hutType: this.hutType });
      case 'garage':
        return this.run({ type: 'buildGarage', position: p, rotation: this.rotation });
      case 'hotel':
        return this.run({ type: 'buildHotel', position: p, rotation: this.rotation });
      case 'info':
        return { kind: 'selected', target: findDemolishTarget(this.host.state, p, pickRadiusAt(this.host, p), true) };
      case 'demolish': {
        // Der Parkplatz lässt sich nicht abreißen (nur ausbauen): hier nicht wählbar.
        const target = findDemolishTarget(this.host.state, p, pickRadiusAt(this.host, p));
        if (!target) return { kind: 'rejected', reason: 'Hier steht nichts zum Abreißen' };
        const command: Command = { type: 'demolish', targetId: target.id };
        if (this.confirmations) {
          const quote = this.host.quote(command);
          if (quote.ok && demolishNeedsConfirm(-quote.cost)) {
            return { kind: 'confirm', request: demolishConfirmRequest(target, -quote.cost), command, target };
          }
        }
        return this.run(command, target);
      }
      case 'terraform':
        // Der Strich läuft über strokeStart/Move/End; ein bloßer Klick wird dort zum Strich.
        return { kind: 'none' };
      case 'land': {
        const block = blockAtPoint(p.x, p.z);
        if (!block) return { kind: 'rejected', reason: 'Außerhalb der Karte' };
        const command: Command = { type: 'buyLand', blockId: blockId(block.cx, block.rz) };
        if (this.confirmations) {
          const quote = this.host.quote(command);
          if (quote.ok) return { kind: 'confirm', request: landConfirmRequest(blockId(block.cx, block.rz), quote.cost), command };
        }
        return this.run(command);
      }
      case 'drive': {
        const { terrain } = this.host;
        if (terrain && !terrain.contains(p.x, p.z)) return { kind: 'rejected', reason: 'Außerhalb der Karte' };
        if (terrain && terrain.zoneAt(p.x, p.z) === 'highAlpine') return { kind: 'rejected', reason: 'Im Fels kann man nicht starten' };
        return { kind: 'drive', x: p.x, z: p.z };
      }
      case 'none':
        return { kind: 'none' };
    }
  }

  /** Doppelklick oder Enter: Piste abschließen und bauen. */
  finish(): ToolOutcome {
    if (this.current === 'edit') {
      const command = this.editCommand();
      if (!command) return { kind: 'none' };
      const outcome = this.run(command);
      if (outcome.kind !== 'rejected') this.clearEdit();
      return outcome;
    }
    if (this.current !== 'piste') return { kind: 'none' };
    // Wie die Vorschau (tool-preview.ts: gesetzte Punkte plus Mauszeiger): Enter baut genau die gezeigte Trasse und
    // zum gezeigten Preis. Beim Doppelklick liegt der Zeiger auf dem letzten Punkt und zählt nicht doppelt.
    const points = pisteFinishPoints(this.placed, this.hoverPoint);
    if (points.length < MIN_PISTE_POINTS) {
      return { kind: 'rejected', reason: `Eine Piste braucht mindestens ${MIN_PISTE_POINTS} Punkte` };
    }
    return this.run(pisteCommand(this.pisteOpts, points));
  }

  /** Rücktaste: letzten Pistenpunkt bzw. die Mittelstation entfernen. */
  undo(): void {
    if (this.current === 'piste' || this.current === 'lift') this.placed.pop();
    else if (this.current === 'edit') {
      if (this.grab !== null) this.grab = null;
      else if (this.editPoints.length > MIN_PISTE_POINTS) this.editPoints.pop();
    }
  }

  /** Eingabe abbrechen. Gibt true zurück, wenn etwas in Arbeit war. */
  cancel(): boolean {
    const hadWork = this.placed.length > 0 || this.editId !== null || this.stroke !== null;
    this.placed = [];
    this.stroke = null;
    this.clearEdit();
    return hadWork;
  }

  /** Vorschau für den aktuellen Stand; ruft host.quote auf (nicht in jedem Bild nötig). */
  preview(): ToolPreview {
    return buildPreview(this.host, {
      tool: this.current,
      lift: this.lift,
      hutType: this.hutType,
      pisteOpts: this.pisteOpts,
      terraformOpts: this.terraformOpts,
      placed: this.placed,
      hoverPoint: this.hoverPoint,
      stroke: this.stroke,
      editId: this.editId,
      editPoints: this.editPoints,
      grab: this.grab,
      editWidth: this.editWidth,
      rotation: this.rotation,
    });
  }

  /** Kommando ausführen; bei Erfolg Eingabe zurücksetzen, bei Ablehnung behalten. */
  private run(command: Command, target?: DemolishTarget): ToolOutcome {
    const quote = this.host.quote(command);
    const result = this.host.execute(command);
    if (!result.ok) return { kind: 'rejected', reason: result.reason };
    this.placed = [];
    if (command.type === 'demolish' && target) {
      return { kind: 'demolished', command, target, refund: -quote.cost };
    }
    return result.id === undefined
      ? { kind: 'built', command, cost: quote.cost }
      : { kind: 'built', command, id: result.id, cost: quote.cost };
  }
}
