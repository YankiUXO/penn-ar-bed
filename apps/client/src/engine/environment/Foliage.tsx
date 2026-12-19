import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { RigidBody, CuboidCollider } from '@react-three/rapier';
import {
  LANDMARK_COORDS,
  PLAYER_SPAWN_XZ,
  POI_COORDS,
  createSeededRng,
  getSurfaceMaterial,
  getTerrainHeight
} from '@penn-ar-bed/shared';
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

function isClearOfLandmarks(x: number, z: number): boolean {
  // Keep player spawn, chapel interior, quay, and NPC spots clear
  if (Math.hypot(x - PLAYER_SPAWN_XZ.x, z - PLAYER_SPAWN_XZ.z) < 4.5) return false;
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
  entries: readonly TransformEntry[]
): void {
  if (!mesh) return;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    dummy.position.set(e.x, e.y, e.z);
    dummy.rotation.set(e.rotX, e.rotY, e.rotZ);
    dummy.scale.set(e.sx, e.sy, e.sz);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
}

export function Foliage() {
  const gorseBushRef = useRef<THREE.InstancedMesh>(null);
  const gorseBloomRef = useRef<THREE.InstancedMesh>(null);
  const heatherRef = useRef<THREE.InstancedMesh>(null);
  const boulderRef = useRef<THREE.InstancedMesh>(null);
  const menhirRef = useRef<THREE.InstancedMesh>(null);

  const { gorseEntries, heatherEntries, boulderEntries, menhirEntries } = useMemo(() => {
    const rng = createSeededRng(29150);
    const gorse: TransformEntry[] = [];
    const heather: TransformEntry[] = [];
    const boulders: TransformEntry[] = [];

    // Sample coastal moorland (x: -115..115, z: -95..30) & Isle (-50..-20, 120..150)
    for (let i = 0; i < 1800 && gorse.length < 280; i++) {
      const x = -110 + rng() * 220;
      const z = -95 + rng() * 125;
      if (!isClearOfLandmarks(x, z)) continue;
      const h = getTerrainHeight(x, z);
      if (h < 1.5 || h > 13.5) continue;
      const surf = getSurfaceMaterial(x, z);
      if (surf !== 'grass') continue;

      const scale = 0.65 + rng() * 0.85;
      gorse.push({
        x,
        y: h + 0.25 * scale,
        z,
        rotX: (rng() - 0.5) * 0.14,
        rotY: rng() * Math.PI * 2,
        rotZ: (rng() - 0.5) * 0.14,
        sx: scale * (0.9 + rng() * 0.3),
        sy: scale * (0.75 + rng() * 0.35),
        sz: scale * (0.9 + rng() * 0.3)
      });
    }

    for (let i = 0; i < 2000 && heather.length < 380; i++) {
      const x = -110 + rng() * 220;
      const z = -95 + rng() * 130;
      if (!isClearOfLandmarks(x, z)) continue;
      const h = getTerrainHeight(x, z);
      if (h < 1.4 || h > 14.0) continue;
      const surf = getSurfaceMaterial(x, z);
      if (surf !== 'grass') continue;

      const scale = 0.5 + rng() * 0.7;
      heather.push({
        x,
        y: h + 0.12 * scale,
        z,
        rotX: (rng() - 0.5) * 0.12,
        rotY: rng() * Math.PI * 2,
        rotZ: (rng() - 0.5) * 0.12,
        sx: scale * 1.15,
        sy: scale * 0.6,
        sz: scale * 1.15
      });
    }

    // Coastal granite boulders on rocky shores, headlands & Isle of the Bell
    for (let i = 0; i < 950 && boulders.length < 95; i++) {
      const onIsle = i % 7 === 0;
      const x = onIsle ? -48 + rng() * 26 : -115 + rng() * 230;
      const z = onIsle ? 122 + rng() * 26 : -85 + rng() * 110;
      if (!isClearOfLandmarks(x, z)) continue;
      const h = getTerrainHeight(x, z);
      if (h < -0.5 || h > 14.0) continue;
      const surf = getSurfaceMaterial(x, z);
      if (surf !== 'stone' && surf !== 'sand' && rng() > 0.2) continue;

      const scale = 0.55 + rng() * 1.45;
      boulders.push({
        x,
        y: h + scale * 0.28,
        z,
        rotX: rng() * Math.PI,
        rotY: rng() * Math.PI * 2,
        rotZ: rng() * Math.PI,
        sx: scale * (0.85 + rng() * 0.45),
        sy: scale * (0.65 + rng() * 0.4),
        sz: scale * (0.85 + rng() * 0.45)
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
      gorseEntries: gorse,
      heatherEntries: heather,
      boulderEntries: boulders,
      menhirEntries: menhirs
    };
  }, []);

  const geometriesAndMaterials = useMemo(() => {
    const bushGeo = new THREE.DodecahedronGeometry(0.62, 1);
    const bushMat = new THREE.MeshStandardMaterial({
      color: '#3c4d24',
      roughness: 0.9,
      metalness: 0.02
    });

    const bloomGeo = new THREE.DodecahedronGeometry(0.42, 0);
    bloomGeo.translate(0, 0.28, 0);
    const bloomMat = new THREE.MeshStandardMaterial({
      color: '#dfb024',
      roughness: 0.78,
      metalness: 0.02
    });

    const heatherGeo = new THREE.DodecahedronGeometry(0.48, 1);
    const heatherMat = new THREE.MeshStandardMaterial({
      color: '#754672',
      roughness: 0.88,
      metalness: 0.02
    });

    const boulderGeo = new THREE.DodecahedronGeometry(0.85, 1);
    const graniteMat = AssetManager.createGraniteMaterial({
      repeat: [1, 1],
      tint: '#9ca09e',
      cacheKey: 'boulder-granite'
    });

    const menhirGeo = new THREE.CylinderGeometry(0.42, 0.72, 3.6, 7, 2);
    const menhirMat = AssetManager.createGraniteMaterial({
      repeat: [1, 2],
      tint: '#8b908b',
      cacheKey: 'menhir-granite'
    });

    return {
      bushGeo,
      bushMat,
      bloomGeo,
      bloomMat,
      heatherGeo,
      heatherMat,
      boulderGeo,
      graniteMat,
      menhirGeo,
      menhirMat
    };
  }, []);

  useEffect(() => {
    populateInstancedMesh(gorseBushRef.current, gorseEntries);
    populateInstancedMesh(gorseBloomRef.current, gorseEntries);
    populateInstancedMesh(heatherRef.current, heatherEntries);
    populateInstancedMesh(boulderRef.current, boulderEntries);
    populateInstancedMesh(menhirRef.current, menhirEntries);
  }, [gorseEntries, heatherEntries, boulderEntries, menhirEntries]);

  const largeBoulders = useMemo(
    () => boulderEntries.filter((b) => b.sx > 1.25),
    [boulderEntries]
  );

  return (
    <group name="coastal-foliage">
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
          geometriesAndMaterials.graniteMat,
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
    </group>
  );
}
