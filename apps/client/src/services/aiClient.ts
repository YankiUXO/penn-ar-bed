import {
  createInitialWorldState,
  evaluateDialogueResponseSchema,
  evaluateMockDialogue,
  generateStaticRumors,
  resolveDialogueResponseSchema,
  resolveMockDialogue,
  type Character,
  type EvaluateDialogueRequest,
  type EvaluateDialogueResponse,
  type ResolveDialogueRequest,
  type ResolveDialogueResponse,
  type RumorEntry,
  type WorldState
} from '@penn-ar-bed/shared';

import {
  evaluateDialogueWithByok,
  hasByokApiKey,
  resolveDialogueWithByok
} from './browserGemini';

interface StoredSession {
  worldState: WorldState;
  character: Character | null;
}

const memoryStore = new Map<string, string>();
const STORAGE_PREFIX = 'penn-ar-bed:save:';

function getApiBaseUrl(): string {
  const raw = import.meta.env?.VITE_API_BASE_URL ?? '';
  return String(raw).trim().replace(/\/+$/, '');
}

function isStaticMode(): boolean {
  const raw = import.meta.env?.VITE_STATIC_MODE ?? '';
  return String(raw).trim().toLowerCase() === 'true';
}

function buildApiUrl(path: string): string {
  const base = getApiBaseUrl();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalizedPath}`;
}

function storageKey(sessionId: string): string {
  return `${STORAGE_PREFIX}${sessionId}`;
}

function readStoredSession(sessionId: string): StoredSession | null {
  const key = storageKey(sessionId);
  let raw: string | null = null;
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      raw = globalThis.localStorage.getItem(key);
    }
  } catch {
    raw = null;
  }
  if (raw === null) {
    raw = memoryStore.get(key) ?? null;
  }
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as Partial<StoredSession>;
    if (parsed && typeof parsed === 'object' && parsed.worldState) {
      return {
        worldState: parsed.worldState,
        character: parsed.character ?? null
      };
    }
  } catch {
    return null;
  }
  return null;
}

function writeStoredSession(sessionId: string, session: StoredSession): void {
  const key = storageKey(sessionId);
  const serialized = JSON.stringify(session);
  memoryStore.set(key, serialized);
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      globalThis.localStorage.setItem(key, serialized);
    }
  } catch {
    // Fallback remains in memoryStore
  }
}

export class AiClientError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'AiClientError';
    this.status = status;
  }
}

class StaticFallbackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StaticFallbackError';
  }
}

async function requestJson<T>(
  path: string,
  options: RequestInit = {},
  timeoutMs = 20000
): Promise<T> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    controller !== null ? globalThis.setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const headers = new Headers(options.headers);
    if (options.body !== undefined && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    let response: Response;
    try {
      response = await fetch(buildApiUrl(path), {
        ...options,
        headers,
        signal: controller?.signal
      });
    } catch (err) {
      throw new StaticFallbackError(
        err instanceof Error ? err.message : 'Network error calling backend API'
      );
    }

    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    const text = await response.text();
    const looksLikeHtml =
      contentType.includes('text/html') || /^\s*<!doctype html|^\s*<html/i.test(text);

    let parsed: unknown = null;
    let isJson = false;
    if (text.length > 0 && !looksLikeHtml) {
      try {
        parsed = JSON.parse(text);
        isJson = true;
      } catch {
        parsed = text;
      }
    }

    if (response.status === 404 || response.status === 405) {
      if (!isJson || !(parsed && typeof parsed === 'object' && 'error' in parsed)) {
        throw new StaticFallbackError(`HTTP ${response.status} on ${path}`);
      }
    }

    if (looksLikeHtml) {
      throw new StaticFallbackError(`Static HTML response on ${path}`);
    }

    if (!response.ok) {
      const serverMsg =
        parsed &&
        typeof parsed === 'object' &&
        'error' in parsed &&
        typeof (parsed as { error: unknown }).error === 'string'
          ? (parsed as { error: string }).error
          : `HTTP ${response.status} on ${path}`;
      throw new AiClientError(serverMsg, response.status);
    }

    return parsed as T;
  } finally {
    if (timer !== null) {
      globalThis.clearTimeout(timer);
    }
  }
}

async function withStaticFallback<T>(
  remoteCall: () => Promise<T>,
  staticCall: () => T
): Promise<T> {
  if (isStaticMode()) {
    return staticCall();
  }
  try {
    return await remoteCall();
  } catch (err) {
    if (err instanceof StaticFallbackError) {
      return staticCall();
    }
    throw err;
  }
}

export async function checkHealth(): Promise<{ ok: boolean; provider?: string }> {
  if (hasByokApiKey() && isStaticMode()) {
    return { ok: true, provider: 'gemini-byok' };
  }
  if (isStaticMode()) {
    return { ok: true, provider: 'mock-browser' };
  }
  try {
    const data = await requestJson<{
      ok?: boolean;
      status?: string;
      provider?: string;
    }>('/api/health', { method: 'GET' }, 5000);

    const ok = data?.ok === true || data?.status === 'ok';
    return ok ? { ok: true, provider: data.provider } : { ok: false };
  } catch (err) {
    if (err instanceof StaticFallbackError) {
      return {
        ok: true,
        provider: hasByokApiKey() ? 'gemini-byok' : 'mock-browser'
      };
    }
    return { ok: false };
  }
}

export async function evaluateDialogue(
  req: EvaluateDialogueRequest
): Promise<EvaluateDialogueResponse> {
  if (hasByokApiKey()) {
    try {
      return await evaluateDialogueWithByok(req);
    } catch (err) {
      console.warn(
        '[Penn-ar-Bed] Gemini BYOK evaluateDialogue failed, falling back to local mock:',
        err
      );
      return evaluateDialogueResponseSchema.parse(evaluateMockDialogue(req));
    }
  }

  return withStaticFallback(
    async () => {
      const data = await requestJson<unknown>('/api/dialogue/evaluate', {
        method: 'POST',
        body: JSON.stringify(req)
      });
      return evaluateDialogueResponseSchema.parse(data);
    },
    () => evaluateDialogueResponseSchema.parse(evaluateMockDialogue(req))
  );
}

export async function resolveDialogue(
  req: ResolveDialogueRequest
): Promise<ResolveDialogueResponse> {
  if (hasByokApiKey()) {
    try {
      return await resolveDialogueWithByok(req);
    } catch (err) {
      console.warn(
        '[Penn-ar-Bed] Gemini BYOK resolveDialogue failed, falling back to local mock:',
        err
      );
      return resolveDialogueResponseSchema.parse(resolveMockDialogue(req));
    }
  }

  return withStaticFallback(
    async () => {
      const data = await requestJson<unknown>('/api/dialogue/resolve', {
        method: 'POST',
        body: JSON.stringify(req)
      });
      return resolveDialogueResponseSchema.parse(data);
    },
    () => resolveDialogueResponseSchema.parse(resolveMockDialogue(req))
  );
}

export async function fetchWorldState(sessionId: string): Promise<WorldState> {
  return withStaticFallback(
    async () => {
      const data = await requestJson<{ worldState?: WorldState } | WorldState>(
        `/api/world/state?sessionId=${encodeURIComponent(sessionId)}`,
        { method: 'GET' }
      );

      if (data && typeof data === 'object' && 'worldState' in data && data.worldState) {
        return data.worldState;
      }
      return data as WorldState;
    },
    () => {
      const stored = readStoredSession(sessionId);
      return stored?.worldState ?? createInitialWorldState(sessionId);
    }
  );
}

export async function saveWorldState(
  sessionId: string,
  worldState: WorldState
): Promise<void> {
  const normalized: WorldState = {
    ...worldState,
    sessionId
  };

  return withStaticFallback(
    async () => {
      await requestJson<{ ok: boolean }>('/api/world/state', {
        method: 'POST',
        body: JSON.stringify({
          sessionId,
          worldState: normalized
        })
      });
    },
    () => {
      const existing = readStoredSession(sessionId);
      writeStoredSession(sessionId, {
        worldState: normalized,
        character: existing?.character ?? null
      });
    }
  );
}

export async function fetchRumors(sessionId: string): Promise<RumorEntry[]> {
  return withStaticFallback(
    async () => {
      const data = await requestJson<{ rumors?: RumorEntry[] } | RumorEntry[]>(
        `/api/world/rumors?sessionId=${encodeURIComponent(sessionId)}`,
        { method: 'GET' }
      );

      if (Array.isArray(data)) {
        return data;
      }
      return Array.isArray(data?.rumors) ? data.rumors : [];
    },
    () => {
      const stored = readStoredSession(sessionId);
      const state = stored?.worldState ?? createInitialWorldState(sessionId);
      return generateStaticRumors(state);
    }
  );
}

export async function saveGame(
  sessionId: string,
  worldState: WorldState,
  character: Character
): Promise<void> {
  const normalized: WorldState = {
    ...worldState,
    sessionId
  };

  return withStaticFallback(
    async () => {
      await requestJson<{ ok: boolean }>('/api/save', {
        method: 'POST',
        body: JSON.stringify({
          sessionId,
          worldState: normalized,
          character
        })
      });
    },
    () => {
      writeStoredSession(sessionId, {
        worldState: normalized,
        character
      });
    }
  );
}

export async function loadGame(
  sessionId: string
): Promise<{ worldState: WorldState; character: Character | null }> {
  return withStaticFallback(
    async () => {
      const data = await requestJson<{
        worldState: WorldState;
        character: Character | null;
      }>(`/api/save/${encodeURIComponent(sessionId)}`, { method: 'GET' });

      return {
        worldState: data.worldState,
        character: data.character ?? null
      };
    },
    () => {
      const stored = readStoredSession(sessionId);
      return {
        worldState: stored?.worldState ?? createInitialWorldState(sessionId),
        character: stored?.character ?? null
      };
    }
  );
}

export const aiClient = {
  checkHealth,
  evaluateDialogue,
  resolveDialogue,
  fetchWorldState,
  saveWorldState,
  fetchRumors,
  saveGame,
  loadGame
};
