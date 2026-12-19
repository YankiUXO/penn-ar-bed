export const ABILITY_IDS = ['FOR', 'DEX', 'CON', 'INT', 'SAG', 'CHA'] as const;

export type AbilityId = (typeof ABILITY_IDS)[number];

export type AbilityScores = Record<AbilityId, number>;

export const ABILITY_LABELS: Record<AbilityId, string> = {
  FOR: 'Force',
  DEX: 'Dextérité',
  CON: 'Constitution',
  INT: 'Intelligence',
  SAG: 'Sagesse',
  CHA: 'Charisme'
};

export const ABILITY_MIN = 8;
export const ABILITY_MAX = 18;

export function getAbilityModifier(score: number): number {
  return Math.floor((score - 10) / 2);
}

export function getAbilityTotal(abilities: AbilityScores): number {
  return (
    abilities.FOR +
    abilities.DEX +
    abilities.CON +
    abilities.INT +
    abilities.SAG +
    abilities.CHA
  );
}
