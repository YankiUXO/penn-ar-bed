// D&D 5e core
export {
  ABILITY_IDS,
  ABILITY_LABELS,
  ABILITY_MAX,
  ABILITY_MIN,
  getAbilityModifier,
  getAbilityTotal,
  type AbilityId,
  type AbilityScores
} from './dnd/abilities.js';

export {
  PROFICIENCY_BONUS,
  SKILL_ABILITY_MAP,
  SKILL_IDS,
  SKILL_LABELS,
  getSkillBonus,
  type SkillCheckCharacterLike,
  type SkillId
} from './dnd/skills.js';

export {
  createSeededRng,
  defaultRng,
  rollD20,
  type DiceRollResult,
  type RollMode
} from './dnd/dice.js';

export {
  makeCheckLockKey,
  performSkillCheck,
  type LockedSkillCheckResult,
  type RolledSkillCheckResult,
  type SkillCheckParams,
  type SkillCheckResult
} from './dnd/checks.js';

export {
  ARCHETYPES,
  ARCHETYPE_IDS,
  adjustCharacterAbilities,
  createCharacterFromArchetype,
  type ArchetypeDefinition,
  type ArchetypeId
} from './dnd/archetypes.js';

export {
  SPELLS,
  SPELL_IDS,
  type SpellDefinition,
  type SpellId
} from './dnd/spells.js';

export {
  CANONICAL_ITEM_IDS,
  ITEM_CATALOG,
  addItemToInventory,
  computeInventoryWeightKg,
  getItemQuantity,
  getMaxCarryWeightKg,
  isEncumbered,
  removeItemFromInventory,
  type CanonicalItemId,
  type InventoryItem,
  type ItemDefinition
} from './dnd/inventory.js';

export {
  toPlayerSummary,
  type Character,
  type PlayerSummary
} from './dnd/character.js';

// Maritime Gerstner spectrum
export {
  DEFAULT_WAVE_SPECTRUM,
  SEA_STATE_SCALES,
  WEATHER_SEA_SCALE,
  getSeaScaleForWeather,
  getWaveDisplacementAndNormal,
  getWaveHeight,
  type GerstnerWave,
  type SeaState,
  type WaveSample
} from './maritime/waveSpectrum.js';

// World geography, state, factions, quests
export {
  LANDMARK_COORDS,
  PLAYER_SPAWN,
  PLAYER_SPAWN_XZ,
  POI_COORDS,
  QUAY_BOUNDS,
  getPlayerSpawnPosition,
  getSurfaceMaterial,
  getTerrainHeight,
  getWaterDepth,
  type Point2D,
  type SurfaceMaterial
} from './world/geography.js';

export {
  FACTION_IDS,
  FACTION_LABELS,
  REPUTATION_MAX,
  REPUTATION_MIN,
  clampReputation,
  createDefaultReputation,
  type FactionId
} from './world/factions.js';

export {
  INITIAL_QUESTS,
  QUEST_IDS,
  type QuestId,
  type QuestStage,
  type RumorEntry
} from './world/quests.js';

export {
  POI_IDS,
  RELIC_OUTCOMES,
  WEATHER_TYPES,
  createInitialWorldState,
  type PoiId,
  type RelicOutcome,
  type WeatherType,
  type WindState,
  type WorldFlags,
  type WorldState
} from './world/state.js';

// AI dialogue & mutations
export { npcProfileSchema, type NpcProfile } from './ai/npcSchema.js';

export {
  BOAT_UNLOCK_METHODS,
  RELIC_MUTATION_OUTCOMES,
  mutationSchema,
  type Mutation
} from './ai/mutations.js';

export {
  abilityScoresSchema,
  dialogueOutcomeSchema,
  evaluateDialogueRequestSchema,
  evaluateDialogueResponseSchema,
  playerSummarySchema,
  questStageSchema,
  reputationSchema,
  resolveDialogueRequestSchema,
  resolveDialogueResponseSchema,
  rumorEntrySchema,
  worldFlagsSchema,
  worldStateSchema,
  type EvaluateDialogueRequest,
  type EvaluateDialogueResponse,
  type ResolveDialogueRequest,
  type ResolveDialogueResponse
} from './ai/dialogueContract.js';

export {
  evaluateMockDialogue,
  generateStaticRumors,
  resolveMockDialogue
} from './ai/mockDialogueEngine.js';
