import { createDefaultReputation, type FactionId } from './factions.js';
import { INITIAL_QUESTS, type QuestId, type QuestStage, type RumorEntry } from './quests.js';

export const WEATHER_TYPES = ['clear', 'mist', 'drizzle', 'squall'] as const;
export type WeatherType = (typeof WEATHER_TYPES)[number];

export const POI_IDS = ['chapel', 'cove', 'dock', 'isle'] as const;
export type PoiId = (typeof POI_IDS)[number];

export const RELIC_OUTCOMES = ['none', 'yannig', 'katell', 'kept', 'submerged'] as const;
export type RelicOutcome = (typeof RELIC_OUTCOMES)[number];

export interface WorldFlags {
  boatUnlocked: boolean;
  boatStolen: boolean;
  steleDeciphered: boolean;
  chestOpened: boolean;
  currentsRead: boolean;
  relicTaken: boolean;
  relicOutcome: RelicOutcome;
}

export interface WindState {
  directionRad: number;
  speedKnots: number;
  gustFactor: number;
}

export interface WorldState {
  sessionId: string;
  timeOfDay: number;
  dayCount: number;
  tideHeight: number;
  wind: WindState;
  weather: WeatherType;
  fogDensity: number;
  discoveredPois: PoiId[];
  reputation: Record<FactionId, number>;
  flags: WorldFlags;
  quests?: Record<QuestId, QuestStage>;
  rumors?: RumorEntry[];
}

export function createInitialWorldState(sessionId: string): WorldState {
  const quests: Record<QuestId, QuestStage> = {
    barque_pour_l_ilot: { ...INITIAL_QUESTS.barque_pour_l_ilot },
    secret_chapelle: { ...INITIAL_QUESTS.secret_chapelle },
    relique_d_ys: { ...INITIAL_QUESTS.relique_d_ys },
    contrebande_crique: { ...INITIAL_QUESTS.contrebande_crique }
  };

  return {
    sessionId,
    timeOfDay: 14.5,
    dayCount: 1,
    tideHeight: 0.15,
    wind: {
      directionRad: (225 * Math.PI) / 180,
      speedKnots: 12,
      gustFactor: 1.1
    },
    weather: 'mist',
    fogDensity: 0.012,
    discoveredPois: ['dock'],
    reputation: createDefaultReputation(),
    flags: {
      boatUnlocked: false,
      boatStolen: false,
      steleDeciphered: false,
      chestOpened: false,
      currentsRead: false,
      relicTaken: false,
      relicOutcome: 'none'
    },
    quests,
    rumors: []
  };
}
