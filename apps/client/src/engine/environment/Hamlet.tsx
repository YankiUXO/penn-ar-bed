import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { CuboidCollider, RigidBody } from '@react-three/rapier';
import { POI_COORDS, QUAY_BOUNDS, getTerrainHeight } from '@penn-ar-bed/shared';
import { useGameStore } from '../../state/gameStore';
import { AssetManager } from '../assets/AssetManager';

function createSmokeTexture(): THREE.Texture {
  const isJsdom = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
  if (typeof document !== 'undefined' && !isJsdom) {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(
        size * 0.5,
        size * 0.5,
        size * 0.04,
        size * 0.5,
        size * 0.5,
        size * 0.5
      );
      grad.addColorStop(0, 'rgba(218, 224, 228, 0.85)');
      grad.addColorStop(0.38, 'rgba(198, 206, 212, 0.48)');
      grad.addColorStop(0.75, 'rgba(176, 186, 194, 0.14)');
      grad.addColorStop(1, 'rgba(170, 180, 188, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      return tex;
    }
  }
  const data = new Uint8Array([210, 218, 222, 0]);
  return new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
}

function ChimneySmoke({ origin }: { origin: [number, number, number] }) {
  const puffsRef = useRef<Array<THREE.Sprite | null>>([]);
  const { smokeTexture, materials } = useMemo(() => {
    const tex = createSmokeTexture();
    const mats = Array.from({ length: 8 }, () =>
      new THREE.SpriteMaterial({
        map: tex,
        color: '#c9d2d6',
        transparent: true,
        opacity: 0.24,
        depthWrite: false
      })
    );
    return { smokeTexture: tex, materials: mats };
  }, []);

  useEffect(() => {
    return () => {
      for (const mat of materials) {
        mat.dispose();
      }
      smokeTexture.dispose();
    };
  }, [materials, smokeTexture]);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const { wind } = useGameStore.getState().worldState;
    const windRad = wind.directionRad;
    const wx = Math.sin(windRad);
    const wz = Math.cos(windRad);

    for (let i = 0; i < 8; i++) {
      const sprite = puffsRef.current[i];
      if (!sprite) continue;
      const cycle = (t * 0.22 + i / 8) % 1;
      const rise = cycle * 7.5;
      const drift = cycle * cycle * (2.6 + wind.speedKnots * 0.14);
      sprite.position.set(
        origin[0] + wx * drift + Math.sin(t + i * 1.4) * 0.22 * cycle,
        origin[1] + rise,
        origin[2] + wz * drift + Math.cos(t * 0.8 + i) * 0.22 * cycle
      );
      const scale = 0.65 + cycle * 2.4;
      sprite.scale.set(scale, scale, 1);
      materials[i].opacity = Math.sin(cycle * Math.PI) * 0.28;
    }
  });

  return (
    <group name="cottage-chimney-smoke">
      {materials.map((mat, i) => (
        <sprite
          key={`smoke-${i}`}
          ref={(el) => {
            puffsRef.current[i] = el;
          }}
          material={mat}
        />
      ))}
    </group>
  );
}

const WEATHERED_GRANITE_TINT = new THREE.Color('#8e928f');

