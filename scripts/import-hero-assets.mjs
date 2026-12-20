#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression, EXTTextureWebP } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, quantize, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const INCOMING_DIR = path.join(REPO_ROOT, 'apps/client/incoming_assets');
const PUBLIC_ASSETS_DIR = path.join(REPO_ROOT, 'apps/client/public/assets');
const MODELS_DIR = path.join(PUBLIC_ASSETS_DIR, 'models');
const MANIFEST_PATH = path.join(PUBLIC_ASSETS_DIR, 'manifest.json');

const SUPPORTED_TARGETS = new Set(['barque', 'npc_yannig', 'npc_katell', 'cottage_house']);

function parseArgs(argv) {
  let dryRun = false;
  let target = null;
  for (const arg of argv) {
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg.startsWith('--target=')) {
      target = arg.slice('--target='.length).trim();
    }
  }
  return { dryRun, target };
}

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

function computeDocBounds(doc) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const nodeWorldMap = new Map();

  const collectWorld = (node, parentMat) => {
    const m = mat4Mul(parentMat, node.getMatrix());
    nodeWorldMap.set(node, m);
    for (const ch of node.listChildren()) collectWorld(ch, m);
  };
  for (const scene of doc.getRoot().listScenes()) {
    for (const n of scene.listChildren()) collectWorld(n, mat4Identity());
  }

  for (const [node, worldMat] of nodeWorldMap.entries()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const skin = node.getSkin();
    let jointMats = null;
    if (skin) {
      const joints = skin.listJoints();
      const ibm = skin.getInverseBindMatrices();
      jointMats = joints.map((jNode, jIdx) => {
        const jWorld = nodeWorldMap.get(jNode) || mat4Identity();
        const invBind = ibm ? ibm.getElement(jIdx, mat4Identity()) : mat4Identity();
        return mat4Mul(jWorld, invBind);
      });
    }

    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      if (!pos) continue;
      const jointsAttr = jointMats ? prim.getAttribute('JOINTS_0') : null;
      const weightsAttr = jointMats ? prim.getAttribute('WEIGHTS_0') : null;

      for (let i = 0; i < pos.getCount(); i++) {
        const rawP = pos.getElement(i, [0, 0, 0]);
        let p;
        if (jointMats && jointsAttr && weightsAttr) {
          const j = jointsAttr.getElement(i, [0, 0, 0, 0]);
          const w = weightsAttr.getElement(i, [0, 0, 0, 0]);
          const wSum = w[0] + w[1] + w[2] + w[3];
          if (wSum > 1e-4) {
            p = [0, 0, 0];
            for (let k = 0; k < 4; k++) {
              if (w[k] <= 0) continue;
              const jm = jointMats[j[k]] || worldMat;
              const tp = transformPoint(jm, rawP);
              p[0] += tp[0] * w[k];
              p[1] += tp[1] * w[k];
              p[2] += tp[2] * w[k];
            }
          } else {
            p = transformPoint(worldMat, rawP);
          }
        } else {
          p = transformPoint(worldMat, rawP);
        }
        for (let k = 0; k < 3; k++) {
          min[k] = Math.min(min[k], p[k]);
          max[k] = Math.max(max[k], p[k]);
        }
      }
    }
  }
  return {
    min,
    max,
    size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
    center: [(min[0] + max[0]) * 0.5, (min[1] + max[1]) * 0.5, (min[2] + max[2]) * 0.5]
  };
}

/**
 * Skinned-mesh-safe parent wrapper normalization: wraps existing root scene children
 * inside a parent transform node so vertex buffers & skeleton inverseBindMatrices are untouched.
 */
