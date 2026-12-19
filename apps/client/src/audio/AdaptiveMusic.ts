import type { WorldState } from '@penn-ar-bed/shared';
import type { BoatState } from '../state/gameStore';
import {
  audioEngine,
  setAudioParamValue,
  type AudioBufferLike,
  type AudioContextLike,
  type AudioEngine,
  type BiquadFilterNodeLike,
  type GainNodeLike,
  type OscillatorNodeLike
} from './AudioEngine';

// D Dorian scale frequencies (Hz): D4, E4, F4, G4, A4, B4, C5, D5
export const D_DORIAN_FREQUENCIES = [
  293.66, // D4
  329.63, // E4
  349.23, // F4
  392.0,  // G4
  440.0,  // A4
  493.88, // B4
  523.25, // C5
  587.33  // D5
] as const;

// Low Celtic harp bass accompaniments (D3, G3, A3, C4)
const BASS_FREQUENCIES = [146.83, 196.0, 220.0, 261.63] as const;

// Expressive Breton gwerz melodic phrases (-1 = musical rest / breath)
const MELODY_PHRASES = {
  calm: [0, 4, 2, 1, 0, -1, 2, 4, 7, 6, 4, -1, 5, 4, 2, 1, 0, -1, -1],
  nocturne: [0, 4, 6, 4, -1, 2, 1, 0, -1, 4, 7, 6, 4, 2, -1, 0, -1, -1],
  maritime: [0, 2, 4, 7, 6, 4, 3, 4, -1, 2, 4, 5, 4, 2, 1, 0]
} as const;

export interface AdaptiveMusicState {
  isNight: boolean;
  isSquall: boolean;
  isMist: boolean;
  isSailing: boolean;
  drumActive: boolean;
  harpIntervalSec: number;
  drumIntervalSec: number;
  droneGain: number;
  droneCutoffHz: number;
}

export function computeMusicState(
  worldState: Pick<WorldState, 'timeOfDay' | 'weather'>,
  boatState: Pick<BoatState, 'isOnBoat'>
): AdaptiveMusicState {
  const isNight = worldState.timeOfDay >= 20 || worldState.timeOfDay < 6;
  const isSquall = worldState.weather === 'squall';
  const isMist = worldState.weather === 'mist';
  const isSailing = boatState.isOnBoat;
  const drumActive = isSailing || isSquall;

  const harpIntervalSec = isSquall
    ? 0.44
    : isSailing
      ? 0.56
      : isNight || isMist
        ? 0.98
        : 0.74;

  const drumIntervalSec = isSquall ? 0.48 : 0.68;
  const droneGain = isSquall ? 0.055 : isNight || isMist ? 0.048 : 0.036;
  const droneCutoffHz = isSquall ? 460 : isNight || isMist ? 260 : 340;

  return {
    isNight,
    isSquall,
    isMist,
    isSailing,
    drumActive,
    harpIntervalSec,
    drumIntervalSec,
    droneGain,
    droneCutoffHz
  };
}

/**
 * Physical Karplus-Strong plucked Celtic harp string synthesis.
 * Produces warm, organic acoustic harp resonance instead of harsh oscillators.
 */
