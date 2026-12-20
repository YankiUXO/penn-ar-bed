import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load monorepo root .env if present, then local .env without failing if missing
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../.env') });

export type LlmProviderName = 'mock' | 'gemini' | 'openai' | 'anthropic' | 'ollama';

export interface ServerConfig {
  llmProvider: LlmProviderName;
  geminiApiKey: string;
  geminiModel: string;
  openaiApiKey: string;
  openaiModel: string;
  anthropicApiKey: string;
  anthropicModel: string;
  ollamaBaseUrl: string;
  ollamaModel: string;
  port: number;
  host: string;
  dbPath: string;
}

function normalizeProvider(raw: string | undefined): LlmProviderName {
  const val = (raw ?? 'mock').trim().toLowerCase();
  if (
    val === 'mock' ||
    val === 'gemini' ||
    val === 'openai' ||
    val === 'anthropic' ||
    val === 'ollama'
  ) {
    return val;
  }
  return 'mock';
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const portRaw = Number(env.PORT ?? '3001');
  const port = Number.isFinite(portRaw) && portRaw > 0 ? Math.floor(portRaw) : 3001;

  return {
    llmProvider: normalizeProvider(env.LLM_PROVIDER),
    geminiApiKey: env.GEMINI_API_KEY?.trim() ?? '',
    geminiModel: env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite',
    openaiApiKey: env.OPENAI_API_KEY?.trim() ?? '',
    openaiModel: env.OPENAI_MODEL?.trim() || 'gpt-4o-mini',
    anthropicApiKey: env.ANTHROPIC_API_KEY?.trim() ?? '',
    anthropicModel: env.ANTHROPIC_MODEL?.trim() || 'claude-3-5-haiku-latest',
    ollamaBaseUrl: (env.OLLAMA_BASE_URL?.trim() || 'http://localhost:11434').replace(/\/+$/, ''),
    ollamaModel: env.OLLAMA_MODEL?.trim() || 'mistral',
    port,
    host: env.HOST?.trim() || '127.0.0.1',
    dbPath: env.DB_PATH?.trim() || './data/penn-ar-bed.sqlite'
  };
}
