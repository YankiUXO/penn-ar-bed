import {
  CANONICAL_ITEM_IDS,
  FACTION_IDS,
  POI_IDS,
  QUEST_IDS,
  SKILL_IDS,
  evaluateDialogueResponseSchema,
  mutationSchema,
  resolveDialogueResponseSchema,
  type EvaluateDialogueRequest,
  type EvaluateDialogueResponse,
  type Mutation,
  type PlayerSummary,
  type ResolveDialogueRequest,
  type ResolveDialogueResponse,
  type WorldState
} from '@penn-ar-bed/shared';

export type GeminiKeyMode = 'ai_studio' | 'vertex_express';
export type GeminiEndpointPreference = 'auto' | GeminiKeyMode;

export interface ByokGeminiConfig {
  apiKey: string;
  model: string;
  persist: boolean;
  endpointMode?: GeminiEndpointPreference;
}

export interface SaveByokConfigInput {
  apiKey: string;
  model?: string;
  persist?: boolean;
  endpointMode?: GeminiEndpointPreference;
}

export interface ByokConnectionTestResult {
  ok: boolean;
  mode: GeminiKeyMode;
  model: string;
  error?: string;
}

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const GEMINI_MODEL_OPTIONS = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-2.5-flash'
] as const;

const CONFIG_STORAGE_KEY = 'penn-ar-bed:byok:gemini-config';
const NPC_MEM_PREFIX = 'penn-ar-bed:npc-mem:';
const MAX_NPC_MEMORIES = 10;
const BYOK_TIMEOUT_MS = 25000;

const memoryFallback = new Map<string, string>();
let volatileConfig: ByokGeminiConfig | null = null;

interface LocalNpcProfile {
  name: string;
  role: string;
  faction: string;
  locationName: string;
  bio: string;
  speechStyle: string;
  goals: string[];
  secrets: string[];
  forbiddenTopics: string[];
}

const LOCAL_NPC_PROFILES: Record<string, LocalNpcProfile> = {
  yannig_ar_bleiz: {
    name: 'Yannig ar Bleiz',
    role: 'Charpentier de marine & gardien du quai de Porzh-Gwenn',
    faction: 'marins',
    locationName: 'Quai de Porzh-Gwenn',
    bio: "Vieux loup de mer aux mains tannées par le brai et l'eau salée. Il répare les bordés des barques du Cap Sizun et veille jalousement sur sa propre chaloupe à voile carrée, amarrée au bout du quai.",
    speechStyle:
      "Bourru, pragmatique, méfiant mais sensible au franc-parler marin, au troc solide et au respect des gens de mer ; ponctue parfois ses phrases d'expressions bretonnes maritimes.",
    goals: [
      'Protéger sa barque des curieux, des prélats et des agents du bailli.',
      "Empêcher le Clergé de confisquer ce qui remonte de la baie, quitte à le garder sous clef ou le négocier pour les gens de mer.",
      "Obtenir du bon chanvre, de l'argent comptant ou de l'herbe sainte pour ses rhumatismes marins."
    ],
    secrets: [
      'Il prête sa crique orientale à des passeurs de sel et de vin breton pour éviter les taxes du bailli.',
      'Une lettre scellée compromettant ses débarquements nocturnes a été cachée dans un coffre de la Crique des Contrebandiers.',
      "Son père a autrefois remonté un éclat de bronze d'Ys dans ses filets avant de périr en mer, ce qui le rend méfiant envers les sortilèges."
    ],
    forbiddenTopics: [
      'Technologie ou armes modernes',
      'Politique contemporaine hors du Duché de Bretagne médiéval',
      'Mécaniques de jeu de rôle méta (dés, statistiques)'
    ]
  },
  katell_ar_gwern: {
    name: 'Katell ar Gwern',
    role: "Herboriste des landes & gardienne de l'Ancienne Foi",
    faction: 'ancienne_foi',
    locationName: 'Chapelle en ruine de Saint-Tugen',
    bio: "Silencieuse et perspicace, Katell cueille les simples près des ruines de Saint-Tugen et veille sur la stèle runique du cap. Elle connaît les chants qui apaisent les brumes d'Ys et méprise la cupidité des baillis comme l'intransigeance du clergé.",
    speechStyle:
      "Posée, énigmatique et poétique sans emphase inutile ; parle d'ombres, de pierres anciennes, de marées et de serments.",
    goals: [
      'Éprouver la sagesse du voyageur face aux runes de Saint-Tugen.',
      "Voir la Relique d'Ys rendue à l'Ancienne Foi ou restituée aux abîmes de la baie plutôt que vendue ou enfermée.",
      "Aider un voyageur digne en lui offrant de l'herbe sainte ou un mot d'appui pesant contre l'entêtement de Yannig."
    ],
    secrets: [
      'Elle connaît le nom véritable des trois passeurs qui traitent avec Yannig ar Bleiz dans la crique.',
      "La stèle près de la chapelle indique la passe sûre vers l'Îlot de la Cloche lorsque le marnage descend.",
      "Elle redoute que la Relique d'Ys ne réveille la colère des flots si Yannig ou les prélats s'en emparent par orgueil."
    ],
    forbiddenTopics: [
      'Technologie ou médecine moderne',
      'Concepts anachroniques post-XVe siècle',
      'Briser le quatrième mur ou mentionner des dés/statistiques'
    ]
  }
};

