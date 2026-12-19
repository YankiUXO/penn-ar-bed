import { getAbilityModifier, type AbilityId, type AbilityScores } from './abilities.js';

export const SKILL_IDS = [
  'persuasion',
  'intimidation',
  'tromperie',
  'arcane',
  'histoire',
  'survie',
  'nature',
  'perception',
  'discretion',
  'escamotage',
  'athletisme'
] as const;

export type SkillId = (typeof SKILL_IDS)[number];

export const PROFICIENCY_BONUS = 2;

export const SKILL_ABILITY_MAP: Record<SkillId, AbilityId> = {
  persuasion: 'CHA',
  intimidation: 'CHA',
  tromperie: 'CHA',
  arcane: 'INT',
  histoire: 'INT',
  survie: 'SAG',
  nature: 'INT',
  perception: 'SAG',
  discretion: 'DEX',
  escamotage: 'DEX',
  athletisme: 'FOR'
};

export const SKILL_LABELS: Record<SkillId, string> = {
  persuasion: 'Persuasion',
  intimidation: 'Intimidation',
  tromperie: 'Tromperie',
  arcane: 'Arcanes',
  histoire: 'Histoire',
  survie: 'Survie',
  nature: 'Nature',
  perception: 'Perception',
  discretion: 'Discrétion',
  escamotage: 'Escamotage',
  athletisme: 'Athlétisme'
};

export interface SkillCheckCharacterLike {
  abilities: AbilityScores;
  proficiencies: readonly SkillId[];
}

export function getSkillBonus(character: SkillCheckCharacterLike, skill: SkillId): number {
  const ability = SKILL_ABILITY_MAP[skill];
  const baseMod = getAbilityModifier(character.abilities[ability]);
  const prof = character.proficiencies.includes(skill) ? PROFICIENCY_BONUS : 0;
  return baseMod + prof;
}
