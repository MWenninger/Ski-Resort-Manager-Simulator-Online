// Fassade: die Zustandsmaschine der Bau-Werkzeuge liegt inzwischen in tool-controller.ts (Zustand, Klicks, Kommandos),
// die Vorschau-Berechnung in tool-preview.ts. Diese Datei hält die alten Importpfade (Tests, ui) stabil.
export { ToolController, type ToolOutcome } from './tool-controller';
export {
  connectionNote,
  EDIT_GRAB_RADIUS,
  MIN_PISTE_POINTS,
  PREVIEW_ID,
  STROKE_MAX_POINTS,
  STROKE_MIN_SPACING,
  STROKE_TOLERANCE,
  type PreviewStatus,
  type ToolHost,
  type ToolPreview,
} from './tool-preview';
