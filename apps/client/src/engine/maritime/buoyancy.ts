import {
  DEFAULT_WAVE_SPECTRUM,
  getWaveHeight,
  type GerstnerWave
} from '@penn-ar-bed/shared';

export type Vec3Tuple = [number, number, number];
export type QuatTuple = [number, number, number, number];

export interface HullSamplePoint {
  readonly id: 'bow' | 'stern' | 'port_fore' | 'starboard_fore' | 'port_aft' | 'starboard_aft';
  readonly localPos: Vec3Tuple;
  readonly weight: number;
}

/**
 * 6 hull buoyancy sample points in boat local space (meters, Y-up, +Z = bow).
 */
export const HULL_SAMPLE_POINTS: readonly HullSamplePoint[] = [
  { id: 'bow', localPos: [0, -0.3, 2.3], weight: 1.0 },
  { id: 'stern', localPos: [0, -0.3, -2.3], weight: 1.0 },
  { id: 'port_fore', localPos: [-0.85, -0.25, 1.1], weight: 1.0 },
  { id: 'starboard_fore', localPos: [0.85, -0.25, 1.1], weight: 1.0 },
  { id: 'port_aft', localPos: [-0.85, -0.25, -1.1], weight: 1.0 },
  { id: 'starboard_aft', localPos: [0.85, -0.25, -1.1], weight: 1.0 }
] as const;

export const DEFAULT_BOAT_MASS_KG = 650;
const GRAVITY = 9.81;

export interface BuoyancyInput {
  position: Vec3Tuple;
  quaternion: QuatTuple;
  linearVelocity: Vec3Tuple;
  angularVelocity: Vec3Tuple;
  timeSec: number;
  tideHeight?: number;
  seaScale?: number;
  spectrum?: readonly GerstnerWave[];
  massKg?: number;
  gravity?: number;
}

export interface HullPointSampleResult {
  id: HullSamplePoint['id'];
  localPos: Vec3Tuple;
  worldPos: Vec3Tuple;
  waterHeight: number;
  submersionDepth: number;
  upwardForce: number;
}

export interface BuoyancyOutput {
  force: Vec3Tuple;
  torque: Vec3Tuple;
  submergedCount: number;
  submersionRatio: number;
  meanWaveHeight: number;
  sampleResults: HullPointSampleResult[];
}

/**
 * Rotates a 3D vector by quaternion [x, y, z, w].
 */
export function rotateVec3ByQuat(v: Vec3Tuple, q: QuatTuple): Vec3Tuple {
  const [vx, vy, vz] = v;
  const [qx, qy, qz, qw] = q;

  const ix = qw * vx + qy * vz - qz * vy;
  const iy = qw * vy + qz * vx - qx * vz;
  const iz = qw * vz + qx * vy - qy * vx;
  const iw = -qx * vx - qy * vy - qz * vz;

  return [
    ix * qw + iw * -qx + iy * -qz - iz * -qy,
    iy * qw + iw * -qy + iz * -qx - ix * -qz,
    iz * qw + iw * -qz + ix * -qy - iy * -qx
  ];
}

/**
 * Inverse-rotates a world vector into local space using conjugate of unit quaternion [x, y, z, w].
 */
export function invRotateVec3ByQuat(v: Vec3Tuple, q: QuatTuple): Vec3Tuple {
  return rotateVec3ByQuat(v, [-q[0], -q[1], -q[2], q[3]]);
}

/**
 * Pure 6-point Archimedes buoyancy, pitch/roll restoring torque,
 * hydrodynamic linear/angular damping, and keel righting moment.
 */
