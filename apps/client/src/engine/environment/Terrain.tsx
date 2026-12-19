import { useMemo } from 'react';
import * as THREE from 'three';
import { RigidBody } from '@react-three/rapier';
import { getSurfaceMaterial, getTerrainHeight } from '@penn-ar-bed/shared';
import { AssetManager } from '../assets/AssetManager';

const TERRAIN_WIDTH = 260;
const TERRAIN_DEPTH = 300;
const TERRAIN_CENTER_Z = 40; // covers x: -130..130, z: -110..190
const SEGMENTS_X = 200;
const SEGMENTS_Z = 220;

const COLOR_GRASS = new THREE.Color('#4d5c36');
const COLOR_HEATHER = new THREE.Color('#5d4b58');
const COLOR_STONE = new THREE.Color('#6c7072');
const COLOR_SAND_DRY = new THREE.Color('#a79370');
const COLOR_SAND_WET = new THREE.Color('#77684f');
const COLOR_MUD = new THREE.Color('#4e4134');
const COLOR_WOOD = new THREE.Color('#5a4737');
const COLOR_SEABED = new THREE.Color('#273633');

export function Terrain() {
  const { geometry, material } = useMemo(() => {
    const geom = new THREE.PlaneGeometry(TERRAIN_WIDTH, TERRAIN_DEPTH, SEGMENTS_X, SEGMENTS_Z);
    geom.rotateX(-Math.PI / 2);
    geom.translate(0, 0, TERRAIN_CENTER_Z);

    const pos = geom.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const tmpColor = new THREE.Color();
    const eps = 0.7;

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const h = getTerrainHeight(x, z);
      pos.setY(i, h);

      const dhdx = (getTerrainHeight(x + eps, z) - getTerrainHeight(x - eps, z)) / (2 * eps);
      const dhdz = (getTerrainHeight(x, z + eps) - getTerrainHeight(x, z - eps)) / (2 * eps);
      const slope = Math.hypot(dhdx, dhdz);

      const surface = getSurfaceMaterial(x, z);

      if (h < -0.5) {
        const depthT = Math.min(1, (-h - 0.5) / 5.0);
        tmpColor.copy(COLOR_SAND_WET).lerp(COLOR_SEABED, depthT);
      } else if (surface === 'stone') {
        tmpColor.copy(COLOR_STONE);
        const lichenFactor = Math.max(0, Math.sin(x * 0.17) * Math.cos(z * 0.19)) * 0.15;
        tmpColor.offsetHSL(0.04, 0.04, lichenFactor - 0.03);
      } else if (surface === 'sand') {
        const wetT = Math.max(0, Math.min(1, (h + 0.4) / 1.4));
        tmpColor.copy(COLOR_SAND_WET).lerp(COLOR_SAND_DRY, wetT);
      } else if (surface === 'mud') {
        tmpColor.copy(COLOR_MUD);
      } else if (surface === 'wood') {
        tmpColor.copy(COLOR_WOOD);
      } else {
        // Moorland grass with subtle heather patches & rocky slope blending
        const heatherWave = 0.5 + 0.5 * Math.sin(x * 0.09 + 1.1) * Math.cos(z * 0.08 - 0.7);
        tmpColor.copy(COLOR_GRASS).lerp(COLOR_HEATHER, heatherWave * 0.28);
        if (slope > 0.22) {
          const rockBlend = Math.min(1, (slope - 0.22) / 0.24);
          tmpColor.lerp(COLOR_STONE, rockBlend);
        }
      }

      // Micro variation so large flats never look uniform
      const micro = 0.94 + 0.06 * Math.sin(x * 0.35 + z * 0.29);
      colors[i * 3] = tmpColor.r * micro;
      colors[i * 3 + 1] = tmpColor.g * micro;
      colors[i * 3 + 2] = tmpColor.b * micro;
    }

    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geom.computeVertexNormals();

    const mat = AssetManager.createMoorGrassMaterial({
      repeat: [24, 26],
      vertexColors: true,
      cacheKey: 'terrain-pbr-v1'
    });

    return { geometry: geom, material: mat };
  }, []);

  return (
    <RigidBody type="fixed" colliders="trimesh" name="terrain-body">
      <mesh geometry={geometry} material={material} receiveShadow castShadow />
    </RigidBody>
  );
}
