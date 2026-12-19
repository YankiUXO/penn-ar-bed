import {
  SEA_STATE_SCALES,
  getWaveHeight,
  type SeaState,
  type WeatherType,
  type WorldState
} from '@penn-ar-bed/shared';
import type { BoatState } from '../state/gameStore';
import {
  audioEngine,
  setAudioParamValue,
  setPannerPosition,
  type AudioBufferLike,
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
  type AudioEngine,
  type BiquadFilterNodeLike,
  type GainNodeLike,
  type PannerNodeLike,
  type Vec3Tuple
} from './AudioEngine';

export const SPATIAL_ANCHORS = {
  moorWind: [-42, 10, -35] as Vec3Tuple,
  surfHarbor: [15, 0, 10] as Vec3Tuple,
  surfCove: [54, 0, 2] as Vec3Tuple,
  bellsOfYs: [-35, 0, 139] as Vec3Tuple
} as const;

export type SpatialEmitterId =
  | 'moor_wind'
  | 'surf_harbor'
  | 'surf_cove'
  | 'boat_hull'
  | 'bells_of_ys';

interface ContinuousNoiseEmitter {
  panner: PannerNodeLike;
  filter: BiquadFilterNodeLike;
  gain: GainNodeLike;
  source: AudioBufferSourceNodeLike;
}

interface OneShotEmitter {
  panner: PannerNodeLike;
  gain: GainNodeLike;
}

