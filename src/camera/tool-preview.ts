// Vorschau der Bau-Werkzeuge (Aufteilung von tool-machine.ts): reine Berechnung von Linien, Verbindungen,
// Kosten und Label-Text aus dem Stand der Werkzeug-Maschine (tool-controller.ts). Ohne three und DOM; sie ruft nur
// host.quote auf und schreibt nie in den Spielzustand. Befehlsbauer und Konstanten, die Klick und Vorschau teilen, stehen auch hier.
import { formatMoney } from '../app/format';
import type { Command, CommandResult, PisteSegment, Quote } from '../core/commands';
import { CONNECTION_RADIUS, connectionLinks, maxWalkUphill, PISTE_LINK_RADIUS, type ConnectionLink, type ConnectionWorld } from '../core/connect';
import { liftStatsText } from './lift-label';
import { blockAtPoint, blockId, blockLabel, blockOutline, ownsBlock, purchasableBlocks } from '../core/land';
import { closestPointOnPolyline, simplifyStroke } from '../core/polyline';
import type { GameState, HutType, Id, LiftType, Vec2 } from '../core/state';
import type { Terrain } from '../core/terrain';
import type { LiftToolOptions, PisteToolOptions, TerraformToolOptions, ToolId } from '../app/view';
import { GARAGE_CAPACITY, garageRadius, pisteInGarageRange } from '../core/garage';
import { HOTEL_START_BEDS } from '../core/hotel';
import { hutSpec } from '../core/huts';
import { queueZoneOutline, stationFrame } from '../core/station-layout';
import { circleOutline, hutReachOutlines } from '../resort/reach-outline';
import { previewLiftLeveling, type LevelPreviewStation, type LevelStation } from '../resort/station-leveling';
import { evaluateMiddleStation, LIFT_TYPE_SPECS, PISTE_WIDTH, snapPisteEndpoints } from '../resort/rules';
import { grabRadiusFor, pickRadiusFor } from './pick-radius';
import { distanceToPolyline, findDemolishTarget, PICK_RADIUS, type DemolishTarget } from './picking';
import { NUMBER_FORMAT } from '../core/format';

/** Was die Maschine vom Spiel braucht; `Game` erfüllt das direkt. */
export interface ToolHost {
  readonly state: Pick<GameState, 'lifts' | 'pistes'> & {
    huts?: GameState['huts'];
    garages?: GameState['garages'];
    hotels?: GameState['hotels'];
    parking?: GameState['parking'];
    land?: GameState['land'];
    /** Änderungsschicht des Geländes (für die Ebnungs-Vorschau); fehlt in einfachen Tests. */
    terrain?: GameState['terrain'];
  };
  /** Gelände (Höhenprüfung der Umstiege und Tal-Regel in der Verbindungs-Vorschau); fehlt in einfachen Tests. */
  readonly terrain?: Terrain;
  /**
   * Meter je Bildschirm-Pixel am Geländepunkt (aus Kamera und Bildhöhe): daraus folgen die Pick-Radien. Fehlt es
   * (Tests, Hosts ohne Kamera), gelten die festen Standardwerte `PICK_RADIUS` und `EDIT_GRAB_RADIUS`.
   */
  metersPerPixelAt?(point: Vec2): number;
  quote(command: Command): Quote;
  execute(command: Command): CommandResult;
}

/** Pick-Radius (m) für Abreißen, Info und Piste wählen am Punkt: bildschirmrelativ, sonst `PICK_RADIUS`. */
export function pickRadiusAt(host: Pick<ToolHost, 'metersPerPixelAt'>, point: Vec2): number {
  return host.metersPerPixelAt ? pickRadiusFor(host.metersPerPixelAt(point)) : PICK_RADIUS;
}

/** Greif-Radius (m) für Pistenpunkte beim Bearbeiten am Punkt: bildschirmrelativ, sonst `EDIT_GRAB_RADIUS`. */
export function grabRadiusAt(host: Pick<ToolHost, 'metersPerPixelAt'>, point: Vec2): number {
  return host.metersPerPixelAt ? grabRadiusFor(host.metersPerPixelAt(point)) : EDIT_GRAB_RADIUS;
}

export type PreviewStatus = 'valid' | 'invalid' | 'neutral';

