import type { PoiId } from './state.js';

export type SurfaceMaterial = 'mud' | 'stone' | 'grass' | 'wood' | 'sand';

export interface Point2D {
  x: number;
  z: number;
}

export const POI_COORDS: Record<PoiId, Point2D> = {
  chapel: { x: -55, z: -45 },
  cove: { x: 58, z: -18 },
  dock: { x: 0, z: 0 },
  isle: { x: -35, z: 135 }
};

export const LANDMARK_COORDS = {
  stele: { x: -52, z: -41 },
  katell: { x: -48, z: -38 },
  menhirs: { x: -65, z: -32 },
  yannig: { x: 4.5, z: -5 },
  mooredBoat: { x: 5.5, z: 13 },
  coveChest: { x: 62, z: -23 },
  coveEntrance: { x: 54, z: 4 },
  isleLanding: { x: -26, z: 129 },
  bellShrine: { x: -35, z: 139 }
} as const;

export const QUAY_BOUNDS = {
  minX: -3,
  maxX: 3,
  minZ: -4,
  maxZ: 14,
  deckY: 1.1,
  plankMinX: -2.4,
  plankMaxX: 2.4,
  plankMinZ: 1,
  plankMaxZ: 13.5
} as const;

function gaussian(dx: number, dz: number, sx: number, sz: number): number {
  return Math.exp(-(dx * dx) / (2 * sx * sx) - (dz * dz) / (2 * sz * sz));
}

function sigmoid(value: number): number {
  if (value > 40) return 1;
  if (value < -40) return 0;
  return 1 / (1 + Math.exp(-value));
}

function distancePointToSegment2D(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): number {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq <= 1e-8) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / lenSq));
  const cx = ax + t * abx;
  const cz = az + t * abz;
  return Math.hypot(px - cx, pz - cz);
}

/**
 * Analytical deterministic coastal heightfield (meters, Y-up, sea level = 0).
 * Bay opens toward +Z.
 */
export function getTerrainHeight(x: number, z: number): number {
  const tSea = sigmoid(z / 10.0);

  const landHeight = 3.2 + 4.0 * (1 - sigmoid((z + 25) / 18));
  const seaDepthBase = -4.0 - 12.0 * sigmoid((z - 45) / 22);
  const baseShelf = landHeight * (1 - tSea) + seaDepthBase * tSea;

  // Gentle organic moorland undulation (damped offshore)
  const moorNoise =
    (1 - tSea) *
    (0.4 * Math.sin(x * 0.045 + 0.4) * Math.cos(z * 0.05 - 0.2) +
      0.2 * Math.sin((x + z) * 0.08));

  // Chapel Saint-Tugen headland plateau around (-55, -45) (~11.5m)
  const chapelPlateau = 4.05 * gaussian(x + 55, z + 45, 24, 20);

  // Western headland cliffs framing the bay without blocking the chapel path
  const westHeadland = 6.0 * gaussian(x + 75, z + 15, 18, 22);

  // Eastern headland cliffs framing Smugglers' Cove without blocking the cove path
  const eastHeadland = 6.5 * gaussian(x - 88, z + 5, 16, 20);

  // Porzh-Gwenn village terrace around (2, -8) so quay abutment & Yannig sit cleanly at ~1.1m
  const dockTerrace = 0.7 * gaussian(x - 2, z + 8, 14, 6);

  // Porzh-Gwenn harbor water cutout (x in [-18, 22], z > -2)
  const harborX = Math.exp(-Math.pow((x - 2) / 16, 2));
  const harborZ = sigmoid((z - 1.5) / 2.2) * (1 - sigmoid((z - 45) / 15));
  const harborCutout = -3.2 * harborX * harborZ;

  // Smugglers' Cove inlet carving beach at (58, -18) (~0.6m) and navigable entrance at (54, 4)
  const coveInlet = -4.2 * gaussian(x - 57, z + 12, 14, 14);

  // Isle of the Bell at (-35, 135): peak ~6.5m, landing beach (-26, 129) ~0.5m, tidal bell shrine (-35, 139)
  const isleBase = 22.3 * gaussian(x + 35, z - 135, 13.5, 13.5);
  const isleCrown = 1.0 * gaussian(x + 35, z - 134, 4.5, 4.5);
  const isleShrineAlcove = -6.0 * gaussian(x + 35, z - 140, 3.2, 2.8);

  return (
    baseShelf +
    moorNoise +
    chapelPlateau +
    westHeadland +
    eastHeadland +
    dockTerrace +
    harborCutout +
    coveInlet +
    isleBase +
    isleCrown +
    isleShrineAlcove
  );
}

export function getWaterDepth(x: number, z: number): number {
  return Math.max(0, -getTerrainHeight(x, z));
}

export function getSurfaceMaterial(x: number, z: number): SurfaceMaterial {
  // Quay wood planking deck
  if (
    x >= QUAY_BOUNDS.plankMinX &&
    x <= QUAY_BOUNDS.plankMaxX &&
    z >= QUAY_BOUNDS.plankMinZ &&
    z <= QUAY_BOUNDS.plankMaxZ
  ) {
    return 'wood';
  }

  // Stone quay masonry abutment
  if (
    x >= QUAY_BOUNDS.minX - 0.2 &&
    x <= QUAY_BOUNDS.maxX + 0.2 &&
    z >= QUAY_BOUNDS.minZ - 0.5 &&
    z <= QUAY_BOUNDS.maxZ + 0.2
  ) {
    return 'stone';
  }

  const h = getTerrainHeight(x, z);

  // Chapel flagstones & megalith circle
  if (Math.hypot(x - POI_COORDS.chapel.x, z - POI_COORDS.chapel.z) < 9.5) {
    return 'stone';
  }

  // Damp muddy track descending from moor path to Porzh-Gwenn quay
  const onHarborTrack =
    distancePointToSegment2D(x, z, -10, -24, 0, -4.5) < 3.6 && h > 0.8;
  // Damp muddy track approaching Smugglers' Cove
  const onCoveTrack =
    distancePointToSegment2D(x, z, 34, -22, 53, -18) < 3.4 && h > 1.0;

  if (onHarborTrack || onCoveTrack) {
    return 'mud';
  }

  // Tide line shingle & beach sand
  if (h >= -0.4 && h <= 1.4) {
    return 'sand';
  }

  // Steep rocky slopes & high headland granite
  const eps = 0.5;
  const dhdx = (getTerrainHeight(x + eps, z) - getTerrainHeight(x - eps, z)) / (2 * eps);
  const dhdz = (getTerrainHeight(x, z + eps) - getTerrainHeight(x, z - eps)) / (2 * eps);
  const slope = Math.hypot(dhdx, dhdz);

  if (slope > 0.42 || h > 10.0) {
    return 'stone';
  }

  return 'grass';
}

export const PLAYER_SPAWN_XZ: Point2D = { x: -10, z: -28 };

export function getPlayerSpawnPosition(): [number, number, number] {
  return [
    PLAYER_SPAWN_XZ.x,
    getTerrainHeight(PLAYER_SPAWN_XZ.x, PLAYER_SPAWN_XZ.z) + 1.0,
    PLAYER_SPAWN_XZ.z
  ];
}

export const PLAYER_SPAWN: [number, number, number] = getPlayerSpawnPosition();
