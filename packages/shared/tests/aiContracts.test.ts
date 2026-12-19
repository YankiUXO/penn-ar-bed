import { describe, expect, it } from 'vitest';
import {
  createCharacterFromArchetype,
  createInitialWorldState,
  evaluateDialogueRequestSchema,
  evaluateDialogueResponseSchema,
  mutationSchema,
  npcProfileSchema,
  resolveDialogueRequestSchema,
  resolveDialogueResponseSchema,
  toPlayerSummary
} from '../src/index.js';

describe('AI Dialogue & Mutation Zod Contracts', () => {
  it('accepts all 8 canonical mutation types', () => {
    const validMutations = [
      { type: 'give_item', itemId: 'cle_barque', quantity: 1 },
      { type: 'remove_item', itemId: 'pieces_argent', quantity: 10 },
      { type: 'rep_delta', faction: 'marins', delta: -15 },
      { type: 'reveal_poi', poiId: 'isle' },
      { type: 'unlock_boat', method: 'barter' },
      { type: 'set_quest_stage', questId: 'barque_pour_l_ilot', stage: 'unlocked' },
      { type: 'add_rumor', rumorId: 'cloche_nocturne', text: 'La cloche sonne par brume épaisse.' },
      { type: 'set_relic_outcome', outcome: 'katell' }
    ];

    for (const m of validMutations) {
      expect(mutationSchema.safeParse(m).success).toBe(true);
    }
  });

  it('rejects anachronistic items, out-of-range deltas, and unknown mutations', () => {
    expect(
      mutationSchema.safeParse({ type: 'give_item', itemId: 'pistol', quantity: 1 }).success
    ).toBe(false);
    expect(
      mutationSchema.safeParse({ type: 'give_item', itemId: 'pieces_argent', quantity: 21 }).success
    ).toBe(false);
    expect(
      mutationSchema.safeParse({ type: 'remove_item', itemId: 'cordage', quantity: 0 }).success
    ).toBe(false);
    expect(
      mutationSchema.safeParse({ type: 'rep_delta', faction: 'marins', delta: 30 }).success
    ).toBe(false);
    expect(
      mutationSchema.safeParse({ type: 'unlock_boat', method: 'magic_portal' }).success
    ).toBe(false);
    expect(
      mutationSchema.safeParse({ type: 'teleport_player', x: 0, z: 0 }).success
    ).toBe(false);
  });

  it('validates 2-pass dialogue contracts and NPC profile schema', () => {
    const world = createInitialWorldState('sess-1');
    const char = createCharacterFromArchetype('erudit_barde');
    const playerSummary = toPlayerSummary(char, world);

    const npc = {
      id: 'yannig_ar_bleiz',
      name: 'Yannig ar Bleiz',
      role: 'Charpentier de marine',
      faction: 'marins',
      locationPoi: 'dock',
      bio: 'Vieux marin bourru du havre de Porzh-Gwenn.',
      secrets: ['Protège une passe secrète vers la crique.'],
      goals: ['Garder sa barque en état.'],
      forbiddenTopics: ['modernité'],
      initialMood: -5,
      speechStyle: 'Rude, pragmatique, émaillé de termes marins.'
    };
    expect(npcProfileSchema.safeParse(npc).success).toBe(true);

    const evalReq = {
      sessionId: 'sess-1',
      npcId: 'yannig_ar_bleiz',
      playerMessage: 'Prête-moi ta barque pour gagner l’îlot.',
      worldState: world,
      playerSummary,
      lockedApproaches: []
    };
    expect(evaluateDialogueRequestSchema.safeParse(evalReq).success).toBe(true);

    const evalRes = {
      requiresCheck: true,
      skill: 'persuasion',
      dc: 13,
      approachKey: 'persuade_boat',
      reason: 'Yannig hésite à confier sa barque par brume.'
    };
    expect(evaluateDialogueResponseSchema.safeParse(evalRes).success).toBe(true);

    const resolveReq = {
      sessionId: 'sess-1',
      npcId: 'yannig_ar_bleiz',
      playerMessage: 'Prête-moi ta barque pour gagner l’îlot.',
      approachKey: 'persuade_boat',
      checkResult: {
        skill: 'persuasion',
        dc: 13,
        rollTotal: 16,
        natural: 11,
        success: true,
        isCriticalSuccess: false,
        isCriticalFailure: false
      },
      worldState: world,
      playerSummary
    };
    expect(resolveDialogueRequestSchema.safeParse(resolveReq).success).toBe(true);

    const resolveRes = {
      reply: "Soit, clerc. Prends la clef, mais ramène la coque entière avant la marée haute.",
      moodDelta: 5,
      memorySummary: "A accepté de prêter sa barque après une négociation convaincante.",
      mutations: [
        { type: 'unlock_boat', method: 'social' },
        { type: 'give_item', itemId: 'cle_barque', quantity: 1 }
      ],
      suggestedReplies: ['Merci, Yannig.', 'Que sais-tu de la cloche ?']
    };
    expect(resolveDialogueResponseSchema.safeParse(resolveRes).success).toBe(true);
  });
});