export interface ToolPreview {
  tool: ToolId;
  /** Beim Lift-Werkzeug: der gewählte Typ (für die Darstellung der Vorschau-Linie). */
  liftType: LiftType;
  /** Schon gesetzte Punkte. */
  placed: readonly Vec2[];
  hover: Vec2 | null;
  /** Gesetzte Punkte plus Mauspunkt: der Linienzug, der gezeichnet wird. */
  path: Vec2[];
  /** Beim Abreißen: die Anlage unter dem Mauszeiger. */
  target: DemolishTarget | null;
  /** Das Kommando, das ein Klick jetzt auslösen würde (bzw. für die Kostenvorschau). */
  command: Command | null;
  quote: Quote | null;
  /** Prüfung je Abschnitt (Pisten-Werkzeug und Bearbeiten), für die Linienfarbe. */
  segments: readonly PisteSegment[] | null;
  /**
   * Lift-, Pisten- und Bearbeiten-Werkzeug: Verbindungsstellen der geplanten Anlage (grün im Verbindungsradius,
   * rot knapp zu weit), damit man vor dem Bau sieht, ob Gäste hinüberkommen.
   */
  connections: readonly ConnectionLink[];
  /** Hütten-, Garagen- und Hotel-Werkzeug: Drehung des Gebäudes (Bogenmaß). */
  rotation: number;
  /** Hütten-Werkzeug: Umrisse der erlaubten Reichweite (Abstand zur Pistenmittellinie bzw. Station) in der Nähe der Maus. */
  reach: readonly (readonly Vec2[])[];
  /**
   * Lift-Werkzeug: Grundriss der Anstell-Zone an Tal- und Mittelstation (Umriss, Weltkoordinaten), sobald die Fahrtrichtung
   * feststeht. Nur Anzeige, keine Bauregel.
   */
  zones: readonly (readonly Vec2[])[];
  status: PreviewStatus;
  /** Hauptzeile des Labels. */
  text: string;
  /** Zweite, kleinere Zeile mit Bedienhinweis. */
  hint: string | null;
}

const DIFFICULTY_NAMES = { blue: 'blau', red: 'rot', black: 'schwarz' } as const;

/** Kurzbeschreibung einer gültigen Piste: Schwierigkeit, Länge, Kosten. */
function describePiste(quote: Quote, withCost = true): string {
  const parts: string[] = [];
  if (quote.difficulty) parts.push(DIFFICULTY_NAMES[quote.difficulty]);
  if (quote.length !== undefined) parts.push(`${NUMBER_FORMAT.format(quote.length)} m`);
  if (withCost) parts.push(formatMoney(quote.cost));
  return parts.join(' · ');
}

/** Id der geplanten Anlage in der Verbindungs-Vorschau (steht nie im Zustand). */
export const PREVIEW_ID = 'vorschau';

/** Hinweis, wenn eine Verbindung der geplanten Anlage knapp zu weit ist (rote Linie), sonst null. */
export function connectionNote(links: readonly ConnectionLink[]): string | null {
  const miss = links.filter((link) => !link.connected).sort((a, b) => a.distance - b.distance)[0];
  if (!miss) return null;
  if (miss.distance <= CONNECTION_RADIUS) {
    const allowed = maxWalkUphill(miss.distance).toLocaleString('de-DE', { maximumFractionDigits: 1 });
    return `Umstieg zu steil bergauf (erlaubt ${allowed} m Anstieg auf ${NUMBER_FORMAT.format(Math.round(miss.distance))} m)`;
  }
  // Aufrunden, damit 80,3 m nicht als „80 m (max. 80 m)“ erscheint.
  return `Anschluss zu weit: ${NUMBER_FORMAT.format(Math.ceil(miss.distance))} m (max. ${CONNECTION_RADIUS} m)`;
}

/** Hinweis, wenn der Anfang einer geplanten Piste an keiner Berg-/Mittelstation und an keiner Piste liegt (null: passt oder kein Lift da). */
export function startNote(
  state: { readonly lifts: readonly unknown[]; readonly pistes: readonly { readonly points: readonly Vec2[] }[] },
  start: Vec2 | undefined,
  links: readonly ConnectionLink[],
): string | null {
  if (!start || state.lifts.length === 0) return null;
  // Eine Verbindung (grün oder knapp daneben) kommt schon in connectionNote zur Sprache.
  if (links.some((link) => link.kind === 'exit')) return null;
  const onPiste = state.pistes.some((p) => p.points.length >= 2 && (closestPointOnPolyline(p.points, start)?.distance ?? Infinity) <= PISTE_LINK_RADIUS);
  return onPiste ? null : `Anfang ohne Anschluss: höchstens ${CONNECTION_RADIUS} m neben die Bergstation`;
}

const LEVEL_STATION_NAMES: Readonly<Record<LevelStation, string>> = { bottom: 'Talstation', middle: 'Mittelstation', top: 'Bergstation' };

