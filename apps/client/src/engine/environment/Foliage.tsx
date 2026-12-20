import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { RigidBody, CuboidCollider } from '@react-three/rapier';
import {
  LANDMARK_COORDS,
  PLAYER_SPAWN_XZ,
  POI_COORDS,
  createSeededRng,
  getSurfaceMaterial,
  getTerrainHeight
} from '@penn-ar-bed/shared';
import { useGameStore } from '../../state/gameStore';
import { AssetManager, type InstancedMeshPart } from '../assets/AssetManager';

interface TransformEntry {
  x: number;
  y: number;
  z: number;
  rotY: number;
  rotX: number;
  rotZ: number;
  sx: number;
  sy: number;
  sz: number;
}

interface SeagullOrbit {
  centerX: number;
  centerZ: number;
  radiusX: number;
  radiusZ: number;
  altitude: number;
  speed: number;
  phase: number;
  flapSpeed: number;
  scale: number;
}

interface SeagullInstance {
  group: THREE.Group;
  mixer: THREE.AnimationMixer;
  materials: THREE.Material[];
}

interface WindUniforms {
  uTime: { value: number };
  uWindStrength: { value: number };
}

interface LoadedFoliageParts {
  grassParts: InstancedMeshPart[];
  grassBParts: InstancedMeshPart[];
  fernParts: InstancedMeshPart[];
  nettleParts: InstancedMeshPart[];
  mossParts: InstancedMeshPart[];
  gorseParts: InstancedMeshPart[];
  heatherParts: InstancedMeshPart[];
  pineParts: InstancedMeshPart[];
  pineMedParts: InstancedMeshPart[];
  pineSmParts: InstancedMeshPart[];
  deadTrunkParts: InstancedMeshPart[];
  boulderParts: InstancedMeshPart[];
  coastRockAParts: InstancedMeshPart[];
  coastRockBParts: InstancedMeshPart[];
  coastRockCParts: InstancedMeshPart[];
  cliffAParts: InstancedMeshPart[];
  cliffBParts: InstancedMeshPart[];
  cliffCParts: InstancedMeshPart[];
  seaStackParts: InstancedMeshPart[];
  seaStackBParts: InstancedMeshPart[];
  seaStackCParts: InstancedMeshPart[];
  menhirParts: InstancedMeshPart[];
  disposableMaterials: THREE.Material[];
}

function distanceToSegment2D(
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
  return Math.hypot(px - (ax + t * abx), pz - (az + t * abz));
}

function isClearOfPaths(x: number, z: number, margin = 4.2): boolean {
  // Harbor track: (-10, -24) -> (0, -4.5)
  if (distanceToSegment2D(x, z, -10, -24, 0, -4.5) < margin) return false;
  // Smugglers' Cove track: (34, -22) -> (53, -18)
  if (distanceToSegment2D(x, z, 34, -22, 53, -18) < margin) return false;
  // Moorland trail from spawn (-10, -28) -> Katell (-48, -38)
  if (distanceToSegment2D(x, z, -10, -28, -48, -38) < margin) return false;
  return true;
}

function isClearOfNavigationLanes(x: number, z: number, margin = 12.0): boolean {
  // Porzh-Gwenn quay & moored barque approach -> open bay
  if (distanceToSegment2D(x, z, 0, 8, 0, 45) < margin + 6) return false;
  // Main sailing corridor: Porzh-Gwenn (0, 14) -> Isle landing (-26, 129)
  if (distanceToSegment2D(x, z, 0, 14, -26, 129) < margin + 6) return false;
  // East sailing corridor: Porzh-Gwenn (4, 14) -> Smugglers' Cove entrance (54, 4) -> cove beach (58, -12)
  if (distanceToSegment2D(x, z, 4, 14, 54, 4) < margin + 4) return false;
  if (distanceToSegment2D(x, z, 54, 4, 58, -16) < margin) return false;
  // Isle landing beach clearance (-26, 129)
  if (Math.hypot(x - LANDMARK_COORDS.isleLanding.x, z - LANDMARK_COORDS.isleLanding.z) < 10.0) {
    return false;
  }
  return true;
}

function isClearOfLandmarks(x: number, z: number): boolean {
  if (Math.hypot(x - PLAYER_SPAWN_XZ.x, z - PLAYER_SPAWN_XZ.z) < 5.0) return false;
  if (Math.hypot(x - POI_COORDS.chapel.x, z - POI_COORDS.chapel.z) < 12.5) return false;
  if (Math.hypot(x - POI_COORDS.dock.x, z - POI_COORDS.dock.z) < 16.0) return false;
  if (Math.hypot(x - 6.5, z + 12.5) < 7.0) return false; // Yannig's cottage
  if (Math.hypot(x - LANDMARK_COORDS.yannig.x, z - LANDMARK_COORDS.yannig.z) < 6.0) return false;
  if (Math.hypot(x - LANDMARK_COORDS.katell.x, z - LANDMARK_COORDS.katell.z) < 5.5) return false;
  if (Math.hypot(x - LANDMARK_COORDS.stele.x, z - LANDMARK_COORDS.stele.z) < 5.0) return false;
  if (Math.hypot(x - LANDMARK_COORDS.coveChest.x, z - LANDMARK_COORDS.coveChest.z) < 5.5) return false;
  if (Math.hypot(x - 54, z + 15) < 5.5) return false; // Wreck hull
  if (Math.hypot(x - LANDMARK_COORDS.menhirs.x, z - LANDMARK_COORDS.menhirs.z) < 9.0) return false;
  if (Math.hypot(x - POI_COORDS.isle.x, z - POI_COORDS.isle.z) < 6.0) return false;
  if (Math.hypot(x - LANDMARK_COORDS.bellShrine.x, z - LANDMARK_COORDS.bellShrine.z) < 5.5) return false;
  if (Math.hypot(x - LANDMARK_COORDS.isleLanding.x, z - LANDMARK_COORDS.isleLanding.z) < 7.0) return false;
  return true;
}

function populateInstancedMesh(
  mesh: THREE.InstancedMesh | null,
  entries: readonly TransformEntry[],
  colorFn?: (index: number, entry: TransformEntry, out: THREE.Color) => void
): void {
  if (!mesh) return;
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    dummy.position.set(e.x, e.y, e.z);
    dummy.rotation.set(e.rotX, e.rotY, e.rotZ);
    dummy.scale.set(e.sx, e.sy, e.sz);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    if (colorFn) {
      colorFn(i, e, color);
      mesh.setColorAt(i, color);
    }
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (colorFn && mesh.instanceColor) {
    mesh.instanceColor.needsUpdate = true;
  }
  mesh.computeBoundingSphere();
}

