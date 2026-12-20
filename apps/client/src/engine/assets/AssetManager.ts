import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

export interface AssetManifestEntry {
  type: 'mesh' | 'audio' | 'texture';
  fallback?: 'procedural' | 'none';
  material?: 'granite' | 'cliff' | 'weathered_wood' | 'moor_grass' | 'wet_sand' | 'mud';
  url?: string;
  source?: string;
  license?: string;
}

export interface AssetManifest {
  version: number;
  assets: Record<string, AssetManifestEntry>;
}

export interface InstancedMeshPart {
  name: string;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  matrix: THREE.Matrix4;
}

export type PbrTextureSetId =
  | 'granite_wall'
  | 'cliff_side'
  | 'aerial_grass_rock'
  | 'brown_planks_04'
  | 'brown_mud_02'
  | 'coast_sand_01';

export interface LoadedPbrSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

const DEFAULT_MANIFEST: AssetManifest = {
  version: 2,
  assets: {
    grass_tuft: { type: 'mesh', fallback: 'none', url: 'assets/models/grass_tuft.glb', license: 'CC0-1.0' },
    gorse_bush: { type: 'mesh', fallback: 'none', url: 'assets/models/gorse_bush.glb', license: 'CC0-1.0' },
    heather_bush: { type: 'mesh', fallback: 'none', url: 'assets/models/heather_bush.glb', license: 'CC0-1.0' },
    coastal_pine: { type: 'mesh', fallback: 'none', url: 'assets/models/coastal_pine.glb', license: 'CC0-1.0' },
    coastal_boulder: { type: 'mesh', fallback: 'none', url: 'assets/models/coastal_boulder.glb', license: 'CC0-1.0' },
    menhir_monolith: { type: 'mesh', fallback: 'none', url: 'assets/models/menhir_monolith.glb', license: 'CC0-1.0' },
    seagull: { type: 'mesh', fallback: 'none', url: 'assets/models/seagull.glb', license: 'CC0-1.0' },
    chapel_ruin_wall: { type: 'mesh', fallback: 'none', url: 'assets/models/chapel_ruin_wall.glb', license: 'CC0-1.0' },
    chapel_arch: { type: 'mesh', fallback: 'none', url: 'assets/models/chapel_arch.glb', license: 'CC0-1.0' },
    chapel_altar: { type: 'mesh', fallback: 'none', url: 'assets/models/chapel_altar.glb', license: 'CC0-1.0' },
    quay_pier: { type: 'mesh', fallback: 'none', url: 'assets/models/quay_pier.glb', license: 'CC0-1.0' },
    quay_masonry: { type: 'mesh', fallback: 'none', url: 'assets/models/quay_masonry.glb', license: 'CC0-1.0' },
    quay_bollard: { type: 'mesh', fallback: 'none', url: 'assets/models/quay_bollard.glb', license: 'CC0-1.0' },
    quay_lantern_post: { type: 'mesh', fallback: 'none', url: 'assets/models/quay_lantern_post.glb', license: 'CC0-1.0' },
    cottage_house: { type: 'mesh', fallback: 'none', url: 'assets/models/cottage_house.glb', license: 'CC0-1.0' },
    sea_stack: { type: 'mesh', fallback: 'none', url: 'assets/models/sea_stack.glb', license: 'CC0-1.0' },
    wreck_hull: { type: 'mesh', fallback: 'none', url: 'assets/models/wreck_hull.glb', license: 'CC0-1.0' },
    bell_tower: { type: 'mesh', fallback: 'none', url: 'assets/models/bell_tower.glb', license: 'CC0-1.0' },
    bronze_bell: { type: 'mesh', fallback: 'none', url: 'assets/models/bronze_bell.glb', license: 'CC0-1.0' },
    cairn_stones: { type: 'mesh', fallback: 'none', url: 'assets/models/cairn_stones.glb', license: 'CC0-1.0' },
    barque: { type: 'mesh', fallback: 'none', url: 'assets/models/barque.glb', license: 'CC0-1.0' },
    npc_yannig: { type: 'mesh', fallback: 'none', url: 'assets/models/npc_yannig.glb', license: 'CC0-1.0' },
    npc_katell: { type: 'mesh', fallback: 'none', url: 'assets/models/npc_katell.glb', license: 'CC0-1.0' },
    runic_stele: { type: 'mesh', fallback: 'none', url: 'assets/models/runic_stele.glb', license: 'CC0-1.0' },
    smugglers_chest: { type: 'mesh', fallback: 'none', url: 'assets/models/smugglers_chest.glb', license: 'CC0-1.0' },
    currents_marker: { type: 'mesh', fallback: 'none', url: 'assets/models/currents_marker.glb', license: 'CC0-1.0' },
    bell_shrine: { type: 'mesh', fallback: 'none', url: 'assets/models/bell_shrine.glb', license: 'CC0-1.0' },
    relic_ys: { type: 'mesh', fallback: 'none', url: 'assets/models/relic_ys.glb', license: 'CC0-1.0' },
    mooring_chain: { type: 'mesh', fallback: 'none', url: 'assets/models/mooring_chain.glb', license: 'CC0-1.0' },
    audio_footstep_stone: { type: 'audio', fallback: 'procedural' },
    audio_footstep_wood: { type: 'audio', fallback: 'procedural' },
    audio_footstep_grass: { type: 'audio', fallback: 'procedural' },
    audio_footstep_sand: { type: 'audio', fallback: 'procedural' },
    audio_footstep_mud: { type: 'audio', fallback: 'procedural' }
  }
};

