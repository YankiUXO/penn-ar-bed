import { describe, expect, it } from 'vitest';
import {
  CAPSIZE_ROLL_RAD,
  KNOT_TO_MS,
  classifyPointOfSail,
  computeSailAndOarForces
} from '../sailPhysics';

const DEG = Math.PI / 180;

describe('sailPhysics (square-rigged sail & oar aerodynamics)', () => {
  it('computes apparent wind V_app = V_wind - V_boat_horiz and downwind pennant angle', () => {
    // Wind blowing toward +Z at 10 knots; boat moving forward (+Z) at 4 knots
    const boatSpeedMs = 4 * KNOT_TO_MS;
    const out = computeSailAndOarForces({
      boatYaw: 0,
      boatRoll: 0,
      boatVelocity: [0, 0, boatSpeedMs],
      windDirectionRad: 0,
      windSpeedKnots: 10,
      sailHoisted: true,
      sailTrim: 1.0,
      yardAngle: 0,
      rudderAngle: 0,
      rowInput: 0
    });

    expect(out.apparentWindKnots).toBeCloseTo(6, 4);
    expect(out.pointOfSail).toBe('running');
    expect(out.angleOffBowDeg).toBeCloseTo(180, 3);
    // Running downwind: pennant streams forward (+Z local => local yaw = 0)
    expect(Math.abs(out.pennantLocalYawRad)).toBeLessThan(0.001);

    // Moving forward in calm wind creates apparent headwind (pennant streams astern, +/-PI)
    const calmMotor = computeSailAndOarForces({
      boatYaw: 0,
      boatRoll: 0,
      boatVelocity: [0, 0, 5 * KNOT_TO_MS],
      windDirectionRad: 0,
      windSpeedKnots: 0,
      sailHoisted: false,
      sailTrim: 0.5,
      yardAngle: 0,
      rudderAngle: 0,
      rowInput: 1
    });
    expect(calmMotor.apparentWindKnots).toBeCloseTo(5, 4);
    expect(calmMotor.pointOfSail).toBe('no_go');
    expect(Math.abs(calmMotor.pennantLocalYawRad)).toBeCloseTo(Math.PI, 4);
  });

  it('classifies all 5 points of sail across apparent wind angles', () => {
    expect(classifyPointOfSail(0)).toBe('no_go');
    expect(classifyPointOfSail(49)).toBe('no_go');
    expect(classifyPointOfSail(55)).toBe('close_hauled');
    expect(classifyPointOfSail(90)).toBe('beam_reach');
    expect(classifyPointOfSail(130)).toBe('broad_reach');
    expect(classifyPointOfSail(175)).toBe('running');
  });

  it('produces zero sail forward drive in the no_go zone (< 50 deg off apparent wind)', () => {
    // Wind blowing toward -Z (Math.PI), boat heading +Z (yaw = 0) -> dead into wind (0 deg)
    const headwind = computeSailAndOarForces({
      boatYaw: 0,
      boatRoll: 0,
      boatVelocity: [0, 0, 0],
      windDirectionRad: Math.PI,
      windSpeedKnots: 16,
      sailHoisted: true,
      sailTrim: 1.0,
      yardAngle: 0,
      rudderAngle: 0,
      rowInput: 0
    });
    expect(headwind.pointOfSail).toBe('no_go');
    expect(headwind.sailForwardForce).toBe(0);
    expect(headwind.forwardForce).toBe(0);

    // 35 deg off bow is still no_go
    const pinch = computeSailAndOarForces({
      boatYaw: 0,
      boatRoll: 0,
      boatVelocity: [0, 0, 0],
      windDirectionRad: (180 - 35) * DEG,
      windSpeedKnots: 16,
      sailHoisted: true,
      sailTrim: 1.0,
      yardAngle: 45 * DEG,
      rudderAngle: 0,
      rowInput: 0
    });
    expect(pinch.pointOfSail).toBe('no_go');
    expect(pinch.sailForwardForce).toBe(0);
  });

  it('produces strong drive when running or broad_reach and responds to yardarm alignment', () => {
    // Running: wind blowing +Z, boat heading +Z
    const running = computeSailAndOarForces({
      boatYaw: 0,
      boatRoll: 0,
      boatVelocity: [0, 0, 0],
      windDirectionRad: 0,
      windSpeedKnots: 14,
      sailHoisted: true,
      sailTrim: 1.0,
      yardAngle: 0,
      rudderAngle: 0,
      rowInput: 0
    });
    expect(running.pointOfSail).toBe('running');
    expect(running.sailForwardForce).toBeGreaterThan(800);

    // Broad reach (wind blowing toward +45 deg, 135 deg off bow): yard trimmed +45 deg beats -45 deg
    const broadAligned = computeSailAndOarForces({
      boatYaw: 0,
      boatRoll: 0,
      boatVelocity: [0, 0, 0],
      windDirectionRad: 45 * DEG,
      windSpeedKnots: 14,
      sailHoisted: true,
      sailTrim: 1.0,
      yardAngle: 45 * DEG,
      rudderAngle: 0,
      rowInput: 0
    });

    const broadMisaligned = computeSailAndOarForces({
      boatYaw: 0,
      boatRoll: 0,
      boatVelocity: [0, 0, 0],
      windDirectionRad: 45 * DEG,
      windSpeedKnots: 14,
      sailHoisted: true,
      sailTrim: 1.0,
      yardAngle: -45 * DEG,
      rudderAngle: 0,
      rowInput: 0
    });

    expect(broadAligned.pointOfSail).toBe('broad_reach');
    expect(broadAligned.sailForwardForce).toBeGreaterThan(broadMisaligned.sailForwardForce * 3);
  });

  it('propels via oars into no_go headwind and astern when sail is furled', () => {
    const rowForward = computeSailAndOarForces({
      boatYaw: 0,
      boatRoll: 0,
      boatVelocity: [0, 0, 0],
      windDirectionRad: Math.PI,
      windSpeedKnots: 15,
      sailHoisted: false,
      sailTrim: 1.0,
      yardAngle: 0,
      rudderAngle: 0,
      rowInput: 1
    });

    expect(rowForward.pointOfSail).toBe('no_go');
    expect(rowForward.sailForwardForce).toBe(0);
    expect(rowForward.oarForwardForce).toBeGreaterThan(500);
    expect(rowForward.forwardForce).toBe(rowForward.oarForwardForce);
    expect(rowForward.rollTorque).toBe(0);

    const rowReverse = computeSailAndOarForces({
      boatYaw: 0,
      boatRoll: 0,
      boatVelocity: [0, 0, 0],
      windDirectionRad: Math.PI,
      windSpeedKnots: 15,
      sailHoisted: false,
      sailTrim: 1.0,
      yardAngle: 0,
      rudderAngle: 0,
      rowInput: -1
    });
    expect(rowReverse.oarForwardForce).toBeLessThan(-500);
  });

  it('scales heeling rollTorque with wind speed, sailTrim, and broadside exposure', () => {
    const beamFull = computeSailAndOarForces({
      boatYaw: 0,
      boatRoll: 0,
      boatVelocity: [0, 0, 0],
      windDirectionRad: 90 * DEG,
      windSpeedKnots: 18,
      sailHoisted: true,
      sailTrim: 1.0,
      yardAngle: 30 * DEG,
      rudderAngle: 0,
      rowInput: 0
    });

    const beamReefed = computeSailAndOarForces({
      boatYaw: 0,
      boatRoll: 0,
      boatVelocity: [0, 0, 0],
      windDirectionRad: 90 * DEG,
      windSpeedKnots: 18,
      sailHoisted: true,
      sailTrim: 0.25,
      yardAngle: 30 * DEG,
      rudderAngle: 0,
      rowInput: 0
    });

    const runningFull = computeSailAndOarForces({
      boatYaw: 0,
      boatRoll: 0,
      boatVelocity: [0, 0, 0],
      windDirectionRad: 0,
      windSpeedKnots: 18,
      sailHoisted: true,
      sailTrim: 1.0,
      yardAngle: 0,
      rudderAngle: 0,
      rowInput: 0
    });

    expect(Math.abs(beamFull.rollTorque)).toBeGreaterThan(Math.abs(beamReefed.rollTorque) * 3.5);
    expect(Math.abs(beamFull.rollTorque)).toBeGreaterThan(Math.abs(runningFull.rollTorque) * 5);
  });

  it('generates rudder yawTorque scaling with speed and oar pivot', () => {
    const portTurn = computeSailAndOarForces({
      boatYaw: 0,
      boatRoll: 0,
      boatVelocity: [0, 0, 4.0],
      windDirectionRad: 0,
      windSpeedKnots: 12,
      sailHoisted: true,
      sailTrim: 0.8,
      yardAngle: 0,
      rudderAngle: 25 * DEG,
      rowInput: 0
    });

    const starboardTurn = computeSailAndOarForces({
      boatYaw: 0,
      boatRoll: 0,
      boatVelocity: [0, 0, 4.0],
      windDirectionRad: 0,
      windSpeedKnots: 12,
      sailHoisted: true,
      sailTrim: 0.8,
      yardAngle: 0,
      rudderAngle: -25 * DEG,
      rowInput: 0
    });

    const oarPivot = computeSailAndOarForces({
      boatYaw: 0,
      boatRoll: 0,
      boatVelocity: [0, 0, 0],
      windDirectionRad: 0,
      windSpeedKnots: 0,
      sailHoisted: false,
      sailTrim: 0.5,
      yardAngle: 0,
      rudderAngle: 25 * DEG,
      rowInput: 0
    });

    expect(portTurn.yawTorque).toBeGreaterThan(400);
    expect(starboardTurn.yawTorque).toBeLessThan(-400);
    expect(oarPivot.yawTorque).toBeGreaterThan(50);
  });

  it('triggers capsize detection strictly beyond 65 degrees roll', () => {
    const safeHeel = computeSailAndOarForces({
      boatYaw: 0,
      boatRoll: 64 * DEG,
      boatVelocity: [0, 0, 0],
      windDirectionRad: 0,
      windSpeedKnots: 10,
      sailHoisted: true,
      sailTrim: 1,
      yardAngle: 0,
      rudderAngle: 0,
      rowInput: 0
    });
    expect(safeHeel.isCapsized).toBe(false);

    const capsizedPort = computeSailAndOarForces({
      boatYaw: 0,
      boatRoll: CAPSIZE_ROLL_RAD + 0.02,
      boatVelocity: [0, 0, 0],
      windDirectionRad: 0,
      windSpeedKnots: 10,
      sailHoisted: true,
      sailTrim: 1,
      yardAngle: 0,
      rudderAngle: 0,
      rowInput: 0
    });
    expect(capsizedPort.isCapsized).toBe(true);

    const capsizedStarboard = computeSailAndOarForces({
      boatYaw: 0,
      boatRoll: -(CAPSIZE_ROLL_RAD + 0.02),
      boatVelocity: [0, 0, 0],
      windDirectionRad: 0,
      windSpeedKnots: 10,
      sailHoisted: true,
      sailTrim: 1,
      yardAngle: 0,
      rudderAngle: 0,
      rowInput: 0
    });
    expect(capsizedStarboard.isCapsized).toBe(true);
  });
});
