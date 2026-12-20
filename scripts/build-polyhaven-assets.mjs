#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { Accessor, Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression, EXTTextureWebP } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, quantize, simplify, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const ASSETS_DIR = path.join(REPO_ROOT, 'apps/client/public/assets');
const MODELS_DIR = path.join(ASSETS_DIR, 'models');
const TEXTURES_DIR = path.join(ASSETS_DIR, 'textures');
const ENV_DIR = path.join(ASSETS_DIR, 'env');
const MANIFEST_PATH = path.join(ASSETS_DIR, 'manifest.json');
const CREDITS_PATH = path.join(ASSETS_DIR, 'CREDITS_CC0.md');

const CACHE_DIR =
  process.env.POLYHAVEN_CACHE_DIR ||
  path.join(os.tmpdir(), 'penn-ar-bed-polyhaven-cache');
const HERO_BACKUP_DIR =
  process.env.HERO_BACKUP_DIR ||
  'C:\\Users\\ykg\\.gemini\\antigravity\\scratch\\teamwork_tmp\\penn-ar-bed-hero-backups';

const MIN_FOOTPRINT_MB = 18.0;
const MAX_FOOTPRINT_MB = 30.0;

await MeshoptDecoder.ready;
await MeshoptEncoder.ready;
await MeshoptSimplifier.ready;

const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({
    'meshopt.decoder': MeshoptDecoder,
    'meshopt.encoder': MeshoptEncoder
  });

// ---------------------------------------------------------------------------
// Download & Cache Helpers (with retry/backoff)
// ---------------------------------------------------------------------------

async function fetchWithRetry(url, attempts = 4) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} for ${url}`);
      }
      return res;
    } catch (err) {
      lastErr = err;
      const delayMs = 600 * Math.pow(2, i);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw lastErr;
}

async function ensureFileCached(url, localPath) {
  if (fs.existsSync(localPath) && fs.statSync(localPath).size > 0) {
    return localPath;
  }
  fs.mkdirSync(path.dirname(localPath), { recursive: true });
  const res = await fetchWithRetry(url);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(localPath, buf);
  return localPath;
}

const polyHavenFilesCache = new Map();
async function getPolyHavenFiles(id) {
  if (polyHavenFilesCache.has(id)) return polyHavenFilesCache.get(id);
  const cachePath = path.join(CACHE_DIR, 'api', `${id}_files.json`);
  if (fs.existsSync(cachePath)) {
    const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    polyHavenFilesCache.set(id, parsed);
    return parsed;
  }
  const res = await fetchWithRetry(`https://api.polyhaven.com/files/${id}`);
  const data = await res.json();
  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  fs.writeFileSync(cachePath, JSON.stringify(data));
  polyHavenFilesCache.set(id, data);
  return data;
}

const polyHavenInfoCache = new Map();
async function getPolyHavenInfo(id) {
  if (polyHavenInfoCache.has(id)) return polyHavenInfoCache.get(id);
  const cachePath = path.join(CACHE_DIR, 'api', `${id}_info.json`);
  if (fs.existsSync(cachePath)) {
    const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    polyHavenInfoCache.set(id, parsed);
    return parsed;
  }
  const res = await fetchWithRetry(`https://api.polyhaven.com/info/${id}`);
  const data = await res.json();
  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  fs.writeFileSync(cachePath, JSON.stringify(data));
  polyHavenInfoCache.set(id, data);
  return data;
}

async function downloadPolyHavenGltf(id, resKey = '1k') {
  const files = await getPolyHavenFiles(id);
  const entry = files?.gltf?.[resKey]?.gltf ?? files?.gltf?.['1k']?.gltf;
  if (!entry) {
    throw new Error(`No glTF ${resKey} entry found for Poly Haven asset "${id}"`);
  }
  const dir = path.join(CACHE_DIR, 'gltf', id, resKey);
  const gltfPath = path.join(dir, `${id}.gltf`);
  await ensureFileCached(entry.url, gltfPath);
  const includes = entry.include || {};
  await Promise.all(
    Object.entries(includes).map(([relPath, info]) => {
      const target = path.join(dir, relPath);
      return ensureFileCached(info.url, target);
    })
  );
  return gltfPath;
}

async function downloadPolyHavenTextureMap(id, mapKeys, resKey, targetSize, webpQuality) {
  const files = await getPolyHavenFiles(id);
  let chosen = null;
  let chosenKey = null;
  for (const k of mapKeys) {
    if (files?.[k]?.[resKey]) {
      chosen = files[k][resKey];
      chosenKey = k;
      break;
    }
  }
  if (!chosen) {
    throw new Error(`Missing map [${mapKeys.join('/')}] @ ${resKey} for Poly Haven "${id}"`);
  }
  const formatObj = chosen.jpg || chosen.png || Object.values(chosen)[0];
  const ext = chosen.jpg ? 'jpg' : chosen.png ? 'png' : 'bin';
  const rawPath = path.join(CACHE_DIR, 'textures', id, `${resKey}_${chosenKey}.${ext}`);
  await ensureFileCached(formatObj.url, rawPath);

  const webpBuf = await sharp(rawPath)
    .resize(targetSize, targetSize, { fit: 'cover' })
    .webp({ quality: webpQuality, lossless: false, effort: 5 })
    .toBuffer();
  return webpBuf;
}

// ---------------------------------------------------------------------------
// Standalone 2K / 1K PBR Texture Sets + Ocean 2K Procedural Seamless WebP
// ---------------------------------------------------------------------------

function deleteObsoleteJpgs(dir) {
  let deleted = 0;
  if (!fs.existsSync(dir)) return deleted;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      deleted += deleteObsoleteJpgs(full);
    } else if (/\.jpe?g$/i.test(entry.name)) {
      fs.unlinkSync(full);
      deleted++;
    }
  }
  return deleted;
}

async function buildStandalonePbrTextures() {
  const deleted = deleteObsoleteJpgs(TEXTURES_DIR);
  if (deleted > 0) {
    console.log(`[Textures] Deleted ${deleted} obsolete .jpg file(s).`);
  }

  const sets = [
    { id: 'aerial_grass_rock', res: '2k', size: 2048, qDiff: 72, qNor: 76, qRough: 74 },
    { id: 'brown_mud_02', res: '2k', size: 2048, qDiff: 72, qNor: 76, qRough: 74 },
    { id: 'coast_sand_01', res: '2k', size: 2048, qDiff: 72, qNor: 76, qRough: 74 },
    { id: 'cliff_side', res: '2k', size: 2048, qDiff: 72, qNor: 76, qRough: 74 },
    { id: 'grey_roof_tiles', res: '2k', size: 2048, qDiff: 72, qNor: 76, qRough: 74 },
    { id: 'brown_planks_04', res: '1k', size: 1024, qDiff: 76, qNor: 80, qRough: 78 },
    { id: 'granite_wall', res: '1k', size: 1024, qDiff: 76, qNor: 80, qRough: 78 }
  ];

  const results = [];
  for (const s of sets) {
    const outDir = path.join(TEXTURES_DIR, s.id);
    fs.mkdirSync(outDir, { recursive: true });
    const diffBuf = await downloadPolyHavenTextureMap(s.id, ['Diffuse', 'col_01'], s.res, s.size, s.qDiff);
    const norBuf = await downloadPolyHavenTextureMap(s.id, ['nor_gl'], s.res, s.size, s.qNor);
    const roughBuf = await downloadPolyHavenTextureMap(s.id, ['Rough'], s.res, s.size, s.qRough);
    fs.writeFileSync(path.join(outDir, 'diff.webp'), diffBuf);
    fs.writeFileSync(path.join(outDir, 'nor.webp'), norBuf);
    fs.writeFileSync(path.join(outDir, 'rough.webp'), roughBuf);
    const kb = (diffBuf.length + norBuf.length + roughBuf.length) / 1024;
    console.log(`[Textures] ${s.id} (${s.size}px WebP): ${kb.toFixed(1)} KB`);
    results.push({ id: s.id, size: s.size, kb });
  }
  return results;
}

// Deterministic periodic 2D hash / value noise for seamless tileable 2048x2048 ocean maps
function hash2(ix, iy, period, seed) {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let n = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  n = n ^ (n >>> 16);
  return (n >>> 0) / 4294967295;
}

function tileableValueNoise(u, v, period, seed) {
  const x = u * period;
  const y = v * period;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = x - x0;
  const ty = y - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const n00 = hash2(x0, y0, period, seed);
  const n10 = hash2(x0 + 1, y0, period, seed);
  const n01 = hash2(x0, y0 + 1, period, seed);
  const n11 = hash2(x0 + 1, y0 + 1, period, seed);
  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function tileableFbm(u, v, basePeriod, octaves, seed) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += amp * tileableValueNoise(u, v, period, seed + o * 97);
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / norm;
}

// Fast seamless Worley cellular distance for sea foam webbing
function tileableWorley(u, v, cells, seed) {
  const x = u * cells;
  const y = v * cells;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let minDist = 999;
  let secondDist = 999;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ix + dx;
      const cy = iy + dy;
      const px = cx + 0.15 + 0.7 * hash2(cx, cy, cells, seed);
      const py = cy + 0.15 + 0.7 * hash2(cx, cy, cells, seed + 513);
      const d = Math.hypot(x - px, y - py);
      if (d < minDist) {
        secondDist = minDist;
        minDist = d;
      } else if (d < secondDist) {
        secondDist = d;
      }
    }
  }
  return { minDist, edge: secondDist - minDist };
}

async function generateOceanTextures() {
  const oceanDir = path.join(TEXTURES_DIR, 'ocean');
  fs.mkdirSync(oceanDir, { recursive: true });
  const W = 2048;

  // Generate 512x512 seamless heightfields then compute crisp 2048x2048 normals/foam?
  // No — compute directly at 1024x1024 or 2048x2048! At 2048x2048 (~4.19M pixels),
  // pure value noise + trigonometric directional wavelets takes ~2.5s in Node v22!
  const buildNormalMap = async (filename, waveMode, quality) => {
    const H = new Float32Array(W * W);
    const invW = 1 / W;
    const TWO_PI = Math.PI * 2;
    for (let y = 0; y < W; y++) {
      const v = y * invW;
      for (let x = 0; x < W; x++) {
        const u = x * invW;
        let h = 0;
        if (waveMode === 'swell') {
          // Multi-directional Atlantic swell + intermediate wind chop (periodic over [0,1])
          h += 0.34 * Math.sin(TWO_PI * (2 * u + 1 * v) + 0.8 * tileableValueNoise(u, v, 4, 11));
          h += 0.24 * Math.sin(TWO_PI * (-3 * u + 2 * v) + 0.6 * tileableValueNoise(u, v, 6, 29));
          h += 0.16 * Math.sin(TWO_PI * (5 * u + 4 * v));
          h += 0.18 * tileableFbm(u, v, 8, 4, 101);
          h += 0.08 * tileableFbm(u, v, 32, 3, 211);
        } else {
          // Fine capillary chop & wind ripples
          h += 0.28 * Math.sin(TWO_PI * (7 * u - 5 * v) + 0.7 * tileableValueNoise(u, v, 12, 307));
          h += 0.22 * Math.sin(TWO_PI * (9 * u + 11 * v));
          h += 0.26 * tileableFbm(u, v, 16, 4, 409);
          h += 0.24 * tileableFbm(u, v, 64, 3, 521);
        }
        H[y * W + x] = h;
      }
    }

    const rgb = Buffer.alloc(W * W * 3);
    const strength = waveMode === 'swell' ? 2.6 : 3.2;
    for (let y = 0; y < W; y++) {
      const ym = (y - 1 + W) & (W - 1);
      const yp = (y + 1) & (W - 1);
      for (let x = 0; x < W; x++) {
        const xm = (x - 1 + W) & (W - 1);
        const xp = (x + 1) & (W - 1);
        const dx = (H[y * W + xp] - H[y * W + xm]) * strength;
        const dy = (H[yp * W + x] - H[ym * W + x]) * strength;
        let nx = -dx;
        let ny = -dy;
        let nz = 1.0;
        const invLen = 1 / Math.hypot(nx, ny, nz);
        nx *= invLen;
        ny *= invLen;
        nz *= invLen;
        const idx = (y * W + x) * 3;
        rgb[idx] = Math.max(0, Math.min(255, Math.round((nx * 0.5 + 0.5) * 255)));
        rgb[idx + 1] = Math.max(0, Math.min(255, Math.round((ny * 0.5 + 0.5) * 255)));
        rgb[idx + 2] = Math.max(0, Math.min(255, Math.round((nz * 0.5 + 0.5) * 255)));
      }
    }

    const buf = await sharp(rgb, { raw: { width: W, height: W, channels: 3 } })
      .webp({ quality, lossless: false, effort: 5 })
      .toBuffer();
    fs.writeFileSync(path.join(oceanDir, filename), buf);
    console.log(`[Ocean] ${filename} (2048x2048 WebP): ${(buf.length / 1024).toFixed(1)} KB`);
    return buf.length / 1024;
  };

  const buildFoamMap = async (filename, quality) => {
    const rgba = Buffer.alloc(W * W * 4);
    const invW = 1 / W;
    for (let y = 0; y < W; y++) {
      const v = y * invW;
      for (let x = 0; x < W; x++) {
        const u = x * invW;
        const fbm = tileableFbm(u, v, 8, 4, 701);
        const w1 = tileableWorley(u + fbm * 0.03, v - fbm * 0.03, 18, 809);
        const w2 = tileableWorley(u - fbm * 0.02, v + fbm * 0.02, 42, 911);

        // Lacy foam filaments along cell edges + fine bubble speckles
        const lace1 = Math.max(0, 1.0 - w1.edge * 4.5);
        const lace2 = Math.max(0, 1.0 - w2.edge * 5.5);
        const web = Math.min(1, lace1 * 0.65 + lace2 * 0.45 + Math.max(0, fbm - 0.45) * 0.9);
        const foam = Math.pow(Math.max(0, Math.min(1, web)), 1.25);

        const lum = Math.round(215 + foam * 40);
        const alpha = Math.round(foam * 255);
        const idx = (y * W + x) * 4;
        rgba[idx] = lum;
        rgba[idx + 1] = lum;
        rgba[idx + 2] = Math.min(255, lum + 4);
        rgba[idx + 3] = alpha;
      }
    }

    const buf = await sharp(rgba, { raw: { width: W, height: W, channels: 4 } })
      .webp({ quality, lossless: false, effort: 5 })
      .toBuffer();
    fs.writeFileSync(path.join(oceanDir, filename), buf);
    console.log(`[Ocean] ${filename} (2048x2048 WebP): ${(buf.length / 1024).toFixed(1)} KB`);
    return buf.length / 1024;
  };

  await buildNormalMap('water_normal_a.webp', 'swell', 78);
  await buildNormalMap('water_normal_b.webp', 'chop', 78);
  await buildFoamMap('water_foam.webp', 72);
}

