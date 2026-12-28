import { getAudioEngine } from './audioEngine';

/**
 * Opt-In Foreground Audio Lab (Zero AudioContext until explicitly toggled ON!)
 *
 * CRITICAL iOS SAFETY GUARANTEE:
 * - On cold boot and when `enabled === false` (the default), NO `AudioContext` is ever
 *   created or connected to the primary `<audio>` element.
 * - When toggled ON, connects `MediaElementAudioSourceNode` lazily ONCE and routes through
 *   a 10-band EQ + algorithmic stereo Convolver reverb (zero external `.wav` files).
 * - When toggled OFF, flattens EQ gains to `0`, reverb wet to `0`, `playbackRate = 1`,
 *   and `preservesPitch = true` cleanly without interrupting playback.
 * - The offline Study & Focus Ambient Soundscape Mixer uses its own separate lazy
 *   `AudioContext` (0 KB audio assets) so it works even with zero music tracks playing.
 */

export const EQ_FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;

export const EQ_LABELS = ['32', '64', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'] as const;

export type SpeedPresetId = 'normal' | 'slowed' | 'chill' | 'gym' | 'nightcore' | 'custom';
export type EqPresetId = 'flat' | 'gym_bass' | 'vocal' | 'late_night' | 'electronic' | 'custom';
export type AmbientSoundId = 'rain' | 'brown' | 'pink' | 'drone';

export interface SpeedPreset {
  id: Exclude<SpeedPresetId, 'custom'>;
  label: string;
  speed: number;
  reverbWet: number;
  pitchShift: boolean;
}

export const SPEED_PRESETS: SpeedPreset[] = [
  { id: 'normal', label: 'Normal (1.0x)', speed: 1.0, reverbWet: 0, pitchShift: false },
  { id: 'slowed', label: 'Slowed + Reverb (0.84x)', speed: 0.84, reverbWet: 0.35, pitchShift: true },
  { id: 'chill', label: 'Chill (0.90x)', speed: 0.9, reverbWet: 0.18, pitchShift: true },
  { id: 'gym', label: 'Gym Boost (1.12x)', speed: 1.12, reverbWet: 0, pitchShift: false },
  { id: 'nightcore', label: 'Nightcore (1.22x)', speed: 1.22, reverbWet: 0.08, pitchShift: true },
];

export const EQ_PRESETS: { id: Exclude<EqPresetId, 'custom'>; label: string; gains: number[] }[] = [
  { id: 'flat', label: 'Flat', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { id: 'gym_bass', label: 'Gym Bass Boost', gains: [6, 5.5, 4, 2, 0, 0, 1, 2, 3, 2.5] },
  { id: 'vocal', label: 'Vocal Clarity', gains: [-2, -1.5, -0.5, 1, 3, 4.5, 4, 2.5, 1, 0] },
  { id: 'late_night', label: 'Late Night', gains: [2.5, 2, 1, 0, -1, -1.5, -1, 0, 1, 1.5] },
  { id: 'electronic', label: 'Electronic', gains: [5, 4, 2, 0, -1.5, 0.5, 2.5, 3.5, 4, 4.5] },
];

export const AMBIENT_SOUNDS: { id: AmbientSoundId; label: string; subtitle: string }[] = [
  { id: 'rain', label: 'Soft Rain', subtitle: 'Filtered airy rain shower' },
  { id: 'brown', label: 'Deep Brown Noise', subtitle: 'Low-rumble study blanket' },
  { id: 'pink', label: 'Warm Pink Noise', subtitle: 'Balanced soft focus hiss' },
  { id: 'drone', label: '852 Hz Calm Drone', subtitle: 'Gentle breathing harmonic tone' },
];

export interface AudioLabSnapshot {
  enabled: boolean;
  speedPreset: SpeedPresetId;
  speed: number;
  pitchShift: boolean;
  reverbWet: number; // 0.0 to 0.70
  eqPreset: EqPresetId;
  eqGains: number[]; // 10 values, -12 to +12 dB
  activeAmbients: AmbientSoundId[];
  ambientVolume: number; // 0.0 to 1.0
  supported: boolean;
  graphConnected: boolean;
  error: string | null;
}

type AudioContextCtor = new () => AudioContext;

function getAudioContextConstructor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as Window & { webkitAudioContext?: AudioContextCtor };
  return window.AudioContext ?? w.webkitAudioContext ?? null;
}

function setPreservesPitch(audio: HTMLAudioElement, preserves: boolean): void {
  const el = audio as HTMLAudioElement & {
    preservesPitch?: boolean;
    mozPreservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
  };
  try {
    if ('preservesPitch' in el) el.preservesPitch = preserves;
    if ('webkitPreservesPitch' in el) el.webkitPreservesPitch = preserves;
    if ('mozPreservesPitch' in el) el.mozPreservesPitch = preserves;
  } catch {
    // Ignore unsupported browser flags
  }
}

/** Synthesizes a stereo decaying noise impulse response offline (zero external files). */
function createReverbImpulse(ctx: AudioContext, durationSec = 2.4, decay = 2.6): AudioBuffer {
  const sampleRate = ctx.sampleRate || 44100;
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(2, length, sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      const env = Math.pow(1 - i / length, decay);
      data[i] = (Math.random() * 2 - 1) * env;
    }
  }
  return buffer;
}

