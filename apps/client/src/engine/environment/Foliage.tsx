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
  gorseParts: InstancedMeshPart[];
  heatherParts: InstancedMeshPart[];
  pineParts: InstancedMeshPart[];
  boulderParts: InstancedMeshPart[];
  menhirParts: InstancedMeshPart[];
  disposableMaterials: THREE.Material[];
}

function isClearOfLandmarks(x: number, z: number): boolean {
  if (Math.hypot(x - PLAYER_SPAWN_XZ.x, z - PLAYER_SPAWN_XZ.z) < 4.2) return false;
  if (Math.hypot(x - POI_COORDS.chapel.x, z - POI_COORDS.chapel.z) < 11.5) return false;
  if (Math.hypot(x - POI_COORDS.dock.x, z - POI_COORDS.dock.z) < 15.0) return false;
  if (Math.hypot(x - LANDMARK_COORDS.yannig.x, z - LANDMARK_COORDS.yannig.z) < 6.0) return false;
  if (Math.hypot(x - LANDMARK_COORDS.katell.x, z - LANDMARK_COORDS.katell.z) < 5.0) return false;
  if (Math.hypot(x - LANDMARK_COORDS.coveChest.x, z - LANDMARK_COORDS.coveChest.z) < 4.0) return false;
  if (Math.hypot(x - LANDMARK_COORDS.menhirs.x, z - LANDMARK_COORDS.menhirs.z) < 8.5) return false;
  if (Math.hypot(x - POI_COORDS.isle.x, z - POI_COORDS.isle.z) < 5.0) return false;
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
    colorRgb?: [number, number, number];
    roughness?: number;
    metalness?: number;
    envMapIntensity?: number;
  }
): void {
  if (material instanceof THREE.MeshStandardMaterial) {
    if (options.colorRgb !== undefined) {
      material.color.setRGB(options.colorRgb[0], options.colorRgb[1], options.colorRgb[2]);
    } else if (options.color !== undefined) {
      material.color.set(options.color);
    }
    if (options.roughness !== undefined) {
      material.roughness = options.roughness;
    }
    if (options.metalness !== undefined) {
      material.metalness = options.metalness;
    }
    if (options.envMapIntensity !== undefined) {
      material.envMapIntensity = options.envMapIntensity;
    }
    material.needsUpdate = true;
  }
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

const GRASS_SAGE_DARK = new THREE.Color('#a8b48c');
const GRASS_SAGE_MID = new THREE.Color('#bec89e');
const GRASS_DRY_RUSH = new THREE.Color('#ccc092');

const GORSE_GREEN_DARK = new THREE.Color('#95a67a');
const GORSE_GREEN_MID = new THREE.Color('#aebf8e');
const GORSE_OCHRE_LOW = new THREE.Color('#c8aa56');
const GORSE_OCHRE_ACCENT = new THREE.Color('#dab962');

const HEATHER_PLUM_DARK = new THREE.Color('#a68e9e');
const HEATHER_PLUM_LIGHT = new THREE.Color('#bfa6b6');

const GRANITE_DARK = new THREE.Color('#adb3b5');
const GRANITE_LIGHT = new THREE.Color('#c2c8c6');

export function Foliage() {
  const windUniformsRef = useRef<WindUniforms>({
    uTime: { value: 0 },
    uWindStrength: { value: 0.25 }
  });

  const [loadedParts, setLoadedParts] = useState<LoadedFoliageParts | null>(null);

  const {
    grassEntries,
    gorseEntries,
    heatherEntries,
    boulderEntries,
    menhirEntries,
    treeEntries
  } = useMemo(() => {
    const rng = createSeededRng(29150);
    const grass: TransformEntry[] = [];
    const gorse: TransformEntry[] = [];
    const heather: TransformEntry[] = [];
    const boulders: TransformEntry[] = [];
    const trees: TransformEntry[] = [];

    // 4,500 wind-animated coastal grass & reed tufts blanketing the moorland
    for (let i = 0; i < 9000 && grass.length < 4500; i++) {
      const onIsle = i % 18 === 0;
      const x = onIsle ? -48 + rng() * 26 : -105 + rng() * 205;
      const z = onIsle ? 124 + rng() * 24 : -90 + rng() * 118;
      if (Math.hypot(x - POI_COORDS.chapel.x, z - POI_COORDS.chapel.z) < 7.5) continue;
      if (Math.hypot(x - POI_COORDS.dock.x, z - POI_COORDS.dock.z) < 10.5) continue;
      const h = getTerrainHeight(x, z);
      if (h < 1.2 || h > 14.2) continue;
      const surf = getSurfaceMaterial(x, z);
      if (surf !== 'grass') continue;

      const scale = 0.95 + rng() * 1.05;
      grass.push({
        x,
        y: h - 0.06,
        z,
        rotX: 0,
        rotY: rng() * Math.PI * 2,
        rotZ: 0,
        sx: scale * (1.15 + rng() * 0.5),
        sy: scale * (0.85 + rng() * 0.55),
        sz: scale * (1.15 + rng() * 0.5)
      });
    }

    // Coastal gorse bushes (ajoncs) — min.y = 0 grounded cleanly
    for (let i = 0; i < 1900 && gorse.length < 260; i++) {
      const x = -110 + rng() * 220;
      const z = -95 + rng() * 125;
      if (!isClearOfLandmarks(x, z)) continue;
      const h = getTerrainHeight(x, z);
      if (h < 1.5 || h > 13.5) continue;
      const surf = getSurfaceMaterial(x, z);
      if (surf !== 'grass') continue;

      const scale = 0.72 + rng() * 0.85;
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

    // Low heather cushions (bruyère) — min.y = 0 grounded cleanly
    for (let i = 0; i < 2000 && heather.length < 340; i++) {
      const x = -110 + rng() * 220;
      const z = -95 + rng() * 130;
      if (!isClearOfLandmarks(x, z)) continue;
      const h = getTerrainHeight(x, z);
      if (h < 1.4 || h > 14.0) continue;
      const surf = getSurfaceMaterial(x, z);
      if (surf !== 'grass') continue;

      const scale = 0.62 + rng() * 0.72;
      heather.push({
        x,
        y: h - 0.03,
        z,
        rotX: (rng() - 0.5) * 0.12,
        rotY: rng() * Math.PI * 2,
        rotZ: (rng() - 0.5) * 0.12,
        sx: scale * 1.35,
        sy: scale * 0.76,
        sz: scale * 1.05
      });
    }

    // Windswept Breton coastal pines along upper ridges (min.y ~ 0.007)
    for (let i = 0; i < 500 && trees.length < 22; i++) {
      const x = -98 + rng() * 190;
      const z = -92 + rng() * 78;
      if (!isClearOfLandmarks(x, z)) continue;
      if (Math.hypot(x - PLAYER_SPAWN_XZ.x, z - PLAYER_SPAWN_XZ.z) < 11.0) continue;
      const h = getTerrainHeight(x, z);
      if (h < 4.0 || h > 13.5) continue;
      const surf = getSurfaceMaterial(x, z);
      if (surf !== 'grass') continue;

      if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 9.5)) continue;

      const scale = 0.85 + rng() * 0.55;
      trees.push({
        x,
        y: h - 0.15,
        z,
        rotX: 0.08 + rng() * 0.07,
        rotY: rng() * Math.PI * 2,
        rotZ: (rng() - 0.5) * 0.08,
        sx: scale,
        sy: scale,
        sz: scale
      });
    }

    // Coastal granite boulders (centered at (0,0,0))
    for (let i = 0; i < 1050 && boulders.length < 110; i++) {
      const onIsle = i % 7 === 0;
      const x = onIsle ? -48 + rng() * 26 : -115 + rng() * 230;
      const z = onIsle ? 122 + rng() * 26 : -85 + rng() * 110;
      if (!isClearOfLandmarks(x, z)) continue;
      const h = getTerrainHeight(x, z);
      if (h < -0.5 || h > 14.0) continue;
      const surf = getSurfaceMaterial(x, z);
      if (surf !== 'stone' && surf !== 'sand' && rng() > 0.22) continue;

      const scale = 0.58 + rng() * 1.5;
      boulders.push({
        x,
        y: h - scale * 0.12,
        z,
        rotX: (rng() - 0.5) * 0.45,
        rotY: rng() * Math.PI * 2,
        rotZ: (rng() - 0.5) * 0.45,
        sx: scale * (0.9 + rng() * 0.5),
        sy: scale * (0.62 + rng() * 0.42),
        sz: scale * (0.9 + rng() * 0.5)
      });
    }

    // Standing megalith menhirs in an ancient Finistère arc around (-65, -32), min.y = 0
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
      gorseEntries: gorse,
      heatherEntries: heather,
      boulderEntries: boulders,
      menhirEntries: menhirs,
      treeEntries: trees
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const disposableMaterials: THREE.Material[] = [];

    Promise.all([
      AssetManager.extractInstancedParts('grass_tuft'),
      AssetManager.extractInstancedParts('gorse_bush'),
      AssetManager.extractInstancedParts('heather_bush'),
      AssetManager.extractInstancedParts('coastal_pine'),
      AssetManager.extractInstancedParts('coastal_boulder'),
      AssetManager.extractInstancedParts('menhir_monolith')
    ])
      .then(([rawGrass, rawGorse, rawHeather, rawPine, rawBoulder, rawMenhir]) => {
        if (cancelled) return;

        const grassParts = rawGrass.map((part, idx) => {
          const mat = applyWindSwayShader(part.material, windUniformsRef.current, {
            heightScale: 1.4,
            amplitudeScale: 1.0,
            cacheKey: `breton-wind-grass-glb-v1-${idx}`
          });
          configureStandardMaterial(mat, {
            colorRgb: [5.2, 5.6, 4.4],
            roughness: 0.9,
            metalness: 0,
            envMapIntensity: 0.68
          });
          disposableMaterials.push(mat);
          return { ...part, material: mat };
        });

        const gorseParts = rawGorse.map((part, idx) => {
          const mat = applyWindSwayShader(part.material, windUniformsRef.current, {
            heightScale: 1.2,
            amplitudeScale: 0.24,
            cacheKey: `breton-wind-gorse-glb-v1-${idx}`
          });
          configureStandardMaterial(mat, {
            colorRgb: [3.2, 3.5, 2.8],
            roughness: 0.92,
            metalness: 0,
            envMapIntensity: 0.65
          });
          disposableMaterials.push(mat);
          return { ...part, material: mat };
        });

        const heatherParts = rawHeather.map((part, idx) => {
          const mat = applyWindSwayShader(part.material, windUniformsRef.current, {
            heightScale: 1.35,
            amplitudeScale: 0.18,
            cacheKey: `breton-wind-heather-glb-v1-${idx}`
          });
          configureStandardMaterial(mat, {
            colorRgb: [2.1, 1.9, 2.2],
            roughness: 0.92,
            metalness: 0,
            envMapIntensity: 0.65
          });
          disposableMaterials.push(mat);
          return { ...part, material: mat };
        });

        const pineParts = rawPine.map((part, idx) => {
          const isLeaves =
            part.material.name?.includes('leaves') || part.name?.includes('_1') || idx === 1;
          const isBranches = part.material.name?.includes('branches') || idx === 0;
          const mat =
            isLeaves || isBranches
              ? applyWindSwayShader(part.material, windUniformsRef.current, {
                  heightScale: 0.3,
                  heightOffset: 1.4,
                  amplitudeScale: isLeaves ? 0.34 : 0.16,
                  cacheKey: `breton-wind-pine-glb-v1-${idx}`
                })
              : part.material.clone();
          configureStandardMaterial(mat, {
            color: isLeaves ? '#8f9b7e' : '#a89f94',
            roughness: isLeaves ? 0.9 : 0.92,
            metalness: 0,
            envMapIntensity: 0.55
          });
          disposableMaterials.push(mat);
          return { ...part, material: mat };
        });

        const boulderParts = rawBoulder.map((part) => {
          const mat = part.material.clone();
          configureStandardMaterial(mat, {
            color: '#ffffff',
            roughness: 0.8,
            metalness: 0.02,
            envMapIntensity: 0.75
          });
          disposableMaterials.push(mat);
          return { ...part, material: mat };
        });

        const menhirParts = rawMenhir.map((part) => {
          const mat = part.material.clone();
          configureStandardMaterial(mat, {
            color: '#ffffff',
            roughness: 0.8,
            metalness: 0.02,
            envMapIntensity: 0.75
          });
          disposableMaterials.push(mat);
          return { ...part, material: mat };
        });

        setLoadedParts({
          grassParts,
          gorseParts,
          heatherParts,
          pineParts,
          boulderParts,
          menhirParts,
          disposableMaterials
        });
      })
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
          {loadedParts.grassParts.map((part, idx) => (
            <InstancedPartMesh
              key={`grass-${idx}`}
              name={`grass-tuft-part-${idx}`}
              part={part}
              entries={grassEntries}
              colorFn={grassColorFn}
              receiveShadow
            />
          ))}

          {loadedParts.gorseParts.map((part, idx) => (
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

          {loadedParts.heatherParts.map((part, idx) => (
            <InstancedPartMesh
              key={`heather-${idx}`}
              name={`heather-bush-part-${idx}`}
              part={part}
              entries={heatherEntries}
              colorFn={heatherColorFn}
              receiveShadow
            />
          ))}

          {loadedParts.boulderParts.map((part, idx) => (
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

          {loadedParts.menhirParts.map((part, idx) => (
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

          {loadedParts.pineParts.map((part, idx) => (
            <InstancedPartMesh
              key={`pine-${idx}`}
              name={`coastal-pine-part-${idx}`}
              part={part}
              entries={treeEntries}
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
            position={[b.x, b.y, b.z]}
            args={[0.65 * b.sx, 0.55 * b.sy, 0.65 * b.sz]}
          />
        ))}
      </RigidBody>

      {/* Fixed Rapier colliders for coastal pines */}
      <RigidBody type="fixed" colliders={false} name="pine-colliders">
        {treeEntries.map((t, idx) => (
          <CuboidCollider
            key={`pine-col-${idx}`}
            position={[t.x, t.y + 1.8 * t.sy, t.z]}
            args={[0.3 * t.sx, 1.8 * t.sy, 0.3 * t.sz]}
          />
        ))}
      </RigidBody>
    </group>
  );
}
