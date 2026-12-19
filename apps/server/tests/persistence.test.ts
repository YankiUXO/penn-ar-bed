import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createCharacterFromArchetype,
  createInitialWorldState,
  toPlayerSummary
} from '@penn-ar-bed/shared';
import { buildServer } from '../src/index.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('SQLite Persistence Across Server Restarts', () => {
  it('persists NPC memories, mood, reputation, flags, character, and quest log across DB reopen', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'penn-ar-bed-db-'));
    tempDirs.push(tmpDir);
    const dbPath = path.join(tmpDir, 'nested', 'game.sqlite');

    const sessionId = 'persist-session-1';
    const character = createCharacterFromArchetype('druide_landes', 'KatellTest');
    const worldState = createInitialWorldState(sessionId);
    worldState.timeOfDay = 22.5;
    worldState.flags.steleDeciphered = true;
    worldState.reputation.ancienne_foi = 15;

    // 1. Start first server instance
    const server1 = await buildServer({ dbPath });
    try {
      const saveRes = await server1.inject({
        method: 'POST',
        url: '/api/save',
        payload: { sessionId, worldState, character }
      });
      expect(saveRes.statusCode).toBe(200);

      // Run a 2-pass dialogue with Katell (adds memory, mood, rep, herbe_sainte, quest stage)
      const playerSummary = toPlayerSummary(character, worldState);
      const evalRes = await server1.inject({
        method: 'POST',
        url: '/api/dialogue/evaluate',
        payload: {
          sessionId,
          npcId: 'katell_ar_gwern',
          playerMessage: 'Que révèlent les runes anciennes de la stèle ?',
          worldState,
          playerSummary,
          lockedApproaches: []
        }
      });
      expect(evalRes.statusCode).toBe(200);
      const evalBody = evalRes.json();
      expect(evalBody.requiresCheck).toBe(true);

      const resolveRes = await server1.inject({
        method: 'POST',
        url: '/api/dialogue/resolve',
        payload: {
          sessionId,
          npcId: 'katell_ar_gwern',
          playerMessage: 'Que révèlent les runes anciennes de la stèle ?',
          approachKey: evalBody.approachKey,
          checkResult: {
            skill: evalBody.skill,
            dc: evalBody.dc,
            rollTotal: 19,
            natural: 16,
            success: true,
            isCriticalSuccess: false,
            isCriticalFailure: false
          },
          worldState,
          playerSummary
        }
      });
      expect(resolveRes.statusCode).toBe(200);
    } finally {
      await server1.close();
    }

    // 2. Simulate full server restart with fresh buildServer pointing to same SQLite file
    const server2 = await buildServer({ dbPath });
    try {
      const loadedSaveRes = await server2.inject({
        method: 'GET',
        url: `/api/save/${sessionId}`
      });
      expect(loadedSaveRes.statusCode).toBe(200);
      const loadedSave = loadedSaveRes.json();

      expect(loadedSave.sessionId).toBe(sessionId);
      expect(loadedSave.character.name).toBe('KatellTest');
      // Druide starts with 1 herbe_sainte + 1 granted by Katell = 2
      const herbEntry = loadedSave.character.inventory.find(
        (i: { itemId: string; quantity: number }) => i.itemId === 'herbe_sainte'
      );
      expect(herbEntry?.quantity).toBe(2);

      expect(loadedSave.worldState.flags.steleDeciphered).toBe(true);
      expect(loadedSave.worldState.discoveredPois).toContain('isle');
      expect(loadedSave.worldState.reputation.ancienne_foi).toBeGreaterThan(15);

      expect(loadedSave.npcs.katell_ar_gwern.state.interactionsCount).toBe(1);
      expect(loadedSave.npcs.katell_ar_gwern.state.mood).toBeGreaterThan(5);
      expect(loadedSave.npcs.katell_ar_gwern.memories).toHaveLength(1);
      expect(loadedSave.npcs.katell_ar_gwern.memories[0].summary).toContain('Katell');

      expect(loadedSave.questLog).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ questId: 'secret_chapelle', stage: 'blessed' })
        ])
      );

      const rumorsRes = await server2.inject({
        method: 'GET',
        url: `/api/world/rumors?sessionId=${sessionId}`
      });
      expect(rumorsRes.statusCode).toBe(200);
      const rumorsBody = rumorsRes.json();
      expect(rumorsBody.rumors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'rumor_night_bells_ys' }),
          expect.objectContaining({ id: 'rumor_stele_deciphered' }),
          expect.objectContaining({ id: 'katell_ys_warning' })
        ])
      );
    } finally {
      await server2.close();
    }
  });
});