/**
 * Hinweis, dass der Bau das Gelände unter Stationen herrichtet (null: nichts Nennenswertes). Mit `details` folgen tiefster
 * Einschnitt und höchste Aufschüttung über alle genannten Stationen (gerundet auf ganze Meter, ab 1 m).
 */
export function levelNote(stations: readonly LevelStation[], details: readonly LevelPreviewStation[] = []): string | null {
  const names = stations.map((s) => LEVEL_STATION_NAMES[s]);
  if (names.length === 0) return null;
  const last = names[names.length - 1];
  const text = names.length === 1 ? `Gelände unter der ${names[0]} wird geebnet` : `Gelände unter ${names.slice(0, -1).join(', ')} und ${last} wird geebnet`;
  const cut = Math.round(Math.max(0, ...details.map((d) => d.maxCut)));
  const fill = Math.round(Math.max(0, ...details.map((d) => d.maxFill)));
  const parts = [cut >= 1 ? `Einschnitt bis ${cut} m` : '', fill >= 1 ? `Aufschüttung bis ${fill} m` : ''].filter(Boolean);
  return parts.length > 0 ? `${text} (${parts.join(', ')})` : text;
}

function withNote(text: string, note: string | null): string {
  return note ? `${text} · ${note}` : text;
}

/** Mindestzahl Punkte einer Piste. */
export const MIN_PISTE_POINTS = 2;
/** Beim Bearbeiten: so nah (m) muss ein Klick an einem Punkt liegen, um ihn zu greifen. */
export const EDIT_GRAB_RADIUS = 25;
/** Freihand: Punkte der Mausspur werden erst ab diesem Abstand (m) aufgenommen. */
export const STROKE_MIN_SPACING = 6;
/** Freihand: Toleranz (m) der Linienvereinfachung (Douglas-Peucker). */
export const STROKE_TOLERANCE = 8;
/** Freihand: höchstens so viele Punkte hat die vereinfachte Piste (sonst wird die Toleranz verdoppelt). */
export const STROKE_MAX_POINTS = 40;

/** Kreis als Linienzug (geschlossen) für die gestrichelte Anzeige. */
function ringOutline(center: Vec2, radius: number, steps = 72): Vec2[] {
  const points: Vec2[] = [];
  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * Math.PI * 2;
    points.push({ x: center.x + Math.cos(angle) * radius, z: center.z + Math.sin(angle) * radius });
  }
  return points;
}

/** Eingerastete Werkzeug-Optionen und Eingabestand der Maschine, aus dem die Vorschau entsteht (nur lesen). */
export interface PreviewState {
  readonly tool: ToolId;
  readonly lift: LiftToolOptions;
  readonly hutType: HutType;
  readonly pisteOpts: PisteToolOptions;
  readonly terraformOpts: TerraformToolOptions;
  readonly placed: readonly Vec2[];
  readonly hoverPoint: Vec2 | null;
  /** Freihand: Mausspur des laufenden Strichs; null = kein Strich. */
  readonly stroke: readonly Vec2[] | null;
  readonly editId: Id | null;
  readonly editPoints: readonly Vec2[];
  readonly grab: number | null;
  readonly editWidth: number;
  readonly rotation: number;
}

/** Mit Mittelstation: Tal → Mitte → Berg; sonst Tal → Berg. */
export function wantsMiddle(lift: LiftToolOptions): boolean {
  return lift.type === 'gondola' && lift.middle;
}

/** Zeichnet das Werkzeug freihand: Pisten-Werkzeug im Freihand-Modus oder das Gelände-Werkzeug (immer ein Strich)? */
export function isFreehand(tool: ToolId, pisteOpts: PisteToolOptions): boolean {
  return tool === 'terraform' || (tool === 'piste' && pisteOpts.drawMode === 'freehand');
}

export function liftCommand(lift: LiftToolOptions, bottom: Vec2, top: Vec2, middle: Vec2 | undefined): Command {
  return middle
    ? { type: 'buildLift', liftType: lift.type, bottom, middle, top }
    : { type: 'buildLift', liftType: lift.type, bottom, top };
}

export function pisteCommand(opts: PisteToolOptions, points: Vec2[]): Command {
  const { width, snap } = opts;
  return { type: 'buildPiste', points, ...(width !== PISTE_WIDTH ? { width } : {}), ...(snap ? {} : { snap: false }) };
}

