import type { WeatherType } from '../world/state.js';

export interface GerstnerWave {
  dirX: number;
  dirZ: number;
  amplitude: number;
  wavelength: number;
  steepness: number;
  speed: number;
}

export type SeaState = 'calm' | 'moderate' | 'rough';

export const SEA_STATE_SCALES: Record<SeaState, number> = {
  calm: 0.45,
  moderate: 1.0,
  rough: 1.65
};

export const WEATHER_SEA_SCALE: Record<WeatherType, number> = {
  clear: 0.55,
  mist: 0.75,
  drizzle: 1.0,
  squall: 1.6
};

export function getSeaScaleForWeather(weather: WeatherType): number {
  return WEATHER_SEA_SCALE[weather];
}

const GRAVITY = 9.81;

/**
 * 5-component directional Atlantic swell & cross-chop spectrum.
 * Shared verbatim between CPU buoyancy and GPU vertex shader uniforms.
 */
export const DEFAULT_WAVE_SPECTRUM: readonly GerstnerWave[] = [
  {
    dirX: 0.38,
    dirZ: -0.925,
    amplitude: 0.42,
    wavelength: 28.0,
    steepness: 0.55,
    speed: 1.0
  },
  {
    dirX: -0.35,
    dirZ: -0.937,
    amplitude: 0.24,
    wavelength: 17.5,
    steepness: 0.48,
    speed: 1.05
  },
  {
    dirX: 0.78,
    dirZ: -0.626,
    amplitude: 0.14,
    wavelength: 10.5,
    steepness: 0.42,
    speed: 1.1
  },
  {
    dirX: -0.72,
    dirZ: -0.694,
    amplitude: 0.09,
    wavelength: 6.8,
    steepness: 0.38,
    speed: 1.15
  },
  {
    dirX: 0.18,
    dirZ: -0.984,
    amplitude: 0.05,
    wavelength: 4.2,
    steepness: 0.32,
    speed: 1.2
  }
];

export interface WaveSample {
  displacement: [number, number, number];
  normal: [number, number, number];
}

export function getWaveDisplacementAndNormal(
  x0: number,
  z0: number,
  timeSec: number,
  spectrum: readonly GerstnerWave[] = DEFAULT_WAVE_SPECTRUM,
  seaScale = 1.0
): WaveSample {
  const count = spectrum.length;
  if (count === 0 || seaScale <= 0) {
    return {
      displacement: [0, 0, 0],
      normal: [0, 1, 0]
    };
  }

  let dx = 0;
  let dy = 0;
  let dz = 0;

  let nxAcc = 0;
  let nyAcc = 0;
  let nzAcc = 0;

  for (let i = 0; i < count; i++) {
    const wave = spectrum[i];
    const amp = wave.amplitude * seaScale;
    if (amp <= 0 || wave.wavelength <= 0) continue;

    const dirLen = Math.hypot(wave.dirX, wave.dirZ) || 1;
    const dirX = wave.dirX / dirLen;
    const dirZ = wave.dirZ / dirLen;

    const k = (2 * Math.PI) / wave.wavelength;
    const omega = Math.sqrt(GRAVITY * k) * wave.speed;
    const denom = k * amp * count;
    const q = denom > 1e-8 ? Math.min(wave.steepness / denom, 1 / denom) : 0;

    const theta = k * (dirX * x0 + dirZ * z0) - omega * timeSec;
    const cosTheta = Math.cos(theta);
    const sinTheta = Math.sin(theta);

    dx += q * amp * dirX * cosTheta;
    dz += q * amp * dirZ * cosTheta;
    dy += amp * sinTheta;

    nxAcc += dirX * k * amp * cosTheta;
    nyAcc += q * k * amp * sinTheta;
    nzAcc += dirZ * k * amp * cosTheta;
  }

  const rawNx = -nxAcc;
  const rawNy = 1 - nyAcc;
  const rawNz = -nzAcc;
  const nLen = Math.hypot(rawNx, rawNy, rawNz) || 1;

  return {
    displacement: [dx, dy, dz],
    normal: [rawNx / nLen, rawNy / nLen, rawNz / nLen]
  };
}

/**
 * Evaluates Gerstner wave height at displaced world (x, z) using 2-step fixed-point
 * horizontal inversion so CPU buoyancy stays locked in phase with the GPU vertex shader.
 */
export function getWaveHeight(
  x: number,
  z: number,
  timeSec: number,
  spectrum: readonly GerstnerWave[] = DEFAULT_WAVE_SPECTRUM,
  seaScale = 1.0
): number {
  const step0 = getWaveDisplacementAndNormal(x, z, timeSec, spectrum, seaScale);
  const x1 = x - step0.displacement[0];
  const z1 = z - step0.displacement[2];

  const step1 = getWaveDisplacementAndNormal(x1, z1, timeSec, spectrum, seaScale);
  const x2 = x - step1.displacement[0];
  const z2 = z - step1.displacement[2];

  const step2 = getWaveDisplacementAndNormal(x2, z2, timeSec, spectrum, seaScale);
  return step2.displacement[1];
}
