import { describe, expect, it } from 'vitest';
import {
  LANDMARK_COORDS,
  PLAYER_SPAWN,
  POI_COORDS,
  getSurfaceMaterial,
  getTerrainHeight,
  getWaterDepth
} from '../src/index.js';

describe('Coastal Geography, Heightfield & Surface Materials', () => {
  it('matches canonical POI elevations and navigable water depths', () => {
    // Chapel plateau around (-55, -45) ~ 11.5m
    const chapelY = getTerrainHeight(POI_COORDS.chapel.x, POI_COORDS.chapel.z);
    expect(chapelY).toBeGreaterThan(10.5);
    expect(chapelY).toBeLessThan(12.5);

    // Smugglers' Cove beach at (58, -18) ~ 0.6m
    const coveBeachY = getTerrainHeight(POI_COORDS.cove.x, POI_COORDS.cove.z);
    expect(coveBeachY).toBeGreaterThan(0.2);
    expect(coveBeachY).toBeLessThan(1.1);

    // Smugglers' Cove water entrance (54, 4) > 1.8m depth
    const coveWaterDepth = getWaterDepth(
      LANDMARK_COORDS.coveEntrance.x,
      LANDMARK_COORDS.coveEntrance.z
    );
    expect(coveWaterDepth).toBeGreaterThan(1.8);

    // Moored boat at (5.5, 13) floats in deep water (> 2.5m)
    const boatDepth = getWaterDepth(
      LANDMARK_COORDS.mooredBoat.x,
      LANDMARK_COORDS.mooredBoat.z
    );
    expect(boatDepth).toBeGreaterThan(2.5);

    // Yannig at (4.5, -5) stands on dry land near quay
    expect(getTerrainHeight(LANDMARK_COORDS.yannig.x, LANDMARK_COORDS.yannig.z)).toBeGreaterThan(
      0.5
    );

    // Isle of the Bell peak (-35, 135) ~ 6.5m & landing beach (-26, 129) ~ 0.4-0.6m
    const islePeakY = getTerrainHeight(POI_COORDS.isle.x, POI_COORDS.isle.z);
    expect(islePeakY).toBeGreaterThan(5.8);
    expect(islePeakY).toBeLessThan(7.2);

    const isleLandingY = getTerrainHeight(
      LANDMARK_COORDS.isleLanding.x,
      LANDMARK_COORDS.isleLanding.z
    );
    expect(isleLandingY).toBeGreaterThan(0.1);
    expect(isleLandingY).toBeLessThan(0.9);

    // Isle surrounded by navigable water (depth > 3m)
    expect(getWaterDepth(-35, 105)).toBeGreaterThan(3.0);
    expect(getWaterDepth(-60, 135)).toBeGreaterThan(3.0);
    expect(getWaterDepth(-10, 135)).toBeGreaterThan(3.0);
    expect(getWaterDepth(-35, 165)).toBeGreaterThan(3.0);
  });

  it('provides walkable coastal paths between spawn, chapel, dock, and cove', () => {
    expect(PLAYER_SPAWN[0]).toBe(-10);
    expect(PLAYER_SPAWN[2]).toBe(-28);
    expect(PLAYER_SPAWN[1]).toBeCloseTo(getTerrainHeight(-10, -28) + 1.0, 5);

    const checkWalkableSegment = (ax: number, az: number, bx: number, bz: number) => {
      const steps = 20;
      let prevH = getTerrainHeight(ax, az);
      const stepDist = Math.hypot(bx - ax, bz - az) / steps;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const x = ax + (bx - ax) * t;
        const z = az + (bz - az) * t;
        const h = getTerrainHeight(x, z);
        expect(h).toBeGreaterThan(0.3);
        const slope = Math.abs(h - prevH) / stepDist;
        expect(slope).toBeLessThan(0.5);
        prevH = h;
      }
    };

    checkWalkableSegment(-10, -28, POI_COORDS.chapel.x, POI_COORDS.chapel.z);
    checkWalkableSegment(-10, -28, 0, -4);
    checkWalkableSegment(-10, -28, POI_COORDS.cove.x, POI_COORDS.cove.z);
  });

  it('returns all 5 expected surface materials across canonical zones', () => {
    expect(getSurfaceMaterial(0, 8)).toBe('wood'); // Quay wood planking
    expect(getSurfaceMaterial(0, -2)).toBe('stone'); // Quay masonry
    expect(getSurfaceMaterial(POI_COORDS.chapel.x, POI_COORDS.chapel.z)).toBe('stone'); // Chapel flagstones
    expect(getSurfaceMaterial(POI_COORDS.cove.x, POI_COORDS.cove.z)).toBe('sand'); // Cove beach
    expect(getSurfaceMaterial(LANDMARK_COORDS.isleLanding.x, LANDMARK_COORDS.isleLanding.z)).toBe(
      'sand'
    ); // Isle shingle beach
    expect(getSurfaceMaterial(0, -12)).toBe('mud'); // Damp harbor path
    expect(getSurfaceMaterial(-10, -28)).toBe('grass'); // Moorland plateau
  });
});