function createKarplusStrongHarpBuffer(
  ctx: AudioContextLike,
  freqHz: number,
  durationSec = 2.4
): AudioBufferLike {
  const sampleRate = Math.max(8000, ctx.sampleRate || 44100);
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const out = buffer.getChannelData(0);

  const periodFloat = sampleRate / Math.max(55, freqHz);
  const period = Math.max(2, Math.round(periodFloat));
  const ring = new Float32Array(period);

  // Warm finger-pluck excitation (filtered deterministic noise + fundamental warmth)
  let seed = (Math.floor(freqHz * 100) * 2654435761) >>> 0;
  let smooth = 0;
  for (let i = 0; i < period; i++) {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const white = (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
    smooth = smooth * 0.58 + white * 0.42;
    const fundamental = Math.sin((2 * Math.PI * i) / period) * 0.35;
    ring[i] = smooth * 0.65 + fundamental;
  }

  // String damping tuned for nylon/gut Celtic harp sustain
  const decay = freqHz < 260 ? 0.9968 : 0.9954;
  let ptr = 0;
  let prev = ring[period - 1];
  let bodyLp = 0;

  for (let i = 0; i < length; i++) {
    const curr = ring[ptr];
    const filtered = 0.5 * (curr + prev) * decay;
    prev = curr;
    ring[ptr] = filtered;
    ptr = (ptr + 1) % period;

    // Gentle wooden soundboard low-pass warmth + soft pluck attack
    bodyLp = bodyLp * 0.25 + filtered * 0.75;
    const attack = Math.min(1, i / (sampleRate * 0.008));
    const tailFade = i > length * 0.8 ? 1 - (i - length * 0.8) / (length * 0.2) : 1;
    out[i] = bodyLp * attack * tailFade * 0.75;
  }

  return buffer;
}

function createBodhranBrushBuffer(ctx: AudioContextLike, durationSec = 0.09): AudioBufferLike {
  const sampleRate = Math.max(8000, ctx.sampleRate || 44100);
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);

  let seed = 447711;
  for (let i = 0; i < length; i++) {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const white = (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
    const env = Math.pow(1 - i / length, 2.2);
    data[i] = white * env * 0.45;
  }
  return buffer;
}

export class AdaptiveMusic {
  private readonly engine: AudioEngine;
  private initialized = false;
  private disposed = false;

  private musicBus: GainNodeLike | null = null;
  private droneFilter: BiquadFilterNodeLike | null = null;
  private droneGainNode: GainNodeLike | null = null;
  private droneRootOsc: OscillatorNodeLike | null = null;
  private droneFifthOsc: OscillatorNodeLike | null = null;
  private droneWarmOsc: OscillatorNodeLike | null = null;
  private harpBuffers = new Map<number, AudioBufferLike>();
  private brushBuffer: AudioBufferLike | null = null;

  private harpTimerSec = 0.2;
  private drumTimerSec = 0.35;
  private stepIndex = 0;
  private drumBeatIndex = 0;
  private harpNotesPlayed = 0;
  private drumBeatsPlayed = 0;
  private elapsedSec = 0;

  constructor(engine: AudioEngine = audioEngine) {
    this.engine = engine;
  }

  ensureInitialized(): boolean {
    if (this.disposed) return false;
    if (this.initialized) return true;

    const ctx = this.engine.getContext();
    const masterGain = this.engine.getMasterGain();
    if (!ctx || !masterGain) return false;

    const now = ctx.currentTime;
    const bus = ctx.createGain();
    setAudioParamValue(bus.gain, 0.58, now);
    bus.connect(masterGain);

    // Send lush ambient music into stereo coastal reverb when available
    const reverbSend = this.engine.getReverbSend();
    if (reverbSend) {
      bus.connect(reverbSend);
    }

    // Warm bowed cello/viol drone (D3 + A3 + softly detuned D3 choir layer)
    const droneFilter = ctx.createBiquadFilter();
    droneFilter.type = 'lowpass';
    setAudioParamValue(droneFilter.frequency, 320, now);
    setAudioParamValue(droneFilter.Q, 0.85, now);

    const droneGain = ctx.createGain();
    setAudioParamValue(droneGain.gain, 0.036, now);

    const rootOsc = ctx.createOscillator();
    rootOsc.type = 'triangle';
    setAudioParamValue(rootOsc.frequency, 146.83, now); // D3

    const warmOsc = ctx.createOscillator();
    warmOsc.type = 'sine';
    setAudioParamValue(warmOsc.frequency, 147.28, now); // gentle +5 cent chorus warmth

    const fifthOsc = ctx.createOscillator();
    fifthOsc.type = 'sine';
    setAudioParamValue(fifthOsc.frequency, 220.0, now); // A3

    rootOsc.connect(droneFilter);
    warmOsc.connect(droneFilter);
    fifthOsc.connect(droneFilter);
    droneFilter.connect(droneGain);
    droneGain.connect(bus);

    rootOsc.start(now);
    warmOsc.start(now);
    fifthOsc.start(now);

    this.brushBuffer = createBodhranBrushBuffer(ctx);
    this.musicBus = bus;
    this.droneFilter = droneFilter;
    this.droneGainNode = droneGain;
    this.droneRootOsc = rootOsc;
    this.droneWarmOsc = warmOsc;
    this.droneFifthOsc = fifthOsc;
    this.initialized = true;
    return true;
  }

  getHarpNotesPlayed(): number {
    return this.harpNotesPlayed;
  }

  getDrumBeatsPlayed(): number {
    return this.drumBeatsPlayed;
  }

  update(dtSec: number, worldState: WorldState, boatState: BoatState): void {
    if (this.disposed || dtSec <= 0) return;
    if (!this.ensureInitialized()) return;

    const ctx = this.engine.getContext();
    if (!ctx || !this.musicBus || !this.droneFilter || !this.droneGainNode) return;

    const now = ctx.currentTime;
    this.elapsedSec += dtSec;
    const mood = computeMusicState(worldState, boatState);

    // Slow breathing bow expression on the viol drone
    const bowBreath = 0.82 + 0.18 * Math.sin(this.elapsedSec * 0.42);
    setAudioParamValue(this.droneGainNode.gain, mood.droneGain * bowBreath, now);
    setAudioParamValue(
      this.droneFilter.frequency,
      mood.droneCutoffHz * (0.88 + 0.12 * Math.sin(this.elapsedSec * 0.27)),
      now
    );

    this.harpTimerSec -= dtSec;
    if (this.harpTimerSec <= 0) {
      const phrase =
        mood.isSailing || mood.isSquall
          ? MELODY_PHRASES.maritime
          : mood.isNight || mood.isMist
            ? MELODY_PHRASES.nocturne
            : MELODY_PHRASES.calm;

      const idx = this.stepIndex % phrase.length;
      const scaleIdx: number = phrase[idx];

      if (scaleIdx >= 0 && scaleIdx < D_DORIAN_FREQUENCIES.length) {
        const freq = D_DORIAN_FREQUENCIES[scaleIdx];
        const baseGain = mood.isNight || mood.isMist ? 0.13 : 0.16;
        // Expressive dynamic accent on downbeats
        const accent = idx % 4 === 0 ? 1.15 : 0.88;
        this.playHarpPluck(ctx, freq, baseGain * accent);

        // Occasional deep Celtic harp bass string on phrase anchors
        if (idx % 6 === 0) {
          const bassFreq = BASS_FREQUENCIES[(this.stepIndex >> 2) % BASS_FREQUENCIES.length];
          this.playHarpPluck(ctx, bassFreq, baseGain * 0.55, false);
        }
      }

      this.stepIndex += 1;
      // Slight human rubato variation between notes
      const rubato = 0.92 + ((this.stepIndex * 37) % 17) * 0.012;
      this.harpTimerSec = mood.harpIntervalSec * rubato;
    }

    if (mood.drumActive) {
      this.drumTimerSec -= dtSec;
      if (this.drumTimerSec <= 0) {
        const accented = this.drumBeatIndex % 4 === 0;
        const offbeat = this.drumBeatIndex % 4 === 2;
        this.playFrameDrum(ctx, accented ? 0.13 : offbeat ? 0.08 : 0.05, accented);
        this.drumBeatIndex += 1;
        this.drumTimerSec = mood.drumIntervalSec;
      }
    }
  }

  private getOrCreateHarpBuffer(ctx: AudioContextLike, freqHz: number): AudioBufferLike {
    const key = Math.round(freqHz * 10);
    const cached = this.harpBuffers.get(key);
    if (cached) return cached;
    const created = createKarplusStrongHarpBuffer(ctx, freqHz, freqHz < 240 ? 3.0 : 2.3);
    this.harpBuffers.set(key, created);
    return created;
  }

  private playHarpPluck(
    ctx: AudioContextLike,
    freqHz: number,
    peakGain: number,
    countNote = true
  ): void {
    if (!this.musicBus) return;
    const now = ctx.currentTime;

    const buf = this.getOrCreateHarpBuffer(ctx, freqHz);
    const src = ctx.createBufferSource();
    src.buffer = buf;

    const toneFilter = ctx.createBiquadFilter();
    toneFilter.type = 'lowpass';
    setAudioParamValue(toneFilter.frequency, Math.min(3400, freqHz * 5.2), now);
    setAudioParamValue(toneFilter.Q, 0.7, now);

    const env = ctx.createGain();
    setAudioParamValue(env.gain, peakGain, now);

    src.connect(toneFilter);
    toneFilter.connect(env);
    env.connect(this.musicBus);
    src.start(now);

    if (countNote) {
      this.harpNotesPlayed += 1;
    }
  }

  private playFrameDrum(ctx: AudioContextLike, peakGain: number, accented: boolean): void {
    if (!this.musicBus) return;
    const now = ctx.currentTime;

    // Goatskin bodhrán fundamental thump
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    setAudioParamValue(osc.frequency, accented ? 108 : 134, now);
    osc.frequency.exponentialRampToValueAtTime?.(accented ? 48 : 68, now + 0.15);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    setAudioParamValue(filter.frequency, accented ? 240 : 320, now);

    const env = ctx.createGain();
    setAudioParamValue(env.gain, 0.0001, now);
    env.gain.linearRampToValueAtTime?.(peakGain, now + 0.012);
    env.gain.exponentialRampToValueAtTime?.(0.0001, now + 0.28);

    osc.connect(filter);
    filter.connect(env);
    env.connect(this.musicBus);

    osc.start(now);
    osc.stop(now + 0.3);

    // Subtle tipper wooden-brush skin attack
    if (this.brushBuffer) {
      const brushSrc = ctx.createBufferSource();
      brushSrc.buffer = this.brushBuffer;
      const brushFilter = ctx.createBiquadFilter();
      brushFilter.type = 'bandpass';
      setAudioParamValue(brushFilter.frequency, accented ? 680 : 1120, now);
      setAudioParamValue(brushFilter.Q, 1.8, now);
      const brushGain = ctx.createGain();
      setAudioParamValue(brushGain.gain, peakGain * 0.45, now);

      brushSrc.connect(brushFilter);
      brushFilter.connect(brushGain);
      brushGain.connect(this.musicBus);
      brushSrc.start(now);
    }

    this.drumBeatsPlayed += 1;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    for (const osc of [this.droneRootOsc, this.droneWarmOsc, this.droneFifthOsc]) {
      if (!osc) continue;
      try {
        osc.stop();
      } catch {
        // ignore stop errors
      }
      try {
        osc.disconnect();
      } catch {
        // ignore disconnect errors
      }
    }

    for (const node of [this.droneFilter, this.droneGainNode, this.musicBus]) {
      if (!node) continue;
      try {
        node.disconnect();
      } catch {
        // ignore disconnect errors
      }
    }

    this.harpBuffers.clear();
    this.brushBuffer = null;
    this.droneRootOsc = null;
    this.droneWarmOsc = null;
    this.droneFifthOsc = null;
    this.droneFilter = null;
    this.droneGainNode = null;
    this.musicBus = null;
    this.initialized = false;
  }
}
