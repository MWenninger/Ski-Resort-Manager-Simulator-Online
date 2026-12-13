// Klang der Sitzung: Web Audio; die Einzeltöne und das Schneegeräusch beim Fahren (gefiltertes Rauschen nach Tempo und Untergrund, snowMix) sind synthetisch, nur das Lift- und Seilgeräusch ist eine optionale Aufnahme.
// Das Lift- und Seilgeräusch ist eine echte Aufnahme (public/audio/lift-loop.ogg; die Datei liegt nicht im Repository, ohne sie bleibt es still) als Dauerschleife und wird nach Spielzustand und Kamera gemischt (src/app/audio-mix.ts);
// Bau-, Abriss- und Tagesende-Geräusche (der Klick steht in click-sound.ts und gilt überall) sind kurze Einzeltöne auf Ereignisse.
// Ton startet erst nach der ersten Eingabe (Autoplay-Regel der Browser). Lautstärke und Stummschaltung kommen aus den
// Einstellungen (settings.ts, Fenster in src/ui/settings-panel.ts). Liest nur den Zustand, schreibt nie hinein.
import { Rng, type RngHolder } from '../core/rng';
import type { ViewFactory } from './view';
import { liftLevel, snowMix, windMix, SNOW_SILENCE, WIND_SILENCE, type SnowLayer, type WindMixResult } from './audio-mix';
import { getSettings, onSettingsChange } from './settings';

/** So schnell folgt das Liftgeräusch dem Ziel (Zeitkonstante in Sekunden). */
const MIX_SMOOTHING = 0.4;
/** Echte Liftaufnahme (Schleife). Liegt sie unter public/audio/, wird sie abgespielt; sonst gibt es kein Liftgeräusch. */
/** So schnell folgt das Schneegeräusch den Messwerten des Fahrers (Zeitkonstante in Sekunden). */
const SNOW_SMOOTHING = 0.15;
const LIFT_SAMPLE = `${import.meta.env.BASE_URL}audio/lift-loop.ogg`;

/** Zwei Sekunden Rauschen (Seed-Zufall, nie Math.random), nahtlos als Schleife. */
function noiseBuffer(audio: AudioContext, seed: number): AudioBuffer {
  const holder: RngHolder = { rngState: seed | 0 };
  const rng = new Rng(holder);
  const length = audio.sampleRate * 2;
  const buffer = audio.createBuffer(1, length, audio.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = rng.next() * 2 - 1;
  return buffer;
}

interface SnowChannel {
  readonly filter: BiquadFilterNode;
  readonly gain: GainNode;
}

class Engine {
  readonly audio: AudioContext;
  private readonly master: GainNode;
  private readonly liftGain: GainNode;
  private readonly noise: AudioBuffer;
  private readonly snowBase: SnowChannel;
  private readonly snowScratch: SnowChannel;
  private readonly windChannel: SnowChannel;
  private readonly edgeChannel: SnowChannel;
  private readonly nodes: AudioNode[] = [];

  constructor(seed: number, volume: number) {
    this.audio = new AudioContext();
    const audio = this.audio;
    this.master = audio.createGain();
    this.master.gain.value = volume;
    this.master.connect(audio.destination);
    this.noise = noiseBuffer(audio, seed ^ 0x5eed);

    // Lift und Seil: echte Aufnahme als Schleife, falls vorhanden (siehe LIFT_SAMPLE); sonst bleibt der Lift still.
    this.liftGain = this.layer();
    void this.loadLift();

    // Schneegeräusch beim Fahren: zwei Rauschschichten (Zischen, Kratzen) mit je eigenem Band, still bis der Fahrmodus sie öffnet.
    this.snowBase = this.snowChannel(noiseBuffer(audio, seed ^ 0x5a0f));
    this.snowScratch = this.snowChannel(noiseBuffer(audio, seed ^ 0xc4a7));
    // Wind und Kantengeräusch mit dem Tempo (windMix).
    this.windChannel = this.snowChannel(noiseBuffer(audio, seed ^ 0x71d3));
    this.edgeChannel = this.snowChannel(noiseBuffer(audio, seed ^ 0xe9b1));
  }

  /** Dauerrauschen durch ein Bandfilter und einen Lautstärkeregler (Gain 0 = still). */
  private snowChannel(buffer: AudioBuffer): SnowChannel {
    const audio = this.audio;
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const filter = audio.createBiquadFilter();
    filter.type = 'bandpass';
    const gain = this.layer();
    source.connect(filter).connect(gain);
    source.start();
    this.nodes.push(source, filter);
    return { filter, gain };
  }

  /** Setzt die Zielwerte des Schneegeräuschs, weich geglättet. */
  setSnow(mix: { readonly base: SnowLayer; readonly scratch: SnowLayer }): void {
    const now = this.audio.currentTime;
    for (const [channel, layer] of [
      [this.snowBase, mix.base],
      [this.snowScratch, mix.scratch],
    ] as const) {
      channel.gain.gain.setTargetAtTime(layer.gain, now, SNOW_SMOOTHING);
      channel.filter.frequency.setTargetAtTime(layer.frequency, now, SNOW_SMOOTHING);
      channel.filter.Q.setTargetAtTime(layer.q, now, SNOW_SMOOTHING);
    }
  }

  /** Setzt die Zielwerte von Wind und Kantengeräusch, weich geglättet. */
  setWind(mix: WindMixResult): void {
    const now = this.audio.currentTime;
    for (const [channel, layer] of [
      [this.windChannel, mix.wind],
      [this.edgeChannel, mix.edge],
    ] as const) {
      channel.gain.gain.setTargetAtTime(layer.gain, now, SNOW_SMOOTHING);
      channel.filter.frequency.setTargetAtTime(layer.frequency, now, SNOW_SMOOTHING);
      channel.filter.Q.setTargetAtTime(layer.q, now, SNOW_SMOOTHING);
    }
  }

  /** Lädt die Liftaufnahme (kurze Schleife) und lässt sie in Dauerschleife laufen; fehlt die Datei, passiert nichts. */
  private async loadLift(): Promise<void> {
    try {
      const response = await fetch(LIFT_SAMPLE);
      const type = response.headers.get('content-type') ?? '';
      if (!response.ok || type.includes('text/html')) return; // Entwicklungsserver liefert für fehlende Dateien die Startseite.
      const buffer = await this.audio.decodeAudioData(await response.arrayBuffer());
      const source = this.audio.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.connect(this.liftGain);
      source.start();
      this.nodes.push(source);
    } catch {
      // Keine oder nicht lesbare Datei: still bleiben.
    }
  }

  private layer(): GainNode {
    const gain = this.audio.createGain();
    gain.gain.value = 0;
    gain.connect(this.master);
    this.nodes.push(gain);
    return gain;
  }

  setVolume(volume: number, muted: boolean): void {
    this.master.gain.setTargetAtTime(muted ? 0 : volume, this.audio.currentTime, 0.05);
  }

  setMix(lift: number): void {
    this.liftGain.gain.setTargetAtTime(lift, this.audio.currentTime, MIX_SMOOTHING);
  }

  /** Kurzer Ton mit Abfall; `to` lässt die Tonhöhe gleiten. */
  private tone(frequency: number, to: number, seconds: number, volume: number, type: OscillatorType, delay = 0): void {
    const audio = this.audio;
    const start = audio.currentTime + delay;
    const osc = audio.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, start);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), start + seconds);
    const gain = audio.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
    osc.connect(gain).connect(this.master);
    osc.start(start);
    osc.stop(start + seconds + 0.05);
  }

  /** Kurzer Rauschstoß durch einen Tiefpass (Aufprall, Staub). */
  private burst(seconds: number, cutoff: number, volume: number, delay = 0): void {
    const audio = this.audio;
    const start = audio.currentTime + delay;
    const source = audio.createBufferSource();
    source.buffer = this.noise;
    const filter = audio.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff, start);
    filter.frequency.exponentialRampToValueAtTime(Math.max(80, cutoff / 4), start + seconds);
    const gain = audio.createGain();
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(start, 0.3);
    source.stop(start + seconds + 0.05);
  }

  build(): void {
    this.tone(150, 55, 0.22, 0.5, 'sine');
    this.burst(0.18, 1400, 0.25);
    this.tone(660, 660, 0.12, 0.1, 'triangle', 0.1);
  }

  demolish(): void {
    this.burst(0.7, 1800, 0.5);
    this.tone(90, 35, 0.5, 0.4, 'sine');
  }

  /** Drei weiche Töne zum Tagesende. */
  chime(): void {
    [523, 659, 784].forEach((f, i) => this.tone(f, f, 0.9, 0.12, 'sine', i * 0.16));
  }

  dispose(): void {
    for (const node of this.nodes) {
      if (node instanceof AudioScheduledSourceNode) {
        try {
          node.stop();
        } catch {
          // schon gestoppt
        }
      }
      node.disconnect();
    }
    void this.audio.close();
  }
}