function normalizeHamletMaterials(
  scene: THREE.Group,
  disposableMaterials: THREE.Material[],
  assetId: string
): THREE.Group {
  const isChapelAsset = assetId.startsWith('chapel_');

  scene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const srcMats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const nextMats = srcMats.map((src) => {
      const mat = src.clone();
      disposableMaterials.push(mat);

      if (mat instanceof THREE.MeshStandardMaterial) {
        const name = (mat.name || '').toLowerCase();
        const hasDiffuseMap = Boolean(mat.map);
        const hasRoughMap = Boolean(mat.roughnessMap);
        const hasMetalMap = Boolean(mat.metalnessMap);

        if (name.includes('bulb')) {
          mat.color.set('#ffd58a');
          mat.emissive.set('#ff9d3b');
          mat.emissiveIntensity = 2.2;
          mat.roughness = 0.25;
          mat.metalness = 0;
          mat.toneMapped = false;
        } else if (name.includes('glass')) {
          mat.transparent = true;
          mat.opacity = 0.35;
          mat.depthWrite = false;
          obj.castShadow = false;
        } else if (name.includes('windows')) {
          mat.emissive.set('#d88430');
          mat.emissiveIntensity = 1.35;
          mat.metalness = 0.05;
          mat.roughness = 0.35;
        } else if (name.includes('bell')) {
          if (hasDiffuseMap) {
            mat.envMapIntensity = 0.85;
          } else {
            mat.metalness = Math.max(mat.metalness ?? 0.84, 0.78);
            if (!hasRoughMap) {
              mat.roughness = Math.min(mat.roughness ?? 0.42, 0.48);
            }
            mat.envMapIntensity = 0.85;
          }
        } else if (name.includes('rooftiles')) {
          if (!hasDiffuseMap) {
            mat.color.set('#4c565e');
          }
          if (!hasMetalMap) {
            mat.metalness = 0.04;
          }
          if (!hasRoughMap) {
            mat.roughness = 0.72;
          }
          mat.envMapIntensity = 0.75;
        } else if (
          isChapelAsset ||
          name.includes('stone') ||
          name.includes('wall') ||
          name.includes('marble') ||
          name.includes('plaster') ||
          name.includes('modular_fort') ||
          name.includes('rock') ||
          name.includes('coast_land_rocks') ||
          name.includes('altar')
        ) {
          mat.emissive.set('#000000');
          mat.emissiveIntensity = 0;
          if (!hasMetalMap) {
            mat.metalness = 0.02;
          }
          if (!hasRoughMap) {
            mat.roughness = Math.max(mat.roughness ?? 0.88, 0.86);
          }
          mat.envMapIntensity = 0.68;
          if (!hasDiffuseMap) {
            mat.color.lerp(
              WEATHERED_GRANITE_TINT,
              isChapelAsset || name.includes('modular_fort') ? 0.45 : 0.25
            );
          }
        } else if (
          name.includes('wood') ||
          name.includes('pier') ||
          name.includes('barrel') ||
          name.includes('timber') ||
          name.includes('oak') ||
          name.includes('lantern') ||
          name.includes('street_lamp') ||
          name.includes('brass')
        ) {
          mat.emissive.set('#000000');
          mat.emissiveIntensity = 0;
          if (!hasMetalMap) {
            mat.metalness = 0.03;
          }
          if (!hasRoughMap) {
            mat.roughness = Math.max(mat.roughness ?? 0.86, 0.82);
          }
          mat.envMapIntensity = 0.72;
        } else {
          mat.emissive.set('#000000');
          mat.emissiveIntensity = 0;
          if (!hasMetalMap) {
            mat.metalness = Math.min(mat.metalness ?? 0.04, 0.08);
          }
          if (!hasRoughMap) {
            mat.roughness = Math.max(mat.roughness ?? 0.85, 0.8);
          }
          if (!hasDiffuseMap) {
            mat.color.lerp(WEATHERED_GRANITE_TINT, 0.25);
          }
          mat.envMapIntensity = 0.68;
        }
        mat.needsUpdate = true;
      }

      return mat;
    });

    obj.material = Array.isArray(obj.material) ? nextMats : nextMats[0];
  });

  return scene;
}

interface LoadedHamletModels {
  chapelFloor: THREE.Group;
  chapelWestWallA: THREE.Group;
  chapelWestWallB: THREE.Group;
  chapelEastWallA: THREE.Group;
  chapelEastWallB: THREE.Group;
  chapelSouthLeft: THREE.Group;
  chapelSouthRight: THREE.Group;
  chapelApseLeft: THREE.Group;
  chapelApseRight: THREE.Group;
  chapelFallenStone: THREE.Group;
  chapelArch: THREE.Group;
  chapelAltar: THREE.Group;
  quayMasonry: THREE.Group;
  quayPierSouth: THREE.Group;
  quayPierNorth: THREE.Group;
  quayBollardA: THREE.Group;
  quayBollardB: THREE.Group;
  quayBollardC: THREE.Group;
  quayLanternPost: THREE.Group;
  harborLanternQuay: THREE.Group;
  harborLanternChapel: THREE.Group;
  harborLanternCottage: THREE.Group;
  cottageBarrel: THREE.Group;
  cottageHouse: THREE.Group;
  seaStackWest: THREE.Group;
  seaStackEast: THREE.Group;
  wreckHull: THREE.Group;
  bellTower: THREE.Group;
  bronzeBell: THREE.Group;
  cairnStones: THREE.Group;
}

