import { describe, expect, it } from 'vitest';
import { DEFAULT_WAVE_SPECTRUM, getWaveHeight } from '@penn-ar-bed/shared';
import {
  DEFAULT_BOAT_MASS_KG,
  HULL_SAMPLE_POINTS,
  computeHullBuoyancy,
  type QuatTuple,
  type Vec3Tuple
} from '../buoyancy';

const IDENTITY_QUAT: QuatTuple = [0, 0, 0, 1];

function eulerToQuat(pitch: number, yaw: number, roll: number): QuatTuple {
  const cy = Math.cos(yaw * 0.5);
  const sy = Math.sin(yaw * 0.5);
  const cp = Math.cos(pitch * 0.5);
  const sp = Math.sin(pitch * 0.5);
  const cr = Math.cos(roll * 0.5);
  const sr = Math.sin(roll * 0.5);

  // YXZ intrinsic order
  return [
    cy * sp * cr + sy * cp * sr,
    sy * cp * cr - cy * sp * sr,
    cy * cp * sr - sy * sp * cr,
    cy * cp * cr + sy * sp * sr
  ];
}

describe('buoyancy (6-point hull simulation)', () => {
  it('defines the 6 hull sample points in boat local space', () => {
    expect(HULL_SAMPLE_POINTS).toHaveLength(6);
    const coords = HULL_SAMPLE_POINTS.map((p) => p.localPos);
    expect(coords).toEqual([
      [0, -0.3, 2.3],
      [0, -0.3, -2.3],
      [-0.85, -0.25, 1.1],
      [0.85, -0.25, 1.1],
      [-0.85, -0.25, -1.1],
      [0.85, -0.25, -1.1]
    ]);
  });

  it('lifts a submerged hull with upward Archimedes force exceeding weight', () => {
    const out = computeHullBuoyancy({
      position: [0, -0.6, 0],
      quaternion: IDENTITY_QUAT,
      linearVelocity: [0, 0, 0],
      angularVelocity: [0, 0, 0],
      timeSec: 0,
      seaScale: 0,
      tideHeight: 0
    });

    expect(out.submergedCount).toBe(6);
    expect(out.force[1]).toBeGreaterThan(DEFAULT_BOAT_MASS_KG * 9.81 * 2);
  });

  it('produces zero upward force when hull is airborne above water', () => {
    const out = computeHullBuoyancy({
      position: [0, 3.0, 0],
      quaternion: IDENTITY_QUAT,
      linearVelocity: [0, 0, 0],
      angularVelocity: [0, 0, 0],
      timeSec: 0,
      seaScale: 0,
      tideHeight: 0
    });

    expect(out.submergedCount).toBe(0);
    expect(out.force[1]).toBe(0);
  });

  it('settles near equilibrium in calm water under vertical integration', () => {
    let y = 0.8;
    let vy = 0;
    const dt = 1 / 60;
    const mass = DEFAULT_BOAT_MASS_KG;

    for (let step = 0; step < 360; step++) {
      const out = computeHullBuoyancy({
        position: [0, y, 0],
        quaternion: IDENTITY_QUAT,
        linearVelocity: [0, vy, 0],
        angularVelocity: [0, 0, 0],
        timeSec: step * dt,
        seaScale: 0,
        tideHeight: 0,
        massKg: mass
      });
      const ay = out.force[1] / mass - 9.81;
      vy += ay * dt;
      y += vy * dt;
    }

    expect(Math.abs(y)).toBeLessThan(0.06);
    expect(Math.abs(vy)).toBeLessThan(0.05);
  });

  it('responds to Gerstner wave height and tideHeight shifts', () => {
    const t = 4.2;
    const lowTide = computeHullBuoyancy({
      position: [12, -0.1, 25],
      quaternion: IDENTITY_QUAT,
      linearVelocity: [0, 0, 0],
      angularVelocity: [0, 0, 0],
      timeSec: t,
      seaScale: 1.0,
      tideHeight: -0.55,
      spectrum: DEFAULT_WAVE_SPECTRUM
    });

    const highTide = computeHullBuoyancy({
      position: [12, -0.1, 25],
      quaternion: IDENTITY_QUAT,
      linearVelocity: [0, 0, 0],
      angularVelocity: [0, 0, 0],
      timeSec: t,
      seaScale: 1.0,
      tideHeight: 0.55,
      spectrum: DEFAULT_WAVE_SPECTRUM
    });

    expect(highTide.meanWaveHeight - lowTide.meanWaveHeight).toBeCloseTo(1.1, 4);
    expect(highTide.force[1]).toBeGreaterThan(lowTide.force[1]);

    const bowSample = highTide.sampleResults[0];
    const expectedBowWave =
      getWaveHeight(bowSample.worldPos[0], bowSample.worldPos[2], t, DEFAULT_WAVE_SPECTRUM, 1.0) +
      0.55;
    expect(bowSample.waterHeight).toBeCloseTo(expectedBowWave, 5);
  });

  it('generates pitch and roll restoring torques + keel righting moment', () => {
    // Positive pitch around X lowers +Z (bow) into water -> negative X torque lifts bow back up
    const bowDownQuat = eulerToQuat(0.25, 0, 0);
    const bowDown = computeHullBuoyancy({
      position: [0, 0, 0],
      quaternion: bowDownQuat,
      linearVelocity: [0, 0, 0],
      angularVelocity: [0, 0, 0],
      timeSec: 0,
      seaScale: 0
    });
    expect(bowDown.torque[0]).toBeLessThan(-500);

    // Negative roll around Z lowers +X (starboard) into water -> positive Z torque lifts starboard up
    const starboardDownQuat = eulerToQuat(0, 0, -0.32);
    const starboardDown = computeHullBuoyancy({
      position: [0, 0, 0],
      quaternion: starboardDownQuat,
      linearVelocity: [0, 0, 0],
      angularVelocity: [0, 0, 0],
      timeSec: 0,
      seaScale: 0
    });
    expect(starboardDown.torque[2]).toBeGreaterThan(500);
  });

  it('applies stronger lateral keel damping than longitudinal drag', () => {
    const lateralSlide = computeHullBuoyancy({
      position: [0, 0, 0],
      quaternion: IDENTITY_QUAT,
      linearVelocity: [2.0, 0, 0] as Vec3Tuple,
      angularVelocity: [0, 0, 0],
      timeSec: 0,
      seaScale: 0
    });

    const forwardMove = computeHullBuoyancy({
      position: [0, 0, 0],
      quaternion: IDENTITY_QUAT,
      linearVelocity: [0, 0, 2.0] as Vec3Tuple,
      angularVelocity: [0, 0, 0],
      timeSec: 0,
      seaScale: 0
    });

    expect(Math.abs(lateralSlide.force[0])).toBeGreaterThan(Math.abs(forwardMove.force[2]) * 4);
  });
});
