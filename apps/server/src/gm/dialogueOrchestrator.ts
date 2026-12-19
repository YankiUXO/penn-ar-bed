import {
  addItemToInventory,
  clampReputation,
  evaluateDialogueResponseSchema,
  removeItemFromInventory,
  resolveDialogueResponseSchema,
  type EvaluateDialogueRequest,
  type EvaluateDialogueResponse,
  type Mutation,
  type NpcProfile,
  type PlayerSummary,
  type ResolveDialogueRequest,
  type ResolveDialogueResponse,
  type WorldState
} from '@penn-ar-bed/shared';
import { getNpcProfile } from '../dataLoader.js';
import { normalizeWorldState, type MemoryRepository } from '../db/memoryRepo.js';
import type { LLMProvider } from '../llm/LLMProvider.js';
import { validateMutations } from './mutationValidator.js';
import { buildEvaluatePrompt, buildResolvePrompt } from './promptBuilder.js';

export class UnknownNpcError extends Error {
  constructor(npcId: string) {
    super(`Unknown NPC id: ${npcId}`);
    this.name = 'UnknownNpcError';
  }
}

export class DialogueOrchestrator {
  constructor(
    private readonly provider: LLMProvider,
    private readonly repo: MemoryRepository
  ) {}

  async evaluate(req: EvaluateDialogueRequest): Promise<EvaluateDialogueResponse> {
    const npc = this.requireNpc(req.npcId);
    const incomingWorld = normalizeWorldState(req.worldState);
    const persistedWorld = this.repo.ensureSession(req.sessionId, incomingWorld);
    const mergedWorld = this.mergeWorldState(persistedWorld, incomingWorld);
    const npcState = this.repo.getNpcState(req.sessionId, npc.id, npc.initialMood);
    const memories = this.repo.getRecentMemories(req.sessionId, npc.id, 8);

    const effectiveReq: EvaluateDialogueRequest = {
      ...req,
      worldState: mergedWorld
    };

    const prompts = buildEvaluatePrompt(effectiveReq, npc, npcState, memories);
    const rawResponse = await this.provider.generateStructured({
      systemPrompt: prompts.systemPrompt,
      userPrompt: prompts.userPrompt,
      schema: evaluateDialogueResponseSchema,
      context: {
        phase: 'evaluate',
        request: effectiveReq,
        npc,
        npcState,
        memories
      }
    });

    if (!rawResponse.shortCircuit) {
      this.repo.saveWorldState(mergedWorld);
      return rawResponse;
    }

    const validated = validateMutations(rawResponse.shortCircuit.mutations, {
      worldState: mergedWorld,
      playerSummary: req.playerSummary
    });

    if (validated.rejected.length > 0) {
      this.repo.logWorldEvent(req.sessionId, 'mutations_rejected', {
        npcId: npc.id,
        phase: 'evaluate_shortCircuit',
        rejected: validated.rejected
      });
    }

    const updatedWorld = this.applyAndPersistOutcome({
      sessionId: req.sessionId,
      npc,
      worldState: mergedWorld,
      playerSummary: req.playerSummary,
      moodDelta: rawResponse.shortCircuit.moodDelta,
      memorySummary: rawResponse.shortCircuit.memorySummary,
      mutations: validated.valid,
      importance: validated.valid.length > 0 ? 4 : 2
    });

    // Keep worldState updated inside repo
    this.repo.saveWorldState(updatedWorld);

    return {
      ...rawResponse,
      shortCircuit: {
        ...rawResponse.shortCircuit,
        mutations: validated.valid
      }
    };
  }

  async resolve(req: ResolveDialogueRequest): Promise<ResolveDialogueResponse> {
    const npc = this.requireNpc(req.npcId);
    const incomingWorld = normalizeWorldState(req.worldState);
    const persistedWorld = this.repo.ensureSession(req.sessionId, incomingWorld);
    const mergedWorld = this.mergeWorldState(persistedWorld, incomingWorld);
    const npcState = this.repo.getNpcState(req.sessionId, npc.id, npc.initialMood);
    const memories = this.repo.getRecentMemories(req.sessionId, npc.id, 8);

    const effectiveReq: ResolveDialogueRequest = {
      ...req,
      worldState: mergedWorld
    };

    const prompts = buildResolvePrompt(effectiveReq, npc, npcState, memories);
    const rawResponse = await this.provider.generateStructured({
      systemPrompt: prompts.systemPrompt,
      userPrompt: prompts.userPrompt,
      schema: resolveDialogueResponseSchema,
      context: {
        phase: 'resolve',
        request: effectiveReq,
        npc,
        npcState,
        memories
      }
    });

    const validated = validateMutations(rawResponse.mutations, {
      worldState: mergedWorld,
      playerSummary: req.playerSummary
    });

    if (validated.rejected.length > 0) {
      this.repo.logWorldEvent(req.sessionId, 'mutations_rejected', {
        npcId: npc.id,
        phase: 'resolve',
        rejected: validated.rejected
      });
    }

    const updatedWorld = this.applyAndPersistOutcome({
      sessionId: req.sessionId,
      npc,
      worldState: mergedWorld,
      playerSummary: req.playerSummary,
      moodDelta: rawResponse.moodDelta,
      memorySummary: rawResponse.memorySummary,
      mutations: validated.valid,
      importance: req.checkResult.isCriticalSuccess || req.checkResult.isCriticalFailure ? 5 : 3
    });

    this.repo.logWorldEvent(req.sessionId, 'dialogue_resolved', {
      npcId: npc.id,
      approachKey: req.approachKey,
      skill: req.checkResult.skill,
      dc: req.checkResult.dc,
      success: req.checkResult.success,
      mutationsCount: validated.valid.length
    });

    this.repo.saveWorldState(updatedWorld);

    return {
      ...rawResponse,
      mutations: validated.valid
    };
  }