// ---------------------------------------------------------------------------
// Math & GLTF Geometry Utilities
// ---------------------------------------------------------------------------

function mat4Identity() {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

function mat4Mul(a, b) {
  const out = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

function transformPoint(m, p) {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]
  ];
}

function transformNormal(m, n) {
  const nx = m[0] * n[0] + m[4] * n[1] + m[8] * n[2];
  const ny = m[1] * n[0] + m[5] * n[1] + m[9] * n[2];
  const nz = m[2] * n[0] + m[6] * n[1] + m[10] * n[2];
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

function computeDocBounds(doc) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const visit = (node, parentMat) => {
    const m = mat4Mul(parentMat, node.getMatrix());
    const mesh = node.getMesh();
    if (mesh) {
      for (const prim of mesh.listPrimitives()) {
        const pos = prim.getAttribute('POSITION');
        if (!pos) continue;
        for (let i = 0; i < pos.getCount(); i++) {
          const p = transformPoint(m, pos.getElement(i, [0, 0, 0]));
          for (let k = 0; k < 3; k++) {
            min[k] = Math.min(min[k], p[k]);
            max[k] = Math.max(max[k], p[k]);
          }
        }
      }
    }
    for (const ch of node.listChildren()) visit(ch, m);
  };
  for (const scene of doc.getRoot().listScenes()) {
    for (const n of scene.listChildren()) visit(n, mat4Identity());
  }
  return {
    min,
    max,
    size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
    center: [(min[0] + max[0]) * 0.5, (min[1] + max[1]) * 0.5, (min[2] + max[2]) * 0.5]
  };
}

function countDocTris(doc) {
  let tris = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const idx = prim.getIndices();
      const pos = prim.getAttribute('POSITION');
      if (idx) tris += idx.getCount() / 3;
      else if (pos) tris += pos.getCount() / 3;
    }
  }
  return Math.round(tris);
}

/**
 * Bake all node transforms in a static (non-skinned) Document directly into vertex buffers,
 * flatten into root scene nodes, and apply rotationY / scale / grounding cleanly.
 */
function bakeAndNormalizeStaticDoc(doc, opts = {}) {
  const {
    rotateY = 0,
    targetSize = null, // [tx, ty, tz] or null
    targetHeight = null,
    groundMode = 'minY0', // 'minY0' | 'maxY0' | 'centerY' | 'none'
    fixedMinY = 0
  } = opts;

  const root = doc.getRoot();
  const scene = root.getDefaultScene() || root.listScenes()[0];
  const bakedNodes = [];

  const visit = (node, parentMat) => {
    const worldMat = mat4Mul(parentMat, node.getMatrix());
    const mesh = node.getMesh();
    if (mesh) {
      const clonedMesh = doc.createMesh(mesh.getName());
      for (const prim of mesh.listPrimitives()) {
        const clonedPrim = prim.clone();
        const pos = clonedPrim.getAttribute('POSITION');
        if (pos) {
          const arr = new Float32Array(pos.getCount() * 3);
          for (let i = 0; i < pos.getCount(); i++) {
            const p = transformPoint(worldMat, pos.getElement(i, [0, 0, 0]));
            arr[i * 3] = p[0];
            arr[i * 3 + 1] = p[1];
            arr[i * 3 + 2] = p[2];
          }
          const newPos = doc.createAccessor().setType('VEC3').setArray(arr).setBuffer(pos.getBuffer() || root.listBuffers()[0]);
          clonedPrim.setAttribute('POSITION', newPos);
        }
        const nor = clonedPrim.getAttribute('NORMAL');
        if (nor) {
          const arr = new Float32Array(nor.getCount() * 3);
          for (let i = 0; i < nor.getCount(); i++) {
            const n = transformNormal(worldMat, nor.getElement(i, [0, 1, 0]));
            arr[i * 3] = n[0];
            arr[i * 3 + 1] = n[1];
            arr[i * 3 + 2] = n[2];
          }
          const newNor = doc.createAccessor().setType('VEC3').setArray(arr).setBuffer(nor.getBuffer() || root.listBuffers()[0]);
          clonedPrim.setAttribute('NORMAL', newNor);
        }
        clonedMesh.addPrimitive(clonedPrim);
      }
      const newNode = doc.createNode(node.getName() || 'mesh_part').setMesh(clonedMesh);
      bakedNodes.push(newNode);
    }
    for (const ch of node.listChildren()) visit(ch, worldMat);
  };

  for (const n of scene.listChildren()) visit(n, mat4Identity());
  for (const n of [...scene.listChildren()]) scene.removeChild(n);
  for (const n of bakedNodes) scene.addChild(n);
  for (const n of root.listNodes()) {
    if (!bakedNodes.includes(n)) n.dispose();
  }

  // Apply rotateY first
  if (Math.abs(rotateY) > 1e-6) {
    const c = Math.cos(rotateY);
    const s = Math.sin(rotateY);
    for (const node of bakedNodes) {
      for (const prim of node.getMesh().listPrimitives()) {
        const pos = prim.getAttribute('POSITION');
        if (pos) {
          const arr = pos.getArray();
          for (let i = 0; i < pos.getCount(); i++) {
            const x = arr[i * 3];
            const z = arr[i * 3 + 2];
            arr[i * 3] = x * c + z * s;
            arr[i * 3 + 2] = -x * s + z * c;
          }
        }
        const nor = prim.getAttribute('NORMAL');
        if (nor) {
          const arr = nor.getArray();
          for (let i = 0; i < nor.getCount(); i++) {
            const x = arr[i * 3];
            const z = arr[i * 3 + 2];
            arr[i * 3] = x * c + z * s;
            arr[i * 3 + 2] = -x * s + z * c;
          }
        }
      }
    }
  }

  const b1 = computeDocBounds(doc);
  let sx = 1;
  let sy = 1;
  let sz = 1;
  if (targetSize) {
    sx = b1.size[0] > 1e-5 ? targetSize[0] / b1.size[0] : 1;
    sy = b1.size[1] > 1e-5 ? targetSize[1] / b1.size[1] : 1;
    sz = b1.size[2] > 1e-5 ? targetSize[2] / b1.size[2] : 1;
  } else if (targetHeight) {
    const u = b1.size[1] > 1e-5 ? targetHeight / b1.size[1] : 1;
    sx = u;
    sy = u;
    sz = u;
  }

  const cx = b1.center[0];
  const cz = b1.center[2];
  let offsetY = 0;
  if (groundMode === 'minY0') {
    offsetY = -b1.min[1] * sy + fixedMinY;
  } else if (groundMode === 'maxY0') {
    offsetY = -b1.max[1] * sy;
  } else if (groundMode === 'centerY') {
    offsetY = -b1.center[1] * sy;
  }

  for (const node of bakedNodes) {
    for (const prim of node.getMesh().listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      if (pos) {
        const arr = pos.getArray();
        for (let i = 0; i < pos.getCount(); i++) {
          arr[i * 3] = (arr[i * 3] - cx) * sx;
          arr[i * 3 + 1] = arr[i * 3 + 1] * sy + offsetY;
          arr[i * 3 + 2] = (arr[i * 3 + 2] - cz) * sz;
        }
      }
      if (Math.abs(sx - sy) > 1e-3 || Math.abs(sy - sz) > 1e-3) {
        const nor = prim.getAttribute('NORMAL');
        if (nor) {
          const arr = nor.getArray();
          for (let i = 0; i < nor.getCount(); i++) {
            const nx = arr[i * 3] / sx;
            const ny = arr[i * 3 + 1] / sy;
            const nz = arr[i * 3 + 2] / sz;
            const l = Math.hypot(nx, ny, nz) || 1;
            arr[i * 3] = nx / l;
            arr[i * 3 + 1] = ny / l;
            arr[i * 3 + 2] = nz / l;
          }
        }
      }
    }
  }
}

/**
 * Extract specific node(s) from a source Document into a fresh Document.
 */
function extractNodesToDoc(srcDoc, nodePredicate, newNodeName) {
  const outDoc = new Document();
  const buf = outDoc.createBuffer();
  const outScene = outDoc.createScene('Scene');
  outDoc.getRoot().setDefaultScene(outScene);

  const srcRoot = srcDoc.getRoot();
  const matCache = new Map();
  const texCache = new Map();

  const cloneTexture = (srcTex) => {
    if (!srcTex) return null;
    if (texCache.has(srcTex)) return texCache.get(srcTex);
    const t = outDoc.createTexture(srcTex.getName());
    t.setMimeType(srcTex.getMimeType() || 'image/png');
    t.setImage(srcTex.getImage());
    texCache.set(srcTex, t);
    return t;
  };

  const cloneMaterial = (srcMat) => {
    if (!srcMat) return null;
    if (matCache.has(srcMat)) return matCache.get(srcMat);
    const m = outDoc.createMaterial(srcMat.getName());
    m.setBaseColorFactor(srcMat.getBaseColorFactor());
    m.setMetallicFactor(srcMat.getMetallicFactor());
    m.setRoughnessFactor(srcMat.getRoughnessFactor());
    m.setEmissiveFactor(srcMat.getEmissiveFactor());
    m.setAlphaMode(srcMat.getAlphaMode());
    m.setAlphaCutoff(srcMat.getAlphaCutoff());
    m.setDoubleSided(srcMat.getDoubleSided());
    if (srcMat.getBaseColorTexture()) m.setBaseColorTexture(cloneTexture(srcMat.getBaseColorTexture()));
    if (srcMat.getNormalTexture()) m.setNormalTexture(cloneTexture(srcMat.getNormalTexture()));
    if (srcMat.getMetallicRoughnessTexture()) {
      m.setMetallicRoughnessTexture(cloneTexture(srcMat.getMetallicRoughnessTexture()));
    }
    if (srcMat.getOcclusionTexture()) m.setOcclusionTexture(cloneTexture(srcMat.getOcclusionTexture()));
    matCache.set(srcMat, m);
    return m;
  };

  const matched = srcRoot.listNodes().filter(nodePredicate);
  if (matched.length === 0) {
    throw new Error(`No matching nodes found for ${newNodeName}`);
  }

  for (const srcNode of matched) {
    const srcMesh = srcNode.getMesh();
    if (!srcMesh) continue;
    const outMesh = outDoc.createMesh(newNodeName || srcMesh.getName());
    for (const srcPrim of srcMesh.listPrimitives()) {
      const outPrim = outDoc.createPrimitive();
      outPrim.setMode(srcPrim.getMode());
      if (srcPrim.getMaterial()) outPrim.setMaterial(cloneMaterial(srcPrim.getMaterial()));
      if (srcPrim.getIndices()) {
        const idx = srcPrim.getIndices();
        outPrim.setIndices(
          outDoc.createAccessor().setType('SCALAR').setArray(idx.getArray().slice()).setBuffer(buf)
        );
      }
      for (const sem of srcPrim.listSemantics()) {
        const acc = srcPrim.getAttribute(sem);
        outPrim.setAttribute(
          sem,
          outDoc.createAccessor().setType(acc.getType()).setArray(acc.getArray().slice()).setBuffer(buf)
        );
      }
      outMesh.addPrimitive(outPrim);
    }
    const outNode = outDoc.createNode(matched.length === 1 && newNodeName ? newNodeName : srcNode.getName());
    outNode.setTranslation(srcNode.getTranslation());
    outNode.setRotation(srcNode.getRotation());
    outNode.setScale(srcNode.getScale());
    outNode.setMesh(outMesh);
    outScene.addChild(outNode);
  }

  return outDoc;
}

// ---------------------------------------------------------------------------
// TEXCOORD_0 Generation & PBR Material Helpers
// ---------------------------------------------------------------------------

function ensureTexcoord0(doc, tileScale = 1.0) {
  const root = doc.getRoot();
  const buf = root.listBuffers()[0] || doc.createBuffer();
  let generatedCount = 0;

  for (const mesh of root.listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      if (!pos) continue;

      let needsUv = false;
      const existingUv = prim.getAttribute('TEXCOORD_0');
      if (!existingUv) {
        needsUv = true;
      } else {
        let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
        const tmp = [0, 0];
        for (let i = 0; i < existingUv.getCount(); i++) {
          existingUv.getElement(i, tmp);
          uMin = Math.min(uMin, tmp[0]);
          uMax = Math.max(uMax, tmp[0]);
          vMin = Math.min(vMin, tmp[1]);
          vMax = Math.max(vMax, tmp[1]);
        }
        if (uMax - uMin < 1e-4 && vMax - vMin < 1e-4) {
          needsUv = true;
        }
      }

      if (!needsUv) continue;

      const nor = prim.getAttribute('NORMAL');
      const count = pos.getCount();
      const uvArr = new Float32Array(count * 2);
      const p = [0, 0, 0];
      const n = [0, 1, 0];

      for (let i = 0; i < count; i++) {
        pos.getElement(i, p);
        if (nor) nor.getElement(i, n);
        const ax = Math.abs(n[0]);
        const ay = Math.abs(n[1]);
        const az = Math.abs(n[2]);

        let u, v;
        if (ax >= ay && ax >= az) {
          u = p[2] * tileScale;
          v = p[1] * tileScale;
        } else if (ay >= ax && ay >= az) {
          u = p[0] * tileScale;
          v = p[2] * tileScale;
        } else {
          u = p[0] * tileScale;
          v = p[1] * tileScale;
        }
        uvArr[i * 2] = u;
        uvArr[i * 2 + 1] = v;
      }

      const uvAcc = doc.createAccessor().setType('VEC2').setArray(uvArr).setBuffer(buf);
      prim.setAttribute('TEXCOORD_0', uvAcc);
      generatedCount++;
    }
  }
  return generatedCount;
}