function wrapAndNormalizeRoot(doc, wrapperName, { scale = [1, 1, 1], rotY = 0, preBounds }) {
  const root = doc.getRoot();
  const scene = root.getDefaultScene() || root.listScenes()[0];
  const existingChildren = [...scene.listChildren()];

  const wrapper = doc.createNode(wrapperName);
  if (Math.abs(rotY) > 1e-6) {
    wrapper.setRotation([0, Math.sin(rotY * 0.5), 0, Math.cos(rotY * 0.5)]);
  }
  wrapper.setScale(scale);

  for (const ch of existingChildren) {
    scene.removeChild(ch);
    wrapper.addChild(ch);
  }
  scene.addChild(wrapper);

  // Measure bounds after rotation + scale, then set translation so X/Z centered and Y grounded
  const bounds = computeDocBounds(doc);
  return { wrapper, bounds, preBounds };
}

function createFallbackTillerMesh(doc) {
  const buf = doc.getRoot().listBuffers()[0] || doc.createBuffer();
  const mat = doc.createMaterial('barque_tiller_wood');
  mat.setBaseColorFactor([0.45, 0.33, 0.22, 1]).setRoughnessFactor(0.86);

  const hx = 0.05, hy = 0.06, hz = 0.32;
  const faces = [
    { n: [0, 0, 1], v: [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]] },
    { n: [0, 0, -1], v: [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]] },
    { n: [1, 0, 0], v: [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]] },
    { n: [-1, 0, 0], v: [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]] },
    { n: [0, 1, 0], v: [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]] },
    { n: [0, -1, 0], v: [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]] }
  ];
  const pos = [], nor = [], uv = [], idx = [];
  let base = 0;
  for (const f of faces) {
    for (const p of f.v) {
      pos.push(p[0], p[1], p[2]);
      nor.push(f.n[0], f.n[1], f.n[2]);
    }
    uv.push(0, 0, 1, 0, 1, 1, 0, 1);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    base += 4;
  }
  const prim = doc.createPrimitive();
  prim.setMaterial(mat);
  prim.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(pos)).setBuffer(buf));
  prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(nor)).setBuffer(buf));
  prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(uv)).setBuffer(buf));
  prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(idx)).setBuffer(buf));
  return doc.createMesh('barque_helm_tiller_mesh').addPrimitive(prim);
}

