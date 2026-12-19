import { defaultRng, rollD20, type RollMode } from './dice.js';
import { getSkillBonus, type SkillCheckCharacterLike, type SkillId } from './skills.js';

export interface SkillCheckParams {
  character: SkillCheckCharacterLike;
  skill: SkillId;
  dc: number;
  targetId: string;
  approachKey: string;
  lockedChecks: readonly string[];
  mode?: RollMode;
  rng?: () => number;
  bonusModifier?: number;
}

export interface LockedSkillCheckResult {
  ok: false;
  locked: true;
  lockKey: string;
  updatedLockedChecks: string[];
}

export interface RolledSkillCheckResult {
  ok: true;
  locked: false;
  lockKey: string;
  skill: SkillId;
  dc: number;
  mode: RollMode;
  rolls: number[];
  natural: number;
  bonus: number;
  total: number;
  success: boolean;
  isCriticalSuccess: boolean;
  isCriticalFailure: boolean;
  updatedLockedChecks: string[];
}

export type SkillCheckResult = LockedSkillCheckResult | RolledSkillCheckResult;

export function makeCheckLockKey(targetId: string, approachKey: string): string {
  return `${targetId}:${approachKey}`;
}

export function performSkillCheck(params: SkillCheckParams): SkillCheckResult {
  const {
    character,
    skill,
    dc,
    targetId,
    approachKey,
    lockedChecks,
    mode = 'normal',
    rng = defaultRng,
    bonusModifier = 0
  } = params;

  const lockKey = makeCheckLockKey(targetId, approachKey);

  if (lockedChecks.includes(lockKey)) {
    return {
      ok: false,
      locked: true,
      lockKey,
      updatedLockedChecks: [...lockedChecks]
    };
  }

  const roll = rollD20(rng, mode);
  const bonus = getSkillBonus(character, skill) + bonusModifier;
  const total = roll.natural + bonus;
  const success = total >= dc;

  const updatedLockedChecks = success ? [...lockedChecks] : [...lockedChecks, lockKey];

  return {
    ok: true,
    locked: false,
    lockKey,
    skill,
    dc,
    mode,
    rolls: roll.rolls,
    natural: roll.natural,
    bonus,
    total,
    success,
    isCriticalSuccess: roll.isCriticalSuccess,
    isCriticalFailure: roll.isCriticalFailure,
    updatedLockedChecks
  };
}