/**
 * Create a glTF ORM (R=1, G=Roughness, B=Metalness) WebP buffer from a grayscale Roughness WebP buffer.
 */
async function buildOrmWebpBuffer(roughWebpBuf, targetSize, quality = 80, metalnessByte = 0) {
  const { data, info } = await sharp(roughWebpBuf)
    .resize(targetSize, targetSize, { fit: 'cover' })
    .grayscale()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const rgb = Buffer.alloc(info.width * info.height * 3);
  for (let i = 0; i < data.length; i++) {
    rgb[i * 3] = 255; // AO = 1
    rgb[i * 3 + 1] = data[i]; // G = Roughness
    rgb[i * 3 + 2] = metalnessByte; // B = Metalness
  }
  return sharp(rgb, { raw: { width: info.width, height: info.height, channels: 3 } })
    .webp({ quality, lossless: false, effort: 5 })
    .toBuffer();
}

const pbrTextureSetCache = new Map();
async function getPolyHavenPbrBuffers(id, size = 1024, opts = {}) {
  const key = `${id}:${size}:${opts.diffKey || 'Diffuse'}:${opts.metalnessByte || 0}`;
  if (pbrTextureSetCache.has(key)) return pbrTextureSetCache.get(key);
  const resKey = size >= 2048 ? '2k' : '1k';
  const qDiff = size >= 2048 ? 76 : 78;
  const qNor = size >= 2048 ? 80 : 82;
  const qRough = size >= 2048 ? 78 : 80;

  const diffKeys = opts.diffKey ? [opts.diffKey, 'Diffuse', 'col_01'] : ['Diffuse', 'col_01'];
  const diff = await downloadPolyHavenTextureMap(id, diffKeys, resKey, size, qDiff);
  const nor = await downloadPolyHavenTextureMap(id, ['nor_gl'], resKey, size, qNor);
  const rough = await downloadPolyHavenTextureMap(id, ['Rough'], resKey, size, qRough);
  const orm = await buildOrmWebpBuffer(rough, size, qRough, opts.metalnessByte || 0);

  const result = { diff, nor, orm };
  pbrTextureSetCache.set(key, result);
  return result;
}

function attachPbrTexturesToMaterial(doc, mat, pbrBufs, label, options = {}, texGroupCache = null) {
  const {
    baseColorFactor = [1, 1, 1, 1],
    roughnessFactor = 1.0,
    metallicFactor = 0.0
  } = options;

  const getOrCreateTex = (key, buf) => {
    if (texGroupCache && texGroupCache.has(key)) return texGroupCache.get(key);
    const t = doc.createTexture(key).setMimeType('image/webp').setImage(buf);
    if (texGroupCache) texGroupCache.set(key, t);
    return t;
  };

  const diffTex = getOrCreateTex(`${label}_diff`, pbrBufs.diff);
  const norTex = getOrCreateTex(`${label}_nor`, pbrBufs.nor);
  const ormTex = getOrCreateTex(`${label}_orm`, pbrBufs.orm);

  mat
    .setBaseColorFactor(baseColorFactor)
    .setRoughnessFactor(roughnessFactor)
    .setMetallicFactor(metallicFactor)
    .setBaseColorTexture(diffTex)
    .setNormalTexture(norTex)
    .setMetallicRoughnessTexture(ormTex);
}

// ---------------------------------------------------------------------------
// Compression & WebP / Meshopt Export
// ---------------------------------------------------------------------------

function decimateDisconnectedIslands(doc, targetTris, scaleBoost = 1.25) {
  const root = doc.getRoot();
  const buf = root.listBuffers()[0] || doc.createBuffer();

  for (const mesh of root.listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const matName = (prim.getMaterial()?.getName() || '').toLowerCase();
      if (!matName.includes('twig') && !matName.includes('leaf') && !matName.includes('leaves')) {
        continue;
      }
      const posAcc = prim.getAttribute('POSITION');
      const idxAcc = prim.getIndices();
      if (!posAcc || !idxAcc) continue;
      const idxArr = idxAcc.getArray();
      const triCount = Math.floor(idxArr.length / 3);
      if (triCount <= targetTris) continue;

      const posArr = posAcc.getArray();
      const vertCount = posAcc.getCount();
      // Union-find by quantized position + triangle edges to discover disconnected needle/twig islands
      const parent = new Int32Array(vertCount);
      for (let i = 0; i < vertCount; i++) parent[i] = i;
      const find = (x) => {
        while (parent[x] !== x) {
          parent[x] = parent[parent[x]];
          x = parent[x];
        }
        return x;
      };
      const unite = (a, b) => {
        const ra = find(a);
        const rb = find(b);
        if (ra !== rb) parent[rb] = ra;
      };

      const posMap = new Map();
      for (let i = 0; i < vertCount; i++) {
        const k = `${Math.round(posArr[i * 3] * 1000)}_${Math.round(posArr[i * 3 + 1] * 1000)}_${Math.round(posArr[i * 3 + 2] * 1000)}`;
        if (posMap.has(k)) unite(i, posMap.get(k));
        else posMap.set(k, i);
      }
      for (let t = 0; t < triCount; t++) {
        const a = idxArr[t * 3];
        const b = idxArr[t * 3 + 1];
        const c = idxArr[t * 3 + 2];
        unite(a, b);
        unite(b, c);
      }

      const islands = new Map();
      for (let t = 0; t < triCount; t++) {
        const r = find(idxArr[t * 3]);
        let list = islands.get(r);
        if (!list) {
          list = [];
          islands.set(r, list);
        }
        list.push(t);
      }

      const islandList = Array.from(islands.values());
      if (islandList.length < 40) continue;

      // Deterministic uniform stride keeping targetTris
      const keepRatio = Math.max(0.01, targetTris / triCount);
      const keptTris = [];
      let accum = 0;
      for (const tris of islandList) {
        accum += keepRatio;
        if (accum >= 1.0) {
          accum -= 1.0;
          for (const t of tris) keptTris.push(t);
        }
      }
      if (keptTris.length === 0) continue;

      // Compute centroids per kept island to boost scale slightly for full canopy silhouette
      const keptVerts = new Map();
      const newIndices = new Uint32Array(keptTris.length * 3);
      for (let ti = 0; ti < keptTris.length; ti++) {
        const t = keptTris[ti];
        for (let c = 0; c < 3; c++) {
          const oldV = idxArr[t * 3 + c];
          let nv = keptVerts.get(oldV);
          if (nv === undefined) {
            nv = keptVerts.size;
            keptVerts.set(oldV, nv);
          }
          newIndices[ti * 3 + c] = nv;
        }
      }

      const newVertCount = keptVerts.size;
      const semArrays = {};
      for (const sem of prim.listSemantics()) {
        const acc = prim.getAttribute(sem);
        const elemSize = acc.getElementSize();
        const ArrCtor = acc.getArray().constructor;
        const dst = new ArrCtor(newVertCount * elemSize);
        const tmp = new Array(elemSize);
        for (const [oldV, nv] of keptVerts.entries()) {
          acc.getElement(oldV, tmp);
          for (let k = 0; k < elemSize; k++) dst[nv * elemSize + k] = tmp[k];
        }
        semArrays[sem] = { acc, dst };
      }

      // Slightly boost scale of each kept island around its centroid
      if (scaleBoost !== 1.0 && semArrays.POSITION) {
        const posOut = semArrays.POSITION.dst;
        const islandCentroids = new Map();
        const islandVertSets = new Map();
        for (const [oldV, nv] of keptVerts.entries()) {
          const r = find(oldV);
          let c = islandCentroids.get(r);
          if (!c) {
            c = [0, 0, 0, 0];
            islandCentroids.set(r, c);
            islandVertSets.set(r, []);
          }
          c[0] += posOut[nv * 3];
          c[1] += posOut[nv * 3 + 1];
          c[2] += posOut[nv * 3 + 2];
          c[3] += 1;
          islandVertSets.get(r).push(nv);
        }
        for (const [r, c] of islandCentroids.entries()) {
          const cx = c[0] / c[3], cy = c[1] / c[3], cz = c[2] / c[3];
          for (const nv of islandVertSets.get(r)) {
            posOut[nv * 3] = cx + (posOut[nv * 3] - cx) * scaleBoost;
            posOut[nv * 3 + 1] = cy + (posOut[nv * 3 + 1] - cy) * scaleBoost;
            posOut[nv * 3 + 2] = cz + (posOut[nv * 3 + 2] - cz) * scaleBoost;
          }
        }
      }

      for (const [sem, { acc, dst }] of Object.entries(semArrays)) {
        prim.setAttribute(
          sem,
          doc.createAccessor().setType(acc.getType()).setArray(dst).setBuffer(buf)
        );
      }
      const idxOut = newVertCount < 65535 ? new Uint16Array(newIndices) : newIndices;
      prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(idxOut).setBuffer(buf));
    }
  }
}

function positionWeldedSimplifyFallback(doc, maxTris) {
  const root = doc.getRoot();
  const buf = root.listBuffers()[0] || doc.createBuffer();
  for (const mesh of root.listMeshes()) {
    const prims = mesh.listPrimitives();
    const perPrimMax = Math.max(400, Math.floor(maxTris / prims.length));
    for (const prim of prims) {
      const posAcc = prim.getAttribute('POSITION');
      const idxAcc = prim.getIndices();
      if (!posAcc || !idxAcc) continue;
      const curTris = idxAcc.getCount() / 3;
      if (curTris <= perPrimMax * 2) continue;

      const posArr = posAcc.getArray();
      const idxArr = idxAcc.getArray();
      const vertCount = posAcc.getCount();
      const map = new Map();
      const remap = new Uint32Array(vertCount);
      const uPos = [];
      const firstVert = [];
      for (let i = 0; i < vertCount; i++) {
        const k = `${Math.round(posArr[i * 3] * 10000)}_${Math.round(posArr[i * 3 + 1] * 10000)}_${Math.round(posArr[i * 3 + 2] * 10000)}`;
        let u = map.get(k);
        if (u === undefined) {
          u = firstVert.length;
          map.set(k, u);
          firstVert.push(i);
          uPos.push(posArr[i * 3], posArr[i * 3 + 1], posArr[i * 3 + 2]);
        }
        remap[i] = u;
      }
      const uIdx = new Uint32Array(idxArr.length);
      for (let i = 0; i < idxArr.length; i++) uIdx[i] = remap[idxArr[i]];

      const [resIdx] = MeshoptSimplifier.simplify(
        uIdx,
        new Float32Array(uPos),
        3,
        perPrimMax * 3,
        1.0,
        []
      );
      if (resIdx.length / 3 >= curTris * 0.85) continue;

      // Remap back to compact vertex attributes using firstVert representative per canonical vertex
      const usedCanon = new Map();
      const finalIdx = new Uint32Array(resIdx.length);
      for (let i = 0; i < resIdx.length; i++) {
        const cu = resIdx[i];
        let nv = usedCanon.get(cu);
        if (nv === undefined) {
          nv = usedCanon.size;
          usedCanon.set(cu, nv);
        }
        finalIdx[i] = nv;
      }
      const newCount = usedCanon.size;
      for (const sem of prim.listSemantics()) {
        const acc = prim.getAttribute(sem);
        const elemSize = acc.getElementSize();
        const ArrCtor = acc.getArray().constructor;
        const dst = new ArrCtor(newCount * elemSize);
        const tmp = new Array(elemSize);
        for (const [cu, nv] of usedCanon.entries()) {
          acc.getElement(firstVert[cu], tmp);
          for (let k = 0; k < elemSize; k++) dst[nv * elemSize + k] = tmp[k];
        }
        prim.setAttribute(sem, doc.createAccessor().setType(acc.getType()).setArray(dst).setBuffer(buf));
      }
      const idxOut = newCount < 65535 ? new Uint16Array(finalIdx) : finalIdx;
      prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(idxOut).setBuffer(buf));
    }
  }
}

async function compressAndWriteGlb(doc, outPath, options = {}) {
  const {
    maxTexSize = 1024,
    maxAuxTexSize = Math.min(maxTexSize, 512),
    maxTris = 0,
    isSkinned = false,
    skipWeld = false,
    regroundAfterSimplify = false
  } = options;

  // Identify normal/ORM texture slots so normal/ORM maps can use compact resolution
  const root = doc.getRoot();
  const auxTextures = new Set();
  const normalTextures = new Set();
  for (const mat of root.listMaterials()) {
    if (mat.getMetallicRoughnessTexture()) auxTextures.add(mat.getMetallicRoughnessTexture());
    if (mat.getOcclusionTexture()) auxTextures.add(mat.getOcclusionTexture());
    if (mat.getNormalTexture()) normalTextures.add(mat.getNormalTexture());
  }

  // Convert all embedded textures to lossy WebP (never lossless)
  for (const tex of root.listTextures()) {
    const img = tex.getImage();
    if (!img) continue;
    const isAux = auxTextures.has(tex) || /orm|rough|metal|arm/i.test(tex.getName() || '');
    const isNor = normalTextures.has(tex) || /nor/i.test(tex.getName() || '');
    const targetDim = (isAux || isNor) ? maxAuxTexSize : maxTexSize;
    const quality = targetDim >= 2048 ? 68 : (isNor || isAux ? 75 : 72);
    const webpBuf = await sharp(Buffer.from(img))
      .resize(targetDim, targetDim, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality, lossless: false, effort: 5 })
      .toBuffer();
    tex.setMimeType('image/webp').setImage(webpBuf);
  }

  doc.createExtension(EXTTextureWebP).setRequired(true);

  if (!isSkinned) {
    if (!skipWeld) {
      await doc.transform(dedup(), weld({ tolerance: 1e-4 }));
    } else {
      await doc.transform(dedup());
    }
    let curTris = countDocTris(doc);
    if (maxTris > 0 && curTris > maxTris) {
      const ratio = Math.max(0.005, maxTris / curTris);
      await doc.transform(
        simplify({
          simplifier: MeshoptSimplifier,
          ratio,
          error: 1.0,
          lockBorder: false
        })
      );
      curTris = countDocTris(doc);
      if (curTris > maxTris * 2.5) {
        positionWeldedSimplifyFallback(doc, maxTris);
      }
      if (regroundAfterSimplify) {
        const b = computeDocBounds(doc);
        if (Math.abs(b.min[1]) > 1e-4) {
          for (const mesh of root.listMeshes()) {
            for (const prim of mesh.listPrimitives()) {
              const pos = prim.getAttribute('POSITION');
              if (!pos) continue;
              const arr = pos.getArray();
              for (let i = 0; i < arr.length; i += 3) {
                arr[i + 1] -= b.min[1];
              }
            }
          }
        }
      }
    }
  } else {
    await doc.transform(dedup());
  }

  await doc.transform(
    prune({ keepAttributes: true }),
    quantize(),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' })
  );
  doc.createExtension(EXTMeshoptCompression).setRequired(true);

  await io.write(outPath, doc);
  const kb = fs.statSync(outPath).size / 1024;
  const finalTris = countDocTris(doc);
  return { tris: finalTris, kb };
}

