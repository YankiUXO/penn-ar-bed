import type { SkillId } from './skills.js';

export const SPELL_IDS = ['tan_noz', 'gwel_ar_choad'] as const;

export type SpellId = (typeof SPELL_IDS)[number];

export interface SpellDefinition {
  id: SpellId;
  name: string;
  bretonName: string;
  staminaCost: number;
  durationSec: number;
  cooldownSec: number;
  description: string;
  effects: readonly string[];
  grantsAdvantageOn?: readonly SkillId[];
}

export const SPELLS: Record<SpellId, SpellDefinition> = {
  tan_noz: {
    id: 'tan_noz',
    name: 'Feu Follet',
    bretonName: 'Tan-Noz',
    staminaCost: 20,
    durationSec: 45,
    cooldownSec: 10,
    description:
      'Invoque un orbe de lumière pâle qui suit le lanceur, perce le brouillard marin et résiste au crachin.',
    effects: [
      'Spawns floating wisp orb following player',
      'Pierces coastal fog',
      'Immune to drizzle'
    ]
  },
  gwel_ar_choad: {
    id: 'gwel_ar_choad',
    name: 'Vision Runique',
    bretonName: "Gwel-Ar-C'hoad",
    staminaCost: 25,
    durationSec: 20,
    cooldownSec: 12,
    description:
      'Révèle les inscriptions runiques des mégalithes ainsi que les hauts-fonds et courants sous-marins.',
    effects: [
      'Reveals runes on chapel stele and megaliths',
      'Highlights underwater shoals and currents',
      'Grants advantage on next arcane, histoire, or survie check'
    ],
    grantsAdvantageOn: ['arcane', 'histoire', 'survie']
  }
};