  private requireNpc(npcId: string): NpcProfile {
    const npc = getNpcProfile(npcId);
    if (!npc) {
      throw new UnknownNpcError(npcId);
    }
    return npc;
  }

  private mergeWorldState(persisted: WorldState, incoming: WorldState): WorldState {
    const discoveredPois = Array.from(
      new Set([...persisted.discoveredPois, ...incoming.discoveredPois])
    );

    return {
      ...incoming,
      discoveredPois,
      flags: {
        boatUnlocked: persisted.flags.boatUnlocked || incoming.flags.boatUnlocked,
        boatStolen: persisted.flags.boatStolen || incoming.flags.boatStolen,
        steleDeciphered: persisted.flags.steleDeciphered || incoming.flags.steleDeciphered,
        chestOpened: persisted.flags.chestOpened || incoming.flags.chestOpened,
        currentsRead: persisted.flags.currentsRead || incoming.flags.currentsRead,
        relicTaken: persisted.flags.relicTaken || incoming.flags.relicTaken,
        relicOutcome:
          persisted.flags.relicOutcome !== 'none'
            ? persisted.flags.relicOutcome
            : incoming.flags.relicOutcome
      },
      rumors: persisted.rumors && persisted.rumors.length > 0 ? persisted.rumors : incoming.rumors,
      quests: persisted.quests ?? incoming.quests
    };
  }

  private applyAndPersistOutcome(params: {
    sessionId: string;
    npc: NpcProfile;
    worldState: WorldState;
    playerSummary: PlayerSummary;
    moodDelta: number;
    memorySummary: string;
    mutations: readonly Mutation[];
    importance: number;
  }): WorldState {
    const { sessionId, npc, worldState, moodDelta, memorySummary, mutations, importance } =
      params;

    const nextWorld: WorldState = {
      ...worldState,
      discoveredPois: [...worldState.discoveredPois],
      reputation: { ...worldState.reputation },
      flags: { ...worldState.flags },
      quests: worldState.quests ? { ...worldState.quests } : undefined,
      rumors: worldState.rumors ? [...worldState.rumors] : []
    };

    const save = this.repo.getSave(sessionId);
    let savedCharacter = save?.character ? { ...save.character, inventory: [...save.character.inventory] } : null;

    for (const m of mutations) {
      switch (m.type) {
        case 'rep_delta':
          nextWorld.reputation[m.faction] = clampReputation(
            nextWorld.reputation[m.faction] + m.delta
          );
          break;

        case 'reveal_poi':
          if (!nextWorld.discoveredPois.includes(m.poiId)) {
            nextWorld.discoveredPois.push(m.poiId);
          }
          break;

        case 'unlock_boat':
          nextWorld.flags.boatUnlocked = true;
          this.repo.logWorldEvent(sessionId, 'boat_unlocked', {
            method: m.method,
            npcId: npc.id
          });
          break;

        case 'set_quest_stage':
          this.repo.setQuestStage(sessionId, m.questId, m.stage);
          if (nextWorld.quests && nextWorld.quests[m.questId]) {
            nextWorld.quests[m.questId] = {
              ...nextWorld.quests[m.questId],
              stage: m.stage,
              completed:
                m.stage === 'completed' || m.stage === 'unlocked' || m.stage === 'resolved'
            };
          }
          break;

        case 'add_rumor':
          if (!nextWorld.rumors?.some((r) => r.id === m.rumorId)) {
            nextWorld.rumors?.push({
              id: m.rumorId,
              title: m.rumorId.replace(/_/g, ' '),
              text: m.text,
              sourceNpcId: npc.id
            });
          }
          this.repo.logWorldEvent(sessionId, 'rumor_added', {
            rumorId: m.rumorId,
            text: m.text,
            sourceNpcId: npc.id
          });
          break;

        case 'set_relic_outcome':
          nextWorld.flags.relicOutcome = m.outcome;
          nextWorld.flags.relicTaken = true;
          this.repo.logWorldEvent(sessionId, 'relic_outcome_set', {
            outcome: m.outcome,
            npcId: npc.id
          });
          break;

        case 'give_item':
          if (savedCharacter) {
            savedCharacter.inventory = addItemToInventory(
              savedCharacter.inventory,
              m.itemId,
              m.quantity
            );
          }
          this.repo.logWorldEvent(sessionId, 'item_given', {
            itemId: m.itemId,
            quantity: m.quantity,
            npcId: npc.id
          });
          break;

        case 'remove_item':
          if (savedCharacter) {
            const res = removeItemFromInventory(
              savedCharacter.inventory,
              m.itemId,
              m.quantity
            );
            savedCharacter.inventory = res.inventory;
          }
          this.repo.logWorldEvent(sessionId, 'item_removed', {
            itemId: m.itemId,
            quantity: m.quantity,
            npcId: npc.id
          });
          break;
      }
    }

    const trustDelta = Math.round(moodDelta / 2);
    this.repo.updateNpcState(
      sessionId,
      npc.id,
      { moodDelta, trustDelta, incrementInteractions: true },
      npc.initialMood
    );

    if (memorySummary.trim().length > 0) {
      this.repo.addMemory(sessionId, npc.id, memorySummary, importance);
    }

    this.repo.saveWorldState(nextWorld);
    if (savedCharacter) {
      this.repo.saveCharacter(sessionId, savedCharacter, nextWorld);
    }

    return nextWorld;
  }
}
