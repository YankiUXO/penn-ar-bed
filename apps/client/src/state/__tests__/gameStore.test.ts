import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { getItemQuantity } from '@penn-ar-bed/shared';
import { AssetManager, getAssetUrl, type AssetManifest } from '../../engine/assets/AssetManager';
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

describe('AssetManager GLB manifest v2 and Meshopt pipeline', () => {
  beforeEach(() => {
    AssetManager.clearCaches();
    vi.restoreAllMocks();
  });

  it('loads manifest v2 with CC0 .glb mesh assets, resolves BASE_URL paths, and configures GLTFLoader + MeshoptDecoder', async () => {
    const publicDir = path.resolve(__dirname, '../../../public');
    const diskManifest = JSON.parse(
      fs.readFileSync(path.join(publicDir, 'assets/manifest.json'), 'utf8')
    ) as AssetManifest;

    expect(diskManifest.version).toBe(2);
    expect(AssetManager.hasExternalBinaryAssets(diskManifest)).toBe(true);

    const requiredMeshIds = [
      'grass_tuft',
      'gorse_bush',
      'heather_bush',
      'coastal_pine',
      'coastal_boulder',
      'menhir_monolith',
      'seagull',
      'chapel_ruin_wall',
      'chapel_arch',
      'chapel_altar',
      'quay_pier',
      'quay_masonry',
      'quay_bollard',
      'quay_lantern_post',
      'cottage_house',
      'sea_stack',
      'wreck_hull',
      'bell_tower',
      'bronze_bell',
      'cairn_stones',
      'barque',
      'npc_yannig',
      'npc_katell',
      'runic_stele',
      'smugglers_chest',
      'currents_marker',
      'bell_shrine',
      'relic_ys',
      'mooring_chain'
    ];

    let totalBytes = 0;
    for (const id of requiredMeshIds) {
      const entry = diskManifest.assets[id];
      expect(entry, `Missing manifest entry for ${id}`).toBeDefined();
      expect(entry.type).toBe('mesh');
      expect(entry.url).toMatch(/^assets\/models\/.+\.glb$/);
      const modelPath = path.join(publicDir, entry.url!);
      expect(fs.existsSync(modelPath), `Missing .glb file on disk: ${modelPath}`).toBe(true);
      totalBytes += fs.statSync(modelPath).size;
    }
    expect(totalBytes).toBeLessThanOrEqual(12 * 1024 * 1024);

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

    vi.unstubAllGlobals();
  });
});
