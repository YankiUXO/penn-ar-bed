import type { SurfaceMaterial } from '@penn-ar-bed/shared';
import type { AssetManifest } from '../engine/assets/AssetManager';
import { eventBus, type EventMap } from '../state/eventBus';
import {
  audioEngine,
  setAudioParamValue,
  setPannerPosition,
  type AudioBufferLike,
  type AudioContextLike,
  type AudioEngine,
  type AudioNodeLike,
  type Vec3Tuple
} from './AudioEngine';

export interface FootstepSynthesisProfile {
  surface: SurfaceMaterial;
  filterType: BiquadFilterType;
  filterFreqStart: number;
  filterFreqEnd: number;
  filterQ: number;
  durationSec: number;
  noiseGain: number;
  thumpFreqStart: number;
  thumpFreqEnd: number;
  thumpGain: number;
}

export const FOOTSTEP_PROFILES: Record<SurfaceMaterial, FootstepSynthesisProfile> = {
  stone: {
    surface: 'stone',
    filterType: 'bandpass',
    filterFreqStart: 1900,
    filterFreqEnd: 1300,
    filterQ: 2.6,
    durationSec: 0.065,
    noiseGain: 0.24,
    thumpFreqStart: 165,
    thumpFreqEnd: 68,
    thumpGain: 0.16
  },
  wood: {
    surface: 'wood',
    filterType: 'bandpass',
    filterFreqStart: 680,
    filterFreqEnd: 460,
    filterQ: 2.1,
    durationSec: 0.095,
    noiseGain: 0.18,
    thumpFreqStart: 195,
    thumpFreqEnd: 108,
    thumpGain: 0.26
  },
  grass: {
    surface: 'grass',
    filterType: 'highpass',
    filterFreqStart: 1550,
    filterFreqEnd: 2400,
    filterQ: 0.9,
    durationSec: 0.115,
    noiseGain: 0.2,
    thumpFreqStart: 110,
    thumpFreqEnd: 62,
    thumpGain: 0.05
  },
  sand: {
    surface: 'sand',
    filterType: 'bandpass',
    filterFreqStart: 2350,
    filterFreqEnd: 1600,
    filterQ: 0.85,
    durationSec: 0.135,
    noiseGain: 0.24,
    thumpFreqStart: 120,
    thumpFreqEnd: 60,
    thumpGain: 0.07
  },
  mud: {
    surface: 'mud',
    filterType: 'bandpass',
    filterFreqStart: 520,
    filterFreqEnd: 210,
    filterQ: 3.4,
    durationSec: 0.155,
    noiseGain: 0.26,
    thumpFreqStart: 95,
    thumpFreqEnd: 48,
    thumpGain: 0.22
  }
};

function createDeterministicBurstBuffer(
  ctx: AudioContextLike,
  durationSec: number,
  seed: number
): AudioBufferLike {
  const sampleRate = Math.max(8000, ctx.sampleRate || 44100);
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);

  let s = seed >>> 0;
  for (let i = 0; i < length; i++) {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const white = (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
    const env = Math.pow(1 - i / length, 1.8);
    data[i] = white * env;
  }

  return buffer;
}

export class FootstepSystem {
  private readonly engine: AudioEngine;
  private readonly bufferOverrides = new Map<SurfaceMaterial, AudioBufferLike>();
  private readonly proceduralBuffers = new Map<SurfaceMaterial, AudioBufferLike>();
  private unsubscribe: (() => void) | null = null;
  private disposed = false;
  private stepCount = 0;

  constructor(engine: AudioEngine = audioEngine, autoSubscribe = true) {
    this.engine = engine;
    if (autoSubscribe) {
      this.subscribe();
    }
  }

  subscribe(): void {
    if (this.disposed || this.unsubscribe) return;
    this.unsubscribe = eventBus.on('onFootstep', (payload) => {
      this.handleFootstepEvent(payload);
    });
  }

  registerBufferOverride(surface: SurfaceMaterial, buffer: AudioBufferLike): void {
    this.bufferOverrides.set(surface, buffer);
  }

  async loadManifestOverrides(manifest: AssetManifest): Promise<void> {
    const ctx = this.engine.getContext();
    if (!ctx || typeof ctx.decodeAudioData !== 'function' || typeof fetch !== 'function') {
      return;
    }

    const surfaces: SurfaceMaterial[] = ['mud', 'stone', 'grass', 'wood', 'sand'];
    for (const surface of surfaces) {
      const entry = manifest.assets[`audio_footstep_${surface}`];
      if (!entry || entry.type !== 'audio' || !entry.url) {
        continue;
      }
      try {
        const res = await fetch(entry.url);
        if (!res.ok) continue;
        const raw = await res.arrayBuffer();
        const decoded = await ctx.decodeAudioData(raw);
        this.bufferOverrides.set(surface, decoded);
      } catch {
        // Keep procedural synthesis fallback when optional override fails
      }
    }
  }

