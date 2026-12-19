export const FACTION_IDS = ['seigneurs', 'clerge', 'ancienne_foi', 'marins'] as const;

export type FactionId = (typeof FACTION_IDS)[number];

export const FACTION_LABELS: Record<FactionId, string> = {
  seigneurs: 'Seigneurs & Baillis',
  clerge: 'Clergé de Cornouaille',
  ancienne_foi: 'Ancienne Foi',
  marins: 'Gens de Mer & Contrebandiers'
};

export const REPUTATION_MIN = -100;
export const REPUTATION_MAX = 100;

export function clampReputation(value: number): number {
  return Math.max(REPUTATION_MIN, Math.min(REPUTATION_MAX, Math.round(value)));
}

export function createDefaultReputation(): Record<FactionId, number> {
  return {
    seigneurs: 0,
    clerge: 0,
    ancienne_foi: 0,
    marins: 0
  };
}