export function computeHullBuoyancy(input: BuoyancyInput): BuoyancyOutput {
  const {
    position,
    quaternion,
    linearVelocity,
    angularVelocity,
    timeSec,
    tideHeight = 0,
    seaScale = 1.0,
    spectrum = DEFAULT_WAVE_SPECTRUM,
    massKg = DEFAULT_BOAT_MASS_KG,
    gravity = GRAVITY
  } = input;

  // Calibrated so at resting draft (~0.27m average depth across 6 points), upward lift matches weight.
  const weight = massKg * gravity;
  const stiffnessPerPoint = weight / (6 * 0.27);
  const maxLinearDraft = 0.85;

  let totalUpwardForce = 0;
  let torqueX = 0;
  let torqueY = 0;
  let torqueZ = 0;
  let submergedCount = 0;
  let submersionSum = 0;
  let waveHeightSum = 0;

  const sampleResults: HullPointSampleResult[] = new Array(HULL_SAMPLE_POINTS.length);

  for (let i = 0; i < HULL_SAMPLE_POINTS.length; i++) {
    const sample = HULL_SAMPLE_POINTS[i];
    const relWorld = rotateVec3ByQuat(sample.localPos, quaternion);
    const wx = position[0] + relWorld[0];
    const wy = position[1] + relWorld[1];
    const wz = position[2] + relWorld[2];

    const waterHeight = getWaveHeight(wx, wz, timeSec, spectrum, seaScale) + tideHeight;
    waveHeightSum += waterHeight;

    const rawDepth = Math.max(0, waterHeight - wy);
    let pointForce = 0;

    if (rawDepth > 0) {
      submergedCount += 1;
      const effectiveDepth =
        rawDepth <= maxLinearDraft
          ? rawDepth
          : maxLinearDraft + (rawDepth - maxLinearDraft) * 0.45;
      pointForce = sample.weight * stiffnessPerPoint * Math.min(effectiveDepth, 1.5);
      submersionSum += Math.min(1, rawDepth / 0.55);

      totalUpwardForce += pointForce;

      // Torque tau = r x F with F = (0, pointForce, 0):
      // tau_x = -r_z * pointForce, tau_y = 0, tau_z = r_x * pointForce
      torqueX += -relWorld[2] * pointForce;
      torqueZ += relWorld[0] * pointForce;
    }

    sampleResults[i] = {
      id: sample.id,
      localPos: sample.localPos,
      worldPos: [wx, wy, wz],
      waterHeight,
      submersionDepth: rawDepth,
      upwardForce: pointForce
    };
  }

  const submersionRatio = submersionSum / HULL_SAMPLE_POINTS.length;
  const meanWaveHeight = waveHeightSum / HULL_SAMPLE_POINTS.length;

  // Hydrodynamic linear damping in boat local frame (keel strongly resists lateral slip)
  const localVel = invRotateVec3ByQuat(linearVelocity, quaternion);
  const dampFactor = submersionRatio;

  const localDampForce: Vec3Tuple = [
    -localVel[0] * 1100 * dampFactor, // Lateral keel resistance
    -localVel[1] * 3400 * dampFactor, // Vertical heave damping
    -localVel[2] * 145 * dampFactor // Longitudinal hull drag
  ];
  const worldDampForce = rotateVec3ByQuat(localDampForce, quaternion);

  // Keel righting moment: upWorld x (0, 1, 0) = (-upWorld.z, 0, upWorld.x)
  const upWorld = rotateVec3ByQuat([0, 1, 0], quaternion);
  const keelStiffness = 1750 * (0.25 + 0.75 * submersionRatio);
  const keelRightingX = -upWorld[2] * keelStiffness;
  const keelRightingZ = upWorld[0] * keelStiffness;

  // Hydrodynamic angular damping (local space so yaw vs pitch/roll can be tuned cleanly)
  const localAngVel = invRotateVec3ByQuat(angularVelocity, quaternion);
  const localAngDamp: Vec3Tuple = [
    -localAngVel[0] * 1050 * (0.15 + 0.85 * dampFactor),
    -localAngVel[1] * 520 * (0.15 + 0.85 * dampFactor),
    -localAngVel[2] * 1050 * (0.15 + 0.85 * dampFactor)
  ];
  const worldAngDamp = rotateVec3ByQuat(localAngDamp, quaternion);

  torqueX += keelRightingX + worldAngDamp[0];
  torqueY += worldAngDamp[1];
  torqueZ += keelRightingZ + worldAngDamp[2];

  return {
    force: [
      worldDampForce[0],
      totalUpwardForce + worldDampForce[1],
      worldDampForce[2]
    ],
    torque: [torqueX, torqueY, torqueZ],
    submergedCount,
    submersionRatio,
    meanWaveHeight,
    sampleResults
  };
}
