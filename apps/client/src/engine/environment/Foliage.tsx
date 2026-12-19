import { useEffect, useMemo, useRef } from 'react';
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
import { AssetManager } from '../assets/AssetManager';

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

/** Deterministic craggy rock displacement so boulders & menhirs read as real sculpted granite. */
function displaceRockGeometry(geom: THREE.BufferGeometry, amplitude: number, freq: number): THREE.BufferGeometry {
  const pos = geom.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n1 = Math.sin(v.x * freq + 1.3) * Math.cos(v.y * freq * 1.15 - 0.7) * Math.sin(v.z * freq * 0.9 + 2.1);
    const n2 = Math.sin(v.x * freq * 2.3 - v.z * freq * 1.9) * 0.45;
    const scale = 1.0 + (n1 * 0.7 + n2 * 0.3) * amplitude;
    pos.setXYZ(i, v.x * scale, v.y * scale, v.z * scale);
  }
  geom.computeVertexNormals();
  return geom;
}

/** Builds a 3-blade crossed curved grass/reed tuft geometry (height ~0.75m, base at y=0). */
function createGrassTuftGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const bladeCount = 5;
  let vertOffset = 0;

  for (let b = 0; b < bladeCount; b++) {
    const angle = (b / bladeCount) * Math.PI * 2 + (b % 2) * 0.35;
    const radiusOffset = 0.04 + (b % 3) * 0.05;
    const ox = Math.cos(angle) * radiusOffset;
    const oz = Math.sin(angle) * radiusOffset;
    const dirX = Math.cos(angle + 0.6);
    const dirZ = Math.sin(angle + 0.6);
    const leanX = Math.cos(angle) * 0.22;
    const leanZ = Math.sin(angle) * 0.22;
    const h = 0.46 + (b % 3) * 0.14;
    const halfW = 0.055;

    // 3 segments from base (0) -> mid (1) -> tip (2)
    // Base left & right
    positions.push(ox - dirX * halfW, 0, oz - dirZ * halfW);
    positions.push(ox + dirX * halfW, 0, oz + dirZ * halfW);
    // Mid left & right
    positions.push(ox + leanX * 0.4 - dirX * halfW * 0.65, h * 0.52, oz + leanZ * 0.4 - dirZ * halfW * 0.65);
    positions.push(ox + leanX * 0.4 + dirX * halfW * 0.65, h * 0.52, oz + leanZ * 0.4 + dirZ * halfW * 0.65);
    // Tip
    positions.push(ox + leanX, h, oz + leanZ);

    // Upward-tilted normals for soft grassy lighting
    for (let k = 0; k < 5; k++) {
      normals.push(0, 1, 0);
    }

    // Dark grounded base -> bright sunlit tip (ambient occlusion baked in vertex color)
    colors.push(0.32, 0.36, 0.24);
    colors.push(0.32, 0.36, 0.24);
    colors.push(0.68, 0.74, 0.52);
    colors.push(0.68, 0.74, 0.52);
    colors.push(0.98, 1.0, 0.78);

    indices.push(
      vertOffset + 0,
      vertOffset + 1,
      vertOffset + 2,
      vertOffset + 1,
      vertOffset + 3,
      vertOffset + 2,
      vertOffset + 2,
      vertOffset + 3,
      vertOffset + 4
    );
    vertOffset += 5;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geom.setIndex(indices);
  return geom;
}

