// Stellgrößen der Fahrphysik (rein). Alle Zahlen des Fahrgefühls an einer Stelle, damit sie leicht anzupassen sind.
// Tempo wird über Zieltempi in m/s eingestellt; die Widerstandsbeiwerte werden daraus abgeleitet (unten).

/** Erdbeschleunigung (m/s²). */
export const GRAVITY = 9.81;

// --- Reibung ---

/** Gleitreibung auf der Piste. */
export const PISTE_FRICTION = 0.04;
/** Gleitreibung abseits der Piste (Tiefschnee). */
export const OFF_PISTE_FRICTION = 0.07;

// --- Höchsttempo (daraus folgt der Luftwiderstand) ---

/** Gefälle, auf dem die Zieltempi gelten (40 % = Grenze rot/schwarz, `RED_MAX_SLOPE`). */
export const REFERENCE_SLOPE = 0.4;
/** Endtempo in der Hocke auf der Piste am Bezugsgefälle (m/s; 41,7 m/s = rund 150 km/h). */
export const TUCK_TOP_SPEED = 41.7;
/** Endtempo aufrecht auf der Piste am Bezugsgefälle (m/s; rund 61 km/h). */
export const UPRIGHT_TOP_SPEED = 17;
/** Endtempo abseits der Piste als Anteil des Pistentempos (Tiefschnee wirkt nur leicht). */
export const OFF_PISTE_TOP_SPEED_RATIO = 0.85;
/** Harte Obergrenze des Tempos (m/s, rund 122 km/h), damit sehr steile Hänge (Fels) nicht darüber hinaus schießen. */
export const MAX_SPEED = 41.7;

// --- Lenken und Halt ---

/** Drehrate der Ski im Stand bzw. sehr langsam (rad/s). */
export const TURN_RATE_SLOW = 2.4;
/** Tempo, bei dem die Drehrate auf die Hälfte gefallen ist (m/s); Drehrate = TURN_RATE_SLOW · ref / (ref + v). */
export const TURN_SPEED_REF = 10;
/**
 * Ab diesem Tempo (m/s, 80 km/h) wächst der Kurvenradius nicht weiter: Kantenhalt und Drehrate steigen dann
 * mit dem Tempo so, dass der engste Bogen bei vollem Lenken so groß bleibt wie bei 80 km/h (aufrecht ~49 m, Hocke ~62 m).
 */
export const CARVE_CAP_SPEED = 80 / 3.6;
/** Über `CARVE_CAP_SPEED` verlangt volles Lenken so viel mehr als der Kantenhalt (leichtes Überdrehen wie darunter, es rutscht etwas). */
export const CARVE_CAP_OVERTURN = 1.2;
/** Drehrate in der Hocke als Anteil (Hocke lenkt träger). */
export const TUCK_TURN_FACTOR = 0.6;
/** Drehrate in der Luft als Anteil. */
export const AIR_TURN_FACTOR = 0.3;
/** Seitenführung rückwärts (über die Skienden): so viel Längs- und Quertempo nimmt der Ski je Sekunde weg (m/s²). */
export const GRIP_DECEL = 22;
/** Seitenführung auf Fels als Anteil (wenig Halt; gilt für Kante und Schlupf). */
export const ROCK_GRIP_FACTOR = 0.5;
/** Anteil der Quer-Energie, der beim Carven in Fahrt längs der Ski umgelenkt wird (Rest geht verloren): carven kostet kaum Tempo. */
export const CARVE_EFFICIENCY = 0.97;

/** Unter diesem Längstempo (m/s) wird nichts umgelenkt, oberhalb von CARVE_FULL_SPEED voll (weicher Übergang). */
export const CARVE_MIN_SPEED = 1;
export const CARVE_FULL_SPEED = 4;

// --- Carven, Rutschen, Sturz ---
// Die Lenkung dreht die Ski mit `turnRate`; um der Skirichtung zu folgen, braucht die Fahrt die Querbeschleunigung
// Längstempo × Drehrate (plus Hangabtrieb quer). Bis zum Kantenhalt `CARVE_GRIP` greift die Kante (Carven: die Querfahrt wird fast
// verlustfrei umgelenkt). Was darüber hinausgeht, rutscht: es bleibt echter Seitenschlupf, der mit SLIP_TAU abklingt und dabei Tempo
// vernichtet (Bremsen durch Überdrehen). Wird der Schlupf bei hohem Tempo zu groß, stürzt der Fahrer.

/** Querbeschleunigung (m/s²), die die Kante aufrecht auf der Piste hält, ohne zu rutschen (~1 g, Kantwinkel bis ~45°). */
export const CARVE_GRIP = 10;
/** Kantenhalt in der Hocke als Anteil (Kantwinkel bis ~39°); so verliert sauberes Carven in der Hocke nichts gegenüber Version 2.5.9. */
export const TUCK_GRIP_FACTOR = 0.8;
/** Kantenhalt abseits der Piste als Anteil (Tiefschnee). */
export const OFF_PISTE_GRIP_FACTOR = 0.85;
/** Zeitkonstante (s), mit der der Seitenschlupf beim Rutschen abklingt; größer = mehr Schlupf, weniger Bremswirkung je Schlupf. */
export const SLIP_TAU = 0.35;
/** Zusätzliche Bremse beim Rutschen (m/s²) bei vollem Schlupf (Schlupf / Tempo ≥ SKID_BRAKE_FULL_SLIP), anteilig darunter. */
export const SKID_BRAKE_DECEL = 5;
/** Schlupfverhältnis (Quertempo / Tempo), ab dem die Rutsch-Bremse voll wirkt. */
export const SKID_BRAKE_FULL_SLIP = 0.15;
/** Nach dem Sturz rutscht der Fahrer mit dieser Verzögerung (m/s²) ohne Lenkung aus. */
export const FALL_SLIDE_DECEL = 9;
/** Nach dem Sturz liegt der Fahrer mindestens so lange (s) und steht im Stand wieder auf. */
export const FALL_RECOVER_TIME = 1.5;
/** Spätestens nach dieser Zeit (s) steht der Fahrer auch ohne Stillstand auf (sehr steiler Fels, wo das Ausrutschen nie endet). */
export const FALL_MAX_TIME = 4;