/** Kommando des Geländestrichs entlang `points` mit den Einstellungen des Fensters. */
export function terraformCommand(host: Pick<ToolHost, 'terrain'>, opts: TerraformToolOptions, points: Vec2[]): Command {
  const { mode, radius, startHeight } = opts;
  const last = points[points.length - 1];
  // Einebnen auf die Höhe am Strichende, wenn „Zielhöhe = Anfangspunkt“ aus ist; sonst gilt der Anfang (Standard im Kommando).
  if (mode === 'level' && !startHeight && last && host.terrain) {
    return { type: 'terraform', mode, points, radius, targetHeight: host.terrain.heightAt(last.x, last.z) };
  }
  return { type: 'terraform', mode, points, radius };
}

/** Piste (kein Lift) nahe am Punkt; null wenn keine. */
export function findPiste(host: Pick<ToolHost, 'state' | 'metersPerPixelAt'>, point: Vec2): { id: Id; points: readonly Vec2[]; width: number } | null {
  let best: { id: Id; points: readonly Vec2[]; width: number } | null = null;
  let bestDistance = pickRadiusAt(host, point);
  for (const piste of host.state.pistes) {
    const d = distanceToPolyline(point, piste.points);
    if (d <= bestDistance) {
      bestDistance = d;
      best = { id: piste.id, points: piste.points, width: piste.width };
    }
  }
  return best;
}

/** Punkt der Arbeitskopie nahe am Klick (Index) oder null. */
export function nearestEditPoint(editPoints: readonly Vec2[], point: Vec2, radius: number = EDIT_GRAB_RADIUS): number | null {
  let best: number | null = null;
  let bestDistance = radius;
  editPoints.forEach((p, index) => {
    const d = Math.hypot(p.x - point.x, p.z - point.z);
    if (d <= bestDistance) {
      bestDistance = d;
      best = index;
    }
  });
  return best;
}

/** Vorschau für den Stand `state`; ruft host.quote auf (nicht in jedem Bild nötig). */
export function buildPreview(host: ToolHost, state: PreviewState): ToolPreview {
  return new PreviewBuilder(host, state).build();
}

class PreviewBuilder {
  constructor(
    private readonly host: ToolHost,
    private readonly s: PreviewState,
  ) {}

  build(): ToolPreview {
    const s = this.s;
    const base: ToolPreview = {
      tool: s.tool,
      liftType: s.lift.type,
      placed: s.placed,
      hover: s.hoverPoint,
      path: s.hoverPoint ? [...s.placed, s.hoverPoint] : [...s.placed],
      target: null,
      command: null,
      quote: null,
      segments: null,
      connections: [],
      reach: [],
      zones: [],
      rotation: s.rotation,
      status: 'neutral',
      text: '',
      hint: null,
    };
    switch (s.tool) {
      case 'lift':
        return this.previewLift(base);
      case 'piste':
        return this.previewPiste(base);
      case 'edit':
        return this.previewEdit(base);
      case 'hut':
        return this.previewHut(base);
      case 'garage':
        return this.previewGarage(base);
      case 'hotel':
        return this.previewHotel(base);
      case 'terraform':
        return this.previewTerraform(base);
      case 'land':
        return this.previewLand(base);
      case 'info':
        return this.previewInfo(base);
      case 'demolish':
        return this.previewDemolish(base);
      case 'drive':
      case 'none':
        return base;
    }
  }

  /** Verbindungsstellen, an denen die Anlage `id` beteiligt ist, in der Welt `world` (mit der geplanten Anlage). */
  private connectionsOf(world: ConnectionWorld, id: Id): ConnectionLink[] {
    return connectionLinks(world, this.host.terrain).filter((link) => link.fromId === id || link.toId === id);
  }

  /** Nur die Talstation steht fest: Pistenenden und Umstiege, die dort ankommen. */
  private bottomConnections(bottom: Vec2): ConnectionLink[] {
    const { lifts, pistes } = this.host.state;
    const world = { lifts: [...lifts, { id: PREVIEW_ID, bottom, top: bottom }], pistes };
    return this.connectionsOf(world, PREVIEW_ID).filter((link) => link.toId === PREVIEW_ID && link.kind !== 'exit');
  }

  /**
   * Umrisse der Anstell-Zone an Tal- und (falls gesetzt) Mittelstation eines geplanten Lifts (nur Anzeige). `top` ist der
   * nächste Punkt hinter der Talstation (beim Setzen der Mittelstation der Mauspunkt).
   */
  private zoneOutlines(bottom: Vec2, top: Vec2, middle: Vec2 | undefined): Vec2[][] {
    const line = middle ? { bottom, middle, top } : { bottom, top };
    const outlines = [queueZoneOutline(stationFrame(line, 'bottom'), this.s.lift.type, 'bottom')];
    if (middle) outlines.push(queueZoneOutline(stationFrame(line, 'middle'), this.s.lift.type, 'middle'));
    return outlines;
  }