async function processHeroAsset(targetId, inputPath, meta, { dryRun, io }) {
  const doc = await io.read(inputPath);
  const root = doc.getRoot();
  const scene = root.getDefaultScene() || root.listScenes()[0];
  const hasSkin = root.listSkins().length > 0;
  const preBounds = computeDocBounds(doc);
  const notes = [];

  if (targetId === 'barque') {
    // Orient longest horizontal axis along Z (~5.0 m length)
    const rotY = preBounds.size[0] > preBounds.size[2] ? Math.PI * 0.5 : 0;
    const rawLen = Math.max(preBounds.size[0], preBounds.size[2], 0.001);
    const uniformScale = 5.0 / rawLen;

    const { wrapper, bounds } = wrapAndNormalizeRoot(doc, 'barque_normalized_root', {
      scale: [uniformScale, uniformScale, uniformScale],
      rotY,
      preBounds
    });
    // Center X/Z at 0 and ground keel at min.y = -0.35
    wrapper.setTranslation([
      -bounds.center[0],
      -0.35 - bounds.min[1],
      -bounds.center[2]
    ]);

    const nodeNames = new Set(root.listNodes().map((n) => n.getName()));
    if (!nodeNames.has('barque-hull')) {
      const hullWrapper = doc.createNode('barque-hull');
      for (const ch of [...scene.listChildren()]) {
        scene.removeChild(ch);
        hullWrapper.addChild(ch);
      }
      scene.addChild(hullWrapper);
      notes.push('created fallback barque-hull wrapper');
    }

    if (!nodeNames.has('barque-helm-tiller')) {
      const tillerNode = doc.createNode('barque-helm-tiller');
      tillerNode.setTranslation([0, 0.7, -1.75]);
      tillerNode.setMesh(createFallbackTillerMesh(doc));
      scene.addChild(tillerNode);
      notes.push('created fallback barque-helm-tiller at [0, 0.7, -1.75]');
    }
  } else if (targetId === 'npc_yannig' || targetId === 'npc_katell') {
    const targetHeight = targetId === 'npc_yannig' ? 1.75 : 1.68;
    const rawHeight = Math.max(preBounds.size[1], 0.001);
    const uniformScale = targetHeight / rawHeight;

    const { wrapper, bounds } = wrapAndNormalizeRoot(doc, `${targetId}_normalized_root`, {
      scale: [uniformScale, uniformScale, uniformScale],
      preBounds
    });
    wrapper.setTranslation([
      -bounds.center[0],
      -bounds.min[1],
      -bounds.center[2]
    ]);

    // Alias Mixamo / generic Head bone to exact 'Head'
    let headFound = false;
    for (const n of root.listNodes()) {
      const name = n.getName() || '';
      if (name === 'Head') {
        headFound = true;
        break;
      }
    }
    if (!headFound) {
      for (const n of root.listNodes()) {
        const name = n.getName() || '';
        if (/^(mixamorig[:_]?)?head$/i.test(name)) {
          n.setName('Head');
          notes.push(`aliased bone "${name}" -> "Head"`);
          headFound = true;
          break;
        }
      }
    }
    if (!headFound) {
      notes.push('warning: no Head bone found');
    }

    // Ensure 'idle' animation clip fallback (e.g. Mixamo Armature|mixamo.com|Layer0 / Idle)
    const anims = root.listAnimations();
    if (anims.length > 0 && !anims.some((a) => a.getName() === 'idle')) {
      const preferred =
        anims.find((a) => /idle|mixamo\.com|layer0/i.test(a.getName() || '')) || anims[0];
      const prevName = preferred.getName() || '(unnamed)';
      preferred.setName('idle');
      notes.push(`aliased animation "${prevName}" -> "idle"`);
    }
  } else if (targetId === 'cottage_house') {
    // Fit footprint inside 6.2 m x 4.7 m (CuboidCollider [3.15, 2.0, 2.4]), min.y = 0
    const sxMax = 6.2 / Math.max(preBounds.size[0], 0.001);
    const szMax = 4.7 / Math.max(preBounds.size[2], 0.001);
    const uniformScale = Math.min(sxMax, szMax);

    const { wrapper, bounds } = wrapAndNormalizeRoot(doc, 'cottage_normalized_root', {
      scale: [uniformScale, uniformScale, uniformScale],
      preBounds
    });
    wrapper.setTranslation([
      -bounds.center[0],
      -bounds.min[1],
      -bounds.center[2]
    ]);
  }

  const maxTexSize = targetId === 'cottage_house' ? 2048 : 1024;
  for (const tex of root.listTextures()) {
    const img = tex.getImage();
    if (!img) continue;
    const webpBuf = await sharp(Buffer.from(img))
      .resize(maxTexSize, maxTexSize, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80, lossless: false, effort: 5 })
      .toBuffer();
    tex.setMimeType('image/webp').setImage(webpBuf);
  }
  doc.createExtension(EXTTextureWebP).setRequired(true);

  if (hasSkin) {
    await doc.transform(dedup(), prune(), quantize(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  } else {
    await doc.transform(
      dedup(),
      weld({ tolerance: 1e-4 }),
      prune(),
      quantize(),
      meshopt({ encoder: MeshoptEncoder, level: 'medium' })
    );
  }
  doc.createExtension(EXTMeshoptCompression).setRequired(true);

  const postBounds = computeDocBounds(doc);
  const outPath = path.join(MODELS_DIR, `${targetId}.glb`);

  let sizeKb = 0;
  if (dryRun) {
    const glbBytes = await io.writeBinary(doc);
    sizeKb = glbBytes.byteLength / 1024;
  } else {
    await io.write(outPath, doc);
    sizeKb = fs.statSync(outPath).size / 1024;
  }

  return {
    targetId,
    hasSkin,
    preSize: preBounds.size.map((v) => Number(v.toFixed(2))),
    postSize: postBounds.size.map((v) => Number(v.toFixed(2))),
    minY: Number(postBounds.min[1].toFixed(3)),
    maxTexSize,
    sizeKb: Number(sizeKb.toFixed(1)),
    notes,
    meta
  };
}

async function main() {
  const { dryRun, target } = parseArgs(process.argv.slice(2));
  if (target && !SUPPORTED_TARGETS.has(target)) {
    console.error(
      `Unsupported --target="${target}". Expected one of: ${Array.from(SUPPORTED_TARGETS).join(', ')}`
    );
    process.exit(1);
  }

  if (!fs.existsSync(INCOMING_DIR)) {
    fs.mkdirSync(INCOMING_DIR, { recursive: true });
  }

  const glbFiles = fs
    .readdirSync(INCOMING_DIR)
    .filter((f) => f.toLowerCase().endsWith('.glb'))
    .sort();

  const matchingFiles = glbFiles.filter((file) => {
    const id = path.basename(file, path.extname(file));
    if (!SUPPORTED_TARGETS.has(id)) {
      console.warn(`[assets:import] Skipping unrecognized drop-in file "${file}" (expected barque.glb, npc_yannig.glb, npc_katell.glb, or cottage_house.glb).`);
      return false;
    }
    return !target || id === target;
  });

  if (matchingFiles.length === 0) {
    console.log(
      `[assets:import] No matching .glb drop-in files found in ${path.relative(REPO_ROOT, INCOMING_DIR)}/` +
        (target ? ` for --target=${target}` : '') +
        '.'
    );
    console.log(
      'Supported drop-in filenames: barque.glb, npc_yannig.glb, npc_katell.glb, cottage_house.glb.'
    );
    console.log('See HERO_ASSETS_GUIDE.md for free Sketchfab (CC-BY/CC0) and Mixamo download links.');
    process.exit(0);
  }

  await MeshoptDecoder.ready;
  await MeshoptEncoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'meshopt.decoder': MeshoptDecoder,
      'meshopt.encoder': MeshoptEncoder
    });

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const results = [];

  for (const file of matchingFiles) {
    const targetId = path.basename(file, path.extname(file));
    const inputPath = path.join(INCOMING_DIR, file);
    const metaPath = path.join(INCOMING_DIR, `${targetId}.meta.json`);
    let meta = {};
    if (fs.existsSync(metaPath)) {
      meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    }

    const res = await processHeroAsset(targetId, inputPath, meta, { dryRun, io });
    results.push(res);

    if (!dryRun && manifest.assets[targetId]) {
      const sourceLabel = meta.source
        ? meta.author
          ? `${meta.source} (${meta.author})`
          : meta.source
        : `Custom Drop-In (${file})`;
      manifest.assets[targetId] = {
        ...manifest.assets[targetId],
        type: 'mesh',
        fallback: 'none',
        url: `assets/models/${targetId}.glb`,
        source: sourceLabel,
        license: meta.license || 'CC-BY-4.0'
      };
    }
  }

  if (!dryRun) {
    fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n');
  }

  console.log(`\n[assets:import] ${dryRun ? 'DRY-RUN' : 'IMPORTED'} ${results.length} hero asset(s):`);
  for (const r of results) {
    console.log(
      `  - ${r.targetId}.glb: ${r.sizeKb} KB | skinned=${r.hasSkin} | size=${JSON.stringify(r.postSize)} | minY=${r.minY} | maxTex=${r.maxTexSize}px` +
        (r.notes.length ? ` | notes: ${r.notes.join('; ')}` : '')
    );
  }
}

main().catch((err) => {
  console.error('[assets:import] Failed:', err);
  process.exit(1);
});
