import * as THREE from 'three';

export interface AssetManifestEntry {
  type: 'mesh' | 'audio' | 'texture';
  fallback: 'procedural';
  material?: 'granite' | 'weathered_wood' | 'moor_grass' | 'wet_sand';
  url?: string;
}

export interface AssetManifest {
  version: number;
  assets: Record<string, AssetManifestEntry>;
}

const DEFAULT_MANIFEST: AssetManifest = {
  version: 1,
  assets: {
    granite_block: { type: 'mesh', fallback: 'procedural', material: 'granite' },
    weathered_plank: { type: 'mesh', fallback: 'procedural', material: 'weathered_wood' },
    menhir_monolith: { type: 'mesh', fallback: 'procedural', material: 'granite' },
    harbor_bollard: { type: 'mesh', fallback: 'procedural', material: 'granite' },
    harbor_lantern_post: { type: 'mesh', fallback: 'procedural', material: 'weathered_wood' },
    cairn_marker: { type: 'mesh', fallback: 'procedural', material: 'granite' }
  }
};

function createDeterministicNoise(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvasTexture(
  size: number,
  draw: (ctx: CanvasRenderingContext2D, size: number) => void,
  repeatX = 1,
  repeatY = 1,
  isColor = true
): THREE.Texture {
  const isJsdom =
    typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
  if (typeof document !== 'undefined' && !isJsdom) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      draw(ctx, size);
      const texture = new THREE.CanvasTexture(canvas);
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.repeat.set(repeatX, repeatY);
      if (isColor) {
        texture.colorSpace = THREE.SRGBColorSpace;
      }
      texture.needsUpdate = true;
      return texture;
    }
  }

  // Fallback for headless jsdom environments without 2D canvas support
  const data = new Uint8Array([160, 160, 160, 255]);
  const fallback = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  fallback.wrapS = THREE.RepeatWrapping;
  fallback.wrapT = THREE.RepeatWrapping;
  fallback.needsUpdate = true;
  return fallback;
}

class AssetManagerImpl {
  private manifestPromise: Promise<AssetManifest> | null = null;
  private cachedManifest: AssetManifest | null = null;
  private materialCache = new Map<string, THREE.MeshStandardMaterial>();
  private geometryCache = new Map<string, THREE.BufferGeometry>();

