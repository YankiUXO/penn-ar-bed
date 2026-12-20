import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { getItemQuantity } from '@penn-ar-bed/shared';
import {
  AssetManager,
  getAssetUrl,
  type AssetManifest,
  type AssetPreloadProgress
} from '../../engine/assets/AssetManager';
import { findInteractionTargetInAncestors } from '../../engine/player/InteractionRay';
import { eventBus } from '../eventBus';
import { useGameStore } from '../gameStore';

describe('gameStore', () => {
  beforeEach(() => {
    useGameStore.getState().resetStore();
    eventBus.clear();
    AssetManager.clearCaches();
  });

  it('selects an archetype, applies starting reputation, and starts session', () => {
    const store = useGameStore.getState();
    store.selectArchetype('marin_contrebandier', 'Kilian');
    store.startSession('sess-test-1');

    const next = useGameStore.getState();
    expect(next.phase).toBe('playing');
    expect(next.sessionId).toBe('sess-test-1');
    expect(next.character?.name).toBe('Kilian');
    expect(next.character?.archetypeId).toBe('marin_contrebandier');
    expect(next.worldState.reputation.marins).toBe(10);
    expect(next.stamina).toBe(next.maxStamina);
  });

  it('ticks lantern oil, extinguishes at zero, and refills from huile_lanterne', () => {
    const store = useGameStore.getState();
    store.selectArchetype('erudit_barde');
    store.startSession();

    // Initially 2 flasks of huile_lanterne and 120s in reservoir
    expect(getItemQuantity(useGameStore.getState().character!.inventory, 'huile_lanterne')).toBe(2);

    store.toggleLantern();
    expect(useGameStore.getState().lanternOn).toBe(true);

    // Burn 70s
    store.tickSurvival(70);
    expect(useGameStore.getState().lanternOilSeconds).toBe(50);
    expect(useGameStore.getState().lanternOn).toBe(true);

    // Burn remaining 55s -> clamps to 0 and extinguishes
    store.tickSurvival(55);
    expect(useGameStore.getState().lanternOilSeconds).toBe(0);
    expect(useGameStore.getState().lanternOn).toBe(false);

    // Relight consumes 1 flask and refills +120s
    useGameStore.getState().toggleLantern();
    expect(useGameStore.getState().lanternOn).toBe(true);
    expect(useGameStore.getState().lanternOilSeconds).toBe(120);
    expect(getItemQuantity(useGameStore.getState().character!.inventory, 'huile_lanterne')).toBe(1);

    // Burn again & consume last flask
    useGameStore.getState().tickSurvival(120);
    useGameStore.getState().toggleLantern();
    expect(useGameStore.getState().lanternOn).toBe(true);
    expect(getItemQuantity(useGameStore.getState().character!.inventory, 'huile_lanterne')).toBe(0);

    // Burn out with 0 flasks left -> cannot relight
    useGameStore.getState().tickSurvival(120);
    useGameStore.getState().toggleLantern();
    expect(useGameStore.getState().lanternOn).toBe(false);
  });

  it('casts spells, consumes stamina, emits event, and grants Gwel-Ar-Choad advantage', () => {
    const spellSpy = vi.fn();
    eventBus.on('onSpellCast', spellSpy);

    const store = useGameStore.getState();
    store.selectArchetype('druide_landes');
    store.startSession();

    const ok = store.castSpell('gwel_ar_choad');
    expect(ok).toBe(true);
    expect(spellSpy).toHaveBeenCalledTimes(1);
    expect(useGameStore.getState().activeSpells.visionAdvantagePending).toBe(true);
    expect(useGameStore.getState().stamina).toBe(useGameStore.getState().maxStamina - 25);

    // Triggering an arcane check consumes visionAdvantagePending and rolls 2 dice (advantage)
    const roll = useGameStore.getState().triggerSkillCheck({
      skill: 'arcane',
      dc: 25,
      targetId: 'stele',
      approachKey: 'runic',
      rng: () => 0.1
    });

    expect(roll.ok).toBe(true);
    if (roll.ok) {
      expect(roll.mode).toBe('advantage');
      expect(roll.rolls.length).toBe(2);
      expect(roll.success).toBe(false);
    }
    expect(useGameStore.getState().activeSpells.visionAdvantagePending).toBe(false);

    // Anti-spam lock prevents retrying the same failed approach
    const retry = useGameStore.getState().triggerSkillCheck({
      skill: 'arcane',
      dc: 25,
      targetId: 'stele',
      approachKey: 'runic'
    });
    expect(retry.ok).toBe(false);
    expect(retry.locked).toBe(true);
  });

  it('applies mutations, discovers POIs, and advances time across midnight', () => {
    const store = useGameStore.getState();
    store.selectArchetype('erudit_barde');
    store.startSession();

    store.applyMutations([
      { type: 'give_item', itemId: 'relique_ys', quantity: 1 },
      { type: 'rep_delta', faction: 'ancienne_foi', delta: 15 },
      { type: 'reveal_poi', poiId: 'isle' },
      { type: 'unlock_boat', method: 'social' },
      { type: 'add_rumor', rumorId: 'rum-1', text: 'Les cloches sonnent la nuit.' },
      { type: 'set_relic_outcome', outcome: 'katell' }
    ]);

    const after = useGameStore.getState();
    expect(after.worldState.flags.relicTaken).toBe(true);
    expect(after.worldState.flags.boatUnlocked).toBe(true);
    expect(after.worldState.flags.relicOutcome).toBe('katell');
    expect(after.worldState.reputation.ancienne_foi).toBe(15);
    expect(after.worldState.discoveredPois).toContain('isle');
    expect(after.quests.barque_pour_l_ilot.completed).toBe(true);
    expect(after.rumors).toHaveLength(1);

    // Advance time past 24:00
    after.advanceTime(11);
    expect(useGameStore.getState().worldState.dayCount).toBe(2);
    expect(useGameStore.getState().worldState.timeOfDay).toBeCloseTo(1.5, 4);
  });

  it('resolves InteractionTarget from ancestor userData', () => {
    const parent = new THREE.Group();
    parent.userData.interactionTarget = {
      kind: 'stele',
      label: 'Stèle runique de Saint-Tugen'
    };
    const child = new THREE.Mesh();
    parent.add(child);

    const found = findInteractionTargetInAncestors(child);
    expect(found).toEqual({ kind: 'stele', label: 'Stèle runique de Saint-Tugen' });
  });
});

