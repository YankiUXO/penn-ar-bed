import type { ServerConfig } from '../config.js';
import { AnthropicProvider } from './AnthropicProvider.js';
import { GeminiProvider } from './GeminiProvider.js';
import type { LLMProvider } from './LLMProvider.js';
import { MockProvider } from './MockProvider.js';
import { OllamaProvider } from './OllamaProvider.js';
import { OpenAIProvider } from './OpenAIProvider.js';

export interface CreateProviderOptions {
  fallbackToMock?: boolean;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function createProvider(
  config: ServerConfig,
  options: CreateProviderOptions = {}
): LLMProvider {
  const { fallbackToMock = false, fetchImpl, timeoutMs } = options;

  switch (config.llmProvider) {
    case 'mock':
      return new MockProvider();

    case 'gemini':
      if (!config.geminiApiKey) {
        if (fallbackToMock) return new MockProvider();
        throw new Error('GEMINI_API_KEY is required when LLM_PROVIDER=gemini');
      }
      return new GeminiProvider({
        apiKey: config.geminiApiKey,
        model: config.geminiModel,
        fetchImpl,
        timeoutMs
      });

    case 'openai':
      if (!config.openaiApiKey) {
        if (fallbackToMock) return new MockProvider();
        throw new Error('OPENAI_API_KEY is required when LLM_PROVIDER=openai');
      }
      return new OpenAIProvider({
        apiKey: config.openaiApiKey,
        model: config.openaiModel,
        fetchImpl,
        timeoutMs
      });

    case 'anthropic':
      if (!config.anthropicApiKey) {
        if (fallbackToMock) return new MockProvider();
        throw new Error('ANTHROPIC_API_KEY is required when LLM_PROVIDER=anthropic');
      }
      return new AnthropicProvider({
        apiKey: config.anthropicApiKey,
        model: config.anthropicModel,
        fetchImpl,
        timeoutMs
      });

    case 'ollama':
      return new OllamaProvider({
        baseUrl: config.ollamaBaseUrl,
        model: config.ollamaModel,
        fetchImpl,
        timeoutMs
      });

    default:
      return new MockProvider();
  }
}