function createNoiseBuffer(ctx: AudioContext, kind: 'rain' | 'brown' | 'pink', seconds = 3): AudioBuffer {
  const sampleRate = ctx.sampleRate || 44100;
  const length = Math.max(1, Math.floor(sampleRate * seconds));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const out = buffer.getChannelData(0);

  if (kind === 'brown') {
    let lastOut = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.02 * white) / 1.02;
      out[i] = Math.max(-1, Math.min(1, lastOut * 3.4));
    }
  } else if (kind === 'pink') {
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      out[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11));
      b6 = white * 0.115926;
    }
  } else {
    // Soft rain noise (crisper filtered white noise)
    for (let i = 0; i < length; i++) {
      out[i] = (Math.random() * 2 - 1) * 0.55;
    }
  }
  return buffer;
}

interface AmbientNodes {
  stop: () => void;
}

const DEFAULT_SNAPSHOT: AudioLabSnapshot = {
  enabled: false,
  speedPreset: 'normal',
  speed: 1.0,
  pitchShift: false,
  reverbWet: 0,
  eqPreset: 'flat',
  eqGains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  activeAmbients: [],
  ambientVolume: 0.45,
  supported: true,
  graphConnected: false,
  error: null,
};

export class AudioLabController {
  private snapshot: AudioLabSnapshot = {
    ...DEFAULT_SNAPSHOT,
    supported: Boolean(getAudioContextConstructor()),
  };
  private listeners = new Set<() => void>();

  // Main DSP graph — strictly null until user explicitly toggles Audio Lab ON!
  private dspCtx: AudioContext | null = null;
  private sourceNode: MediaElementAudioSourceNode | null = null;
  private eqFilters: BiquadFilterNode[] = [];
  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;

  // Separate offline ambient soundscape AudioContext — strictly null until user starts a sound!
  private ambientCtx: AudioContext | null = null;
  private ambientMaster: GainNode | null = null;
  private activeAmbientNodes = new Map<AmbientSoundId, AmbientNodes>();

  getSnapshot = (): AudioLabSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Used by unit tests to prove zero AudioContext exists while Audio Lab is OFF. */
  hasAudioContext(): boolean {
    return this.dspCtx !== null || this.ambientCtx !== null;
  }

  hasDspGraph(): boolean {
    return this.dspCtx !== null && this.sourceNode !== null;
  }

