import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WAVE_SPECTRUM,
  SEA_STATE_SCALES,
  getWaveHeight,
  type WeatherType
} from '@penn-ar-bed/shared';
import { computeHullBuoyancy, type QuatTuple } from '../buoyancy';
import { CAPSIZE_ROLL_RAD, computeSailAndOarForces } from '../sailPhysics';

function eulerToQuat(pitch: number, yaw: number, roll: number): QuatTuple {
  const cy = Math.cos(yaw * 0.5);
  const sy = Math.sin(yaw * 0.5);
  const cp = Math.cos(pitch * 0.5);
  const sp = Math.sin(pitch * 0.5);
  const cr = Math.cos(roll * 0.5);
  const sr = Math.sin(roll * 0.5);

  return [
    cy * sp * cr + sy * cp * sr,
    sy * cp * cr - cy * sp * sr,
    cy * cp * sr - sy * sp * cr,
    cy * cp * cr + sy * sp * sr
  ];
}

function resolveOceanSeaScales(oceanSource: string): Record<WeatherType, number> | null {
  const blockMatch = oceanSource.match(
    /WEATHER_SEA_SCALE[^=]*=\s*\{([\s\S]*?)\};/
  );
  if (!blockMatch) return null;

  const extract = (key: WeatherType): number => {
    const m = blockMatch[1].match(new RegExp(`${key}:\\s*([0-9.]+)`));
    return m ? Number(m[1]) : NaN;
  };

  return {
    clear: extract('clear'),
    mist: extract('mist'),
    drizzle: extract('drizzle'),
    squall: extract('squall')
  };
}

function resolveBoatSeaScales(boatSource: string): Record<WeatherType, number> | null {
  if (!boatSource.includes('function weatherToSeaScale')) return null;

  const fnMatch = boatSource.match(
    /function weatherToSeaScale[\s\S]*?switch\s*\(weather\)\s*\{([\s\S]*?)\n\}/
  );
  if (!fnMatch) return null;
  const body = fnMatch[1];

  const evalCase = (key: WeatherType): number => {
    // Check explicit case first, then fall back to default
    const caseIdx = body.indexOf(`case '${key}'`);
    const slice = caseIdx >= 0 ? body.slice(caseIdx) : body.slice(body.indexOf('default:'));
    const retMatch = slice.match(/return\s+([^;]+);/);
    if (!retMatch) return NaN;
    const expr = retMatch[1].trim();
    if (expr === 'SEA_STATE_SCALES.calm') return SEA_STATE_SCALES.calm;
    if (expr === 'SEA_STATE_SCALES.moderate') return SEA_STATE_SCALES.moderate;
    if (expr === 'SEA_STATE_SCALES.rough') return SEA_STATE_SCALES.rough;
    return Number(expr);
  };

  return {
    clear: evalCase('clear'),
    mist: evalCase('mist'),
    drizzle: evalCase('drizzle'),
    squall: evalCase('squall')
  };
}

