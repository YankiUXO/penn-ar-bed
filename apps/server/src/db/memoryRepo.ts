import type { DatabaseSync } from 'node:sqlite';
import {
  createInitialWorldState,
  INITIAL_QUESTS,
  QUEST_IDS,
  type Character,
  type QuestId,
  type QuestStage,
  type WorldState
} from '@penn-ar-bed/shared';

export type WorldStateInput = Omit<WorldState, 'quests'> & {
  quests?: Partial<Record<QuestId, QuestStage>>;
};

export function normalizeWorldState(input: WorldStateInput): WorldState {
  const quests: Record<QuestId, QuestStage> = {
    barque_pour_l_ilot: {
      ...(input.quests?.barque_pour_l_ilot ?? INITIAL_QUESTS.barque_pour_l_ilot)
    },
    secret_chapelle: {
      ...(input.quests?.secret_chapelle ?? INITIAL_QUESTS.secret_chapelle)
    },
    relique_d_ys: {
      ...(input.quests?.relique_d_ys ?? INITIAL_QUESTS.relique_d_ys)
    },
    contrebande_crique: {
      ...(input.quests?.contrebande_crique ?? INITIAL_QUESTS.contrebande_crique)
    }
  };

  return {
    ...input,
    quests
  };
}

export interface NpcStateRecord {
  sessionId: string;
  npcId: string;
  mood: number;
  trust: number;
  interactionsCount: number;
  updatedAt: string;
}

export interface MemoryRecord {
  id: number;
  sessionId: string;
  npcId: string;
  summary: string;
  importance: number;
  createdAt: string;
}

export interface WorldEventRecord {
  id: number;
  sessionId: string;
  eventType: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface QuestLogRecord {
  sessionId: string;
  questId: QuestId;
  stage: string;
  updatedAt: string;
}

export interface SaveRecord {
  sessionId: string;
  worldState: WorldState;
  character: Character | null;
  questLog: QuestLogRecord[];
  updatedAt: string;
}

function clampInt(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

export class MemoryRepository {
  constructor(private readonly db: DatabaseSync) {}

  ensureSession(sessionId: string, initialWorldState?: WorldState): WorldState {
    const existing = this.getWorldState(sessionId);
    if (existing) {
      return existing;
    }

    const now = new Date().toISOString();
    const state = initialWorldState ?? createInitialWorldState(sessionId);
    this.db
      .prepare(
        `INSERT INTO sessions (id, world_state_json, character_json, updated_at)
         VALUES (?, ?, NULL, ?)`
      )
      .run(sessionId, JSON.stringify(state), now);

    if (state.quests) {
      for (const questId of QUEST_IDS) {
        const quest = state.quests[questId];
        if (quest) {
          this.setQuestStage(sessionId, questId, quest.stage);
        }
      }
    }

    return state;
  }

  saveWorldState(worldState: WorldState): WorldState {
    const now = new Date().toISOString();
    const existingRow = this.db
      .prepare(`SELECT character_json FROM sessions WHERE id = ?`)
      .get(worldState.sessionId) as { character_json: string | null } | undefined;

    if (!existingRow) {
      this.db
        .prepare(
          `INSERT INTO sessions (id, world_state_json, character_json, updated_at)
           VALUES (?, ?, NULL, ?)`
        )
        .run(worldState.sessionId, JSON.stringify(worldState), now);
    } else {
      this.db
        .prepare(
          `UPDATE sessions SET world_state_json = ?, updated_at = ? WHERE id = ?`
        )
        .run(JSON.stringify(worldState), now, worldState.sessionId);
    }

    if (worldState.quests) {
      for (const questId of QUEST_IDS) {
        const q = worldState.quests[questId];
        if (q) {
          this.setQuestStage(worldState.sessionId, questId, q.stage);
        }
      }
    }

    return worldState;
  }

  getWorldState(sessionId: string): WorldState | null {
    const row = this.db
      .prepare(`SELECT world_state_json FROM sessions WHERE id = ?`)
      .get(sessionId) as { world_state_json: string } | undefined;

    if (!row) return null;
    const state = JSON.parse(row.world_state_json) as WorldState;
    const questRows = this.getQuestLog(sessionId);
    if (questRows.length > 0 && state.quests) {
      for (const q of questRows) {
        const existingQuest = state.quests[q.questId];
        if (existingQuest) {
          existingQuest.stage = q.stage;
          if (q.stage === 'completed' || q.stage === 'unlocked' || q.stage === 'resolved') {
            existingQuest.completed = true;
          }
        }
      }
    }
    return state;
  }

  saveCharacter(sessionId: string, character: Character, worldState?: WorldState): void {
    const now = new Date().toISOString();
    this.ensureSession(sessionId, worldState);
    if (worldState) {
      this.saveWorldState(worldState);
    }
    this.db
      .prepare(`UPDATE sessions SET character_json = ?, updated_at = ? WHERE id = ?`)
      .run(JSON.stringify(character), now, sessionId);
  }

  getSave(sessionId: string): SaveRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, world_state_json, character_json, updated_at FROM sessions WHERE id = ?`
      )
      .get(sessionId) as
      | {
          id: string;
          world_state_json: string;
          character_json: string | null;
          updated_at: string;
        }
      | undefined;

    if (!row) return null;
    const worldState = this.getWorldState(sessionId) ?? (JSON.parse(row.world_state_json) as WorldState);
    const character = row.character_json
      ? (JSON.parse(row.character_json) as Character)
      : null;
    const questLog = this.getQuestLog(sessionId);

    return {
      sessionId: row.id,
      worldState,
      character,
      questLog,
      updatedAt: row.updated_at
    };
  }

  getNpcState(sessionId: string, npcId: string, defaultMood = 0): NpcStateRecord {
    this.ensureSession(sessionId);
    const row = this.db
      .prepare(
        `SELECT session_id, npc_id, mood, trust, interactions_count, updated_at
         FROM npc_state
         WHERE session_id = ? AND npc_id = ?`
      )
      .get(sessionId, npcId) as
      | {
          session_id: string;
          npc_id: string;
          mood: number;
          trust: number;
          interactions_count: number;
          updated_at: string;
        }
      | undefined;

    if (row) {
      return {
        sessionId: row.session_id,
        npcId: row.npc_id,
        mood: row.mood,
        trust: row.trust,
        interactionsCount: row.interactions_count,
        updatedAt: row.updated_at
      };
    }

    const now = new Date().toISOString();
    const initialMood = clampInt(defaultMood, -100, 100);
    this.db
      .prepare(
        `INSERT INTO npc_state (session_id, npc_id, mood, trust, interactions_count, updated_at)
         VALUES (?, ?, ?, 0, 0, ?)`
      )
      .run(sessionId, npcId, initialMood, now);

    return {
      sessionId,
      npcId,
      mood: initialMood,
      trust: 0,
      interactionsCount: 0,
      updatedAt: now
    };
  }

  updateNpcState(
    sessionId: string,
    npcId: string,
    deltas: { moodDelta?: number; trustDelta?: number; incrementInteractions?: boolean },
    defaultMood = 0
  ): NpcStateRecord {
    const current = this.getNpcState(sessionId, npcId, defaultMood);
    const nextMood = clampInt(current.mood + (deltas.moodDelta ?? 0), -100, 100);
    const nextTrust = clampInt(current.trust + (deltas.trustDelta ?? 0), -100, 100);
    const nextInteractions =
      current.interactionsCount + (deltas.incrementInteractions === false ? 0 : 1);
    const now = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE npc_state
         SET mood = ?, trust = ?, interactions_count = ?, updated_at = ?
         WHERE session_id = ? AND npc_id = ?`
      )
      .run(nextMood, nextTrust, nextInteractions, now, sessionId, npcId);

    return {
      sessionId,
      npcId,
      mood: nextMood,
      trust: nextTrust,
      interactionsCount: nextInteractions,
      updatedAt: now
    };
  }

