import {
  DEFAULT_LLM_TIMEOUT_MS,
  extractJsonFromText,
  postJsonWithTimeout,
  type GenerateStructuredParams,
  type LLMProvider
} from './LLMProvider.js';

export interface OllamaProviderOptions {
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class OllamaProvider implements LLMProvider {
  readonly name = 'ollama';
  readonly baseUrl: string;
  readonly model: string;
  readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: OllamaProviderOptions = {}) {
    this.baseUrl = (options.baseUrl || 'http://localhost:11434').replace(/\/+$/, '');
    this.model = options.model || 'mistral';
    this.timeoutMs = options.timeoutMs ?? DEFAULT_LLM_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  getEndpointUrl(): string {
    return `${this.baseUrl}/api/chat`;
  }

  buildRequestPayload(systemPrompt: string, userPrompt: string): Record<string, unknown> {
    return {
      model: this.model,
      stream: false,
      format: 'json',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ]
    };
  }

  async generateStructured<T>(params: GenerateStructuredParams<T>): Promise<T> {
    const payload = this.buildRequestPayload(params.systemPrompt, params.userPrompt);
    const data = (await postJsonWithTimeout(
      this.getEndpointUrl(),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      },
      this.timeoutMs,
      this.fetchImpl
    )) as {
      message?: { content?: string };
      response?: string;
    };

    const text = data.message?.content ?? data.response ?? '';
    const parsed = extractJsonFromText(text);
    return params.schema.parse(parsed);
  }
}
