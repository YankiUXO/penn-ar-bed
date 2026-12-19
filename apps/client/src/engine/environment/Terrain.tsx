import { useMemo } from 'react';
import * as THREE from 'three';
import { RigidBody } from '@react-three/rapier';
import { getSurfaceMaterial, getTerrainHeight } from '@penn-ar-bed/shared';
import { AssetManager } from '../assets/AssetManager';

const TERRAIN_WIDTH = 260;
const TERRAIN_DEPTH = 300;
const TERRAIN_CENTER_Z = 40; // covers x: -130..130, z: -110..190
const SEGMENTS_X = 210;
const SEGMENTS_Z = 230;

// Brighter, natural sRGB tint factors so they multiply cleanly with real Poly Haven PBR albedo
const COLOR_GRASS = new THREE.Color('#8e9c74');
const COLOR_GRASS_DRY = new THREE.Color('#a49b6d');
const COLOR_HEATHER = new THREE.Color('#8a7182');
const COLOR_STONE = new THREE.Color('#9ea4a6');
const COLOR_CLIFF_DARK = new THREE.Color('#6f7578');
const COLOR_SAND_DRY = new THREE.Color('#d9c7a6');
const COLOR_SAND_WET = new THREE.Color('#9a896e');
const COLOR_MUD = new THREE.Color('#7a6855');
const COLOR_WOOD = new THREE.Color('#8b745d');
const COLOR_SEABED = new THREE.Color('#3b4e4a');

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
        if (slope > 0.35) {
          tmpColor.lerp(COLOR_CLIFF_DARK, Math.min(1, (slope - 0.35) / 0.45));
        }
        const lichenFactor = Math.max(0, Math.sin(x * 0.17) * Math.cos(z * 0.19)) * 0.12;
        tmpColor.offsetHSL(0.04, 0.04, lichenFactor - 0.03);
      } else if (surface === 'sand') {
        const wetT = Math.max(0, Math.min(1, (h + 0.4) / 1.4));
        tmpColor.copy(COLOR_SAND_WET).lerp(COLOR_SAND_DRY, wetT);
      } else if (surface === 'mud') {
        tmpColor.copy(COLOR_MUD);
        const puddle = 0.5 + 0.5 * Math.sin(x * 0.45) * Math.cos(z * 0.41);
        tmpColor.multiplyScalar(0.86 + puddle * 0.18);
      } else if (surface === 'wood') {
        tmpColor.copy(COLOR_WOOD);
      } else {
        // Coastal Breton moorland: olive grass, dry golden patches, purple heather & granite cliffs
        const dryPatch = 0.5 + 0.5 * Math.sin(x * 0.055 - 0.8) * Math.cos(z * 0.062 + 0.4);
        const heatherWave = 0.5 + 0.5 * Math.sin(x * 0.09 + 1.1) * Math.cos(z * 0.08 - 0.7);
        tmpColor.copy(COLOR_GRASS).lerp(COLOR_GRASS_DRY, dryPatch * 0.42);
        tmpColor.lerp(COLOR_HEATHER, heatherWave * 0.24);
        if (slope > 0.2) {
          const rockBlend = Math.min(1, (slope - 0.2) / 0.26);
          tmpColor.lerp(COLOR_CLIFF_DARK, rockBlend * 0.92);
        }
      }

      // Organic macro & micro luminance variation
      const macro = 0.92 + 0.08 * Math.sin(x * 0.06 + z * 0.05);
      const micro = 0.94 + 0.06 * Math.sin(x * 0.35 + z * 0.29);
      colors[i * 3] = tmpColor.r * macro * micro;
      colors[i * 3 + 1] = tmpColor.g * macro * micro;
      colors[i * 3 + 2] = tmpColor.b * macro * micro;
    }

    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geom.computeVertexNormals();

    const mat = AssetManager.createMoorGrassMaterial({
      repeat: [36, 42],
      vertexColors: true,
      cacheKey: 'terrain-pbr-v2'
    });

    return { geometry: geom, material: mat };
  }, []);

  return (
    <RigidBody type="fixed" colliders="trimesh" name="terrain-body">
      <mesh geometry={geometry} material={material} receiveShadow castShadow />
    </RigidBody>
  );
}
