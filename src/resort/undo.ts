// Rückgängig für die letzte Bauaktion (Kommando undoLastBuild). Reine Simulation ohne Three.js und DOM.
// Die Merkinformation (was, wie viel bezahlt, wann) liegt im Speicher des Resort-Moduls, nicht im Spielzustand:
// kein neues Zustandsfeld, kein Einfluss auf Speichern, Laden und Fingerabdruck. Nach dem Laden gibt es kein Rückgängig.
import type { Command, CommandType, Quote } from '../core/commands';
import type { CommandHandler, SimContext, SimModule } from '../core/game';
import type { Id } from '../core/state';
import { findTarget, type DemolishTarget } from './demolish';
import { removeTarget, revertLiftLeveling } from './handlers';

/** So lange (Spielsekunden) nach dem Bau lässt sich der Bau rückgängig machen. */
export const UNDO_WINDOW_SECONDS = 3600;

export const NOTHING_TO_UNDO_REASON = 'Nichts zum Rückgängigmachen';
export const UNDO_TOO_LATE_REASON = 'Zu spät – nur direkt nach dem Bau';

/** Kommandos, die die letzte Bauaktion nicht ungültig machen: sie ändern nichts an Anlagen oder Geld. */
const NEUTRAL_COMMANDS: readonly CommandType[] = ['setSpeed', 'renameObject', 'setTicketPrice'];

/** Kommando → Art der Anlage, die es baut. */
const BUILD_KINDS: Readonly<Partial<Record<CommandType, UndoEntry['kind']>>> = {
  buildLift: 'lift',
  buildPiste: 'piste',
  buildHut: 'hut',
  buildGarage: 'garage',
  buildHotel: 'hotel',
};

export interface UndoEntry {
  kind: 'lift' | 'piste' | 'hut' | 'garage' | 'hotel';
  id: Id;
  /** Der beim Bau abgebuchte Betrag in Euro (≥ 0). */
  paid: number;
  /** Spielzeit des Baus (`state.time`). */
  time: number;
}

/** Gemerkte letzte Bauaktion; höchstens eine. */
export interface UndoMemory {
  peek(): UndoEntry | null;
  clear(): void;
  /** Nach jedem erfolgreichen Kommando aufrufen: merkt sich einen Bau, alles andere (außer den neutralen) vergisst. */
  afterCommand(ctx: SimContext, command: Command, quote: Quote, id: Id | undefined): void;
}

export function createUndoMemory(): UndoMemory {
  let entry: UndoEntry | null = null;
  return {
    peek: () => entry,
    clear: () => {
      entry = null;
    },
    afterCommand(ctx, command, quote, id) {
      if (NEUTRAL_COMMANDS.includes(command.type)) return;
      const kind = BUILD_KINDS[command.type];
      entry = kind && id !== undefined ? { kind, id, paid: Math.max(0, quote.cost), time: ctx.state.time } : null;
    },
  };
}

function targetOf(ctx: SimContext, entry: UndoEntry): DemolishTarget | null {
  const { state } = ctx;
  return findTarget(state.lifts, state.pistes, entry.id, state.huts, state.parking, state.garages, state.hotels);
}

/** Handler für undoLastBuild; `cost` der Prüfung ist negativ (Erstattung), wie beim Abriss. */
export function createUndoHandler(memory: UndoMemory): CommandHandler<'undoLastBuild'> {
  return {
    type: 'undoLastBuild',
    quote: (ctx) => {
      const entry = memory.peek();
      if (!entry || !targetOf(ctx, entry)) return { ok: false, cost: 0, reason: NOTHING_TO_UNDO_REASON };
      if (ctx.state.time - entry.time > UNDO_WINDOW_SECONDS) return { ok: false, cost: 0, reason: UNDO_TOO_LATE_REASON };
      return { ok: true, cost: -entry.paid };
    },
    apply: (ctx, _command, quote) => {
      const entry = memory.peek();
      const target = entry ? targetOf(ctx, entry) : null;
      if (!entry || !target) return undefined;
      // Der Eintrag ist verbraucht: höchstens einmal erstatten.
      memory.clear();
      if (!removeTarget(ctx.state, target)) return undefined;
      // Die Herrichtung des Geländes unter den Stationen gehört zum Liftbau und wird mit zurückgenommen.
      if (target.kind === 'lift') revertLiftLeveling(ctx, entry.id);
      ctx.events.emit({
        type: 'buildUndone',
        targetId: entry.id,
        kind: entry.kind,
        refund: -quote.cost,
        ...(target.kind === 'lift' ? { bottom: target.lift.bottom, top: target.lift.top, ...(target.lift.middle ? { middle: target.lift.middle } : {}) } : {}),
      });
      return undefined;
    },
  };
}

/** Anbindung an das Resort-Modul: Handler und Hook `onCommand` teilen sich den Speicher. */
export function createUndo(): Pick<SimModule, 'onCommand'> & { handler: CommandHandler<'undoLastBuild'>; memory: UndoMemory } {
  const memory = createUndoMemory();
  return { memory, handler: createUndoHandler(memory), onCommand: (ctx, command, quote, id) => memory.afterCommand(ctx, command, quote, id) };
}