describe('Challenger Probes: Buoyancy, Sail Physics & CPU/GPU Wave Sync', () => {
  it('keeps computeHullBuoyancy NaN-free and finite across extreme yaw/pitch/roll angles in squall seas', () => {
    const yaws = [-Math.PI, -Math.PI * 0.5, 0, Math.PI * 0.5, Math.PI];
    const pitches = [-Math.PI * 0.5, -Math.PI * 0.25, 0, Math.PI * 0.25, Math.PI * 0.5];
    const rolls = [-Math.PI, -CAPSIZE_ROLL_RAD - 0.15, 0, CAPSIZE_ROLL_RAD + 0.15, Math.PI];

    for (const yaw of yaws) {
      for (const pitch of pitches) {
        for (const roll of rolls) {
          const out = computeHullBuoyancy({
            position: [0, 0.1, 45],
            quaternion: eulerToQuat(pitch, yaw, roll),
            linearVelocity: [4.5, -2.0, -3.5],
            angularVelocity: [1.2, -0.8, 1.5],
            timeSec: 19.4,
            tideHeight: 0.45,
            seaScale: SEA_STATE_SCALES.rough
          });

          for (const val of [
            ...out.force,
            ...out.torque,
            out.submersionRatio,
            out.meanWaveHeight
          ]) {
            expect(Number.isFinite(val)).toBe(true);
          }
          expect(out.submersionRatio).toBeGreaterThanOrEqual(0);
          expect(out.submersionRatio).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('handles zero wind, gale-force wind, extreme angles, and exact capsize boundary in computeSailAndOarForces', () => {
    const windSpeeds = [0, 12, 60];
    const yaws = [-Math.PI, -Math.PI * 0.5, 0, Math.PI * 0.5, Math.PI];
    const rolls = [-Math.PI, -CAPSIZE_ROLL_RAD - 0.01, 0, CAPSIZE_ROLL_RAD + 0.01, Math.PI];

    for (const windSpeedKnots of windSpeeds) {
      for (const boatYaw of yaws) {
        for (const boatRoll of rolls) {
          for (const sailHoisted of [true, false]) {
            const out = computeSailAndOarForces({
              boatYaw,
              boatRoll,
              boatVelocity: [2.5, 0, -2.5],
              windDirectionRad: 1.1,
              windSpeedKnots,
              gustFactor: 1.5,
              sailHoisted,
              sailTrim: 1.0,
              yardAngle: 0.6,
              rudderAngle: -0.5,
              rowInput: 1,
              submersionRatio: 0.85
            });

            for (const val of [
              ...out.apparentWindWorld,
              out.apparentWindKnots,
              out.apparentWindAngleRad,
              out.angleOffBowDeg,
              out.pennantLocalYawRad,
              out.sailForwardForce,
              out.oarForwardForce,
              out.forwardForce,
              out.lateralForce,
              ...out.worldForce,
              out.rollTorque,
              out.yawTorque,
              ...out.worldTorque
            ]) {
              expect(Number.isFinite(val)).toBe(true);
            }
          }
        }
      }
    }

    // Exact capsize transition: <= CAPSIZE_ROLL_RAD is safe, > CAPSIZE_ROLL_RAD triggers capsize
    const atBoundary = computeSailAndOarForces({
      boatYaw: 0,
      boatRoll: CAPSIZE_ROLL_RAD,
      boatVelocity: [0, 0, 0],
      windDirectionRad: 0,
      windSpeedKnots: 15,
      sailHoisted: true,
      sailTrim: 1.0,
      yardAngle: 0,
      rudderAngle: 0,
      rowInput: 0
    });
    expect(atBoundary.isCapsized).toBe(false);

    const pastBoundary = computeSailAndOarForces({
      boatYaw: 0,
      boatRoll: CAPSIZE_ROLL_RAD + 1e-4,
      boatVelocity: [0, 0, 0],
      windDirectionRad: 0,
      windSpeedKnots: 15,
      sailHoisted: true,
      sailTrim: 1.0,
      yardAngle: 0,
      rudderAngle: 0,
      rowInput: 0
    });
    expect(pastBoundary.isCapsized).toBe(true);
  });

  it('keeps GPU Ocean.tsx and CPU BoatController.tsx seaScale synchronized across all weather states', () => {
    const oceanPath = path.resolve(__dirname, '../../environment/Ocean.tsx');
    const boatPath = path.resolve(__dirname, '../BoatController.tsx');
    const oceanSource = fs.readFileSync(oceanPath, 'utf8');
    const boatSource = fs.readFileSync(boatPath, 'utf8');

    const oceanScales = resolveOceanSeaScales(oceanSource);
    const boatScales = resolveBoatSeaScales(boatSource);

    // If both files were refactored to share a canonical WEATHER_SEA_SCALE helper from shared, both match
    if (!oceanScales && !boatScales) {
      expect(oceanSource).toContain('@penn-ar-bed/shared');
      expect(boatSource).toContain('@penn-ar-bed/shared');
      return;
    }

    expect(oceanScales).not.toBeNull();
    expect(boatScales).not.toBeNull();
    if (!oceanScales || !boatScales) return;

    for (const weather of ['clear', 'mist', 'drizzle', 'squall'] as const) {
      const hOcean = getWaveHeight(5.5, 40, 1.5, DEFAULT_WAVE_SPECTRUM, oceanScales[weather]);
      const hBoat = getWaveHeight(5.5, 40, 1.5, DEFAULT_WAVE_SPECTRUM, boatScales[weather]);
      expect(oceanScales[weather]).toBeCloseTo(boatScales[weather], 4);
      expect(Math.abs(hOcean - hBoat)).toBeLessThan(0.005);
    }
  });
});