export const createAudioView: ViewFactory = (ctx) => {
  const { game, terrain, camera, drive } = ctx;
  let engine: Engine | null = null;
  const offSettings = onSettingsChange((settings) => engine?.setVolume(settings.volume, settings.muted));

  // Der Ton startet erst nach der ersten Eingabe (Autoplay-Regel der Browser).
  const start = (): void => {
    if (!engine) {
      try {
        const settings = getSettings();
        engine = new Engine(game.state.seed, settings.muted ? 0 : settings.volume);
      } catch {
        return; // Kein Web Audio: still bleiben.
      }
    }
    if (engine.audio.state === 'suspended') void engine.audio.resume();
  };
  const onPointer = (): void => start();
  const onKey = (): void => start();
  document.addEventListener('pointerdown', onPointer, true);
  document.addEventListener('keydown', onKey, true);

  const offEvents = game.events.onAny((event) => {
    if (!engine) return;
    switch (event.type) {
      case 'liftBuilt':
      case 'pisteBuilt':
      case 'hutBuilt':
      case 'hutUpgraded':
      case 'garageBuilt':
      case 'hotelBuilt':
      case 'hotelUpgraded':
      case 'terrainShaped':
      case 'liftUpgraded':
      case 'parkingUpgraded':
        engine.build();
        break;
      case 'demolished':
      case 'buildUndone':
        engine.demolish();
        break;
      case 'dayEnded':
        engine.chime();
        break;
      default:
        break;
    }
  });

  return {
    name: 'audio',
    update() {
      if (!engine) return;
      const state = game.state;
      const { x, y, z } = camera.position;
      let nearest: number | null = null;
      for (const lift of state.lifts) {
        for (const point of [lift.bottom, lift.top]) {
          const dx = point.x - x;
          const dy = terrain.heightAt(point.x, point.z) - y;
          const dz = point.z - z;
          const d = Math.hypot(dx, dy, dz);
          if (nearest === null || d < nearest) nearest = d;
        }
      }
      engine.setSnow(drive.active ? snowMix(drive.telemetry, true) : SNOW_SILENCE);
      engine.setWind(drive.active ? windMix(drive.telemetry, true) : WIND_SILENCE);
      engine.setMix(liftLevel({ lifts: state.lifts.length, nearestLift: nearest, speed: state.speed }));
    },
    dispose() {
      offEvents();
      offSettings();
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey, true);
      engine?.dispose();
      engine = null;
    },
  };
};
