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
  vertexExpress?: boolean;
  fetchImpl?: typeof fetch;
}

export class GeminiProvider implements LLMProvider {
  readonly name = 'gemini';
  readonly model: string;
  readonly timeoutMs: number;
  readonly vertexExpress: boolean;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: GeminiProviderOptions) {
    if (!options.apiKey) {
      throw new Error('GeminiProvider requires a non-empty GEMINI_API_KEY');
    }
    this.apiKey = options.apiKey.trim();
    this.model = options.model || 'gemini-3.5-flash-lite';
    this.timeoutMs = options.timeoutMs ?? DEFAULT_LLM_TIMEOUT_MS;
    this.vertexExpress = Boolean(options.vertexExpress);
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  getEndpointUrl(useVertexExpress = this.vertexExpress): string {
    const encodedModel = encodeURIComponent(this.model);
    if (useVertexExpress) {
      return `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodedModel}:generateContent`;
    }
    return `https://generativelanguage.googleapis.com/v1beta/models/${encodedModel}:generateContent`;
  }

  buildRequestHeaders(): Record<string, string> {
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
    const requestInit: RequestInit = {
      method: 'POST',
      headers: this.buildRequestHeaders(),
      body: JSON.stringify(payload)
    };

    let data: {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };

    try {
      data = (await postJsonWithTimeout(
        this.getEndpointUrl(this.vertexExpress),
        requestInit,
        this.timeoutMs,
        this.fetchImpl
      )) as typeof data;
    } catch (err) {
      const canFallbackToVertex =
        !this.vertexExpress &&
        this.apiKey.startsWith('AQ.') &&
        err instanceof Error &&
        /LLM HTTP (401|403)\b/i.test(err.message);
      if (!canFallbackToVertex) {
        throw err;
      }
      data = (await postJsonWithTimeout(
        this.getEndpointUrl(true),
        requestInit,
        this.timeoutMs,
        this.fetchImpl
      )) as typeof data;
    }

    const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    const parsed = extractJsonFromText(text);
    return params.schema.parse(parsed);
  }
}