  private previewLift(base: ToolPreview): ToolPreview {
    const name = LIFT_TYPE_SPECS[this.s.lift.type].name;
    const bottom = this.s.placed[0];
    if (!bottom) {
      const hint = wantsMiddle(this.s.lift) ? 'Klickfolge: Tal → Mitte → Berg' : 'Klick auf den Hang';
      const connections = this.s.hoverPoint ? this.bottomConnections(this.s.hoverPoint) : [];
      return { ...base, connections, text: withNote(`${name}: Talstation setzen`, connectionNote(connections)), hint };
    }
    if (wantsMiddle(this.s.lift) && this.s.placed.length === 1) {
      const hint = 'Nächster Klick: Mittelstation';
      if (!this.s.hoverPoint || !this.host.terrain) {
        const zones = this.s.hoverPoint ? this.zoneOutlines(bottom, this.s.hoverPoint, undefined) : [];
        return { ...base, zones, connections: this.bottomConnections(bottom), text: `${name}: Mittelstation setzen`, hint };
      }
      const check = evaluateMiddleStation(this.host.terrain, this.host.state.lifts, bottom, this.s.hoverPoint, this.host.state.land);
      return {
        ...base,
        zones: this.zoneOutlines(bottom, this.s.hoverPoint, undefined),
        connections: this.bottomConnections(bottom),
        status: check.ok ? 'valid' : 'invalid',
        text: check.ok ? `${name}: Mittelstation setzen` : (check.reason ?? 'Nicht möglich'),
        hint,
      };
    }
    if (!this.s.hoverPoint) {
      return { ...base, text: `${name}: Bergstation setzen`, hint: 'Nächster Klick: Bergstation' };
    }
    const middle = wantsMiddle(this.s.lift) ? this.s.placed[1] : undefined;
    const command = liftCommand(this.s.lift, bottom, this.s.hoverPoint, middle);
    const quote = this.host.quote(command);
    const { lifts, pistes } = this.host.state;
    const planned = { id: PREVIEW_ID, bottom, top: this.s.hoverPoint, ...(middle ? { middle } : {}) };
    const connections = this.connectionsOf({ lifts: [...lifts, planned], pistes }, PREVIEW_ID);
    // Länge und Leistung stehen in der Hinweiszeile (auch bei Ablehnung, z. B. „zu lang“), der Preis im Haupttext.
    const leveling = quote.ok ? this.levelingFor({ id: PREVIEW_ID, type: this.s.lift.type, bottom, top: this.s.hoverPoint, ...(middle ? { middle } : {}) }) : null;
    const stats = liftStatsText(this.s.lift.type, middle ? [bottom, middle, this.s.hoverPoint] : [bottom, this.s.hoverPoint]);
    return {
      ...base,
      command,
      quote,
      connections,
      zones: [...this.zoneOutlines(bottom, this.s.hoverPoint, middle), ...(leveling?.outlines ?? [])],
      status: quote.ok ? 'valid' : 'invalid',
      text: withNote(quote.ok ? `${name} · ${formatMoney(quote.cost)}${quote.costNote ? ` (${quote.costNote})` : ''}` : (quote.reason ?? 'Nicht möglich'), connectionNote(connections)),
      hint: quote.ok ? [`${stats} · Klick setzt die Bergstation`, levelNote(leveling?.stations ?? [], leveling?.details ?? [])].filter(Boolean).join(' · ') : stats,
    };
  }

  /** Ebnung der geplanten Trasse (nur lesend; billige Vorprüfung und Zwischenspeicher in `previewLiftLeveling`). */
  private levelingFor(lift: Parameters<typeof previewLiftLeveling>[2]): ReturnType<typeof previewLiftLeveling> | null {
    const { terrain, state } = this.host;
    if (!terrain || !state.terrain || !state.land) return null;
    const world = { lifts: state.lifts, pistes: state.pistes, huts: state.huts ?? [], garages: state.garages ?? [], hotels: state.hotels ?? [], land: state.land, terrain: state.terrain, ...(state.parking ? { parking: state.parking } : {}) };
    return previewLiftLeveling(terrain, world, lift);
  }

  /** Verbindungsstellen einer geplanten Piste (`id` = PREVIEW_ID oder die bearbeitete Piste, die ersetzt wird). */
  private pisteConnections(points: readonly Vec2[], id: Id): ConnectionLink[] {
    const { lifts, pistes } = this.host.state;
    return this.connectionsOf({ lifts, pistes: [...pistes.filter((p) => p.id !== id), { id, points: [...points] }] }, id);
  }

