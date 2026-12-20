import { describe, expect, it, vi } from 'vitest';
import { evaluateDialogueResponseSchema } from '@penn-ar-bed/shared';
import { loadConfig } from '../src/config.js';
import { AnthropicProvider } from '../src/llm/AnthropicProvider.js';
import { GeminiProvider } from '../src/llm/GeminiProvider.js';
import { OllamaProvider } from '../src/llm/OllamaProvider.js';
import { OpenAIProvider } from '../src/llm/OpenAIProvider.js';
import { createProvider } from '../src/llm/providerFactory.js';

const sampleResponsePayload = {
  requiresCheck: true,
  skill: 'persuasion',
  dc: 12,
  approachKey: 'persuade_boat',
  reason: 'Convaincre Yannig de confier sa barque.'
};

describe('LLM Providers & Factory', () => {
  it('providerFactory creates mock by default and handles missing keys cleanly', () => {
    const mockCfg = loadConfig({ LLM_PROVIDER: 'mock' });
    expect(createProvider(mockCfg).name).toBe('mock');

    const geminiMissing = loadConfig({ LLM_PROVIDER: 'gemini', GEMINI_API_KEY: '' });
    expect(() => createProvider(geminiMissing)).toThrow(/GEMINI_API_KEY/);
    expect(createProvider(geminiMissing, { fallbackToMock: true }).name).toBe('mock');

    const geminiOk = loadConfig({
      LLM_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'test-key',
      GEMINI_MODEL: 'gemini-2.5-flash'
    });
    expect(createProvider(geminiOk).name).toBe('gemini');
    expect(createProvider(loadConfig({ LLM_PROVIDER: 'ollama' })).name).toBe('ollama');
  });

  it('GeminiProvider formats request with responseMimeType application/json and parses response', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: '```json\n' + JSON.stringify(sampleResponsePayload) + '\n```'
                  }
                ]
              }
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const provider = new GeminiProvider({
      apiKey: 'gem-key',
      model: 'gemini-2.5-flash',
      fetchImpl: fetchMock
    });

    const parsed = await provider.generateStructured({
      systemPrompt: 'sys',
      userPrompt: 'usr',
      schema: evaluateDialogueResponseSchema
    });

    expect(parsed.requiresCheck).toBe(true);
    expect(parsed.skill).toBe('persuasion');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('gemini-2.5-flash:generateContent');
    const headers = init?.headers as Record<string, string>;
    expect(headers['x-goog-api-key']).toBe('gem-key');
    const body = JSON.parse(String(init?.body));
    expect(body.generationConfig.responseMimeType).toBe('application/json');
  });

  it('GeminiProvider routes AQ. keys to AI Studio first, falls back to Vertex on 403, and honors explicit vertexExpress', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: 'Blocked on AI Studio' } }), {
          status: 403,
          statusText: 'Forbidden'
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: JSON.stringify(sampleResponsePayload) }]
                }
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

    const provider = new GeminiProvider({
      apiKey: 'AQ.test-key',
      model: 'gemini-2.5-flash',
      fetchImpl: fetchMock
    });

    expect(provider.getEndpointUrl()).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent'
    );

    const parsed = await provider.generateStructured({
      systemPrompt: 'sys',
      userPrompt: 'usr',
      schema: evaluateDialogueResponseSchema
    });

    expect(parsed.requiresCheck).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent'
    );
    expect(String(fetchMock.mock.calls[1][0])).toBe(
      'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-2.5-flash:generateContent'
    );
    const fallbackHeaders = fetchMock.mock.calls[1][1]?.headers as Record<string, string>;
    expect(fallbackHeaders['x-goog-api-key']).toBe('AQ.test-key');

    const vertexProvider = new GeminiProvider({
      apiKey: 'AQ.test-vertex-key',
      model: 'gemini-2.5-flash',
      vertexExpress: true,
      fetchImpl: fetchMock
    });
    expect(vertexProvider.getEndpointUrl()).toBe(
      'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-2.5-flash:generateContent'
    );
  });

  it('OpenAIProvider formats chat completions request and validates Zod schema', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(sampleResponsePayload) } }]
        }),
        { status: 200 }
      )
    );

    const provider = new OpenAIProvider({
      apiKey: 'oa-key',
      model: 'gpt-4o-mini',
      fetchImpl: fetchMock
    });

    const parsed = await provider.generateStructured({
      systemPrompt: 'sys',
      userPrompt: 'usr',
      schema: evaluateDialogueResponseSchema
    });

    expect(parsed.approachKey).toBe('persuade_boat');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer oa-key');
    const body = JSON.parse(String(init?.body));
    expect(body.response_format).toEqual({ type: 'json_object' });
  });

  it('AnthropicProvider sends x-api-key and anthropic-version headers', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(
        JSON.stringify({
          content: [{ type: 'text', text: JSON.stringify(sampleResponsePayload) }]
        }),
        { status: 200 }
      )
    );

    const provider = new AnthropicProvider({
      apiKey: 'ant-key',
      model: 'claude-3-5-haiku-latest',
      fetchImpl: fetchMock
    });

    const parsed = await provider.generateStructured({
      systemPrompt: 'sys',
      userPrompt: 'usr',
      schema: evaluateDialogueResponseSchema
    });

    expect(parsed.dc).toBe(12);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    const headers = init?.headers as Record<string, string>;
    expect(headers['x-api-key']).toBe('ant-key');
    expect(headers['anthropic-version']).toBe('2023-06-01');
  });

  it('OllamaProvider calls /api/chat with format json and propagates HTTP errors', async () => {
    const okFetch = vi.fn<typeof fetch>(async () =>
      new Response(
        JSON.stringify({
          message: { content: JSON.stringify(sampleResponsePayload) }
        }),
        { status: 200 }
      )
    );

    const provider = new OllamaProvider({
      baseUrl: 'http://localhost:11434/',
      model: 'mistral',
      fetchImpl: okFetch
    });

    const parsed = await provider.generateStructured({
      systemPrompt: 'sys',
      userPrompt: 'usr',
      schema: evaluateDialogueResponseSchema
    });
    expect(parsed.skill).toBe('persuasion');
    expect(okFetch.mock.calls[0][0]).toBe('http://localhost:11434/api/chat');

    const failFetch = vi.fn<typeof fetch>(async () =>
      new Response('model not found', { status: 404, statusText: 'Not Found' })
    );
    const failingProvider = new OllamaProvider({ fetchImpl: failFetch });
    await expect(
      failingProvider.generateStructured({
        systemPrompt: 'sys',
        userPrompt: 'usr',
        schema: evaluateDialogueResponseSchema
      })
    ).rejects.toThrow(/LLM HTTP 404/);
  });
});
