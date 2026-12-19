import { describe, expect, it } from 'vitest';
import {
  createCharacterFromArchetype,
  makeCheckLockKey,
  performSkillCheck
} from '../src/index.js';

describe('Skill Checks & Anti-Spam Fail-Forward Lock', () => {
  it('succeeds when natural + bonus >= dc without locking approach', () => {
    const barde = createCharacterFromArchetype('erudit_barde'); // persuasion +5
    const result = performSkillCheck({
      character: barde,
      skill: 'persuasion',
      dc: 14,
      targetId: 'yannig_ar_bleiz',
      approachKey: 'social_charm',
      lockedChecks: [],
      rng: () => 0.45 // nat 10 => 10 + 5 = 15 >= 14
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('Expected rolled check');
    expect(result.natural).toBe(10);
    expect(result.bonus).toBe(5);
    expect(result.total).toBe(15);
    expect(result.success).toBe(true);
    expect(result.updatedLockedChecks).toEqual([]);
  });

  it('locks failed approach and blocks re-rolling the same targetId:approachKey', () => {
    const marin = createCharacterFromArchetype('marin_contrebandier'); // persuasion -1
    let rngCalled = 0;

    const failResult = performSkillCheck({
      character: marin,
      skill: 'persuasion',
      dc: 12,
      targetId: 'yannig_ar_bleiz',
      approachKey: 'social_charm',
      lockedChecks: [],
      rng: () => {
        rngCalled++;
        return 0.25; // nat 6 => 6 - 1 = 5 < 12
      }
    });

    expect(failResult.ok).toBe(true);
    if (!failResult.ok) throw new Error('Expected rolled check');
    expect(failResult.success).toBe(false);
    expect(failResult.lockKey).toBe(makeCheckLockKey('yannig_ar_bleiz', 'social_charm'));
    expect(failResult.updatedLockedChecks).toContain('yannig_ar_bleiz:social_charm');

    // Attempt to spam the same approach
    const spamResult = performSkillCheck({
      character: marin,
      skill: 'persuasion',
      dc: 12,
      targetId: 'yannig_ar_bleiz',
      approachKey: 'social_charm',
      lockedChecks: failResult.updatedLockedChecks,
      rng: () => {
        rngCalled++;
        return 0.99;
      }
    });

    expect(spamResult.ok).toBe(false);
    expect(spamResult.locked).toBe(true);
    expect(spamResult.lockKey).toBe('yannig_ar_bleiz:social_charm');
    expect(rngCalled).toBe(1); // Never rolled on locked check

    // Pivoting to another approach on the same target succeeds
    const pivotResult = performSkillCheck({
      character: marin,
      skill: 'athletisme',
      dc: 10,
      targetId: 'yannig_ar_bleiz',
      approachKey: 'stealth_mooring',
      lockedChecks: failResult.updatedLockedChecks,
      rng: () => 0.45 // nat 10 + 3 = 13 >= 10
    });
    expect(pivotResult.ok).toBe(true);
    if (pivotResult.ok) {
      expect(pivotResult.success).toBe(true);
    }
  });
});
