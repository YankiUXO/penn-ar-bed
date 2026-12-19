export interface AudioParamLike {
  value: number;
  setValueAtTime?(value: number, startTime: number): void;
  linearRampToValueAtTime?(value: number, endTime: number): void;
  exponentialRampToValueAtTime?(value: number, endTime: number): void;
  setTargetAtTime?(target: number, startTime: number, timeConstant: number): void;
  cancelScheduledValues?(cancelTime: number): void;
}

export interface AudioNodeLike {
  connect(destination: AudioNodeLike | AudioParamLike): AudioNodeLike | void;
  disconnect(): void;
}

export interface GainNodeLike extends AudioNodeLike {
  gain: AudioParamLike;
}

export interface BiquadFilterNodeLike extends AudioNodeLike {
  type: BiquadFilterType;
  frequency: AudioParamLike;
  Q: AudioParamLike;
  gain: AudioParamLike;
}

export interface OscillatorNodeLike extends AudioNodeLike {
  type: OscillatorType;
  frequency: AudioParamLike;
  detune?: AudioParamLike;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface AudioBufferLike {
  readonly sampleRate: number;
  readonly length: number;
  readonly numberOfChannels: number;
  getChannelData(channel: number): Float32Array;
}

export interface AudioBufferSourceNodeLike extends AudioNodeLike {
  buffer: AudioBufferLike | null;
  loop: boolean;
  playbackRate?: AudioParamLike;
  start(when?: number, offset?: number, duration?: number): void;
  stop(when?: number): void;
}

export interface PannerNodeLike extends AudioNodeLike {
  panningModel: PanningModelType;
  distanceModel: DistanceModelType;
  refDistance: number;
  maxDistance: number;
  rolloffFactor: number;
  coneInnerAngle?: number;
  coneOuterAngle?: number;
  coneOuterGain?: number;
  positionX?: AudioParamLike;
  positionY?: AudioParamLike;
  positionZ?: AudioParamLike;
  orientationX?: AudioParamLike;
  orientationY?: AudioParamLike;
  orientationZ?: AudioParamLike;
  setPosition?(x: number, y: number, z: number): void;
  setOrientation?(x: number, y: number, z: number): void;
}

export interface AudioListenerLike {
  positionX?: AudioParamLike;
  positionY?: AudioParamLike;
  positionZ?: AudioParamLike;
  forwardX?: AudioParamLike;
  forwardY?: AudioParamLike;
  forwardZ?: AudioParamLike;
  upX?: AudioParamLike;
  upY?: AudioParamLike;
  upZ?: AudioParamLike;
  setPosition?(x: number, y: number, z: number): void;
  setOrientation?(
    x: number,
    y: number,
    z: number,
    xUp: number,
    yUp: number,
    zUp: number
  ): void;
}

export interface ConvolverNodeLike extends AudioNodeLike {
  buffer: AudioBufferLike | null;
}

export interface AudioContextLike {
  readonly state: AudioContextState | string;
  readonly currentTime: number;
  readonly sampleRate: number;
  readonly destination: AudioNodeLike;
  readonly listener: AudioListenerLike;
  createGain(): GainNodeLike;
  createPanner(): PannerNodeLike;
  createBiquadFilter(): BiquadFilterNodeLike;
  createOscillator(): OscillatorNodeLike;
  createBufferSource(): AudioBufferSourceNodeLike;
  createBuffer(numberOfChannels: number, length: number, sampleRate: number): AudioBufferLike;
  createConvolver?(): ConvolverNodeLike;
  decodeAudioData?(audioData: ArrayBuffer): Promise<AudioBufferLike>;
  resume(): Promise<void>;
  close(): Promise<void>;
}

export type AudioContextFactory = () => AudioContextLike;
export type Vec3Tuple = readonly [number, number, number];

function defaultAudioContextFactory(): AudioContextLike {
  const globalScope = globalThis as typeof globalThis & {
    AudioContext?: new () => AudioContextLike;
    webkitAudioContext?: new () => AudioContextLike;
  };
  const Ctor = globalScope.AudioContext ?? globalScope.webkitAudioContext;
  if (!Ctor) {
    throw new Error('Web Audio API AudioContext is not available in this environment');
  }
  return new Ctor();
}

export function setAudioParamValue(
  param: AudioParamLike | undefined,
  value: number,
  time?: number
): void {
  if (!param) return;
  if (typeof param.setValueAtTime === 'function' && typeof time === 'number') {
    param.setValueAtTime(value, time);
  } else {
    param.value = value;
  }
}

export function setPannerPosition(
  panner: PannerNodeLike,
  position: Vec3Tuple,
  time: number
): void {
  if (panner.positionX && panner.positionY && panner.positionZ) {
    setAudioParamValue(panner.positionX, position[0], time);
    setAudioParamValue(panner.positionY, position[1], time);
    setAudioParamValue(panner.positionZ, position[2], time);
  } else if (typeof panner.setPosition === 'function') {
    panner.setPosition(position[0], position[1], position[2]);
  }
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function createStereoReverbImpulse(
  ctx: AudioContextLike,
  durationSec = 2.6,
  decayPower = 2.8
): AudioBufferLike {
  const sampleRate = Math.max(8000, ctx.sampleRate || 44100);
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(2, length, sampleRate);

  let seed = 918273645;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const progress = i / length;
      const env = Math.pow(1 - progress, decayPower);
      // Soft high-frequency air absorption as the reverb tail decays
      const alpha = 0.35 * (1 - progress * 0.72);
      lp += alpha * (rand() - lp);
      // Subtle pre-delay fade-in over first 18ms
      const attack = Math.min(1, i / (sampleRate * 0.018));
      data[i] = lp * env * attack * 0.65;
    }
  }
  return buffer;
}