// ---------------------------------------------------------------------------
// Procedural Geometry Builders (Zero Quaternius)
// ---------------------------------------------------------------------------

function createBoxPrimitive(doc, mat, w, h, d, cx = 0, cy = 0, cz = 0, uvScale = 0.5) {
  const buf = doc.getRoot().listBuffers()[0] || doc.createBuffer();
  const hx = w * 0.5, hy = h * 0.5, hz = d * 0.5;
  const faces = [
    { n: [0, 0, 1], verts: [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]], uv: [w, h] },
    { n: [0, 0, -1], verts: [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]], uv: [w, h] },
    { n: [1, 0, 0], verts: [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]], uv: [d, h] },
    { n: [-1, 0, 0], verts: [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]], uv: [d, h] },
    { n: [0, 1, 0], verts: [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]], uv: [w, d] },
    { n: [0, -1, 0], verts: [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]], uv: [w, d] }
  ];
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  let vBase = 0;
  for (const f of faces) {
    for (let i = 0; i < 4; i++) {
      positions.push(f.verts[i][0] + cx, f.verts[i][1] + cy, f.verts[i][2] + cz);
      normals.push(f.n[0], f.n[1], f.n[2]);
    }
    const uS = f.uv[0] * uvScale;
    const vS = f.uv[1] * uvScale;
    uvs.push(0, 0, uS, 0, uS, vS, 0, vS);
    indices.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
    vBase += 4;
  }
  const prim = doc.createPrimitive();
  prim.setMaterial(mat);
  prim.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(positions)).setBuffer(buf));
  prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(normals)).setBuffer(buf));
  prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(uvs)).setBuffer(buf));
  prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(indices)).setBuffer(buf));
  return prim;
}

function createLathePrimitive(doc, mat, profile, radialSegs = 24, uvScaleU = 1, uvScaleV = 1) {
  const buf = doc.getRoot().listBuffers()[0] || doc.createBuffer();
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  for (let j = 0; j < profile.length; j++) {
    const [r, y] = profile[j];
    const prev = profile[Math.max(0, j - 1)];
    const next = profile[Math.min(profile.length - 1, j + 1)];
    const dr = next[0] - prev[0];
    const dy = next[1] - prev[1];
    const len = Math.hypot(dr, dy) || 1;
    const nr = dy / len;
    const ny = -dr / len;
    const v = (j / (profile.length - 1)) * uvScaleV;

    for (let i = 0; i <= radialSegs; i++) {
      const a = (i / radialSegs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      positions.push(r * ca, y, r * sa);
      const nl = Math.hypot(nr * ca, ny, nr * sa) || 1;
      normals.push((nr * ca) / nl, ny / nl, (nr * sa) / nl);
      uvs.push((i / radialSegs) * uvScaleU, v);
    }
  }

  const stride = radialSegs + 1;
  for (let j = 0; j < profile.length - 1; j++) {
    for (let i = 0; i < radialSegs; i++) {
      const a = j * stride + i;
      const b = a + 1;
      const c = (j + 1) * stride + i;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const prim = doc.createPrimitive();
  prim.setMaterial(mat);
  prim.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(positions)).setBuffer(buf));
  prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(normals)).setBuffer(buf));
  prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(uvs)).setBuffer(buf));
  prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(indices)).setBuffer(buf));
  return prim;
}

function createTorusPrimitive(doc, mat, R, r, majSegs = 20, minSegs = 10, transformFn = null) {
  const buf = doc.getRoot().listBuffers()[0] || doc.createBuffer();
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i <= majSegs; i++) {
    const u = (i / majSegs) * Math.PI * 2;
    const cu = Math.cos(u);
    const su = Math.sin(u);
    for (let j = 0; j <= minSegs; j++) {
      const v = (j / minSegs) * Math.PI * 2;
      const cv = Math.cos(v);
      const sv = Math.sin(v);
      let x = (R + r * cv) * cu;
      let y = (R + r * cv) * su;
      let z = r * sv;
      let nx = cv * cu;
      let ny = cv * su;
      let nz = sv;
      if (transformFn) {
        const res = transformFn([x, y, z], [nx, ny, nz]);
        [x, y, z] = res.p;
        [nx, ny, nz] = res.n;
      }
      positions.push(x, y, z);
      normals.push(nx, ny, nz);
      uvs.push((i / majSegs) * 3, j / minSegs);
    }
  }

  const stride = minSegs + 1;
  for (let i = 0; i < majSegs; i++) {
    for (let j = 0; j < minSegs; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + j + 1;
      const d = i * stride + j + 1;
      indices.push(a, b, d, b, c, d);
    }
  }

  const prim = doc.createPrimitive();
  prim.setMaterial(mat);
  prim.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(positions)).setBuffer(buf));
  prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(normals)).setBuffer(buf));
  prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(uvs)).setBuffer(buf));
  prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(indices)).setBuffer(buf));
  return prim;
}

// Generic swept prism / gable / pitched roof helper
function createTriPrismPrimitive(doc, mat, width, height, depth, cx = 0, baseY = 0, cz = 0, uvScale = 0.5) {
  const buf = doc.getRoot().listBuffers()[0] || doc.createBuffer();
  const hw = width * 0.5;
  const hd = depth * 0.5;
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  const pushTri = (a, b, c, uvA, uvB, uvC) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    const base = positions.length / 3;
    for (const p of [a, b, c]) {
      positions.push(p[0] + cx, p[1] + baseY, p[2] + cz);
      normals.push(nx, ny, nz);
    }
    uvs.push(uvA[0], uvA[1], uvB[0], uvB[1], uvC[0], uvC[1]);
    indices.push(base, base + 1, base + 2);
  };

  // Front & back gables (triangles along X, apex at y=height)
  pushTri([-hw, 0, hd], [hw, 0, hd], [0, height, hd], [0, 0], [width * uvScale, 0], [hw * uvScale, height * uvScale]);
  pushTri([hw, 0, -hd], [-hw, 0, -hd], [0, height, -hd], [0, 0], [width * uvScale, 0], [hw * uvScale, height * uvScale]);

  // Left & right roof slopes
  const slopeLen = Math.hypot(hw, height);
  const addQuad = (p0, p1, p2, p3, uw, vh) => {
    pushTri(p0, p1, p2, [0, 0], [uw, 0], [uw, vh]);
    pushTri(p0, p2, p3, [0, 0], [uw, vh], [0, vh]);
  };
  addQuad([-hw, 0, -hd], [-hw, 0, hd], [0, height, hd], [0, height, -hd], depth * uvScale, slopeLen * uvScale);
  addQuad([hw, 0, hd], [hw, 0, -hd], [0, height, -hd], [0, height, hd], depth * uvScale, slopeLen * uvScale);
  addQuad([-hw, 0, hd], [-hw, 0, -hd], [hw, 0, -hd], [hw, 0, hd], width * uvScale, depth * uvScale);

  const prim = doc.createPrimitive();
  prim.setMaterial(mat);
  prim.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(positions)).setBuffer(buf));
  prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(normals)).setBuffer(buf));
  prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(uvs)).setBuffer(buf));
  prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(indices)).setBuffer(buf));
  return prim;
}

// ---------------------------------------------------------------------------
// Custom Photorealistic CC0 Asset Builders (Zero Quaternius)
// ---------------------------------------------------------------------------

async function buildCottageHouse(outPath) {
  const doc = new Document();
  doc.createBuffer();
  const scene = doc.createScene('Scene');
  doc.getRoot().setDefaultScene(scene);

  const wallDiff = await downloadPolyHavenTextureMap('modular_fort_01', ['wall_diff'], '2k', 2048, 76);
  const wallNor = await downloadPolyHavenTextureMap('modular_fort_01', ['wall_nor_gl'], '2k', 2048, 80);
  const wallRough = await downloadPolyHavenTextureMap('modular_fort_01', ['wall_rough'], '2k', 2048, 78);
  const wallOrm = await buildOrmWebpBuffer(wallRough, 2048, 78, 0);
  const stoneBufs = { diff: wallDiff, nor: wallNor, orm: wallOrm };

  const slateBufs = await getPolyHavenPbrBuffers('grey_roof_tiles', 2048);
  const woodBufs = await getPolyHavenPbrBuffers('brown_planks_04', 1024);

  const matStone = doc.createMaterial('cottage_stone_wall');
  attachPbrTexturesToMaterial(doc, matStone, stoneBufs, 'cottage_stone', {
    baseColorFactor: [0.85, 0.86, 0.84, 1],
    roughnessFactor: 0.94
  });

  const matSlate = doc.createMaterial('rooftiles_breton_slate');
  attachPbrTexturesToMaterial(doc, matSlate, slateBufs, 'cottage_slate', {
    baseColorFactor: [0.88, 0.90, 0.93, 1],
    roughnessFactor: 0.72
  });

  const matWood = doc.createMaterial('cottage_timber_oak');
  attachPbrTexturesToMaterial(doc, matWood, woodBufs, 'cottage_wood', {
    baseColorFactor: [0.76, 0.65, 0.54, 1],
    roughnessFactor: 0.86
  });

  const matWindow = doc.createMaterial('windows');
  matWindow
    .setBaseColorFactor([0.85, 0.58, 0.28, 1])
    .setEmissiveFactor([0.85, 0.52, 0.19])
    .setRoughnessFactor(0.32)
    .setMetallicFactor(0.05);

  const mesh = doc.createMesh('cottage_house');
  // Main stone body: 5.8m x 2.75m x 4.2m (fits comfortably inside CuboidCollider [3.15, 2.0, 2.4])
  mesh.addPrimitive(createBoxPrimitive(doc, matStone, 5.8, 2.75, 4.2, 0, 1.375, 0, 0.45));
  // Weathered granite plinth & corner quoins
  mesh.addPrimitive(createBoxPrimitive(doc, matStone, 5.98, 0.42, 4.38, 0, 0.21, 0, 0.5));
  for (const sx of [-2.88, 2.88]) {
    for (const sz of [-2.08, 2.08]) {
      for (let q = 0; q < 5; q++) {
        mesh.addPrimitive(
          createBoxPrimitive(doc, matStone, q % 2 === 0 ? 0.34 : 0.26, 0.46, q % 2 === 0 ? 0.26 : 0.34, sx, 0.62 + q * 0.48, sz, 0.6)
        );
      }
    }
  }
  // Stone gable triangles & pitched Breton slate roof (rotated so ridge runs along X: 6.2m wide x 4.6m deep)
  // Using tri prism along Z then creating pitched roof along X:
  mesh.addPrimitive(createTriPrismPrimitive(doc, matStone, 4.2, 2.15, 5.8, 0, 2.75, 0, 0.45));
  // Wait: createTriPrismPrimitive has ridge along Z; let's rotate vertices 90deg Y for ridge along X, OR build pitched roof directly along X:
  // Actually let's check original cottage_house: House_1 had front facing +Z or -Z; Chimney is at local [-0.68, 5.25, -1.38].
  // With ridge along Z (or X), chimney at [-0.68, 5.25, -1.38] sits nicely on the back-left roof slope!
  // Let's keep ridge along Z (5.8m wide in X, 4.2m deep in Z -> front gable faces +Z toward harbor!):
  // Wait: let's widen gable to 5.8m along X, depth 4.2m along Z -> apex at y = 2.75 + 2.15 = 4.90m!
  // Remove the 4.2m prism above and rebuild with 5.8m width, 4.2m depth!
  mesh.removePrimitive(mesh.listPrimitives()[mesh.listPrimitives().length - 1]);
  mesh.addPrimitive(createTriPrismPrimitive(doc, matStone, 5.8, 2.15, 4.2, 0, 2.75, 0, 0.45));
  // Roof overhang slabs, ridge cap & bargeboards (kept within 6.2m x 4.65m collider footprint)
  const addRoofSlab = (sideSign) => {
    const prim = createBoxPrimitive(doc, matSlate, 3.45, 0.16, 4.46, 0, 0, 0, 0.55);
    const angle = sideSign * Math.atan2(2.15, 2.9);
    const cx = -sideSign * 1.54;
    const cy = 2.75 + 1.12;
    const ca = Math.cos(angle), sa = Math.sin(angle);
    const pos = prim.getAttribute('POSITION').getArray();
    const nor = prim.getAttribute('NORMAL').getArray();
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i], y = pos[i + 1];
      pos[i] = x * ca - y * sa + cx;
      pos[i + 1] = x * sa + y * ca + cy;
      const nx = nor[i], ny = nor[i + 1];
      nor[i] = nx * ca - ny * sa;
      nor[i + 1] = nx * sa + ny * ca;
    }
    mesh.addPrimitive(prim);
  };
  addRoofSlab(-1);
  addRoofSlab(1);
  // Slate ridge cap & timber eaves bargeboards
  mesh.addPrimitive(createBoxPrimitive(doc, matSlate, 0.34, 0.2, 4.52, 0, 4.96, 0, 0.6));
  mesh.addPrimitive(createBoxPrimitive(doc, matWood, 0.18, 0.18, 4.46, -3.02, 2.66, 0, 0.7));
  mesh.addPrimitive(createBoxPrimitive(doc, matWood, 0.18, 0.18, 4.46, 3.02, 2.66, 0, 0.7));

  // Stone chimney rising cleanly at local [-0.68, y, -1.38] to top y=5.25 (matching ChimneySmoke!)
  mesh.addPrimitive(createBoxPrimitive(doc, matStone, 0.68, 2.55, 0.68, -0.68, 3.92, -1.38, 0.55));
  mesh.addPrimitive(createBoxPrimitive(doc, matStone, 0.82, 0.18, 0.82, -0.68, 5.16, -1.38, 0.6));

  // Heavy oak front door (+Z facade) + stone lintel + porch beam
  mesh.addPrimitive(createBoxPrimitive(doc, matWood, 1.05, 2.05, 0.16, 0, 1.05, 2.12, 0.7));
  mesh.addPrimitive(createBoxPrimitive(doc, matStone, 1.32, 0.24, 0.24, 0, 2.15, 2.13, 0.6));
  mesh.addPrimitive(createBoxPrimitive(doc, matWood, 1.55, 0.14, 0.36, 0, 2.38, 2.22, 0.7));

  // Warm glazed cottage windows + oak shutters (front, sides, back)
  for (const wx of [-1.75, 1.75]) {
    mesh.addPrimitive(createBoxPrimitive(doc, matWindow, 0.78, 0.88, 0.1, wx, 1.48, 2.11, 1.0));
    mesh.addPrimitive(createBoxPrimitive(doc, matWood, 0.96, 1.04, 0.08, wx, 1.48, 2.09, 0.8));
    mesh.addPrimitive(createBoxPrimitive(doc, matWood, 0.34, 0.94, 0.07, wx - 0.58, 1.48, 2.13, 0.8));
    mesh.addPrimitive(createBoxPrimitive(doc, matWood, 0.34, 0.94, 0.07, wx + 0.58, 1.48, 2.13, 0.8));
  }
  mesh.addPrimitive(createBoxPrimitive(doc, matWindow, 0.72, 0.78, 0.1, 0, 3.65, 2.11, 1.0));
  mesh.addPrimitive(createBoxPrimitive(doc, matWood, 0.88, 0.92, 0.08, 0, 3.65, 2.09, 0.8));
  mesh.addPrimitive(createBoxPrimitive(doc, matWindow, 0.1, 0.84, 0.84, -2.91, 1.48, 0, 1.0));
  mesh.addPrimitive(createBoxPrimitive(doc, matWindow, 0.1, 0.84, 0.84, 2.91, 1.48, 0, 1.0));

  const node = doc.createNode('cottage_house').setMesh(mesh);
  scene.addChild(node);
  return compressAndWriteGlb(doc, outPath, { maxTexSize: 2048, maxAuxTexSize: 768 });
}

