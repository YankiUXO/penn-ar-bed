import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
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
  | 'coast_sand_01'
  | 'grey_roof_tiles';

export type OceanTextureId = 'water_normal_a' | 'water_normal_b' | 'water_foam';

export interface LoadedPbrSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

export interface AssetPreloadProgress {
  loaded: number;
  total: number;
  progress: number;
  currentLabel: string;
  ready: boolean;
  errors: string[];
}

const DEFAULT_MANIFEST: AssetManifest = {
  version: 2,
  assets: {
    barque: { type: 'mesh', fallback: 'none', url: 'assets/models/barque.glb', license: 'CC0-1.0' },
    bell_shrine: { type: 'mesh', fallback: 'none', url: 'assets/models/bell_shrine.glb', license: 'CC0-1.0' },
    bell_tower: { type: 'mesh', fallback: 'none', url: 'assets/models/bell_tower.glb', license: 'CC0-1.0' },
    bronze_bell: { type: 'mesh', fallback: 'none', url: 'assets/models/bronze_bell.glb', license: 'CC0-1.0' },
    cairn_stones: { type: 'mesh', fallback: 'none', url: 'assets/models/cairn_stones.glb', license: 'CC0-1.0' },
    chapel_altar: { type: 'mesh', fallback: 'none', url: 'assets/models/chapel_altar.glb', license: 'CC0-1.0' },
    chapel_arch: { type: 'mesh', fallback: 'none', url: 'assets/models/chapel_arch.glb', license: 'CC0-1.0' },
    chapel_ruin_wall: { type: 'mesh', fallback: 'none', url: 'assets/models/chapel_ruin_wall.glb', license: 'CC0-1.0' },
    coast_rock_a: { type: 'mesh', fallback: 'none', url: 'assets/models/coast_rock_a.glb', license: 'CC0-1.0' },
    coast_rock_b: { type: 'mesh', fallback: 'none', url: 'assets/models/coast_rock_b.glb', license: 'CC0-1.0' },
    coast_rock_c: { type: 'mesh', fallback: 'none', url: 'assets/models/coast_rock_c.glb', license: 'CC0-1.0' },
    coastal_boulder: { type: 'mesh', fallback: 'none', url: 'assets/models/coastal_boulder.glb', license: 'CC0-1.0' },
    coastal_cliff_a: { type: 'mesh', fallback: 'none', url: 'assets/models/coastal_cliff_a.glb', license: 'CC0-1.0' },
    coastal_cliff_b: { type: 'mesh', fallback: 'none', url: 'assets/models/coastal_cliff_b.glb', license: 'CC0-1.0' },
    coastal_cliff_c: { type: 'mesh', fallback: 'none', url: 'assets/models/coastal_cliff_c.glb', license: 'CC0-1.0' },
    coastal_pine: { type: 'mesh', fallback: 'none', url: 'assets/models/coastal_pine.glb', license: 'CC0-1.0' },
    cottage_house: { type: 'mesh', fallback: 'none', url: 'assets/models/cottage_house.glb', license: 'CC0-1.0' },
    currents_marker: { type: 'mesh', fallback: 'none', url: 'assets/models/currents_marker.glb', license: 'CC0-1.0' },
    dead_tree_trunk: { type: 'mesh', fallback: 'none', url: 'assets/models/dead_tree_trunk.glb', license: 'CC0-1.0' },
    fern_clump: { type: 'mesh', fallback: 'none', url: 'assets/models/fern_clump.glb', license: 'CC0-1.0' },
    gorse_bush: { type: 'mesh', fallback: 'none', url: 'assets/models/gorse_bush.glb', license: 'CC0-1.0' },
    grass_tuft: { type: 'mesh', fallback: 'none', url: 'assets/models/grass_tuft.glb', license: 'CC0-1.0' },
    grass_tuft_b: { type: 'mesh', fallback: 'none', url: 'assets/models/grass_tuft_b.glb', license: 'CC0-1.0' },
    harbor_lantern: { type: 'mesh', fallback: 'none', url: 'assets/models/harbor_lantern.glb', license: 'CC0-1.0' },
    heather_bush: { type: 'mesh', fallback: 'none', url: 'assets/models/heather_bush.glb', license: 'CC0-1.0' },
    menhir_monolith: { type: 'mesh', fallback: 'none', url: 'assets/models/menhir_monolith.glb', license: 'CC0-1.0' },
    mooring_chain: { type: 'mesh', fallback: 'none', url: 'assets/models/mooring_chain.glb', license: 'CC0-1.0' },
    moss_patch: { type: 'mesh', fallback: 'none', url: 'assets/models/moss_patch.glb', license: 'CC0-1.0' },
    nettle_clump: { type: 'mesh', fallback: 'none', url: 'assets/models/nettle_clump.glb', license: 'CC0-1.0' },
    npc_katell: { type: 'mesh', fallback: 'none', url: 'assets/models/npc_katell.glb', license: 'CC0-1.0' },
    npc_yannig: { type: 'mesh', fallback: 'none', url: 'assets/models/npc_yannig.glb', license: 'CC0-1.0' },
    pine_sapling_med: { type: 'mesh', fallback: 'none', url: 'assets/models/pine_sapling_med.glb', license: 'CC0-1.0' },
    pine_sapling_sm: { type: 'mesh', fallback: 'none', url: 'assets/models/pine_sapling_sm.glb', license: 'CC0-1.0' },
    quay_bollard: { type: 'mesh', fallback: 'none', url: 'assets/models/quay_bollard.glb', license: 'CC0-1.0' },
    quay_bollard_b: { type: 'mesh', fallback: 'none', url: 'assets/models/quay_bollard_b.glb', license: 'CC0-1.0' },
    quay_lantern_post: { type: 'mesh', fallback: 'none', url: 'assets/models/quay_lantern_post.glb', license: 'CC0-1.0' },
    quay_masonry: { type: 'mesh', fallback: 'none', url: 'assets/models/quay_masonry.glb', license: 'CC0-1.0' },
    quay_pier: { type: 'mesh', fallback: 'none', url: 'assets/models/quay_pier.glb', license: 'CC0-1.0' },
    relic_ys: { type: 'mesh', fallback: 'none', url: 'assets/models/relic_ys.glb', license: 'CC0-1.0' },
    runic_stele: { type: 'mesh', fallback: 'none', url: 'assets/models/runic_stele.glb', license: 'CC0-1.0' },
    sea_stack: { type: 'mesh', fallback: 'none', url: 'assets/models/sea_stack.glb', license: 'CC0-1.0' },
    sea_stack_b: { type: 'mesh', fallback: 'none', url: 'assets/models/sea_stack_b.glb', license: 'CC0-1.0' },
    sea_stack_c: { type: 'mesh', fallback: 'none', url: 'assets/models/sea_stack_c.glb', license: 'CC0-1.0' },
    seagull: { type: 'mesh', fallback: 'none', url: 'assets/models/seagull.glb', license: 'CC0-1.0' },
    smugglers_chest: { type: 'mesh', fallback: 'none', url: 'assets/models/smugglers_chest.glb', license: 'CC0-1.0' },
    wreck_hull: { type: 'mesh', fallback: 'none', url: 'assets/models/wreck_hull.glb', license: 'CC0-1.0' },
    tex_aerial_grass_rock_diff: { type: 'texture', fallback: 'none', url: 'assets/textures/aerial_grass_rock/diff.webp', license: 'CC0-1.0' },
    tex_aerial_grass_rock_nor: { type: 'texture', fallback: 'none', url: 'assets/textures/aerial_grass_rock/nor.webp', license: 'CC0-1.0' },
    tex_aerial_grass_rock_rough: { type: 'texture', fallback: 'none', url: 'assets/textures/aerial_grass_rock/rough.webp', license: 'CC0-1.0' },
    tex_brown_mud_02_diff: { type: 'texture', fallback: 'none', url: 'assets/textures/brown_mud_02/diff.webp', license: 'CC0-1.0' },
    tex_brown_mud_02_nor: { type: 'texture', fallback: 'none', url: 'assets/textures/brown_mud_02/nor.webp', license: 'CC0-1.0' },
    tex_brown_mud_02_rough: { type: 'texture', fallback: 'none', url: 'assets/textures/brown_mud_02/rough.webp', license: 'CC0-1.0' },
    tex_coast_sand_01_diff: { type: 'texture', fallback: 'none', url: 'assets/textures/coast_sand_01/diff.webp', license: 'CC0-1.0' },
    tex_coast_sand_01_nor: { type: 'texture', fallback: 'none', url: 'assets/textures/coast_sand_01/nor.webp', license: 'CC0-1.0' },
    tex_coast_sand_01_rough: { type: 'texture', fallback: 'none', url: 'assets/textures/coast_sand_01/rough.webp', license: 'CC0-1.0' },
    tex_cliff_side_diff: { type: 'texture', fallback: 'none', url: 'assets/textures/cliff_side/diff.webp', license: 'CC0-1.0' },
    tex_cliff_side_nor: { type: 'texture', fallback: 'none', url: 'assets/textures/cliff_side/nor.webp', license: 'CC0-1.0' },
    tex_cliff_side_rough: { type: 'texture', fallback: 'none', url: 'assets/textures/cliff_side/rough.webp', license: 'CC0-1.0' },
    tex_grey_roof_tiles_diff: { type: 'texture', fallback: 'none', url: 'assets/textures/grey_roof_tiles/diff.webp', license: 'CC0-1.0' },
    tex_grey_roof_tiles_nor: { type: 'texture', fallback: 'none', url: 'assets/textures/grey_roof_tiles/nor.webp', license: 'CC0-1.0' },
    tex_grey_roof_tiles_rough: { type: 'texture', fallback: 'none', url: 'assets/textures/grey_roof_tiles/rough.webp', license: 'CC0-1.0' },
    tex_brown_planks_04_diff: { type: 'texture', fallback: 'none', url: 'assets/textures/brown_planks_04/diff.webp', license: 'CC0-1.0' },
    tex_brown_planks_04_nor: { type: 'texture', fallback: 'none', url: 'assets/textures/brown_planks_04/nor.webp', license: 'CC0-1.0' },
    tex_brown_planks_04_rough: { type: 'texture', fallback: 'none', url: 'assets/textures/brown_planks_04/rough.webp', license: 'CC0-1.0' },
    tex_granite_wall_diff: { type: 'texture', fallback: 'none', url: 'assets/textures/granite_wall/diff.webp', license: 'CC0-1.0' },
    tex_granite_wall_nor: { type: 'texture', fallback: 'none', url: 'assets/textures/granite_wall/nor.webp', license: 'CC0-1.0' },
    tex_granite_wall_rough: { type: 'texture', fallback: 'none', url: 'assets/textures/granite_wall/rough.webp', license: 'CC0-1.0' },
    tex_ocean_water_normal_a: { type: 'texture', fallback: 'none', url: 'assets/textures/ocean/water_normal_a.webp', license: 'CC0-1.0' },
    tex_ocean_water_normal_b: { type: 'texture', fallback: 'none', url: 'assets/textures/ocean/water_normal_b.webp', license: 'CC0-1.0' },
    tex_ocean_water_foam: { type: 'texture', fallback: 'none', url: 'assets/textures/ocean/water_foam.webp', license: 'CC0-1.0' },
    audio_footstep_stone: { type: 'audio', fallback: 'procedural' },
    audio_footstep_wood: { type: 'audio', fallback: 'procedural' },
    audio_footstep_grass: { type: 'audio', fallback: 'procedural' },
    audio_footstep_sand: { type: 'audio', fallback: 'procedural' },
    audio_footstep_mud: { type: 'audio', fallback: 'procedural' }
  }
};

