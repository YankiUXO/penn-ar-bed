import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { RigidBody } from '@react-three/rapier';
import { POI_COORDS, QUAY_BOUNDS, getTerrainHeight } from '@penn-ar-bed/shared';
import { useGameStore } from '../../state/gameStore';
import { AssetManager } from '../assets/AssetManager';

function ChimneySmoke({ origin }: { origin: [number, number, number] }) {
  const puffsRef = useRef<Array<THREE.Mesh | null>>([]);
  const mat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#cdd6da',
        transparent: true,
        opacity: 0.24,
        depthWrite: false
      }),
    []
  );

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const { wind } = useGameStore.getState().worldState;
    const windRad = wind.directionRad;
    const wx = Math.sin(windRad);
    const wz = Math.cos(windRad);

    for (let i = 0; i < 8; i++) {
      const m = puffsRef.current[i];
      if (!m) continue;
      const cycle = (t * 0.22 + i / 8) % 1;
      const rise = cycle * 7.5;
      const drift = cycle * cycle * (2.6 + wind.speedKnots * 0.14);
      m.position.set(
        origin[0] + wx * drift + Math.sin(t + i * 1.4) * 0.22 * cycle,
        origin[1] + rise,
        origin[2] + wz * drift + Math.cos(t * 0.8 + i) * 0.22 * cycle
      );
      const scale = 0.32 + cycle * 1.45;
      m.scale.setScalar(scale);
    }
  });

  return (
    <group name="cottage-chimney-smoke">
      {Array.from({ length: 8 }).map((_, i) => (
        <mesh
          key={`smoke-${i}`}
          ref={(el) => {
            puffsRef.current[i] = el;
          }}
          material={mat}
        >
          <icosahedronGeometry args={[0.55, 1]} />
        </mesh>
      ))}
    </group>
  );
}

