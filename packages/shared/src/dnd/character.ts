import type { FactionId } from '../world/factions.js';
import type { WorldState } from '../world/state.js';
import type { AbilityScores } from './abilities.js';
import type { ArchetypeId } from './archetypes.js';
import type { InventoryItem } from './inventory.js';
import type { SkillId } from './skills.js';
import type { SpellId } from './spells.js';

export interface Character {
  id: string;
  name: string;
  archetypeId: ArchetypeId;
  level: number;
  abilities: AbilityScores;
  proficiencies: SkillId[];
  inventory: InventoryItem[];
  knownSpells: SpellId[];
  lockedChecks: string[];
  stamina: number;
  maxStamina: number;
  maxCarryWeightKg: number;
}

export interface PlayerSummary {
  name: string;
  archetypeId: ArchetypeId;
  abilities: AbilityScores;
  proficiencies: SkillId[];
  inventory: InventoryItem[];
  reputation: Record<FactionId, number>;
  flags: WorldState['flags'];
}

export function toPlayerSummary(
  character: Character,
  worldState: WorldState
): PlayerSummary {
  return {
    name: character.name,
    archetypeId: character.archetypeId,
    abilities: { ...character.abilities },
    proficiencies: [...character.proficiencies],
    inventory: character.inventory.map((item) => ({ ...item })),
    reputation: { ...worldState.reputation },
    flags: { ...worldState.flags }
  };
}
