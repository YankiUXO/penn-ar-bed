import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from '@fastify/cors';
import Fastify, { type FastifyInstance } from 'fastify';
import { loadConfig, type ServerConfig } from './config.js';
import { loadLoreBundle } from './dataLoader.js';
import { MemoryRepository } from './db/memoryRepo.js';
import { openDatabase } from './db/schema.js';
import { DialogueOrchestrator } from './gm/dialogueOrchestrator.js';
import type { LLMProvider } from './llm/LLMProvider.js';
import { createProvider } from './llm/providerFactory.js';
import { registerDialogueRoutes } from './routes/dialogue.js';
import { registerSaveRoutes } from './routes/save.js';
import { registerWorldRoutes } from './routes/world.js';

export interface BuildServerOptions {
  config?: Partial<ServerConfig>;
  dbPath?: string;
  provider?: LLMProvider;
  logger?: boolean;
}

export interface PennArBedServer {
  app: FastifyInstance;
  repo: MemoryRepository;
  provider: LLMProvider;
  config: ServerConfig;
}

export async function buildServer(
  options: BuildServerOptions = {}
): Promise<FastifyInstance> {
  const baseConfig = loadConfig();
  const config: ServerConfig = {
    ...baseConfig,
    ...options.config,
    dbPath: options.dbPath ?? options.config?.dbPath ?? baseConfig.dbPath
  };

  // Preload lore & NPC profiles so invalid data fails fast at boot
  loadLoreBundle();

  const db = openDatabase(config.dbPath);
  const repo = new MemoryRepository(db);
  const provider =
    options.provider ?? createProvider(config, { fallbackToMock: true });
  const orchestrator = new DialogueOrchestrator(provider, repo);

  const app = Fastify({
    logger: options.logger ?? false
  });

  await app.register(cors, {
    origin: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS']
  });

  app.get('/api/health', async () => ({
    status: 'ok',
    service: '@penn-ar-bed/server',
    provider: provider.name
  }));

  registerDialogueRoutes(app, orchestrator);
  registerWorldRoutes(app, repo);
  registerSaveRoutes(app, repo);

  app.addHook('onClose', async () => {
    db.close();
  });

  return app;
}

const isEntrypoint =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  const config = loadConfig();
  buildServer({ config, logger: true })
    .then((app) =>
      app.listen({ port: config.port, host: config.host }).then((address) => {
        app.log.info(`Penn-ar-Bed server listening on ${address}`);
      })
    )
    .catch((err) => {
      console.error('Failed to start Penn-ar-Bed server:', err);
      process.exit(1);
    });
}
