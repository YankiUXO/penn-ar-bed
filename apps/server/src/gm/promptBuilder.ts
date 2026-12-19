import {
  CANONICAL_ITEM_IDS,
  FACTION_IDS,
  POI_IDS,
  QUEST_IDS,
  SKILL_IDS,
  type EvaluateDialogueRequest,
  type NpcProfile,
  type ResolveDialogueRequest
} from '@penn-ar-bed/shared';
import type { MemoryRecord, NpcStateRecord } from '../db/memoryRepo.js';
import { loadLoreBundle } from '../dataLoader.js';

export interface BuiltPrompts {
  systemPrompt: string;
  userPrompt: string;
}

function formatMemories(memories: readonly MemoryRecord[]): string {
  if (memories.length === 0) return 'Aucun souvenir antérieur avec ce voyageur.';
  return memories.map((m) => `- (${m.createdAt}) ${m.summary}`).join('\n');
}

function formatWorldSummary(req: EvaluateDialogueRequest | ResolveDialogueRequest): string {
  const { worldState, playerSummary } = req;
  const period =
    worldState.timeOfDay >= 20 || worldState.timeOfDay < 6 ? 'Nuit' : 'Jour';
  const inventoryText =
    playerSummary.inventory.length > 0
      ? playerSummary.inventory.map((i) => `${i.itemId} x${i.quantity}`).join(', ')
      : 'vide';

  return [
    `Heure: ${worldState.timeOfDay.toFixed(1)}h (${period}), Jour ${worldState.dayCount}, Météo: ${worldState.weather}`,
    `POIs découverts: ${worldState.discoveredPois.join(', ') || 'aucun'}`,
    `Réputations: ${JSON.stringify(worldState.reputation)}`,
    `Drapeaux du monde: ${JSON.stringify(worldState.flags)}`,
    `Voyageur: ${playerSummary.name} (${playerSummary.archetypeId})`,
    `Compétences maîtrisées: ${playerSummary.proficiencies.join(', ')}`,
    `Inventaire: ${inventoryText}`
  ].join('\n');
}

function buildSharedSystemPrompt(npc: NpcProfile): string {
  const lore = loadLoreBundle();
  const poi = lore.locationLore.pois[npc.locationPoi];

  return [
    'Tu es le Maître du Jeu et la voix authentique du PNJ dans le jeu *Penn-ar-Bed : Chroniques des Brumes* (Basse-Bretagne, XIVe-XVe siècle).',
    'Réponds TOUJOURS en JSON strict conforme au schéma demandé, sans texte hors JSON.',
    'Langue des répliques et suggestions : français médiéval sobre teinté de quelques mots bretons authentiques.',
    '',
    '=== BIBLE DE LORE ===',
    lore.bibleMarkdown,
    '',
    `=== LIEU ACTUEL (${poi.name}) ===`,
    `${poi.description} (${poi.atmosphere})`,
    '',
    `=== PROFIL PNJ (${npc.name}) ===`,
    `Rôle: ${npc.role} | Faction: ${npc.faction}`,
    `Bio: ${npc.bio}`,
    `Style de parole: ${npc.speechStyle}`,
    `Objectifs: ${npc.goals.join(' ; ')}`,
    `Secrets (à ne révéler que si mérité/forcé): ${npc.secrets.join(' ; ')}`,
    `Sujets interdits: ${npc.forbiddenTopics.join(' ; ')}`,
    '',
    '=== MUTATIONS AUTORISÉES (8 TYPES UNIQUEMENT) ===',
    `- give_item / remove_item (items canoniques: ${CANONICAL_ITEM_IDS.join(', ')}; qty 1..20)`,
    `- rep_delta (factions: ${FACTION_IDS.join(', ')}; delta -25..25)`,
    `- reveal_poi (${POI_IDS.join(', ')})`,
    `- unlock_boat (method: social | barter | leverage)`,
    `- set_quest_stage (questId: ${QUEST_IDS.join(', ')}, stage: string)`,
    `- add_rumor (rumorId, text)`,
    `- set_relic_outcome (yannig | katell | kept | submerged)`
  ].join('\n');
}

export function buildEvaluatePrompt(
  req: EvaluateDialogueRequest,
  npc: NpcProfile,
  npcState: NpcStateRecord,
  memories: readonly MemoryRecord[]
): BuiltPrompts {
  const systemPrompt = `${buildSharedSystemPrompt(npc)}

=== MISSION PASSE 1 (ÉVALUATION D'INTENTION) ===
Détermine si le message du joueur nécessite un jet de compétence D&D 5e (${SKILL_IDS.join(', ')}, DC 5..25) ou peut être résolu directement en shortCircuit (question de lore, salutation, troc direct avec objet possédé, remise directe de la relique).
IMPORTANT : Les approches déjà verrouillées (${req.lockedApproaches.join(', ') || 'aucune'}) NE DOIVENT PAS être reproposées : si le joueur insiste sur une approche verrouillée, renvoie requiresCheck: false avec un shortCircuit qui refuse poliment/fermement et suggère une autre piste.

Format JSON attendu:
{
  "requiresCheck": boolean,
  "skill"?: SkillId,
  "dc"?: number (5..25),
  "approachKey"?: string,
  "reason": string,
  "shortCircuit"?: {
    "reply": string,
    "moodDelta": number (-20..20),
    "memorySummary": string,
    "mutations": Mutation[],
    "suggestedReplies": string[]
  }
}`;

  const userPrompt = [
    `État PNJ actuel: humeur=${npcState.mood}, confiance=${npcState.trust}, interactions=${npcState.interactionsCount}`,
    'Souvenirs récents:',
    formatMemories(memories),
    '',
    'État du monde et du joueur:',
    formatWorldSummary(req),
    '',
    `Approches verrouillées: ${req.lockedApproaches.join(', ') || 'aucune'}`,
    `Message du joueur: "${req.playerMessage}"`
  ].join('\n');

  return { systemPrompt, userPrompt };
}

export function buildResolvePrompt(
  req: ResolveDialogueRequest,
  npc: NpcProfile,
  npcState: NpcStateRecord,
  memories: readonly MemoryRecord[]
): BuiltPrompts {
  const systemPrompt = `${buildSharedSystemPrompt(npc)}

=== MISSION PASSE 2 (RÉSOLUTION NARRATIVE & MUTATIONS) ===
Le jet de compétence a été tiré côté serveur. Rédige la réaction incarnée du PNJ (fail-forward en cas d'échec : jamais de blocage définitif, toujours une piste alternative claire), le résumé de mémoire, les mutations valides et 2 à 3 répliques suggérées en français.

Format JSON attendu:
{
  "reply": string,
  "moodDelta": number (-20..20),
  "memorySummary": string,
  "mutations": Mutation[],
  "suggestedReplies": string[]
}`;

  const userPrompt = [
    `État PNJ actuel: humeur=${npcState.mood}, confiance=${npcState.trust}, interactions=${npcState.interactionsCount}`,
    'Souvenirs récents:',
    formatMemories(memories),
    '',
    'État du monde et du joueur:',
    formatWorldSummary(req),
    '',
    `Approche tentée: ${req.approachKey}`,
    `Résultat du jet: skill=${req.checkResult.skill}, DC=${req.checkResult.dc}, total=${req.checkResult.rollTotal}, naturel=${req.checkResult.natural}, succès=${req.checkResult.success}, critSuccess=${req.checkResult.isCriticalSuccess}, critFailure=${req.checkResult.isCriticalFailure}`,
    `Message du joueur: "${req.playerMessage}"`
  ].join('\n');

  return { systemPrompt, userPrompt };
}
