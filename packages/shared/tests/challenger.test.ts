import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WAVE_SPECTRUM,
  LANDMARK_COORDS,
  PLAYER_SPAWN,
  POI_COORDS,
  QUAY_BOUNDS,
  SEA_STATE_SCALES,
  addItemToInventory,
  adjustCharacterAbilities,
  computeInventoryWeightKg,
  createCharacterFromArchetype,
  createSeededRng,
  getMaxCarryWeightKg,
  getSurfaceMaterial,
  getTerrainHeight,
  getWaterDepth,
  getWaveDisplacementAndNormal,
  getWaveHeight,
  isEncumbered,
  performSkillCheck,
  removeItemFromInventory,
  rollD20
} from '../src/index.js';

describe('Challenger Probes: Gerstner Waves, D&D 5e & Coastal Geography', () => {
  it('keeps Gerstner inversion accurate, NaN-free, and upward-normal across squall seas (seaScale=1.65) and [-120..120]', () => {
    let maxInvErr = 0;

    for (const timeSec of [0, 2.75, 17.5, 123.4]) {
      for (let x = -120; x <= 120; x += 10) {
        for (let z = -120; z <= 120; z += 10) {
          const sample = getWaveDisplacementAndNormal(
            x,
            z,
            timeSec,
            DEFAULT_WAVE_SPECTRUM,
            SEA_STATE_SCALES.rough
          );
          const [dx, dy, dz] = sample.displacement;
          const [nx, ny, nz] = sample.normal;

          expect(Number.isFinite(dx)).toBe(true);
          expect(Number.isFinite(dy)).toBe(true);
          expect(Number.isFinite(dz)).toBe(true);
          expect(Number.isFinite(nx)).toBe(true);
          expect(Number.isFinite(ny)).toBe(true);
          expect(Number.isFinite(nz)).toBe(true);
          expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 5);
          expect(ny).toBeGreaterThan(0.5);

          const invertedY = getWaveHeight(
            x + dx,
            z + dz,
            timeSec,
            DEFAULT_WAVE_SPECTRUM,
            SEA_STATE_SCALES.rough
          );
          expect(Number.isFinite(invertedY)).toBe(true);
          const err = Math.abs(invertedY - dy);
          if (err > maxInvErr) maxInvErr = err;
        }
      }
    }

    expect(maxInvErr).toBeLessThan(0.025);
  });

  it('enforces D&D 5e anti-spam lock, ability boundaries, inventory non-negativity, and exact encumbrance threshold', () => {
    // 1. Anti-spam lock under repeated attempts
    const baseChar = createCharacterFromArchetype('erudit_barde');
    let rngCalls = 0;
    const failRng = () => {
      rngCalls++;
      return 0.05; // nat 2
    };

    const first = performSkillCheck({
      character: baseChar,
      skill: 'athletisme', // -1
      dc: 15,
      targetId: 'chest',
      approachKey: 'force_lid',
      lockedChecks: [],
      rng: failRng
    });
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error('Expected rolled first attempt');
    expect(first.success).toBe(false);

    let locked = first.updatedLockedChecks;
    for (let i = 0; i < 5; i++) {
      const retry = performSkillCheck({
        character: baseChar,
        skill: 'athletisme',
        dc: 15,
        targetId: 'chest',
        approachKey: 'force_lid',
        lockedChecks: locked,
        rng: () => {
          rngCalls++;
          return 0.99;
        }
      });
      expect(retry.ok).toBe(false);
      expect(retry.locked).toBe(true);
      expect(retry.lockKey).toBe('chest:force_lid');
      locked = retry.updatedLockedChecks;
    }
    expect(rngCalls).toBe(1);

    // 2. adjustCharacterAbilities boundary rejections (<8, >18, non-int, sum mismatch)
    expect(() =>
      adjustCharacterAbilities(baseChar, { ...baseChar.abilities, FOR: 7, CHA: 18 })
    ).toThrow();
    expect(() =>
      adjustCharacterAbilities(baseChar, { ...baseChar.abilities, CHA: 19, FOR: 8 })
    ).toThrow();
    expect(() =>
      adjustCharacterAbilities(baseChar, {
        ...baseChar.abilities,
        FOR: 9.5,
        DEX: 10.5
      })
    ).toThrow();
    expect(() =>
      adjustCharacterAbilities(baseChar, { ...baseChar.abilities, FOR: 10 })
    ).toThrow();

    // 3. Inventory removal below zero & invalid quantities
    const inv = [{ itemId: 'pieces_argent' as const, quantity: 5 }];
    const overRemove = removeItemFromInventory(inv, 'pieces_argent', 6);
    expect(overRemove.removed).toBe(false);
    expect(overRemove.inventory).toEqual([{ itemId: 'pieces_argent', quantity: 5 }]);

    const negRemove = removeItemFromInventory(inv, 'pieces_argent', -2);
    expect(negRemove.removed).toBe(false);

    const negAdd = addItemToInventory(inv, 'cordage', -3);
    expect(negAdd).toEqual([{ itemId: 'pieces_argent', quantity: 5 }]);

    // 4. Encumbrance threshold boundary: totalWeightKg === maxCarryWeightKg vs +0.01 kg
    const customChar = adjustCharacterAbilities(baseChar, {
      FOR: 11,
      DEX: 11,
      CON: 10,
      INT: 14,
      SAG: 12,
      CHA: 15
    }); // FOR 11 => maxCarryWeightKg = 82.50 kg
    expect(getMaxCarryWeightKg(customChar.abilities.FOR)).toBe(82.5);

    const exactBoundaryInv = [
      { itemId: 'cordage' as const, quantity: 68 }, // 81.6 kg
      { itemId: 'lanterne' as const, quantity: 1 }, // 0.8 kg
      { itemId: 'lettre_contrebande' as const, quantity: 1 } // 0.1 kg => 82.50 kg
    ];
    expect(computeInventoryWeightKg(exactBoundaryInv)).toBe(82.5);
    expect(isEncumbered({ abilities: customChar.abilities, inventory: exactBoundaryInv })).toBe(
      false
    );

    const overByOneHundredthInv = [
      { itemId: 'cordage' as const, quantity: 68 }, // 81.6 kg
      { itemId: 'cle_barque' as const, quantity: 1 }, // 0.15 kg
      { itemId: 'herbe_sainte' as const, quantity: 3 }, // 0.6 kg
      { itemId: 'pieces_argent' as const, quantity: 8 } // 0.16 kg => 82.51 kg
    ];
    expect(computeInventoryWeightKg(overByOneHundredthInv)).toBe(82.51);
    expect(
      isEncumbered({ abilities: customChar.abilities, inventory: overByOneHundredthInv })
    ).toBe(true);
  });

  it('satisfies rollD20 bounds [1..20] and advantage > normal > disadvantage ordering over 10,000 seeded rolls', () => {
    const rng = createSeededRng(20261219);
    const N = 10_000;
    let sumNormal = 0;
    let sumAdv = 0;
    let sumDis = 0;

    for (let i = 0; i < N; i++) {
      const rNorm = rollD20(rng, 'normal');
      const rAdv = rollD20(rng, 'advantage');
      const rDis = rollD20(rng, 'disadvantage');

      for (const r of [rNorm, rAdv, rDis]) {
        expect(Number.isInteger(r.natural)).toBe(true);
        expect(r.natural).toBeGreaterThanOrEqual(1);
        expect(r.natural).toBeLessThanOrEqual(20);
        for (const raw of r.rolls) {
          expect(raw).toBeGreaterThanOrEqual(1);
          expect(raw).toBeLessThanOrEqual(20);
        }
      }

      sumNormal += rNorm.natural;
      sumAdv += rAdv.natural;
      sumDis += rDis.natural;
    }

    const meanNormal = sumNormal / N;
    const meanAdv = sumAdv / N;
    const meanDis = sumDis / N;

    expect(meanAdv).toBeGreaterThan(meanNormal);
    expect(meanNormal).toBeGreaterThan(meanDis);
    expect(meanNormal).toBeGreaterThan(10.0);
    expect(meanNormal).toBeLessThan(11.0);
    expect(meanAdv).toBeGreaterThan(13.3);
    expect(meanDis).toBeLessThan(7.7);
  });

  it('keeps the navigation lane from mooredBoat (5.5, 13) to isleLanding (-26, 129) and harbor cutout unobstructed', () => {
    // Dense grid check across playable coastal zone for NaNs or extreme spikes
    for (let x = -85; x <= 85; x += 2) {
      for (let z = -65; z <= 165; z += 2) {
        const h = getTerrainHeight(x, z);
        expect(Number.isFinite(h)).toBe(true);
        expect(h).toBeGreaterThan(-18);
        expect(h).toBeLessThan(18);
      }
    }

    // Harbor cutout around quay (x in [-14..18], z in [4..25]) must be submerged except quay footprint
    for (let x = -14; x <= 18; x += 2) {
      for (let z = 6; z <= 24; z += 2) {
        if (x >= QUAY_BOUNDS.minX - 1 && x <= QUAY_BOUNDS.maxX + 1 && z <= QUAY_BOUNDS.maxZ + 1) {
          continue;
        }
        expect(getWaterDepth(x, z)).toBeGreaterThan(1.5);
      }
    }

    // Navigation corridor from mooredBoat (5.5, 13) to isleLanding (-26, 129)
    const ax = LANDMARK_COORDS.mooredBoat.x;
    const az = LANDMARK_COORDS.mooredBoat.z;
    const bx = LANDMARK_COORDS.isleLanding.x;
    const bz = LANDMARK_COORDS.isleLanding.z;
    const len = Math.hypot(bx - ax, bz - az);
    const px = -(bz - az) / len;
    const pz = (bx - ax) / len;

    // Sample every ~0.5m along the route; up to t=0.92 (before the landing beach) water depth must remain > 1.5m
    const steps = 240;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const cx = ax + (bx - ax) * t;
      const cz = az + (bz - az) * t;
      if (t <= 0.92) {
        expect(getWaterDepth(cx, cz)).toBeGreaterThan(1.5);
        for (const offset of [-6, -3, 3, 6]) {
          expect(getWaterDepth(cx + px * offset, cz + pz * offset)).toBeGreaterThan(1.0);
        }
      }
    }

    // Spawn & POIs sanity
    expect(getTerrainHeight(PLAYER_SPAWN[0], PLAYER_SPAWN[2])).toBeGreaterThan(2.0);
    expect(getTerrainHeight(POI_COORDS.chapel.x, POI_COORDS.chapel.z)).toBeGreaterThan(10.0);
    expect(getSurfaceMaterial(0, 8)).toBe('wood');
    expect(getTerrainHeight(LANDMARK_COORDS.bellShrine.x, LANDMARK_COORDS.bellShrine.z)).toBeGreaterThan(0.1);
  });
});
