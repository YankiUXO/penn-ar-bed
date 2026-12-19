import {
  mutationSchema,
  type Mutation,
  type PlayerSummary,
  type WorldState
} from '@penn-ar-bed/shared';

export interface RejectedMutation {
  mutation: unknown;
  reason: string;
}

export interface MutationValidationResult {
  valid: Mutation[];
  rejected: RejectedMutation[];
}

export interface MutationValidationContext {
  worldState: WorldState;
  playerSummary: PlayerSummary;
}

function buildInventoryMap(
  inventory: readonly { itemId: string; quantity: number }[]
): Map<string, number> {
  const map = new Map<string, number>();
  for (const entry of inventory) {
    if (entry.quantity > 0) {
      map.set(entry.itemId, (map.get(entry.itemId) ?? 0) + entry.quantity);
    }
  }
  return map;
}

export function validateMutations(
  rawMutations: readonly unknown[],
  context: MutationValidationContext
): MutationValidationResult {
  const valid: Mutation[] = [];
  const rejected: RejectedMutation[] = [];

  const initialInventory = buildInventoryMap(context.playerSummary.inventory);
  const workingInventory = new Map(initialInventory);
  const hasRelicAtTurnStart = (initialInventory.get('relique_ys') ?? 0) >= 1;

  for (const candidate of rawMutations) {
    const parsed = mutationSchema.safeParse(candidate);
    if (!parsed.success) {
      rejected.push({
        mutation: candidate,
        reason: `Mutation rejected by schema whitelist: ${parsed.error.issues
          .map((i) => i.message)
          .join('; ')}`
      });
      continue;
    }

    const mutation = parsed.data;

    if (mutation.type === 'remove_item') {
      const available = workingInventory.get(mutation.itemId) ?? 0;
      if (available < mutation.quantity) {
        rejected.push({
          mutation: candidate,
          reason: `Insufficient quantity for remove_item(${mutation.itemId}): need ${mutation.quantity}, have ${available}`
        });
        continue;
      }
      workingInventory.set(mutation.itemId, available - mutation.quantity);
    }

    if (mutation.type === 'give_item') {
      const current = workingInventory.get(mutation.itemId) ?? 0;
      workingInventory.set(mutation.itemId, current + mutation.quantity);
    }

    if (mutation.type === 'unlock_boat') {
      const marinsRep = context.worldState.reputation.marins;
      if (marinsRep <= -50 && mutation.method === 'social') {
        rejected.push({
          mutation: candidate,
          reason: `unlock_boat(social) rejected when marins reputation (${marinsRep}) <= -50 without barter or leverage`
        });
        continue;
      }
    }

    if (mutation.type === 'set_relic_outcome') {
      if (
        (mutation.outcome === 'yannig' || mutation.outcome === 'katell') &&
        !hasRelicAtTurnStart
      ) {
        rejected.push({
          mutation: candidate,
          reason: `set_relic_outcome(${mutation.outcome}) rejected because player does not possess relique_ys`
        });
        continue;
      }
    }

    valid.push(mutation);
  }

  return { valid, rejected };
}