const PRELOAD_TERRAIN_SETS: readonly PbrTextureSetId[] = [
  'aerial_grass_rock',
  'brown_mud_02',
  'coast_sand_01',
  'cliff_side'
];

const PRELOAD_ARCH_SETS: readonly PbrTextureSetId[] = [
  'grey_roof_tiles',
  'brown_planks_04',
  'granite_wall'
];

const PRELOAD_OCEAN_MAPS: readonly OceanTextureId[] = [
  'water_normal_a',
  'water_normal_b',
  'water_foam'
];

const PBR_CHANNELS: readonly ('diff' | 'nor' | 'rough')[] = ['diff', 'nor', 'rough'];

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

function makeFallbackCanvasTexture(rgba: [number, number, number, number]): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = `rgba(${rgba[0]}, ${rgba[1]}, ${rgba[2]}, ${rgba[3] / 255})`;
    ctx.fillRect(0, 0, 1, 1);
  }
  const tex = new THREE.Texture(canvas);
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
  private texturePromiseCache = new Map<string, Promise<THREE.Texture>>();
  private baseTextureCache = new Map<string, THREE.Texture>();
  private textureCache = new Map<string, THREE.Texture>();
  private hdriPromiseCache = new Map<string, Promise<THREE.DataTexture>>();
  private hdriCache = new Map<string, THREE.DataTexture>();
  private preloadPromise: Promise<AssetPreloadProgress> | null = null;
  private lastPreloadProgress: AssetPreloadProgress | null = null;
  private preloadListeners = new Set<(progress: AssetPreloadProgress) => void>();
  private textureLoader: THREE.TextureLoader | null = null;
  private rgbeLoader: RGBELoader | null = null;
  private gltfLoader: GLTFLoader | null = null;

  private getLoader(): THREE.TextureLoader {
    if (!this.textureLoader) {
      this.textureLoader = new THREE.TextureLoader();
    }
    return this.textureLoader;
  }

  private getRgbeLoader(): RGBELoader {
    if (!this.rgbeLoader) {
      this.rgbeLoader = new RGBELoader();
    }
    return this.rgbeLoader;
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

  private loadBaseTextureAsync(relativePath: string, isColor: boolean): Promise<THREE.Texture> {
    const existingBase = this.baseTextureCache.get(relativePath);
    if (existingBase) {
      return Promise.resolve(existingBase);
    }

    const existingPromise = this.texturePromiseCache.get(relativePath);
    if (existingPromise) {
      return existingPromise;
    }

    if (!isBrowserRenderEnv()) {
      const fallback = makeFallbackDataTexture([150, 150, 150, 255]);
      configureTexture(fallback, 1, 1, isColor);
      this.baseTextureCache.set(relativePath, fallback);
      const p = Promise.resolve(fallback);
      this.texturePromiseCache.set(relativePath, p);
      return p;
    }

    const url = getAssetUrl(relativePath);
    const pending = new Promise<THREE.Texture>((resolve, reject) => {
      this.getLoader().load(
        url,
        (tex) => {
          configureTexture(tex, 1, 1, isColor);
          this.baseTextureCache.set(relativePath, tex);
          resolve(tex);
        },
        undefined,
        (err) => {
          this.texturePromiseCache.delete(relativePath);
          reject(err instanceof Error ? err : new Error(`Failed to load texture: ${url}`));
        }
      );
    });

    this.texturePromiseCache.set(relativePath, pending);
    return pending;
  }

  async loadPbrTextureAsync(
    setId: PbrTextureSetId,
    channel: 'diff' | 'nor' | 'rough',
    repeatX = 1,
    repeatY = 1
  ): Promise<THREE.Texture> {
    const isColor = channel === 'diff';
    const relativePath = `assets/textures/${setId}/${channel}.webp`;
    const baseTex = await this.loadBaseTextureAsync(relativePath, isColor);

    const key = `${setId}:${channel}:${repeatX}:${repeatY}`;
    const existing = this.textureCache.get(key);
    if (existing) {
      if (existing.image !== baseTex.image) {
        existing.image = baseTex.image;
        configureTexture(existing, repeatX, repeatY, isColor);
      }
      return existing;
    }

    const cloned = baseTex.clone();
    configureTexture(cloned, repeatX, repeatY, isColor);
    this.textureCache.set(key, cloned);
    return cloned;
  }

  async loadOceanTextureAsync(name: OceanTextureId): Promise<THREE.Texture> {
    const isColor = name === 'water_foam';
    const relativePath = `assets/textures/ocean/${name}.webp`;
    const baseTex = await this.loadBaseTextureAsync(relativePath, isColor);

    const key = `ocean:${name}:1:1`;
    const existing = this.textureCache.get(key);
    if (existing) {
      if (existing.image !== baseTex.image) {
        existing.image = baseTex.image;
        configureTexture(existing, 1, 1, isColor);
      }
      return existing;
    }

    const cloned = baseTex.clone();
    configureTexture(cloned, 1, 1, isColor);
    this.textureCache.set(key, cloned);
    return cloned;
  }

  async loadHdriEnvironment(
    relativePath = 'assets/env/breton_overcast_1k.hdr'
  ): Promise<THREE.DataTexture> {
    const cached = this.hdriCache.get(relativePath);
    if (cached) return cached;

    const existingPromise = this.hdriPromiseCache.get(relativePath);
    if (existingPromise) return existingPromise;

    if (!isBrowserRenderEnv()) {
      const fallback = makeFallbackDataTexture([130, 145, 153, 255]);
      fallback.colorSpace = THREE.NoColorSpace;
      this.hdriCache.set(relativePath, fallback);
      const p = Promise.resolve(fallback);
      this.hdriPromiseCache.set(relativePath, p);
      return p;
    }

    const url = getAssetUrl(relativePath);
    const pending = this.getRgbeLoader()
      .loadAsync(url)
      .then((tex) => {
        tex.mapping = THREE.EquirectangularReflectionMapping;
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.needsUpdate = true;
        this.hdriCache.set(relativePath, tex);
        return tex;
      })
      .catch((err) => {
        this.hdriPromiseCache.delete(relativePath);
        throw err instanceof Error ? err : new Error(`Failed to load HDRI: ${url}`);
      });

    this.hdriPromiseCache.set(relativePath, pending);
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

    const relativePath = `assets/textures/${setId}/${channel}.webp`;
    const existingBase = this.baseTextureCache.get(relativePath);
    if (existingBase) {
      const cloned = existingBase.clone();
      configureTexture(cloned, repeatX, repeatY, isColor);
      this.textureCache.set(key, cloned);
      return cloned;
    }

    const fallbackRgba: [number, number, number, number] =
      channel === 'nor'
        ? [128, 128, 255, 255]
        : channel === 'rough'
          ? [215, 215, 215, 255]
          : [150, 150, 150, 255];
    const wrapper = makeFallbackCanvasTexture(fallbackRgba);
    configureTexture(wrapper, repeatX, repeatY, isColor);
    this.textureCache.set(key, wrapper);

    void this.loadBaseTextureAsync(relativePath, isColor)
      .then((baseTex) => {
        wrapper.image = baseTex.image;
        configureTexture(wrapper, repeatX, repeatY, isColor);
      })
      .catch(() => {
        // Keep safe 1x1 fallback texture when HTTP fetch fails
      });

    return wrapper;
  }

  loadPbrSet(setId: PbrTextureSetId, repeatX = 2, repeatY = 2): LoadedPbrSet {
    return {
      map: this.loadPbrTexture(setId, 'diff', repeatX, repeatY),
      normalMap: this.loadPbrTexture(setId, 'nor', repeatX, repeatY),
      roughnessMap: this.loadPbrTexture(setId, 'rough', repeatX, repeatY)
    };
  }

  async preloadWorldAssets(
    onProgress?: (progress: AssetPreloadProgress) => void,
    options?: { forceRetry?: boolean }
  ): Promise<AssetPreloadProgress> {
    if (!isBrowserRenderEnv()) {
      const immediate: AssetPreloadProgress = {
        loaded: 1,
        total: 1,
        progress: 1,
        currentLabel: 'Prêt',
        ready: true,
        errors: []
      };
      this.lastPreloadProgress = immediate;
      onProgress?.(immediate);
      return immediate;
    }

    if (options?.forceRetry) {
      this.preloadPromise = null;
      this.lastPreloadProgress = null;
      this.preloadListeners.clear();
    }

    if (this.lastPreloadProgress?.ready && this.lastPreloadProgress.errors.length === 0) {
      onProgress?.(this.lastPreloadProgress);
      return this.lastPreloadProgress;
    }

    if (onProgress) {
      this.preloadListeners.add(onProgress);
    }

    if (this.preloadPromise) {
      if (this.lastPreloadProgress) {
        onProgress?.(this.lastPreloadProgress);
      }
      return this.preloadPromise;
    }

    const runPreload = async (): Promise<AssetPreloadProgress> => {
      const emit = (state: AssetPreloadProgress) => {
        this.lastPreloadProgress = state;
        for (const listener of this.preloadListeners) {
          listener(state);
        }
      };

      emit({
        loaded: 0,
        total: 1,
        progress: 0,
        currentLabel: 'Lecture du manifeste...',
        ready: false,
        errors: []
      });

      const manifest = await this.loadManifest();
      if (MeshoptDecoder.ready) {
        await MeshoptDecoder.ready;
      }

      const tasks: Array<{ label: string; run: () => Promise<unknown> }> = [];
      const seenMeshIds = new Set<string>();

      for (const [id, entry] of Object.entries(manifest.assets)) {
        if (entry.type === 'mesh' && entry.url && !seenMeshIds.has(id)) {
          seenMeshIds.add(id);
          tasks.push({
            label: `Modèle 3D : ${id}.glb`,
            run: () => this.loadRawGltf(id)
          });
        }
      }

      for (const setId of PRELOAD_TERRAIN_SETS) {
        for (const ch of PBR_CHANNELS) {
          tasks.push({
            label: `Terrain PBR 2K : ${setId} (${ch})`,
            run: () => this.loadPbrTextureAsync(setId, ch, 1, 1)
          });
        }
      }

      for (const oceanId of PRELOAD_OCEAN_MAPS) {
        tasks.push({
          label: `Océan PBR 2K : ${oceanId}.webp`,
          run: () => this.loadOceanTextureAsync(oceanId)
        });
      }

      for (const setId of PRELOAD_ARCH_SETS) {
        for (const ch of PBR_CHANNELS) {
          tasks.push({
            label: `Architecture PBR : ${setId} (${ch})`,
            run: () => this.loadPbrTextureAsync(setId, ch, 1, 1)
          });
        }
      }

      tasks.push({
        label: 'Ciel HDRI : breton_overcast_1k.hdr',
        run: () => this.loadHdriEnvironment('assets/env/breton_overcast_1k.hdr')
      });

      const total = Math.max(1, tasks.length);
      let loaded = 0;
      const errors: string[] = [];

      emit({
        loaded: 0,
        total,
        progress: 0,
        currentLabel: tasks[0]?.label ?? 'Initialisation...',
        ready: false,
        errors: []
      });

      await Promise.allSettled(
        tasks.map(async (task) => {
          try {
            await task.run();
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            errors.push(`${task.label}: ${msg}`);
          } finally {
            loaded += 1;
            emit({
              loaded,
              total,
              progress: loaded / total,
              currentLabel: task.label,
              ready: loaded >= total,
              errors: [...errors]
            });
          }
        })
      );

      const finalState: AssetPreloadProgress = {
        loaded: total,
        total,
        progress: 1,
        currentLabel: errors.length > 0 ? 'Chargement terminé avec avertissements' : 'Havre de Porzh-Gwenn prêt',
        ready: true,
        errors
      };
      emit(finalState);
      this.preloadListeners.clear();

      if (errors.length > 0) {
        this.preloadPromise = null;
      }

      return finalState;
    };

    this.preloadPromise = runPreload();
    return this.preloadPromise;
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
    this.preloadPromise = null;
    this.lastPreloadProgress = null;
    this.preloadListeners.clear();
    this.gltfPromiseCache.clear();
    this.instancedPartsCache.clear();
    this.texturePromiseCache.clear();
    this.hdriPromiseCache.clear();
    for (const mat of this.materialCache.values()) {
      mat.dispose();
    }
    this.materialCache.clear();
    for (const tex of this.textureCache.values()) {
      tex.dispose();
    }
    this.textureCache.clear();
    for (const tex of this.baseTextureCache.values()) {
      tex.dispose();
    }
    this.baseTextureCache.clear();
    for (const tex of this.hdriCache.values()) {
      tex.dispose();
    }
    this.hdriCache.clear();
  }
}

export const AssetManager = new AssetManagerImpl();
