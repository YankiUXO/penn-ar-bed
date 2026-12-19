import { z } from 'zod';
import { ARCHETYPE_IDS } from '../dnd/archetypes.js';
import { CANONICAL_ITEM_IDS } from '../dnd/inventory.js';
import { SKILL_IDS } from '../dnd/skills.js';
import { QUEST_IDS } from '../world/quests.js';
import { POI_IDS, RELIC_OUTCOMES, WEATHER_TYPES } from '../world/state.js';
import { mutationSchema } from './mutations.js';

export const abilityScoresSchema = z.object({
  FOR: z.number().int(),
  DEX: z.number().int(),
  CON: z.number().int(),
  INT: z.number().int(),
  SAG: z.number().int(),
  CHA: z.number().int()
});

export const reputationSchema = z.object({
  seigneurs: z.number(),
  clerge: z.number(),
  ancienne_foi: z.number(),
  marins: z.number()
});

export const worldFlagsSchema = z.object({
  boatUnlocked: z.boolean(),
  boatStolen: z.boolean(),
  steleDeciphered: z.boolean(),
  chestOpened: z.boolean(),
  currentsRead: z.boolean(),
  relicTaken: z.boolean(),
  relicOutcome: z.enum(RELIC_OUTCOMES)
});

export const questStageSchema = z.object({
  id: z.enum(QUEST_IDS),
  title: z.string(),
  stage: z.string(),
  description: z.string(),
  completed: z.boolean()
});

export const rumorEntrySchema = z.object({
  id: z.string(),
  title: z.string(),
  text: z.string(),
  sourceNpcId: z.string(),
  conditions: z.array(z.string()).optional()
});

export const worldStateSchema = z.object({
  sessionId: z.string().min(1),
  timeOfDay: z.number(),
  dayCount: z.number().int().min(1),
  tideHeight: z.number(),
  wind: z.object({
    directionRad: z.number(),
    speedKnots: z.number(),
    gustFactor: z.number()
  }),
  weather: z.enum(WEATHER_TYPES),
  fogDensity: z.number(),
  discoveredPois: z.array(z.enum(POI_IDS)),
  reputation: reputationSchema,
  flags: worldFlagsSchema,
  quests: z.record(z.enum(QUEST_IDS), questStageSchema).optional(),
  rumors: z.array(rumorEntrySchema).optional()
});

export const playerSummarySchema = z.object({
  name: z.string().min(1),
  archetypeId: z.enum(ARCHETYPE_IDS),
  abilities: abilityScoresSchema,
  proficiencies: z.array(z.enum(SKILL_IDS)),
  inventory: z.array(
    z.object({
      itemId: z.enum(CANONICAL_ITEM_IDS),
      quantity: z.number().int().min(0)
    })
  ),
  reputation: reputationSchema,
  flags: worldFlagsSchema
});

export const dialogueOutcomeSchema = z.object({
  reply: z.string().min(1),
  moodDelta: z.number().int().min(-20).max(20),
  memorySummary: z.string(),
  mutations: z.array(mutationSchema),
  suggestedReplies: z.array(z.string())
});

export const evaluateDialogueRequestSchema = z.object({
  sessionId: z.string().min(1),
  npcId: z.string().min(1),
  playerMessage: z.string().min(1),
  worldState: worldStateSchema,
  playerSummary: playerSummarySchema,
  lockedApproaches: z.array(z.string())
});

export const evaluateDialogueResponseSchema = z.object({
  requiresCheck: z.boolean(),
  skill: z.enum(SKILL_IDS).optional(),
  dc: z.number().int().min(5).max(25).optional(),
  approachKey: z.string().min(1).optional(),
  reason: z.string(),
  shortCircuit: dialogueOutcomeSchema.optional()
});

export const resolveDialogueRequestSchema = z.object({
  sessionId: z.string().min(1),
  npcId: z.string().min(1),
  playerMessage: z.string().min(1),
  approachKey: z.string().min(1),
  checkResult: z.object({
    skill: z.enum(SKILL_IDS),
    dc: z.number().int().min(5).max(25),
    rollTotal: z.number().int(),
    natural: z.number().int().min(1).max(20),
    success: z.boolean(),
    isCriticalSuccess: z.boolean(),
    isCriticalFailure: z.boolean()
  }),
  worldState: worldStateSchema,
  playerSummary: playerSummarySchema
});

export const resolveDialogueResponseSchema = dialogueOutcomeSchema;

export type EvaluateDialogueRequest = z.infer<typeof evaluateDialogueRequestSchema>;
export type EvaluateDialogueResponse = z.infer<typeof evaluateDialogueResponseSchema>;
export type ResolveDialogueRequest = z.infer<typeof resolveDialogueRequestSchema>;
export type ResolveDialogueResponse = z.infer<typeof resolveDialogueResponseSchema>;