function listFilesRecursive(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFilesRecursive(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

describe('AssetManager GLB manifest v2 and Sprint 3 Poly Haven pipeline', () => {
  beforeEach(() => {
    AssetManager.clearCaches();
    vi.restoreAllMocks();
  });

  it('loads manifest v2 with all 46 CC0 .glb mesh assets, .webp PBR/ocean textures, 18-30 MB footprint, and zero Quaternius/.jpg', async () => {
    const publicDir = path.resolve(__dirname, '../../../public');
    const assetsDir = path.join(publicDir, 'assets');
    const diskManifest = JSON.parse(
      fs.readFileSync(path.join(assetsDir, 'manifest.json'), 'utf8')
    ) as AssetManifest;

    expect(diskManifest.version).toBe(2);
    expect(AssetManager.hasExternalBinaryAssets(diskManifest)).toBe(true);

    // Zero Quaternius sources anywhere in manifest.json
    for (const [id, entry] of Object.entries(diskManifest.assets)) {
      expect(entry.source ?? '', `Quaternius source found in ${id}`).not.toMatch(/quaternius/i);
      expect(entry.url ?? '', `Quaternius url found in ${id}`).not.toMatch(/quaternius/i);
    }

    const requiredMeshIds = [
      'barque',
      'bell_shrine',
      'bell_tower',
      'bronze_bell',
      'cairn_stones',
      'chapel_altar',
      'chapel_arch',
      'chapel_ruin_wall',
      'coast_rock_a',
      'coast_rock_b',
      'coast_rock_c',
      'coastal_boulder',
      'coastal_cliff_a',
      'coastal_cliff_b',
      'coastal_cliff_c',
      'coastal_pine',
      'cottage_house',
      'currents_marker',
      'dead_tree_trunk',
      'fern_clump',
      'gorse_bush',
      'grass_tuft',
      'grass_tuft_b',
      'harbor_lantern',
      'heather_bush',
      'menhir_monolith',
      'mooring_chain',
      'moss_patch',
      'nettle_clump',
      'npc_katell',
      'npc_yannig',
      'pine_sapling_med',
      'pine_sapling_sm',
      'quay_bollard',
      'quay_bollard_b',
      'quay_lantern_post',
      'quay_masonry',
      'quay_pier',
      'relic_ys',
      'runic_stele',
      'sea_stack',
      'sea_stack_b',
      'sea_stack_c',
      'seagull',
      'smugglers_chest',
      'wreck_hull'
    ];

    const meshEntries = Object.entries(diskManifest.assets).filter(([, e]) => e.type === 'mesh');
    expect(meshEntries).toHaveLength(46);

    for (const id of requiredMeshIds) {
      const entry = diskManifest.assets[id];
      expect(entry, `Missing manifest entry for ${id}`).toBeDefined();
      expect(entry.type).toBe('mesh');
      expect(entry.url).toMatch(/^assets\/models\/.+\.glb$/);
      const modelPath = path.join(publicDir, entry.url!);
      expect(fs.existsSync(modelPath), `Missing .glb file on disk: ${modelPath}`).toBe(true);
    }

    const textureEntries = Object.entries(diskManifest.assets).filter(
      ([, e]) => e.type === 'texture'
    );
    expect(textureEntries.length).toBeGreaterThanOrEqual(24);
    for (const [id, entry] of textureEntries) {
      expect(entry.url, `Invalid .webp URL for ${id}`).toMatch(/^assets\/textures\/.+\.webp$/);
      const texPath = path.join(publicDir, entry.url!);
      expect(fs.existsSync(texPath), `Missing .webp texture on disk: ${texPath}`).toBe(true);
    }

    expect(fs.existsSync(path.join(assetsDir, 'env/breton_overcast_1k.hdr'))).toBe(true);

    // Zero .jpg/.jpeg textures remain and total public/assets/ footprint is 18-30 MB
    const allAssetFiles = listFilesRecursive(assetsDir);
    const jpgFiles = allAssetFiles.filter((file) => /\.(jpe?g)$/i.test(file));
    expect(jpgFiles, `Obsolete .jpg files found: ${jpgFiles.join(', ')}`).toEqual([]);

    const totalAssetBytes = allAssetFiles.reduce((acc, file) => acc + fs.statSync(file).size, 0);
    expect(totalAssetBytes).toBeGreaterThanOrEqual(18 * 1024 * 1024);
    expect(totalAssetBytes).toBeLessThanOrEqual(30 * 1024 * 1024);

    // Verify GitHub Pages BASE_URL resolution
    expect(getAssetUrl('assets/models/barque.glb', '/penn-ar-bed/')).toBe(
      '/penn-ar-bed/assets/models/barque.glb'
    );
    expect(getAssetUrl('/assets/manifest.json', '/penn-ar-bed')).toBe(
      '/penn-ar-bed/assets/manifest.json'
    );

    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => diskManifest
    });
    vi.stubGlobal('fetch', fetchSpy);

    const manifest = await AssetManager.loadManifest('/penn-ar-bed/assets/manifest.json');
    expect(manifest.version).toBe(2);
    expect(AssetManager.hasExternalBinaryAssets(manifest)).toBe(true);

    // Cached on second call
    await AssetManager.loadManifest('/penn-ar-bed/assets/manifest.json');
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // GLTFLoader + MeshoptDecoder configured
    const loader = AssetManager.getGltfLoader();
    expect(loader).toBeInstanceOf(GLTFLoader);
    expect((loader as unknown as { meshoptDecoder?: unknown }).meshoptDecoder).toBeDefined();

    // Promise-cached loadGltf + independent cloning + extractInstancedParts
    const templateGroup = new THREE.Group();
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
    const mat = new THREE.MeshStandardMaterial({ color: '#7a8078' });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.name = 'barque-hull';
    mesh.position.set(0, 0.12, 0);
    templateGroup.add(mesh);

    const loadAsyncSpy = vi.spyOn(loader, 'loadAsync').mockResolvedValue({
      scene: templateGroup,
      scenes: [templateGroup],
      animations: [],
      cameras: [],
      asset: { version: '2.0' },
      parser: {} as never,
      userData: {}
    });

    const instanceA = await AssetManager.loadGltf('barque');
    const instanceB = await AssetManager.loadGltf('barque');
    expect(loadAsyncSpy).toHaveBeenCalledTimes(1);
    expect(instanceA).not.toBe(instanceB);
    expect(instanceA.getObjectByName('barque-hull')).toBeDefined();

    const parts = await AssetManager.extractInstancedParts('barque');
    expect(parts).toHaveLength(1);
    expect(parts[0].name).toBe('barque-hull');
    expect(parts[0].geometry).toBeInstanceOf(THREE.BufferGeometry);
    expect(parts[0].geometry.attributes.position.getY(0)).toBeCloseTo(0.12, 5);
    expect(parts[0].material).toBe(mat);
    expect(parts[0].matrix).toBeInstanceOf(THREE.Matrix4);

    // Terrain & Dock PBR material factories remain intact
    const granite = AssetManager.createGraniteMaterial();
    const wood = AssetManager.createWeatheredWoodMaterial();
    const grass = AssetManager.createMoorGrassMaterial();
    const sand = AssetManager.createWetSandMaterial();
    expect(granite).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(wood).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(grass).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(sand).toBeInstanceOf(THREE.MeshStandardMaterial);

    // preloadWorldAssets() completes cleanly and clearCaches() resets all caches
    const progressUpdates: number[] = [];
    const preloadResult = await AssetManager.preloadWorldAssets((p) => {
      progressUpdates.push(p.progress);
    });
    expect(preloadResult.ready).toBe(true);
    expect(preloadResult.progress).toBe(1);
    expect(preloadResult.errors).toEqual([]);
    expect(progressUpdates.length).toBeGreaterThanOrEqual(1);

    AssetManager.clearCaches();

    await AssetManager.loadManifest('/penn-ar-bed/assets/manifest.json');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    await AssetManager.loadGltf('barque');
    expect(loadAsyncSpy).toHaveBeenCalledTimes(2);
    const graniteAfterClear = AssetManager.createGraniteMaterial();
    expect(graniteAfterClear).not.toBe(granite);

    vi.unstubAllGlobals();
  });

  it('delivers progress updates and completion to a second concurrent preloadWorldAssets subscriber (React 18 StrictMode)', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0'
    );

    const smallManifest: AssetManifest = {
      version: 2,
      assets: {
        barque: { type: 'mesh', fallback: 'none', url: 'assets/models/barque.glb', license: 'CC0-1.0' }
      }
    };

    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => smallManifest
    });
    vi.stubGlobal('fetch', fetchSpy);

    const loader = AssetManager.getGltfLoader();
    const emptyGroup = new THREE.Group();
    vi.spyOn(loader, 'loadAsync').mockImplementation(
      () =>
        new Promise((resolve) => {
          setTimeout(() => {
            resolve({
              scene: emptyGroup,
              scenes: [emptyGroup],
              animations: [],
              cameras: [],
              asset: { version: '2.0' },
              parser: {} as never,
              userData: {}
            });
          }, 15);
        })
    );

    vi.spyOn(THREE.TextureLoader.prototype, 'load').mockImplementation((_url, onLoad) => {
      const tex = new THREE.Texture();
      setTimeout(() => {
        onLoad?.(tex);
      }, 15);
      return tex;
    });

    vi.spyOn(RGBELoader.prototype, 'loadAsync').mockImplementation(
      () =>
        new Promise((resolve) => {
          setTimeout(() => {
            resolve(new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1));
          }, 15);
        })
    );

    // Mount 1 -> StrictMode unmount cancels subscriber 1
    let cancelled1 = false;
    const updates1: AssetPreloadProgress[] = [];
    const p1 = AssetManager.preloadWorldAssets((p) => {
      if (!cancelled1) updates1.push(p);
    });
    cancelled1 = true;

    // Mount 2 subscribes while preloadPromise is already in flight
    const updates2: AssetPreloadProgress[] = [];
    const p2 = AssetManager.preloadWorldAssets((p) => {
      updates2.push(p);
    });

    const [res1, res2] = await Promise.all([p1, p2]);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(res1).toEqual(res2);
    expect(res1.ready).toBe(true);
    expect(res2.ready).toBe(true);
    expect(res2.progress).toBe(1);
    expect(res2.errors).toEqual([]);
    expect(updates1.length).toBeLessThan(updates2.length);
    expect(updates2.length).toBeGreaterThanOrEqual(2);
    expect(updates2[updates2.length - 1].ready).toBe(true);
    expect(updates2[updates2.length - 1].progress).toBe(1);

    vi.unstubAllGlobals();
  });
});