const LORE_BIBLE_SUMMARY = [
  'Cadre : Basse-Bretagne (Finistère / Cornouaille, Baie de Douarnenez, Cap Sizun), fin XIVe - début XVe siècle.',
  '4 lieux : Chapelle en ruine de Saint-Tugen & Mégalithes, Crique des Contrebandiers, Quai de Porzh-Gwenn, Îlot de la Cloche (légende de Ker-Ys, Gradlon, Dahut, cloches englouties).',
  '4 factions : seigneurs, clerge, ancienne_foi, marins.',
  "Règle d'or : rester strictement médiéval breton teinté de merveilleux celtique sobre, sans anachronisme ni jargon de jeu de rôle."
].join('\n');

function safeGetStorage(kind: 'local' | 'session'): Storage | null {
  try {
    if (typeof globalThis === 'undefined') return null;
    const store = kind === 'local' ? globalThis.localStorage : globalThis.sessionStorage;
    if (!store) return null;
    return store;
  } catch {
    return null;
  }
}

/**
 * Both legacy AIza... keys and newer AQ... Google AI Studio keys default to AI Studio;
 * Vertex AI Express is used when explicitly selected or via automatic fallback on 401/403.
 */
export function detectGeminiKeyMode(_apiKey: string): GeminiKeyMode {
  return 'ai_studio';
}

export function buildGeminiRequestTarget(
  apiKey: string,
  model: string = DEFAULT_GEMINI_MODEL,
  mode: GeminiKeyMode = 'ai_studio'
): { url: string; headers: Record<string, string>; mode: GeminiKeyMode } {
  const trimmedKey = apiKey.trim();
  const safeModel = model.trim() || DEFAULT_GEMINI_MODEL;
  const encodedModel = encodeURIComponent(safeModel);

  if (mode === 'vertex_express') {
    return {
      mode,
      url: `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodedModel}:generateContent`,
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': trimmedKey
      }
    };
  }

  return {
    mode,
    url: `https://generativelanguage.googleapis.com/v1beta/models/${encodedModel}:generateContent`,
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': trimmedKey
    }
  };
}

function parseStoredConfig(raw: string | null, persist: boolean): ByokGeminiConfig | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ByokGeminiConfig>;
    if (typeof parsed?.apiKey === 'string' && parsed.apiKey.trim().length > 0) {
      const endpointMode: GeminiEndpointPreference =
        parsed.endpointMode === 'ai_studio' ||
        parsed.endpointMode === 'vertex_express' ||
        parsed.endpointMode === 'auto'
          ? parsed.endpointMode
          : 'auto';
      return {
        apiKey: parsed.apiKey.trim(),
        model:
          typeof parsed.model === 'string' && parsed.model.trim().length > 0
            ? parsed.model.trim()
            : DEFAULT_GEMINI_MODEL,
        persist,
        endpointMode
      };
    }
  } catch {
    return null;
  }
  return null;
}

export function getByokConfig(): ByokGeminiConfig | null {
  const session = safeGetStorage('session');
  if (session) {
    const fromSession = parseStoredConfig(session.getItem(CONFIG_STORAGE_KEY), false);
    if (fromSession) return fromSession;
  }

  const local = safeGetStorage('local');
  if (local) {
    const fromLocal = parseStoredConfig(local.getItem(CONFIG_STORAGE_KEY), true);
    if (fromLocal) return fromLocal;
  }

  return volatileConfig;
}