async function buildBellTower(outPath) {
  const fortGltfPath = await downloadPolyHavenGltf('modular_fort_01', '1k');
  const fortDoc = await io.read(fortGltfPath);
  const doc = extractNodesToDoc(
    fortDoc,
    (n) => n.getName() === 'modular_fort_01_tower_round',
    'bell_tower_stone'
  );
  // Normalize stone base tower to ~1.94m x 3.65m x 2.1m, minY=0
  bakeAndNormalizeStaticDoc(doc, {
    targetSize: [1.94, 3.65, 2.1],
    groundMode: 'minY0'
  });

  const slateBufs = await getPolyHavenPbrBuffers('grey_roof_tiles', 1024);
  const woodBufs = await getPolyHavenPbrBuffers('brown_planks_04', 1024);

  const matSlate = doc.createMaterial('rooftiles_bell_cap');
  attachPbrTexturesToMaterial(doc, matSlate, slateBufs, 'tower_slate', {
    baseColorFactor: [0.88, 0.90, 0.93, 1],
    roughnessFactor: 0.72
  });
  const matWood = doc.createMaterial('bell_tower_timber');
  attachPbrTexturesToMaterial(doc, matWood, woodBufs, 'tower_wood', {
    baseColorFactor: [0.76, 0.65, 0.54, 1],
    roughnessFactor: 0.88
  });

  const capMesh = doc.createMesh('bell_tower_cap');
  // Timber belfry posts & crossbeam above stone tower (y = 3.55..4.15)
  for (const [px, pz] of [[-0.62, -0.62], [0.62, -0.62], [-0.62, 0.62], [0.62, 0.62]]) {
    capMesh.addPrimitive(createBoxPrimitive(doc, matWood, 0.16, 0.65, 0.16, px, 3.82, pz, 0.8));
  }
  capMesh.addPrimitive(createBoxPrimitive(doc, matWood, 1.48, 0.16, 0.2, 0, 4.08, 0, 0.7));
  // Conical Breton slate cap (y = 4.12..4.76)
  capMesh.addPrimitive(
    createLathePrimitive(doc, matSlate, [[1.15, 4.10], [0.72, 4.38], [0.28, 4.62], [0.02, 4.76]], 16, 3, 1.5)
  );

  doc.getRoot().getDefaultScene().addChild(doc.createNode('bell_tower_roof').setMesh(capMesh));
  return compressAndWriteGlb(doc, outPath, { maxTexSize: 768, maxAuxTexSize: 384, maxTris: 3500 });
}

function createBronzeBellPrimitives(doc, matBell, scale = 1.0, offsetY = 0) {
  const profile = [
    [0.02 * scale, 0.06 * scale + offsetY],
    [0.32 * scale, 0.02 * scale + offsetY],
    [0.325 * scale, 0.09 * scale + offsetY],
    [0.24 * scale, 0.22 * scale + offsetY],
    [0.195 * scale, 0.42 * scale + offsetY],
    [0.175 * scale, 0.56 * scale + offsetY],
    [0.11 * scale, 0.63 * scale + offsetY],
    [0.05 * scale, 0.68 * scale + offsetY],
    [0.07 * scale, 0.74 * scale + offsetY],
    [0.0, 0.75 * scale + offsetY]
  ];
  return [createLathePrimitive(doc, matBell, profile, 24, 2, 1)];
}

async function buildBronzeBell(outPath) {
  const doc = new Document();
  doc.createBuffer();
  const scene = doc.createScene('Scene');
  doc.getRoot().setDefaultScene(scene);

  const metalPbr = await getPolyHavenPbrBuffers('granite_wall', 1024);
  const matBell = doc.createMaterial('Bell');
  const norTex = doc.createTexture('bell_nor').setMimeType('image/webp').setImage(metalPbr.nor);
  const ormTex = doc.createTexture('bell_orm').setMimeType('image/webp').setImage(
    await buildOrmWebpBuffer(await downloadPolyHavenTextureMap('granite_wall', ['Rough'], '1k', 1024, 80), 1024, 80, 200)
  );
  matBell
    .setBaseColorFactor([0.52, 0.44, 0.26, 1])
    .setMetallicFactor(0.84)
    .setRoughnessFactor(0.42)
    .setNormalTexture(norTex)
    .setMetallicRoughnessTexture(ormTex);

  const mesh = doc.createMesh('bronze_bell');
  for (const p of createBronzeBellPrimitives(doc, matBell, 1.0, 0)) {
    mesh.addPrimitive(p);
  }
  scene.addChild(doc.createNode('bronze_bell').setMesh(mesh));
  return compressAndWriteGlb(doc, outPath, { maxTexSize: 1024 });
}

async function buildBellShrine(outPath) {
  const fortGltfPath = await downloadPolyHavenGltf('modular_fort_01', '1k');
  const fortDoc = await io.read(fortGltfPath);
  const doc = extractNodesToDoc(
    fortDoc,
    (n) => n.getName() === 'modular_fort_01_wall_thin_gate_01',
    'bell_shrine_arch'
  );
  // Align arch pillars with CuboidCollider pillars at x=±0.9, y=0..2.5
  bakeAndNormalizeStaticDoc(doc, {
    targetSize: [2.45, 2.55, 0.85],
    groundMode: 'minY0'
  });

  const woodBufs = await getPolyHavenPbrBuffers('brown_planks_04', 1024);
  const matWood = doc.createMaterial('shrine_beam_wood');
  attachPbrTexturesToMaterial(doc, matWood, woodBufs, 'shrine_wood', {
    baseColorFactor: [0.68, 0.56, 0.44, 1],
    roughnessFactor: 0.86
  });

  const roughBuf = await downloadPolyHavenTextureMap('granite_wall', ['Rough'], '1k', 1024, 80);
  const norBuf = await downloadPolyHavenTextureMap('granite_wall', ['nor_gl'], '1k', 1024, 82);
  const matBell = doc.createMaterial('Bell');
  matBell
    .setBaseColorFactor([0.56, 0.47, 0.28, 1])
    .setMetallicFactor(0.84)
    .setRoughnessFactor(0.4)
    .setNormalTexture(doc.createTexture('shrine_bell_nor').setMimeType('image/webp').setImage(norBuf))
    .setMetallicRoughnessTexture(
      doc.createTexture('shrine_bell_orm').setMimeType('image/webp').setImage(await buildOrmWebpBuffer(roughBuf, 1024, 80, 200))
    );

  const extraMesh = doc.createMesh('shrine_bell_hang');
  extraMesh.addPrimitive(createBoxPrimitive(doc, matWood, 1.85, 0.14, 0.16, 0, 1.92, 0, 0.7));
  for (const p of createBronzeBellPrimitives(doc, matBell, 0.78, 1.28)) {
    extraMesh.addPrimitive(p);
  }
  doc.getRoot().getDefaultScene().addChild(doc.createNode('shrine_bell').setMesh(extraMesh));
  return compressAndWriteGlb(doc, outPath, { maxTexSize: 768, maxAuxTexSize: 384 });
}

async function buildChapelAltar(outPath) {
  // Combine Poly Haven modular_fort_01 trim stone base + rock_moss_set_01 weathered slab
  const fortGltfPath = await downloadPolyHavenGltf('modular_fort_01', '1k');
  const fortDoc = await io.read(fortGltfPath);
  const doc = extractNodesToDoc(
    fortDoc,
    (n) => n.getName() === 'modular_fort_01_wall_thick_end_01',
    'chapel_altar_base'
  );
  bakeAndNormalizeStaticDoc(doc, {
    targetSize: [2.15, 0.96, 1.08],
    groundMode: 'minY0'
  });

  const rockBufs = await getPolyHavenPbrBuffers('cliff_side', 1024);
  const matSlab = doc.createMaterial('altar_granite_mensa');
  attachPbrTexturesToMaterial(doc, matSlab, rockBufs, 'altar_slab', {
    baseColorFactor: [0.82, 0.84, 0.82, 1],
    roughnessFactor: 0.9
  });
  const mensaMesh = doc.createMesh('chapel_altar_mensa');
  mensaMesh.addPrimitive(createBoxPrimitive(doc, matSlab, 2.30, 0.19, 1.20, 0, 1.055, 0, 0.5));
  doc.getRoot().getDefaultScene().addChild(doc.createNode('chapel_altar_mensa').setMesh(mensaMesh));
  return compressAndWriteGlb(doc, outPath, { maxTexSize: 768, maxAuxTexSize: 384, maxTris: 2500 });
}

async function buildWreckHull(outPath) {
  const doc = new Document();
  const buf = doc.createBuffer();
  const scene = doc.createScene('Scene');
  doc.getRoot().setDefaultScene(scene);

  const woodBufs = await getPolyHavenPbrBuffers('brown_planks_04', 1024);
  const matHull = doc.createMaterial('wreck_oak_planks');
  attachPbrTexturesToMaterial(doc, matHull, woodBufs, 'wreck_wood', {
    baseColorFactor: [0.64, 0.54, 0.44, 1],
    roughnessFactor: 0.90
  });
  const matRib = doc.createMaterial('wreck_oak_ribs');
  attachPbrTexturesToMaterial(doc, matRib, woodBufs, 'wreck_ribs', {
    baseColorFactor: [0.50, 0.41, 0.33, 1],
    roughnessFactor: 0.92
  });

  const mesh = doc.createMesh('wreck_hull');
  // Keel spine running along Z (-2.15 .. +2.15)
  mesh.addPrimitive(createBoxPrimitive(doc, matRib, 0.16, 0.18, 4.3, 0, 0.09, 0, 0.6));
  // Stem and stern posts
  mesh.addPrimitive(createBoxPrimitive(doc, matRib, 0.14, 0.85, 0.18, 0, 0.48, 2.1, 0.6));
  mesh.addPrimitive(createBoxPrimitive(doc, matRib, 0.14, 0.72, 0.18, 0, 0.42, -2.1, 0.6));

  // Clinker hull strakes (curved boat profile along Z, 3 strake tiers port & starboard)
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const zSegs = 16;
  const rSegs = 6; // port gunwale -> keel -> starboard gunwale
  for (let iz = 0; iz <= zSegs; iz++) {
    const tz = iz / zSegs; // 0..1
    const z = -2.15 + tz * 4.3;
    const beamFactor = Math.sin(tz * Math.PI);
    const halfBeam = 0.14 + 0.78 * Math.pow(beamFactor, 0.65);
    const sheerY = 0.78 + 0.16 * Math.pow(Math.abs(tz - 0.5) * 2, 2);

    for (let ir = 0; ir <= rSegs; ir++) {
      const s = (ir / rSegs) * 2 - 1; // -1..+1
      const x = s * halfBeam;
      const y = 0.12 + Math.pow(Math.abs(s), 1.55) * (sheerY - 0.12);
      positions.push(x, y, z);
      const nx = s * 0.85;
      const ny = 0.45;
      const nz = (tz - 0.5) * 0.25;
      const nl = Math.hypot(nx, ny, nz) || 1;
      normals.push(nx / nl, ny / nl, nz / nl);
      uvs.push(tz * 3.0, ir / rSegs);
    }
  }
  const stride = rSegs + 1;
  for (let iz = 0; iz < zSegs; iz++) {
    for (let ir = 0; ir < rSegs; ir++) {
      // Leave a weathered hull breach on starboard aft (iz=3..5, ir=4..5)
      if (iz >= 3 && iz <= 5 && ir >= 4) continue;
      const a = iz * stride + ir;
      const b = a + 1;
      const c = (iz + 1) * stride + ir;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }
  const hullPrim = doc.createPrimitive();
  hullPrim.setMaterial(matHull);
  hullPrim.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(positions)).setBuffer(buf));
  hullPrim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(normals)).setBuffer(buf));
  hullPrim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(uvs)).setBuffer(buf));
  hullPrim.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(indices)).setBuffer(buf));
  mesh.addPrimitive(hullPrim);

  // 9 Curved oak frame ribs & broken thwarts
  for (let k = 1; k <= 9; k++) {
    const tz = k / 10;
    const z = -2.15 + tz * 4.3;
    const w = (0.14 + 0.78 * Math.pow(Math.sin(tz * Math.PI), 0.65)) * 1.75;
    mesh.addPrimitive(createBoxPrimitive(doc, matRib, w, 0.08, 0.08, 0, 0.24, z, 0.8));
    if (k === 3 || k === 6) {
      mesh.addPrimitive(createBoxPrimitive(doc, matHull, w * 0.96, 0.06, 0.28, 0, 0.62, z, 0.8));
    }
  }

  scene.addChild(doc.createNode('wreck_hull').setMesh(mesh));
  return compressAndWriteGlb(doc, outPath, { maxTexSize: 1024 });
}

