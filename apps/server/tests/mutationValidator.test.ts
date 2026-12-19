import { describe, expect, it } from 'vitest';
import {
  createCharacterFromArchetype,
  createInitialWorldState,
  toPlayerSummary
} from '@penn-ar-bed/shared';
import { validateMutations } from '../src/gm/mutationValidator.js';

function makeContext() {
  const worldState = createInitialWorldState('test-validator');
  const character = createCharacterFromArchetype('erudit_barde', 'Mael');
  const playerSummary = toPlayerSummary(character, worldState);
  return { worldState, playerSummary };
}

describe('MutationValidator', () => {
  it('accepts all 8 valid mutation types when preconditions are satisfied', () => {
    const ctx = makeContext();
    ctx.playerSummary.inventory.push({ itemId: 'relique_ys', quantity: 1 });
    ctx.worldState.flags.relicTaken = true;

    const result = validateMutations(
      [
        { type: 'give_item', itemId: 'cordage', quantity: 2 },
        { type: 'remove_item', itemId: 'pieces_argent', quantity: 4 },
        { type: 'rep_delta', faction: 'marins', delta: 10 },
        { type: 'reveal_poi', poiId: 'isle' },
        { type: 'unlock_boat', method: 'social' },
        { type: 'set_quest_stage', questId: 'barque_pour_l_ilot', stage: 'unlocked' },
        { type: 'add_rumor', rumorId: 'test_rumor', text: 'Les brumes se lèvent.' },
        { type: 'set_relic_outcome', outcome: 'katell' }
      ],
      ctx
    );

    expect(result.rejected).toHaveLength(0);
    expect(result.valid).toHaveLength(8);
  });

  it('rejects unknown mutation types and anachronistic items', () => {
    const ctx = makeContext();

    const result = validateMutations(
      [
        { type: 'spawn_dragon', count: 1 },
        { type: 'give_item', itemId: 'pistol', quantity: 1 },
        { type: 'give_item', itemId: 'flashlight', quantity: 1 },
        { type: 'give_item', itemId: 'radio', quantity: 1 }
      ],
      ctx
    );

    expect(result.valid).toHaveLength(0);
    expect(result.rejected).toHaveLength(4);
  });

  it('rejects out-of-range quantities and reputation deltas', () => {
    const ctx = makeContext();

    const result = validateMutations(
      [
        { type: 'give_item', itemId: 'cordage', quantity: 0 },
        { type: 'give_item', itemId: 'cordage', quantity: 25 },
        { type: 'rep_delta', faction: 'marins', delta: 26 },
        { type: 'rep_delta', faction: 'clerge', delta: -30 }
      ],
      ctx
    );

    expect(result.valid).toHaveLength(0);
    expect(result.rejected).toHaveLength(4);
  });

  it('rejects remove_item when player lacks item or sufficient quantity across batch', () => {
    const ctx = makeContext();
    // erudit_barde starts with 8 pieces_argent and 0 cordage
    const result = validateMutations(
      [
        { type: 'remove_item', itemId: 'cordage', quantity: 1 },
        { type: 'remove_item', itemId: 'pieces_argent', quantity: 6 },
        { type: 'remove_item', itemId: 'pieces_argent', quantity: 4 }
      ],
      ctx
    );

    expect(result.valid).toEqual([
      { type: 'remove_item', itemId: 'pieces_argent', quantity: 6 }
    ]);
    expect(result.rejected).toHaveLength(2);
  });

  it('rejects unlock_boat(social) when marins <= -50, but allows barter/leverage', () => {
    const ctx = makeContext();
    ctx.worldState.reputation.marins = -50;

    const result = validateMutations(
      [
        { type: 'unlock_boat', method: 'social' },
        { type: 'unlock_boat', method: 'barter' },
        { type: 'unlock_boat', method: 'leverage' }
      ],
      ctx
    );

    expect(result.valid).toEqual([
      { type: 'unlock_boat', method: 'barter' },
      { type: 'unlock_boat', method: 'leverage' }
    ]);
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0].reason).toContain('-50');
  });

  it('rejects set_relic_outcome for yannig/katell without relique_ys, but allows handover batch with relique_ys', () => {
    const ctxWithout = makeContext();
    const resWithout = validateMutations(
      [
        { type: 'set_relic_outcome', outcome: 'yannig' },
        { type: 'set_relic_outcome', outcome: 'katell' }
      ],
      ctxWithout
    );
    expect(resWithout.valid).toHaveLength(0);
    expect(resWithout.rejected).toHaveLength(2);

    const ctxWith = makeContext();
    ctxWith.playerSummary.inventory.push({ itemId: 'relique_ys', quantity: 1 });
    const resWith = validateMutations(
      [
        { type: 'remove_item', itemId: 'relique_ys', quantity: 1 },
        { type: 'set_relic_outcome', outcome: 'yannig' }
      ],
      ctxWith
    );
    expect(resWith.rejected).toHaveLength(0);
    expect(resWith.valid).toHaveLength(2);
  });
});
