import { create } from 'zustand';
import {
  ARCHETYPES,
  INITIAL_QUESTS,
  LANDMARK_COORDS,
  PLAYER_SPAWN,
  SPELLS,
  addItemToInventory,
  clampReputation,
  createCharacterFromArchetype,
  createInitialWorldState,
  getItemQuantity,
  performSkillCheck,
  removeItemFromInventory,
  type AbilityScores,
  type ArchetypeId,
  type Character,
  type Mutation,
  type PoiId,
  type QuestId,
  type QuestStage,
  type RollMode,
  type RumorEntry,
  type SkillCheckResult,
  type SkillId,
  type SpellId,
  type WorldState
} from '@penn-ar-bed/shared';
import type { InteractionTarget } from '../engine/player/InteractionRay';
import { eventBus, type DiceRollDisplay } from './eventBus';

export type GamePhase = 'archetype_select' | 'playing';
export type OpenPanel = 'none' | 'character' | 'journal' | 'dialogue' | 'ai_settings';
export type KeyboardLayout = 'azerty' | 'qwerty';
export type PointOfSail = 'no_go' | 'close_hauled' | 'beam_reach' | 'broad_reach' | 'running';

export interface BoatState {
  position: [number, number, number];
  yaw: number;
  roll: number;
  pitch: number;
  sailHoisted: boolean;
  sailTrim: number;
  yardAngle: number;
  rudderAngle: number;
  anchored: boolean;
  isOnBoat: boolean;
  isAtHelm: boolean;
  pointOfSail: PointOfSail;
  apparentWindKnots: number;
  apparentWindAngleRad: number;
}

export interface ActiveSpellsState {
  tanNozRemainingSec: number;
  gwelRemainingSec: number;
  tanNozCooldownSec: number;
  gwelCooldownSec: number;
  visionAdvantagePending: boolean;
}

export interface DialogueHistoryEntry {
  speaker: 'player' | 'npc' | 'system';
  text: string;
  timestamp: number;
}

export interface PendingDialogueCheck {
  skill: SkillId;
  dc: number;
  approachKey: string;
  reason: string;
  playerMessage: string;
}

export interface ActiveDialogueState {
  npcId: string;
  history: DialogueHistoryEntry[];
  mood: number;
  suggestedReplies: string[];
  pendingCheck?: PendingDialogueCheck;
  loading: boolean;
  error?: string;
}

export interface SkillCheckInput {
  skill: SkillId;
  dc: number;
  targetId: string;
  approachKey: string;
  mode?: RollMode;
  label?: string;
  rng?: () => number;
}

export interface GameState {
  sessionId: string;
  phase: GamePhase;
  character: Character | null;
  worldState: WorldState;
  playerPos: [number, number, number];
  boatState: BoatState;
  lanternOn: boolean;
  lanternOilSeconds: number;
  activeSpells: ActiveSpellsState;
  activeDialogue: ActiveDialogueState | null;
  lastRoll: DiceRollDisplay | null;
  openPanel: OpenPanel;
  keyboardLayout: KeyboardLayout;
  notification: string | null;
  hoveredTarget: InteractionTarget | null;
  quests: Record<QuestId, QuestStage>;
  rumors: RumorEntry[];
  lockedChecks: string[];
  stamina: number;
  maxStamina: number;
  staminaRegen: number;

  selectArchetype: (
    archetypeId: ArchetypeId,
    customName?: string,
    customAbilities?: AbilityScores
  ) => void;
  startSession: (sessionId?: string) => void;
  setWorldState: (next: Partial<WorldState>) => void;
  updateBoatState: (partial: Partial<BoatState>) => void;
  toggleLantern: () => void;
  tickSurvival: (dtSec: number, isSprinting?: boolean) => void;
  castSpell: (spellId: SpellId) => boolean;
  triggerSkillCheck: (params: SkillCheckInput) => SkillCheckResult;
  applyMutations: (mutations: readonly Mutation[], sourceNpcId?: string) => void;
  openDialogue: (npcId: string, initialMood?: number) => void;
  closeDialogue: () => void;
  setActiveDialogue: (
    updater:
      | ActiveDialogueState
      | null
      | ((prev: ActiveDialogueState | null) => ActiveDialogueState | null)
  ) => void;
  setOpenPanel: (panel: OpenPanel) => void;
  toggleKeyboardLayout: () => void;
  setNotification: (message: string | null) => void;
  setHoveredTarget: (target: InteractionTarget | null) => void;
  discoverPoi: (poiId: PoiId) => void;
  setPlayerPos: (pos: [number, number, number]) => void;
  advanceTime: (hoursDelta: number) => void;
  resetStore: () => void;
}