export function Hamlet() {
  const [models, setModels] = useState<LoadedHamletModels | null>(null);

  const elevations = useMemo(() => {
    return {
      chapelY: getTerrainHeight(POI_COORDS.chapel.x, POI_COORDS.chapel.z),
      cottageY: getTerrainHeight(6.5, -12.5),
      cottageBarrelY: getTerrainHeight(3.6, -10.2),
      coveStackWestY: getTerrainHeight(46, -5),
      coveStackEastY: getTerrainHeight(69, -8),
      coveWreckY: getTerrainHeight(54, -15),
      islePeakY: getTerrainHeight(POI_COORDS.isle.x, POI_COORDS.isle.z),
      isleCairnY: getTerrainHeight(-27.5, 130.5)
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const disposableMaterials: THREE.Material[] = [];

    const loadNormalized = async (assetId: string, overrideId?: string): Promise<THREE.Group> => {
      const scene = await AssetManager.loadGltf(assetId);
      return normalizeHamletMaterials(scene, disposableMaterials, overrideId ?? assetId);
    };

    Promise.all([
      loadNormalized('quay_masonry', 'chapel_floor'), // chapelFloor
      loadNormalized('chapel_ruin_wall'), // chapelWestWallA
      loadNormalized('chapel_ruin_wall'), // chapelWestWallB
      loadNormalized('chapel_ruin_wall'), // chapelEastWallA
      loadNormalized('chapel_ruin_wall'), // chapelEastWallB
      loadNormalized('chapel_ruin_wall'), // chapelSouthLeft
      loadNormalized('chapel_ruin_wall'), // chapelSouthRight
      loadNormalized('chapel_ruin_wall'), // chapelApseLeft
      loadNormalized('chapel_ruin_wall'), // chapelApseRight
      loadNormalized('chapel_ruin_wall'), // chapelFallenStone
      loadNormalized('chapel_arch'),
      loadNormalized('chapel_altar'),
      loadNormalized('quay_masonry'),
      loadNormalized('quay_pier'),
      loadNormalized('quay_pier'),
      loadNormalized('quay_bollard'),
      loadNormalized('quay_bollard_b'),
      loadNormalized('quay_bollard'),
      loadNormalized('quay_lantern_post'),
      loadNormalized('harbor_lantern'),
      loadNormalized('harbor_lantern'),
      loadNormalized('harbor_lantern'),
      loadNormalized('quay_bollard_b'),
      loadNormalized('cottage_house'),
      loadNormalized('sea_stack'),
      loadNormalized('sea_stack_b'),
      loadNormalized('wreck_hull'),
      loadNormalized('bell_tower'),
      loadNormalized('bronze_bell'),
      loadNormalized('cairn_stones')
    ])
      .then(
        ([
          chapelFloor,
          chapelWestWallA,
          chapelWestWallB,
          chapelEastWallA,
          chapelEastWallB,
          chapelSouthLeft,
          chapelSouthRight,
          chapelApseLeft,
          chapelApseRight,
          chapelFallenStone,
          chapelArch,
          chapelAltar,
          quayMasonry,
          quayPierSouth,
          quayPierNorth,
          quayBollardA,
          quayBollardB,
          quayBollardC,
          quayLanternPost,
          harborLanternQuay,
          harborLanternChapel,
          harborLanternCottage,
          cottageBarrel,
          cottageHouse,
          seaStackWest,
          seaStackEast,
          wreckHull,
          bellTower,
          bronzeBell,
          cairnStones
        ]) => {
          if (cancelled) return;
          setModels({
            chapelFloor,
            chapelWestWallA,
            chapelWestWallB,
            chapelEastWallA,
            chapelEastWallB,
            chapelSouthLeft,
            chapelSouthRight,
            chapelApseLeft,
            chapelApseRight,
            chapelFallenStone,
            chapelArch,
            chapelAltar,
            quayMasonry,
            quayPierSouth,
            quayPierNorth,
            quayBollardA,
            quayBollardB,
            quayBollardC,
            quayLanternPost,
            harborLanternQuay,
            harborLanternChapel,
            harborLanternCottage,
            cottageBarrel,
            cottageHouse,
            seaStackWest,
            seaStackEast,
            wreckHull,
            bellTower,
            bronzeBell,
            cairnStones
          });
        }
      )
      .catch(() => {
        // Ignore load cancellation on unmount
      });

    return () => {
      cancelled = true;
      for (const mat of disposableMaterials) {
        mat.dispose();
      }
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
      <RigidBody type="fixed" colliders={false} name="chapel-saint-tugen">
        <group position={[cx, cy, cz]}>
          {/* Explicit Rapier colliders active from frame 0 */}
          <CuboidCollider position={[0, 0.1, 0]} args={[5.25, 0.15, 6.75]} />
          <CuboidCollider position={[-4.6, 1.65, 0.4]} args={[0.45, 1.65, 5.6]} />
          <CuboidCollider position={[4.6, 1.35, -0.5]} args={[0.45, 1.35, 4.8]} />
          <CuboidCollider position={[-3.2, 1.7, 6.1]} args={[1.35, 1.7, 0.45]} />
          <CuboidCollider position={[3.2, 1.7, 6.1]} args={[1.35, 1.7, 0.45]} />
          <CuboidCollider position={[-3.2, 2.05, -6.1]} args={[1.4, 2.05, 0.5]} />
          <CuboidCollider position={[3.2, 2.05, -6.1]} args={[1.4, 2.05, 0.5]} />
          <CuboidCollider position={[0, 0.58, -4.3]} args={[1.15, 0.58, 0.6]} />
          <CuboidCollider
            position={[2.4, 0.35, 3.1]}
            rotation={[0.05, 0.4, 0.08]}
            args={[0.68, 0.35, 0.48]}
          />

          {models && (
            <>
              {/* Flagstone floor */}
              <primitive
                object={models.chapelFloor}
                position={[0, 0.04, 0]}
                scale={[1.7, 0.06, 0.74]}
              />

              {/* West ruined nave walls */}
              <primitive
                object={models.chapelWestWallA}
                position={[-4.6, 0, -2.3]}
                scale={[1, 1.03, 1]}
              />
              <primitive
                object={models.chapelWestWallB}
                position={[-4.6, 0, 3.1]}
                scale={[1, 0.96, 1]}
              />

              {/* East ruined nave walls */}
              <primitive
                object={models.chapelEastWallA}
                position={[4.6, 0, -2.6]}
                scale={[1, 0.82, 0.92]}
              />
              <primitive
                object={models.chapelEastWallB}
                position={[4.6, 0, 2.1]}
                scale={[1, 0.74, 0.86]}
              />

              {/* Broken front entrance flank walls (south / +Z side) */}
              <primitive
                object={models.chapelSouthLeft}
                position={[-3.2, 0, 6.1]}
                rotation={[0, Math.PI / 2, 0]}
                scale={[1, 1.05, 0.48]}
              />
              <primitive
                object={models.chapelSouthRight}
                position={[3.2, 0, 6.1]}
                rotation={[0, Math.PI / 2, 0]}
                scale={[1, 1.05, 0.48]}
              />

              {/* Back apse arch & flanking stone walls */}
              <primitive object={models.chapelArch} position={[0, 0, -6.1]} />
              <primitive
                object={models.chapelApseLeft}
                position={[-3.35, 0, -6.1]}
                rotation={[0, Math.PI / 2, 0]}
                scale={[1, 1.15, 0.5]}
              />
              <primitive
                object={models.chapelApseRight}
                position={[3.35, 0, -6.1]}
                rotation={[0, Math.PI / 2, 0]}
                scale={[1, 1.15, 0.5]}
              />

              {/* Weathered stone altar */}
              <primitive object={models.chapelAltar} position={[0, 0, -4.3]} />

              {/* Hurricane brass lantern resting on chapel stone altar */}
              <primitive
                object={models.harborLanternChapel}
                position={[0.76, 1.145, -4.3]}
                rotation={[0, -0.45, 0]}
                scale={1.2}
              />

              {/* Fallen nave stone block */}
              <primitive
                object={models.chapelFallenStone}
                position={[2.4, 0.05, 3.1]}
                rotation={[0.42, 0.4, 0.12]}
                scale={[0.5, 0.28, 0.25]}
              />
            </>
          )}

          <pointLight
            position={[0.76, 1.42, -4.3]}
            color="#ffaa4c"
            intensity={0.95}
            distance={7}
            decay={2}
          />
        </group>
      </RigidBody>

      {/* 2. QUAI DE PORZH-GWENN (0, 0) & YANNIG'S COTTAGE */}
      <RigidBody type="fixed" colliders={false} name="porzh-gwenn-quay">
        {/* Explicit Rapier colliders matching QUAY_BOUNDS (top flush at deckY = 1.1) */}
        <CuboidCollider
          position={[0, -0.95, 5.0]}
          args={[
            (QUAY_BOUNDS.maxX - QUAY_BOUNDS.minX) * 0.5,
            2.05,
            (QUAY_BOUNDS.maxZ - QUAY_BOUNDS.minZ) * 0.5
          ]}
        />
        <CuboidCollider position={[-2.45, QUAY_BOUNDS.deckY + 0.41, 11.8]} args={[0.34, 0.41, 0.34]} />
        <CuboidCollider position={[2.45, QUAY_BOUNDS.deckY + 0.41, 11.8]} args={[0.34, 0.41, 0.34]} />
        <CuboidCollider position={[2.45, QUAY_BOUNDS.deckY + 0.41, 5.5]} args={[0.34, 0.41, 0.34]} />
        <CuboidCollider position={[-2.45, QUAY_BOUNDS.deckY + 1.8, 1.5]} args={[0.2, 1.8, 0.2]} />

        {models && (
          <>
            {/* Main stone quay masonry body centered at (0, -0.98, 5.0) */}
            <primitive object={models.quayMasonry} position={[0, -0.98, 5.0]} />

            {/* Two wooden pier bays flush at y = QUAY_BOUNDS.deckY (1.1) */}
            <primitive object={models.quayPierSouth} position={[0, QUAY_BOUNDS.deckY, 4.0]} />
            <primitive object={models.quayPierNorth} position={[0, QUAY_BOUNDS.deckY, 10.5]} />

            {/* Harbor mooring bollards / oak casks (barrel01 & barrel02 variants) */}
            <primitive object={models.quayBollardA} position={[-2.45, QUAY_BOUNDS.deckY, 11.8]} />
            <primitive object={models.quayBollardB} position={[2.45, QUAY_BOUNDS.deckY, 11.8]} />
            <primitive object={models.quayBollardC} position={[2.45, QUAY_BOUNDS.deckY, 5.5]} />

            {/* Brass & glass hurricane lantern resting on the quay cask */}
            <primitive
              object={models.harborLanternQuay}
              position={[2.45, QUAY_BOUNDS.deckY + 0.805, 5.5]}
              rotation={[0, -0.6, 0]}
              scale={1.25}
            />

            {/* Harbor lantern post with integrated bulb/glass */}
            <primitive object={models.quayLanternPost} position={[-2.45, QUAY_BOUNDS.deckY, 1.5]} />
          </>
        )}

        <pointLight
          position={[-2.45, QUAY_BOUNDS.deckY + 3.04, 1.5]}
          color="#ffaa4c"
          intensity={2.4}
          distance={14}
          decay={2}
        />
        <pointLight
          position={[2.45, QUAY_BOUNDS.deckY + 1.08, 5.5]}
          color="#ffaa4c"
          intensity={1.1}
          distance={8}
          decay={2}
        />
      </RigidBody>

      {/* Yannig's boatwright cottage at (6.5, -12.5) + porch cask lantern */}
      <RigidBody type="fixed" colliders={false} name="yannig-cottage">
        <group position={[6.5, elevations.cottageY, -12.5]} rotation={[0, -0.35, 0]}>
          <CuboidCollider position={[0, 2.0, 0]} args={[3.15, 2.0, 2.4]} />
          {models && <primitive object={models.cottageHouse} />}
        </group>

        <CuboidCollider position={[3.6, elevations.cottageBarrelY + 0.41, -10.2]} args={[0.34, 0.41, 0.34]} />
        {models && (
          <>
            <primitive
              object={models.cottageBarrel}
              position={[3.6, elevations.cottageBarrelY, -10.2]}
              rotation={[0, 0.5, 0]}
            />
            <primitive
              object={models.harborLanternCottage}
              position={[3.6, elevations.cottageBarrelY + 0.805, -10.2]}
              rotation={[0, -0.35, 0]}
              scale={1.25}
            />
          </>
        )}
        <pointLight
          position={[3.6, elevations.cottageBarrelY + 1.08, -10.2]}
          color="#ffaa4c"
          intensity={1.1}
          distance={8}
          decay={2}
        />
      </RigidBody>

      {/* Rising woodsmoke plume from Yannig's cottage chimney */}
      <ChimneySmoke origin={[6.33, elevations.cottageY + 5.25, -14.03]} />

      {/* 3. CRIQUE DES CONTREBANDIERS (58, -18) — Sea stacks & wreck hull */}
      <RigidBody type="fixed" colliders={false} name="smugglers-cove-landmarks">
        <CuboidCollider
          position={[46, elevations.coveStackWestY + 1.4, -5]}
          rotation={[0.08, 0.5, -0.06]}
          args={[2.1, 3.1, 1.9]}
        />
        <CuboidCollider
          position={[69, elevations.coveStackEastY + 1.8, -8]}
          rotation={[-0.06, 1.2, 0.08]}
          args={[2.4, 3.5, 2.1]}
        />
        <CuboidCollider
          position={[54, elevations.coveWreckY + 0.45, -15]}
          rotation={[0.12, 0.72, -0.18]}
          args={[0.9, 0.48, 2.2]}
        />

        {models && (
          <>
            <primitive
              object={models.seaStackWest}
              position={[46, elevations.coveStackWestY - 1.5, -5]}
              rotation={[0.08, 0.5, -0.06]}
              scale={1.05}
            />
            <primitive
              object={models.seaStackEast}
              position={[69, elevations.coveStackEastY - 1.5, -8]}
              rotation={[-0.06, 1.2, 0.08]}
              scale={1.25}
            />
            <primitive
              object={models.wreckHull}
              position={[54, elevations.coveWreckY - 0.05, -15]}
              rotation={[0.12, 0.72, -0.18]}
            />
          </>
        )}
      </RigidBody>

      {/* 4. ÎLOT DE LA CLOCHE (-35, 135) — Bell tower, bronze bell & landing cairn */}
      <RigidBody type="fixed" colliders={false} name="isle-of-the-bell-ruins">
        <group position={[ix, iy, iz]} rotation={[0, 0.4, 0]}>
          <CuboidCollider position={[0, 2.3, 0]} args={[1.15, 2.4, 1.25]} />
          {models && (
            <>
              <primitive object={models.bellTower} position={[0, -0.08, 0]} scale={1.15} />
              <primitive
                object={models.bronzeBell}
                position={[1.55, -0.02, 0.35]}
                rotation={[0.08, 0.3, -0.12]}
              />
            </>
          )}
        </group>

        {/* Coastal navigation cairn near landing beach (-27.5, 130.5) */}
        <CuboidCollider
          position={[-27.5, elevations.isleCairnY + 0.8, 130.5]}
          args={[1.2, 0.85, 1.2]}
        />
        {models && (
          <primitive
            object={models.cairnStones}
            position={[-27.5, elevations.isleCairnY - 0.04, 130.5]}
          />
        )}
      </RigidBody>
    </group>
  );
}
