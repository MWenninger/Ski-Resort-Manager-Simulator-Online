// Die Simulation: hält Zustand und Gelände, verteilt Kommandos an die Module
// und lässt deren Systeme Schritt für Schritt laufen. Kein Three.js, kein DOM.
import type { Command, CommandOf, CommandResult, CommandType, Quote } from './commands';
import { EventBus } from './events';
import { Rng } from './rng';
import { GAME_SPEEDS, type GameState, type Id } from './state';
import type { Terrain } from './terrain';
import { syncTerrain } from './terrain-edits';

/** Was jedes Modul in der Simulation zur Verfügung hat. */
export interface SimContext {
  readonly state: GameState;
  readonly terrain: Terrain;
  readonly events: EventBus;
  /** Simulations-Zufall, Zustand liegt in state.rngState. */
  readonly rng: Rng;
  /** Neue eindeutige Id, z. B. newId('lift') → 'lift-7'. */
  newId(prefix: string): Id;
}

/** Läuft in jedem Simulationsschritt. */
export interface SimSystem {
  readonly name: string;
  /** dt in Spielsekunden (immer SIM_STEP). */
  tick(ctx: SimContext, dt: number): void;
}

/** Führt einen Kommando-Typ aus. Pro Typ gibt es genau einen Handler. */
export interface CommandHandler<T extends CommandType = CommandType> {
  readonly type: T;
  /** Prüfen ohne zu ändern; auch für die Bau-Vorschau. */
  quote(ctx: SimContext, command: CommandOf<T>): Quote;
  /** Ausführen; wird nur nach erfolgreicher Prüfung aufgerufen. Gibt die Id eines neuen Objekts zurück. */
  apply(ctx: SimContext, command: CommandOf<T>, quote: Quote): Id | undefined;
}

/** Ein Handler beliebigen Typs, z. B. für die Liste in SimModule.handlers. */
export type AnyCommandHandler = { [T in CommandType]: CommandHandler<T> }[CommandType];

/** Intern: Handler ohne Typbindung, damit alle in einer Map liegen können. */
interface StoredHandler {
  quote(ctx: SimContext, command: Command): Quote;
  apply(ctx: SimContext, command: Command, quote: Quote): Id | undefined;
}

function storeHandler(handler: AnyCommandHandler): StoredHandler {
  // Die Map ist nach command.type sortiert; ein gespeicherter Handler bekommt nur Kommandos seines Typs.
  const typed = handler as CommandHandler<CommandType>;
  return {
    quote: (ctx, command) => typed.quote(ctx, command),
    apply: (ctx, command, quote) => typed.apply(ctx, command, quote),
  };
}

/**
 * Zusätzliche Prüfung für alle Kommandos, nach dem Handler-quote.
 * Rückgabe: Ablehnungsgrund oder null. Beispiel: Wirtschaft lehnt ab, wenn das Geld fehlt.
 */
export type CommandGuard = (ctx: SimContext, command: Command, quote: Quote) => string | null;

/** Ein Simulationsmodul (Lifte & Pisten, Gäste, Wirtschaft). */
export interface SimModule {
  readonly name: string;
  /** Einmal beim Registrieren; hier Ereignis-Zuhörer anmelden. */
  init?(ctx: SimContext): void;
  readonly systems?: readonly SimSystem[];
  readonly handlers?: readonly AnyCommandHandler[];
  readonly guards?: readonly CommandGuard[];
  /**
   * Wird nach jedem erfolgreich ausgeführten Kommando aufgerufen (nach `apply`), für Module, die sich an die letzte Aktion
   * erinnern (Rückgängig, src/resort/undo.ts). `id`: Rückgabe von `apply`; `quote`: Prüfergebnis, mit dem ausgeführt wurde.
   */
  onCommand?(ctx: SimContext, command: Command, quote: Quote, id: Id | undefined): void;
}

export class Game {
  readonly events = new EventBus();
  readonly ctx: SimContext;
  private readonly systems: SimSystem[] = [];
  private readonly handlers = new Map<CommandType, StoredHandler>();
  private readonly guards: CommandGuard[] = [];
  private readonly commandHooks: NonNullable<SimModule['onCommand']>[] = [];
  private changes = 0;
  private commands = 0;

  constructor(
    readonly state: GameState,
    readonly terrain: Terrain,
  ) {
    // Änderungsschicht des Zustands ins Gelände übernehmen (neues Spiel, Laden, Tests: ein gemeinsamer Weg).
    syncTerrain(terrain, state);
    const rng = new Rng(state);
    this.ctx = {
      state,
      terrain,
      events: this.events,
      rng,
      newId: (prefix) => `${prefix}-${state.nextId++}`,
    };
    this.handlers.set('setSpeed', storeHandler(speedHandler));
  }

  /** Module in Tick-Reihenfolge registrieren. */
  register(module: SimModule): void {
    for (const handler of module.handlers ?? []) {
      if (this.handlers.has(handler.type) && handler.type !== 'setSpeed') {
        throw new Error(`Kommando ${handler.type} hat schon einen Handler (Modul ${module.name})`);
      }
      this.handlers.set(handler.type, storeHandler(handler));
    }
    this.guards.push(...(module.guards ?? []));
    if (module.onCommand) this.commandHooks.push(module.onCommand.bind(module));
    this.systems.push(...(module.systems ?? []));
    module.init?.(this.ctx);
  }

  /** Prüfen ohne auszuführen. */
  quote(command: Command): Quote {
    const handler = this.handlers.get(command.type);
    if (!handler) return { ok: false, cost: 0, reason: 'Noch nicht verfügbar' };
    const quote = handler.quote(this.ctx, command);
    if (!quote.ok) return quote;
    for (const guard of this.guards) {
      const reason = guard(this.ctx, command, quote);
      if (reason !== null) return { ok: false, cost: quote.cost, reason };
    }
    return quote;
  }

  execute(command: Command): CommandResult {
    const quote = this.quote(command);
    if (!quote.ok) return { ok: false, reason: quote.reason ?? 'Nicht möglich' };
    const handler = this.handlers.get(command.type);
    if (!handler) return { ok: false, reason: 'Noch nicht verfügbar' };
    const id = handler.apply(this.ctx, command, quote);
    this.changes++;
    this.commands++;
    for (const hook of this.commandHooks) hook(this.ctx, command, quote, id);
    return id === undefined ? { ok: true } : { ok: true, id };
  }

  /** Ein Simulationsschritt von dt Spielsekunden. */
  step(dt: number): void {
    // Nach dem Saisonende steht die Simulation, bis der Spieler entscheidet.
    if (this.state.season.ended) return;
    this.state.time += dt;
    for (const system of this.systems) system.tick(this.ctx, dt);
    this.changes++;
  }

  /** Zählt jede Änderung am Zustand; für „ungespeicherte Änderungen“. */
  get revision(): number {
    return this.changes;
  }

  /** Zählt nur ausgeführte Kommandos (nicht die Simulationsschritte); für die Bau-Vorschau, die nur dann neu rechnen muss. */
  get commandRevision(): number {
    return this.commands;
  }

  dispose(): void {
    this.events.clear();
  }
}

const speedHandler: CommandHandler<'setSpeed'> = {
  type: 'setSpeed',
  quote: (_ctx, command) =>
    GAME_SPEEDS.includes(command.speed) ? { ok: true, cost: 0 } : { ok: false, cost: 0, reason: 'Unbekanntes Tempo' },
  apply: (ctx, command) => {
    ctx.state.speed = command.speed;
    ctx.events.emit({ type: 'speedChanged', speed: command.speed });
    return undefined;
  },
};