const DEFAULT_SESSION_ID = 'penn-ar-bed-local';

const POI_DISPLAY_NAMES: Record<PoiId, string> = {
  dock: 'Quai de Porzh-Gwenn',
  chapel: 'Chapelle Saint-Tugen & Mégalithes',
  cove: 'Crique des Contrebandiers',
  isle: "Îlot de la Cloche"
};

function createInitialBoatState(): BoatState {
  return {
    position: [LANDMARK_COORDS.mooredBoat.x, 0, LANDMARK_COORDS.mooredBoat.z],
    yaw: Math.PI * 0.15,
    roll: 0,
    pitch: 0,
    sailHoisted: false,
    sailTrim: 0.65,
    yardAngle: 0,
    rudderAngle: 0,
    anchored: true,
    isOnBoat: false,
    isAtHelm: false,
    pointOfSail: 'beam_reach',
    apparentWindKnots: 12,
    apparentWindAngleRad: Math.PI * 0.5
  };
}

function createInitialQuests(): Record<QuestId, QuestStage> {
  return {
    barque_pour_l_ilot: { ...INITIAL_QUESTS.barque_pour_l_ilot },
    secret_chapelle: { ...INITIAL_QUESTS.secret_chapelle },
    relique_d_ys: { ...INITIAL_QUESTS.relique_d_ys },
    contrebande_crique: { ...INITIAL_QUESTS.contrebande_crique }
  };
}

function createInitialActiveSpells(): ActiveSpellsState {
  return {
    tanNozRemainingSec: 0,
    gwelRemainingSec: 0,
    tanNozCooldownSec: 0,
    gwelCooldownSec: 0,
    visionAdvantagePending: false
  };
}

function buildInitialData() {
  const worldState = createInitialWorldState(DEFAULT_SESSION_ID);
  return {
    sessionId: DEFAULT_SESSION_ID,
    phase: 'archetype_select' as GamePhase,
    character: null as Character | null,
    worldState,
    playerPos: [...PLAYER_SPAWN] as [number, number, number],
    boatState: createInitialBoatState(),
    lanternOn: false,
    lanternOilSeconds: 120,
    activeSpells: createInitialActiveSpells(),
    activeDialogue: null as ActiveDialogueState | null,
    lastRoll: null as DiceRollDisplay | null,
    openPanel: 'none' as OpenPanel,
    keyboardLayout: 'azerty' as KeyboardLayout,
    notification: null as string | null,
    hoveredTarget: null as InteractionTarget | null,
    quests: worldState.quests ? { ...worldState.quests } : createInitialQuests(),
    rumors: worldState.rumors ? [...worldState.rumors] : [],
    lockedChecks: [] as string[],
    stamina: 100,
    maxStamina: 100,
    staminaRegen: 12
  };
}

const LANTERN_OIL_REFILL_SEC = 120;