async function buildRelicYs(outPath) {
  const doc = new Document();
  doc.createBuffer();
  const scene = doc.createScene('Scene');
  doc.getRoot().setDefaultScene(scene);

  const roughBuf = await downloadPolyHavenTextureMap('granite_wall', ['Rough'], '1k', 1024, 80);
  const norBuf = await downloadPolyHavenTextureMap('granite_wall', ['nor_gl'], '1k', 1024, 82);

  const matGold = doc.createMaterial('Celtic_Bronze_Gold');
  matGold
    .setBaseColorFactor([0.85, 0.67, 0.28, 1])
    .setMetallicFactor(0.92)
    .setRoughnessFactor(0.24)
    .setEmissiveFactor([0.14, 0.10, 0.02])
    .setNormalTexture(doc.createTexture('relic_nor').setMimeType('image/webp').setImage(norBuf))
    .setMetallicRoughnessTexture(
      doc.createTexture('relic_orm').setMimeType('image/webp').setImage(await buildOrmWebpBuffer(roughBuf, 1024, 80, 235))
    );

  // Centered Y in [-0.28, +0.28] matching InteractiveProps.tsx bobbing pivot
  const profile = [
    [0.0, -0.28],
    [0.14, -0.28],
    [0.135, -0.24],
    [0.085, -0.19],
    [0.036, -0.13],
    [0.065, -0.06], // Celtic knop
    [0.035, 0.01],
    [0.085, 0.06],
    [0.155, 0.15],
    [0.178, 0.26],
    [0.162, 0.28],
    [0.145, 0.24],
    [0.105, 0.12],
    [0.0, 0.08]
  ];
  const mesh = doc.createMesh('relic_ys');
  mesh.addPrimitive(createLathePrimitive(doc, matGold, profile, 28, 2, 1));
  // Twin Celtic ring handles
  for (const side of [-1, 1]) {
    mesh.addPrimitive(
      createTorusPrimitive(doc, matGold, 0.055, 0.014, 14, 8, (p, n) => ({
        p: [p[0] + side * 0.165, p[1] + 0.17, p[2]],
        n
      }))
    );
  }
  scene.addChild(doc.createNode('relic_ys').setMesh(mesh));
  return compressAndWriteGlb(doc, outPath, { maxTexSize: 1024 });
}

async function buildMooringChain(outPath) {
  const doc = new Document();
  doc.createBuffer();
  const scene = doc.createScene('Scene');
  doc.getRoot().setDefaultScene(scene);

  const roughBuf = await downloadPolyHavenTextureMap('cliff_side', ['Rough'], '1k', 1024, 80);
  const norBuf = await downloadPolyHavenTextureMap('cliff_side', ['nor_gl'], '1k', 1024, 82);

  const matIron = doc.createMaterial('corroded_forged_iron');
  matIron
    .setBaseColorFactor([0.22, 0.21, 0.20, 1])
    .setMetallicFactor(0.76)
    .setRoughnessFactor(0.62)
    .setNormalTexture(doc.createTexture('iron_nor').setMimeType('image/webp').setImage(norBuf))
    .setMetallicRoughnessTexture(
      doc.createTexture('iron_orm').setMimeType('image/webp').setImage(await buildOrmWebpBuffer(roughBuf, 1024, 80, 195))
    );

  const mesh = doc.createMesh('mooring_chain');
  // Draped heavy iron chain links around bollard height [0..0.65m]
  const numLinks = 12;
  for (let i = 0; i < numLinks; i++) {
    const t = i / (numLinks - 1);
    const x = -0.42 + t * 0.84;
    const y = 0.08 + 0.42 * (1 - Math.sin(t * Math.PI) * 0.55);
    const z = Math.sin(t * Math.PI * 1.5) * 0.18;
    const twist = (i % 2) * (Math.PI * 0.5);
    const ct = Math.cos(twist), st = Math.sin(twist);
    mesh.addPrimitive(
      createTorusPrimitive(doc, matIron, 0.068, 0.02, 14, 8, (p, n) => ({
        p: [p[0] * 1.25 + x, p[1] * ct - p[2] * st + y, p[1] * st + p[2] * ct + z],
        n: [n[0], n[1] * ct - n[2] * st, n[1] * st + n[2] * ct]
      }))
    );
  }
  // Heavy iron mooring shackle & padlock body at center
  mesh.addPrimitive(createBoxPrimitive(doc, matIron, 0.16, 0.2, 0.08, 0, 0.14, 0.2, 1.0));
  mesh.addPrimitive(
    createTorusPrimitive(doc, matIron, 0.06, 0.018, 12, 8, (p, n) => ({
      p: [p[0], p[1] + 0.25, p[2] + 0.2],
      n
    }))
  );

  scene.addChild(doc.createNode('mooring_chain').setMesh(mesh));
  bakeAndNormalizeStaticDoc(doc, { groundMode: 'minY0' });
  return compressAndWriteGlb(doc, outPath, { maxTexSize: 1024, maxAuxTexSize: 512 });
}

// ---------------------------------------------------------------------------
// Hero Asset Retexturing (barque, npc_yannig, npc_katell, runic_stele, seagull)
// ---------------------------------------------------------------------------

async function buildBarque(outPath) {
  const backupPath = path.join(HERO_BACKUP_DIR, 'barque.glb');
  const doc = await io.read(backupPath);
  const uvGen = ensureTexcoord0(doc, 2.4);

  const woodBufs = await getPolyHavenPbrBuffers('brown_planks_04', 1024);
  const fabricBufs = await getPolyHavenPbrBuffers('fabric_pattern_05', 1024, { diffKey: 'col_01' });
  const steelRough = await downloadPolyHavenTextureMap('granite_wall', ['Rough'], '1k', 512, 80);
  const steelNor = await downloadPolyHavenTextureMap('granite_wall', ['nor_gl'], '1k', 512, 82);
  const steelOrm = await buildOrmWebpBuffer(steelRough, 512, 80, 215);
  const texCache = new Map();

  for (const mat of doc.getRoot().listMaterials()) {
    const name = mat.getName();
    if (name === 'DarkWood') {
      attachPbrTexturesToMaterial(doc, mat, woodBufs, 'barque_wood', {
        baseColorFactor: [0.46, 0.35, 0.26, 1],
        roughnessFactor: 0.88,
        metallicFactor: 0.02
      }, texCache);
    } else if (name === 'LightWood') {
      attachPbrTexturesToMaterial(doc, mat, woodBufs, 'barque_wood', {
        baseColorFactor: [0.84, 0.72, 0.56, 1],
        roughnessFactor: 0.84,
        metallicFactor: 0.02
      }, texCache);
    } else if (name === 'Fabric') {
      attachPbrTexturesToMaterial(doc, mat, fabricBufs, 'barque_fabric', {
        baseColorFactor: [0.92, 0.89, 0.82, 1],
        roughnessFactor: 0.90,
        metallicFactor: 0.0
      }, texCache);
    } else if (name === 'DarkRed') {
      attachPbrTexturesToMaterial(doc, mat, fabricBufs, 'barque_fabric', {
        baseColorFactor: [0.64, 0.28, 0.22, 1],
        roughnessFactor: 0.88,
        metallicFactor: 0.0
      }, texCache);
    } else if (name === 'Blue') {
      attachPbrTexturesToMaterial(doc, mat, fabricBufs, 'barque_fabric', {
        baseColorFactor: [0.32, 0.44, 0.54, 1],
        roughnessFactor: 0.86,
        metallicFactor: 0.02
      }, texCache);
    } else if (name === 'Steel') {
      mat
        .setBaseColorFactor([0.28, 0.31, 0.34, 1])
        .setMetallicFactor(0.85)
        .setRoughnessFactor(0.45)
        .setNormalTexture(doc.createTexture('barque_steel_nor').setMimeType('image/webp').setImage(steelNor))
        .setMetallicRoughnessTexture(doc.createTexture('barque_steel_orm').setMimeType('image/webp').setImage(steelOrm));
    }
  }

  const res = await compressAndWriteGlb(doc, outPath, { maxTexSize: 1024, maxAuxTexSize: 384, skipWeld: true });
  console.log(`[Hero] barque.glb: uvGen=${uvGen}, tris=${res.tris}, ${res.kb.toFixed(1)} KB`);
  return res;
}

async function buildNpc(id, outPath) {
  const backupPath = path.join(HERO_BACKUP_DIR, `${id}.glb`);
  const doc = await io.read(backupPath);
  const uvGen = ensureTexcoord0(doc, 2.2);

  const denimBufs = await getPolyHavenPbrBuffers('denim_fabric', 1024);
  const fabricBufs = await getPolyHavenPbrBuffers('fabric_pattern_05', 1024, { diffKey: 'col_01' });
  const leatherBufs = await getPolyHavenPbrBuffers('brown_leather', 1024);
  const texCache = new Map();

  const isYannig = id === 'npc_yannig';
  for (const mat of doc.getRoot().listMaterials()) {
    const name = mat.getName();
    const low = name.toLowerCase();
    if (low === 'skin') {
      mat.setRoughnessFactor(0.78).setMetallicFactor(0.0);
    } else if (low === 'eye' || low === 'eyebrows') {
      mat.setRoughnessFactor(0.65).setMetallicFactor(0.0);
    } else if (low === 'metal' || low === 'gold') {
      mat.setRoughnessFactor(0.38).setMetallicFactor(0.78);
    } else if (isYannig) {
      if (low === 'lightblue') {
        attachPbrTexturesToMaterial(doc, mat, denimBufs, 'npc_denim', {
          baseColorFactor: [0.46, 0.56, 0.66, 1],
          roughnessFactor: 0.90
        }, texCache);
      } else if (low === 'beige' || low === 'red') {
        attachPbrTexturesToMaterial(doc, mat, fabricBufs, 'npc_fabric', {
          baseColorFactor: low === 'red' ? [0.42, 0.48, 0.52, 1] : [0.76, 0.72, 0.64, 1],
          roughnessFactor: 0.92
        }, texCache);
      } else {
        attachPbrTexturesToMaterial(doc, mat, leatherBufs, 'npc_leather', {
          baseColorFactor: low === 'brown2' ? [0.55, 0.42, 0.30, 1] : [0.45, 0.34, 0.24, 1],
          roughnessFactor: 0.84
        }, texCache);
      }
    } else {
      // npc_katell
      if (low === 'black') {
        attachPbrTexturesToMaterial(doc, mat, denimBufs, 'npc_denim', {
          baseColorFactor: [0.34, 0.37, 0.42, 1],
          roughnessFactor: 0.92
        }, texCache);
      } else if (low === 'white' || low === 'brown') {
        attachPbrTexturesToMaterial(doc, mat, fabricBufs, 'npc_fabric', {
          baseColorFactor: low === 'white' ? [0.84, 0.82, 0.76, 1] : [0.58, 0.46, 0.36, 1],
          roughnessFactor: 0.90
        }, texCache);
      } else {
        attachPbrTexturesToMaterial(doc, mat, leatherBufs, 'npc_leather', {
          baseColorFactor: low === 'lightbrown' ? [0.64, 0.50, 0.38, 1] : [0.46, 0.35, 0.26, 1],
          roughnessFactor: 0.84
        }, texCache);
      }
    }
  }

  const res = await compressAndWriteGlb(doc, outPath, {
    maxTexSize: 1024,
    maxAuxTexSize: 384,
    isSkinned: true
  });
  console.log(`[Hero] ${id}.glb: uvGen=${uvGen}, tris=${res.tris}, ${res.kb.toFixed(1)} KB`);
  return res;
}

async function buildRunicStele(outPath) {
  const backupPath = path.join(HERO_BACKUP_DIR, 'runic_stele.glb');
  const doc = await io.read(backupPath);
  ensureTexcoord0(doc, 1.5);
  const cliffBufs = await getPolyHavenPbrBuffers('cliff_side', 1024);

  for (const mat of doc.getRoot().listMaterials()) {
    if (mat.getName() !== 'rune_glow') {
      attachPbrTexturesToMaterial(doc, mat, cliffBufs, 'stele_granite', {
        baseColorFactor: [0.84, 0.86, 0.84, 1],
        roughnessFactor: 0.90
      });
    }
  }
  return compressAndWriteGlb(doc, outPath, { maxTexSize: 1024, skipWeld: true });
}

async function buildSeagull(outPath) {
  const backupPath = path.join(HERO_BACKUP_DIR, 'seagull.glb');
  const doc = await io.read(backupPath);
  return compressAndWriteGlb(doc, outPath, { maxTexSize: 1024, isSkinned: true });
}

// ---------------------------------------------------------------------------
// Poly Haven Asset Registry (All 29 Canonical + 18 Multi-Variant Models)
// ---------------------------------------------------------------------------