  /**
   * Eingerastete Punkte (Anfang an Berg- oder Mittelstation, Ende an Tal- oder Mittelstation im Verbindungsradius,
   * sonst an Pisten), damit die Vorschau das Einrasten auch vor dem zweiten Punkt und bei ungültiger Piste zeigt.
   */
  private snapped(points: readonly Vec2[], exceptId?: Id): Vec2[] {
    const { lifts, pistes } = this.host.state;
    return snapPisteEndpoints(lifts, points, exceptId === undefined ? pistes : pistes.filter((p) => p.id !== exceptId), this.s.pisteOpts.snap);
  }

  private previewPiste(base: ToolPreview): ToolPreview {
    const freehand = isFreehand(this.s.tool, this.s.pisteOpts);
    if (this.s.stroke) {
      // Freihand: die Vorschau kommt live aus der vereinfachten Spur, die bis zum Mauszeiger reicht
      // (Punkte unter 6 m Abstand nimmt die Spur nicht auf, der Zeiger liegt aber evtl. etwas weiter vorn).
      const last = this.s.stroke[this.s.stroke.length - 1];
      const hover = this.s.hoverPoint;
      const raw = hover && last && Math.hypot(hover.x - last.x, hover.z - last.z) > 0.5 ? [...this.s.stroke, hover] : this.s.stroke;
      const points = simplifyStroke(raw, STROKE_TOLERANCE, STROKE_MAX_POINTS);
      base = { ...base, placed: points, path: points };
    }
    if (base.placed.length === 0) {
      const startText = freehand ? 'Freihand: Maustaste halten und von oben nach unten ziehen' : 'Pistenanfang setzen (oben)';
      const startHint = freehand ? 'Ziehen, Loslassen baut' : 'Punkte von oben nach unten';
      if (!this.s.hoverPoint) return { ...base, text: startText, hint: startHint };
      const path = this.snapped([this.s.hoverPoint]);
      const connections = this.pisteConnections(path, PREVIEW_ID);
      return { ...base, path, connections, text: withNote(startText, connectionNote(connections) ?? startNote(this.host.state, path[0], connections)), hint: startHint };
    }
    if (base.path.length < MIN_PISTE_POINTS) return { ...base, text: freehand ? 'Weiter ziehen' : 'Nächsten Punkt setzen' };
    const command = pisteCommand(this.s.pisteOpts, base.path);
    const quote = this.host.quote(command);
    // Die eingerasteten Punkte zeigen, wo die Piste wirklich verläuft (Anfang/Ende an Stationen oder Pisten).
    const path = quote.ok && quote.points ? quote.points : this.snapped(base.path);
    const connections = this.pisteConnections(path, PREVIEW_ID);
    const name = `Piste ${this.s.pisteOpts.width} m`;
    return {
      ...base,
      path,
      command,
      quote,
      connections,
      segments: quote.segments ?? null,
      status: quote.ok ? 'valid' : 'invalid',
      text: withNote(quote.ok ? `${name} · ${describePiste(quote)}` : (quote.reason ?? 'Nicht möglich'), connectionNote(connections) ?? (quote.ok ? startNote(this.host.state, path[0], connections) : null)),
      hint: quote.ok ? (freehand ? 'Loslassen baut die Piste' : 'Doppelklick oder Enter baut') : null,
    };
  }