export const useGameStore = create<GameState>((set, get) => ({
  ...buildInitialData(),

  selectArchetype: (archetypeId, customName, customAbilities) => {
    const character = createCharacterFromArchetype(archetypeId, customName, customAbilities);
    const archetypeDef = ARCHETYPES[archetypeId];
    const currentWorld = get().worldState;
    const nextRep = { ...currentWorld.reputation };

    for (const [faction, delta] of Object.entries(archetypeDef.startingReputation)) {
      const fId = faction as keyof typeof nextRep;
      if (typeof delta === 'number') {
        nextRep[fId] = clampReputation(nextRep[fId] + delta);
      }
    }

    set({
      character,
      stamina: character.stamina,
      maxStamina: character.maxStamina,
      lockedChecks: [...character.lockedChecks],
      worldState: {
        ...currentWorld,
        reputation: nextRep
      }
    });
  },

  startSession: (sessionId) => {
    const state = get();
    const resolvedSessionId = sessionId?.trim() || state.sessionId || DEFAULT_SESSION_ID;
    let character = state.character;
    let worldState = {
      ...state.worldState,
      sessionId: resolvedSessionId
    };

    if (!character) {
      character = createCharacterFromArchetype('erudit_barde');
      const archRep = ARCHETYPES.erudit_barde.startingReputation;
      const nextRep = { ...worldState.reputation };
      for (const [faction, delta] of Object.entries(archRep)) {
        const fId = faction as keyof typeof nextRep;
        if (typeof delta === 'number') {
          nextRep[fId] = clampReputation(nextRep[fId] + delta);
        }
      }
      worldState = { ...worldState, reputation: nextRep };
    }

    set({
      sessionId: resolvedSessionId,
      phase: 'playing',
      character,
      worldState,
      playerPos: [...PLAYER_SPAWN],
      openPanel: 'none',
      stamina: character.stamina,
      maxStamina: character.maxStamina,
      lockedChecks: [...character.lockedChecks]
    });
  },

  setWorldState: (next) => {
    set((state) => {
      const merged: WorldState = {
        ...state.worldState,
        ...next,
        wind: next.wind ? { ...state.worldState.wind, ...next.wind } : state.worldState.wind,
        reputation: next.reputation
          ? { ...state.worldState.reputation, ...next.reputation }
          : state.worldState.reputation,
        flags: next.flags ? { ...state.worldState.flags, ...next.flags } : state.worldState.flags,
        discoveredPois: next.discoveredPois
          ? [...next.discoveredPois]
          : state.worldState.discoveredPois
      };
      return {
        sessionId: merged.sessionId,
        worldState: merged,
        quests: next.quests ? { ...next.quests } : state.quests,
        rumors: next.rumors ? [...next.rumors] : state.rumors
      };
    });
  },

  updateBoatState: (partial) => {
    set((state) => ({
      boatState: {
        ...state.boatState,
        ...partial
      }
    }));
  },

  toggleLantern: () => {
    const state = get();
    if (state.lanternOn) {
      set({ lanternOn: false });
      return;
    }

    if (state.lanternOilSeconds > 0) {
      set({ lanternOn: true });
      return;
    }

    if (!state.character) {
      set({ notification: "Aucun personnage actif pour allumer la lanterne." });
      return;
    }

    const oilCount = getItemQuantity(state.character.inventory, 'huile_lanterne');
    if (oilCount <= 0) {
      set({
        lanternOn: false,
        notification: "Plus d'huile de lanterne dans votre besace !"
      });
      return;
    }

    const { inventory } = removeItemFromInventory(state.character.inventory, 'huile_lanterne', 1);
    set({
      lanternOn: true,
      lanternOilSeconds: LANTERN_OIL_REFILL_SEC,
      character: {
        ...state.character,
        inventory
      },
      notification: "Fiole d'huile versée (+120s de flamme)."
    });
  },

  tickSurvival: (dtSec, isSprinting = false) => {
    if (dtSec <= 0) return;
    const state = get();
    const spells = state.activeSpells;

    if (
      !state.lanternOn &&
      !isSprinting &&
      state.stamina >= state.maxStamina &&
      spells.tanNozRemainingSec <= 0 &&
      spells.gwelRemainingSec <= 0 &&
      spells.tanNozCooldownSec <= 0 &&
      spells.gwelCooldownSec <= 0
    ) {
      return;
    }

    let nextLanternOn = state.lanternOn;
    let nextOil = state.lanternOilSeconds;
    let nextNotification = state.notification;

    if (nextLanternOn) {
      nextOil = Math.max(0, nextOil - dtSec);
      if (nextOil <= 0) {
        nextLanternOn = false;
        nextNotification = "Votre lanterne s'est éteinte (huile épuisée).";
      }
    }

    const drainRate = 18;
    const nextStamina = isSprinting
      ? Math.max(0, state.stamina - drainRate * dtSec)
      : Math.min(state.maxStamina, state.stamina + state.staminaRegen * dtSec);

    const nextSpells: ActiveSpellsState = {
      tanNozRemainingSec: Math.max(0, spells.tanNozRemainingSec - dtSec),
      gwelRemainingSec: Math.max(0, spells.gwelRemainingSec - dtSec),
      tanNozCooldownSec: Math.max(0, spells.tanNozCooldownSec - dtSec),
      gwelCooldownSec: Math.max(0, spells.gwelCooldownSec - dtSec),
      visionAdvantagePending: spells.visionAdvantagePending
    };

    const nextCharacter = state.character
      ? { ...state.character, stamina: nextStamina }
      : null;

    set({
      lanternOn: nextLanternOn,
      lanternOilSeconds: nextOil,
      stamina: nextStamina,
      activeSpells: nextSpells,
      character: nextCharacter,
      notification: nextNotification
    });
  },

  castSpell: (spellId) => {
    const state = get();
    const def = SPELLS[spellId];
    if (!state.character) {
      set({ notification: 'Choisissez un personnage avant de lancer un sort.' });
      return false;
    }

    const cooldownRemaining =
      spellId === 'tan_noz'
        ? state.activeSpells.tanNozCooldownSec
        : state.activeSpells.gwelCooldownSec;

    if (cooldownRemaining > 0) {
      set({
        notification: `${def.name} est encore en recharge (${Math.ceil(cooldownRemaining)}s).`
      });
      return false;
    }

    if (state.stamina < def.staminaCost) {
      set({
        notification: `Endurance insuffisante pour ${def.name} (${def.staminaCost} requis).`
      });
      return false;
    }

    const nextStamina = Math.max(0, state.stamina - def.staminaCost);
    const nextSpells: ActiveSpellsState = {
      ...state.activeSpells,
      tanNozRemainingSec:
        spellId === 'tan_noz' ? def.durationSec : state.activeSpells.tanNozRemainingSec,
      tanNozCooldownSec:
        spellId === 'tan_noz' ? def.cooldownSec : state.activeSpells.tanNozCooldownSec,
      gwelRemainingSec:
        spellId === 'gwel_ar_choad' ? def.durationSec : state.activeSpells.gwelRemainingSec,
      gwelCooldownSec:
        spellId === 'gwel_ar_choad' ? def.cooldownSec : state.activeSpells.gwelCooldownSec,
      visionAdvantagePending:
        spellId === 'gwel_ar_choad' ? true : state.activeSpells.visionAdvantagePending
    };

    set({
      stamina: nextStamina,
      character: { ...state.character, stamina: nextStamina },
      activeSpells: nextSpells,
      notification: `${def.name} (${def.bretonName}) invoqué.`
    });

    eventBus.emit('onSpellCast', {
      spellId,
      position: [...state.playerPos] as [number, number, number]
    });
    return true;
  },

  triggerSkillCheck: (params) => {
    const state = get();
    const character = state.character ?? createCharacterFromArchetype('erudit_barde');

    let effectiveMode: RollMode = params.mode ?? 'normal';
    let consumedVisionAdvantage = false;
    const visionSkills = SPELLS.gwel_ar_choad.grantsAdvantageOn ?? [];

    if (
      state.activeSpells.visionAdvantagePending &&
      effectiveMode === 'normal' &&
      visionSkills.includes(params.skill)
    ) {
      effectiveMode = 'advantage';
      consumedVisionAdvantage = true;
    }

    const result = performSkillCheck({
      character,
      skill: params.skill,
      dc: params.dc,
      targetId: params.targetId,
      approachKey: params.approachKey,
      lockedChecks: state.lockedChecks,
      mode: effectiveMode,
      rng: params.rng
    });

    if (!result.ok) {
      set({
        notification: `Approche déjà tentée (${params.approachKey}). Essayez une autre voie.`
      });
      return result;
    }

    const rollDisplay: DiceRollDisplay = {
      id: `${result.lockKey}-${Date.now()}`,
      skill: result.skill,
      dc: result.dc,
      mode: result.mode,
      rolls: result.rolls,
      natural: result.natural,
      bonus: result.bonus,
      total: result.total,
      success: result.success,
      isCriticalSuccess: result.isCriticalSuccess,
      isCriticalFailure: result.isCriticalFailure,
      label: params.label,
      targetId: params.targetId,
      approachKey: params.approachKey
    };

    const nextCharacter: Character = {
      ...character,
      lockedChecks: result.updatedLockedChecks
    };

    set({
      character: nextCharacter,
      lockedChecks: result.updatedLockedChecks,
      lastRoll: rollDisplay,
      activeSpells: consumedVisionAdvantage
        ? { ...state.activeSpells, visionAdvantagePending: false }
        : state.activeSpells
    });

    eventBus.emit('onRollComplete', rollDisplay);
    return result;
  },

  applyMutations: (mutations, sourceNpcId = 'system') => {
    if (mutations.length === 0) return;

    set((state) => {
      let nextCharacter = state.character ? { ...state.character } : null;
      let nextWorld = {
        ...state.worldState,
        reputation: { ...state.worldState.reputation },
        flags: { ...state.worldState.flags },
        discoveredPois: [...state.worldState.discoveredPois]
      };
      const nextQuests: Record<QuestId, QuestStage> = {
        barque_pour_l_ilot: { ...state.quests.barque_pour_l_ilot },
        secret_chapelle: { ...state.quests.secret_chapelle },
        relique_d_ys: { ...state.quests.relique_d_ys },
        contrebande_crique: { ...state.quests.contrebande_crique }
      };
      const nextRumors = [...state.rumors];

      for (const mutation of mutations) {
        switch (mutation.type) {
          case 'give_item': {
            if (nextCharacter) {
              nextCharacter = {
                ...nextCharacter,
                inventory: addItemToInventory(
                  nextCharacter.inventory,
                  mutation.itemId,
                  mutation.quantity
                )
              };
            }
            if (mutation.itemId === 'relique_ys') {
              nextWorld.flags.relicTaken = true;
            }
            break;
          }
          case 'remove_item': {
            if (nextCharacter) {
              const res = removeItemFromInventory(
                nextCharacter.inventory,
                mutation.itemId,
                mutation.quantity
              );
              nextCharacter = {
                ...nextCharacter,
                inventory: res.inventory
              };
            }
            break;
          }
          case 'rep_delta': {
            nextWorld.reputation[mutation.faction] = clampReputation(
              nextWorld.reputation[mutation.faction] + mutation.delta
            );
            break;
          }
          case 'reveal_poi': {
            if (!nextWorld.discoveredPois.includes(mutation.poiId)) {
              nextWorld.discoveredPois.push(mutation.poiId);
            }
            break;
          }
          case 'unlock_boat': {
            nextWorld.flags.boatUnlocked = true;
            nextQuests.barque_pour_l_ilot = {
              ...nextQuests.barque_pour_l_ilot,
              stage: `unlocked_${mutation.method}`,
              completed: true
            };
            break;
          }
          case 'set_quest_stage': {
            const existing = nextQuests[mutation.questId];
            if (existing) {
              nextQuests[mutation.questId] = {
                ...existing,
                stage: mutation.stage,
                completed: mutation.stage === 'completed' || existing.completed
              };
            }
            break;
          }
          case 'add_rumor': {
            if (!nextRumors.some((r) => r.id === mutation.rumorId)) {
              nextRumors.push({
                id: mutation.rumorId,
                title: 'Rumeur côtière',
                text: mutation.text,
                sourceNpcId
              });
            }
            break;
          }
          case 'set_relic_outcome': {
            nextWorld.flags.relicOutcome = mutation.outcome;
            nextQuests.relique_d_ys = {
              ...nextQuests.relique_d_ys,
              stage: `resolved_${mutation.outcome}`,
              completed: true
            };
            break;
          }
        }
      }

      nextWorld = {
        ...nextWorld,
        quests: nextQuests,
        rumors: nextRumors
      };

      return {
        character: nextCharacter,
        worldState: nextWorld,
        quests: nextQuests,
        rumors: nextRumors
      };
    });
  },

  openDialogue: (npcId, initialMood = 0) => {
    set({
      openPanel: 'dialogue',
      activeDialogue: {
        npcId,
        history: [],
        mood: initialMood,
        suggestedReplies: [],
        loading: false
      }
    });
    eventBus.emit('onDialogueStart', { npcId });
  },

  closeDialogue: () => {
    set({
      activeDialogue: null,
      openPanel: 'none'
    });
  },

  setActiveDialogue: (updater) => {
    set((state) => ({
      activeDialogue:
        typeof updater === 'function' ? updater(state.activeDialogue) : updater
    }));
  },

  setOpenPanel: (panel) => {
    set((state) => ({
      openPanel: panel,
      activeDialogue: panel === 'dialogue' ? state.activeDialogue : null
    }));
  },

  toggleKeyboardLayout: () => {
    set((state) => ({
      keyboardLayout: state.keyboardLayout === 'azerty' ? 'qwerty' : 'azerty'
    }));
  },

  setNotification: (message) => {
    set({ notification: message });
  },

  setHoveredTarget: (target) => {
    set({ hoveredTarget: target });
  },

  discoverPoi: (poiId) => {
    const state = get();
    if (state.worldState.discoveredPois.includes(poiId)) return;

    const nextDiscovered = [...state.worldState.discoveredPois, poiId];
    set({
      worldState: {
        ...state.worldState,
        discoveredPois: nextDiscovered
      },
      notification: `Lieu découvert : ${POI_DISPLAY_NAMES[poiId]}`
    });
  },

  setPlayerPos: (pos) => {
    set({ playerPos: pos });
  },

  advanceTime: (hoursDelta) => {
    set((state) => {
      const raw = state.worldState.timeOfDay + hoursDelta;
      const dayIncrement = Math.floor(raw / 24);
      const wrapped = ((raw % 24) + 24) % 24;
      const tideHeight = Number((0.5 * Math.sin((wrapped / 12.42) * Math.PI * 2)).toFixed(3));

      return {
        worldState: {
          ...state.worldState,
          timeOfDay: wrapped,
          dayCount: Math.max(1, state.worldState.dayCount + dayIncrement),
          tideHeight
        }
      };
    });
  },

  resetStore: () => {
    set(buildInitialData());
  }
}));
