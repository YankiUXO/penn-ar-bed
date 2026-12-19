import * as THREE from 'three';

export interface AssetManifestEntry {
  type: 'mesh' | 'audio' | 'texture';
  fallback: 'procedural';
  material?: 'granite' | 'cliff' | 'weathered_wood' | 'moor_grass' | 'wet_sand' | 'mud';
  url?: string;
}

export interface AssetManifest {
  version: number;
  assets: Record<string, AssetManifestEntry>;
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
    granite_block: { type: 'mesh', fallback: 'procedural', material: 'granite' },
    weathered_plank: { type: 'mesh', fallback: 'procedural', material: 'weathered_wood' },
    menhir_monolith: { type: 'mesh', fallback: 'procedural', material: 'cliff' },
    harbor_bollard: { type: 'mesh', fallback: 'procedural', material: 'granite' },
    harbor_lantern_post: { type: 'mesh', fallback: 'procedural', material: 'weathered_wood' },
    cairn_marker: { type: 'mesh', fallback: 'procedural', material: 'cliff' }
  }
};

export function getAssetUrl(relativePath: string): string {
  const base = (import.meta.env?.BASE_URL ?? '/').replace(/\/?$/, '/');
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
  private materialCache = new Map<string, THREE.MeshStandardMaterial>();
  private geometryCache = new Map<string, THREE.BufferGeometry>();
  private textureCache = new Map<string, THREE.Texture>();
  private textureLoader: THREE.TextureLoader | null = null;

  private getLoader(): THREE.TextureLoader {
    if (!this.textureLoader) {
      this.textureLoader = new THREE.TextureLoader();
    }
    return this.textureLoader;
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
        (/\.(glb|gltf|ktx2)$/i.test(entry.url) || entry.fallback !== 'procedural')
    );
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

  private getOrCreateGeometry(
    key: string,
    factory: () => THREE.BufferGeometry
  ): THREE.BufferGeometry {
    const existing = this.geometryCache.get(key);
    if (existing) return existing;
    const created = factory();
    this.geometryCache.set(key, created);
    return created;
  }

  createProceduralMesh(assetId: string): THREE.Mesh {
    switch (assetId) {
      case 'menhir_monolith': {
        const geom = this.getOrCreateGeometry('menhir_monolith', () => {
          const g = new THREE.CylinderGeometry(0.45, 0.78, 3.8, 7, 3);
          g.translate(0, 1.9, 0);
          return g;
        });
        const mesh = new THREE.Mesh(geom, this.createCliffRockMaterial({ repeat: [1, 2] }));
        mesh.name = assetId;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        return mesh;
      }
      case 'harbor_bollard': {
        const geom = this.getOrCreateGeometry('harbor_bollard', () => {
          const g = new THREE.CylinderGeometry(0.18, 0.23, 0.75, 10);
          g.translate(0, 0.375, 0);
          return g;
        });
        const mesh = new THREE.Mesh(
          geom,
          this.createGraniteMaterial({ repeat: [1, 1], tint: '#b6bab7' })
        );
        mesh.name = assetId;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        return mesh;
      }
      case 'weathered_plank': {
        const geom = this.getOrCreateGeometry('weathered_plank', () => {
          return new THREE.BoxGeometry(1.2, 0.08, 0.35);
        });
        const mesh = new THREE.Mesh(geom, this.createWeatheredWoodMaterial());
        mesh.name = assetId;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        return mesh;
      }
      case 'harbor_lantern_post': {
        const geom = this.getOrCreateGeometry('harbor_lantern_post', () => {
          const g = new THREE.CylinderGeometry(0.08, 0.11, 3.2, 8);
          g.translate(0, 1.6, 0);
          return g;
        });
        const mesh = new THREE.Mesh(geom, this.createWeatheredWoodMaterial({ tint: '#967c63' }));
        mesh.name = assetId;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        return mesh;
      }
      case 'cairn_marker': {
        const geom = this.getOrCreateGeometry('cairn_marker', () => {
          const g = new THREE.ConeGeometry(0.8, 1.6, 6);
          g.translate(0, 0.8, 0);
          return g;
        });
        const mesh = new THREE.Mesh(geom, this.createCliffRockMaterial({ repeat: [1, 1] }));
        mesh.name = assetId;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        return mesh;
      }
      case 'granite_block':
      default: {
        const geom = this.getOrCreateGeometry('granite_block', () => {
          return new THREE.BoxGeometry(1, 1, 1);
        });
        const mesh = new THREE.Mesh(geom, this.createGraniteMaterial());
        mesh.name = assetId;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        return mesh;
      }
    }
  }

  clearCaches(): void {
    this.cachedManifest = null;
    this.manifestPromise = null;
    for (const mat of this.materialCache.values()) {
      mat.dispose();
    }
    this.materialCache.clear();
    for (const tex of this.textureCache.values()) {
      tex.dispose();
    }
    this.textureCache.clear();
    for (const geom of this.geometryCache.values()) {
      geom.dispose();
    }
    this.geometryCache.clear();
  }
}

export const AssetManager = new AssetManagerImpl();
