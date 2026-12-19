import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { npcProfileSchema, type NpcProfile, type PoiId } from '@penn-ar-bed/shared';

export interface PoiLore {
  id: PoiId;
  name: string;
  coords: { x: number; z: number };
  description: string;
  atmosphere: string;
}

export interface LocationLore {
  region: string;
  settlement: string;
  era: string;
  pois: Record<PoiId, PoiLore>;
}

export interface GameLoreBundle {
  bibleMarkdown: string;
  locationLore: LocationLore;
  npcs: Record<string, NpcProfile>;
}

function resolveDataDir(): string {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(__dirname, '../data'),
    path.resolve(__dirname, '../../data'),
    path.resolve(process.cwd(), 'data'),
    path.resolve(process.cwd(), 'apps/server/data')
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'lore', 'finistere_bible.md'))) {
      return dir;
    }
  }
  throw new Error(`Unable to locate apps/server/data directory from ${__dirname}`);
}

let cachedBundle: GameLoreBundle | null = null;

export function loadLoreBundle(): GameLoreBundle {
  if (cachedBundle) return cachedBundle;

  const dataDir = resolveDataDir();
  const bibleMarkdown = fs.readFileSync(
    path.join(dataDir, 'lore', 'finistere_bible.md'),
    'utf-8'
  );
  const locationRaw = fs.readFileSync(
    path.join(dataDir, 'lore', 'locations', 'porzh_gwenn.json'),
    'utf-8'
  );
  const locationLore = JSON.parse(locationRaw) as LocationLore;

  const npcsDir = path.join(dataDir, 'npcs');
  const npcs: Record<string, NpcProfile> = {};
  for (const file of fs.readdirSync(npcsDir)) {
    if (!file.endsWith('.json')) continue;
    const raw = fs.readFileSync(path.join(npcsDir, file), 'utf-8');
    const parsed = npcProfileSchema.parse(JSON.parse(raw));
    npcs[parsed.id] = parsed;
  }

  cachedBundle = { bibleMarkdown, locationLore, npcs };
  return cachedBundle;
}

export function getNpcProfile(npcId: string): NpcProfile | undefined {
  return loadLoreBundle().npcs[npcId];
}
