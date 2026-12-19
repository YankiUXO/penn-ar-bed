import type { PointOfSail } from '../../state/gameStore';
import type { Vec3Tuple } from './buoyancy';

export const KNOT_TO_MS = 0.514444;
export const CAPSIZE_ROLL_RAD = (65 * Math.PI) / 180;
export const MAX_RUDDER_RAD = (35 * Math.PI) / 180;
export const MAX_YARD_RAD = (60 * Math.PI) / 180;
export const MIN_SAIL_TRIM = 0.25;
export const MAX_SAIL_TRIM = 1.0;

export interface SailPhysicsInput {
  boatYaw: number;
  boatRoll: number;
  boatVelocity: Vec3Tuple;
  windDirectionRad: number;
  windSpeedKnots: number;
  gustFactor?: number;
  sailHoisted: boolean;
  sailTrim: number;
  yardAngle: number;
  rudderAngle: number;
  rowInput: number;
  submersionRatio?: number;
}

export interface SailPhysicsOutput {
  apparentWindWorld: Vec3Tuple;
  apparentWindKnots: number;
  apparentWindAngleRad: number;
  angleOffBowDeg: number;
  pennantLocalYawRad: number;
  pointOfSail: PointOfSail;
  sailForwardForce: number;
  oarForwardForce: number;
  forwardForce: number;
  lateralForce: number;
  worldForce: Vec3Tuple;
  rollTorque: number;
  yawTorque: number;
  worldTorque: Vec3Tuple;
  isCapsized: boolean;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function classifyPointOfSail(angleOffBowDeg: number): PointOfSail {
  if (angleOffBowDeg < 50) return 'no_go';
  if (angleOffBowDeg < 70) return 'close_hauled';
  if (angleOffBowDeg < 110) return 'beam_reach';
  if (angleOffBowDeg < 150) return 'broad_reach';
  return 'running';
}

const POINT_OF_SAIL_EFFICIENCY: Record<PointOfSail, number> = {
  no_go: 0,
  close_hauled: 0.72,
  beam_reach: 0.9,
  broad_reach: 1.0,
  running: 1.0
};

/**
 * Pure square-rigged sail, oar, rudder, and capsize physics.
 * Local boat convention: +Z = bow, +X = starboard, +Y = up.
 */
export function computeSailAndOarForces(input: SailPhysicsInput): SailPhysicsOutput {
  const {
    boatYaw,
    boatRoll,
    boatVelocity,
    windDirectionRad,
    windSpeedKnots,
    gustFactor = 1.0,
    sailHoisted,
    sailTrim,
    yardAngle,
    rudderAngle,
    rowInput,
    submersionRatio = 1.0
  } = input;

  const waterContact = clamp(submersionRatio * 1.4, 0, 1);

  // Boat horizontal basis vectors in world XZ
  const sinYaw = Math.sin(boatYaw);
  const cosYaw = Math.cos(boatYaw);
  const forwardX = sinYaw;
  const forwardZ = cosYaw;
  const starboardX = cosYaw;
  const starboardZ = -sinYaw;

  // True wind vector (direction wind blows TOWARD)
  const trueWindMs = Math.max(0, windSpeedKnots * gustFactor) * KNOT_TO_MS;
  const vWindX = Math.sin(windDirectionRad) * trueWindMs;
  const vWindZ = Math.cos(windDirectionRad) * trueWindMs;

  // Apparent wind V_app = V_wind - V_boat_horiz
  const vAppX = vWindX - boatVelocity[0];
  const vAppZ = vWindZ - boatVelocity[2];
  const vAppMs = Math.hypot(vAppX, vAppZ);
  const apparentWindKnots = vAppMs / KNOT_TO_MS;

  let apparentWindAngleRad = Math.PI;
  let pennantLocalYawRad = 0;
  let vAppDirX = 0;
  let vAppDirZ = 1;

  if (vAppMs > 1e-4) {
    vAppDirX = vAppX / vAppMs;
    vAppDirZ = vAppZ / vAppMs;

    // Direction wind comes FROM is -V_app_dir
    const fromX = -vAppDirX;
    const fromZ = -vAppDirZ;

    const fromForward = fromX * forwardX + fromZ * forwardZ;
    const fromStarboard = fromX * starboardX + fromZ * starboardZ;
    apparentWindAngleRad = Math.atan2(fromStarboard, fromForward);

    // Pennant streams downwind (+V_app) in boat local coordinates
    const appForward = vAppX * forwardX + vAppZ * forwardZ;
    const appStarboard = vAppX * starboardX + vAppZ * starboardZ;
    pennantLocalYawRad = Math.atan2(appStarboard, appForward);
  }

  const angleOffBowDeg = (Math.abs(apparentWindAngleRad) * 180) / Math.PI;
  const pointOfSail = classifyPointOfSail(angleOffBowDeg);

  const clampedTrim = clamp(sailTrim, MIN_SAIL_TRIM, MAX_SAIL_TRIM);
  const clampedYard = clamp(yardAngle, -MAX_YARD_RAD, MAX_YARD_RAD);
  const clampedRudder = clamp(rudderAngle, -MAX_RUDDER_RAD, MAX_RUDDER_RAD);
  const clampedRow = clamp(rowInput, -1, 1);

  let sailForwardForce = 0;
  let lateralForce = 0;
  let rollTorque = 0;
  let oarForwardForce = 0;

  if (sailHoisted) {
    const lateralWindExposure = vAppDirX * starboardX + vAppDirZ * starboardZ;

    if (pointOfSail !== 'no_go' && vAppMs > 1e-4) {
      const sailNormalX = Math.sin(boatYaw + clampedYard);
      const sailNormalZ = Math.cos(boatYaw + clampedYard);
      const cosCatch = Math.max(0, vAppDirX * sailNormalX + vAppDirZ * sailNormalZ);

      const efficiency = POINT_OF_SAIL_EFFICIENCY[pointOfSail];
      const effectiveCatch = Math.pow(cosCatch, 0.85) * clampedTrim * efficiency;
      const thrustMag = 24 * vAppMs * vAppMs * effectiveCatch;

      sailForwardForce = thrustMag * Math.cos(clampedYard);
      // Aerodynamic leeway component (damped by hull keel drag in buoyancy.ts)
      lateralForce =
        thrustMag * Math.sin(clampedYard) * 0.55 +
        lateralWindExposure * 4.2 * clampedTrim * vAppMs;
    } else if (vAppMs > 1e-4) {
      // Luffing sail in no-go zone yields zero forward drive and slight lateral windage
      lateralForce = lateralWindExposure * 1.8 * clampedTrim * vAppMs;
    }

    // Heeling roll torque around local +Z (positive wind toward starboard tilts mast starboard => -Z torque)
    const broadsideFactor = 0.45 + 0.55 * Math.cos(clampedYard * 0.5);
    rollTorque = -lateralWindExposure * broadsideFactor * clampedTrim * 19.5 * vAppMs * vAppMs;
  } else {
    // Oar propulsion works cleanly regardless of wind direction
    oarForwardForce = clampedRow * 680 * waterContact;
  }

  const forwardForce = sailForwardForce + oarForwardForce;

  // Transform local (lateral, forward) forces to world XZ
  const worldForceX = forwardX * forwardForce + starboardX * lateralForce;
  const worldForceZ = forwardZ * forwardForce + starboardZ * lateralForce;

  // Rudder turning torque + small oar pivot torque
  const forwardSpeed = boatVelocity[0] * forwardX + boatVelocity[2] * forwardZ;
  const steerSign = forwardSpeed >= -0.15 ? 1 : -1;
  const speedAuthority = Math.min(6.0, Math.abs(forwardSpeed)) * 280;
  const pivotAuthority = sailHoisted ? 55 : 210;
  const yawTorque =
    clampedRudder * (steerSign * speedAuthority + pivotAuthority) * waterContact;

  // Transform local roll torque (around boat forward axis) into world torque
  const worldTorqueX = forwardX * rollTorque;
  const worldTorqueZ = forwardZ * rollTorque;

  const isCapsized = Math.abs(boatRoll) > CAPSIZE_ROLL_RAD;

  return {
    apparentWindWorld: [vAppX, 0, vAppZ],
    apparentWindKnots,
    apparentWindAngleRad,
    angleOffBowDeg,
    pennantLocalYawRad,
    pointOfSail,
    sailForwardForce,
    oarForwardForce,
    forwardForce,
    lateralForce,
    worldForce: [worldForceX, 0, worldForceZ],
    rollTorque,
    yawTorque,
    worldTorque: [worldTorqueX, yawTorque, worldTorqueZ],
    isCapsized
  };
}
