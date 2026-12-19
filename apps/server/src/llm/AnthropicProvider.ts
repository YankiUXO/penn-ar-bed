import {
  DEFAULT_LLM_TIMEOUT_MS,
  extractJsonFromText,
  postJsonWithTimeout,
  type GenerateStructuredParams,
  type LLMProvider
} from './LLMProvider.js';

export interface AnthropicProviderOptions {
  apiKey: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class AnthropicProvider implements LLMProvider {
  readonly name = 'anthropic';
  readonly model: string;
  readonly timeoutMs: number;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: AnthropicProviderOptions) {
    if (!options.apiKey) {
      throw new Error('AnthropicProvider requires a non-empty ANTHROPIC_API_KEY');
    }
    this.apiKey = options.apiKey;
    this.model = options.model || 'claude-3-5-haiku-latest';
    this.timeoutMs = options.timeoutMs ?? DEFAULT_LLM_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  getEndpointUrl(): string {
    return 'https://api.anthropic.com/v1/messages';
  }

  buildRequestPayload(systemPrompt: string, userPrompt: string): Record<string, unknown> {
    return {
      model: this.model,
      max_tokens: 1024,
      temperature: 0.4,
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }]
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
          'x-api-key': this.apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify(payload)
      },
      this.timeoutMs,
      this.fetchImpl
    )) as {
      content?: Array<{ type?: string; text?: string }>;
    };

    const textBlock = data.content?.find((c) => c.type === 'text') ?? data.content?.[0];
    const parsed = extractJsonFromText(textBlock?.text ?? '');
    return params.schema.parse(parsed);
  }
}
