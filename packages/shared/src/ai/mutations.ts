import { z } from 'zod';
import { CANONICAL_ITEM_IDS } from '../dnd/inventory.js';
import { FACTION_IDS } from '../world/factions.js';
import { QUEST_IDS } from '../world/quests.js';
import { POI_IDS } from '../world/state.js';

export const BOAT_UNLOCK_METHODS = ['social', 'barter', 'leverage'] as const;
export const RELIC_MUTATION_OUTCOMES = ['yannig', 'katell', 'kept', 'submerged'] as const;

export const mutationSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('give_item'),
    itemId: z.enum(CANONICAL_ITEM_IDS),
    quantity: z.number().int().min(1).max(20)
  }),
  z.object({
    type: z.literal('remove_item'),
    itemId: z.enum(CANONICAL_ITEM_IDS),
    quantity: z.number().int().min(1).max(20)
  }),
  z.object({
    type: z.literal('rep_delta'),
    faction: z.enum(FACTION_IDS),
    delta: z.number().int().min(-25).max(25)
  }),
  z.object({
    type: z.literal('reveal_poi'),
    poiId: z.enum(POI_IDS)
  }),
  z.object({
    type: z.literal('unlock_boat'),
    method: z.enum(BOAT_UNLOCK_METHODS)
  }),
  z.object({
    type: z.literal('set_quest_stage'),
    questId: z.enum(QUEST_IDS),
    stage: z.string().min(1)
  }),
  z.object({
    type: z.literal('add_rumor'),
    rumorId: z.string().min(1),
    text: z.string().min(1)
  }),
  z.object({
    type: z.literal('set_relic_outcome'),
    outcome: z.enum(RELIC_MUTATION_OUTCOMES)
  })
]);

export type Mutation = z.infer<typeof mutationSchema>;
