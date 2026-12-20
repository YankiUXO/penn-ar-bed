import {
  DEFAULT_LLM_TIMEOUT_MS,
  extractJsonFromText,
  postJsonWithTimeout,
  type GenerateStructuredParams,
  type LLMProvider
} from './LLMProvider.js';

export interface GeminiProviderOptions {
  apiKey: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class GeminiProvider implements LLMProvider {
  readonly name = 'gemini';
  readonly model: string;
  readonly timeoutMs: number;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: GeminiProviderOptions) {
    if (!options.apiKey) {
      throw new Error('GeminiProvider requires a non-empty GEMINI_API_KEY');
    }
    this.apiKey = options.apiKey;
    this.model = options.model || 'gemini-2.5-flash';
    this.timeoutMs = options.timeoutMs ?? DEFAULT_LLM_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  isVertexExpressKey(): boolean {
    return this.apiKey.trim().startsWith('AQ.');
  }

  getEndpointUrl(): string {
    const encodedModel = encodeURIComponent(this.model);
    if (this.isVertexExpressKey()) {
      return `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodedModel}:generateContent?key=${encodeURIComponent(this.apiKey.trim())}`;
    }
    return `https://generativelanguage.googleapis.com/v1beta/models/${encodedModel}:generateContent`;
  }

  buildRequestHeaders(): Record<string, string> {
    if (this.isVertexExpressKey()) {
      return {
        'Content-Type': 'application/json'
      };
    }
    return {
      'Content-Type': 'application/json',
      'x-goog-api-key': this.apiKey
    };
  }

  buildRequestPayload(systemPrompt: string, userPrompt: string): Record<string, unknown> {
    return {
      systemInstruction: {
        parts: [{ text: systemPrompt }]
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: userPrompt }]
        }
      ],
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.4
      }
    };
  }

  async generateStructured<T>(params: GenerateStructuredParams<T>): Promise<T> {
    const payload = this.buildRequestPayload(params.systemPrompt, params.userPrompt);
    const data = (await postJsonWithTimeout(
      this.getEndpointUrl(),
      {
        method: 'POST',
        headers: this.buildRequestHeaders(),
        body: JSON.stringify(payload)
      },
      this.timeoutMs,
      this.fetchImpl
    )) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };

    const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    const parsed = extractJsonFromText(text);
    return params.schema.parse(parsed);
  }
}
