// Erkennung von Geräten nur mit Touch-Bedienung (Handy, Tablet ohne Maus): Das Spiel braucht Maus und Tastatur
// (Kamera, Bau-Werkzeuge, Tasten) und läuft dort nicht richtig. Die Erkennung ist eine reine Funktion der Signale (testbar).

export interface DeviceSignals {
  /** Das Hauptzeigegerät ist grob (Finger): CSS `(pointer: coarse)`. */
  coarsePrimary: boolean;
  /** Irgendein angeschlossenes Zeigegerät ist fein (Maus, Trackpad): CSS `(any-pointer: fine)`. */
  anyFine: boolean;
  /** Kennung des Browsers nennt ein Handy (Android, iPhone, „Mobile“). */
  mobileUserAgent: boolean;
}

/** Gerät ohne Maus und Trackpad, das nach Handy oder Tablet aussieht. Rechner mit Touchscreen und Maus bleiben erlaubt. */
export function isTouchOnlyDevice(signals: DeviceSignals): boolean {
  return !signals.anyFine && (signals.coarsePrimary || signals.mobileUserAgent);
}

/** Liest die Signale aus dem Browser. */
export function readDeviceSignals(win: Window = window): DeviceSignals {
  const matches = (query: string): boolean => typeof win.matchMedia === 'function' && win.matchMedia(query).matches;
  return {
    coarsePrimary: matches('(pointer: coarse)'),
    anyFine: matches('(any-pointer: fine)'),
    mobileUserAgent: /Android|iPhone|iPod|Mobile/i.test(win.navigator.userAgent),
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
    'Ski-Sim wird mit Maus und Tastatur gespielt und läuft auf Handy und Tablet nicht richtig. Bitte öffne die Seite an einem Computer.';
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
