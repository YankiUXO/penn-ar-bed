import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WAVE_SPECTRUM,
  SEA_STATE_SCALES,
  WEATHER_SEA_SCALE,
  getSeaScaleForWeather,
  getWaveDisplacementAndNormal,
  getWaveHeight
} from '../src/index.js';

describe('Gerstner Ocean Wave Spectrum', () => {
  it('keeps displacement bounded by spectrum amplitudes', () => {
    const maxAmp = DEFAULT_WAVE_SPECTRUM.reduce((sum, w) => sum + w.amplitude, 0);
    for (let x = -40; x <= 40; x += 8) {
      for (let z = 10; z <= 140; z += 15) {
        const h = getWaveHeight(x, z, 12.5, DEFAULT_WAVE_SPECTRUM, SEA_STATE_SCALES.moderate);
        expect(Math.abs(h)).toBeLessThanOrEqual(maxAmp + 1e-6);
      }
    }
  });

  it('inverts horizontal Gerstner displacement accurately in 2 fixed-point steps', () => {
    const timeSec = 7.25;
    const scale = SEA_STATE_SCALES.moderate;

    for (const [x0, z0] of [
      [0, 15],
      [12.5, 42],
      [-28, 95],
      [-35, 125]
    ]) {
      const sample = getWaveDisplacementAndNormal(x0, z0, timeSec, DEFAULT_WAVE_SPECTRUM, scale);
      const displacedX = x0 + sample.displacement[0];
      const displacedZ = z0 + sample.displacement[2];
      const expectedY = sample.displacement[1];

      const invertedY = getWaveHeight(
        displacedX,
        displacedZ,
        timeSec,
        DEFAULT_WAVE_SPECTRUM,
        scale
      );
      expect(Math.abs(invertedY - expectedY)).toBeLessThan(0.015);
    }
  });

  it('produces unit-length upward-facing analytic normals', () => {
    for (const scale of [SEA_STATE_SCALES.calm, SEA_STATE_SCALES.moderate, SEA_STATE_SCALES.rough]) {
      for (let i = 0; i < 10; i++) {
        const { normal } = getWaveDisplacementAndNormal(
          i * 7.3 - 20,
          i * 11.1 + 5,
          3.4 + i * 0.5,
          DEFAULT_WAVE_SPECTRUM,
          scale
        );
        const len = Math.hypot(normal[0], normal[1], normal[2]);
        expect(len).toBeCloseTo(1, 5);
        expect(normal[1]).toBeGreaterThan(0);
      }
    }
  });

  it('scales wave height monotonically across calm < moderate < rough', () => {
    const calmAmp = Math.abs(
      getWaveDisplacementAndNormal(5, 25, 2.0, DEFAULT_WAVE_SPECTRUM, SEA_STATE_SCALES.calm)
        .displacement[1]
    );
    const modAmp = Math.abs(
      getWaveDisplacementAndNormal(5, 25, 2.0, DEFAULT_WAVE_SPECTRUM, SEA_STATE_SCALES.moderate)
        .displacement[1]
    );
    const roughAmp = Math.abs(
      getWaveDisplacementAndNormal(5, 25, 2.0, DEFAULT_WAVE_SPECTRUM, SEA_STATE_SCALES.rough)
        .displacement[1]
    );

    expect(calmAmp).toBeLessThan(modAmp);
    expect(modAmp).toBeLessThan(roughAmp);
  });

  it('maps weather types deterministically to canonical sea scales', () => {
    expect(WEATHER_SEA_SCALE).toEqual({
      clear: 0.55,
      mist: 0.75,
      drizzle: 1.0,
      squall: 1.6
    });
    expect(getSeaScaleForWeather('clear')).toBe(0.55);
    expect(getSeaScaleForWeather('mist')).toBe(0.75);
    expect(getSeaScaleForWeather('drizzle')).toBe(1.0);
    expect(getSeaScaleForWeather('squall')).toBe(1.6);
  });
});
