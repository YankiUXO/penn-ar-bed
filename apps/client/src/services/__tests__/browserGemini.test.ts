import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createCharacterFromArchetype,
  createInitialWorldState,
  toPlayerSummary
} from '@penn-ar-bed/shared';
import { aiClient } from '../aiClient';
import {
  buildGeminiRequestTarget,
  clearByokConfig,
  detectGeminiKeyMode,
  evaluateDialogueWithByok,
  getByokConfig,
  getNpcMemories,
  resolveDialogueWithByok,
  saveByokConfig
} from '../browserGemini';

describe('browserGemini BYOK engine', () => {
  const sessionId = 'byok-test-session';

  beforeEach(() => {
    clearByokConfig();
    if (typeof globalThis.localStorage !== 'undefined') {
      globalThis.localStorage.clear();
    }
    if (typeof globalThis.sessionStorage !== 'undefined') {
      globalThis.sessionStorage.clear();
    }
  });

  afterEach(() => {
    clearByokConfig();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('detects AQ. (Vertex AI Express) vs AIza (Google AI Studio) endpoints and headers', () => {
    expect(detectGeminiKeyMode('AQ.fake-vertex-key')).toBe('vertex_express');
    expect(detectGeminiKeyMode('AIzaFakeStudioKey')).toBe('ai_studio');

    const vertex = buildGeminiRequestTarget('AQ.fake-vertex-key', 'gemini-2.5-flash');
    expect(vertex.url).toBe(
      'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-2.5-flash:generateContent?key=AQ.fake-vertex-key'
    );
    expect(vertex.headers['x-goog-api-key']).toBeUndefined();

    const studio = buildGeminiRequestTarget('AIzaFakeStudioKey', 'gemini-2.0-flash');
    expect(studio.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent'
    );
    expect(studio.headers['x-goog-api-key']).toBe('AIzaFakeStudioKey');
  });

  it('stores config in sessionStorage by default, localStorage when persist=true, and clears cleanly', () => {
    saveByokConfig({ apiKey: 'AQ.session-only', model: 'gemini-2.5-flash', persist: false });
    expect(getByokConfig()).toEqual({
      apiKey: 'AQ.session-only',
      model: 'gemini-2.5-flash',
      persist: false
    });
    expect(globalThis.sessionStorage.getItem('penn-ar-bed:byok:gemini-config')).toBeTruthy();
    expect(globalThis.localStorage.getItem('penn-ar-bed:byok:gemini-config')).toBeNull();

    saveByokConfig({ apiKey: 'AIzaPersistent', model: 'gemini-2.0-flash', persist: true });
    expect(getByokConfig()).toEqual({
      apiKey: 'AIzaPersistent',
      model: 'gemini-2.0-flash',
      persist: true
    });
    expect(globalThis.localStorage.getItem('penn-ar-bed:byok:gemini-config')).toBeTruthy();
    expect(globalThis.sessionStorage.getItem('penn-ar-bed:byok:gemini-config')).toBeNull();

    clearByokConfig();
    expect(getByokConfig()).toBeNull();
  });

  it('executes 2-pass evaluate -> resolve via Gemini, filters invalid mutations, and saves NPC memories', async () => {
    saveByokConfig({ apiKey: 'AQ.fake-test-key', model: 'gemini-2.5-flash', persist: true });

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text:
                        '```json\n' +
                        JSON.stringify({
                          requiresCheck: true,
                          skill: 'persuasion',
                          dc: 12,
                          approachKey: 'persuade_boat',
                          reason: 'Yannig teste la bonne foi du voyageur.'
                        }) +
                        '\n```'
                    }
                  ]
                }
              }
            ]
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        reply: 'Soit, prends la clef de ma chaloupe avant la marée montante.',
                        moodDelta: 9,
                        memorySummary: 'A convaincu Yannig avec tact.',
                        mutations: [
                          { type: 'give_item', itemId: 'cle_barque', quantity: 1 },
                          { type: 'unlock_boat', method: 'social' },
                          { type: 'set_relic_outcome', outcome: 'yannig' }
                        ],
                        suggestedReplies: ['Merci, Yannig.', 'Kenavo.']
                      })
                    }
                  ]
                }
              }
            ]
          }),
          { status: 200 }
        )
      );

    vi.stubGlobal('fetch', fetchMock);

    const worldState = createInitialWorldState(sessionId);
    const character = createCharacterFromArchetype('erudit_barde', 'Maeldan');
    const playerSummary = toPlayerSummary(character, worldState);

    const evalRes = await evaluateDialogueWithByok({
      sessionId,
      npcId: 'yannig_ar_bleiz',
      playerMessage: 'Confie-moi ta barque.',
      worldState,
      playerSummary,
      lockedApproaches: []
    });
    expect(evalRes.requiresCheck).toBe(true);
    expect(evalRes.skill).toBe('persuasion');

    const resolveRes = await resolveDialogueWithByok({
      sessionId,
      npcId: 'yannig_ar_bleiz',
      approachKey: 'persuade_boat',
      playerMessage: 'Confie-moi ta barque.',
      checkResult: {
        skill: 'persuasion',
        dc: 12,
        natural: 15,
        rollTotal: 19,
        success: true,
        isCriticalSuccess: false,
        isCriticalFailure: false
      },
      worldState,
      playerSummary
    });

    // set_relic_outcome(yannig) must be stripped because player does not hold relique_ys
    expect(resolveRes.mutations).toEqual([
      { type: 'give_item', itemId: 'cle_barque', quantity: 1 },
      { type: 'unlock_boat', method: 'social' }
    ]);
    expect(getNpcMemories(sessionId, 'yannig_ar_bleiz')).toContain(
      'A convaincu Yannig avec tact.'
    );
  });

  it('falls back gracefully to mock dialogue in aiClient when Gemini returns HTTP 403/500', async () => {
    vi.stubEnv('VITE_STATIC_MODE', 'true');
    saveByokConfig({ apiKey: 'AIzaBrokenKey', model: 'gemini-2.5-flash', persist: false });

    const health = await aiClient.checkHealth();
    expect(health).toEqual({ ok: true, provider: 'gemini-byok' });

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { message: 'Forbidden' } }), { status: 403 })
      )
    );

    const worldState = createInitialWorldState(sessionId);
    const character = createCharacterFromArchetype('erudit_barde', 'Maeldan');
    const playerSummary = toPlayerSummary(character, worldState);

    const evalRes = await aiClient.evaluateDialogue({
      sessionId,
      npcId: 'yannig_ar_bleiz',
      playerMessage: 'Peux-tu me prêter ta barque ?',
      worldState,
      playerSummary,
      lockedApproaches: []
    });

    expect(evalRes.requiresCheck).toBe(true);
    expect(evalRes.skill).toBe('persuasion');
    expect(warnSpy).toHaveBeenCalled();
  });
});