  /** Bearbeiten: erst Piste wählen, dann Punkte greifen und setzen, am Ende Punkte anhängen; Enter übernimmt. */
  private previewEdit(base: ToolPreview): ToolPreview {
    if (this.s.editId === null) {
      const piste = this.s.hoverPoint ? findPiste(this.host, this.s.hoverPoint) : null;
      const target = this.s.hoverPoint ? findDemolishTarget(this.host.state, this.s.hoverPoint) : null;
      if (!piste || !target || target.id !== piste.id) {
        return { ...base, text: 'Piste zum Bearbeiten anklicken' };
      }
      return { ...base, target, status: 'neutral', text: `${target.name} bearbeiten`, hint: 'Klick: auswählen' };
    }
    const points = this.s.editPoints.map((p) => ({ x: p.x, z: p.z }));
    const hover = this.s.hoverPoint;
    if (hover) {
      if (this.s.grab !== null) points[this.s.grab] = hover;
      else if (nearestEditPoint(this.s.editPoints, hover) === null) {
        points.push(hover);
      }
    }
    const command: Command = { type: 'editPiste', pisteId: this.s.editId, points, width: this.s.editWidth, ...(this.s.pisteOpts.snap ? {} : { snap: false }) };
    const quote = this.host.quote(command);
    const path = quote.ok && quote.points ? quote.points : this.snapped(points, this.s.editId);
    const connections = this.pisteConnections(path, this.s.editId);
    const cost = quote.ok ? (quote.cost > 0 ? `Mehrpreis ${formatMoney(quote.cost)}` : 'kostenlos') : '';
    return {
      ...base,
      path,
      command,
      quote,
      connections,
      segments: quote.segments ?? null,
      status: quote.ok ? 'valid' : 'invalid',
      text: withNote(quote.ok ? `Piste ${this.s.editWidth} m · ${describePiste(quote, false)} · ${cost}` : (quote.reason ?? 'Nicht möglich'), connectionNote(connections)),
      hint: quote.ok ? (this.s.grab !== null ? 'Klick setzt den Punkt hierhin' : 'Klick auf einen Punkt verschiebt ihn, Enter übernimmt') : null,
    };
  }

  /** Gelände: Kreis (Pinselradius) am Mauszeiger bzw. an Anfang und Ende des Strichs; mit Strich live Kosten und Grund. */
  private previewTerraform(base: ToolPreview): ToolPreview {
    const { mode, radius } = this.s.terraformOpts;
    const verb = mode === 'level' ? 'Einebnen' : mode === 'raise' ? 'Anheben' : 'Absenken';
    if (!this.s.stroke) {
      const hover = this.s.hoverPoint;
      return {
        ...base,
        reach: hover ? [circleOutline(hover, radius)] : [],
        text: `Gelände ${verb.toLowerCase()} · Radius ${radius} m`,
        hint: 'Ziehen, Loslassen formt',
      };
    }
    const last = this.s.stroke[this.s.stroke.length - 1];
    const hover = this.s.hoverPoint;
    const raw = hover && last && Math.hypot(hover.x - last.x, hover.z - last.z) > 0.5 ? [...this.s.stroke, hover] : this.s.stroke;
    const points = simplifyStroke(raw, STROKE_TOLERANCE, STROKE_MAX_POINTS);
    const command = terraformCommand(this.host, this.s.terraformOpts, points);
    const quote = this.host.quote(command);
    const head = points[0];
    const tail = points[points.length - 1];
    const reach: Vec2[][] = [];
    if (head) reach.push(circleOutline(head, radius));
    if (tail && head && (tail.x !== head.x || tail.z !== head.z)) reach.push(circleOutline(tail, radius));
    const note = quote.ok && quote.costNote ? ` · ${quote.costNote}` : '';
    return {
      ...base,
      placed: points,
      path: points,
      command,
      quote,
      reach,
      status: quote.ok ? 'valid' : 'invalid',
      text: quote.ok ? `${verb} · ${NUMBER_FORMAT.format(quote.volume ?? 0)} m³ · ${formatMoney(quote.cost)}${note}` : (quote.reason ?? 'Nicht möglich'),
      hint: quote.ok ? 'Loslassen formt das Gelände' : null,
    };
  }

  /**
   * Land kaufen: gestrichelt (blau) die noch käuflichen Blöcke, der Block unter dem Zeiger mit Umriss in der Prüffarbe (grün
   * kaufbar, rot gesperrt) und im Label Name und Preis oder der Grund (nicht genug Geld, grenzt nicht an dein Land).
   */
  private previewLand(base: ToolPreview): ToolPreview {
    const land = this.host.state.land;
    const reach = purchasableBlocks()
      .filter((block) => !ownsBlock(land, block.cx, block.rz))
      .map((block) => blockOutline(block.cx, block.rz));
    const hover = this.s.hoverPoint;
    const block = hover ? blockAtPoint(hover.x, hover.z) : null;
    if (!hover || !block) return { ...base, reach, text: 'Land kaufen', hint: 'Einen Block anklicken' };
    const name = blockLabel(block.cx, block.rz);
    if (ownsBlock(land, block.cx, block.rz)) return { ...base, reach, text: `${name} · gehört dir`, hint: null };
    const command: Command = { type: 'buyLand', blockId: blockId(block.cx, block.rz) };
    const quote = this.host.quote(command);
    return {
      ...base,
      command,
      quote,
      reach,
      path: blockOutline(block.cx, block.rz),
      status: quote.ok ? 'valid' : 'invalid',
      text: quote.ok ? `${name} · ${formatMoney(quote.cost)}` : `${name} · ${quote.reason ?? 'Nicht möglich'}`,
      hint: quote.ok ? 'Klick kauft den Block' : null,
    };
  }

