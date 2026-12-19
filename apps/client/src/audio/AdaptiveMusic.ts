import type { WorldState } from '@penn-ar-bed/shared';
import type { BoatState } from '../state/gameStore';
import {
  audioEngine,
  setAudioParamValue,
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

const ARPEGGIO_PATTERNS = {
  calm: [0, 2, 4, 7, 4, 2, 5, 4],       // D F A D5 A F B A
  nocturne: [0, 4, 2, 6, 4, 2, 1, 0],   // D A F C5 A F E D
  maritime: [0, 1, 2, 4, 3, 4, 6, 4]    // D E F A G A C5 A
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
    ? 0.42
    : isSailing
      ? 0.54
      : isNight || isMist
        ? 0.92
        : 0.68;

  const drumIntervalSec = isSquall ? 0.52 : 0.72;
  const droneGain = isSquall ? 0.08 : isNight || isMist ? 0.065 : 0.045;
  const droneCutoffHz = isSquall ? 680 : isNight || isMist ? 320 : 460;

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

export class AdaptiveMusic {
  private readonly engine: AudioEngine;
  private initialized = false;
  private disposed = false;

  private musicBus: GainNodeLike | null = null;
  private droneFilter: BiquadFilterNodeLike | null = null;
  private droneGainNode: GainNodeLike | null = null;
  private droneRootOsc: OscillatorNodeLike | null = null;
  private droneFifthOsc: OscillatorNodeLike | null = null;

  private harpTimerSec = 0.2;
  private drumTimerSec = 0.35;
  private stepIndex = 0;
  private drumBeatIndex = 0;
  private harpNotesPlayed = 0;
  private drumBeatsPlayed = 0;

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
    setAudioParamValue(bus.gain, 0.55, now);
    bus.connect(masterGain);

    // Bowed viol fifth drone (D3 + A3)
    const droneFilter = ctx.createBiquadFilter();
    droneFilter.type = 'lowpass';
    setAudioParamValue(droneFilter.frequency, 440, now);
    setAudioParamValue(droneFilter.Q, 1.4, now);

    const droneGain = ctx.createGain();
    setAudioParamValue(droneGain.gain, 0.045, now);

    const rootOsc = ctx.createOscillator();
    rootOsc.type = 'sawtooth';
    setAudioParamValue(rootOsc.frequency, 146.83, now); // D3

    const fifthOsc = ctx.createOscillator();
    fifthOsc.type = 'triangle';
    setAudioParamValue(fifthOsc.frequency, 220.0, now); // A3

    rootOsc.connect(droneFilter);
    fifthOsc.connect(droneFilter);
    droneFilter.connect(droneGain);
    droneGain.connect(bus);

    rootOsc.start(now);
    fifthOsc.start(now);

    this.musicBus = bus;
    this.droneFilter = droneFilter;
    this.droneGainNode = droneGain;
    this.droneRootOsc = rootOsc;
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
    const mood = computeMusicState(worldState, boatState);

    setAudioParamValue(this.droneGainNode.gain, mood.droneGain, now);
    setAudioParamValue(this.droneFilter.frequency, mood.droneCutoffHz, now);

    this.harpTimerSec -= dtSec;
    if (this.harpTimerSec <= 0) {
      const pattern = mood.isSailing || mood.isSquall
        ? ARPEGGIO_PATTERNS.maritime
        : mood.isNight || mood.isMist
          ? ARPEGGIO_PATTERNS.nocturne
          : ARPEGGIO_PATTERNS.calm;

      const scaleIdx = pattern[this.stepIndex % pattern.length];
      const freq = D_DORIAN_FREQUENCIES[scaleIdx];
      this.playHarpPluck(ctx, freq, mood.isNight || mood.isMist ? 0.065 : 0.085);
      this.stepIndex += 1;
      this.harpTimerSec = mood.harpIntervalSec;
    }

    if (mood.drumActive) {
      this.drumTimerSec -= dtSec;
      if (this.drumTimerSec <= 0) {
        const accented = this.drumBeatIndex % 4 === 0;
        this.playFrameDrum(ctx, accented ? 0.12 : 0.065);
        this.drumBeatIndex += 1;
        this.drumTimerSec = mood.drumIntervalSec;
      }
    }
  }

  private playHarpPluck(ctx: AudioContextLike, freqHz: number, peakGain: number): void {
    if (!this.musicBus) return;
    const now = ctx.currentTime;

    const bodyOsc = ctx.createOscillator();
    bodyOsc.type = 'triangle';
    setAudioParamValue(bodyOsc.frequency, freqHz, now);

    const overtoneOsc = ctx.createOscillator();
    overtoneOsc.type = 'sine';
    setAudioParamValue(overtoneOsc.frequency, freqHz * 2, now);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    setAudioParamValue(filter.frequency, freqHz * 3.5, now);
    filter.frequency.exponentialRampToValueAtTime?.(Math.max(240, freqHz * 1.1), now + 1.1);

    const env = ctx.createGain();
    setAudioParamValue(env.gain, 0.0001, now);
    env.gain.linearRampToValueAtTime?.(peakGain, now + 0.014);
    env.gain.exponentialRampToValueAtTime?.(0.0001, now + 1.45);

    const overtoneGain = ctx.createGain();
    setAudioParamValue(overtoneGain.gain, 0.28, now);

    bodyOsc.connect(filter);
    overtoneOsc.connect(overtoneGain);
    overtoneGain.connect(filter);
    filter.connect(env);
    env.connect(this.musicBus);

    bodyOsc.start(now);
    overtoneOsc.start(now);
    bodyOsc.stop(now + 1.5);
    overtoneOsc.stop(now + 1.5);

    this.harpNotesPlayed += 1;
  }

  private playFrameDrum(ctx: AudioContextLike, peakGain: number): void {
    if (!this.musicBus) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    setAudioParamValue(osc.frequency, 112, now);
    osc.frequency.exponentialRampToValueAtTime?.(52, now + 0.14);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    setAudioParamValue(filter.frequency, 260, now);

    const env = ctx.createGain();
    setAudioParamValue(env.gain, 0.0001, now);
    env.gain.linearRampToValueAtTime?.(peakGain, now + 0.01);
    env.gain.exponentialRampToValueAtTime?.(0.0001, now + 0.26);

    osc.connect(filter);
    filter.connect(env);
    env.connect(this.musicBus);

    osc.start(now);
    osc.stop(now + 0.28);

    this.drumBeatsPlayed += 1;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    for (const osc of [this.droneRootOsc, this.droneFifthOsc]) {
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

    this.droneRootOsc = null;
    this.droneFifthOsc = null;
    this.droneFilter = null;
    this.droneGainNode = null;
    this.musicBus = null;
    this.initialized = false;
  }
}