function applyWindSwayShader(
  material: THREE.Material,
  windUniforms: WindUniforms,
  options: {
    heightScale: number;
    heightOffset?: number;
    amplitudeScale: number;
    cacheKey: string;
  }
): THREE.Material {
  const mat = material.clone();
  const offsetStr = (options.heightOffset ?? 0).toFixed(4);
  const scaleStr = options.heightScale.toFixed(4);
  const ampStr = options.amplitudeScale.toFixed(4);

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uWindStrength = windUniforms.uWindStrength;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uTime;
         uniform float uWindStrength;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         float bladeHeightMask = clamp((position.y - ${offsetStr}) * ${scaleStr}, 0.0, 1.0);
         vec4 instWorld = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
         float gust = sin(uTime * 2.1 + instWorld.x * 0.28 + instWorld.z * 0.22)
                    + 0.45 * sin(uTime * 4.3 + instWorld.x * 0.65 - instWorld.z * 0.48);
         transformed.x += gust * uWindStrength * ${ampStr} * bladeHeightMask * bladeHeightMask;
         transformed.z += gust * 0.6 * uWindStrength * ${ampStr} * bladeHeightMask * bladeHeightMask;`
      );
  };
  mat.customProgramCacheKey = () => options.cacheKey;
  return mat;
}

function configureStandardMaterial(
  material: THREE.Material,
  options: {
    color?: string;
    roughness?: number;
    metalness?: number;
    envMapIntensity?: number;
    isAlphaCard?: boolean;
  }
): void {
  if (material instanceof THREE.MeshStandardMaterial) {
    if (options.color !== undefined) {
      material.color.set(options.color);
    } else if (material.map) {
      material.color.set('#ffffff');
    }
    if (options.roughness !== undefined && !material.roughnessMap) {
      material.roughness = options.roughness;
    }
    if (options.metalness !== undefined && !material.metalnessMap) {
      material.metalness = options.metalness;
    }
    if (options.envMapIntensity !== undefined) {
      material.envMapIntensity = options.envMapIntensity;
    }
    if (options.isAlphaCard) {
      material.alphaTest = 0.45;
      material.side = THREE.DoubleSide;
      material.transparent = false;
      material.depthWrite = true;
    }
    material.needsUpdate = true;
  }
}

function isFoliageTwigOrLeafMaterial(part: InstancedMeshPart): boolean {
  const matName = (part.material.name || part.name || '').toLowerCase();
  if (
    matName.includes('bark') ||
    matName.includes('trunk') ||
    matName.includes('dead_branches')
  ) {
    return false;
  }
  return (
    matName.includes('twig') ||
    matName.includes('leaves') ||
    matName.includes('leaf') ||
    matName.includes('foliage') ||
    matName.includes('fern') ||
    matName.includes('nettle') ||
    matName.includes('moss') ||
    matName.includes('grass_medium') ||
    matName.includes('wild_rooibos') ||
    matName.includes('shrub_03')
  );
}

interface InstancedPartMeshProps {
  part: InstancedMeshPart;
  entries: readonly TransformEntry[];
  colorFn?: (index: number, entry: TransformEntry, out: THREE.Color) => void;
  castShadow?: boolean;
  receiveShadow?: boolean;
  name?: string;
}

function InstancedPartMesh({
  part,
  entries,
  colorFn,
  castShadow = false,
  receiveShadow = false,
  name
}: InstancedPartMeshProps) {
  const meshRef = useRef<THREE.InstancedMesh>(null);

  useLayoutEffect(() => {
    populateInstancedMesh(meshRef.current, entries, colorFn);
  }, [part, entries, colorFn]);

  return (
    <instancedMesh
      ref={meshRef}
      name={name}
      args={[part.geometry, part.material, entries.length]}
      castShadow={castShadow}
      receiveShadow={receiveShadow}
    />
  );
}

function CirclingSeagulls() {
  const orbits = useMemo<SeagullOrbit[]>(() => {
    const rng = createSeededRng(73109);
    const list: SeagullOrbit[] = [];
    for (let i = 0; i < 9; i++) {
      const nearIsle = i >= 6;
      list.push({
        centerX: nearIsle ? -32 + (rng() - 0.5) * 20 : 8 + (rng() - 0.5) * 44,
        centerZ: nearIsle ? 132 + (rng() - 0.5) * 20 : 22 + (rng() - 0.5) * 32,
        radiusX: 14 + rng() * 20,
        radiusZ: 12 + rng() * 18,
        altitude: 14 + rng() * 16,
        speed: 0.22 + rng() * 0.16,
        phase: rng() * Math.PI * 2,
        flapSpeed: 4.2 + rng() * 2.2,
        scale: 0.85 + rng() * 0.35
      });
    }
    return list;
  }, []);

  const [gulls, setGulls] = useState<SeagullInstance[]>([]);

  useEffect(() => {
    let cancelled = false;
    let created: SeagullInstance[] = [];

    Promise.all(orbits.map(() => AssetManager.loadGltf('seagull')))
      .then((scenes) => {
        if (cancelled) {
          scenes.forEach((scene) => {
            scene.traverse((obj) => {
              if (obj instanceof THREE.Mesh) {
                obj.castShadow = false;
              }
            });
          });
          return;
        }

        created = scenes.map((scene, idx) => {
          const orbit = orbits[idx];
          const clonedMaterials: THREE.Material[] = [];

          scene.traverse((obj) => {
            if (obj instanceof THREE.Mesh) {
              const srcMats = Array.isArray(obj.material) ? obj.material : [obj.material];
              const nextMats = srcMats.map((m) => {
                const cloned = m.clone();
                configureStandardMaterial(cloned, {
                  color: '#d8dee2',
                  roughness: 0.76,
                  metalness: 0.02,
                  envMapIntensity: 0.65
                });
                clonedMaterials.push(cloned);
                return cloned;
              });
              obj.material = Array.isArray(obj.material) ? nextMats : nextMats[0];
              obj.castShadow = true;
              obj.receiveShadow = false;
            }
          });

          scene.scale.setScalar(orbit.scale);

          const mixer = new THREE.AnimationMixer(scene);
          const clip =
            scene.animations.find((a) => a.name === 'idle') ?? scene.animations[0] ?? null;
          if (clip) {
            const action = mixer.clipAction(clip);
            action.timeScale = 0.85 + (orbit.flapSpeed - 4.2) * 0.16;
            action.play();
            mixer.update(orbit.phase * 0.35);
          }

          return {
            group: scene,
            mixer,
            materials: clonedMaterials
          };
        });

        setGulls(created);
      })
      .catch(() => {
        // Ignore transient unload errors
      });

    return () => {
      cancelled = true;
      for (const g of created) {
        g.mixer.stopAllAction();
        g.mixer.uncacheRoot(g.group);
        for (const mat of g.materials) {
          mat.dispose();
        }
      }
    };
  }, [orbits]);

  useFrame((state, delta) => {
    if (gulls.length === 0) return;
    const dt = Math.min(delta, 0.05);
    const t = state.clock.elapsedTime;

    for (let i = 0; i < gulls.length && i < orbits.length; i++) {
      const o = orbits[i];
      const gull = gulls[i];
      gull.mixer.update(dt);

      const angle = t * o.speed + o.phase;
      const x = o.centerX + Math.cos(angle) * o.radiusX;
      const z = o.centerZ + Math.sin(angle) * o.radiusZ;
      const y = o.altitude + Math.sin(angle * 2.0 + o.phase) * 1.4;

      const vx = -Math.sin(angle) * o.radiusX * o.speed;
      const vz = Math.cos(angle) * o.radiusZ * o.speed;
      const heading = Math.atan2(vx, vz);

      gull.group.position.set(x, y, z);
      gull.group.rotation.set(0, heading, -0.22);
    }
  });

  return (
    <group name="atlantic-seagulls">
      {gulls.map((g, i) => (
        <primitive key={`gull-${i}`} object={g.group} />
      ))}
    </group>
  );
}

const GRASS_SAGE_DARK = new THREE.Color('#dce2d0');
const GRASS_SAGE_MID = new THREE.Color('#eaeee0');
const GRASS_DRY_RUSH = new THREE.Color('#f0ebd6');

const FERN_TINT_DARK = new THREE.Color('#dce4d4');
const FERN_TINT_LIGHT = new THREE.Color('#eef2e6');

const GORSE_GREEN_DARK = new THREE.Color('#dce4d0');
const GORSE_GREEN_MID = new THREE.Color('#ecf0dc');
const GORSE_OCHRE_LOW = new THREE.Color('#f0e8c8');
const GORSE_OCHRE_ACCENT = new THREE.Color('#f5eed2');

const HEATHER_PLUM_DARK = new THREE.Color('#e2dae0');
const HEATHER_PLUM_LIGHT = new THREE.Color('#f2ecf0');

const GRANITE_DARK = new THREE.Color('#d8dcd8');
const GRANITE_LIGHT = new THREE.Color('#f0f2ee');

export function Foliage() {
  const windUniformsRef = useRef<WindUniforms>({
    uTime: { value: 0 },
    uWindStrength: { value: 0.25 }
  });

  const [loadedParts, setLoadedParts] = useState<LoadedFoliageParts | null>(null);

  const {
    grassEntries,
    grassBEntries,
    fernEntries,
    nettleEntries,
    mossEntries,
    gorseEntries,
    heatherEntries,
    boulderEntries,
    coastRockAEntries,
    coastRockBEntries,
    coastRockCEntries,
    cliffAEntries,
    cliffBEntries,
    cliffCEntries,
    seaStackEntries,
    seaStackBEntries,
    seaStackCEntries,
    menhirEntries,
    treeEntries,
    pineMedEntries,
    pineSmEntries,
    deadTrunkEntries
  } = useMemo(() => {
    const rng = createSeededRng(29150);
    const grass: TransformEntry[] = [];
    const grassB: TransformEntry[] = [];
    const ferns: TransformEntry[] = [];
    const nettles: TransformEntry[] = [];
    const mosses: TransformEntry[] = [];
    const gorse: TransformEntry[] = [];
    const heather: TransformEntry[] = [];
    const boulders: TransformEntry[] = [];
    const coastRockA: TransformEntry[] = [];
    const coastRockB: TransformEntry[] = [];
    const coastRockC: TransformEntry[] = [];
    const trees: TransformEntry[] = [];
    const pineMed: TransformEntry[] = [];
    const pineSm: TransformEntry[] = [];
    const deadTrunks: TransformEntry[] = [];

    // ~4,500 wind-animated coastal grass tufts split across grass_medium_01 & grass_medium_02
    for (let i = 0; i < 9500 && grass.length + grassB.length < 4500; i++) {
      const onIsle = i % 18 === 0;
      const x = onIsle ? -48 + rng() * 26 : -105 + rng() * 205;
      const z = onIsle ? 124 + rng() * 24 : -90 + rng() * 118;
      if (Math.hypot(x - POI_COORDS.chapel.x, z - POI_COORDS.chapel.z) < 8.5) continue;
      if (Math.hypot(x - POI_COORDS.dock.x, z - POI_COORDS.dock.z) < 11.5) continue;
      if (Math.hypot(x - PLAYER_SPAWN_XZ.x, z - PLAYER_SPAWN_XZ.z) < 2.2) continue;
      const h = getTerrainHeight(x, z);
      if (h < 1.2 || h > 14.2) continue;
      const surf = getSurfaceMaterial(x, z);
      if (surf !== 'grass') continue;

      const scale = 0.92 + rng() * 0.95;
      const entry: TransformEntry = {
        x,
        y: h - 0.05,
        z,
        rotX: 0,
        rotY: rng() * Math.PI * 2,
        rotZ: 0,
        sx: scale * (1.05 + rng() * 0.45),
        sy: scale * (0.85 + rng() * 0.48),
        sz: scale * (1.05 + rng() * 0.45)
      };
      if (i % 2 === 0 && grass.length < 2400) {
        grass.push(entry);
      } else {
        grassB.push(entry);
      }
    }

    // Coastal bracken ferns (fern_02, ~1.25m wide x 0.65m tall)
    for (let i = 0; i < 2200 && ferns.length < 320; i++) {
      const onIsle = i % 14 === 0;
      const x = onIsle ? -46 + rng() * 22 : -102 + rng() * 198;
      const z = onIsle ? 126 + rng() * 20 : -92 + rng() * 116;
      if (!isClearOfLandmarks(x, z) || !isClearOfPaths(x, z, 3.6)) continue;
      const h = getTerrainHeight(x, z);
      if (h < 1.4 || h > 13.5) continue;
      const surf = getSurfaceMaterial(x, z);
      if (surf !== 'grass') continue;

      const scale = 0.68 + rng() * 0.65;
      ferns.push({
        x,
        y: h - 0.04,
        z,
        rotX: (rng() - 0.5) * 0.12,
        rotY: rng() * Math.PI * 2,
        rotZ: (rng() - 0.5) * 0.12,
        sx: scale,
        sy: scale * (0.85 + rng() * 0.3),
        sz: scale
      });
    }

    // Moorland nettles near ruins, tracks, and sheltered banks (nettle_plant)
    for (let i = 0; i < 1800 && nettles.length < 220; i++) {
      const x = -100 + rng() * 196;
      const z = -90 + rng() * 114;
      if (!isClearOfLandmarks(x, z) || !isClearOfPaths(x, z, 3.2)) continue;
      const h = getTerrainHeight(x, z);
      if (h < 1.2 || h > 13.0) continue;
      const surf = getSurfaceMaterial(x, z);
      if (surf !== 'grass' && surf !== 'mud') continue;

      const scale = 0.85 + rng() * 0.75;
      nettles.push({
        x,
        y: h - 0.04,
        z,
        rotX: (rng() - 0.5) * 0.1,
        rotY: rng() * Math.PI * 2,
        rotZ: (rng() - 0.5) * 0.1,
        sx: scale,
        sy: scale * (0.88 + rng() * 0.3),
        sz: scale
      });
    }

    // Moss cushions (moss_01, bounds ~0.076m x 0.14m -> scaled 3.8..6.2x for 30-50cm cushions)
    for (let i = 0; i < 1800 && mosses.length < 260; i++) {
      const onIsle = i % 10 === 0;
      const x = onIsle ? -46 + rng() * 22 : -105 + rng() * 205;
      const z = onIsle ? 124 + rng() * 22 : -90 + rng() * 115;
      if (!isClearOfLandmarks(x, z) || !isClearOfPaths(x, z, 3.4)) continue;
      const h = getTerrainHeight(x, z);
      if (h < 1.2 || h > 14.0) continue;
      const surf = getSurfaceMaterial(x, z);
      if (surf !== 'grass' && surf !== 'stone') continue;

      const spread = 3.8 + rng() * 2.6;
      mosses.push({
        x,
        y: h - 0.02,
        z,
        rotX: (rng() - 0.5) * 0.14,
        rotY: rng() * Math.PI * 2,
        rotZ: (rng() - 0.5) * 0.14,
        sx: spread,
        sy: 1.8 + rng() * 1.4,
        sz: spread * (0.85 + rng() * 0.3)
      });
    }

    // Coastal gorse bushes (wild_rooibos_bush)
    for (let i = 0; i < 1900 && gorse.length < 240; i++) {
      const x = -110 + rng() * 220;
      const z = -95 + rng() * 125;
      if (!isClearOfLandmarks(x, z) || !isClearOfPaths(x, z, 4.0)) continue;
      const h = getTerrainHeight(x, z);
      if (h < 1.5 || h > 13.5) continue;
      const surf = getSurfaceMaterial(x, z);
      if (surf !== 'grass') continue;

      const scale = 0.78 + rng() * 0.82;
      gorse.push({
        x,
        y: h - 0.04,
        z,
        rotX: (rng() - 0.5) * 0.14,
        rotY: rng() * Math.PI * 2,
        rotZ: (rng() - 0.5) * 0.14,
        sx: scale * (0.95 + rng() * 0.35),
        sy: scale * (0.82 + rng() * 0.34),
        sz: scale * (0.95 + rng() * 0.35)
      });
    }

    // Low heather cushions (shrub_03, bounds ~0.27m wide x 0.54m tall -> wider cushion scaling)
    for (let i = 0; i < 2000 && heather.length < 320; i++) {
      const x = -110 + rng() * 220;
      const z = -95 + rng() * 130;
      if (!isClearOfLandmarks(x, z) || !isClearOfPaths(x, z, 3.8)) continue;
      const h = getTerrainHeight(x, z);
      if (h < 1.4 || h > 14.0) continue;
      const surf = getSurfaceMaterial(x, z);
      if (surf !== 'grass') continue;

      const scale = 0.82 + rng() * 0.78;
      heather.push({
        x,
        y: h - 0.03,
        z,
        rotX: (rng() - 0.5) * 0.12,
        rotY: rng() * Math.PI * 2,
        rotZ: (rng() - 0.5) * 0.12,
        sx: scale * 1.65,
        sy: scale * 0.88,
        sz: scale * 1.45
      });
    }

    // Windswept Breton coastal pines along upper ridges (pine_tree_01, ~5.0m tall)
    for (let i = 0; i < 550 && trees.length < 18; i++) {
      const x = -98 + rng() * 190;
      const z = -92 + rng() * 78;
      if (!isClearOfLandmarks(x, z) || !isClearOfPaths(x, z, 5.2)) continue;
      if (Math.hypot(x - PLAYER_SPAWN_XZ.x, z - PLAYER_SPAWN_XZ.z) < 11.0) continue;
      const h = getTerrainHeight(x, z);
      if (h < 4.2 || h > 13.5) continue;
      const surf = getSurfaceMaterial(x, z);
      if (surf !== 'grass') continue;

      if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 9.5)) continue;

      const scale = 0.85 + rng() * 0.52;
      trees.push({
        x,
        y: h - 0.15,
        z,
        rotX: 0.06 + rng() * 0.06,
        rotY: rng() * Math.PI * 2,
        rotZ: (rng() - 0.5) * 0.07,
        sx: scale,
        sy: scale,
        sz: scale
      });
    }

    // Medium pine saplings (pine_sapling_medium, ~2.28m tall)
    for (let i = 0; i < 600 && pineMed.length < 24; i++) {
      const x = -98 + rng() * 192;
      const z = -92 + rng() * 82;
      if (!isClearOfLandmarks(x, z) || !isClearOfPaths(x, z, 4.8)) continue;
      if (Math.hypot(x - PLAYER_SPAWN_XZ.x, z - PLAYER_SPAWN_XZ.z) < 8.5) continue;
      const h = getTerrainHeight(x, z);
      if (h < 3.0 || h > 13.5) continue;
      const surf = getSurfaceMaterial(x, z);
      if (surf !== 'grass') continue;
      if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 4.0)) continue;
      if (pineMed.some((t) => Math.hypot(t.x - x, t.z - z) < 5.5)) continue;

      const scale = 0.88 + rng() * 0.45;
      pineMed.push({
        x,
        y: h - 0.08,
        z,
        rotX: 0.04 + rng() * 0.05,
        rotY: rng() * Math.PI * 2,
        rotZ: (rng() - 0.5) * 0.06,
        sx: scale,
        sy: scale,
        sz: scale
      });
    }

    // Small pine saplings (pine_sapling_small, ~1.44m tall)
    for (let i = 0; i < 700 && pineSm.length < 30; i++) {
      const x = -100 + rng() * 196;
      const z = -92 + rng() * 88;
      if (!isClearOfLandmarks(x, z) || !isClearOfPaths(x, z, 4.5)) continue;
      if (Math.hypot(x - PLAYER_SPAWN_XZ.x, z - PLAYER_SPAWN_XZ.z) < 7.0) continue;
      const h = getTerrainHeight(x, z);
      if (h < 2.2 || h > 13.5) continue;
      const surf = getSurfaceMaterial(x, z);
      if (surf !== 'grass') continue;
      if (pineSm.some((t) => Math.hypot(t.x - x, t.z - z) < 4.0)) continue;

      const scale = 0.85 + rng() * 0.45;
      pineSm.push({
        x,
        y: h - 0.06,
        z,
        rotX: (rng() - 0.5) * 0.08,
        rotY: rng() * Math.PI * 2,
        rotZ: (rng() - 0.5) * 0.08,
        sx: scale,
        sy: scale,
        sz: scale
      });
    }

    // Fallen dead tree trunks (dead_tree_trunk bounds ~35.7m x 3.36m x 3.2m -> scale 0.19..0.27 => ~6.8-9.6m long)
    for (let i = 0; i < 400 && deadTrunks.length < 7; i++) {
      const x = -92 + rng() * 184;
      const z = -86 + rng() * 72;
      if (!isClearOfLandmarks(x, z) || !isClearOfPaths(x, z, 8.5)) continue;
      if (Math.hypot(x - PLAYER_SPAWN_XZ.x, z - PLAYER_SPAWN_XZ.z) < 12.0) continue;
      if (Math.hypot(x - POI_COORDS.chapel.x, z - POI_COORDS.chapel.z) < 18.0) continue;
      if (Math.hypot(x - POI_COORDS.dock.x, z - POI_COORDS.dock.z) < 22.0) continue;
      const h = getTerrainHeight(x, z);
      if (h < 2.2 || h > 12.8) continue;
      const surf = getSurfaceMaterial(x, z);
      if (surf !== 'grass') continue;
      if (deadTrunks.some((d) => Math.hypot(d.x - x, d.z - z) < 16.0)) continue;

      const scale = 0.19 + rng() * 0.08;
      deadTrunks.push({
        x,
        y: h - 0.12,
        z,
        rotX: (rng() - 0.5) * 0.06,
        rotY: rng() * Math.PI * 2,
        rotZ: (rng() - 0.5) * 0.06,
        sx: scale,
        sy: scale,
        sz: scale
      });
    }

    // Coastal granite boulders (boulder_01)
    for (let i = 0; i < 1050 && boulders.length < 75; i++) {
      const onIsle = i % 7 === 0;
      const x = onIsle ? -48 + rng() * 26 : -115 + rng() * 230;
      const z = onIsle ? 122 + rng() * 26 : -85 + rng() * 110;
      if (!isClearOfLandmarks(x, z) || !isClearOfPaths(x, z, 4.4)) continue;
      const h = getTerrainHeight(x, z);
      if (h < -0.5 || h > 14.0) continue;
      if (h < 0.8 && !isClearOfNavigationLanes(x, z, 10.0)) continue;
      const surf = getSurfaceMaterial(x, z);
      if (surf !== 'stone' && surf !== 'sand' && rng() > 0.2) continue;

      const scale = 0.58 + rng() * 1.35;
      boulders.push({
        x,
        y: h - scale * 0.12,
        z,
        rotX: (rng() - 0.5) * 0.4,
        rotY: rng() * Math.PI * 2,
        rotZ: (rng() - 0.5) * 0.4,
        sx: scale * (0.9 + rng() * 0.45),
        sy: scale * (0.65 + rng() * 0.38),
        sz: scale * (0.9 + rng() * 0.45)
      });
    }

    // Coastal rock shelves (coast_rocks_01/02/03: ~10-25m raw -> scaled 0.22..0.44 => ~2.5-8m tidal ledges)
    for (let i = 0; i < 900 && coastRockA.length + coastRockB.length + coastRockC.length < 52; i++) {
      const onIsle = i % 8 === 0;
      const x = onIsle ? -48 + rng() * 26 : -110 + rng() * 220;
      const z = onIsle ? 122 + rng() * 26 : -75 + rng() * 105;
      if (!isClearOfLandmarks(x, z) || !isClearOfPaths(x, z, 6.0)) continue;
      if (!isClearOfNavigationLanes(x, z, 10.0)) continue;
      const h = getTerrainHeight(x, z);
      if (h < -1.1 || h > 3.2) continue;

      const rotY = rng() * Math.PI * 2;
      const mod = i % 3;
      if (mod === 0 && coastRockA.length < 16) {
        const s = 0.22 + rng() * 0.15;
        coastRockA.push({
          x,
          y: h - 0.16,
          z,
          rotX: (rng() - 0.5) * 0.14,
          rotY,
          rotZ: (rng() - 0.5) * 0.14,
          sx: s,
          sy: s * (1.2 + rng() * 0.45),
          sz: s
        });
      } else if (mod === 1 && coastRockB.length < 16) {
        const s = 0.24 + rng() * 0.16;
        coastRockB.push({
          x,
          y: h - 0.16,
          z,
          rotX: (rng() - 0.5) * 0.14,
          rotY,
          rotZ: (rng() - 0.5) * 0.14,
          sx: s,
          sy: s * (1.2 + rng() * 0.45),
          sz: s
        });
      } else if (coastRockC.length < 20) {
        const s = 0.30 + rng() * 0.20;
        coastRockC.push({
          x,
          y: h - 0.16,
          z,
          rotX: (rng() - 0.5) * 0.16,
          rotY,
          rotZ: (rng() - 0.5) * 0.16,
          sx: s,
          sy: s * (1.1 + rng() * 0.45),
          sz: s
        });
      }
    }

    // Monumental Breton coastal headland cliffs (coastal_cliff_01/02/04) framing west & east headlands
    const placeCliff = (
      x: number,
      z: number,
      rotY: number,
      scale: number,
      sink = 2.2
    ): TransformEntry => ({
      x,
      y: getTerrainHeight(x, z) - sink,
      z,
      rotX: 0,
      rotY,
      rotZ: 0,
      sx: scale,
      sy: scale * 1.12,
      sz: scale
    });

    const cliffsA: TransformEntry[] = [
      placeCliff(-90, -24, 1.35, 0.42, 2.0), // West headland outer wall
      placeCliff(-82, 4, 1.18, 0.38, 2.4),   // West headland sea cliff
      placeCliff(92, -12, -1.42, 0.42, 2.1)  // East headland outer cliff
    ];

    const cliffsB: TransformEntry[] = [
      placeCliff(-78, -6, 1.12, 0.54, 2.2),  // West headland spur
      placeCliff(86, 6, -1.25, 0.52, 2.3),   // East headland sea spur
      placeCliff(-92, -56, 0.95, 0.58, 2.0), // NW backdrop cliff
      placeCliff(86, -38, -1.15, 0.55, 2.0)  // NE backdrop cliff
    ];

    const cliffsC: TransformEntry[] = [
      placeCliff(-76, -58, 0.85, 0.38, 2.0), // Behind Chapel Saint-Tugen headland
      placeCliff(84, -26, -1.3, 0.38, 2.1),  // East cove outer cliff
      placeCliff(-48, 138, 1.5, 0.32, 2.6)   // Isle of the Bell western cliff buttress
    ];

    // Offshore Breton sea stacks (coast_land_rocks_02/03/04) clear of all navigation lanes
    const makeSeaStack = (
      x: number,
      z: number,
      rawHeight: number,
      desiredTopY: number,
      xzScale: number,
      rotY: number
    ): TransformEntry => {
      const seabed = getTerrainHeight(x, z);
      const baseY = Math.min(seabed - 0.6, -1.2);
      const sy = Math.max(0.85, (desiredTopY - baseY) / rawHeight);
      return {
        x,
        y: baseY,
        z,
        rotX: (rng() - 0.5) * 0.08,
        rotY,
        rotZ: (rng() - 0.5) * 0.08,
        sx: xzScale,
        sy,
        sz: xzScale * (0.9 + rng() * 0.2)
      };
    };

    const stacksA: TransformEntry[] = [
      makeSeaStack(-58, 16, 6.7, 5.4, 1.05, 0.4),
      makeSeaStack(-66, 36, 6.7, 6.2, 1.15, 1.8),
      makeSeaStack(-54, 136, 6.7, 5.8, 1.1, 2.4),
      makeSeaStack(74, 18, 6.7, 5.6, 1.05, 0.9),
      makeSeaStack(78, 42, 6.7, 6.4, 1.2, 2.9)
    ];

    const stacksB: TransformEntry[] = [
      makeSeaStack(-50, 26, 5.36, 4.4, 0.95, 1.2),
      makeSeaStack(-58, 64, 5.36, 5.2, 1.1, 2.7),
      makeSeaStack(-50, 120, 5.36, 4.8, 1.0, 0.6),
      makeSeaStack(70, 8, 5.36, 4.5, 0.95, 2.1),
      makeSeaStack(-18, 152, 5.36, 5.0, 1.05, 1.5)
    ];

    const stacksC: TransformEntry[] = [
      makeSeaStack(-46, 44, 4.72, 4.1, 1.0, 2.2),
      makeSeaStack(-62, 92, 4.72, 4.8, 1.15, 0.7),
      makeSeaStack(-20, 144, 4.72, 4.2, 0.95, 2.8),
      makeSeaStack(66, 32, 4.72, 4.4, 1.05, 1.4),
      makeSeaStack(44, 64, 4.72, 4.9, 1.15, 0.3)
    ];

    // Standing megalith menhirs in an ancient Finistère arc around (-65, -32)
    const menhirOffsets: Array<{ dx: number; dz: number; hScale: number; tilt: number }> = [
      { dx: -4.8, dz: -2.2, hScale: 1.15, tilt: 0.04 },
      { dx: -2.0, dz: -4.5, hScale: 1.35, tilt: -0.05 },
      { dx: 1.8, dz: -4.2, hScale: 0.95, tilt: 0.03 },
      { dx: 4.9, dz: -1.4, hScale: 1.25, tilt: -0.03 },
      { dx: 3.6, dz: 3.4, hScale: 1.05, tilt: 0.06 },
      { dx: -1.4, dz: 4.6, hScale: 1.45, tilt: -0.02 },
      { dx: -5.2, dz: 2.1, hScale: 0.9, tilt: 0.05 }
    ];

    const menhirs: TransformEntry[] = menhirOffsets.map((m, idx) => {
      const mx = LANDMARK_COORDS.menhirs.x + m.dx;
      const mz = LANDMARK_COORDS.menhirs.z + m.dz;
      const my = getTerrainHeight(mx, mz);
      return {
        x: mx,
        y: my - 0.3 * m.hScale,
        z: mz,
        rotX: m.tilt,
        rotY: idx * 0.85,
        rotZ: m.tilt * 0.7,
        sx: 0.85 + (idx % 3) * 0.12,
        sy: m.hScale,
        sz: 0.65 + (idx % 2) * 0.15
      };
    });

    return {
      grassEntries: grass,
      grassBEntries: grassB,
      fernEntries: ferns,
      nettleEntries: nettles,
      mossEntries: mosses,
      gorseEntries: gorse,
      heatherEntries: heather,
      boulderEntries: boulders,
      coastRockAEntries: coastRockA,
      coastRockBEntries: coastRockB,
      coastRockCEntries: coastRockC,
      cliffAEntries: cliffsA,
      cliffBEntries: cliffsB,
      cliffCEntries: cliffsC,
      seaStackEntries: stacksA,
      seaStackBEntries: stacksB,
      seaStackCEntries: stacksC,
      menhirEntries: menhirs,
      treeEntries: trees,
      pineMedEntries: pineMed,
      pineSmEntries: pineSm,
      deadTrunkEntries: deadTrunks
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const disposableMaterials: THREE.Material[] = [];

    const buildFoliageCardParts = (
      raw: InstancedMeshPart[],
      windOptions: { heightScale: number; heightOffset?: number; amplitudeScale: number; cacheKeyPrefix: string } | null,
      envMapIntensity = 0.72
    ): InstancedMeshPart[] =>
      raw.map((part, idx) => {
        const isCard = isFoliageTwigOrLeafMaterial(part);
        const mat = windOptions
          ? applyWindSwayShader(part.material, windUniformsRef.current, {
              heightScale: windOptions.heightScale,
              heightOffset: windOptions.heightOffset,
              amplitudeScale: windOptions.amplitudeScale,
              cacheKey: `${windOptions.cacheKeyPrefix}-${idx}`
            })
          : part.material.clone();
        configureStandardMaterial(mat, {
          color: '#ffffff',
          roughness: 0.9,
          metalness: 0,
          envMapIntensity,
          isAlphaCard: isCard
        });
        disposableMaterials.push(mat);
        return { ...part, material: mat };
      });

    const buildPineParts = (
      raw: InstancedMeshPart[],
      heightOffset: number,
      heightScale: number,
      cacheKeyPrefix: string
    ): InstancedMeshPart[] =>
      raw.map((part, idx) => {
        const isTwig = isFoliageTwigOrLeafMaterial(part);
        const mat = isTwig
          ? applyWindSwayShader(part.material, windUniformsRef.current, {
              heightScale,
              heightOffset,
              amplitudeScale: 0.24,
              cacheKey: `${cacheKeyPrefix}-twig-${idx}`
            })
          : part.material.clone();
        configureStandardMaterial(mat, {
          color: '#ffffff',
          roughness: 0.92,
          metalness: 0,
          envMapIntensity: isTwig ? 0.65 : 0.58,
          isAlphaCard: isTwig
        });
        disposableMaterials.push(mat);
        return { ...part, material: mat };
      });

    const buildStoneOrWoodParts = (raw: InstancedMeshPart[], envMapIntensity = 0.75): InstancedMeshPart[] =>
      raw.map((part) => {
        const mat = part.material.clone();
        configureStandardMaterial(mat, {
          color: '#ffffff',
          roughness: 0.88,
          metalness: 0.02,
          envMapIntensity
        });
        disposableMaterials.push(mat);
        return { ...part, material: mat };
      });

    Promise.all([
      AssetManager.extractInstancedParts('grass_tuft'),
      AssetManager.extractInstancedParts('grass_tuft_b'),
      AssetManager.extractInstancedParts('fern_clump'),
      AssetManager.extractInstancedParts('nettle_clump'),
      AssetManager.extractInstancedParts('moss_patch'),
      AssetManager.extractInstancedParts('gorse_bush'),
      AssetManager.extractInstancedParts('heather_bush'),
      AssetManager.extractInstancedParts('coastal_pine'),
      AssetManager.extractInstancedParts('pine_sapling_med'),
      AssetManager.extractInstancedParts('pine_sapling_sm'),
      AssetManager.extractInstancedParts('dead_tree_trunk'),
      AssetManager.extractInstancedParts('coastal_boulder'),
      AssetManager.extractInstancedParts('coast_rock_a'),
      AssetManager.extractInstancedParts('coast_rock_b'),
      AssetManager.extractInstancedParts('coast_rock_c'),
      AssetManager.extractInstancedParts('coastal_cliff_a'),
      AssetManager.extractInstancedParts('coastal_cliff_b'),
      AssetManager.extractInstancedParts('coastal_cliff_c'),
      AssetManager.extractInstancedParts('sea_stack'),
      AssetManager.extractInstancedParts('sea_stack_b'),
      AssetManager.extractInstancedParts('sea_stack_c'),
      AssetManager.extractInstancedParts('menhir_monolith')
    ])
      .then(
        ([
          rawGrass,
          rawGrassB,
          rawFern,
          rawNettle,
          rawMoss,
          rawGorse,
          rawHeather,
          rawPine,
          rawPineMed,
          rawPineSm,
          rawDeadTrunk,
          rawBoulder,
          rawCoastRockA,
          rawCoastRockB,
          rawCoastRockC,
          rawCliffA,
          rawCliffB,
          rawCliffC,
          rawSeaStack,
          rawSeaStackB,
          rawSeaStackC,
          rawMenhir
        ]) => {
          if (cancelled) return;

          setLoadedParts({
            grassParts: buildFoliageCardParts(rawGrass, {
              heightScale: 1.5,
              amplitudeScale: 0.85,
              cacheKeyPrefix: 'breton-wind-grass-a-v2'
            }),
            grassBParts: buildFoliageCardParts(rawGrassB, {
              heightScale: 1.6,
              amplitudeScale: 0.82,
              cacheKeyPrefix: 'breton-wind-grass-b-v2'
            }),
            fernParts: buildFoliageCardParts(rawFern, {
              heightScale: 1.4,
              amplitudeScale: 0.42,
              cacheKeyPrefix: 'breton-wind-fern-v2'
            }),
            nettleParts: buildFoliageCardParts(rawNettle, {
              heightScale: 1.5,
              amplitudeScale: 0.36,
              cacheKeyPrefix: 'breton-wind-nettle-v2'
            }),
            mossParts: buildFoliageCardParts(rawMoss, null, 0.65),
            gorseParts: buildFoliageCardParts(rawGorse, {
              heightScale: 1.25,
              amplitudeScale: 0.22,
              cacheKeyPrefix: 'breton-wind-gorse-v2'
            }),
            heatherParts: buildFoliageCardParts(rawHeather, {
              heightScale: 1.45,
              amplitudeScale: 0.2,
              cacheKeyPrefix: 'breton-wind-heather-v2'
            }),
            pineParts: buildPineParts(rawPine, 1.4, 0.3, 'breton-wind-pine-v2'),
            pineMedParts: buildPineParts(rawPineMed, 0.65, 0.55, 'breton-wind-pine-med-v2'),
            pineSmParts: buildPineParts(rawPineSm, 0.35, 0.8, 'breton-wind-pine-sm-v2'),
            deadTrunkParts: buildStoneOrWoodParts(rawDeadTrunk, 0.65),
            boulderParts: buildStoneOrWoodParts(rawBoulder, 0.78),
            coastRockAParts: buildStoneOrWoodParts(rawCoastRockA, 0.8),
            coastRockBParts: buildStoneOrWoodParts(rawCoastRockB, 0.8),
            coastRockCParts: buildStoneOrWoodParts(rawCoastRockC, 0.8),
            cliffAParts: buildStoneOrWoodParts(rawCliffA, 0.76),
            cliffBParts: buildStoneOrWoodParts(rawCliffB, 0.76),
            cliffCParts: buildStoneOrWoodParts(rawCliffC, 0.76),
            seaStackParts: buildStoneOrWoodParts(rawSeaStack, 0.8),
            seaStackBParts: buildStoneOrWoodParts(rawSeaStackB, 0.8),
            seaStackCParts: buildStoneOrWoodParts(rawSeaStackC, 0.8),
            menhirParts: buildStoneOrWoodParts(rawMenhir, 0.76),
            disposableMaterials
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

  const grassColorFn = useMemo(
    () => (i: number, _e: TransformEntry, out: THREE.Color) => {
      const mod = (i * 2654435761) >>> 0;
      const t = (mod % 1000) / 1000;
      if (t < 0.62) {
        out.copy(GRASS_SAGE_DARK).lerp(GRASS_SAGE_MID, t / 0.62);
      } else if (t < 0.88) {
        out.copy(GRASS_SAGE_MID).lerp(GRASS_DRY_RUSH, (t - 0.62) / 0.26);
      } else {
        out.copy(GRASS_SAGE_DARK);
      }
    },
    []
  );

  const fernColorFn = useMemo(
    () => (i: number, _e: TransformEntry, out: THREE.Color) => {
      const mod = (i * 1597334677) >>> 0;
      const t = (mod % 1000) / 1000;
      out.copy(FERN_TINT_DARK).lerp(FERN_TINT_LIGHT, t);
    },
    []
  );

  const gorseFoliageColorFn = useMemo(
    () => (i: number, _e: TransformEntry, out: THREE.Color) => {
      const mod = (i * 2246822519) >>> 0;
      const t = (mod % 1000) / 1000;
      out.copy(GORSE_GREEN_DARK).lerp(GORSE_GREEN_MID, t);
    },
    []
  );

  const gorseCrownColorFn = useMemo(
    () => (i: number, _e: TransformEntry, out: THREE.Color) => {
      const mod = (i * 3266489917) >>> 0;
      const t = (mod % 1000) / 1000;
      if (t < 0.52) {
        out.copy(GORSE_GREEN_DARK).lerp(GORSE_GREEN_MID, t / 0.52);
      } else {
        out.copy(GORSE_OCHRE_LOW).lerp(GORSE_OCHRE_ACCENT, (t - 0.52) / 0.48);
      }
    },
    []
  );

  const heatherColorFn = useMemo(
    () => (i: number, _e: TransformEntry, out: THREE.Color) => {
      const mod = (i * 668265263) >>> 0;
      const t = (mod % 1000) / 1000;
      out.copy(HEATHER_PLUM_DARK).lerp(HEATHER_PLUM_LIGHT, t);
    },
    []
  );

  const graniteColorFn = useMemo(
    () => (i: number, _e: TransformEntry, out: THREE.Color) => {
      const mod = (i * 374761393) >>> 0;
      const t = (mod % 1000) / 1000;
      out.copy(GRANITE_DARK).lerp(GRANITE_LIGHT, t);
    },
    []
  );

  useFrame((state) => {
    const { wind, weather } = useGameStore.getState().worldState;
    windUniformsRef.current.uTime.value = state.clock.elapsedTime;
    const weatherMult = weather === 'squall' ? 1.65 : weather === 'drizzle' ? 1.15 : 1.0;
    windUniformsRef.current.uWindStrength.value = Math.min(
      0.45,
      (0.08 + wind.speedKnots * 0.011) * weatherMult
    );
  });

  const largeBoulders = useMemo(
    () => boulderEntries.filter((b) => b.sx > 1.25),
    [boulderEntries]
  );

  return (
    <group name="coastal-foliage">
      {loadedParts && (
        <>
          {grassEntries.length > 0 &&
            loadedParts.grassParts.map((part, idx) => (
              <InstancedPartMesh
                key={`grass-${idx}`}
                name={`grass-tuft-part-${idx}`}
                part={part}
                entries={grassEntries}
                colorFn={grassColorFn}
                receiveShadow
              />
            ))}

          {grassBEntries.length > 0 &&
            loadedParts.grassBParts.map((part, idx) => (
              <InstancedPartMesh
                key={`grass-b-${idx}`}
                name={`grass-tuft-b-part-${idx}`}
                part={part}
                entries={grassBEntries}
                colorFn={grassColorFn}
                receiveShadow
              />
            ))}

          {fernEntries.length > 0 &&
            loadedParts.fernParts.map((part, idx) => (
              <InstancedPartMesh
                key={`fern-${idx}`}
                name={`fern-clump-part-${idx}`}
                part={part}
                entries={fernEntries}
                colorFn={fernColorFn}
                castShadow
                receiveShadow
              />
            ))}

          {nettleEntries.length > 0 &&
            loadedParts.nettleParts.map((part, idx) => (
              <InstancedPartMesh
                key={`nettle-${idx}`}
                name={`nettle-clump-part-${idx}`}
                part={part}
                entries={nettleEntries}
                colorFn={fernColorFn}
                receiveShadow
              />
            ))}

          {mossEntries.length > 0 &&
            loadedParts.mossParts.map((part, idx) => (
              <InstancedPartMesh
                key={`moss-${idx}`}
                name={`moss-patch-part-${idx}`}
                part={part}
                entries={mossEntries}
                colorFn={fernColorFn}
                receiveShadow
              />
            ))}

          {gorseEntries.length > 0 &&
            loadedParts.gorseParts.map((part, idx) => (
              <InstancedPartMesh
                key={`gorse-${idx}`}
                name={`gorse-bush-part-${idx}`}
                part={part}
                entries={gorseEntries}
                colorFn={idx === 1 ? gorseCrownColorFn : gorseFoliageColorFn}
                castShadow
                receiveShadow
              />
            ))}

          {heatherEntries.length > 0 &&
            loadedParts.heatherParts.map((part, idx) => (
              <InstancedPartMesh
                key={`heather-${idx}`}
                name={`heather-bush-part-${idx}`}
                part={part}
                entries={heatherEntries}
                colorFn={heatherColorFn}
                receiveShadow
              />
            ))}

          {boulderEntries.length > 0 &&
            loadedParts.boulderParts.map((part, idx) => (
              <InstancedPartMesh
                key={`boulder-${idx}`}
                name={`coastal-boulder-part-${idx}`}
                part={part}
                entries={boulderEntries}
                colorFn={graniteColorFn}
                castShadow
                receiveShadow
              />
            ))}

          {coastRockAEntries.length > 0 &&
            loadedParts.coastRockAParts.map((part, idx) => (
              <InstancedPartMesh
                key={`coast-rock-a-${idx}`}
                name={`coast-rock-a-part-${idx}`}
                part={part}
                entries={coastRockAEntries}
                colorFn={graniteColorFn}
                castShadow
                receiveShadow
              />
            ))}

          {coastRockBEntries.length > 0 &&
            loadedParts.coastRockBParts.map((part, idx) => (
              <InstancedPartMesh
                key={`coast-rock-b-${idx}`}
                name={`coast-rock-b-part-${idx}`}
                part={part}
                entries={coastRockBEntries}
                colorFn={graniteColorFn}
                castShadow
                receiveShadow
              />
            ))}

          {coastRockCEntries.length > 0 &&
            loadedParts.coastRockCParts.map((part, idx) => (
              <InstancedPartMesh
                key={`coast-rock-c-${idx}`}
                name={`coast-rock-c-part-${idx}`}
                part={part}
                entries={coastRockCEntries}
                colorFn={graniteColorFn}
                castShadow
                receiveShadow
              />
            ))}

          {cliffAEntries.length > 0 &&
            loadedParts.cliffAParts.map((part, idx) => (
              <InstancedPartMesh
                key={`cliff-a-${idx}`}
                name={`coastal-cliff-a-part-${idx}`}
                part={part}
                entries={cliffAEntries}
                castShadow
                receiveShadow
              />
            ))}

          {cliffBEntries.length > 0 &&
            loadedParts.cliffBParts.map((part, idx) => (
              <InstancedPartMesh
                key={`cliff-b-${idx}`}
                name={`coastal-cliff-b-part-${idx}`}
                part={part}
                entries={cliffBEntries}
                castShadow
                receiveShadow
              />
            ))}

          {cliffCEntries.length > 0 &&
            loadedParts.cliffCParts.map((part, idx) => (
              <InstancedPartMesh
                key={`cliff-c-${idx}`}
                name={`coastal-cliff-c-part-${idx}`}
                part={part}
                entries={cliffCEntries}
                castShadow
                receiveShadow
              />
            ))}

          {seaStackEntries.length > 0 &&
            loadedParts.seaStackParts.map((part, idx) => (
              <InstancedPartMesh
                key={`sea-stack-a-${idx}`}
                name={`sea-stack-part-${idx}`}
                part={part}
                entries={seaStackEntries}
                castShadow
                receiveShadow
              />
            ))}

          {seaStackBEntries.length > 0 &&
            loadedParts.seaStackBParts.map((part, idx) => (
              <InstancedPartMesh
                key={`sea-stack-b-${idx}`}
                name={`sea-stack-b-part-${idx}`}
                part={part}
                entries={seaStackBEntries}
                castShadow
                receiveShadow
              />
            ))}

          {seaStackCEntries.length > 0 &&
            loadedParts.seaStackCParts.map((part, idx) => (
              <InstancedPartMesh
                key={`sea-stack-c-${idx}`}
                name={`sea-stack-c-part-${idx}`}
                part={part}
                entries={seaStackCEntries}
                castShadow
                receiveShadow
              />
            ))}

          {menhirEntries.length > 0 &&
            loadedParts.menhirParts.map((part, idx) => (
              <InstancedPartMesh
                key={`menhir-${idx}`}
                name={`menhir-monolith-part-${idx}`}
                part={part}
                entries={menhirEntries}
                colorFn={graniteColorFn}
                castShadow
                receiveShadow
              />
            ))}

          {treeEntries.length > 0 &&
            loadedParts.pineParts.map((part, idx) => (
              <InstancedPartMesh
                key={`pine-${idx}`}
                name={`coastal-pine-part-${idx}`}
                part={part}
                entries={treeEntries}
                castShadow
                receiveShadow
              />
            ))}

          {pineMedEntries.length > 0 &&
            loadedParts.pineMedParts.map((part, idx) => (
              <InstancedPartMesh
                key={`pine-med-${idx}`}
                name={`pine-sapling-med-part-${idx}`}
                part={part}
                entries={pineMedEntries}
                castShadow
                receiveShadow
              />
            ))}

          {pineSmEntries.length > 0 &&
            loadedParts.pineSmParts.map((part, idx) => (
              <InstancedPartMesh
                key={`pine-sm-${idx}`}
                name={`pine-sapling-sm-part-${idx}`}
                part={part}
                entries={pineSmEntries}
                castShadow
                receiveShadow
              />
            ))}

          {deadTrunkEntries.length > 0 &&
            loadedParts.deadTrunkParts.map((part, idx) => (
              <InstancedPartMesh
                key={`dead-trunk-${idx}`}
                name={`dead-tree-trunk-part-${idx}`}
                part={part}
                entries={deadTrunkEntries}
                castShadow
                receiveShadow
              />
            ))}
        </>
      )}

      {/* Circling Atlantic seagulls (animated SkinnedMesh GLB) */}
      <CirclingSeagulls />

      {/* Fixed Rapier colliders for megalith menhirs */}
      <RigidBody type="fixed" colliders={false} name="menhir-colliders">
        {menhirEntries.map((m, idx) => (
          <CuboidCollider
            key={`menhir-col-${idx}`}
            position={[m.x, m.y + 1.9 * m.sy, m.z]}
            rotation={[m.rotX, m.rotY, m.rotZ]}
            args={[0.58 * m.sx, 1.75 * m.sy, 0.52 * m.sz]}
          />
        ))}
      </RigidBody>

      {/* Fixed Rapier colliders for large coastal boulders */}
      <RigidBody type="fixed" colliders={false} name="boulder-colliders">
        {largeBoulders.map((b, idx) => (
          <CuboidCollider
            key={`boulder-col-${idx}`}
            position={[b.x, b.y + 0.55 * b.sy, b.z]}
            args={[0.65 * b.sx, 0.55 * b.sy, 0.65 * b.sz]}
          />
        ))}
      </RigidBody>

      {/* Fixed Rapier colliders for coastal pines & saplings */}
      <RigidBody type="fixed" colliders={false} name="pine-colliders">
        {treeEntries.map((t, idx) => (
          <CuboidCollider
            key={`pine-col-${idx}`}
            position={[t.x, t.y + 1.8 * t.sy, t.z]}
            args={[0.3 * t.sx, 1.8 * t.sy, 0.3 * t.sz]}
          />
        ))}
        {pineMedEntries.map((t, idx) => (
          <CuboidCollider
            key={`pine-med-col-${idx}`}
            position={[t.x, t.y + 1.05 * t.sy, t.z]}
            args={[0.2 * t.sx, 1.05 * t.sy, 0.2 * t.sz]}
          />
        ))}
      </RigidBody>

      {/* Fixed Rapier colliders for fallen dead tree trunks */}
      <RigidBody type="fixed" colliders={false} name="dead-trunk-colliders">
        {deadTrunkEntries.map((d, idx) => (
          <CuboidCollider
            key={`dead-trunk-col-${idx}`}
            position={[d.x, d.y + 0.85 * d.sy, d.z]}
            rotation={[d.rotX, d.rotY, d.rotZ]}
            args={[14.0 * d.sx, 1.0 * d.sy, 1.2 * d.sz]}
          />
        ))}
      </RigidBody>

      {/* Fixed Rapier colliders for headland cliffs & offshore sea stacks */}
      <RigidBody type="fixed" colliders={false} name="cliff-and-stack-colliders">
        {cliffAEntries.map((c, idx) => (
          <CuboidCollider
            key={`cliff-a-col-${idx}`}
            position={[c.x, c.y + 4.0 * c.sy, c.z]}
            rotation={[c.rotX, c.rotY, c.rotZ]}
            args={[32.0 * c.sx, 4.0 * c.sy, 4.2 * c.sz]}
          />
        ))}
        {cliffBEntries.map((c, idx) => (
          <CuboidCollider
            key={`cliff-b-col-${idx}`}
            position={[c.x, c.y + 3.9 * c.sy, c.z]}
            rotation={[c.rotX, c.rotY, c.rotZ]}
            args={[15.0 * c.sx, 3.9 * c.sy, 3.4 * c.sz]}
          />
        ))}
        {cliffCEntries.map((c, idx) => (
          <CuboidCollider
            key={`cliff-c-col-${idx}`}
            position={[c.x, c.y + 3.5 * c.sy, c.z]}
            rotation={[c.rotX, c.rotY, c.rotZ]}
            args={[25.0 * c.sx, 3.5 * c.sy, 7.0 * c.sz]}
          />
        ))}
        {seaStackEntries.map((s, idx) => (
          <CuboidCollider
            key={`stack-a-col-${idx}`}
            position={[s.x, s.y + 3.2 * s.sy, s.z]}
            rotation={[s.rotX, s.rotY, s.rotZ]}
            args={[2.1 * s.sx, 3.2 * s.sy, 1.9 * s.sz]}
          />
        ))}
        {seaStackBEntries.map((s, idx) => (
          <CuboidCollider
            key={`stack-b-col-${idx}`}
            position={[s.x, s.y + 2.6 * s.sy, s.z]}
            rotation={[s.rotX, s.rotY, s.rotZ]}
            args={[1.9 * s.sx, 2.6 * s.sy, 1.8 * s.sz]}
          />
        ))}
        {seaStackCEntries.map((s, idx) => (
          <CuboidCollider
            key={`stack-c-col-${idx}`}
            position={[s.x, s.y + 2.3 * s.sy, s.z]}
            rotation={[s.rotX, s.rotY, s.rotZ]}
            args={[1.8 * s.sx, 2.3 * s.sy, 1.7 * s.sz]}
          />
        ))}
      </RigidBody>
    </group>
  );
}