  getStepCount(): number {
    return this.stepCount;
  }

  triggerFootstep(
    surface: SurfaceMaterial,
    position?: Vec3Tuple,
    sprinting = false
  ): boolean {
    if (this.disposed) return false;
    const ctx = this.engine.getContext();
    const masterGain = this.engine.getMasterGain();
    if (!ctx || !masterGain) return false;

    const profile = FOOTSTEP_PROFILES[surface];
    const now = ctx.currentTime;
    const sprintScale = sprinting ? 1.32 : 1.0;
    const pitchJitter = 0.94 + (this.stepCount % 5) * 0.03;
    const duration = profile.durationSec * (sprinting ? 0.86 : 1.0);

    let destination: AudioNodeLike = masterGain;
    let panner: ReturnType<AudioContextLike['createPanner']> | null = null;
    if (position) {
      panner = ctx.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = 1.5;
      panner.maxDistance = 35;
      panner.rolloffFactor = 1.2;
      setPannerPosition(panner, position, now);
      panner.connect(masterGain);
      destination = panner;
    }

    const overrideBuffer = this.bufferOverrides.get(surface);
    if (overrideBuffer) {
      const src = ctx.createBufferSource();
      const gain = ctx.createGain();
      src.buffer = overrideBuffer;
      src.loop = false;
      setAudioParamValue(src.playbackRate, pitchJitter, now);
      setAudioParamValue(gain.gain, 0.35 * sprintScale, now);
      src.connect(gain);
      gain.connect(destination);
      src.start(now);
      src.stop(now + Math.max(duration, 0.25));
      this.stepCount += 1;
      return true;
    }

    // Procedural noise burst
    let burstBuffer = this.proceduralBuffers.get(surface);
    if (!burstBuffer) {
      const seedOffset = surface.charCodeAt(0) * 97 + surface.length * 31;
      burstBuffer = createDeterministicBurstBuffer(ctx, profile.durationSec, 4100 + seedOffset);
      this.proceduralBuffers.set(surface, burstBuffer);
    }

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = burstBuffer;
    noiseSrc.loop = false;
    setAudioParamValue(noiseSrc.playbackRate, pitchJitter, now);

    const filter = ctx.createBiquadFilter();
    filter.type = profile.filterType;
    setAudioParamValue(filter.frequency, profile.filterFreqStart * pitchJitter, now);
    filter.frequency.exponentialRampToValueAtTime?.(
      Math.max(60, profile.filterFreqEnd * pitchJitter),
      now + duration
    );
    setAudioParamValue(filter.Q, profile.filterQ, now);

    const noiseGain = ctx.createGain();
    setAudioParamValue(noiseGain.gain, 0.0001, now);
    noiseGain.gain.linearRampToValueAtTime?.(profile.noiseGain * sprintScale, now + 0.008);
    noiseGain.gain.exponentialRampToValueAtTime?.(0.0001, now + duration);

    noiseSrc.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(destination);
    noiseSrc.start(now);
    noiseSrc.stop(now + duration + 0.02);

    // Procedural body/heel impact thump
    const thumpOsc = ctx.createOscillator();
    thumpOsc.type = surface === 'wood' ? 'triangle' : 'sine';
    setAudioParamValue(thumpOsc.frequency, profile.thumpFreqStart * pitchJitter, now);
    thumpOsc.frequency.exponentialRampToValueAtTime?.(
      Math.max(30, profile.thumpFreqEnd),
      now + duration * 0.85
    );

    const thumpGain = ctx.createGain();
    setAudioParamValue(thumpGain.gain, 0.0001, now);
    thumpGain.gain.linearRampToValueAtTime?.(profile.thumpGain * sprintScale, now + 0.005);
    thumpGain.gain.exponentialRampToValueAtTime?.(0.0001, now + duration * 0.9);

    thumpOsc.connect(thumpGain);
    thumpGain.connect(destination);
    thumpOsc.start(now);
    thumpOsc.stop(now + duration + 0.02);

    this.stepCount += 1;
    return true;
  }

  private handleFootstepEvent(payload: EventMap['onFootstep']): void {
    this.triggerFootstep(payload.surface, payload.position, payload.sprinting);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    this.proceduralBuffers.clear();
    this.bufferOverrides.clear();
  }
}