  async loadManifest(url?: string): Promise<AssetManifest> {
    if (this.cachedManifest) {
      return this.cachedManifest;
    }
    if (this.manifestPromise) {
      return this.manifestPromise;
    }

    const base = (import.meta.env?.BASE_URL ?? '/').replace(/\/?$/, '/');
    const resolvedUrl = url ?? `${base}assets/manifest.json`;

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

  createGraniteMaterial(options?: {
    repeat?: [number, number];
    tint?: string;
    cacheKey?: string;
  }): THREE.MeshStandardMaterial {
    const rx = options?.repeat?.[0] ?? 2;
    const ry = options?.repeat?.[1] ?? 2;
    const tint = options?.tint ?? '#ffffff';
    const key = options?.cacheKey ?? `granite:${rx}:${ry}:${tint}`;

    const cached = this.materialCache.get(key);
    if (cached) return cached;

    const rand = createDeterministicNoise(1409);

    const albedoMap = makeCanvasTexture(
      256,
      (ctx, size) => {
        ctx.fillStyle = '#737673';
        ctx.fillRect(0, 0, size, size);

        // Coarse Breton granite mineral flecks & subtle ochre lichen patches
        for (let i = 0; i < 4200; i++) {
          const x = rand() * size;
          const y = rand() * size;
          const r = 0.8 + rand() * 2.4;
          const roll = rand();
          if (roll < 0.35) {
            ctx.fillStyle = 'rgba(54, 58, 60, 0.55)';
          } else if (roll < 0.72) {
            ctx.fillStyle = 'rgba(148, 149, 144, 0.45)';
          } else if (roll < 0.92) {
            ctx.fillStyle = 'rgba(196, 190, 176, 0.35)';
          } else {
            ctx.fillStyle = 'rgba(138, 134, 82, 0.35)';
          }
          ctx.fillRect(x, y, r, r);
        }

        // Subtle stone mortar/fissure seams
        ctx.strokeStyle = 'rgba(42, 44, 46, 0.35)';
        ctx.lineWidth = 1.5;
        for (let row = 0; row < 4; row++) {
          const y = (row * size) / 4 + rand() * 6;
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(size, y + (rand() - 0.5) * 4);
          ctx.stroke();
        }
      },
      rx,
      ry,
      true
    );

    const bumpMap = makeCanvasTexture(
      256,
      (ctx, size) => {
        ctx.fillStyle = '#808080';
        ctx.fillRect(0, 0, size, size);
        for (let i = 0; i < 3600; i++) {
          const v = Math.floor(80 + rand() * 110);
          ctx.fillStyle = `rgb(${v},${v},${v})`;
          ctx.fillRect(rand() * size, rand() * size, 1 + rand() * 3, 1 + rand() * 3);
        }
      },
      rx,
      ry,
      false
    );

    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(tint),
      map: albedoMap,
      bumpMap,
      bumpScale: 0.04,
      roughness: 0.88,
      metalness: 0.04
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
    const tint = options?.tint ?? '#ffffff';
    const key = options?.cacheKey ?? `wood:${rx}:${ry}:${tint}`;

    const cached = this.materialCache.get(key);
    if (cached) return cached;

    const rand = createDeterministicNoise(7731);

    const albedoMap = makeCanvasTexture(
      256,
      (ctx, size) => {
        ctx.fillStyle = '#5f4b3a';
        ctx.fillRect(0, 0, size, size);

        // Longitudinal oak planks and salt-bleached grain
        const planks = 6;
        const plankH = size / planks;
        for (let p = 0; p < planks; p++) {
          const y0 = p * plankH;
          const shade = Math.floor((rand() - 0.5) * 18);
          ctx.fillStyle = `rgb(${94 + shade}, ${74 + shade}, ${57 + shade})`;
          ctx.fillRect(0, y0, size, plankH - 1.5);

          for (let g = 0; g < 35; g++) {
            const gy = y0 + rand() * plankH;
            ctx.strokeStyle =
              rand() > 0.45 ? 'rgba(48, 36, 26, 0.35)' : 'rgba(145, 130, 112, 0.22)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(0, gy);
            ctx.bezierCurveTo(
              size * 0.33,
              gy + (rand() - 0.5) * 4,
              size * 0.66,
              gy + (rand() - 0.5) * 4,
              size,
              gy
            );
            ctx.stroke();
          }

          // Plank gap seam
          ctx.fillStyle = '#2d231a';
          ctx.fillRect(0, y0 + plankH - 1.5, size, 1.5);
        }
      },
      rx,
      ry,
      true
    );

    const bumpMap = makeCanvasTexture(
      256,
      (ctx, size) => {
        ctx.fillStyle = '#888888';
        ctx.fillRect(0, 0, size, size);
        const planks = 6;
        const plankH = size / planks;
        for (let p = 0; p < planks; p++) {
          const y0 = p * plankH;
          for (let g = 0; g < 30; g++) {
            const v = Math.floor(105 + rand() * 55);
            ctx.strokeStyle = `rgb(${v},${v},${v})`;
            ctx.beginPath();
            ctx.moveTo(0, y0 + rand() * plankH);
            ctx.lineTo(size, y0 + rand() * plankH);
            ctx.stroke();
          }
          ctx.fillStyle = '#282828';
          ctx.fillRect(0, y0 + plankH - 2, size, 2);
        }
      },
      rx,
      ry,
      false
    );

    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(tint),
      map: albedoMap,
      bumpMap,
      bumpScale: 0.03,
      roughness: 0.84,
      metalness: 0.03
    });

