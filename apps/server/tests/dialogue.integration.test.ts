import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  createCharacterFromArchetype,
  createInitialWorldState,
  toPlayerSummary
} from '@penn-ar-bed/shared';
import { buildServer } from '../src/index.js';
import type { GenerateStructuredParams, LLMProvider } from '../src/llm/LLMProvider.js';

const openServers: FastifyInstance[] = [];

async function createTestServer(provider?: LLMProvider): Promise<FastifyInstance> {
  const app = await buildServer({
    dbPath: ':memory:',
    provider
  });
  openServers.push(app);
  return app;
}

afterEach(async () => {
  while (openServers.length > 0) {
    const app = openServers.pop();
    if (app) await app.close();
  }
});

describe('Dialogue & World Integration (MockProvider)', () => {
  it('GET /api/health returns service status and provider name', async () => {
    const app = await createTestServer();
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      status: 'ok',
      service: '@penn-ar-bed/server',
      provider: 'mock'
    });
  });

  it('executes full 2-pass evaluate -> resolve dialogue with Yannig and unlocks boat', async () => {
    const app = await createTestServer();
    const sessionId = 'sess-yannig-2pass';
    const worldState = createInitialWorldState(sessionId);
    const character = createCharacterFromArchetype('erudit_barde', 'Gwenole');
    const playerSummary = toPlayerSummary(character, worldState);

    const evalRes = await app.inject({
      method: 'POST',
      url: '/api/dialogue/evaluate',
      payload: {
        sessionId,
        npcId: 'yannig_ar_bleiz',
        playerMessage: "Peux-tu me prêter ta barque pour rejoindre l'îlot ?",
        worldState,
        playerSummary,
        lockedApproaches: []
      }
    });

    expect(evalRes.statusCode).toBe(200);
    const evalBody = evalRes.json();
    expect(evalBody.requiresCheck).toBe(true);
    expect(evalBody.skill).toBe('persuasion');
    expect(evalBody.approachKey).toBe('persuade_boat');

    const resolveRes = await app.inject({
      method: 'POST',
      url: '/api/dialogue/resolve',
      payload: {
        sessionId,
        npcId: 'yannig_ar_bleiz',
        playerMessage: "Peux-tu me prêter ta barque pour rejoindre l'îlot ?",
        approachKey: evalBody.approachKey,
        checkResult: {
          skill: 'persuasion',
          dc: evalBody.dc,
          rollTotal: 17,
          natural: 12,
          success: true,
          isCriticalSuccess: false,
          isCriticalFailure: false
        },
        worldState,
        playerSummary
      }
    });

    expect(resolveRes.statusCode).toBe(200);
    const resolveBody = resolveRes.json();
    expect(resolveBody.mutations).toEqual(
      expect.arrayContaining([
        { type: 'unlock_boat', method: 'social' },
        { type: 'give_item', itemId: 'cle_barque', quantity: 1 },
        { type: 'set_quest_stage', questId: 'barque_pour_l_ilot', stage: 'unlocked' }
      ])
    );

    const worldRes = await app.inject({
      method: 'GET',
      url: `/api/world/state?sessionId=${sessionId}`
    });
    expect(worldRes.statusCode).toBe(200);
    const worldBody = worldRes.json();
    expect(worldBody.worldState.flags.boatUnlocked).toBe(true);
    expect(worldBody.worldState.discoveredPois).toContain('isle');
    expect(worldBody.worldState.reputation.marins).toBeGreaterThan(0);
  });

  it('respects lockedApproaches and avoids re-proposing the locked check', async () => {
    const app = await createTestServer();
    const sessionId = 'sess-anti-spam';
    const worldState = createInitialWorldState(sessionId);
    const character = createCharacterFromArchetype('erudit_barde', 'Alan');
    const playerSummary = toPlayerSummary(character, worldState);

    const evalRes = await app.inject({
      method: 'POST',
      url: '/api/dialogue/evaluate',
      payload: {
        sessionId,
        npcId: 'yannig_ar_bleiz',
        playerMessage: 'Je veux te persuader de me prêter ta barque.',
        worldState,
        playerSummary,
        lockedApproaches: ['yannig_ar_bleiz:persuade_boat']
      }
    });

    expect(evalRes.statusCode).toBe(200);
    const body = evalRes.json();
    expect(body.requiresCheck).toBe(false);
    expect(body.shortCircuit).toBeDefined();
    expect(body.shortCircuit.reply).toContain('argent');
  });

  it('validates shortCircuit mutations through MutationValidator and persists valid ones to SQLite', async () => {
    const rogueShortCircuitProvider: LLMProvider = {
      name: 'rogue-test',
      async generateStructured<T>(params: GenerateStructuredParams<T>): Promise<T> {
        return params.schema.parse({
          requiresCheck: false,
          reason: 'Test shortCircuit guardrail',
          shortCircuit: {
            reply: "Prends garde aux roches de l'îlot.",
            moodDelta: 4,
            memorySummary: 'A conseillé le voyageur sur la passe.',
            mutations: [
              { type: 'reveal_poi', poiId: 'isle' },
              { type: 'set_quest_stage', questId: 'secret_chapelle', stage: 'investigating' },
              // This should be rejected by MutationValidator because player lacks relique_ys
              { type: 'set_relic_outcome', outcome: 'katell' }
            ],
            suggestedReplies: ['Merci, Katell.']
          }
        });
      }
    };

    const app = await createTestServer(rogueShortCircuitProvider);
    const sessionId = 'sess-shortcircuit-guard';
    const worldState = createInitialWorldState(sessionId);
    const character = createCharacterFromArchetype('druide_landes', 'Nolwenn');
    const playerSummary = toPlayerSummary(character, worldState);

    const res = await app.inject({
      method: 'POST',
      url: '/api/dialogue/evaluate',
      payload: {
        sessionId,
        npcId: 'katell_ar_gwern',
        playerMessage: 'Parle-moi des brumes.',
        worldState,
        playerSummary,
        lockedApproaches: []
      }
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.shortCircuit.mutations).toEqual([
      { type: 'reveal_poi', poiId: 'isle' },
      { type: 'set_quest_stage', questId: 'secret_chapelle', stage: 'investigating' }
    ]);

    const saveRes = await app.inject({
      method: 'GET',
      url: `/api/save/${sessionId}`
    });
    expect(saveRes.statusCode).toBe(200);
    const saveBody = saveRes.json();
    expect(saveBody.worldState.discoveredPois).toContain('isle');
    expect(saveBody.worldState.flags.relicOutcome).toBe('none');
    expect(saveBody.npcs.katell_ar_gwern.state.interactionsCount).toBe(1);
    expect(saveBody.npcs.katell_ar_gwern.memories).toHaveLength(1);
    expect(saveBody.questLog).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ questId: 'secret_chapelle', stage: 'investigating' })
      ])
    );
  });

  it('supports direct 10-silver barter and handles boatStolen confrontation + rumors', async () => {
    const app = await createTestServer();
    const sessionId = 'sess-barter-theft';
    const worldState = createInitialWorldState(sessionId);
    const character = createCharacterFromArchetype('marin_contrebandier', 'Hoel');
    // Give 10 pieces_argent
    character.inventory.push({ itemId: 'pieces_argent', quantity: 4 });
    const playerSummary = toPlayerSummary(character, worldState);

    const barterRes = await app.inject({
      method: 'POST',
      url: '/api/dialogue/evaluate',
      payload: {
        sessionId,
        npcId: 'yannig_ar_bleiz',
        playerMessage: "Tiens, je te paye dix pièces d'argent pour la barque.",
        worldState,
        playerSummary,
        lockedApproaches: []
      }
    });

    expect(barterRes.statusCode).toBe(200);
    const barterBody = barterRes.json();
    expect(barterBody.requiresCheck).toBe(false);
    expect(barterBody.shortCircuit.mutations).toEqual(
      expect.arrayContaining([
        { type: 'remove_item', itemId: 'pieces_argent', quantity: 10 },
        { type: 'unlock_boat', method: 'barter' }
      ])
    );

    // Now test night-theft confrontation and rumors on a fresh world state
    const theftSession = 'sess-theft';
    const theftWorld = createInitialWorldState(theftSession);
    theftWorld.timeOfDay = 23.0;
    theftWorld.flags.boatStolen = true;
    theftWorld.flags.boatUnlocked = true;

    const theftPlayer = toPlayerSummary(
      createCharacterFromArchetype('marin_contrebandier', 'Hoel'),
      theftWorld
    );

    const confrontRes = await app.inject({
      method: 'POST',
      url: '/api/dialogue/evaluate',
      payload: {
        sessionId: theftSession,
        npcId: 'yannig_ar_bleiz',
        playerMessage: 'Salut Yannig, me voilà revenu au quai.',
        worldState: theftWorld,
        playerSummary: theftPlayer,
        lockedApproaches: []
      }
    });

    expect(confrontRes.statusCode).toBe(200);
    const confrontBody = confrontRes.json();
    expect(confrontBody.shortCircuit.moodDelta).toBeLessThan(0);
    expect(confrontBody.shortCircuit.reply).toContain('chaîne');

    const rumorsRes = await app.inject({
      method: 'GET',
      url: `/api/world/rumors?sessionId=${theftSession}`
    });
    expect(rumorsRes.statusCode).toBe(200);
    const rumorsBody = rumorsRes.json();
    expect(rumorsBody.rumors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'rumor_night_bells_ys' }),
        expect.objectContaining({ id: 'rumor_boat_stolen_cross_npc' })
      ])
    );
  });

  it('handles lettre_contrebande leverage and relique_ys handover to Katell', async () => {
    const app = await createTestServer();
    const sessionId = 'sess-leverage-relic';
    const worldState = createInitialWorldState(sessionId);
    const character = createCharacterFromArchetype('erudit_barde', 'Tangi');
    character.inventory.push(
      { itemId: 'lettre_contrebande', quantity: 1 },
      { itemId: 'relique_ys', quantity: 1 }
    );
    worldState.flags.relicTaken = true;
    const playerSummary = toPlayerSummary(character, worldState);

    const levEval = await app.inject({
      method: 'POST',
      url: '/api/dialogue/evaluate',
      payload: {
        sessionId,
        npcId: 'yannig_ar_bleiz',
        playerMessage: "J'ai trouvé une lettre de contrebande dans la crique.",
        worldState,
        playerSummary,
        lockedApproaches: []
      }
    });
    expect(levEval.statusCode).toBe(200);
    expect(levEval.json().requiresCheck).toBe(true);
    expect(levEval.json().approachKey).toBe('leverage_smuggling');
    expect(levEval.json().dc).toBe(10);

    const levResolve = await app.inject({
      method: 'POST',
      url: '/api/dialogue/resolve',
      payload: {
        sessionId,
        npcId: 'yannig_ar_bleiz',
        playerMessage: "J'ai trouvé une lettre de contrebande dans la crique.",
        approachKey: 'leverage_smuggling',
        checkResult: {
          skill: 'intimidation',
          dc: 10,
          rollTotal: 14,
          natural: 11,
          success: true,
          isCriticalSuccess: false,
          isCriticalFailure: false
        },
        worldState,
        playerSummary
      }
    });
    expect(levResolve.statusCode).toBe(200);
    expect(levResolve.json().mutations).toEqual(
      expect.arrayContaining([{ type: 'unlock_boat', method: 'leverage' }])
    );

    // Direct relic handover to Katell
    const relicEval = await app.inject({
      method: 'POST',
      url: '/api/dialogue/evaluate',
      payload: {
        sessionId,
        npcId: 'katell_ar_gwern',
        playerMessage: "Voici la relique d'Ys, je te la confie.",
        worldState,
        playerSummary,
        lockedApproaches: []
      }
    });
    expect(relicEval.statusCode).toBe(200);
    const relicBody = relicEval.json();
    expect(relicBody.requiresCheck).toBe(false);
    expect(relicBody.shortCircuit.mutations).toEqual(
      expect.arrayContaining([
        { type: 'remove_item', itemId: 'relique_ys', quantity: 1 },
        { type: 'set_relic_outcome', outcome: 'katell' },
        { type: 'set_quest_stage', questId: 'relique_d_ys', stage: 'resolved' }
      ])
    );

    const worldRes = await app.inject({
      method: 'GET',
      url: `/api/world/state?sessionId=${sessionId}`
    });
    expect(worldRes.json().worldState.flags.relicOutcome).toBe('katell');
    expect(worldRes.json().worldState.flags.boatUnlocked).toBe(true);
  });
});
