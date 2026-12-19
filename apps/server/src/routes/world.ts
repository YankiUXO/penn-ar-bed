import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { worldStateSchema } from '@penn-ar-bed/shared';
import { normalizeWorldState, type MemoryRepository } from '../db/memoryRepo.js';
import { generateDynamicRumors } from '../gm/questDirector.js';

const wrappedWorldStateSchema = z.object({
  sessionId: z.string().min(1).optional(),
  worldState: worldStateSchema
});

export function registerWorldRoutes(
  app: FastifyInstance,
  repo: MemoryRepository
): void {
  app.get('/api/world/state', async (request, reply) => {
    const query = request.query as { sessionId?: string };
    const sessionId = query.sessionId?.trim();
    if (!sessionId) {
      return reply.status(400).send({ error: 'sessionId query parameter is required' });
    }

    const worldState = repo.ensureSession(sessionId);
    const questLog = repo.getQuestLog(sessionId);
    return reply.send({ worldState, questLog });
  });

  app.post('/api/world/state', async (request, reply) => {
    const directParsed = worldStateSchema.safeParse(request.body);
    let worldState = directParsed.success ? directParsed.data : null;

    if (!worldState) {
      const wrappedParsed = wrappedWorldStateSchema.safeParse(request.body);
      if (wrappedParsed.success) {
        worldState = {
          ...wrappedParsed.data.worldState,
          sessionId:
            wrappedParsed.data.sessionId ?? wrappedParsed.data.worldState.sessionId
        };
      }
    }

    if (!worldState) {
      return reply.status(400).send({
        error: 'Invalid worldState payload',
        issues: directParsed.error?.issues ?? []
      });
    }

    const saved = repo.saveWorldState(normalizeWorldState(worldState));
    if (saved.flags.boatStolen) {
      repo.logWorldEvent(saved.sessionId, 'boat_stolen_reported', {
        timeOfDay: saved.timeOfDay
      });
    }

    return reply.send({ ok: true, worldState: saved });
  });

  app.get('/api/world/rumors', async (request, reply) => {
    const query = request.query as { sessionId?: string };
    const sessionId = query.sessionId?.trim();
    if (!sessionId) {
      return reply.status(400).send({ error: 'sessionId query parameter is required' });
    }

    const worldState = repo.ensureSession(sessionId);
    const events = repo.getWorldEvents(sessionId, 30);
    const rumors = generateDynamicRumors(worldState, events);
    return reply.send({ sessionId, rumors });
  });
}