  private previewHut(base: ToolPreview): ToolPreview {
    const spec = hutSpec(this.s.hutType);
    if (!this.s.hoverPoint) return { ...base, text: `${spec.name} setzen`, hint: 'Frei neben einer Piste oder Station' };
    const command: Command = { type: 'buildHut', position: this.s.hoverPoint, rotation: this.s.rotation, hutType: this.s.hutType };
    const quote = this.host.quote(command);
    return {
      ...base,
      command,
      quote,
      reach: hutReachOutlines(this.host.state, this.s.hoverPoint),
      status: quote.ok ? 'valid' : 'invalid',
      text: quote.ok ? `${spec.name} · ${formatMoney(quote.cost)}` : (quote.reason ?? 'Nicht möglich'),
      hint: quote.ok ? 'Klick baut' : null,
    };
  }

  private previewGarage(base: ToolPreview): ToolPreview {
    if (!this.s.hoverPoint) return { ...base, text: 'Garage setzen', hint: 'Auf ebenem Grund, abseits von Pisten und Stationen' };
    const hover = this.s.hoverPoint;
    const command: Command = { type: 'buildGarage', position: hover, rotation: this.s.rotation };
    const quote = this.host.quote(command);
    // Arbeitsbereich mit einer Raupe (innen) und voller Besetzung (außen).
    const rings = [1, GARAGE_CAPACITY].map((cats) => ringOutline(hover, garageRadius(cats)));
    // Wie viele Pisten die Garage abdeckt: mit einer Raupe und mit voller Besetzung (die Pisten selbst markiert die Kamera).
    const reachWith = (cats: number): number => this.host.state.pistes.filter((p) => pisteInGarageRange(p, { position: hover, cats })).length;
    const countText = `Pisten im Bereich: ${reachWith(1)} mit 1 Raupe, ${reachWith(GARAGE_CAPACITY)} mit ${GARAGE_CAPACITY}`;
    return {
      ...base,
      command,
      quote,
      reach: rings,
      status: quote.ok ? 'valid' : 'invalid',
      text: quote.ok ? `Garage · ${formatMoney(quote.cost)}` : (quote.reason ?? 'Nicht möglich'),
      hint: quote.ok ? `Klick baut · ${countText}` : countText,
    };
  }

  private previewHotel(base: ToolPreview): ToolPreview {
    if (!this.s.hoverPoint) return { ...base, text: 'Hotel setzen', hint: 'Nur in der markierten Dorfzone neben dem Parkplatz' };
    const command: Command = { type: 'buildHotel', position: this.s.hoverPoint, rotation: this.s.rotation };
    const quote = this.host.quote(command);
    return {
      ...base,
      command,
      quote,
      status: quote.ok ? 'valid' : 'invalid',
      text: quote.ok ? `Hotel · ${formatMoney(quote.cost)}` : (quote.reason ?? 'Nicht möglich'),
      hint: quote.ok ? `Klick baut · ${HOTEL_START_BEDS} Betten, Ausbau im Info-Fenster` : null,
    };
  }

  private previewInfo(base: ToolPreview): ToolPreview {
    const target = this.s.hoverPoint ? findDemolishTarget(this.host.state, this.s.hoverPoint, pickRadiusAt(this.host, this.s.hoverPoint), true) : null;
    // Leeres Gelände: kein Label, der Bedienhinweis steht im Werkzeug-Hinweis über der Leiste.
    if (!target) return { ...base, text: '' };
    return { ...base, target, text: target.name, hint: 'Klick: Info-Fenster', status: 'neutral' };
  }

  private previewDemolish(base: ToolPreview): ToolPreview {
    const target = this.s.hoverPoint ? findDemolishTarget(this.host.state, this.s.hoverPoint, pickRadiusAt(this.host, this.s.hoverPoint)) : null;
    if (!target) return { ...base, text: '' };
    const command: Command = { type: 'demolish', targetId: target.id };
    const quote = this.host.quote(command);
    let text = `${target.name} abreißen`;
    if (!quote.ok) text = quote.reason ?? 'Nicht möglich';
    else if (quote.cost < 0) text += ` · Erstattung ${formatMoney(-quote.cost)}`;
    else if (quote.cost > 0) text += ` · Kosten ${formatMoney(quote.cost)}`;
    return { ...base, target, command, quote, status: quote.ok ? 'valid' : 'invalid', text, hint: quote.ok ? 'Klick reißt ab' : null };
  }
}