export function getAssetUrl(relativePath: string, baseOverride?: string): string {
  const base = (baseOverride ?? import.meta.env?.BASE_URL ?? '/').replace(/\/?$/, '/');
  const clean = relativePath.replace(/^\/+/, '');
  return `${base}${clean}`;
}

function isBrowserRenderEnv(): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined') return false;
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) return false;
  return true;
}

function makeFallbackDataTexture(rgba: [number, number, number, number]): THREE.DataTexture {
  const data = new Uint8Array(rgba);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function configureTexture(
  tex: THREE.Texture,
  repeatX: number,
  repeatY: number,
  isColor: boolean
): THREE.Texture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

class AssetManagerImpl {
  private manifestPromise: Promise<AssetManifest> | null = null;
  private cachedManifest: AssetManifest | null = null;
  private gltfPromiseCache = new Map<string, Promise<GLTF>>();
  private instancedPartsCache = new Map<string, Promise<InstancedMeshPart[]>>();
  private materialCache = new Map<string, THREE.MeshStandardMaterial>();
  private textureCache = new Map<string, THREE.Texture>();
  private textureLoader: THREE.TextureLoader | null = null;
  private gltfLoader: GLTFLoader | null = null;

  private getLoader(): THREE.TextureLoader {
    if (!this.textureLoader) {
      this.textureLoader = new THREE.TextureLoader();
    }
    return this.textureLoader;
  }

  getGltfLoader(): GLTFLoader {
    if (!this.gltfLoader) {
      const loader = new GLTFLoader();
      loader.setMeshoptDecoder(MeshoptDecoder);
      this.gltfLoader = loader;
    }
    return this.gltfLoader;
  }

  async loadManifest(url?: string): Promise<AssetManifest> {
    if (this.cachedManifest) {
      return this.cachedManifest;
    }
    if (this.manifestPromise) {
      return this.manifestPromise;
    }

    const resolvedUrl = url ?? getAssetUrl('assets/manifest.json');

    this.manifestPromise = (async () => {
      try {
        if (typeof fetch !== 'function') {
          this.cachedManifest = DEFAULT_MANIFEST;
          return DEFAULT_MANIFEST;
        }
        const response = await fetch(resolvedUrl);
        if (!response.ok) {
          this.cachedManifest = DEFAULT_MANIFEST;
          return DEFAULT_MANIFEST;
        }
        const parsed = (await response.json()) as AssetManifest;
        if (!parsed || typeof parsed !== 'object' || !parsed.assets) {
          this.cachedManifest = DEFAULT_MANIFEST;
          return DEFAULT_MANIFEST;
        }
        this.cachedManifest = parsed;
        return parsed;
      } catch {
        this.cachedManifest = DEFAULT_MANIFEST;
        return DEFAULT_MANIFEST;
      }
    })();

    return this.manifestPromise;
  }

  hasExternalBinaryAssets(manifest: AssetManifest | null = this.cachedManifest): boolean {
    if (!manifest) return false;
    return Object.values(manifest.assets).some(
      (entry) =>
        typeof entry.url === 'string' &&
        entry.url.length > 0 &&
        /\.(glb|gltf|ktx2)$/i.test(entry.url)
    );
  }

  async resolveModelUrl(assetId: string): Promise<string> {
    const manifest = await this.loadManifest();
    const entry = manifest.assets[assetId] ?? DEFAULT_MANIFEST.assets[assetId];
    if (!entry || entry.type !== 'mesh' || !entry.url) {
      throw new Error(`AssetManager: unknown mesh assetId "${assetId}"`);
    }
    return getAssetUrl(entry.url);
  }

  private async loadRawGltf(assetId: string): Promise<GLTF> {
    const existing = this.gltfPromiseCache.get(assetId);
    if (existing) {
      return existing;
    }

    const pending = (async () => {
      if (MeshoptDecoder.ready) {
        await MeshoptDecoder.ready;
      }
      const url = await this.resolveModelUrl(assetId);
      const loader = this.getGltfLoader();
      return loader.loadAsync(url);
    })().catch((err) => {
      this.gltfPromiseCache.delete(assetId);
      throw err;
    });

    this.gltfPromiseCache.set(assetId, pending);
    return pending;
  }

  async loadGltf(assetId: string): Promise<THREE.Group> {
    const gltf = await this.loadRawGltf(assetId);
    let hasSkinnedMesh = false;
    gltf.scene.traverse((obj) => {
      if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
        hasSkinnedMesh = true;
      }
    });

    const cloned = (
      hasSkinnedMesh ? SkeletonUtils.clone(gltf.scene) : gltf.scene.clone(true)
    ) as THREE.Group;
    cloned.name = cloned.name || assetId;
    cloned.animations = gltf.animations ?? [];

    cloned.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        const isGlass = Boolean(mat && mat.transparent && mat.opacity < 0.85);
        mesh.castShadow = !isGlass;
        mesh.receiveShadow = true;
      }
    });

    return cloned;
  }

  async extractInstancedParts(assetId: string): Promise<InstancedMeshPart[]> {
    const cached = this.instancedPartsCache.get(assetId);
    if (cached) {
      return cached;
    }

    const pending = (async () => {
      const gltf = await this.loadRawGltf(assetId);
      gltf.scene.updateMatrixWorld(true);
      const rootInv = gltf.scene.matrixWorld.clone().invert();
      const identity = new THREE.Matrix4();
      const parts: InstancedMeshPart[] = [];

      gltf.scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          const localMatrix = rootInv.clone().multiply(mesh.matrixWorld);
          let geometry = mesh.geometry;
          if (!localMatrix.equals(identity)) {
            geometry = mesh.geometry.clone();
            geometry.applyMatrix4(localMatrix);
            geometry.computeBoundingBox();
            geometry.computeBoundingSphere();
          }
          const rawMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
          const material = rawMat ?? new THREE.MeshStandardMaterial({ roughness: 0.88 });
          parts.push({
            name: mesh.name || assetId,
            geometry,
            material,
            matrix: identity.clone()
          });
        }
      });

      return parts;
    })().catch((err) => {
      this.instancedPartsCache.delete(assetId);
      throw err;
    });

    this.instancedPartsCache.set(assetId, pending);
    return pending;
  }

  loadPbrTexture(
    setId: PbrTextureSetId,
    channel: 'diff' | 'nor' | 'rough',
    repeatX = 2,
    repeatY = 2
  ): THREE.Texture {
    const key = `${setId}:${channel}:${repeatX}:${repeatY}`;
    const cached = this.textureCache.get(key);
    if (cached) return cached;

    const isColor = channel === 'diff';

    if (!isBrowserRenderEnv()) {
      const fallback =
        channel === 'nor'
          ? makeFallbackDataTexture([128, 128, 255, 255])
          : channel === 'rough'
            ? makeFallbackDataTexture([215, 215, 215, 255])
            : makeFallbackDataTexture([150, 150, 150, 255]);
      configureTexture(fallback, repeatX, repeatY, isColor);
      this.textureCache.set(key, fallback);
      return fallback;
    }

    const url = getAssetUrl(`assets/textures/${setId}/${channel}.jpg`);
    const tex = this.getLoader().load(url);
    configureTexture(tex, repeatX, repeatY, isColor);
    this.textureCache.set(key, tex);
    return tex;
  }

  loadPbrSet(setId: PbrTextureSetId, repeatX = 2, repeatY = 2): LoadedPbrSet {
    return {
      map: this.loadPbrTexture(setId, 'diff', repeatX, repeatY),
      normalMap: this.loadPbrTexture(setId, 'nor', repeatX, repeatY),
      roughnessMap: this.loadPbrTexture(setId, 'rough', repeatX, repeatY)
    };
  }

  createGraniteMaterial(options?: {
    repeat?: [number, number];
    tint?: string;
    cacheKey?: string;
  }): THREE.MeshStandardMaterial {
    const rx = options?.repeat?.[0] ?? 2;
    const ry = options?.repeat?.[1] ?? 2;
    const tint = options?.tint ?? '#d4d6d2';
    const key = options?.cacheKey ?? `granite:${rx}:${ry}:${tint}`;

    const cached = this.materialCache.get(key);
    if (cached) return cached;

    const maps = this.loadPbrSet('granite_wall', rx, ry);
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(tint),
      map: maps.map,
      normalMap: maps.normalMap,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: maps.roughnessMap,
      roughness: 0.92,
      metalness: 0.04,
      envMapIntensity: 0.75
    });

    this.materialCache.set(key, mat);
    return mat;
  }

  createCliffRockMaterial(options?: {
    repeat?: [number, number];
    tint?: string;
    cacheKey?: string;
  }): THREE.MeshStandardMaterial {
    const rx = options?.repeat?.[0] ?? 2;
    const ry = options?.repeat?.[1] ?? 2;
    const tint = options?.tint ?? '#b8bebc';
    const key = options?.cacheKey ?? `cliff:${rx}:${ry}:${tint}`;

    const cached = this.materialCache.get(key);
    if (cached) return cached;

    const maps = this.loadPbrSet('cliff_side', rx, ry);
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(tint),
      map: maps.map,
      normalMap: maps.normalMap,
      normalScale: new THREE.Vector2(1.35, 1.35),
      roughnessMap: maps.roughnessMap,
      roughness: 0.9,
      metalness: 0.05,
      envMapIntensity: 0.85
    });

    this.materialCache.set(key, mat);
    return mat;
  }

  createWeatheredWoodMaterial(options?: {
    repeat?: [number, number];
    tint?: string;
    cacheKey?: string;
  }): THREE.MeshStandardMaterial {
    const rx = options?.repeat?.[0] ?? 2;
    const ry = options?.repeat?.[1] ?? 2;
    const tint = options?.tint ?? '#ccb9a6';
    const key = options?.cacheKey ?? `wood:${rx}:${ry}:${tint}`;

    const cached = this.materialCache.get(key);
    if (cached) return cached;

    const maps = this.loadPbrSet('brown_planks_04', rx, ry);
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(tint),
      map: maps.map,
      normalMap: maps.normalMap,
      normalScale: new THREE.Vector2(1.1, 1.1),
      roughnessMap: maps.roughnessMap,
      roughness: 0.88,
      metalness: 0.03,
      envMapIntensity: 0.7
    });

    this.materialCache.set(key, mat);
    return mat;
  }

  createMoorGrassMaterial(options?: {
    repeat?: [number, number];
    vertexColors?: boolean;
    cacheKey?: string;
  }): THREE.MeshStandardMaterial {
    const rx = options?.repeat?.[0] ?? 28;
    const ry = options?.repeat?.[1] ?? 32;
    const vertexColors = options?.vertexColors ?? true;
    const key = options?.cacheKey ?? `moor:${rx}:${ry}:${vertexColors}`;

    const cached = this.materialCache.get(key);
    if (cached) return cached;

    const maps = this.loadPbrSet('aerial_grass_rock', rx, ry);
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#e6ece0'),
      vertexColors,
      map: maps.map,
      normalMap: maps.normalMap,
      normalScale: new THREE.Vector2(1.25, 1.25),
      roughnessMap: maps.roughnessMap,
      roughness: 0.94,
      metalness: 0.02,
      envMapIntensity: 0.65
    });

    this.materialCache.set(key, mat);
    return mat;
  }

  createWetSandMaterial(options?: {
    repeat?: [number, number];
    tint?: string;
    cacheKey?: string;
  }): THREE.MeshStandardMaterial {
    const rx = options?.repeat?.[0] ?? 4;
    const ry = options?.repeat?.[1] ?? 4;
    const tint = options?.tint ?? '#d9cbb3';
    const key = options?.cacheKey ?? `wetsand:${rx}:${ry}:${tint}`;

    const cached = this.materialCache.get(key);
    if (cached) return cached;

    const maps = this.loadPbrSet('coast_sand_01', rx, ry);
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(tint),
      map: maps.map,
      normalMap: maps.normalMap,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughnessMap: maps.roughnessMap,
      roughness: 0.68,
      metalness: 0.06,
      envMapIntensity: 0.95
    });

    this.materialCache.set(key, mat);
    return mat;
  }

  createMudMaterial(options?: {
    repeat?: [number, number];
    tint?: string;
    cacheKey?: string;
  }): THREE.MeshStandardMaterial {
    const rx = options?.repeat?.[0] ?? 4;
    const ry = options?.repeat?.[1] ?? 4;
    const tint = options?.tint ?? '#baa894';
    const key = options?.cacheKey ?? `mud:${rx}:${ry}:${tint}`;

    const cached = this.materialCache.get(key);
    if (cached) return cached;

    const maps = this.loadPbrSet('brown_mud_02', rx, ry);
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(tint),
      map: maps.map,
      normalMap: maps.normalMap,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: maps.roughnessMap,
      roughness: 0.72,
      metalness: 0.05,
      envMapIntensity: 0.9
    });

    this.materialCache.set(key, mat);
    return mat;
  }

  clearCaches(): void {
    this.cachedManifest = null;
    this.manifestPromise = null;
    this.gltfPromiseCache.clear();
    this.instancedPartsCache.clear();
    for (const mat of this.materialCache.values()) {
      mat.dispose();
    }
    this.materialCache.clear();
    for (const tex of this.textureCache.values()) {
      tex.dispose();
    }
    this.textureCache.clear();
  }
}

export const AssetManager = new AssetManagerImpl();