  private emit(patch: Partial<AudioLabSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        // Never break audio
      }
    }
  }

  private ensureDspGraph(): boolean {
    if (this.dspCtx && this.sourceNode) {
      if (this.dspCtx.state === 'suspended') {
        void this.dspCtx.resume().catch(() => {});
      }
      return true;
    }

    const Ctor = getAudioContextConstructor();
    if (!Ctor) {
      this.emit({ supported: false, error: 'Web Audio API is not supported in this browser.' });
      return false;
    }

    try {
      const ctx = new Ctor();
      const audioEl = getAudioEngine().getAudioElement();
      const source = ctx.createMediaElementSource(audioEl);

      // 10-band EQ chain
      const filters = EQ_FREQUENCIES.map((freq, idx) => {
        const filter = ctx.createBiquadFilter();
        filter.type =
          idx === 0 ? 'lowshelf' : idx === EQ_FREQUENCIES.length - 1 ? 'highshelf' : 'peaking';
        filter.frequency.value = freq;
        filter.Q.value = idx === 0 || idx === EQ_FREQUENCIES.length - 1 ? 0.7 : 1.1;
        filter.gain.value = 0;
        return filter;
      });

      let prev: AudioNode = source;
      for (const f of filters) {
        prev.connect(f);
        prev = f;
      }

      // Parallel Dry / Wet Convolver Reverb
      const dryGain = ctx.createGain();
      const wetGain = ctx.createGain();
      const convolver = ctx.createConvolver();
      convolver.buffer = createReverbImpulse(ctx);
      dryGain.gain.value = 1;
      wetGain.gain.value = 0;

      prev.connect(dryGain);
      dryGain.connect(ctx.destination);

      prev.connect(convolver);
      convolver.connect(wetGain);
      wetGain.connect(ctx.destination);

      this.dspCtx = ctx;
      this.sourceNode = source;
      this.eqFilters = filters;
      this.dryGain = dryGain;
      this.wetGain = wetGain;

      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }

      this.emit({ graphConnected: true, error: null });
      return true;
    } catch (err) {
      this.emit({
        error: err instanceof Error ? err.message : 'Unable to enable Audio Lab graph.',
      });
      return false;
    }
  }

  private applyDspToHardware(): void {
    const audioEl = (() => {
      try {
        return getAudioEngine().getAudioElement();
      } catch {
        return null;
      }
    })();

    if (!this.snapshot.enabled) {
      // Flat bypass: preserve native playback cleanly
      if (audioEl) {
        try {
          audioEl.playbackRate = 1;
          setPreservesPitch(audioEl, true);
        } catch {
          // Ignore
        }
      }
      for (const f of this.eqFilters) f.gain.value = 0;
      if (this.dryGain) this.dryGain.gain.value = 1;
      if (this.wetGain) this.wetGain.gain.value = 0;
      return;
    }

    if (audioEl) {
      try {
        audioEl.playbackRate = this.snapshot.speed;
        setPreservesPitch(audioEl, !this.snapshot.pitchShift);
      } catch {
        // Ignore
      }
    }

    this.eqFilters.forEach((f, idx) => {
      f.gain.value = this.snapshot.eqGains[idx] ?? 0;
    });

    const wet = Math.max(0, Math.min(0.7, this.snapshot.reverbWet));
    if (this.wetGain) this.wetGain.gain.value = wet;
    if (this.dryGain) this.dryGain.gain.value = 1 - wet * 0.35;
  }

  setEnabled(enabled: boolean): void {
    if (enabled === this.snapshot.enabled) return;
    if (enabled) {
      const ok = this.ensureDspGraph();
      if (!ok) {
        this.emit({ enabled: false });
        return;
      }
    }
    this.emit({ enabled, error: null });
    this.applyDspToHardware();
  }

  applySpeedPreset(presetId: Exclude<SpeedPresetId, 'custom'>): void {
    const preset = SPEED_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    this.emit({
      speedPreset: preset.id,
      speed: preset.speed,
      reverbWet: preset.reverbWet,
      pitchShift: preset.pitchShift,
    });
    if (this.snapshot.enabled) this.applyDspToHardware();
  }

  setSpeed(speed: number): void {
    const clamped = Math.max(0.7, Math.min(1.4, Math.round(speed * 100) / 100));
    this.emit({ speed: clamped, speedPreset: 'custom' });
    if (this.snapshot.enabled) this.applyDspToHardware();
  }

  setPitchShift(pitchShift: boolean): void {
    this.emit({ pitchShift });
    if (this.snapshot.enabled) this.applyDspToHardware();
  }

  setReverbWet(wet: number): void {
    const clamped = Math.max(0, Math.min(0.7, Math.round(wet * 100) / 100));
    this.emit({ reverbWet: clamped });
    if (this.snapshot.enabled) this.applyDspToHardware();
  }

  applyEqPreset(presetId: Exclude<EqPresetId, 'custom'>): void {
    const preset = EQ_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    this.emit({ eqPreset: preset.id, eqGains: [...preset.gains] });
    if (this.snapshot.enabled) this.applyDspToHardware();
  }

  setEqBand(index: number, db: number): void {
    if (index < 0 || index >= EQ_FREQUENCIES.length) return;
    const clamped = Math.max(-12, Math.min(12, Math.round(db * 2) / 2));
    const next = [...this.snapshot.eqGains];
    next[index] = clamped;
    this.emit({ eqPreset: 'custom', eqGains: next });
    if (this.snapshot.enabled) this.applyDspToHardware();
  }

  /* ------------------------------------------------------------------------
   * 100% Offline Study & Focus Ambient Soundscape Mixer (0 KB audio files)
   * ---------------------------------------------------------------------- */

  private ensureAmbientCtx(): AudioContext | null {
    if (this.ambientCtx && this.ambientMaster) {
      if (this.ambientCtx.state === 'suspended') {
        void this.ambientCtx.resume().catch(() => {});
      }
      return this.ambientCtx;
    }
    const Ctor = getAudioContextConstructor();
    if (!Ctor) {
      this.emit({ error: 'Web Audio API is not available for ambient soundscapes.' });
      return null;
    }
    const ctx = new Ctor();
    const master = ctx.createGain();
    master.gain.value = this.snapshot.ambientVolume;
    master.connect(ctx.destination);
    this.ambientCtx = ctx;
    this.ambientMaster = master;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    return ctx;
  }

  toggleAmbient(id: AmbientSoundId): void {
    if (this.activeAmbientNodes.has(id)) {
      this.stopAmbientSound(id);
      return;
    }

    const ctx = this.ensureAmbientCtx();
    if (!ctx || !this.ambientMaster) {
      // Still track requested state cleanly in non-Web-Audio environments? No, report cleanly.
      return;
    }

    const nodes = this.createAmbientSource(ctx, this.ambientMaster, id);
    this.activeAmbientNodes.set(id, nodes);
    this.emit({ activeAmbients: Array.from(this.activeAmbientNodes.keys()), error: null });
  }

  private createAmbientSource(
    ctx: AudioContext,
    dest: GainNode,
    id: AmbientSoundId,
  ): AmbientNodes {
    if (id === 'drone') {
      const oscMain = ctx.createOscillator();
      const oscSub = ctx.createOscillator();
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      const droneGain = ctx.createGain();

      oscMain.type = 'sine';
      oscMain.frequency.value = 852;
      oscSub.type = 'sine';
      oscSub.frequency.value = 426;

      droneGain.gain.value = 0.08;
      lfo.type = 'sine';
      lfo.frequency.value = 0.14;
      lfoGain.gain.value = 0.03;

      lfo.connect(lfoGain);
      lfoGain.connect(droneGain.gain);
      oscMain.connect(droneGain);
      oscSub.connect(droneGain);
      droneGain.connect(dest);

      oscMain.start();
      oscSub.start();
      lfo.start();

      return {
        stop: () => {
          try { oscMain.stop(); } catch { /* ignore */ }
          try { oscSub.stop(); } catch { /* ignore */ }
          try { lfo.stop(); } catch { /* ignore */ }
          try { droneGain.disconnect(); } catch { /* ignore */ }
        },
      };
    }

    const src = ctx.createBufferSource();
    src.buffer = createNoiseBuffer(ctx, id, 3);
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    const g = ctx.createGain();
    if (id === 'rain') {
      filter.type = 'bandpass';
      filter.frequency.value = 1450;
      filter.Q.value = 0.45;
      g.gain.value = 0.48;
    } else if (id === 'brown') {
      filter.type = 'lowpass';
      filter.frequency.value = 380;
      g.gain.value = 0.72;
    } else {
      filter.type = 'lowpass';
      filter.frequency.value = 1850;
      g.gain.value = 0.5;
    }

    src.connect(filter);
    filter.connect(g);
    g.connect(dest);
    src.start();

    return {
      stop: () => {
        try { src.stop(); } catch { /* ignore */ }
        try { src.disconnect(); } catch { /* ignore */ }
        try { g.disconnect(); } catch { /* ignore */ }
      },
    };
  }

  private stopAmbientSound(id: AmbientSoundId): void {
    const node = this.activeAmbientNodes.get(id);
    if (node) {
      node.stop();
      this.activeAmbientNodes.delete(id);
    }
    this.emit({ activeAmbients: Array.from(this.activeAmbientNodes.keys()) });
  }

  setAmbientVolume(volume: number): void {
    const clamped = Math.max(0, Math.min(1, Math.round(volume * 100) / 100));
    if (this.ambientMaster) {
      this.ambientMaster.gain.value = clamped;
    }
    this.emit({ ambientVolume: clamped });
  }

  stopAllAmbient(): void {
    for (const node of this.activeAmbientNodes.values()) {
      node.stop();
    }
    this.activeAmbientNodes.clear();
    this.emit({ activeAmbients: [] });
  }

  /** Resets in-memory state cleanly for isolated unit testing. */
  resetForTest(): void {
    this.stopAllAmbient();
    this.snapshot = {
      ...DEFAULT_SNAPSHOT,
      supported: Boolean(getAudioContextConstructor()),
    };
    this.dspCtx = null;
    this.sourceNode = null;
    this.eqFilters = [];
    this.dryGain = null;
    this.wetGain = null;
    this.ambientCtx = null;
    this.ambientMaster = null;
    for (const fn of this.listeners) fn();
  }
}

export const audioLab = new AudioLabController();
