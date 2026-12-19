import { describe, expect, it } from 'vitest';
import { createSeededRng, rollD20 } from '../src/index.js';

describe('Dice & Seeded Mulberry32 PRNG', () => {
  it('produces identical sequences for the same seed', () => {
    const rngA = createSeededRng(42);
    const rngB = createSeededRng(42);

    const seqA = Array.from({ length: 15 }, () => rollD20(rngA, 'normal').natural);
    const seqB = Array.from({ length: 15 }, () => rollD20(rngB, 'normal').natural);
    expect(seqA).toEqual(seqB);

    for (const val of seqA) {
      expect(val).toBeGreaterThanOrEqual(1);
      expect(val).toBeLessThanOrEqual(20);
    }
  });

  it('handles advantage and disadvantage modes accurately', () => {
    const fixedSeq = (vals: number[]) => {
      let i = 0;
      return () => vals[i++] ?? 0;
    };

    const adv = rollD20(fixedSeq([0.15, 0.85]), 'advantage'); // rolls: 4, 18
    expect(adv.rolls).toEqual([4, 18]);
    expect(adv.natural).toBe(18);
    expect(adv.isCriticalSuccess).toBe(false);

    const dis = rollD20(fixedSeq([0.15, 0.85]), 'disadvantage'); // rolls: 4, 18
    expect(dis.rolls).toEqual([4, 18]);
    expect(dis.natural).toBe(4);
    expect(dis.isCriticalFailure).toBe(false);
  });

  it('flags critical success (nat 20) and critical failure (nat 1)', () => {
    const critSuccess = rollD20(() => 0.999, 'normal');
    expect(critSuccess.natural).toBe(20);
    expect(critSuccess.isCriticalSuccess).toBe(true);
    expect(critSuccess.isCriticalFailure).toBe(false);

    const critFail = rollD20(() => 0.0, 'normal');
    expect(critFail.natural).toBe(1);
    expect(critFail.isCriticalSuccess).toBe(false);
    expect(critFail.isCriticalFailure).toBe(true);
  });
});