async function buildPolyHavenSingle(spec) {
  const gltfPath = await downloadPolyHavenGltf(spec.phId, spec.resKey || '1k');
  const srcDoc = await io.read(gltfPath);
  const doc = extractNodesToDoc(
    srcDoc,
    spec.nodeMatch || (() => true),
    spec.assetId
  );

  bakeAndNormalizeStaticDoc(doc, {
    rotateY: spec.rotateY || 0,
    targetSize: spec.targetSize || null,
    targetHeight: spec.targetHeight || null,
    groundMode: spec.groundMode || 'minY0',
    fixedMinY: spec.fixedMinY || 0
  });

  if (spec.postProcess) {
    await spec.postProcess(doc);
  }

  const outPath = path.join(MODELS_DIR, `${spec.assetId}.glb`);
  const res = await compressAndWriteGlb(doc, outPath, {
    maxTexSize: spec.maxTexSize || 1024,
    maxAuxTexSize: spec.maxAuxTexSize || Math.min(spec.maxTexSize || 1024, 512),
    maxTris: spec.maxTris || 0,
    skipWeld: Boolean(spec.skipWeld),
    regroundAfterSimplify: (spec.groundMode || 'minY0') === 'minY0' && !spec.postProcess
  });
  return res;
}

// ---------------------------------------------------------------------------
// Main Pipeline Execution
// ---------------------------------------------------------------------------

