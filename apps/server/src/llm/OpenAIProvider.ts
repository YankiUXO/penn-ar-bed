import {
  DEFAULT_LLM_TIMEOUT_MS,
  extractJsonFromText,
  postJsonWithTimeout,
  type GenerateStructuredParams,
  type LLMProvider
} from './LLMProvider.js';

export interface OpenAIProviderOptions {
  apiKey: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class OpenAIProvider implements LLMProvider {
  readonly name = 'openai';
  readonly model: string;
  readonly timeoutMs: number;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: OpenAIProviderOptions) {
    if (!options.apiKey) {
      throw new Error('OpenAIProvider requires a non-empty OPENAI_API_KEY');
    }
    this.apiKey = options.apiKey;
    this.model = options.model || 'gpt-4o-mini';
    this.timeoutMs = options.timeoutMs ?? DEFAULT_LLM_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  getEndpointUrl(): string {
    return 'https://api.openai.com/v1/chat/completions';
  }

  buildRequestPayload(systemPrompt: string, userPrompt: string): Record<string, unknown> {
    return {
      model: this.model,
      temperature: 0.4,
      response_format: { type: 'json_object' },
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
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`
        },
        body: JSON.stringify(payload)
      },
      this.timeoutMs,
      this.fetchImpl
    )) as {
      choices?: Array<{
        message?: { content?: string };
      }>;
    };

    const text = data.choices?.[0]?.message?.content ?? '';
    const parsed = extractJsonFromText(text);
    return params.schema.parse(parsed);
  }
}
