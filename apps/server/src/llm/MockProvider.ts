import {
  evaluateMockDialogue,
  resolveMockDialogue,
  type EvaluateDialogueRequest,
  type EvaluateDialogueResponse,
  type ResolveDialogueRequest,
  type ResolveDialogueResponse
} from '@penn-ar-bed/shared';
import type { GenerateStructuredParams, LLMProvider } from './LLMProvider.js';

export class MockProvider implements LLMProvider {
  readonly name = 'mock';

  async generateStructured<T>(params: GenerateStructuredParams<T>): Promise<T> {
    const ctx = params.context ?? {};
    const phase = ctx.phase as 'evaluate' | 'resolve' | undefined;

    if (phase === 'evaluate') {
      const req = ctx.request as EvaluateDialogueRequest;
      const result = this.evaluateDialogue(req);
      return params.schema.parse(result);
    }

    if (phase === 'resolve') {
      const req = ctx.request as ResolveDialogueRequest;
      const result = this.resolveDialogue(req);
      return params.schema.parse(result);
    }

    throw new Error(
      'MockProvider requires context.phase ("evaluate" | "resolve") and context.request'
    );
  }

  evaluateDialogue(req: EvaluateDialogueRequest): EvaluateDialogueResponse {
    return evaluateMockDialogue(req);
  }

  resolveDialogue(req: ResolveDialogueRequest): ResolveDialogueResponse {
    return resolveMockDialogue(req);
  }
}