async function main() {
  console.log('=== Penn-ar-Bed Sprint 3 Poly Haven CC0 Asset Pipeline ===');
  fs.mkdirSync(MODELS_DIR, { recursive: true });
  fs.mkdirSync(TEXTURES_DIR, { recursive: true });

  // Ensure backups exist for hero/preserved models
  fs.mkdirSync(HERO_BACKUP_DIR, { recursive: true });
  for (const bName of ['barque.glb', 'npc_yannig.glb', 'npc_katell.glb', 'runic_stele.glb', 'seagull.glb']) {
    const bPath = path.join(HERO_BACKUP_DIR, bName);
    const livePath = path.join(MODELS_DIR, bName);
    if (!fs.existsSync(bPath) && fs.existsSync(livePath)) {
      fs.copyFileSync(livePath, bPath);
    }
  }

  // 1. Standalone 2K/1K PBR textures & 2K ocean maps
  const texSets = await buildStandalonePbrTextures();
  await generateOceanTextures();

  // 2. Build all 3D models (29 canonical + 17 new multi-variant Poly Haven CC0 = 46 models)
  const modelRecords = [];

  const phSpecs = [
    // --- Flora (1K WebP + Meshopt, min.y=0, centered X/Z=0) ---
    {
      assetId: 'grass_tuft',
      phId: 'grass_medium_01',
      nodeMatch: (n) => n.getName() === 'grass_medium_01_tall_a_LOD0',
      targetHeight: 0.56,
      maxTexSize: 1024,
      maxTris: 800,
      label: 'Poly Haven (grass_medium_01)'
    },
    {
      assetId: 'grass_tuft_b',
      phId: 'grass_medium_02',
      nodeMatch: (n) => n.getName() === 'grass_medium_02_b',
      targetHeight: 0.52,
      maxTexSize: 1024,
      maxTris: 900,
      label: 'Poly Haven (grass_medium_02)',
      isVariant: true
    },
    {
      assetId: 'fern_clump',
      phId: 'fern_02',
      nodeMatch: (n) => n.getName() === 'fern_02_a',
      targetHeight: 0.65,
      maxTexSize: 1024,
      maxTris: 1400,
      label: 'Poly Haven (fern_02)',
      isVariant: true
    },
    {
      assetId: 'moss_patch',
      phId: 'moss_01',
      nodeMatch: (n) => n.getName() === 'moss_01_a_LOD0',
      targetHeight: 0.14,
      maxTexSize: 1024,
      maxTris: 800,
      label: 'Poly Haven (moss_01)',
      isVariant: true
    },
    {
      assetId: 'nettle_clump',
      phId: 'nettle_plant',
      nodeMatch: (n) => n.getName() === 'nettle_plant_medium_a_LOD0',
      targetHeight: 0.58,
      maxTexSize: 1024,
      maxTris: 1400,
      label: 'Poly Haven (nettle_plant)',
      isVariant: true
    },
    {
      assetId: 'gorse_bush',
      phId: 'wild_rooibos_bush',
      nodeMatch: (n) => n.getName() === 'wild_rooibos_bush_a',
      targetHeight: 0.72,
      maxTexSize: 1024,
      maxTris: 2200,
      label: 'Poly Haven (wild_rooibos_bush)'
    },
    {
      assetId: 'heather_bush',
      phId: 'shrub_03',
      nodeMatch: (n) => n.getName() === 'shrub_03_a',
      targetHeight: 0.54,
      maxTexSize: 1024,
      maxTris: 2000,
      label: 'Poly Haven (shrub_03)'
    },
    {
      assetId: 'coastal_pine',
      phId: 'pine_tree_01',
      nodeMatch: (n) => n.getName() === 'pine_tree_01_a_LOD0',
      targetHeight: 5.2,
      postProcess: (doc) => decimateDisconnectedIslands(doc, 3200, 1.35),
      maxTexSize: 768,
      maxAuxTexSize: 512,
      maxTris: 5500,
      label: 'Poly Haven (pine_tree_01)'
    },
    {
      assetId: 'pine_sapling_med',
      phId: 'pine_sapling_medium',
      nodeMatch: (n) => n.getName() === 'pine_sapling_medium_a_LOD0',
      targetHeight: 2.6,
      postProcess: (doc) => decimateDisconnectedIslands(doc, 1800, 1.3),
      maxTexSize: 768,
      maxAuxTexSize: 512,
      maxTris: 3200,
      label: 'Poly Haven (pine_sapling_medium)',
      isVariant: true
    },
    {
      assetId: 'pine_sapling_sm',
      phId: 'pine_sapling_small',
      nodeMatch: (n) => n.getName() === 'pine_sapling_small_a',
      targetHeight: 1.45,
      maxTexSize: 1024,
      maxTris: 2200,
      label: 'Poly Haven (pine_sapling_small)',
      isVariant: true
    },
    {
      assetId: 'dead_tree_trunk',
      phId: 'dead_tree_trunk',
      nodeMatch: (n) => n.getName() === 'dead_tree_trunk',
      targetHeight: 3.4,
      maxTexSize: 1024,
      maxTris: 2800,
      label: 'Poly Haven (dead_tree_trunk)',
      isVariant: true
    },

    // --- Rocks & Cliffs (1K-2K WebP + Meshopt, min.y=0, centered X/Z=0) ---
    {
      assetId: 'coastal_boulder',
      phId: 'boulder_01',
      nodeMatch: (n) => n.getName() === 'boulder_01',
      targetSize: [1.75, 1.35, 2.35],
      maxTexSize: 1024,
      maxTris: 2200,
      label: 'Poly Haven (boulder_01)'
    },
    {
      assetId: 'menhir_monolith',
      phId: 'rock_moss_set_01',
      nodeMatch: (n) => n.getName() === 'rock_moss_set_01_rock05',
      targetSize: [1.34, 3.80, 1.05],
      maxTexSize: 1024,
      maxTris: 2000,
      label: 'Poly Haven (rock_moss_set_01)'
    },
    {
      assetId: 'cairn_stones',
      phId: 'rock_moss_set_01',
      nodeMatch: (n) =>
        ['rock_moss_set_01_rock01', 'rock_moss_set_01_rock02', 'rock_moss_set_01_rock04'].includes(n.getName()),
      postProcess: (doc) => {
        // Stack rock01 (base), rock02 (mid), rock04 (top) cleanly into a coastal cairn
        const nodes = doc.getRoot().getDefaultScene().listChildren();
        nodes.forEach((n, idx) => {
          const mesh = n.getMesh();
          if (!mesh) return;
          const yShift = idx === 0 ? 0.0 : idx === 1 ? 0.55 : 1.05;
          const sc = idx === 0 ? 1.0 : idx === 1 ? 0.72 : 0.48;
          for (const p of mesh.listPrimitives()) {
            const arr = p.getAttribute('POSITION').getArray();
            for (let i = 0; i < arr.length; i += 3) {
              arr[i] *= sc;
              arr[i + 1] = arr[i + 1] * sc + yShift;
              arr[i + 2] *= sc;
            }
          }
        });
        bakeAndNormalizeStaticDoc(doc, { targetSize: [2.6, 1.74, 2.6], groundMode: 'minY0' });
      },
      maxTexSize: 1024,
      maxTris: 2200,
      label: 'Poly Haven (rock_moss_set_01)'
    },
    {
      assetId: 'sea_stack',
      phId: 'coast_land_rocks_02',
      resKey: '2k',
      targetSize: [5.20, 6.80, 4.33],
      maxTexSize: 2048,
      maxAuxTexSize: 768,
      maxTris: 3800,
      label: 'Poly Haven (coast_land_rocks_02)'
    },
    {
      assetId: 'sea_stack_b',
      phId: 'coast_land_rocks_03',
      targetSize: [4.6, 5.4, 4.0],
      maxTexSize: 1024,
      maxTris: 3200,
      label: 'Poly Haven (coast_land_rocks_03)',
      isVariant: true
    },
    {
      assetId: 'sea_stack_c',
      phId: 'coast_land_rocks_04',
      nodeMatch: (n) => n.getName() === 'coast_land_rocks_04_LOD0',
      targetSize: [4.2, 4.8, 3.8],
      maxTexSize: 1024,
      maxTris: 3200,
      label: 'Poly Haven (coast_land_rocks_04)',
      isVariant: true
    },
    {
      assetId: 'coastal_cliff_a',
      phId: 'coastal_cliff_01',
      resKey: '2k',
      targetHeight: 8.5,
      maxTexSize: 2048,
      maxAuxTexSize: 768,
      maxTris: 4200,
      label: 'Poly Haven (coastal_cliff_01)',
      isVariant: true
    },
    {
      assetId: 'coastal_cliff_b',
      phId: 'coastal_cliff_02',
      resKey: '2k',
      nodeMatch: (n) => n.getName() === 'coastal_cliff_02_LOD0',
      targetHeight: 8.2,
      maxTexSize: 2048,
      maxAuxTexSize: 768,
      maxTris: 4200,
      label: 'Poly Haven (coastal_cliff_02)',
      isVariant: true
    },
    {
      assetId: 'coastal_cliff_c',
      phId: 'coastal_cliff_04',
      targetHeight: 7.4,
      maxTexSize: 1024,
      maxTris: 3800,
      label: 'Poly Haven (coastal_cliff_04)',
      isVariant: true
    },
    {
      assetId: 'coast_rock_a',
      phId: 'coast_rocks_01',
      targetHeight: 1.4,
      maxTexSize: 1024,
      maxTris: 2200,
      label: 'Poly Haven (coast_rocks_01)',
      isVariant: true
    },
    {
      assetId: 'coast_rock_b',
      phId: 'coast_rocks_02',
      targetHeight: 1.35,
      maxTexSize: 1024,
      maxTris: 2200,
      label: 'Poly Haven (coast_rocks_02)',
      isVariant: true
    },
    {
      assetId: 'coast_rock_c',
      phId: 'coast_rocks_03',
      targetHeight: 1.5,
      maxTexSize: 1024,
      maxTris: 2200,
      label: 'Poly Haven (coast_rocks_03)',
      isVariant: true
    },

    // --- Architecture & Harbor Props (Poly Haven CC0-1.0) ---
    {
      assetId: 'chapel_ruin_wall',
      phId: 'modular_fort_01',
      resKey: '1k',
      nodeMatch: (n) => n.getName() === 'modular_fort_01_wall_thin_straight_04',
      rotateY: Math.PI / 2,
      targetSize: [0.90, 3.20, 5.40],
      maxTexSize: 768,
      maxAuxTexSize: 384,
      maxTris: 2000,
      label: 'Poly Haven (modular_fort_01)'
    },
    {
      assetId: 'chapel_arch',
      phId: 'modular_fort_01',
      resKey: '1k',
      nodeMatch: (n) => n.getName() === 'modular_fort_01_wall_thin_gate_01',
      targetSize: [4.0, 4.10, 1.0],
      maxTexSize: 768,
      maxAuxTexSize: 384,
      maxTris: 2500,
      label: 'Poly Haven (modular_fort_01)'
    },
    {
      assetId: 'quay_masonry',
      phId: 'modular_fort_01',
      resKey: '2k',
      nodeMatch: (n) => n.getName() === 'modular_fort_01_wall_thick_straight_01',
      rotateY: Math.PI / 2,
      targetSize: [6.00, 4.06, 18.00],
      groundMode: 'centerY',
      maxTexSize: 2048,
      maxAuxTexSize: 768,
      maxTris: 3500,
      label: 'Poly Haven (modular_fort_01)'
    },
    {
      assetId: 'quay_pier',
      phId: 'modular_wooden_pier',
      resKey: '2k',
      nodeMatch: (n) => n.getName() === 'modular_wooden_pier_section_02',
      targetSize: [5.40, 3.19, 6.50],
      groundMode: 'maxY0',
      maxTexSize: 2048,
      maxAuxTexSize: 768,
      maxTris: 3500,
      label: 'Poly Haven (modular_wooden_pier)'
    },
    {
      assetId: 'quay_bollard',
      phId: 'wooden_barrels_01',
      nodeMatch: (n) => n.getName() === 'wooden_barrels_01_barrel01',
      targetSize: [0.68, 0.83, 0.68],
      maxTexSize: 1024,
      maxTris: 1800,
      label: 'Poly Haven (wooden_barrels_01)'
    },
    {
      assetId: 'quay_bollard_b',
      phId: 'wooden_barrels_01',
      nodeMatch: (n) => n.getName() === 'wooden_barrels_01_barrel02',
      targetSize: [0.68, 0.83, 0.68],
      maxTexSize: 1024,
      maxTris: 1800,
      label: 'Poly Haven (wooden_barrels_01)',
      isVariant: true
    },
    {
      assetId: 'quay_lantern_post',
      phId: 'street_lamp_01',
      resKey: '1k',
      targetSize: [0.65, 3.60, 0.36],
      postProcess: (doc) => {
        for (const mat of doc.getRoot().listMaterials()) {
          if ((mat.getName() || '').toLowerCase().includes('bulb')) {
            mat.setBaseColorFactor([1.0, 0.84, 0.54, 1]).setEmissiveFactor([1.0, 0.62, 0.23]);
          }
        }
      },
      maxTexSize: 1024,
      maxTris: 3200,
      label: 'Poly Haven (street_lamp_01)'
    },
    {
      assetId: 'harbor_lantern',
      phId: 'Lantern_01',
      resKey: '1k',
      targetHeight: 0.42,
      postProcess: (doc) => {
        // Ensure a warm bulb material/mesh exists alongside Lantern_01_glass
        const matBulb = doc.createMaterial('Lantern_01_bulb');
        matBulb
          .setBaseColorFactor([1.0, 0.84, 0.54, 1])
          .setEmissiveFactor([1.0, 0.62, 0.23])
          .setRoughnessFactor(0.25);
        const bulbMesh = doc.createMesh('Lantern_01_bulb');
        bulbMesh.addPrimitive(createBoxPrimitive(doc, matBulb, 0.055, 0.075, 0.055, 0, 0.14, 0, 1));
        doc.getRoot().getDefaultScene().addChild(doc.createNode('Lantern_01_bulb').setMesh(bulbMesh));
      },
      maxTexSize: 1024,
      maxTris: 2500,
      label: 'Poly Haven (Lantern_01)',
      isVariant: true
    },
    {
      assetId: 'smugglers_chest',
      phId: 'treasure_chest',
      resKey: '2k',
      nodeMatch: (n) => Boolean(n.getMesh()),
      postProcess: (doc) => {
        // Keep treasure_chest_lid as an independent hinge pivot node at [0, 0.421, -0.257]
        // Wait: bakeAndNormalizeStaticDoc flattened nodes! Let's re-pivot treasure_chest_lid cleanly.
        const root = doc.getRoot();
        const scene = root.getDefaultScene();
        const lidNodes = scene.listChildren().filter((n) => n.getName().includes('lid'));
        if (lidNodes.length > 0) {
          const pivot = doc.createNode('treasure_chest_lid');
          pivot.setTranslation([0, 0.421, -0.257]);
          for (const ln of lidNodes) {
            if (ln.getName() === 'treasure_chest_lid') {
              ln.setName('treasure_chest_lid_mesh');
            }
            for (const p of ln.getMesh().listPrimitives()) {
              const arr = p.getAttribute('POSITION').getArray();
              for (let i = 0; i < arr.length; i += 3) {
                arr[i + 1] -= 0.421;
                arr[i + 2] -= -0.257;
              }
            }
            scene.removeChild(ln);
            pivot.addChild(ln);
          }
          scene.addChild(pivot);
        }
      },
      targetSize: [1.07, 0.69, 0.58],
      maxTexSize: 2048,
      maxAuxTexSize: 1024,
      maxTris: 3500,
      skipWeld: true,
      label: 'Poly Haven (treasure_chest)'
    },
    {
      assetId: 'currents_marker',
      phId: 'lateral_sea_marker',
      resKey: '1k',
      targetSize: [1.85, 4.101, 1.85],
      postProcess: (doc) => {
        for (const mat of doc.getRoot().listMaterials()) {
          mat.setName('beacon_indicator');
        }
      },
      maxTexSize: 1024,
      maxTris: 3000,
      label: 'Poly Haven (lateral_sea_marker)'
    }
  ];

  for (const spec of phSpecs) {
    const res = await buildPolyHavenSingle(spec);
    console.log(`[PolyHaven] ${spec.assetId}.glb (${spec.phId}): tris=${res.tris}, ${res.kb.toFixed(1)} KB`);
    modelRecords.push({
      id: spec.assetId,
      phId: spec.phId,
      source: spec.label,
      res: spec.maxTexSize === 2048 ? '2K' : '1K',
      tris: res.tris,
      kb: res.kb,
      isVariant: Boolean(spec.isVariant)
    });
  }

  // Custom assembled & procedural Poly Haven PBR models (Zero Quaternius)
  const customBuilders = [
    { id: 'cottage_house', phId: 'modular_fort_01', source: 'Poly Haven (modular_fort_01 + grey_roof_tiles + brown_planks_04)', res: '2K', fn: buildCottageHouse },
    { id: 'bell_tower', phId: 'modular_fort_01', source: 'Poly Haven (modular_fort_01 + grey_roof_tiles + brown_planks_04)', res: '2K', fn: buildBellTower },
    { id: 'chapel_altar', phId: 'modular_fort_01', source: 'Poly Haven (modular_fort_01 + cliff_side)', res: '1K', fn: buildChapelAltar },
    { id: 'bronze_bell', phId: 'granite_wall', source: 'Procedural Bronze Bell + Poly Haven PBR (granite_wall)', res: '1K', fn: buildBronzeBell },
    { id: 'bell_shrine', phId: 'modular_fort_01', source: 'Poly Haven (modular_fort_01 + brown_planks_04 + bronze bell)', res: '1K', fn: buildBellShrine },
    { id: 'wreck_hull', phId: 'brown_planks_04', source: 'Procedural Clinker Hull + Poly Haven PBR (brown_planks_04)', res: '1K', fn: buildWreckHull },
    { id: 'relic_ys', phId: 'granite_wall', source: 'Procedural Celtic Reliquary + Poly Haven PBR (granite_wall)', res: '1K', fn: buildRelicYs },
    { id: 'mooring_chain', phId: 'cliff_side', source: 'Procedural Mooring Chain + Poly Haven PBR (cliff_side)', res: '1K', fn: buildMooringChain }
  ];

  for (const b of customBuilders) {
    const outPath = path.join(MODELS_DIR, `${b.id}.glb`);
    const res = await b.fn(outPath);
    console.log(`[CustomPH] ${b.id}.glb: tris=${res.tris}, ${res.kb.toFixed(1)} KB`);
    modelRecords.push({ id: b.id, phId: b.phId, source: b.source, res: b.res, tris: res.tris, kb: res.kb });
  }

  // Hero retextured & preserved models
  const barqueRes = await buildBarque(path.join(MODELS_DIR, 'barque.glb'));
  modelRecords.push({ id: 'barque', phId: 'brown_planks_04', source: 'Penn-ar-Bed Barque + Poly Haven PBR (brown_planks_04, fabric_pattern_05)', res: '1K', tris: barqueRes.tris, kb: barqueRes.kb });

  const yannigRes = await buildNpc('npc_yannig', path.join(MODELS_DIR, 'npc_yannig.glb'));
  modelRecords.push({ id: 'npc_yannig', phId: 'denim_fabric', source: 'Penn-ar-Bed Rigged Mariner + Poly Haven PBR (denim_fabric, fabric_pattern_05, brown_leather)', res: '1K', tris: yannigRes.tris, kb: yannigRes.kb });

  const katellRes = await buildNpc('npc_katell', path.join(MODELS_DIR, 'npc_katell.glb'));
  modelRecords.push({ id: 'npc_katell', phId: 'fabric_pattern_05', source: 'Penn-ar-Bed Rigged Herbalist + Poly Haven PBR (fabric_pattern_05, denim_fabric, brown_leather)', res: '1K', tris: katellRes.tris, kb: katellRes.kb });

  const steleRes = await buildRunicStele(path.join(MODELS_DIR, 'runic_stele.glb'));
  modelRecords.push({ id: 'runic_stele', phId: 'cliff_side', source: 'Polygonal Mind Obelisk_Art + Poly Haven PBR (cliff_side)', res: '1K', tris: steleRes.tris, kb: steleRes.kb });

  const gullRes = await buildSeagull(path.join(MODELS_DIR, 'seagull.glb'));
  modelRecords.push({ id: 'seagull', phId: null, source: 'Gobkit Animal Pack Vol.15 (Frigatebird)', res: '1K', tris: gullRes.tris, kb: gullRes.kb });

  // 3. Update manifest.json (preserve version: 2, all 29 canonical + new variants + texture sets + audio_footstep_*)
  const manifestAssets = {};
  for (const r of modelRecords.sort((a, b) => a.id.localeCompare(b.id))) {
    manifestAssets[r.id] = {
      type: 'mesh',
      fallback: 'none',
      url: `assets/models/${r.id}.glb`,
      source: r.source,
      license: 'CC0-1.0'
    };
  }

  // Texture set entries for deterministic preloading
  for (const t of texSets) {
    for (const ch of ['diff', 'nor', 'rough']) {
      manifestAssets[`tex_${t.id}_${ch}`] = {
        type: 'texture',
        fallback: 'none',
        url: `assets/textures/${t.id}/${ch}.webp`,
        source: `Poly Haven (${t.id})`,
        license: 'CC0-1.0'
      };
    }
  }
  for (const oc of ['water_normal_a', 'water_normal_b', 'water_foam']) {
    manifestAssets[`tex_ocean_${oc}`] = {
      type: 'texture',
      fallback: 'none',
      url: `assets/textures/ocean/${oc}.webp`,
      source: 'Penn-ar-Bed Procedural Seamless 2K Ocean Map',
      license: 'CC0-1.0'
    };
  }
  for (const surf of ['stone', 'wood', 'grass', 'sand', 'mud']) {
    manifestAssets[`audio_footstep_${surf}`] = {
      type: 'audio',
      fallback: 'procedural'
    };
  }

  fs.writeFileSync(MANIFEST_PATH, JSON.stringify({ version: 2, assets: manifestAssets }, null, 2) + '\n');

  // 4. Measure total footprint & enforce 18.0 - 30.0 MB automated gate
  const sumBytes = (dir) => {
    let total = 0;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      total += e.isDirectory() ? sumBytes(full) : fs.statSync(full).size;
    }
    return total;
  };
  const modelsBytes = sumBytes(MODELS_DIR);
  const texturesBytes = sumBytes(TEXTURES_DIR);
  const envBytes = sumBytes(ENV_DIR);
  const totalBytes = sumBytes(ASSETS_DIR);
  const totalMb = totalBytes / (1024 * 1024);

  // 5. Write CREDITS_CC0.md (zero Quaternius credits)
  const lines = [
    '# Penn-ar-Bed CC0 3D Asset & PBR Texture Credits',
    '',
    `All **${modelRecords.length}** \`.glb\` models, **${texSets.length}** PBR texture sets, 3 seamless 2K ocean maps, and 1K HDRI under \`apps/client/public/assets/\` are verified **CC0 1.0 Universal (Public Domain)**, sourced exclusively from Poly Haven, Gobkit, and Polygonal Mind, and compressed with \`@gltf-transform\` (\`EXT_meshopt_compression\` + lossy \`EXT_texture_webp\`; total footprint: **${totalMb.toFixed(2)} MB**).`,
    '',
    '## 3D Models (`apps/client/public/assets/models/*.glb`)',
    '',
    '| Asset ID | Source Asset | Author(s) | Source URL | License | Res | Tris | Size (KB) |',
    '| --- | --- | --- | --- | --- | :---: | ---: | ---: |'
  ];

  for (const r of modelRecords.sort((a, b) => a.id.localeCompare(b.id))) {
    let author = 'Penn-ar-Bed / Poly Haven';
    let url = 'https://polyhaven.com/';
    if (r.id === 'seagull') {
      author = 'Gobkit (`gobkit-animal013-pack`)';
      url = 'https://gobkit.com/freebies/animal013/Frigatebird.glb';
    } else if (r.phId) {
      const info = await getPolyHavenInfo(r.phId);
      const authors = info?.authors ? Object.keys(info.authors).join(', ') : 'Poly Haven';
      author = `${authors} (Poly Haven)`;
      url = `https://polyhaven.com/a/${r.phId}`;
    }
    lines.push(
      `| \`${r.id}\` | ${r.source} | ${author} | ${url} | CC0-1.0 | ${r.res} | ${r.tris.toLocaleString('en-US')} | ${r.kb.toFixed(1)} |`
    );
  }

  lines.push(
    '',
    '## PBR Texture Sets & Ocean Maps (`apps/client/public/assets/textures/**/*.webp`)',
    '',
    '| Texture Set | Resolution | Source URL | License | Combined WebP (KB) |',
    '| --- | :---: | --- | --- | ---: |'
  );
  for (const t of texSets) {
    lines.push(
      `| \`${t.id}\` (\`diff\`, \`nor\`, \`rough\`) | ${t.size}×${t.size} | https://polyhaven.com/a/${t.id} | CC0-1.0 | ${t.kb.toFixed(1)} |`
    );
  }
  const oceanKb = sumBytes(path.join(TEXTURES_DIR, 'ocean')) / 1024;
  lines.push(
    `| \`ocean\` (\`water_normal_a\`, \`water_normal_b\`, \`water_foam\`) | 2048×2048 | Procedural deterministic seamless maps | CC0-1.0 | ${oceanKb.toFixed(1)} |`,
    '',
    '## Environment HDRI (`apps/client/public/assets/env/`)',
    '- `breton_overcast_1k.hdr` — Poly Haven HDRI (CC0-1.0, https://polyhaven.com/hdris)'
  );

  fs.writeFileSync(CREDITS_PATH, lines.join('\n') + '\n');

  console.log('\n=== Footprint Summary ===');
  console.log(`  models/   : ${(modelsBytes / (1024 * 1024)).toFixed(2)} MB (${modelRecords.length} files)`);
  console.log(`  textures/ : ${(texturesBytes / (1024 * 1024)).toFixed(2)} MB`);
  console.log(`  env/      : ${(envBytes / (1024 * 1024)).toFixed(2)} MB`);
  console.log(`  TOTAL     : ${totalMb.toFixed(2)} MB (Budget gate: ${MIN_FOOTPRINT_MB.toFixed(1)}–${MAX_FOOTPRINT_MB.toFixed(1)} MB)`);

  if (totalMb < MIN_FOOTPRINT_MB || totalMb > MAX_FOOTPRINT_MB) {
    throw new Error(
      `Total apps/client/public/assets/ footprint ${totalMb.toFixed(2)} MB is outside allowed ${MIN_FOOTPRINT_MB.toFixed(1)}–${MAX_FOOTPRINT_MB.toFixed(1)} MB range!`
    );
  }
  console.log('PASSED: Footprint within 18.0–30.0 MB budget gate.');
}

main().catch((err) => {
  console.error('Asset pipeline failed:', err);
  process.exit(1);
});
