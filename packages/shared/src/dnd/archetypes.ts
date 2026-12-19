import type { FactionId } from '../world/factions.js';
import {
  ABILITY_IDS,
  ABILITY_MAX,
  ABILITY_MIN,
  getAbilityTotal,
  type AbilityScores
} from './abilities.js';
import type { Character } from './character.js';
import { getMaxCarryWeightKg, type InventoryItem } from './inventory.js';
import type { SkillId } from './skills.js';
import type { SpellId } from './spells.js';

export const ARCHETYPE_IDS = [
  'erudit_barde',
  'marin_contrebandier',
  'druide_landes'
] as const;

export type ArchetypeId = (typeof ARCHETYPE_IDS)[number];

export interface ArchetypeDefinition {
  id: ArchetypeId;
  name: string;
  defaultCharacterName: string;
  subtitle: string;
  description: string;
  abilities: AbilityScores;
  proficiencies: readonly SkillId[];
  startingReputation: Partial<Record<FactionId, number>>;
  startingGear: readonly InventoryItem[];
  knownSpells: readonly SpellId[];
}

export const ARCHETYPES: Record<ArchetypeId, ArchetypeDefinition> = {
  erudit_barde: {
    id: 'erudit_barde',
    name: 'Érudit / Barde errant',
    defaultCharacterName: 'Maeldan ar Skol',
    subtitle: 'Clerc voyageur & conteur de Cornouaille',
    description:
      "Formé aux chroniques d'Ys et à l'art de délier les langues sur les quais comme dans les presbytères.",
    abilities: { FOR: 9, DEX: 11, CON: 10, INT: 15, SAG: 12, CHA: 16 },
    proficiencies: ['persuasion', 'histoire', 'arcane', 'tromperie'],
    startingReputation: { clerge: 5, seigneurs: 5 },
    startingGear: [
      { itemId: 'lanterne', quantity: 1 },
      { itemId: 'huile_lanterne', quantity: 2 },
      { itemId: 'pieces_argent', quantity: 8 }
    ],
    knownSpells: ['tan_noz', 'gwel_ar_choad']
  },
  marin_contrebandier: {
    id: 'marin_contrebandier',
    name: 'Marin / Contrebandier',
    defaultCharacterName: 'Riwal ar Mor',
    subtitle: 'Pilote des brumes & coureur de grèves',
    description:
      "Habitué des passes rocheuses de Douarnenez, des nœuds marins et des débarquements sans lanterne.",
    abilities: { FOR: 13, DEX: 16, CON: 13, INT: 10, SAG: 14, CHA: 9 },
    proficiencies: ['survie', 'discretion', 'escamotage', 'athletisme'],
    startingReputation: { marins: 10 },
    startingGear: [
      { itemId: 'lanterne', quantity: 1 },
      { itemId: 'huile_lanterne', quantity: 2 },
      { itemId: 'cordage', quantity: 1 },
      { itemId: 'pieces_argent', quantity: 6 }
    ],
    knownSpells: ['tan_noz', 'gwel_ar_choad']
  },
  druide_landes: {
    id: 'druide_landes',
    name: 'Druide des Landes',
    defaultCharacterName: 'Gwenaël ar Goad',
    subtitle: "Gardien des ajoncs & de l'Ancienne Foi",
    description:
      'Héritier des chants anciens de la lande bretonne, attentif aux courants et aux pierres levées.',
    abilities: { FOR: 10, DEX: 12, CON: 14, INT: 12, SAG: 16, CHA: 11 },
    proficiencies: ['nature', 'arcane', 'perception', 'survie'],
    startingReputation: { ancienne_foi: 15, clerge: -5 },
    startingGear: [
      { itemId: 'lanterne', quantity: 1 },
      { itemId: 'huile_lanterne', quantity: 2 },
      { itemId: 'herbe_sainte', quantity: 1 }
    ],
    knownSpells: ['tan_noz', 'gwel_ar_choad']
  }
};

function validateAbilityScores(
  abilities: AbilityScores,
  expectedSum: number
): void {
  for (const abilityId of ABILITY_IDS) {
    const score = abilities[abilityId];
    if (!Number.isInteger(score) || score < ABILITY_MIN || score > ABILITY_MAX) {
      throw new Error(
        `Ability ${abilityId} must be an integer between ${ABILITY_MIN} and ${ABILITY_MAX} (received ${score}).`
      );
    }
  }
  const actualSum = getAbilityTotal(abilities);
  if (actualSum !== expectedSum) {
    throw new Error(
      `Total ability score sum must remain ${expectedSum} (received ${actualSum}).`
    );
  }
}

export function createCharacterFromArchetype(
  archetypeId: ArchetypeId,
  customName?: string,
  customAbilities?: AbilityScores
): Character {
  const def = ARCHETYPES[archetypeId];
  const baseAbilities: AbilityScores = { ...def.abilities };

  if (customAbilities) {
    validateAbilityScores(customAbilities, getAbilityTotal(baseAbilities));
  }

  const abilities = customAbilities ? { ...customAbilities } : baseAbilities;
  const maxStamina = 100 + Math.max(0, abilities.CON - 10) * 5;
  const trimmedName = customName?.trim();

  return {
    id: `char-${archetypeId}`,
    name: trimmedName && trimmedName.length > 0 ? trimmedName : def.defaultCharacterName,
    archetypeId,
    level: 1,
    abilities,
    proficiencies: [...def.proficiencies],
    inventory: def.startingGear.map((item) => ({ ...item })),
    knownSpells: [...def.knownSpells],
    lockedChecks: [],
    stamina: maxStamina,
    maxStamina,
    maxCarryWeightKg: getMaxCarryWeightKg(abilities.FOR)
  };
}

export function adjustCharacterAbilities(
  character: Character,
  newAbilities: AbilityScores
): Character {
  const expectedSum = getAbilityTotal(character.abilities);
  validateAbilityScores(newAbilities, expectedSum);

  const abilities: AbilityScores = { ...newAbilities };
  const maxStamina = 100 + Math.max(0, abilities.CON - 10) * 5;

  return {
    ...character,
    abilities,
    maxStamina,
    stamina: Math.min(character.stamina, maxStamina),
    maxCarryWeightKg: getMaxCarryWeightKg(abilities.FOR)
  };
}
