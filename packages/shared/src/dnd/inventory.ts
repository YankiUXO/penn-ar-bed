import type { AbilityScores } from './abilities.js';

export const CANONICAL_ITEM_IDS = [
  'lanterne',
  'huile_lanterne',
  'pieces_argent',
  'lettre_contrebande',
  'herbe_sainte',
  'cle_barque',
  'relique_ys',
  'cordage'
] as const;

export type CanonicalItemId = (typeof CANONICAL_ITEM_IDS)[number];

export interface ItemDefinition {
  id: CanonicalItemId;
  name: string;
  description: string;
  weightKg: number;
  stackable: boolean;
}

export const ITEM_CATALOG: Record<CanonicalItemId, ItemDefinition> = {
  lanterne: {
    id: 'lanterne',
    name: 'Lanterne tempête',
    description: 'Lanterne de laiton et corne, éclaire dans les brumes côtières.',
    weightKg: 0.8,
    stackable: false
  },
  huile_lanterne: {
    id: 'huile_lanterne',
    name: "Fiole d'huile de poisson",
    description: 'Fournit 120 secondes de combustion pour la lanterne.',
    weightKg: 0.4,
    stackable: true
  },
  pieces_argent: {
    id: 'pieces_argent',
    name: "Pièces d'argent",
    description: 'Deniers et blancs de Bretagne frappés à Quimper.',
    weightKg: 0.02,
    stackable: true
  },
  lettre_contrebande: {
    id: 'lettre_contrebande',
    name: 'Lettre de contrebande',
    description: 'Parchemin scellé compromettant les débarquements nocturnes.',
    weightKg: 0.1,
    stackable: false
  },
  herbe_sainte: {
    id: 'herbe_sainte',
    name: 'Herbe sainte des landes',
    description: 'Plante médicinale et rituelle prisée par les guérisseurs.',
    weightKg: 0.2,
    stackable: true
  },
  cle_barque: {
    id: 'cle_barque',
    name: 'Clef de la chaîne',
    description: 'Clef en fer forgé ouvrant le cadenas de la barque de Yannig.',
    weightKg: 0.15,
    stackable: false
  },
  relique_ys: {
    id: 'relique_ys',
    name: "Relique d'Ys",
    description: 'Fragment de bronze et nacre gravé de motifs engloutis.',
    weightKg: 1.5,
    stackable: false
  },
  cordage: {
    id: 'cordage',
    name: 'Cordage de chanvre',
    description: 'Aussière solide pour gréer une vergue ou amarrer une barque.',
    weightKg: 1.2,
    stackable: true
  }
};

export interface InventoryItem {
  itemId: CanonicalItemId;
  quantity: number;
}

export function computeInventoryWeightKg(inventory: readonly InventoryItem[]): number {
  let total = 0;
  for (const entry of inventory) {
    if (entry.quantity <= 0) continue;
    const def = ITEM_CATALOG[entry.itemId];
    if (def) {
      total += def.weightKg * entry.quantity;
    }
  }
  return Math.round(total * 1000) / 1000;
}

export function getMaxCarryWeightKg(forScore: number): number {
  return Math.round(forScore * 7.5 * 1000) / 1000;
}

export function isEncumbered(character: {
  abilities: AbilityScores;
  inventory: readonly InventoryItem[];
}): boolean {
  return (
    computeInventoryWeightKg(character.inventory) >
    getMaxCarryWeightKg(character.abilities.FOR)
  );
}

export function getItemQuantity(
  inventory: readonly InventoryItem[],
  itemId: CanonicalItemId
): number {
  let count = 0;
  for (const entry of inventory) {
    if (entry.itemId === itemId) {
      count += entry.quantity;
    }
  }
  return count;
}

export function addItemToInventory(
  inventory: readonly InventoryItem[],
  itemId: CanonicalItemId,
  quantity: number
): InventoryItem[] {
  if (quantity <= 0) return inventory.map((item) => ({ ...item }));

  const next = inventory.map((item) => ({ ...item }));
  const existing = next.find((item) => item.itemId === itemId);
  if (existing) {
    existing.quantity += quantity;
  } else {
    next.push({ itemId, quantity });
  }
  return next;
}

export function removeItemFromInventory(
  inventory: readonly InventoryItem[],
  itemId: CanonicalItemId,
  quantity: number
): { inventory: InventoryItem[]; removed: boolean } {
  if (quantity <= 0) {
    return { inventory: inventory.map((item) => ({ ...item })), removed: false };
  }

  const currentQty = getItemQuantity(inventory, itemId);
  if (currentQty < quantity) {
    return { inventory: inventory.map((item) => ({ ...item })), removed: false };
  }

  let remainingToRemove = quantity;
  const next: InventoryItem[] = [];

  for (const entry of inventory) {
    if (entry.itemId !== itemId || remainingToRemove <= 0) {
      next.push({ ...entry });
      continue;
    }
    if (entry.quantity <= remainingToRemove) {
      remainingToRemove -= entry.quantity;
    } else {
      next.push({ itemId: entry.itemId, quantity: entry.quantity - remainingToRemove });
      remainingToRemove = 0;
    }
  }

  return { inventory: next, removed: true };
}
