import type { PoiId, RollMode, SkillId, SpellId, SurfaceMaterial } from '@penn-ar-bed/shared';

export interface DiceRollDisplay {
  id: string;
  skill: SkillId;
  dc: number;
  mode: RollMode;
  rolls: number[];
  natural: number;
  bonus: number;
  total: number;
  success: boolean;
  isCriticalSuccess: boolean;
  isCriticalFailure: boolean;
  label?: string;
  targetId?: string;
  approachKey?: string;
}

export interface EventMap {
  onFootstep: {
    surface: SurfaceMaterial;
    position: [number, number, number];
    sprinting: boolean;
  };
  onRollComplete: DiceRollDisplay;
  onCapsize: {
    position: [number, number, number];
    checkSuccess: boolean;
    recoveryPoi: PoiId;
  };
  onSpellCast: {
    spellId: SpellId;
    position: [number, number, number];
  };
  onDialogueStart: {
    npcId: string;
  };
}

export type EventName = keyof EventMap;
export type EventHandler<K extends EventName> = (payload: EventMap[K]) => void;

class TypedEventBus {
  private listeners: { [K in EventName]?: Set<EventHandler<K>> } = {};

  on<K extends EventName>(event: K, handler: EventHandler<K>): () => void {
    let set = this.listeners[event] as Set<EventHandler<K>> | undefined;
    if (!set) {
      set = new Set<EventHandler<K>>();
      this.listeners[event] = set as (typeof this.listeners)[K];
    }
    set.add(handler);
    return () => this.off(event, handler);
  }

  off<K extends EventName>(event: K, handler: EventHandler<K>): void {
    const set = this.listeners[event] as Set<EventHandler<K>> | undefined;
    set?.delete(handler);
  }

  emit<K extends EventName>(event: K, payload: EventMap[K]): void {
    const set = this.listeners[event] as Set<EventHandler<K>> | undefined;
    if (!set) return;
    for (const handler of set) {
      handler(payload);
    }
  }

  clear(): void {
    this.listeners = {};
  }
}

export const eventBus = new TypedEventBus();
