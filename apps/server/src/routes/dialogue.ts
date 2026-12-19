import type { FastifyInstance } from 'fastify';
import {
  evaluateDialogueRequestSchema,
  resolveDialogueRequestSchema
} from '@penn-ar-bed/shared';
import {
  UnknownNpcError,
  type DialogueOrchestrator
} from '../gm/dialogueOrchestrator.js';

export function registerDialogueRoutes(
  app: FastifyInstance,
  orchestrator: DialogueOrchestrator
): void {
  app.post('/api/dialogue/evaluate', async (request, reply) => {
    const parsed = evaluateDialogueRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: 'Invalid evaluate dialogue payload',
        issues: parsed.error.issues
      });
    }

    try {
      const result = await orchestrator.evaluate(parsed.data);
      return reply.send(result);
    } catch (err) {
      if (err instanceof UnknownNpcError) {
        return reply.status(404).send({ error: err.message });
      }
      request.log.error(err, 'Dialogue evaluate failed');
      return reply.status(500).send({
        error: err instanceof Error ? err.message : 'Dialogue evaluate failed'
      });
    }
  });

  app.post('/api/dialogue/resolve', async (request, reply) => {
    const parsed = resolveDialogueRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: 'Invalid resolve dialogue payload',
        issues: parsed.error.issues
      });
    }

    try {
      const result = await orchestrator.resolve(parsed.data);
      return reply.send(result);
    } catch (err) {
      if (err instanceof UnknownNpcError) {
        return reply.status(404).send({ error: err.message });
      }
      request.log.error(err, 'Dialogue resolve failed');
      return reply.status(500).send({
        error: err instanceof Error ? err.message : 'Dialogue resolve failed'
      });
    }
  });
}
