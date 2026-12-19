import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  ARCHETYPE_IDS,
  CANONICAL_ITEM_IDS,
  SKILL_IDS,
  SPELL_IDS,
  abilityScoresSchema,
  worldStateSchema,
  type Character
} from '@penn-ar-bed/shared';
import { normalizeWorldState, type MemoryRepository } from '../db/memoryRepo.js';

const characterSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  archetypeId: z.enum(ARCHETYPE_IDS),
  level: z.number().int().min(1),
  abilities: abilityScoresSchema,
  proficiencies: z.array(z.enum(SKILL_IDS)),
  inventory: z.array(
    z.object({
      itemId: z.enum(CANONICAL_ITEM_IDS),
      quantity: z.number().int().min(0)
    })
  ),
  knownSpells: z.array(z.enum(SPELL_IDS)),
  lockedChecks: z.array(z.string()),
  stamina: z.number(),
  maxStamina: z.number(),
  maxCarryWeightKg: z.number()
});

const saveRequestSchema = z.object({
  sessionId: z.string().min(1),
  worldState: worldStateSchema.optional(),
  character: characterSchema.optional()
});

export function registerSaveRoutes(
  app: FastifyInstance,
  repo: MemoryRepository
): void {
  app.post('/api/save', async (request, reply) => {
    const parsed = saveRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: 'Invalid save payload',
        issues: parsed.error.issues
      });
    }

    const { sessionId, worldState, character } = parsed.data;
    const normalizedWorld = worldState
      ? normalizeWorldState({ ...worldState, sessionId })
      : undefined;

    if (normalizedWorld) {
      repo.saveWorldState(normalizedWorld);
    } else {
      repo.ensureSession(sessionId);
    }

    if (character) {
      repo.saveCharacter(sessionId, character as Character, normalizedWorld);
    }

    const save = repo.getSave(sessionId);
    return reply.send({ ok: true, save });
  });

  app.get('/api/save/:sessionId', async (request, reply) => {
    const params = request.params as { sessionId?: string };
    const sessionId = params.sessionId?.trim();
    if (!sessionId) {
      return reply.status(400).send({ error: 'sessionId is required' });
    }

    const save = repo.getSave(sessionId);
    if (!save) {
      return reply.status(404).send({ error: `Save not found for sessionId: ${sessionId}` });
    }

    const yannigState = repo.getNpcState(sessionId, 'yannig_ar_bleiz', -5);
    const katellState = repo.getNpcState(sessionId, 'katell_ar_gwern', 5);
    const yannigMemories = repo.getRecentMemories(sessionId, 'yannig_ar_bleiz', 10);
    const katellMemories = repo.getRecentMemories(sessionId, 'katell_ar_gwern', 10);

    return reply.send({
      ...save,
      npcs: {
        yannig_ar_bleiz: { state: yannigState, memories: yannigMemories },
        katell_ar_gwern: { state: katellState, memories: katellMemories }
      }
    });
  });
}
