import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { getItemQuantity } from '@penn-ar-bed/shared';
import { AssetManager } from '../../engine/assets/AssetManager';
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

describe('AssetManager offline procedural fallback', () => {
  beforeEach(() => {
    AssetManager.clearCaches();
  });

  it('builds procedural PBR materials and meshes without external binary assets', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        version: 1,
        assets: {
          granite_block: { type: 'mesh', fallback: 'procedural', material: 'granite' }
        }
      })
    });
    vi.stubGlobal('fetch', fetchSpy);

    const manifest = await AssetManager.loadManifest('/assets/manifest.json');
    expect(manifest.assets.granite_block.fallback).toBe('procedural');
    expect(AssetManager.hasExternalBinaryAssets(manifest)).toBe(false);

    // Cached on second call
    await AssetManager.loadManifest('/assets/manifest.json');
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const granite = AssetManager.createGraniteMaterial();
    const wood = AssetManager.createWeatheredWoodMaterial();
    const grass = AssetManager.createMoorGrassMaterial();
    const sand = AssetManager.createWetSandMaterial();
    expect(granite).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(wood).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(grass).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(sand).toBeInstanceOf(THREE.MeshStandardMaterial);

    const menhir = AssetManager.createProceduralMesh('menhir_monolith');
    expect(menhir).toBeInstanceOf(THREE.Mesh);
    expect(menhir.geometry).toBeDefined();

    vi.unstubAllGlobals();
  });
});