export class AudioEngine {
  private readonly contextFactory: AudioContextFactory;
  private ctx: AudioContextLike | null = null;
  private masterGain: GainNodeLike | null = null;
  private reverbSend: GainNodeLike | null = null;
  private reverbConvolver: ConvolverNodeLike | null = null;
  private reverbReturn: GainNodeLike | null = null;
  private muted = false;
  private masterVolume = 0.85;
  private gestureDetach: (() => void) | null = null;

  constructor(contextFactory?: AudioContextFactory) {
    this.contextFactory = contextFactory ?? defaultAudioContextFactory;
  }

  isInitialized(): boolean {
    return this.ctx !== null && this.masterGain !== null;
  }

  isMuted(): boolean {
    return this.muted;
  }

  getMasterVolume(): number {
    return this.masterVolume;
  }

  getContext(): AudioContextLike | null {
    return this.ctx;
  }

  getMasterGain(): GainNodeLike | null {
    return this.masterGain;
  }

  getReverbSend(): GainNodeLike | null {
    return this.reverbSend;
  }

  getCurrentTime(): number {
    return this.ctx?.currentTime ?? 0;
  }

  async resume(): Promise<boolean> {
    if (!this.ctx) {
      try {
        const created = this.contextFactory();
        const gain = created.createGain();
        gain.connect(created.destination);
        this.ctx = created;
        this.masterGain = gain;
        this.applyMasterGain();

        if (typeof created.createConvolver === 'function') {
          try {
            const send = created.createGain();
            setAudioParamValue(send.gain, 1.0, created.currentTime);
            const convolver = created.createConvolver();
            convolver.buffer = createStereoReverbImpulse(created, 2.7, 2.75);
            const wetReturn = created.createGain();
            setAudioParamValue(wetReturn.gain, 0.38, created.currentTime);
            send.connect(convolver);
            convolver.connect(wetReturn);
            wetReturn.connect(gain);
            this.reverbSend = send;
            this.reverbConvolver = convolver;
            this.reverbReturn = wetReturn;
          } catch {
            this.reverbSend = null;
          }
        }
      } catch {
        return false;
      }
    }

    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        return false;
      }
    }

    return true;
  }

  setMuted(muted: boolean): void {
    this.muted = Boolean(muted);
    this.applyMasterGain();
  }

  setMasterVolume(vol: number): void {
    this.masterVolume = clamp01(vol);
    this.applyMasterGain();
  }

  syncListener(position: Vec3Tuple, forward: Vec3Tuple, up: Vec3Tuple): void {
    if (!this.ctx) return;
    const listener = this.ctx.listener;
    if (!listener) return;

    const now = this.ctx.currentTime;

    if (
      listener.positionX &&
      listener.positionY &&
      listener.positionZ &&
      listener.forwardX &&
      listener.forwardY &&
      listener.forwardZ &&
      listener.upX &&
      listener.upY &&
      listener.upZ
    ) {
      setAudioParamValue(listener.positionX, position[0], now);
      setAudioParamValue(listener.positionY, position[1], now);
      setAudioParamValue(listener.positionZ, position[2], now);
      setAudioParamValue(listener.forwardX, forward[0], now);
      setAudioParamValue(listener.forwardY, forward[1], now);
      setAudioParamValue(listener.forwardZ, forward[2], now);
      setAudioParamValue(listener.upX, up[0], now);
      setAudioParamValue(listener.upY, up[1], now);
      setAudioParamValue(listener.upZ, up[2], now);
      return;
    }

    if (typeof listener.setPosition === 'function') {
      listener.setPosition(position[0], position[1], position[2]);
    }
    if (typeof listener.setOrientation === 'function') {
      listener.setOrientation(
        forward[0],
        forward[1],
        forward[2],
        up[0],
        up[1],
        up[2]
      );
    }
  }

  attachGestureUnlock(target: EventTarget | undefined = typeof window !== 'undefined' ? window : undefined): () => void {
    if (this.gestureDetach) {
      return this.gestureDetach;
    }
    if (!target) {
      return () => undefined;
    }

    const events = ['pointerdown', 'keydown', 'click'] as const;
    const handleGesture = () => {
      void this.resume().then((ok) => {
        if (ok && this.ctx?.state === 'running') {
          detach();
        }
      });
    };

    const detach = () => {
      for (const evt of events) {
        target.removeEventListener(evt, handleGesture);
      }
      this.gestureDetach = null;
    };

    for (const evt of events) {
      target.addEventListener(evt, handleGesture, { passive: true });
    }

    this.gestureDetach = detach;
    return detach;
  }

  async dispose(): Promise<void> {
    if (this.gestureDetach) {
      this.gestureDetach();
      this.gestureDetach = null;
    }

    for (const node of [this.reverbSend, this.reverbConvolver, this.reverbReturn, this.masterGain]) {
      if (!node) continue;
      try {
        node.disconnect();
      } catch {
        // ignore disconnect errors during teardown
      }
    }
    this.reverbSend = null;
    this.reverbConvolver = null;
    this.reverbReturn = null;
    this.masterGain = null;

    if (this.ctx) {
      const ctxToClose = this.ctx;
      this.ctx = null;
      if (ctxToClose.state !== 'closed') {
        try {
          await ctxToClose.close();
        } catch {
          // ignore close errors during teardown
        }
      }
    }
  }

  private applyMasterGain(): void {
    if (!this.masterGain || !this.ctx) return;
    const targetGain = this.muted ? 0 : this.masterVolume;
    setAudioParamValue(this.masterGain.gain, targetGain, this.ctx.currentTime);
  }
}

export const audioEngine = new AudioEngine();