export function saveByokConfig(input: SaveByokConfigInput): ByokGeminiConfig | null {
  const trimmedKey = input.apiKey.trim();
  if (!trimmedKey) {
    clearByokConfig();
    return null;
  }

  const config: ByokGeminiConfig = {
    apiKey: trimmedKey,
    model: input.model?.trim() || DEFAULT_GEMINI_MODEL,
    persist: Boolean(input.persist),
    endpointMode: input.endpointMode ?? 'auto'
  };
  const serialized = JSON.stringify(config);

  const session = safeGetStorage('session');
  const local = safeGetStorage('local');

  if (config.persist) {
    try {
      local?.setItem(CONFIG_STORAGE_KEY, serialized);
      session?.removeItem(CONFIG_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  } else {
    try {
      session?.setItem(CONFIG_STORAGE_KEY, serialized);
      local?.removeItem(CONFIG_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  }

  volatileConfig = config;
  return config;
}

export function clearByokConfig(): void {
  volatileConfig = null;
  try {
    safeGetStorage('session')?.removeItem(CONFIG_STORAGE_KEY);
  } catch {
    // ignore
  }
  try {
    safeGetStorage('local')?.removeItem(CONFIG_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function hasByokApiKey(): boolean {
  return getByokConfig() !== null;
}

function npcMemKey(sessionId: string, npcId: string): string {
  return `${NPC_MEM_PREFIX}${sessionId}:${npcId}`;
}

export function getNpcMemories(sessionId: string, npcId: string): string[] {
  const key = npcMemKey(sessionId, npcId);
  let raw: string | null = null;
  try {
    raw = safeGetStorage('local')?.getItem(key) ?? null;
  } catch {
    raw = null;
  }
  if (raw === null) {
    raw = memoryFallback.get(key) ?? null;
  }
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

export function appendNpcMemory(sessionId: string, npcId: string, summary: string): void {
  const trimmed = summary.trim();
  if (!trimmed) return;
  const key = npcMemKey(sessionId, npcId);
  const current = getNpcMemories(sessionId, npcId);
  const updated = [...current, trimmed].slice(-MAX_NPC_MEMORIES);
  const serialized = JSON.stringify(updated);
  memoryFallback.set(key, serialized);
  try {
    safeGetStorage('local')?.setItem(key, serialized);
  } catch {
    // memoryFallback already updated
  }
}

function extractJsonFromText(rawText: string): unknown {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('Gemini returned an empty response');
  }

  try {
    return JSON.parse(trimmed);
  } catch {
    // Strip markdown code fences or surrounding commentary
  }

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) {
    return JSON.parse(fenceMatch[1].trim());
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
  }

  throw new Error('Could not extract valid JSON from Gemini response');
}

function filterValidMutations(
  rawMutations: readonly Mutation[],
  worldState: Pick<WorldState, 'reputation'>,
  playerSummary: Pick<PlayerSummary, 'inventory'>
): Mutation[] {
  const workingInv = new Map<string, number>();
  for (const item of playerSummary.inventory) {
    if (item.quantity > 0) {
      workingInv.set(item.itemId, (workingInv.get(item.itemId) ?? 0) + item.quantity);
    }
  }
  const hasRelicAtStart = (workingInv.get('relique_ys') ?? 0) >= 1;
  const valid: Mutation[] = [];

  for (const candidate of rawMutations) {
    const parsed = mutationSchema.safeParse(candidate);
    if (!parsed.success) continue;
    const mutation = parsed.data;

    if (mutation.type === 'remove_item') {
      const available = workingInv.get(mutation.itemId) ?? 0;
      if (available < mutation.quantity) continue;
      workingInv.set(mutation.itemId, available - mutation.quantity);
    } else if (mutation.type === 'give_item') {
      workingInv.set(mutation.itemId, (workingInv.get(mutation.itemId) ?? 0) + mutation.quantity);
    } else if (mutation.type === 'unlock_boat') {
      if (worldState.reputation.marins <= -50 && mutation.method === 'social') continue;
    } else if (mutation.type === 'set_relic_outcome') {
      if (
        (mutation.outcome === 'yannig' || mutation.outcome === 'katell') &&
        !hasRelicAtStart
      ) {
        continue;
      }
    }

    valid.push(mutation);
  }

  return valid;
}

function buildSharedSystemPrompt(npcId: string): string {
  const npc = LOCAL_NPC_PROFILES[npcId] ?? LOCAL_NPC_PROFILES.yannig_ar_bleiz;
  return [
    'Tu es le Maître du Jeu et la voix authentique du PNJ dans *Penn-ar-Bed : Chroniques des Brumes* (Basse-Bretagne, XIVe-XVe siècle).',
    'Réponds TOUJOURS en JSON strict conforme au schéma demandé, sans texte hors JSON.',
    'Langue des répliques et suggestions : français médiéval sobre teinté de quelques mots bretons authentiques.',
    '',
    '=== BIBLE DE LORE ===',
    LORE_BIBLE_SUMMARY,
    '',
    `=== PROFIL PNJ (${npc.name} · ${npc.locationName}) ===`,
    `Rôle: ${npc.role} | Faction: ${npc.faction}`,
    `Bio: ${npc.bio}`,
    `Style de parole: ${npc.speechStyle}`,
    `Objectifs: ${npc.goals.join(' ; ')}`,
    `Secrets (ne révéler que si mérité/forcé): ${npc.secrets.join(' ; ')}`,
    `Sujets interdits: ${npc.forbiddenTopics.join(' ; ')}`,
    '',
    '=== MUTATIONS AUTORISÉES (8 TYPES UNIQUEMENT) ===',
    `- give_item / remove_item (items canoniques: ${CANONICAL_ITEM_IDS.join(', ')}; qty 1..20)`,
    `- rep_delta (factions: ${FACTION_IDS.join(', ')}; delta -25..25)`,
    `- reveal_poi (${POI_IDS.join(', ')})`,
    '- unlock_boat (method: social | barter | leverage)',
    `- set_quest_stage (questId: ${QUEST_IDS.join(', ')}, stage: string)`,
    '- add_rumor (rumorId, text)',
    '- set_relic_outcome (yannig | katell | kept | submerged)'
  ].join('\n');
}

function formatWorldSummary(req: EvaluateDialogueRequest | ResolveDialogueRequest): string {
  const { worldState, playerSummary } = req;
  const period = worldState.timeOfDay >= 20 || worldState.timeOfDay < 6 ? 'Nuit' : 'Jour';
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

function formatMemories(memories: readonly string[]): string {
  if (memories.length === 0) return 'Aucun souvenir antérieur avec ce voyageur.';
  return memories.map((m) => `- ${m}`).join('\n');
}

class GeminiHttpError extends Error {
  readonly status: number;
  readonly mode: GeminiKeyMode;

  constructor(message: string, status: number, mode: GeminiKeyMode) {
    super(message);
    this.name = 'GeminiHttpError';
    this.status = status;
    this.mode = mode;
  }
}

async function callGeminiSingleEndpoint(
  config: ByokGeminiConfig,
  mode: GeminiKeyMode,
  systemPrompt: string,
  userPrompt: string,
  temperature: number,
  timeoutMs: number
): Promise<unknown> {
  const target = buildGeminiRequestTarget(config.apiKey, config.model, mode);
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    controller !== null ? globalThis.setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const response = await fetch(target.url, {
      method: 'POST',
      headers: target.headers,
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: systemPrompt }]
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: userPrompt }]
          }
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature
        }
      }),
      signal: controller?.signal
    });

    const text = await response.text();
    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const errJson = JSON.parse(text) as { error?: { message?: string } };
        if (errJson?.error?.message) {
          detail = `${detail}: ${errJson.error.message}`;
        }
      } catch {
        if (text) detail = `${detail}: ${text.slice(0, 180)}`;
      }
      throw new GeminiHttpError(`Gemini API error (${detail})`, response.status, mode);
    }

    const data = JSON.parse(text) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const modelText = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    return extractJsonFromText(modelText);
  } finally {
    if (timer !== null) {
      globalThis.clearTimeout(timer);
    }
  }
}

