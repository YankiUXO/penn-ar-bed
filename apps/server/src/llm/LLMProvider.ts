import type { z } from 'zod';

export interface GenerateStructuredParams<T> {
  systemPrompt: string;
  userPrompt: string;
  schema: z.ZodType<T>;
  context?: Record<string, unknown>;
}

export interface LLMProvider {
  readonly name: string;
  generateStructured<T>(params: GenerateStructuredParams<T>): Promise<T>;
}

export const DEFAULT_LLM_TIMEOUT_MS = 15_000;

export function extractJsonFromText(rawText: string): unknown {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('LLM returned an empty response');
  }

  // Strip optional markdown ```json ... ``` fences
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;

  try {
    return JSON.parse(candidate);
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      const slice = candidate.slice(firstBrace, lastBrace + 1);
      return JSON.parse(slice);
    }
    throw new Error(`Failed to parse JSON from LLM output: ${candidate.slice(0, 160)}`);
  }
}

export async function postJsonWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = DEFAULT_LLM_TIMEOUT_MS,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`LLM request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  try {
    const response = await fetchImpl(url, {
      ...init,
      signal: controller.signal
    });
    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      throw new Error(
        `LLM HTTP ${response.status} (${response.statusText}): ${errorText.slice(0, 250)}`
      );
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}