export function Hamlet() {
  const materials = useMemo(() => {
    const granite = AssetManager.createGraniteMaterial({
      repeat: [2, 2],
      tint: '#d8dad6',
      cacheKey: 'hamlet-granite'
    });
    const darkGranite = AssetManager.createGraniteMaterial({
      repeat: [2, 2],
      tint: '#a7acab',
      cacheKey: 'hamlet-dark-granite'
    });
    const cliff = AssetManager.createCliffRockMaterial({
      repeat: [2, 3],
      tint: '#b2b8b7',
      cacheKey: 'hamlet-cliff'
    });
    const wood = AssetManager.createWeatheredWoodMaterial({
      repeat: [2, 4],
      tint: '#cfbda8',
      cacheKey: 'hamlet-wood'
    });
    const slate = new THREE.MeshStandardMaterial({
      color: '#34404a',
      roughness: 0.65,
      metalness: 0.12,
      envMapIntensity: 0.9
    });
    const iron = new THREE.MeshStandardMaterial({
      color: '#3a3c3e',
      roughness: 0.45,
      metalness: 0.82
    });
    const bronze = new THREE.MeshStandardMaterial({
      color: '#7c6b42',
      roughness: 0.42,
      metalness: 0.78
    });
    const lanternGlow = new THREE.MeshStandardMaterial({
      color: '#ffd58a',
      emissive: '#ff9d3b',
      emissiveIntensity: 2.2,
      roughness: 0.25,
      toneMapped: false
    });

    return { granite, darkGranite, cliff, wood, slate, iron, bronze, lanternGlow };
  }, []);

  const elevations = useMemo(() => {
    return {
      chapelY: getTerrainHeight(POI_COORDS.chapel.x, POI_COORDS.chapel.z),
      cottageY: getTerrainHeight(6.5, -12.5),
      coveStackWestY: getTerrainHeight(46, -5),
      coveStackEastY: getTerrainHeight(69, -8),
      coveWreckY: getTerrainHeight(54, -15),
      islePeakY: getTerrainHeight(POI_COORDS.isle.x, POI_COORDS.isle.z),
      isleCairnY: getTerrainHeight(-27.5, 130.5)
    };
  }, []);

  const cx = POI_COORDS.chapel.x;
  const cz = POI_COORDS.chapel.z;
  const cy = elevations.chapelY;

  const ix = POI_COORDS.isle.x;
  const iz = POI_COORDS.isle.z;
  const iy = elevations.islePeakY;

  return (
    <group name="breton-hamlet-structures">
      {/* 1. CHAPELLE SAINT-TUGEN (-55, -45) */}
      <RigidBody type="fixed" name="chapel-saint-tugen">
        <group position={[cx, cy, cz]}>
          {/* Flagstone floor */}
          <mesh position={[0, 0.1, 0]} material={materials.darkGranite} receiveShadow>
            <boxGeometry args={[10.5, 0.3, 13.5]} />
          </mesh>

          {/* West & East ruined nave walls */}
          <mesh position={[-4.6, 1.85, 0.4]} material={materials.granite} castShadow receiveShadow>
            <boxGeometry args={[0.85, 3.3, 11.2]} />
          </mesh>
          <mesh position={[4.6, 1.45, -0.5]} material={materials.granite} castShadow receiveShadow>
            <boxGeometry args={[0.85, 2.5, 9.6]} />
          </mesh>

          {/* Broken front entrance pillars (south / +Z side) */}
          <mesh position={[-2.6, 1.9, 6.1]} material={materials.granite} castShadow receiveShadow>
            <boxGeometry args={[1.1, 3.6, 0.9]} />
          </mesh>
          <mesh position={[2.6, 1.9, 6.1]} material={materials.granite} castShadow receiveShadow>
            <boxGeometry args={[1.1, 3.6, 0.9]} />
          </mesh>

          {/* Back apse wall + Gothic pointed arch frame */}
          <mesh position={[-2.7, 2.4, -6.1]} material={materials.granite} castShadow receiveShadow>
            <boxGeometry args={[3.4, 4.6, 0.95]} />
          </mesh>
          <mesh position={[2.7, 2.4, -6.1]} material={materials.granite} castShadow receiveShadow>
            <boxGeometry args={[3.4, 4.6, 0.95]} />
          </mesh>
          {/* Pointed arch lintel stones */}
          <mesh
            position={[-0.95, 4.55, -6.1]}
            rotation={[0, 0, 0.52]}
            material={materials.granite}
            castShadow
          >
            <boxGeometry args={[2.5, 0.75, 0.95]} />
          </mesh>
          <mesh
            position={[0.95, 4.55, -6.1]}
            rotation={[0, 0, -0.52]}
            material={materials.granite}
            castShadow
          >
            <boxGeometry args={[2.5, 0.75, 0.95]} />
          </mesh>

          {/* Weathered stone altar plinth */}
          <mesh position={[0, 0.65, -4.3]} material={materials.darkGranite} castShadow receiveShadow>
            <boxGeometry args={[2.3, 0.95, 1.1]} />
          </mesh>
          <mesh position={[0, 1.18, -4.3]} material={materials.granite} castShadow receiveShadow>
            <boxGeometry args={[2.55, 0.16, 1.28]} />
          </mesh>

          {/* Fallen nave stone blocks */}
          <mesh
            position={[2.4, 0.48, 3.1]}
            rotation={[0.05, 0.4, 0.08]}
            material={materials.granite}
            castShadow
            receiveShadow
          >
            <boxGeometry args={[1.3, 0.6, 0.85]} />
          </mesh>
        </group>
      </RigidBody>

      {/* 2. QUAI DE PORZH-GWENN (0, 0) & YANNIG'S COTTAGE */}
      <RigidBody type="fixed" name="porzh-gwenn-quay">
        {/* Main stone quay masonry body: top at y = 1.05, base at -3.0 */}
        <mesh position={[0, -0.98, 5.0]} material={materials.granite} castShadow receiveShadow>
          <boxGeometry args={[QUAY_BOUNDS.maxX - QUAY_BOUNDS.minX, 4.06, QUAY_BOUNDS.maxZ - QUAY_BOUNDS.minZ]} />
        </mesh>

        {/* Timber decking plank surface: top flush at QUAY_BOUNDS.deckY (1.1m) */}
        <mesh position={[0, 1.06, 7.25]} material={materials.wood} receiveShadow castShadow>
          <boxGeometry
            args={[
              QUAY_BOUNDS.plankMaxX - QUAY_BOUNDS.plankMinX,
              0.08,
              QUAY_BOUNDS.plankMaxZ - QUAY_BOUNDS.plankMinZ
            ]}
          />
        </mesh>

        {/* Timber quay pilings along both edges */}
        {[-2.85, 2.85].map((px) =>
          [2.5, 6.5, 10.5, 13.6].map((pz) => (
            <mesh
              key={`piling-${px}-${pz}`}
              position={[px, -0.35, pz]}
              material={materials.wood}
              castShadow
              receiveShadow
            >
              <cylinderGeometry args={[0.17, 0.19, 3.1, 8]} />
            </mesh>
          ))
        )}

        {/* Granite mooring bollards */}
        {[
          [-2.45, 1.1, 11.8],
          [2.45, 1.1, 11.8],
          [2.45, 1.1, 5.5]
        ].map(([bx, by, bz], idx) => (
          <mesh
            key={`bollard-${idx}`}
            position={[bx, by + 0.34, bz]}
            material={materials.darkGranite}
            castShadow
            receiveShadow
          >
            <cylinderGeometry args={[0.19, 0.24, 0.68, 10]} />
          </mesh>
        ))}

        {/* Harbor lantern post on the quay */}
        <group position={[-2.45, 1.1, 1.5]}>
          <mesh position={[0, 1.5, 0]} material={materials.wood} castShadow>
            <cylinderGeometry args={[0.08, 0.11, 3.0, 8]} />
          </mesh>
          <mesh position={[0.32, 2.85, 0]} material={materials.wood} castShadow>
            <boxGeometry args={[0.75, 0.09, 0.09]} />
          </mesh>
          <mesh position={[0.62, 2.58, 0]} material={materials.iron}>
            <cylinderGeometry args={[0.15, 0.12, 0.32, 6]} />
          </mesh>
          <mesh position={[0.62, 2.58, 0]} material={materials.lanternGlow}>
            <sphereGeometry args={[0.09, 8, 8]} />
          </mesh>
          <pointLight
            position={[0.62, 2.55, 0]}
            color="#ffaa4c"
            intensity={2.4}
            distance={14}
            decay={2}
          />
        </group>
      </RigidBody>

      {/* Yannig's boatwright cottage & shed at (6.5, -12.5) */}
      <RigidBody type="fixed" name="yannig-cottage">
        <group position={[6.5, elevations.cottageY, -12.5]} rotation={[0, -0.35, 0]}>
          {/* Stone walls */}
          <mesh position={[0, 1.55, 0]} material={materials.granite} castShadow receiveShadow>
            <boxGeometry args={[6.2, 3.3, 4.6]} />
          </mesh>
          {/* Slate pitched roof (2 angled slabs) */}
          <mesh
            position={[0, 3.72, 1.15]}
            rotation={[0.58, 0, 0]}
            material={materials.slate}
            castShadow
            receiveShadow
          >
            <boxGeometry args={[6.6, 0.18, 3.1]} />
          </mesh>
          <mesh
            position={[0, 3.72, -1.15]}
            rotation={[-0.58, 0, 0]}
            material={materials.slate}
            castShadow
            receiveShadow
          >
            <boxGeometry args={[6.6, 0.18, 3.1]} />
          </mesh>
          {/* Stone chimney */}
          <mesh position={[2.45, 3.9, 0]} material={materials.darkGranite} castShadow>
            <boxGeometry args={[0.85, 2.2, 0.85]} />
          </mesh>
          {/* Heavy oak doorway facing quay */}
          <mesh position={[-0.8, 1.1, 2.33]} material={materials.wood} castShadow>
            <boxGeometry args={[1.1, 2.1, 0.12]} />
          </mesh>
          {/* Warm shuttered window */}
          <mesh position={[1.45, 1.55, 2.33]} material={materials.lanternGlow}>
            <boxGeometry args={[0.75, 0.75, 0.08]} />
          </mesh>
          {/* Open boatwright lean-to porch on west side */}
          <mesh position={[-4.2, 2.3, 0]} rotation={[0, 0, 0.28]} material={materials.wood} castShadow>
            <boxGeometry args={[2.6, 0.12, 3.8]} />
          </mesh>
          <mesh position={[-5.1, 1.0, 1.65]} material={materials.wood} castShadow>
            <cylinderGeometry args={[0.1, 0.1, 2.2, 7]} />
          </mesh>
          <mesh position={[-5.1, 1.0, -1.65]} material={materials.wood} castShadow>
            <cylinderGeometry args={[0.1, 0.1, 2.2, 7]} />
          </mesh>
        </group>
      </RigidBody>

      {/* Rising woodsmoke plume from Yannig's cottage chimney */}
      <ChimneySmoke origin={[8.75, elevations.cottageY + 5.1, -11.7]} />

      {/* 3. CRIQUE DES CONTREBANDIERS (58, -18) — Sea stacks & wreck marker */}
      <RigidBody type="fixed" name="smugglers-cove-landmarks">
        {/* West sea stack framing cove entrance */}
        <mesh
          position={[46, elevations.coveStackWestY + 2.4, -5]}
          rotation={[0.08, 0.5, -0.06]}
          material={materials.cliff}
          castShadow
          receiveShadow
        >
          <cylinderGeometry args={[1.4, 2.9, 6.2, 7]} />
        </mesh>
        {/* East sea stack */}
        <mesh
          position={[69, elevations.coveStackEastY + 2.9, -8]}
          rotation={[-0.06, 1.2, 0.08]}
          material={materials.cliff}
          castShadow
          receiveShadow
        >
          <cylinderGeometry args={[1.7, 3.4, 7.0, 7]} />
        </mesh>
        {/* Weathered wreck beam / ribs on cove shingle */}
        <group position={[54, elevations.coveWreckY + 0.15, -15]} rotation={[0.12, 0.72, -0.18]}>
          <mesh material={materials.wood} castShadow receiveShadow>
            <boxGeometry args={[4.4, 0.28, 0.34]} />
          </mesh>
          <mesh position={[-1.1, 0.48, 0]} rotation={[0, 0, 0.35]} material={materials.wood} castShadow>
            <boxGeometry args={[0.2, 1.2, 0.18]} />
          </mesh>
          <mesh position={[0.4, 0.52, 0.1]} rotation={[0.2, 0, -0.22]} material={materials.wood} castShadow>
            <boxGeometry args={[0.2, 1.35, 0.18]} />
          </mesh>
        </group>
      </RigidBody>

      {/* 4. ÎLOT DE LA CLOCHE (-35, 135) — Ruined bell-tower arch & landing cairn */}
      <RigidBody type="fixed" name="isle-of-the-bell-ruins">
        <group position={[ix, iy, iz]} rotation={[0, 0.4, 0]}>
          {/* Bell-tower arch plinth */}
          <mesh position={[0, 0.2, 0]} material={materials.darkGranite} receiveShadow>
            <boxGeometry args={[4.2, 0.5, 3.2]} />
          </mesh>
          {/* Twin bell-gable piers */}
          <mesh position={[-1.3, 2.0, 0]} material={materials.granite} castShadow receiveShadow>
            <boxGeometry args={[0.85, 3.6, 0.9]} />
          </mesh>
          <mesh position={[1.3, 2.0, 0]} material={materials.granite} castShadow receiveShadow>
            <boxGeometry args={[0.85, 3.6, 0.9]} />
          </mesh>
          {/* Crown stone lintel */}
          <mesh position={[0, 3.9, 0]} material={materials.granite} castShadow receiveShadow>
            <boxGeometry args={[3.7, 0.65, 1.0]} />
          </mesh>
          {/* Bronze bell silhouette suspended beneath lintel */}
          <mesh position={[0, 3.1, 0]} material={materials.bronze} castShadow>
            <cylinderGeometry args={[0.24, 0.44, 0.58, 12]} />
          </mesh>
        </group>

        {/* Coastal navigation cairn near landing beach (-27.5, 130.5) */}
        <group position={[-27.5, elevations.isleCairnY, 130.5]}>
          <mesh position={[0, 0.35, 0]} material={materials.darkGranite} castShadow receiveShadow>
            <cylinderGeometry args={[0.68, 0.85, 0.7, 7]} />
          </mesh>
          <mesh position={[0, 0.95, 0]} material={materials.granite} castShadow receiveShadow>
            <cylinderGeometry args={[0.42, 0.6, 0.55, 7]} />
          </mesh>
          <mesh position={[0, 1.45, 0]} material={materials.darkGranite} castShadow receiveShadow>
            <coneGeometry args={[0.35, 0.55, 6]} />
          </mesh>
        </group>
      </RigidBody>
    </group>
  );
}