function createSeededNoise(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createPinkBrownNoiseBuffer(
  ctx: AudioContextLike,
  durationSec: number,
  brownBlend: number,
  seed: number
): AudioBufferLike {
  const sampleRate = Math.max(8000, ctx.sampleRate || 44100);
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  const rand = createSeededNoise(seed);

  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let brown = 0;

  for (let i = 0; i < length; i++) {
    const white = rand() * 2 - 1;
    // Paul Kellet-style 3-pole pink approximation + leaky integrator brown noise
    b0 = 0.99765 * b0 + white * 0.099046;
    b1 = 0.963 * b1 + white * 0.2965164;
    b2 = 0.57 * b2 + white * 1.0526913;
    const pink = (b0 + b1 + b2 + white * 0.1848) * 0.16;
    brown = (brown + 0.02 * white) / 1.02;
    const sample = pink * (1 - brownBlend) + brown * 2.4 * brownBlend;
    data[i] = Math.max(-1, Math.min(1, sample));
  }

  // Crossfade last 15% into first 15% for seamless click-free looping
  const fadeSamples = Math.floor(length * 0.15);
  for (let i = 0; i < fadeSamples; i++) {
    const t = i / fadeSamples;
    const endIdx = length - fadeSamples + i;
    data[i] = data[i] * t + data[endIdx] * (1 - t);
  }

  return buffer;
}

function deriveSeaState(weather: WeatherType, windSpeedKnots: number): SeaState {
  if (weather === 'squall' || windSpeedKnots >= 22) return 'rough';
  if (weather === 'clear' && windSpeedKnots <= 8) return 'calm';
  return 'moderate';
}

function createHrtfPanner(
  ctx: AudioContextLike,
  position: Vec3Tuple,
  refDistance: number,
  maxDistance: number,
  rolloffFactor: number
): PannerNodeLike {
  const panner = ctx.createPanner();
  panner.panningModel = 'HRTF';
  panner.distanceModel = 'inverse';
  panner.refDistance = refDistance;
  panner.maxDistance = maxDistance;
  panner.rolloffFactor = rolloffFactor;
  setPannerPosition(panner, position, ctx.currentTime);
  return panner;
}

export function isBellsOfYsConditionActive(worldState: Pick<WorldState, 'timeOfDay' | 'weather'>): boolean {
  return worldState.timeOfDay >= 20 || worldState.timeOfDay < 6 || worldState.weather === 'mist';
}

export class SpatialSoundSystem {
  private readonly engine: AudioEngine;
  private initialized = false;
  private disposed = false;

  private moorWind: ContinuousNoiseEmitter | null = null;
  private surfHarbor: ContinuousNoiseEmitter | null = null;
  private surfCove: ContinuousNoiseEmitter | null = null;
  private boatHull: OneShotEmitter | null = null;
  private bellsOfYs: OneShotEmitter | null = null;

  private elapsedSec = 0;
  private prevBoatRoll: number | null = null;
  private creakCooldownSec = 0;
  private bellTimerSec = 2.0;
  private gullTimerSec = 5.5;
  private bellChimeCount = 0;
  private hullCreakCount = 0;
  private lastHullCreakGain = 0;

  constructor(engine: AudioEngine = audioEngine) {
    this.engine = engine;
  }

  ensureInitialized(): boolean {
    if (this.disposed) return false;
    if (this.initialized) return true;
    const ctx = this.engine.getContext();
    const masterGain = this.engine.getMasterGain();
    if (!ctx || !masterGain) return false;

    const windBuffer = createPinkBrownNoiseBuffer(ctx, 6.0, 0.62, 1301);
    const surfBuffer = createPinkBrownNoiseBuffer(ctx, 7.5, 0.48, 2407);

    this.moorWind = this.buildContinuousEmitter(
      ctx,
      masterGain,
      SPATIAL_ANCHORS.moorWind,
      windBuffer,
      'bandpass',
      420,
      1.1,
      8,
      180,
      1.0
    );

    this.surfHarbor = this.buildContinuousEmitter(
      ctx,
      masterGain,
      SPATIAL_ANCHORS.surfHarbor,
      surfBuffer,
      'lowpass',
      650,
      0.7,
      7,
      160,
      1.0
    );

    this.surfCove = this.buildContinuousEmitter(
      ctx,
      masterGain,
      SPATIAL_ANCHORS.surfCove,
      surfBuffer,
      'lowpass',
      620,
      0.7,
      7,
      160,
      1.0
    );

    const boatPanner = createHrtfPanner(ctx, [5.5, 0, 13], 3, 95, 1.1);
    const boatGain = ctx.createGain();
    setAudioParamValue(boatGain.gain, 0.45, ctx.currentTime);
    boatGain.connect(boatPanner);
    boatPanner.connect(masterGain);
    this.boatHull = { panner: boatPanner, gain: boatGain };

    const bellsPanner = createHrtfPanner(ctx, SPATIAL_ANCHORS.bellsOfYs, 10, 260, 0.8);
    const bellsGain = ctx.createGain();
    setAudioParamValue(bellsGain.gain, 0.55, ctx.currentTime);
    bellsGain.connect(bellsPanner);
    bellsPanner.connect(masterGain);
    const reverbSend = this.engine.getReverbSend();
    if (reverbSend) {
      bellsPanner.connect(reverbSend);
    }
    this.bellsOfYs = { panner: bellsPanner, gain: bellsGain };

    this.initialized = true;
    return true;
  }

  private buildContinuousEmitter(
    ctx: AudioContextLike,
    masterGain: GainNodeLike,
    position: Vec3Tuple,
    buffer: AudioBufferLike,
    filterType: BiquadFilterType,
    frequency: number,
    q: number,
    refDistance: number,
    maxDistance: number,
    rolloffFactor: number
  ): ContinuousNoiseEmitter {
    const panner = createHrtfPanner(ctx, position, refDistance, maxDistance, rolloffFactor);
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    setAudioParamValue(filter.frequency, frequency, ctx.currentTime);
    setAudioParamValue(filter.Q, q, ctx.currentTime);

    const gain = ctx.createGain();
    setAudioParamValue(gain.gain, 0.01, ctx.currentTime);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;

    source.connect(filter);
    filter.connect(gain);
    gain.connect(panner);
    panner.connect(masterGain);
    source.start(ctx.currentTime);

    return { panner, filter, gain, source };
  }

  getPanners(): Partial<Record<SpatialEmitterId, PannerNodeLike>> {
    const result: Partial<Record<SpatialEmitterId, PannerNodeLike>> = {};
    if (this.moorWind) result.moor_wind = this.moorWind.panner;
    if (this.surfHarbor) result.surf_harbor = this.surfHarbor.panner;
    if (this.surfCove) result.surf_cove = this.surfCove.panner;
    if (this.boatHull) result.boat_hull = this.boatHull.panner;
    if (this.bellsOfYs) result.bells_of_ys = this.bellsOfYs.panner;
    return result;
  }

  getChimeCount(): number {
    return this.bellChimeCount;
  }

  getCreakCount(): number {
    return this.hullCreakCount;
  }

  getLastHullCreakGain(): number {
    return this.lastHullCreakGain;
  }

  update(dtSec: number, worldState: WorldState, boatState: BoatState): void {
    if (this.disposed || dtSec <= 0) return;
    if (!this.ensureInitialized()) return;

    const ctx = this.engine.getContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    this.elapsedSec += dtSec;

    // 1. Moorland wind in gorse modulated by wind.speedKnots and gustFactor
    if (this.moorWind) {
      const windNorm = Math.max(0, Math.min(1.5, worldState.wind.speedKnots / 24));
      const gust = 0.85 + 0.25 * Math.sin(this.elapsedSec * 0.9) * Math.max(0.4, worldState.wind.gustFactor);
      const windGain = Math.min(0.45, 0.04 + windNorm * 0.22 * gust);
      const windCutoff = 260 + windNorm * 680 + (worldState.weather === 'squall' ? 220 : 0);
      setAudioParamValue(this.moorWind.gain.gain, windGain, now);
      setAudioParamValue(this.moorWind.filter.frequency, windCutoff, now);
    }

    // 2. Rolling Atlantic shoreline surf with realistic wave-surge + shingle wash cycle
    const seaState = deriveSeaState(worldState.weather, worldState.wind.speedKnots);
    const seaScale = SEA_STATE_SCALES[seaState];
    const rawHarbor = 0.5 + 0.5 * Math.sin(this.elapsedSec * 0.72);
    const waveWash = 0.25 + 0.75 * Math.pow(rawHarbor, 2.4);
    const surfGain = Math.min(0.55, 0.07 + seaScale * (0.11 + 0.18 * waveWash));
    const surfCutoff = 260 + seaScale * 380 + waveWash * 520;

    if (this.surfHarbor) {
      setAudioParamValue(this.surfHarbor.gain.gain, surfGain, now);
      setAudioParamValue(this.surfHarbor.filter.frequency, surfCutoff, now);
    }
    if (this.surfCove) {
      const rawCove = 0.5 + 0.5 * Math.sin(this.elapsedSec * 0.64 + 1.9);
      const coveWash = 0.25 + 0.75 * Math.pow(rawCove, 2.4);
      const coveGain = Math.min(0.55, 0.07 + seaScale * (0.1 + 0.17 * coveWash));
      setAudioParamValue(this.surfCove.gain.gain, coveGain, now);
      setAudioParamValue(this.surfCove.filter.frequency, 240 + seaScale * 360 + coveWash * 480, now);
    }

    // 3. Boat hull creaks anchored to boatState.position, scaled by wave height & roll angular velocity
    if (this.boatHull) {
      setPannerPosition(this.boatHull.panner, boatState.position, now);

      const rollVel =
        this.prevBoatRoll === null
          ? 0
          : Math.abs(boatState.roll - this.prevBoatRoll) / Math.max(0.001, dtSec);
      this.prevBoatRoll = boatState.roll;

      const waveHeight = Math.abs(
        getWaveHeight(
          boatState.position[0],
          boatState.position[2],
          this.elapsedSec,
          undefined,
          seaScale
        )
      );

      const creakIntensity = Math.min(
        1,
        rollVel * 0.75 + Math.abs(boatState.roll) * 0.8 + waveHeight * 0.45
      );
      this.lastHullCreakGain = Number((0.05 + creakIntensity * 0.4).toFixed(4));
      setAudioParamValue(this.boatHull.gain.gain, this.lastHullCreakGain, now);

      this.creakCooldownSec = Math.max(0, this.creakCooldownSec - dtSec);
      if (creakIntensity > 0.25 && this.creakCooldownSec <= 0) {
        this.triggerHullCreak(creakIntensity);
        this.creakCooldownSec = Math.max(0.45, 1.8 - creakIntensity * 1.1);
      }
    }

    // 4. Submerged Bells of Ys at (-35, 0, 139) during night (>= 20 || < 6) or mist
    if (isBellsOfYsConditionActive(worldState)) {
      this.bellTimerSec -= dtSec;
      if (this.bellTimerSec <= 0) {
        this.triggerBellChime();
        this.bellTimerSec = worldState.weather === 'mist' ? 6.5 : 8.5;
      }
    }

    // 5. Distant Atlantic seagulls calling over the bay during daytime (non-squall)
    const isDay = worldState.timeOfDay >= 6 && worldState.timeOfDay < 20;
    if (isDay && worldState.weather !== 'squall') {
      this.gullTimerSec -= dtSec;
      if (this.gullTimerSec <= 0) {
        this.triggerSeagullCall(ctx);
        this.gullTimerSec = 10.5 + (Math.sin(this.elapsedSec * 1.7) * 0.5 + 0.5) * 8.0;
      }
    }
  }

  private triggerSeagullCall(ctx: AudioContextLike): void {
    const reverbSend = this.engine.getReverbSend();
    const dest = reverbSend ?? this.engine.getMasterGain();
    if (!dest) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    const startFreq = 1650 + (Math.sin(this.elapsedSec * 3.1) * 0.5 + 0.5) * 420;
    setAudioParamValue(osc.frequency, startFreq * 0.86, now);
    osc.frequency.exponentialRampToValueAtTime?.(startFreq, now + 0.09);
    osc.frequency.exponentialRampToValueAtTime?.(startFreq * 0.56, now + 0.42);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    setAudioParamValue(filter.frequency, startFreq * 0.9, now);
    setAudioParamValue(filter.Q, 3.2, now);

    const env = ctx.createGain();
    setAudioParamValue(env.gain, 0.0001, now);
    env.gain.linearRampToValueAtTime?.(0.032, now + 0.06);
    env.gain.exponentialRampToValueAtTime?.(0.0001, now + 0.45);

    osc.connect(filter);
    filter.connect(env);
    env.connect(dest);
    osc.start(now);
    osc.stop(now + 0.48);
  }

  triggerHullCreak(intensity = 0.5): boolean {
    if (this.disposed || !this.ensureInitialized() || !this.boatHull) return false;
    const ctx = this.engine.getContext();
    if (!ctx) return false;

    const now = ctx.currentTime;
    const clamped = Math.max(0.1, Math.min(1, intensity));
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const env = ctx.createGain();

    osc.type = 'sawtooth';
    const baseFreq = 92 + clamped * 46;
    setAudioParamValue(osc.frequency, baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime?.(baseFreq * 0.68, now + 0.28);

    filter.type = 'bandpass';
    setAudioParamValue(filter.frequency, 280 + clamped * 220, now);
    setAudioParamValue(filter.Q, 4.5, now);

    const peak = 0.06 + clamped * 0.14;
    setAudioParamValue(env.gain, 0.0001, now);
    env.gain.linearRampToValueAtTime?.(peak, now + 0.04);
    env.gain.exponentialRampToValueAtTime?.(0.0001, now + 0.34);

    osc.connect(filter);
    filter.connect(env);
    env.connect(this.boatHull.gain);

    osc.start(now);
    osc.stop(now + 0.36);
    this.hullCreakCount += 1;
    return true;
  }

  triggerBellChime(): boolean {
    if (this.disposed || !this.ensureInitialized() || !this.bellsOfYs) return false;
    const ctx = this.engine.getContext();
    if (!ctx) return false;

    const now = ctx.currentTime;
    // Deep haunted bronze cathedral Bell of Ys (D2 hum + D3 prime + minor tierce F3 + fifth + nominal)
    const partials: Array<{ freq: number; amp: number; decay: number }> = [
      { freq: 73.42, amp: 0.19, decay: 4.8 },
      { freq: 146.83, amp: 0.24, decay: 3.9 },
      { freq: 174.61, amp: 0.13, decay: 3.2 },
      { freq: 220.0, amp: 0.1, decay: 2.7 },
      { freq: 293.66, amp: 0.12, decay: 2.3 },
      { freq: 405.2, amp: 0.06, decay: 1.5 }
    ];

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    setAudioParamValue(lowpass.frequency, 920, now);
    setAudioParamValue(lowpass.Q, 1.2, now);
    lowpass.connect(this.bellsOfYs.gain);

    for (const partial of partials) {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = 'sine';
      setAudioParamValue(osc.frequency, partial.freq, now);

      setAudioParamValue(env.gain, 0.0001, now);
      env.gain.linearRampToValueAtTime?.(partial.amp, now + 0.03);
      env.gain.exponentialRampToValueAtTime?.(0.0001, now + partial.decay);

      osc.connect(env);
      env.connect(lowpass);
      osc.start(now);
      osc.stop(now + partial.decay + 0.05);
    }

    this.bellChimeCount += 1;
    return true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    const continuous = [this.moorWind, this.surfHarbor, this.surfCove];
    for (const emitter of continuous) {
      if (!emitter) continue;
      try {
        emitter.source.stop();
      } catch {
        // ignore stop errors
      }
      try {
        emitter.source.disconnect();
        emitter.filter.disconnect();
        emitter.gain.disconnect();
        emitter.panner.disconnect();
      } catch {
        // ignore disconnect errors
      }
    }

    for (const oneShot of [this.boatHull, this.bellsOfYs]) {
      if (!oneShot) continue;
      try {
        oneShot.gain.disconnect();
        oneShot.panner.disconnect();
      } catch {
        // ignore disconnect errors
      }
    }

    this.moorWind = null;
    this.surfHarbor = null;
    this.surfCove = null;
    this.boatHull = null;
    this.bellsOfYs = null;
    this.initialized = false;
  }
}

export { SpatialSoundSystem as SpatialSound };