async function callGeminiJsonWithMode(
  config: ByokGeminiConfig,
  systemPrompt: string,
  userPrompt: string,
  temperature = 0.45,
  timeoutMs = BYOK_TIMEOUT_MS
): Promise<{ data: unknown; mode: GeminiKeyMode }> {
  const preference: GeminiEndpointPreference = config.endpointMode ?? 'auto';

  if (preference !== 'auto') {
    const data = await callGeminiSingleEndpoint(
      config,
      preference,
      systemPrompt,
      userPrompt,
      temperature,
      timeoutMs
    );
    return { data, mode: preference };
  }

  try {
    const data = await callGeminiSingleEndpoint(
      config,
      'ai_studio',
      systemPrompt,
      userPrompt,
      temperature,
      timeoutMs
    );
    return { data, mode: 'ai_studio' };
  } catch (err) {
    const shouldFallback =
      err instanceof GeminiHttpError &&
      (err.status === 401 || err.status === 403 || /blocked|not enabled/i.test(err.message));
    if (!shouldFallback) {
      throw err;
    }

    const data = await callGeminiSingleEndpoint(
      config,
      'vertex_express',
      systemPrompt,
      userPrompt,
      temperature,
      timeoutMs
    );
    return { data, mode: 'vertex_express' };
  }
}

async function callGeminiJson(
  config: ByokGeminiConfig,
  systemPrompt: string,
  userPrompt: string,
  temperature = 0.45,
  timeoutMs = BYOK_TIMEOUT_MS
): Promise<unknown> {
  const result = await callGeminiJsonWithMode(
    config,
    systemPrompt,
    userPrompt,
    temperature,
    timeoutMs
  );
  return result.data;
}