/** Organic craggy shrub crown with baked bottom-to-top AO shading. */
function createOrganicShrubGeometry(radius: number, seedFreq: number, darkRgb: [number, number, number], lightRgb: [number, number, number]): THREE.BufferGeometry {
  const geom = new THREE.IcosahedronGeometry(radius, 2);
  displaceRockGeometry(geom, 0.34, seedFreq);
  const pos = geom.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = Math.max(0, Math.min(1, (y + radius) / (radius * 2)));
    const shade = 0.45 + 0.55 * t;
    colors[i * 3] = (darkRgb[0] + (lightRgb[0] - darkRgb[0]) * t) * shade;
    colors[i * 3 + 1] = (darkRgb[1] + (lightRgb[1] - darkRgb[1]) * t) * shade;
    colors[i * 3 + 2] = (darkRgb[2] + (lightRgb[2] - darkRgb[2]) * t) * shade;
  }
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geom;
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

  const groupRefs = useRef<Array<THREE.Group | null>>([]);
  const leftWingRefs = useRef<Array<THREE.Mesh | null>>([]);
  const rightWingRefs = useRef<Array<THREE.Mesh | null>>([]);

  const gullMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#eef2f5',
        roughness: 0.72,
        metalness: 0.02
      }),
    []
  );
  const wingTipMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#343b42',
        roughness: 0.78
      }),
    []
  );

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    for (let i = 0; i < orbits.length; i++) {
      const o = orbits[i];
      const g = groupRefs.current[i];
      if (!g) continue;

      const angle = t * o.speed + o.phase;
      const x = o.centerX + Math.cos(angle) * o.radiusX;
      const z = o.centerZ + Math.sin(angle) * o.radiusZ;
      const y = o.altitude + Math.sin(angle * 2.0 + o.phase) * 1.4;

      const vx = -Math.sin(angle) * o.radiusX * o.speed;
      const vz = Math.cos(angle) * o.radiusZ * o.speed;
      const heading = Math.atan2(vx, vz);

      g.position.set(x, y, z);
      g.rotation.set(0, heading, -0.22);

      // Periodic glide + gentle wingbeat cycle
      const glideGate = Math.max(0, Math.sin(t * 0.55 + o.phase));
      const flap = Math.sin(t * o.flapSpeed + o.phase) * 0.42 * (0.25 + 0.75 * glideGate);
      const lw = leftWingRefs.current[i];
      const rw = rightWingRefs.current[i];
      if (lw) lw.rotation.z = flap;
      if (rw) rw.rotation.z = -flap;
    }
  });

  return (
    <group name="atlantic-seagulls">
      {orbits.map((o, i) => (
        <group
          key={`gull-${i}`}
          ref={(el) => {
            groupRefs.current[i] = el;
          }}
          scale={o.scale}
        >
          {/* Body */}
          <mesh material={gullMat}>
            <capsuleGeometry args={[0.08, 0.36, 4, 6]} />
          </mesh>
          {/* Left Wing */}
          <mesh
            ref={(el) => {
              leftWingRefs.current[i] = el;
            }}
            position={[-0.36, 0.02, 0]}
            material={i % 2 === 0 ? gullMat : wingTipMat}
          >
            <boxGeometry args={[0.72, 0.03, 0.18]} />
          </mesh>
          {/* Right Wing */}
          <mesh
            ref={(el) => {
              rightWingRefs.current[i] = el;
            }}
            position={[0.36, 0.02, 0]}
            material={i % 2 === 0 ? gullMat : wingTipMat}
          >
            <boxGeometry args={[0.72, 0.03, 0.18]} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

export function Foliage() {
  const grassRef = useRef<THREE.InstancedMesh>(null);
  const gorseBushRef = useRef<THREE.InstancedMesh>(null);
  const gorseBloomRef = useRef<THREE.InstancedMesh>(null);
  const heatherRef = useRef<THREE.InstancedMesh>(null);
  const boulderRef = useRef<THREE.InstancedMesh>(null);
  const menhirRef = useRef<THREE.InstancedMesh>(null);
  const treeTrunkRef = useRef<THREE.InstancedMesh>(null);
  const treeCanopyLowRef = useRef<THREE.InstancedMesh>(null);
  const treeCanopyTopRef = useRef<THREE.InstancedMesh>(null);

  const grassUniformsRef = useRef<{ uTime: { value: number }; uWindStrength: { value: number } }>({
    uTime: { value: 0 },
    uWindStrength: { value: 0.25 }
  });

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

    // 3,200 wind-animated coastal grass & reed tufts blanketing the moorland
    for (let i = 0; i < 6500 && grass.length < 3200; i++) {
      const onIsle = i % 18 === 0;
      const x = onIsle ? -48 + rng() * 26 : -105 + rng() * 205;
      const z = onIsle ? 124 + rng() * 24 : -90 + rng() * 118;
      if (Math.hypot(x - POI_COORDS.chapel.x, z - POI_COORDS.chapel.z) < 7.5) continue;
      if (Math.hypot(x - POI_COORDS.dock.x, z - POI_COORDS.dock.z) < 10.5) continue;
      const h = getTerrainHeight(x, z);
      if (h < 1.2 || h > 14.2) continue;
      const surf = getSurfaceMaterial(x, z);
      if (surf !== 'grass') continue;

      const scale = 0.72 + rng() * 0.95;
      grass.push({
        x,
        y: h - 0.04,
        z,
        rotX: 0,
        rotY: rng() * Math.PI * 2,
        rotZ: 0,
        sx: scale * (0.85 + rng() * 0.45),
        sy: scale * (0.75 + rng() * 0.65),
        sz: scale * (0.85 + rng() * 0.45)
      });
    }

    // Coastal gorse bushes (ajoncs)
    for (let i = 0; i < 1900 && gorse.length < 260; i++) {
      const x = -110 + rng() * 220;
      const z = -95 + rng() * 125;
      if (!isClearOfLandmarks(x, z)) continue;
      const h = getTerrainHeight(x, z);
      if (h < 1.5 || h > 13.5) continue;
      const surf = getSurfaceMaterial(x, z);
      if (surf !== 'grass') continue;

      const scale = 0.62 + rng() * 0.82;
      gorse.push({
        x,
        y: h + 0.18 * scale,
        z,
        rotX: (rng() - 0.5) * 0.14,
        rotY: rng() * Math.PI * 2,
        rotZ: (rng() - 0.5) * 0.14,
        sx: scale * (0.95 + rng() * 0.35),
        sy: scale * (0.68 + rng() * 0.32),
        sz: scale * (0.95 + rng() * 0.35)
      });
    }

    // Low heather cushions (bruyère)
    for (let i = 0; i < 2000 && heather.length < 340; i++) {
      const x = -110 + rng() * 220;
      const z = -95 + rng() * 130;
      if (!isClearOfLandmarks(x, z)) continue;
      const h = getTerrainHeight(x, z);
      if (h < 1.4 || h > 14.0) continue;
      const surf = getSurfaceMaterial(x, z);
      if (surf !== 'grass') continue;

      const scale = 0.52 + rng() * 0.68;
      heather.push({
        x,
        y: h + 0.08 * scale,
        z,
        rotX: (rng() - 0.5) * 0.12,
        rotY: rng() * Math.PI * 2,
        rotZ: (rng() - 0.5) * 0.12,
        sx: scale * 1.25,
        sy: scale * 0.48,
        sz: scale * 1.25
      });
    }

    // Windswept Breton coastal pines / gnarled hawthorns along upper ridges
    for (let i = 0; i < 500 && trees.length < 22; i++) {
      const x = -98 + rng() * 190;
      const z = -92 + rng() * 78;
      if (!isClearOfLandmarks(x, z)) continue;
      if (Math.hypot(x - PLAYER_SPAWN_XZ.x, z - PLAYER_SPAWN_XZ.z) < 11.0) continue;
      const h = getTerrainHeight(x, z);
      if (h < 4.0 || h > 13.5) continue;
      const surf = getSurfaceMaterial(x, z);
      if (surf !== 'grass') continue;

      // Ensure trees don't crowd each other
      if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 9.5)) continue;

      const scale = 0.85 + rng() * 0.55;
      trees.push({
        x,
        y: h - 0.15,
        z,
        rotX: 0.08 + rng() * 0.07, // windswept lean inland
        rotY: rng() * Math.PI * 2,
        rotZ: (rng() - 0.5) * 0.08,
        sx: scale,
        sy: scale,
        sz: scale
      });
    }

    // Coastal granite boulders on rocky shores, headlands & Isle of the Bell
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
        y: h + scale * 0.22,
        z,
        rotX: rng() * Math.PI,
        rotY: rng() * Math.PI * 2,
        rotZ: rng() * Math.PI,
        sx: scale * (0.9 + rng() * 0.5),
        sy: scale * (0.62 + rng() * 0.42),
        sz: scale * (0.9 + rng() * 0.5)
      });
    }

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
        y: my + 1.65 * m.hScale,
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

  const geometriesAndMaterials = useMemo(() => {
    const grassGeo = createGrassTuftGeometry();
    const grassMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      roughness: 0.86,
      metalness: 0.02,
      side: THREE.DoubleSide
    });

    grassMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = grassUniformsRef.current.uTime;
      shader.uniforms.uWindStrength = grassUniformsRef.current.uWindStrength;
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
           float bladeHeightMask = clamp(position.y * 1.4, 0.0, 1.0);
           vec4 instWorld = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
           float gust = sin(uTime * 2.1 + instWorld.x * 0.28 + instWorld.z * 0.22)
                      + 0.45 * sin(uTime * 4.3 + instWorld.x * 0.65 - instWorld.z * 0.48);
           transformed.x += gust * uWindStrength * bladeHeightMask * bladeHeightMask;
           transformed.z += gust * 0.6 * uWindStrength * bladeHeightMask * bladeHeightMask;`
        );
    };
    grassMat.customProgramCacheKey = () => 'breton-wind-grass-v1';

    const bushGeo = createOrganicShrubGeometry(0.64, 3.8, [0.18, 0.25, 0.12], [0.34, 0.42, 0.2]);
    const bushMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.02
    });

    const bloomGeo = createOrganicShrubGeometry(0.36, 5.2, [0.58, 0.46, 0.1], [0.92, 0.76, 0.18]);
    bloomGeo.translate(0.06, 0.28, 0.04);
    const bloomMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      roughness: 0.82,
      metalness: 0.02
    });

    const heatherGeo = createOrganicShrubGeometry(0.5, 4.4, [0.28, 0.2, 0.28], [0.56, 0.36, 0.54]);
    const heatherMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.02
    });

    const boulderGeo = displaceRockGeometry(new THREE.IcosahedronGeometry(0.88, 2), 0.28, 2.7);
    const cliffMat = AssetManager.createCliffRockMaterial({
      repeat: [1, 1],
      tint: '#b8bfbc',
      cacheKey: 'boulder-cliff-pbr'
    });

    const menhirGeo = displaceRockGeometry(new THREE.CylinderGeometry(0.42, 0.74, 3.8, 9, 5), 0.16, 1.9);
    const menhirMat = AssetManager.createCliffRockMaterial({
      repeat: [1, 2],
      tint: '#a7ada8',
      cacheKey: 'menhir-cliff-pbr'
    });

    // Windswept Breton pine trunk & layered canopies
    const trunkGeo = new THREE.CylinderGeometry(0.14, 0.26, 3.6, 8, 3);
    trunkGeo.translate(0, 1.8, 0);
    const trunkMat = AssetManager.createWeatheredWoodMaterial({
      repeat: [1, 2],
      tint: '#7d6958',
      cacheKey: 'pine-bark-pbr'
    });

    const canopyLowGeo = createOrganicShrubGeometry(1.75, 2.2, [0.12, 0.2, 0.14], [0.26, 0.37, 0.24]);
    canopyLowGeo.scale(1.25, 0.62, 1.05);
    canopyLowGeo.translate(0.35, 3.35, 0.18);

    const canopyTopGeo = createOrganicShrubGeometry(1.25, 2.8, [0.14, 0.22, 0.16], [0.3, 0.42, 0.27]);
    canopyTopGeo.scale(1.18, 0.58, 0.98);
    canopyTopGeo.translate(0.65, 4.35, 0.32);

    const canopyMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.02
    });

    return {
      grassGeo,
      grassMat,
      bushGeo,
      bushMat,
      bloomGeo,
      bloomMat,
      heatherGeo,
      heatherMat,
      boulderGeo,
      cliffMat,
      menhirGeo,
      menhirMat,
      trunkGeo,
      trunkMat,
      canopyLowGeo,
      canopyTopGeo,
      canopyMat
    };
  }, []);

  useEffect(() => {
    populateInstancedMesh(grassRef.current, grassEntries, (i, _e, out) => {
      const mod = (i * 2654435761) >>> 0;
      const t = (mod % 1000) / 1000;
      if (t < 0.55) {
        out.setRGB(0.42 + t * 0.16, 0.52 + t * 0.14, 0.28 + t * 0.08);
      } else if (t < 0.85) {
        // Dry golden Breton moorland grass
        out.setRGB(0.62 + (t - 0.55) * 0.3, 0.58 + (t - 0.55) * 0.2, 0.31);
      } else {
        // Dark coastal rush
        out.setRGB(0.32, 0.42, 0.26);
      }
    });
    populateInstancedMesh(gorseBushRef.current, gorseEntries);
    populateInstancedMesh(gorseBloomRef.current, gorseEntries);
    populateInstancedMesh(heatherRef.current, heatherEntries);
    populateInstancedMesh(boulderRef.current, boulderEntries);
    populateInstancedMesh(menhirRef.current, menhirEntries);
    populateInstancedMesh(treeTrunkRef.current, treeEntries);
    populateInstancedMesh(treeCanopyLowRef.current, treeEntries);
    populateInstancedMesh(treeCanopyTopRef.current, treeEntries);
  }, [grassEntries, gorseEntries, heatherEntries, boulderEntries, menhirEntries, treeEntries]);

  useFrame((state) => {
    const { wind, weather } = useGameStore.getState().worldState;
    grassUniformsRef.current.uTime.value = state.clock.elapsedTime;
    const weatherMult = weather === 'squall' ? 1.65 : weather === 'drizzle' ? 1.15 : 1.0;
    grassUniformsRef.current.uWindStrength.value =
      Math.min(0.45, (0.08 + wind.speedKnots * 0.011) * weatherMult);
  });

  const largeBoulders = useMemo(
    () => boulderEntries.filter((b) => b.sx > 1.25),
    [boulderEntries]
  );

  return (
    <group name="coastal-foliage">
      {/* 3,200 wind-animated coastal grass & reed tufts */}
      <instancedMesh
        ref={grassRef}
        args={[
          geometriesAndMaterials.grassGeo,
          geometriesAndMaterials.grassMat,
          grassEntries.length
        ]}
        receiveShadow
      />

      <instancedMesh
        ref={gorseBushRef}
        args={[
          geometriesAndMaterials.bushGeo,
          geometriesAndMaterials.bushMat,
          gorseEntries.length
        ]}
        castShadow
        receiveShadow
      />
      <instancedMesh
        ref={gorseBloomRef}
        args={[
          geometriesAndMaterials.bloomGeo,
          geometriesAndMaterials.bloomMat,
          gorseEntries.length
        ]}
        castShadow
      />
      <instancedMesh
        ref={heatherRef}
        args={[
          geometriesAndMaterials.heatherGeo,
          geometriesAndMaterials.heatherMat,
          heatherEntries.length
        ]}
        receiveShadow
      />
      <instancedMesh
        ref={boulderRef}
        args={[
          geometriesAndMaterials.boulderGeo,
          geometriesAndMaterials.cliffMat,
          boulderEntries.length
        ]}
        castShadow
        receiveShadow
      />
      <instancedMesh
        ref={menhirRef}
        args={[
          geometriesAndMaterials.menhirGeo,
          geometriesAndMaterials.menhirMat,
          menhirEntries.length
        ]}
        castShadow
        receiveShadow
      />

      {/* Windswept Breton pines */}
      <instancedMesh
        ref={treeTrunkRef}
        args={[
          geometriesAndMaterials.trunkGeo,
          geometriesAndMaterials.trunkMat,
          treeEntries.length
        ]}
        castShadow
        receiveShadow
      />
      <instancedMesh
        ref={treeCanopyLowRef}
        args={[
          geometriesAndMaterials.canopyLowGeo,
          geometriesAndMaterials.canopyMat,
          treeEntries.length
        ]}
        castShadow
        receiveShadow
      />
      <instancedMesh
        ref={treeCanopyTopRef}
        args={[
          geometriesAndMaterials.canopyTopGeo,
          geometriesAndMaterials.canopyMat,
          treeEntries.length
        ]}
        castShadow
        receiveShadow
      />

      {/* Circling Atlantic seagulls */}
      <CirclingSeagulls />

      {/* Fixed Rapier colliders for megalith menhirs */}
      <RigidBody type="fixed" colliders={false} name="menhir-colliders">
        {menhirEntries.map((m, idx) => (
          <CuboidCollider
            key={`menhir-col-${idx}`}
            position={[m.x, m.y, m.z]}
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
