import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import {
  DEFAULT_WAVE_SPECTRUM,
  LANDMARK_COORDS,
  QUAY_BOUNDS,
  getSeaScaleForWeather,
  getTerrainHeight,
  getWaveHeight,
  type PoiId
} from '@penn-ar-bed/shared';
import { useGameStore } from '../../state/gameStore';
import { AssetManager } from '../assets/AssetManager';

export interface DockZoneDef {
  poiId: Extract<PoiId, 'dock' | 'cove' | 'isle'>;
  name: string;
  waterCoords: [number, number];
  boatMooringPos: [number, number, number];
  shoreLandingPos: [number, number, number];
  radius: number;
}

export const DOCK_ZONES: readonly DockZoneDef[] = [
  {
    poiId: 'dock',
    name: 'Quai de Porzh-Gwenn',
    waterCoords: [LANDMARK_COORDS.mooredBoat.x, LANDMARK_COORDS.mooredBoat.z],
    boatMooringPos: [LANDMARK_COORDS.mooredBoat.x, 0.35, LANDMARK_COORDS.mooredBoat.z],
    shoreLandingPos: [2.1, QUAY_BOUNDS.deckY + 1.0, 11.5],
    radius: 10.5
  },
  {
    poiId: 'cove',
    name: 'Crique des Contrebandiers',
    waterCoords: [LANDMARK_COORDS.coveEntrance.x, LANDMARK_COORDS.coveEntrance.z],
    boatMooringPos: [LANDMARK_COORDS.coveEntrance.x, 0.35, LANDMARK_COORDS.coveEntrance.z],
    shoreLandingPos: [58, getTerrainHeight(58, -18) + 1.0, -18],
    radius: 12.0
  },
  {
    poiId: 'isle',
    name: "Grève de l'Îlot de la Cloche",
    waterCoords: [LANDMARK_COORDS.isleLanding.x, LANDMARK_COORDS.isleLanding.z],
    boatMooringPos: [-22, 0.35, 126],
    shoreLandingPos: [
      LANDMARK_COORDS.isleLanding.x,
      getTerrainHeight(LANDMARK_COORDS.isleLanding.x, LANDMARK_COORDS.isleLanding.z) + 1.0,
      LANDMARK_COORDS.isleLanding.z
    ],
    radius: 12.5
  }
];

export interface NearestDockZoneMatch {
  zone: DockZoneDef;
  distance: number;
  inRange: boolean;
  prompt: string;
}

/**
 * Finds the nearest mooring / landing zone and builds a proximity mooring prompt.
 */
export function findNearestDockZone(x: number, z: number): NearestDockZoneMatch {
  let bestZone = DOCK_ZONES[0];
  let bestDist = Infinity;

  for (const zone of DOCK_ZONES) {
    const d = Math.hypot(x - zone.waterCoords[0], z - zone.waterCoords[1]);
    if (d < bestDist) {
      bestDist = d;
      bestZone = zone;
    }
  }

  const inRange = bestDist <= bestZone.radius;
  const prompt = inRange
    ? `Mouillage : ${bestZone.name} ([R] Ancre / [E] Débarquer)`
    : `${bestZone.name} (${Math.round(bestDist)}m)`;

  return {
    zone: bestZone,
    distance: bestDist,
    inRange,
    prompt
  };
}

export function DockZone() {
  const ringRefs = useRef<Array<THREE.Mesh | null>>([]);
  const buoyRefs = useRef<Array<THREE.Group | null>>([]);

  const materials = useMemo(() => {
    const wood = AssetManager.createWeatheredWoodMaterial({
      repeat: [1, 2],
      tint: '#6e5742',
      cacheKey: 'dockzone-wood'
    });
    const iron = new THREE.MeshStandardMaterial({
      color: '#34383d',
      roughness: 0.48,
      metalness: 0.82
    });
    const beacon = new THREE.MeshStandardMaterial({
      color: '#d8b46e',
      emissive: '#c68b3e',
      emissiveIntensity: 0.65,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const quayRing = new THREE.MeshStandardMaterial({
      color: '#575d63',
      roughness: 0.42,
      metalness: 0.85
    });

    return { wood, iron, beacon, quayRing };
  }, []);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const store = useGameStore.getState();
    const tide = store.worldState.tideHeight;
    const seaScale = getSeaScaleForWeather(store.worldState.weather);
    const isSailing = store.boatState.isOnBoat;

    for (let i = 0; i < DOCK_ZONES.length; i++) {
      const zone = DOCK_ZONES[i];
      const [wx, wz] = zone.waterCoords;
      const waveY = getWaveHeight(wx, wz, t, DEFAULT_WAVE_SPECTRUM, seaScale) + tide;

      const buoy = buoyRefs.current[i];
      if (buoy) {
        buoy.position.set(wx + 2.8, waveY, wz + 1.6);
        buoy.rotation.z = Math.sin(t * 1.4 + i) * 0.12;
        buoy.rotation.x = Math.cos(t * 1.1 + i) * 0.1;
      }

      const ring = ringRefs.current[i];
      if (ring) {
        ring.position.set(wx, waveY + 0.05, wz);
        const pulse = 1 + 0.04 * Math.sin(t * 2.2 + i);
        ring.scale.set(pulse, pulse, 1);
      }
    }

    materials.beacon.opacity = isSailing ? 0.55 : 0.25;
  });

  return (
    <group name="maritime-dock-zones">
      {/* Iron mooring ring bolted onto Porzh-Gwenn quay masonry */}
      <group position={[2.98, 0.92, 12.2]}>
        <mesh material={materials.quayRing} castShadow>
          <boxGeometry args={[0.1, 0.24, 0.24]} />
        </mesh>
        <mesh position={[0.08, -0.02, 0]} rotation={[0, Math.PI / 2, 0]} material={materials.iron} castShadow>
          <torusGeometry args={[0.14, 0.032, 8, 16]} />
        </mesh>
      </group>

      {DOCK_ZONES.map((zone, idx) => (
        <group key={zone.poiId} name={`dock-zone-${zone.poiId}`}>
          {/* Water surface mooring halo */}
          <mesh
            ref={(el) => {
              ringRefs.current[idx] = el;
            }}
            position={[zone.waterCoords[0], 0.08, zone.waterCoords[1]]}
            rotation={[-Math.PI / 2, 0, 0]}
            material={materials.beacon}
          >
            <ringGeometry args={[2.55, 2.88, 32]} />
          </mesh>

          {/* Floating Breton oak & iron mooring buoy / stake marker */}
          <group
            ref={(el) => {
              buoyRefs.current[idx] = el;
            }}
            position={[zone.waterCoords[0] + 2.8, 0, zone.waterCoords[1] + 1.6]}
          >
            <mesh position={[0, 0.05, 0]} material={materials.wood} castShadow receiveShadow>
              <cylinderGeometry args={[0.24, 0.2, 0.55, 10]} />
            </mesh>
            <mesh position={[0, 0.35, 0]} material={materials.iron}>
              <cylinderGeometry args={[0.25, 0.25, 0.07, 10]} />
            </mesh>
            <mesh position={[0, 0.5, 0]} rotation={[0, 0, Math.PI / 2]} material={materials.iron} castShadow>
              <torusGeometry args={[0.11, 0.026, 8, 14]} />
            </mesh>
          </group>
        </group>
      ))}
    </group>
  );
}
