import { describe, expect, it } from 'vitest';
import {
  ARCHETYPES,
  ITEM_CATALOG,
  SPELLS,
  addItemToInventory,
  adjustCharacterAbilities,
  computeInventoryWeightKg,
  createCharacterFromArchetype,
  getAbilityModifier,
  getAbilityTotal,
  getMaxCarryWeightKg,
  getSkillBonus,
  isEncumbered,
  removeItemFromInventory
} from '../src/index.js';

describe('Abilities, Skills, Archetypes, Spells & Inventory', () => {
  it('computes standard D&D 5e ability modifiers', () => {
    expect(getAbilityModifier(8)).toBe(-1);
    expect(getAbilityModifier(9)).toBe(-1);
    expect(getAbilityModifier(10)).toBe(0);
    expect(getAbilityModifier(11)).toBe(0);
    expect(getAbilityModifier(12)).toBe(1);
    expect(getAbilityModifier(15)).toBe(2);
    expect(getAbilityModifier(16)).toBe(3);
    expect(getAbilityModifier(18)).toBe(4);
  });

  it('computes skill bonuses with and without proficiency', () => {
    const barde = createCharacterFromArchetype('erudit_barde');
    // CHA 16 (+3) + prof (+2) = +5
    expect(getSkillBonus(barde, 'persuasion')).toBe(5);
    // INT 15 (+2) + prof (+2) = +4
    expect(getSkillBonus(barde, 'arcane')).toBe(4);
    // DEX 11 (+0) + no prof = 0
    expect(getSkillBonus(barde, 'discretion')).toBe(0);
    // FOR 9 (-1) + no prof = -1
    expect(getSkillBonus(barde, 'athletisme')).toBe(-1);
  });

  it('creates all 3 Breton archetypes with exact canonical specs', () => {
    const barde = createCharacterFromArchetype('erudit_barde', 'Mael');
    expect(barde.name).toBe('Mael');
    expect(barde.abilities).toEqual({ FOR: 9, DEX: 11, CON: 10, INT: 15, SAG: 12, CHA: 16 });
    expect(barde.proficiencies).toEqual(['persuasion', 'histoire', 'arcane', 'tromperie']);
    expect(ARCHETYPES.erudit_barde.startingReputation).toEqual({ clerge: 5, seigneurs: 5 });

    const marin = createCharacterFromArchetype('marin_contrebandier');
    expect(marin.abilities).toEqual({ FOR: 13, DEX: 16, CON: 13, INT: 10, SAG: 14, CHA: 9 });
    expect(marin.proficiencies).toEqual(['survie', 'discretion', 'escamotage', 'athletisme']);
    expect(ARCHETYPES.marin_contrebandier.startingReputation).toEqual({ marins: 10 });

    const druide = createCharacterFromArchetype('druide_landes');
    expect(druide.abilities).toEqual({ FOR: 10, DEX: 12, CON: 14, INT: 12, SAG: 16, CHA: 11 });
    expect(druide.proficiencies).toEqual(['nature', 'arcane', 'perception', 'survie']);
    expect(ARCHETYPES.druide_landes.startingReputation).toEqual({
      ancienne_foi: 15,
      clerge: -5
    });
  });

  it('enforces 8..18 bounds and exact sum preservation in adjustCharacterAbilities', () => {
    const base = createCharacterFromArchetype('marin_contrebandier');
    const baseSum = getAbilityTotal(base.abilities);

    const swapped = adjustCharacterAbilities(base, {
      ...base.abilities,
      FOR: 15,
      DEX: 14
    });
    expect(getAbilityTotal(swapped.abilities)).toBe(baseSum);
    expect(swapped.maxCarryWeightKg).toBe(15 * 7.5);

    expect(() =>
      adjustCharacterAbilities(base, {
        ...base.abilities,
        DEX: 19,
        CHA: 6
      })
    ).toThrow();

    expect(() =>
      adjustCharacterAbilities(base, {
        ...base.abilities,
        FOR: 14
      })
    ).toThrow();
  });

  it('defines exact Tan-Noz and Gwel-Ar-Choad spell specifications', () => {
    expect(SPELLS.tan_noz.staminaCost).toBe(20);
    expect(SPELLS.tan_noz.durationSec).toBe(45);
    expect(SPELLS.tan_noz.cooldownSec).toBe(10);

    expect(SPELLS.gwel_ar_choad.staminaCost).toBe(25);
    expect(SPELLS.gwel_ar_choad.durationSec).toBe(20);
    expect(SPELLS.gwel_ar_choad.cooldownSec).toBe(12);
    expect(SPELLS.gwel_ar_choad.grantsAdvantageOn).toEqual([
      'arcane',
      'histoire',
      'survie'
    ]);
  });

  it('computes inventory weights, mutations, and encumbrance accurately', () => {
    const char = createCharacterFromArchetype('erudit_barde');
    // FOR 9 => 67.5 kg
    expect(getMaxCarryWeightKg(char.abilities.FOR)).toBe(67.5);
    // Starting gear: lanterne (0.8) + 2*huile (0.8) + 8*argent (0.16) = 1.76 kg
    expect(computeInventoryWeightKg(char.inventory)).toBeCloseTo(1.76, 3);
    expect(isEncumbered(char)).toBe(false);

    const added = addItemToInventory(char.inventory, 'cordage', 56); // +67.2 kg -> 68.96 kg
    expect(isEncumbered({ ...char, inventory: added })).toBe(true);

    const removed = removeItemFromInventory(added, 'cordage', 56);
    expect(removed.removed).toBe(true);
    expect(computeInventoryWeightKg(removed.inventory)).toBeCloseTo(1.76, 3);

    const failedRemove = removeItemFromInventory(removed.inventory, 'relique_ys', 1);
    expect(failedRemove.removed).toBe(false);
    expect(ITEM_CATALOG.relique_ys.weightKg).toBe(1.5);
  });
});
