import { z } from 'zod';
import { FACTION_IDS } from '../world/factions.js';
import { POI_IDS } from '../world/state.js';

export const npcProfileSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  role: z.string().min(1),
  faction: z.enum(FACTION_IDS),
  locationPoi: z.enum(POI_IDS),
  bio: z.string().min(1),
  secrets: z.array(z.string()),
  goals: z.array(z.string()),
  forbiddenTopics: z.array(z.string()),
  initialMood: z.number().int().min(-50).max(50),
  speechStyle: z.string().min(1)
});

export type NpcProfile = z.infer<typeof npcProfileSchema>;
