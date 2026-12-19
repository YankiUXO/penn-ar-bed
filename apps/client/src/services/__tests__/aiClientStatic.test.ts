import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createCharacterFromArchetype,
  createInitialWorldState,
  toPlayerSummary
} from '@penn-ar-bed/shared';
import { aiClient, AiClientError } from '../aiClient';

describe('aiClient static browser standalone mode', () => {
  const sessionId = 'static-test-session';

  beforeEach(() => {
    vi.stubEnv('VITE_STATIC_MODE', 'true');
    if (typeof globalThis.localStorage !== 'undefined') {
      globalThis.localStorage.clear();
    }
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('reports mock-browser provider on checkHealth without calling fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const health = await aiClient.checkHealth();
    expect(health).toEqual({ ok: true, provider: 'mock-browser' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('executes the 2-pass dialogue loop (evaluate -> resolve) locally', async () => {
    const worldState = createInitialWorldState(sessionId);
    const character = createCharacterFromArchetype('erudit_barde', 'Maeldan');
    const playerSummary = toPlayerSummary(character, worldState);

    const evalRes = await aiClient.evaluateDialogue({
      sessionId,
      npcId: 'yannig_ar_bleiz',
      playerMessage: 'Peux-tu me prêter ta barque pour rejoindre l’îlot ?',
      worldState,
      playerSummary,
      lockedApproaches: []
    });

    expect(evalRes.requiresCheck).toBe(true);
    if (!evalRes.requiresCheck || !evalRes.skill || !evalRes.approachKey || evalRes.dc === undefined) {
      throw new Error('Expected skill check payload from evaluateDialogue');
    }
    expect(evalRes.skill).toBe('persuasion');
    expect(evalRes.approachKey).toBe('persuade_boat');

    const resolveRes = await aiClient.resolveDialogue({
      sessionId,
      npcId: 'yannig_ar_bleiz',
      approachKey: evalRes.approachKey,
      playerMessage: 'Peux-tu me prêter ta barque pour rejoindre l’îlot ?',
      checkResult: {
        skill: evalRes.skill,
        dc: evalRes.dc,
        natural: 14,
        rollTotal: 18,
        success: true,
        isCriticalSuccess: false,
        isCriticalFailure: false
      },
      worldState,
      playerSummary
    });

    expect(resolveRes.reply.length).toBeGreaterThan(20);
    expect(resolveRes.mutations.some((m) => m.type === 'unlock_boat')).toBe(true);
    expect(resolveRes.mutations.some((m) => m.type === 'give_item')).toBe(true);
  });

  it('persists saveGame/loadGame and generates dynamic rumors from worldState', async () => {
    const worldState = createInitialWorldState(sessionId);
    worldState.timeOfDay = 22.5;
    worldState.weather = 'mist';
    worldState.flags.boatStolen = true;
    const character = createCharacterFromArchetype('marin_contrebandier', 'Korenn');

    await aiClient.saveGame(sessionId, worldState, character);
    const loaded = await aiClient.loadGame(sessionId);

    expect(loaded.worldState.flags.boatStolen).toBe(true);
    expect(loaded.character?.name).toBe('Korenn');

    const rumors = await aiClient.fetchRumors(sessionId);
    expect(rumors.some((r) => r.id === 'rumor_night_bells_ys')).toBe(true);
    expect(rumors.some((r) => r.id === 'rumor_boat_stolen_cross_npc')).toBe(true);
  });

  it('falls back on 404 HTML response but propagates JSON 400 server errors', async () => {
    vi.stubEnv('VITE_STATIC_MODE', 'false');

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('<!doctype html><html><body>Not found</body></html>', {
          status: 404,
          headers: { 'content-type': 'text/html' }
        })
      )
    );

    const health = await aiClient.checkHealth();
    expect(health).toEqual({ ok: true, provider: 'mock-browser' });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: 'Invalid request payload' }), {
          status: 400,
          headers: { 'content-type': 'application/json' }
        })
      )
    );

    await expect(
      aiClient.fetchWorldState(sessionId)
    ).rejects.toThrow(AiClientError);
  });
});
