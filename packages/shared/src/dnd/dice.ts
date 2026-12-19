export type RollMode = 'normal' | 'advantage' | 'disadvantage';

export interface DiceRollResult {
  mode: RollMode;
  rolls: number[];
  natural: number;
  isCriticalSuccess: boolean;
  isCriticalFailure: boolean;
}

/**
 * Deterministic Mulberry32 PRNG returning floats in [0, 1).
 */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function defaultRng(): number {
  return Math.random();
}

function rollSingleD20(rng: () => number): number {
  const raw = Math.floor(rng() * 20) + 1;
  return Math.max(1, Math.min(20, raw));
}

export function rollD20(
  rng: () => number = defaultRng,
  mode: RollMode = 'normal'
): DiceRollResult {
  const r1 = rollSingleD20(rng);

  if (mode === 'normal') {
    return {
      mode,
      rolls: [r1],
      natural: r1,
      isCriticalSuccess: r1 === 20,
      isCriticalFailure: r1 === 1
    };
  }

  const r2 = rollSingleD20(rng);
  const natural = mode === 'advantage' ? Math.max(r1, r2) : Math.min(r1, r2);

  return {
    mode,
    rolls: [r1, r2],
    natural,
    isCriticalSuccess: natural === 20,
    isCriticalFailure: natural === 1
  };
}