export async function testByokConnection(
  apiKey: string,
  model: string = DEFAULT_GEMINI_MODEL,
  endpointMode: GeminiEndpointPreference = 'auto'
): Promise<ByokConnectionTestResult> {
  const trimmedKey = apiKey.trim();
  const safeModel = model.trim() || DEFAULT_GEMINI_MODEL;
  const fallbackMode: GeminiKeyMode =
    endpointMode === 'vertex_express' ? 'vertex_express' : 'ai_studio';

  if (!trimmedKey) {
    return {
      ok: false,
      mode: fallbackMode,
      model: safeModel,
      error: 'Veuillez saisir une clé API Gemini.'
    };
  }

  try {
    const res = await callGeminiJsonWithMode(
      { apiKey: trimmedKey, model: safeModel, persist: false, endpointMode },
      'Réponds uniquement en JSON strict.',
      'Retourne exactement {"ok":true}.',
      0.0,
      15000
    );
    return { ok: true, mode: res.mode, model: safeModel };
  } catch (err) {
    return {
      ok: false,
      mode: err instanceof GeminiHttpError ? err.mode : fallbackMode,
      model: safeModel,
      error: err instanceof Error ? err.message : 'Échec de connexion à Gemini.'
    };
  }
}

export async function evaluateDialogueWithByok(
  req: EvaluateDialogueRequest
): Promise<EvaluateDialogueResponse> {
  const config = getByokConfig();
  if (!config) {
    throw new Error('No BYOK Gemini API key configured');
  }

  const memories = getNpcMemories(req.sessionId, req.npcId);
  const systemPrompt = `${buildSharedSystemPrompt(req.npcId)}

=== MISSION PASSE 1 (ÉVALUATION D'INTENTION) ===
Détermine si le message du joueur nécessite un jet de compétence D&D 5e (${SKILL_IDS.join(', ')}, DC 5..25) ou peut être résolu directement en shortCircuit (salutation, lore, troc direct avec objet possédé, remise directe de la relique).
IMPORTANT : Les approches déjà verrouillées (${req.lockedApproaches.join(', ') || 'aucune'}) NE DOIVENT PAS être reproposées.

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
    'Souvenirs récents:',
    formatMemories(memories),
    '',
    'État du monde et du joueur:',
    formatWorldSummary(req),
    '',
    `Approches verrouillées: ${req.lockedApproaches.join(', ') || 'aucune'}`,
    `Message du joueur: "${req.playerMessage}"`
  ].join('\n');

  const raw = await callGeminiJson(config, systemPrompt, userPrompt, 0.35);
  const parsed = evaluateDialogueResponseSchema.parse(raw);

  if (parsed.shortCircuit) {
    const validMutations = filterValidMutations(
      parsed.shortCircuit.mutations,
      req.worldState,
      req.playerSummary
    );
    appendNpcMemory(req.sessionId, req.npcId, parsed.shortCircuit.memorySummary);
    return {
      ...parsed,
      shortCircuit: {
        ...parsed.shortCircuit,
        mutations: validMutations
      }
    };
  }

  return parsed;
}

export async function resolveDialogueWithByok(
  req: ResolveDialogueRequest
): Promise<ResolveDialogueResponse> {
  const config = getByokConfig();
  if (!config) {
    throw new Error('No BYOK Gemini API key configured');
  }

  const memories = getNpcMemories(req.sessionId, req.npcId);
  const systemPrompt = `${buildSharedSystemPrompt(req.npcId)}

=== MISSION PASSE 2 (RÉSOLUTION NARRATIVE & MUTATIONS) ===
Le jet de compétence a été tiré par le moteur D&D. Rédige la réaction incarnée du PNJ (fail-forward en cas d'échec : jamais de blocage définitif, toujours une piste alternative claire), le résumé de mémoire, les mutations valides et 2 à 3 répliques suggérées en français.

Format JSON attendu:
{
  "reply": string,
  "moodDelta": number (-20..20),
  "memorySummary": string,
  "mutations": Mutation[],
  "suggestedReplies": string[]
}`;

  const userPrompt = [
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

  const raw = await callGeminiJson(config, systemPrompt, userPrompt, 0.55);
  const parsed = resolveDialogueResponseSchema.parse(raw);
  const validMutations = filterValidMutations(
    parsed.mutations,
    req.worldState,
    req.playerSummary
  );
  appendNpcMemory(req.sessionId, req.npcId, parsed.memorySummary);

  return {
    ...parsed,
    mutations: validMutations
  };
}
