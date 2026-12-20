import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { HeightfieldCollider, RigidBody } from '@react-three/rapier';
import { getSurfaceMaterial, getTerrainHeight } from '@penn-ar-bed/shared';
import { AssetManager } from '../assets/AssetManager';

const TERRAIN_WIDTH = 260;
const TERRAIN_DEPTH = 300;
const TERRAIN_CENTER_Z = 40; // covers x: -130..130, z: -110..190
const SEGMENTS_X = 210;
const SEGMENTS_Z = 230;
const SPLAT_SIZE = 512;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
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

function createTerrainSplatMap(): THREE.DataTexture {
  const data = new Uint8Array(SPLAT_SIZE * SPLAT_SIZE * 4);
  const eps = 0.65;
  const minX = -TERRAIN_WIDTH / 2;
  const minZ = TERRAIN_CENTER_Z - TERRAIN_DEPTH / 2;

  for (let iz = 0; iz < SPLAT_SIZE; iz++) {
    const vz = (iz + 0.5) / SPLAT_SIZE;
    const z = minZ + vz * TERRAIN_DEPTH;
    for (let ix = 0; ix < SPLAT_SIZE; ix++) {
      const vx = (ix + 0.5) / SPLAT_SIZE;
      const x = minX + vx * TERRAIN_WIDTH;

      const h = getTerrainHeight(x, z);
      const dhdx = (getTerrainHeight(x + eps, z) - getTerrainHeight(x - eps, z)) / (2 * eps);
      const dhdz = (getTerrainHeight(x, z + eps) - getTerrainHeight(x, z - eps)) / (2 * eps);
      const slope = Math.hypot(dhdx, dhdz);
      const surface = getSurfaceMaterial(x, z);

      // Base moorland grass weight (R)
      let wGrass = 1.0;

      // Humid mud/peat tracks (G): harbor track (-10,-24)->(0,-4.5) & cove track (34,-22)->(53,-18)
      const dHarbor = distancePointToSegment2D(x, z, -10, -24, 0, -4.5);
      const dCove = distancePointToSegment2D(x, z, 34, -22, 53, -18);
      const harborTrackW = h > 0.7 ? 1.0 - smoothstep(2.2, 4.4, dHarbor) : 0.0;
      const coveTrackW = h > 0.9 ? 1.0 - smoothstep(2.0, 4.1, dCove) : 0.0;
      let wMud = Math.max(harborTrackW, coveTrackW);
      if (surface === 'mud') {
        wMud = Math.max(wMud, 0.92);
      }

      // Coastal sand & shingle (B): smooth tidal band h in [-0.8, 1.8] and seabed
      const shoreEnter = smoothstep(-1.8, -0.35, h);
      const shoreExit = 1.0 - smoothstep(0.95, 1.95, h);
      let wSand = shoreEnter * shoreExit;
      if (h < -0.35) {
        wSand = Math.max(wSand, smoothstep(-0.35, -1.6, h) * 0.95);
      }
      if (surface === 'sand') {
        wSand = Math.max(wSand, 0.85);
      }

      // Granite & cliff rock (A): steep slopes (>0.24..0.48), chapel plaza (dist < 9.5), high headland (h > 9.8)
      const slopeRock = smoothstep(0.24, 0.48, slope);
      const chapelDist = Math.hypot(x + 55, z + 45);
      const chapelPlaza = 1.0 - smoothstep(7.5, 10.5, chapelDist);
      const highHeadland = smoothstep(9.2, 10.8, h);
      let wCliff = Math.max(slopeRock, chapelPlaza, highHeadland);
      if (surface === 'stone') {
        wCliff = Math.max(wCliff, 0.92);
      }

      // Priority masking so rock & mud suppress underlying grass cleanly
      wSand *= 1.0 - wCliff * 0.85;
      wMud *= 1.0 - wCliff * 0.8;
      wGrass = Math.max(0.0, wGrass - Math.max(wMud * 0.95, wSand * 0.95, wCliff));

      const sum = wGrass + wMud + wSand + wCliff;
      const inv = sum > 1e-5 ? 1.0 / sum : 1.0;

      const idx = (iz * SPLAT_SIZE + ix) * 4;
      data[idx] = Math.round(wGrass * inv * 255);
      data[idx + 1] = Math.round(wMud * inv * 255);
      data[idx + 2] = Math.round(wSand * inv * 255);
      data[idx + 3] = Math.round(wCliff * inv * 255);
    }
  }

  const tex = new THREE.DataTexture(data, SPLAT_SIZE, SPLAT_SIZE, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

export function Terrain() {
  const { geometry, material, splatMap } = useMemo(() => {
    const geom = new THREE.PlaneGeometry(TERRAIN_WIDTH, TERRAIN_DEPTH, SEGMENTS_X, SEGMENTS_Z);
    geom.rotateX(-Math.PI / 2);
    geom.translate(0, 0, TERRAIN_CENTER_Z);

    const pos = geom.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, getTerrainHeight(x, z));
    }
    geom.computeVertexNormals();

    const splat = createTerrainSplatMap();

    const grass = AssetManager.loadPbrSet('aerial_grass_rock', 1, 1);
    const mud = AssetManager.loadPbrSet('brown_mud_02', 1, 1);
    const sand = AssetManager.loadPbrSet('coast_sand_01', 1, 1);
    const cliff = AssetManager.loadPbrSet('cliff_side', 1, 1);

    for (const set of [grass, mud, sand, cliff]) {
      set.map.colorSpace = THREE.SRGBColorSpace;
      set.normalMap.colorSpace = THREE.NoColorSpace;
      set.roughnessMap.colorSpace = THREE.NoColorSpace;
      set.map.wrapS = THREE.RepeatWrapping;
      set.map.wrapT = THREE.RepeatWrapping;
      set.normalMap.wrapS = THREE.RepeatWrapping;
      set.normalMap.wrapT = THREE.RepeatWrapping;
      set.roughnessMap.wrapS = THREE.RepeatWrapping;
      set.roughnessMap.wrapT = THREE.RepeatWrapping;
    }

    // Keep map, normalMap, roughnessMap as null so total WebGL2 samplers stay <= 15 (13 custom + 2 engine)
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#ffffff'),
      map: null,
      normalMap: null,
      roughnessMap: null,
      vertexColors: false,
      roughness: 0.92,
      metalness: 0.0,
      envMapIntensity: 0.58
    });

    mat.customProgramCacheKey = () => 'breton-terrain-splatmap-triplanar-v1';

    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uSplatMap = { value: splat };
      shader.uniforms.uGrassDiff = { value: grass.map };
      shader.uniforms.uGrassNor = { value: grass.normalMap };
      shader.uniforms.uGrassRough = { value: grass.roughnessMap };
      shader.uniforms.uMudDiff = { value: mud.map };
      shader.uniforms.uMudNor = { value: mud.normalMap };
      shader.uniforms.uMudRough = { value: mud.roughnessMap };
      shader.uniforms.uSandDiff = { value: sand.map };
      shader.uniforms.uSandNor = { value: sand.normalMap };
      shader.uniforms.uSandRough = { value: sand.roughnessMap };
      shader.uniforms.uCliffDiff = { value: cliff.map };
      shader.uniforms.uCliffNor = { value: cliff.normalMap };
      shader.uniforms.uCliffRough = { value: cliff.roughnessMap };

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          varying vec3 vTerrainWorldPos;
          varying vec3 vTerrainWorldNormal;
          `
        )
        .replace(
          '#include <project_vertex>',
          /* glsl */ `
          #include <project_vertex>
          vTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
          vTerrainWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
          `
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          uniform sampler2D uSplatMap;
          uniform sampler2D uGrassDiff;
          uniform sampler2D uGrassNor;
          uniform sampler2D uGrassRough;
          uniform sampler2D uMudDiff;
          uniform sampler2D uMudNor;
          uniform sampler2D uMudRough;
          uniform sampler2D uSandDiff;
          uniform sampler2D uSandNor;
          uniform sampler2D uSandRough;
          uniform sampler2D uCliffDiff;
          uniform sampler2D uCliffNor;
          uniform sampler2D uCliffRough;

          varying vec3 vTerrainWorldPos;
          varying vec3 vTerrainWorldNormal;

          vec2 terrainRot37(vec2 p) {
            const float c = 0.79863551;
            const float s = 0.60181502;
            return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
          }

          void sampleTerrainLayerXZ(
            sampler2D diffMap,
            sampler2D norMap,
            sampler2D roughMap,
            vec2 worldXZ,
            float microScale,
            float macroScale,
            float normalStrength,
            vec3 baseWorldN,
            out vec3 outDiff,
            out float outRough,
            out vec3 outWorldN
          ) {
            vec2 uvMicro = worldXZ * microScale;
            vec2 uvMacro = terrainRot37(worldXZ) * macroScale;

            outDiff = mix(
              texture2D(diffMap, uvMicro).rgb,
              texture2D(diffMap, uvMacro).rgb,
              0.36
            );

            outRough = mix(
              texture2D(roughMap, uvMicro).g,
              texture2D(roughMap, uvMacro).g,
              0.36
            );

            vec3 nMicro = texture2D(norMap, uvMicro).xyz * 2.0 - 1.0;
            vec3 nMacro = texture2D(norMap, uvMacro).xyz * 2.0 - 1.0;
            vec2 nXY = mix(nMicro.xy, nMacro.xy, 0.36) * normalStrength;
            outWorldN = normalize(baseWorldN + vec3(nXY.x, 0.0, -nXY.y));
          }

          void sampleTriplanarCliff(
            vec3 worldPos,
            vec3 baseWorldN,
            out vec3 outDiff,
            out float outRough,
            out vec3 outWorldN
          ) {
            vec3 triW = pow(abs(baseWorldN), vec3(4.0));
            triW /= max(dot(triW, vec3(1.0)), 1e-4);

            vec2 uvZY = worldPos.zy * 0.16;
            vec2 uvXZMicro = worldPos.xz * 0.24;
            vec2 uvXZMacro = terrainRot37(worldPos.xz) * 0.056;
            vec2 uvXY = worldPos.xy * 0.16;

            vec3 diffZY = texture2D(uCliffDiff, uvZY).rgb;
            vec3 diffXZ = mix(
              texture2D(uCliffDiff, uvXZMicro).rgb,
              texture2D(uCliffDiff, uvXZMacro).rgb,
              0.36
            );
            vec3 diffXY = texture2D(uCliffDiff, uvXY).rgb;
            outDiff = diffZY * triW.x + diffXZ * triW.y + diffXY * triW.z;

            float roughZY = texture2D(uCliffRough, uvZY).g;
            float roughXZ = mix(
              texture2D(uCliffRough, uvXZMicro).g,
              texture2D(uCliffRough, uvXZMacro).g,
              0.36
            );
            float roughXY = texture2D(uCliffRough, uvXY).g;
            outRough = roughZY * triW.x + roughXZ * triW.y + roughXY * triW.z;

            vec3 nZY = (texture2D(uCliffNor, uvZY).xyz * 2.0 - 1.0);
            vec3 nXZ = mix(
              texture2D(uCliffNor, uvXZMicro).xyz * 2.0 - 1.0,
              texture2D(uCliffNor, uvXZMacro).xyz * 2.0 - 1.0,
              0.36
            );
            vec3 nXY = (texture2D(uCliffNor, uvXY).xyz * 2.0 - 1.0);

            float cliffNormStrength = 1.2;
            vec3 tnX = vec3(baseWorldN.x, baseWorldN.y + nZY.y * cliffNormStrength, baseWorldN.z + nZY.x * cliffNormStrength);
            vec3 tnY = vec3(baseWorldN.x + nXZ.x * cliffNormStrength, baseWorldN.y, baseWorldN.z - nXZ.y * cliffNormStrength);
            vec3 tnZ = vec3(baseWorldN.x + nXY.x * cliffNormStrength, baseWorldN.y + nXY.y * cliffNormStrength, baseWorldN.z);
            outWorldN = normalize(tnX * triW.x + tnY * triW.y + tnZ * triW.z);
          }
          `
        )
        .replace(
          '#include <map_fragment>',
          /* glsl */ `
          #include <map_fragment>
          vec3 terrainBaseN = normalize(vTerrainWorldNormal);
          vec2 splatUv = clamp(
            vec2(
              (vTerrainWorldPos.x + 130.0) / 260.0,
              (vTerrainWorldPos.z + 110.0) / 300.0
            ),
            0.001,
            0.999
          );
          vec4 splatW = texture2D(uSplatMap, splatUv);

          // Per-fragment slope boost so sharp cliff edges between vertices never stretch grass
          float fragCliffBoost = 1.0 - smoothstep(0.68, 0.90, clamp(terrainBaseN.y, 0.0, 1.0));
          splatW.a = max(splatW.a, fragCliffBoost * 0.96);
          splatW.rgb *= (1.0 - fragCliffBoost * 0.78);
          splatW /= max(dot(splatW, vec4(1.0)), 1e-4);

          vec3 grassDiff, mudDiff, sandDiff, cliffDiff;
          float grassRough, mudRough, sandRough, cliffRough;
          vec3 grassN, mudN, sandN, cliffN;

          sampleTerrainLayerXZ(
            uGrassDiff, uGrassNor, uGrassRough,
            vTerrainWorldPos.xz, 0.26, 0.058, 1.05, terrainBaseN,
            grassDiff, grassRough, grassN
          );
          sampleTerrainLayerXZ(
            uMudDiff, uMudNor, uMudRough,
            vTerrainWorldPos.xz, 0.28, 0.062, 1.1, terrainBaseN,
            mudDiff, mudRough, mudN
          );
          sampleTerrainLayerXZ(
            uSandDiff, uSandNor, uSandRough,
            vTerrainWorldPos.xz, 0.26, 0.058, 0.85, terrainBaseN,
            sandDiff, sandRough, sandN
          );
          sampleTriplanarCliff(
            vTerrainWorldPos, terrainBaseN,
            cliffDiff, cliffRough, cliffN
          );

          // Subtle Breton moorland tinting (olive, gorse-ochre, purple heather)
          float dryPatch = 0.5 + 0.5 * sin(vTerrainWorldPos.x * 0.055 - 0.8) * cos(vTerrainWorldPos.z * 0.062 + 0.4);
          float heatherPatch = 0.5 + 0.5 * sin(vTerrainWorldPos.x * 0.09 + 1.1) * cos(vTerrainWorldPos.z * 0.08 - 0.7);
          vec3 moorTint = mix(vec3(0.84, 0.88, 0.74), vec3(0.95, 0.88, 0.68), dryPatch * 0.42);
          moorTint = mix(moorTint, vec3(0.76, 0.67, 0.72), heatherPatch * 0.24);
          grassDiff *= moorTint;
          grassRough = clamp(mix(0.86, 0.96, grassRough), 0.84, 0.97);

          mudDiff *= vec3(0.84, 0.78, 0.70);
          mudRough = clamp(mix(0.68, 0.92, mudRough), 0.62, 0.94);

          // Wet shoreline darkening (h < 0.55) and seabed attenuation (h < -0.5)
          float wetShore = 1.0 - smoothstep(-0.25, 0.55, vTerrainWorldPos.y);
          sandDiff *= mix(vec3(0.98, 0.94, 0.86), vec3(0.62, 0.56, 0.48), wetShore);
          sandRough = mix(clamp(sandRough, 0.72, 0.92), clamp(0.38 + sandRough * 0.17, 0.38, 0.55), wetShore);

          if (vTerrainWorldPos.y < -0.5) {
            float seaDepthT = clamp((-vTerrainWorldPos.y - 0.5) / 5.0, 0.0, 1.0);
            sandDiff = mix(sandDiff, vec3(0.11, 0.18, 0.17), seaDepthT * 0.82);
            cliffDiff = mix(cliffDiff, vec3(0.12, 0.16, 0.17), seaDepthT * 0.78);
          }

          cliffDiff *= vec3(0.86, 0.88, 0.89);
          cliffRough = clamp(mix(0.84, 0.96, cliffRough), 0.82, 0.96);

          diffuseColor.rgb *= (
            grassDiff * splatW.r +
            mudDiff * splatW.g +
            sandDiff * splatW.b +
            cliffDiff * splatW.a
          );

          float terrainBlendedRoughness = clamp(
            grassRough * splatW.r +
            mudRough * splatW.g +
            sandRough * splatW.b +
            cliffRough * splatW.a,
            0.35,
            0.97
          );

          vec3 terrainBlendedWorldNormal = normalize(
            grassN * splatW.r +
            mudN * splatW.g +
            sandN * splatW.b +
            cliffN * splatW.a
          );
          `
        )
        .replace(
          '#include <roughnessmap_fragment>',
          /* glsl */ `
          #include <roughnessmap_fragment>
          roughnessFactor = terrainBlendedRoughness;
          `
        )
        .replace(
          '#include <normal_fragment_maps>',
          /* glsl */ `
          #include <normal_fragment_maps>
          normal = normalize(mat3(viewMatrix) * terrainBlendedWorldNormal);
          `
        );
    };

    mat.needsUpdate = true;

    return { geometry: geom, material: mat, splatMap: splat };
  }, []);

  useEffect(() => {
    return () => {
      geometry.dispose();
      material.dispose();
      splatMap.dispose();
    };
  }, [geometry, material, splatMap]);

  const heightfieldHeights = useMemo(() => {
    const heights = new Array<number>((SEGMENTS_X + 1) * (SEGMENTS_Z + 1));
    for (let ix = 0; ix <= SEGMENTS_X; ix++) {
      const x = -TERRAIN_WIDTH / 2 + (ix / SEGMENTS_X) * TERRAIN_WIDTH;
      for (let iz = 0; iz <= SEGMENTS_Z; iz++) {
        const z = TERRAIN_CENTER_Z - TERRAIN_DEPTH / 2 + (iz / SEGMENTS_Z) * TERRAIN_DEPTH;
        heights[ix * (SEGMENTS_Z + 1) + iz] = getTerrainHeight(x, z);
      }
    }
    return heights;
  }, []);

  return (
    <RigidBody type="fixed" colliders={false} name="terrain-body">
      <HeightfieldCollider
        args={[
          SEGMENTS_Z,
          SEGMENTS_X,
          heightfieldHeights,
          { x: TERRAIN_WIDTH, y: 1, z: TERRAIN_DEPTH }
        ]}
        position={[0, 0, TERRAIN_CENTER_Z]}
        friction={0.5}
        restitution={0}
      />
      <mesh geometry={geometry} material={material} receiveShadow castShadow />
    </RigidBody>
  );
}