    this.materialCache.set(key, mat);
    return mat;
  }

  createMoorGrassMaterial(options?: {
    repeat?: [number, number];
    vertexColors?: boolean;
    cacheKey?: string;
  }): THREE.MeshStandardMaterial {
    const rx = options?.repeat?.[0] ?? 18;
    const ry = options?.repeat?.[1] ?? 18;
    const vertexColors = options?.vertexColors ?? true;
    const key = options?.cacheKey ?? `moor:${rx}:${ry}:${vertexColors}`;

    const cached = this.materialCache.get(key);
    if (cached) return cached;

    const rand = createDeterministicNoise(9923);

    const bumpMap = makeCanvasTexture(
      256,
      (ctx, size) => {
        ctx.fillStyle = '#808080';
        ctx.fillRect(0, 0, size, size);
        for (let i = 0; i < 4500; i++) {
          const v = Math.floor(70 + rand() * 120);
          ctx.fillStyle = `rgb(${v},${v},${v})`;
          ctx.fillRect(rand() * size, rand() * size, 1.5, 1.5 + rand() * 2);
        }
      },
      rx,
      ry,
      false
    );

    const roughnessMap = makeCanvasTexture(
      256,
      (ctx, size) => {
        ctx.fillStyle = '#d8d8d8';
        ctx.fillRect(0, 0, size, size);
        for (let i = 0; i < 2000; i++) {
          const v = Math.floor(175 + rand() * 75);
          ctx.fillStyle = `rgb(${v},${v},${v})`;
          ctx.fillRect(rand() * size, rand() * size, 2 + rand() * 3, 2 + rand() * 3);
        }
      },
      rx,
      ry,
      false
    );

    const mat = new THREE.MeshStandardMaterial({
      vertexColors,
      bumpMap,
      bumpScale: 0.06,
      roughnessMap,
      roughness: 0.92,
      metalness: 0.02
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
    const tint = options?.tint ?? '#b8a586';
    const key = options?.cacheKey ?? `wetsand:${rx}:${ry}:${tint}`;

    const cached = this.materialCache.get(key);
    if (cached) return cached;

    const rand = createDeterministicNoise(3109);

    const albedoMap = makeCanvasTexture(
      256,
      (ctx, size) => {
        ctx.fillStyle = '#a39274';
        ctx.fillRect(0, 0, size, size);
        for (let i = 0; i < 5000; i++) {
          const tone = rand() > 0.5 ? 'rgba(130, 114, 88, 0.4)' : 'rgba(186, 170, 140, 0.38)';
          ctx.fillStyle = tone;
          ctx.fillRect(rand() * size, rand() * size, 1 + rand() * 2, 1 + rand() * 2);
        }
      },
      rx,
      ry,
      true
    );

    const bumpMap = makeCanvasTexture(
      256,
      (ctx, size) => {
        ctx.fillStyle = '#808080';
        ctx.fillRect(0, 0, size, size);
        for (let i = 0; i < 3200; i++) {
          const v = Math.floor(95 + rand() * 70);
          ctx.fillStyle = `rgb(${v},${v},${v})`;
          ctx.fillRect(rand() * size, rand() * size, 1.5, 1.5);
        }
      },
      rx,
      ry,
      false
    );

    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(tint),
      map: albedoMap,
      bumpMap,
      bumpScale: 0.025,
      roughness: 0.58,
      metalness: 0.05
    });

    this.materialCache.set(key, mat);
    return mat;
  }

  private getOrCreateGeometry(key: string, factory: () => THREE.BufferGeometry): THREE.BufferGeometry {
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
        const mesh = new THREE.Mesh(geom, this.createGraniteMaterial({ repeat: [1, 2] }));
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
          this.createGraniteMaterial({ repeat: [1, 1], tint: '#8b8f8c' })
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
        const mesh = new THREE.Mesh(geom, this.createWeatheredWoodMaterial({ tint: '#755c47' }));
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
        const mesh = new THREE.Mesh(geom, this.createGraniteMaterial({ repeat: [1, 1] }));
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
    for (const geom of this.geometryCache.values()) {
      geom.dispose();
    }
    this.geometryCache.clear();
  }
}

export const AssetManager = new AssetManagerImpl();
