// Erkennung von Geräten nur mit Touch-Bedienung (Handy, Tablet ohne Maus): Das Spiel braucht Maus und Tastatur
// (Kamera, Bau-Werkzeuge, Tasten) und läuft dort nicht richtig. Die Erkennung ist eine reine Funktion der Signale (testbar).

export interface DeviceSignals {
  /** Das Hauptzeigegerät ist grob (Finger): CSS `(pointer: coarse)`. */
  coarsePrimary: boolean;
  /** Irgendein angeschlossenes Zeigegerät ist fein (Maus, Trackpad): CSS `(any-pointer: fine)`. */
  anyFine: boolean;
  /** Kennung des Browsers nennt ein Handy (Android, iPhone, „Mobile“). */
  mobileUserAgent: boolean;
  /** Zahl gleichzeitiger Berührungspunkte (`navigator.maxTouchPoints`); fehlt = 0. Das iPad meldet sich als Mac, hat aber 5. */
  touchPoints?: number;
  /** Kennung des Browsers nennt ein iPad oder einen Mac (Safari auf dem iPad gibt sich als Mac aus). */
  appleUserAgent?: boolean;
}

/** Gerät ohne Maus und Trackpad, das nach Handy oder Tablet aussieht. Rechner mit Touchscreen und Maus bleiben erlaubt. */
export function isTouchOnlyDevice(signals: DeviceSignals): boolean {
  return !signals.anyFine && (signals.coarsePrimary || signals.mobileUserAgent);
}

/**
 * Tablet (iPad, auch mit Tastatur und Trackpad): ein Apple-Gerät mit Berührungsbildschirm (kein Mac hat einen) oder ein Gerät, dessen
 * Hauptzeiger der Finger ist. Für den Standard der Grafikstufe („mittel“), nicht für die Sperre.
 */
export function isTablet(signals: DeviceSignals): boolean {
  if (signals.mobileUserAgent && !signals.appleUserAgent) return false;
  return ((signals.touchPoints ?? 0) > 1 && signals.appleUserAgent === true) || signals.coarsePrimary;
}

/** Liest die Signale aus dem Browser. */
export function readDeviceSignals(win: Window = window): DeviceSignals {
  const matches = (query: string): boolean => typeof win.matchMedia === 'function' && win.matchMedia(query).matches;
  return {
    coarsePrimary: matches('(pointer: coarse)'),
    anyFine: matches('(any-pointer: fine)'),
    mobileUserAgent: /Android|iPhone|iPod|Mobile/i.test(win.navigator.userAgent),
    touchPoints: win.navigator.maxTouchPoints ?? 0,
    appleUserAgent: /iPad|Macintosh/i.test(win.navigator.userAgent),
  };
}

/** Meldung statt Spiel; „Trotzdem versuchen“ startet das Spiel, falls die Erkennung irrt (z. B. Tablet mit Tastatur). */
export function showTouchOnlyNotice(host: HTMLElement, onContinue: () => void): void {
  const backdrop = document.createElement('div');
  backdrop.className = 'dialog-backdrop device-backdrop';
  const box = document.createElement('div');
  box.className = 'dialog';
  box.setAttribute('role', 'dialog');
  const heading = document.createElement('h2');
  heading.textContent = 'Nur für Computer';
  const text = document.createElement('p');
  text.textContent =
    'Ski-Sim wird mit Maus (oder Trackpad) und Tastatur gespielt. Auf dem iPad geht es mit Tastatur und Trackpad, zum Beispiel einem Magic Keyboard; nur mit den Fingern läuft es nicht richtig.';
  const row = document.createElement('div');
  row.className = 'dialog-buttons';
  const anyway = document.createElement('button');
  anyway.type = 'button';
  anyway.className = 'btn';
  anyway.textContent = 'Trotzdem versuchen';
  anyway.addEventListener('click', () => {
    backdrop.remove();
    onContinue();
  });
  row.append(anyway);
  box.append(heading, text, row);
  backdrop.append(box);
  host.append(backdrop);
}