// --- Bremsen und Stehen ---

/** Bremsen durch paralleles Querstellen der Ski (Schleuderbremse, kein Pflug): Verzögerung (m/s²); muss den Hangabtrieb am Bezugsgefälle (~3,6 m/s²) klar übertreffen. */
export const BRAKE_DECEL = 8;
/** Anlaufzeit der Bremse (s): die Verzögerung steigt mit `smoothstep` von 0 auf `BRAKE_DECEL`; der Fahrer schlittert noch ein Stück weiter, bevor er greift (nur Bremskraft, keine Richtungsänderung). */
export const BRAKE_RAMP_TIME = 0.25;
/** Unter diesem Tempo (m/s) mit gehaltener Bremse steht man fest. */
export const BRAKE_HOLD_SPEED = 0.5;

// --- Schieben mit Stöcken (Taste W unter PUSH_MAX_SPEED; darüber bedeutet W die Hocke) ---

/** Tempo (m/s), bis zu dem W mit den Stöcken schiebt; ab hier wird aus W die Hocke (rund 29 km/h). */
export const PUSH_MAX_SPEED = 8;
/**
 * Hysterese (m/s): wer in der Hocke ist, schiebt erst wieder, wenn das Tempo unter PUSH_MAX_SPEED − PUSH_RESUME_MARGIN fällt,
 * damit Pose und Wirkung an der Schwelle nicht flackern.
 */
export const PUSH_RESUME_MARGIN = 1.5;
/**
 * Beschleunigung der Stöcke (m/s²) in Skirichtung bei Tempo 0; sie nimmt mit dem Längstempo linear bis auf 0 bei PUSH_MAX_SPEED ab
 * (schnell schieben bringt weniger). Gemessen (Piste, bergauf, Dauerschieben): eben 5,9 m/s, 10 % Steigung 3,9 m/s, 15 % 2,9 m/s,
 * 20 % 1,8 m/s, ab ~25 % Steigung kommt man nicht mehr voran (abseits der Piste je etwa 0,7 bis 1 m/s weniger, ab 25 % Stillstand).
 */
export const PUSH_ACCEL = 3;
/** Takt der Schiebebewegung (Zyklen je Sekunde) für `RiderState.pushPhase`. */
export const PUSH_RATE = 1.1;

// --- Sprünge ---

/** Abhebe-Schwelle: Tempo weg von der neuen Bodenfläche (m/s), ab dem die Figur an einer Kuppe abhebt. */
export const LIFTOFF_NORMAL_SPEED = 2;

// --- Kurvenlage (nur Darstellung) ---

/** Größter Kantwinkel (rad, ~57°). */
export const MAX_EDGE_ANGLE = 1.0;
/** Wie schnell der Kantwinkel seinem Ziel folgt (1/s). */
export const EDGE_RESPONSE = 8;

// --- Rechenschritt und Rand ---

/** Längster interner Teilschritt (s). */
export const MAX_SUBSTEP = 1 / 120;
/** Längste Bildzeit, die verarbeitet wird (s); längere Bilder werden gekürzt. */
export const MAX_FRAME_DT = 0.1;
/** Abstand zum Kartenrand, an dem die Figur gehalten wird (m). */
export const EDGE_MARGIN = 1;
/** Abstand der Proben für die Flächennormale (m). */
export const NORMAL_SAMPLE = 0.25;

// --- Abgeleitete Widerstandsbeiwerte (nicht direkt anpassen) ---

/** Hangabtrieb minus Reibung je kg am Bezugsgefälle. */
function netAccelAtReference(friction: number): number {
  const cos = 1 / Math.hypot(1, REFERENCE_SLOPE);
  const sin = REFERENCE_SLOPE * cos;
  return GRAVITY * (sin - friction * cos);
}

/** Luftwiderstand je kg in der Hocke: k · v² (1/m). */
export const TUCK_DRAG = netAccelAtReference(PISTE_FRICTION) / (TUCK_TOP_SPEED * TUCK_TOP_SPEED);
/** Luftwiderstand je kg aufrecht (1/m). */
export const UPRIGHT_DRAG = netAccelAtReference(PISTE_FRICTION) / (UPRIGHT_TOP_SPEED * UPRIGHT_TOP_SPEED);
/** Zusatzfaktor auf den Luftwiderstand im Tiefschnee, so dass zusammen mit OFF_PISTE_FRICTION das Endtempo OFF_PISTE_TOP_SPEED_RATIO beträgt. */
export const OFF_PISTE_DRAG_FACTOR =
  netAccelAtReference(OFF_PISTE_FRICTION) / netAccelAtReference(PISTE_FRICTION) / (OFF_PISTE_TOP_SPEED_RATIO * OFF_PISTE_TOP_SPEED_RATIO);
