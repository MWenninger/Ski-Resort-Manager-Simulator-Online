// Klick-Ton für alle Knöpfe der Anwendung (Hauptmenü, Dialoge, Spielsitzung).
// Läuft über die ganze Programmzeit, unabhängig von der Spielsitzung: ein eigener kleiner Audiokontext, der erst
// nach der ersten Eingabe entsteht (Autoplay-Regel der Browser). Lautstärke, Stumm und „Klick-Ton“ kommen aus den Einstellungen (settings.ts).
import { getSettings } from './settings';

/** Voller Klick: dumpfer Körper (Sinus fällt 240 → 90 Hz), Oberton (Dreieck) und kurzer weicher Anschlag (Rauschen). */
function playClick(audio: AudioContext, destination: AudioNode): void {
  const t = audio.currentTime;
  const tone = (from: number, to: number, seconds: number, volume: number, type: OscillatorType): void => {
    const osc = audio.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + seconds);
    const gain = audio.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    osc.connect(gain).connect(destination);
    osc.start(t);
    osc.stop(t + seconds + 0.05);
  };
  tone(240, 90, 0.11, 0.45, 'sine');
  tone(480, 180, 0.06, 0.18, 'triangle');
  // Anschlag: 40 ms Rauschen (feste Folge, kein Zufall nötig) durch einen Tiefpass.
  const length = Math.ceil(audio.sampleRate * 0.04);
  const buffer = audio.createBuffer(1, length, audio.sampleRate);
  const data = buffer.getChannelData(0);
  let state = 12345;
  for (let i = 0; i < length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) | 0;
    data[i] = (state / 2147483648) * (1 - i / length);
  }
  const noise = audio.createBufferSource();
  noise.buffer = buffer;
  const filter = audio.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 3200;
  const gain = audio.createGain();
  gain.gain.value = 0.12;
  noise.connect(filter).connect(gain).connect(destination);
  noise.start(t);
}

/** Hängt den Klick-Ton an alle Knöpfe der Seite. Gibt die Abmeldung zurück. */
export function installClickSound(): () => void {
  let audio: AudioContext | null = null;
  let master: GainNode | null = null;
  const onPointer = (event: PointerEvent): void => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest('button');
    if (!button || button.disabled) return;
    const settings = getSettings();
    if (settings.muted || !settings.click) return;
    try {
      if (!audio || !master) {
        audio = new AudioContext();
        master = audio.createGain();
        master.connect(audio.destination);
      }
      if (audio.state === 'suspended') void audio.resume();
      master.gain.value = settings.volume;
      playClick(audio, master);
    } catch {
      // Kein Web Audio: still bleiben.
    }
  };
  document.addEventListener('pointerdown', onPointer, true);
  return () => {
    document.removeEventListener('pointerdown', onPointer, true);
    void audio?.close();
  };
}