  addMemory(
    sessionId: string,
    npcId: string,
    summary: string,
    importance = 1
  ): MemoryRecord {
    this.ensureSession(sessionId);
    const now = new Date().toISOString();
    const trimmed = summary.trim();
    const clampedImportance = clampInt(importance, 1, 10);
    const result = this.db
      .prepare(
        `INSERT INTO memories (session_id, npc_id, summary, importance, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(sessionId, npcId, trimmed, clampedImportance, now);

    return {
      id: Number(result.lastInsertRowid),
      sessionId,
      npcId,
      summary: trimmed,
      importance: clampedImportance,
      createdAt: now
    };
  }

  getRecentMemories(sessionId: string, npcId: string, limit = 8): MemoryRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, session_id, npc_id, summary, importance, created_at
         FROM memories
         WHERE session_id = ? AND npc_id = ?
         ORDER BY id DESC
         LIMIT ?`
      )
      .all(sessionId, npcId, Math.max(1, limit)) as Array<{
      id: number;
      session_id: string;
      npc_id: string;
      summary: string;
      importance: number;
      created_at: string;
    }>;

    return rows
      .map((r) => ({
        id: r.id,
        sessionId: r.session_id,
        npcId: r.npc_id,
        summary: r.summary,
        importance: r.importance,
        createdAt: r.created_at
      }))
      .reverse();
  }

  logWorldEvent(
    sessionId: string,
    eventType: string,
    payload: Record<string, unknown> = {}
  ): WorldEventRecord {
    this.ensureSession(sessionId);
    const now = new Date().toISOString();
    const result = this.db
      .prepare(
        `INSERT INTO world_events (session_id, event_type, payload_json, created_at)
         VALUES (?, ?, ?, ?)`
      )
      .run(sessionId, eventType, JSON.stringify(payload), now);

    return {
      id: Number(result.lastInsertRowid),
      sessionId,
      eventType,
      payload,
      createdAt: now
    };
  }

  getWorldEvents(sessionId: string, limit = 25): WorldEventRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, session_id, event_type, payload_json, created_at
         FROM world_events
         WHERE session_id = ?
         ORDER BY id DESC
         LIMIT ?`
      )
      .all(sessionId, Math.max(1, limit)) as Array<{
      id: number;
      session_id: string;
      event_type: string;
      payload_json: string;
      created_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      eventType: r.event_type,
      payload: JSON.parse(r.payload_json) as Record<string, unknown>,
      createdAt: r.created_at
    }));
  }

  setQuestStage(sessionId: string, questId: QuestId, stage: string): QuestLogRecord {
    this.ensureSession(sessionId);
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO quest_log (session_id, quest_id, stage, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(session_id, quest_id)
         DO UPDATE SET stage = excluded.stage, updated_at = excluded.updated_at`
      )
      .run(sessionId, questId, stage, now);

    return {
      sessionId,
      questId,
      stage,
      updatedAt: now
    };
  }

  getQuestLog(sessionId: string): QuestLogRecord[] {
    const rows = this.db
      .prepare(
        `SELECT session_id, quest_id, stage, updated_at
         FROM quest_log
         WHERE session_id = ?
         ORDER BY quest_id ASC`
      )
      .all(sessionId) as Array<{
      session_id: string;
      quest_id: QuestId;
      stage: string;
      updated_at: string;
    }>;

    return rows.map((r) => ({
      sessionId: r.session_id,
      questId: r.quest_id,
      stage: r.stage,
      updatedAt: r.updated_at
    }));
  }
}
