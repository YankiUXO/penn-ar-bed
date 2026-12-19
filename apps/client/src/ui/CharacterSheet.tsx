import type { CSSProperties } from 'react';
import {
  ABILITY_IDS,
  ABILITY_LABELS,
  ARCHETYPES,
  FACTION_IDS,
  FACTION_LABELS,
  ITEM_CATALOG,
  LANDMARK_COORDS,
  SKILL_ABILITY_MAP,
  SKILL_IDS,
  SKILL_LABELS,
  SPELLS,
  computeInventoryWeightKg,
  getAbilityModifier,
  getItemQuantity,
  getSkillBonus,
  isEncumbered
} from '@penn-ar-bed/shared';
import { useGameStore } from '../state/gameStore';

function formatSigned(value: number): string {
  return value >= 0 ? `+${value}` : `${value}`;
}

const RELIC_OUTCOME_LABELS: Record<string, string> = {
  none: 'En suspens',
  kept: "Conservée par le voyageur",
  submerged: "Rendue aux flots de l'Îlot de la Cloche",
  yannig: 'Confiée à Yannig ar Bleiz',
  katell: 'Remise à Katell ar Gwern'
};

const modalBackdrop: CSSProperties = {
  position: 'absolute',
  inset: 0,
  background: 'rgba(7, 12, 16, 0.78)',
  backdropFilter: 'blur(5px)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '20px',
  zIndex: 40
};

const modalCard: CSSProperties = {
  maxWidth: '980px',
  width: '100%',
  maxHeight: '88vh',
  overflowY: 'auto',
  background: 'linear-gradient(180deg, #152028 0%, #0f171d 100%)',
  border: '1px solid rgba(201, 169, 110, 0.5)',
  borderRadius: '10px',
  padding: '22px 26px',
  color: '#ece4d6',
  boxShadow: '0 22px 58px rgba(0, 0, 0, 0.78)'
};

const sectionTitle: CSSProperties = {
  fontSize: '12px',
  letterSpacing: '0.1em',
  textTransform: 'uppercase',
  color: '#c9a96e',
  borderBottom: '1px solid rgba(201, 169, 110, 0.22)',
  paddingBottom: '5px',
  marginBottom: '10px'
};

export function CharacterSheet() {
  const openPanel = useGameStore((s) => s.openPanel);
  const character = useGameStore((s) => s.character);
  const worldState = useGameStore((s) => s.worldState);
  const playerPos = useGameStore((s) => s.playerPos);
  const stamina = useGameStore((s) => s.stamina);
  const maxStamina = useGameStore((s) => s.maxStamina);
  const setOpenPanel = useGameStore((s) => s.setOpenPanel);
  const applyMutations = useGameStore((s) => s.applyMutations);
  const setNotification = useGameStore((s) => s.setNotification);

  if (openPanel !== 'character' || !character) {
    return null;
  }

  const archetype = ARCHETYPES[character.archetypeId];
  const totalWeight = computeInventoryWeightKg(character.inventory);
  const encumbered = isEncumbered(character);
  const relicCount = getItemQuantity(character.inventory, 'relique_ys');
  const distToIsle = Math.hypot(
    playerPos[0] - LANDMARK_COORDS.bellShrine.x,
    playerPos[2] - LANDMARK_COORDS.bellShrine.z
  );
  const nearIsleOrOffshore = distToIsle < 45 || playerPos[2] > 60;

  const handleKeepRelic = () => {
    applyMutations([{ type: 'set_relic_outcome', outcome: 'kept' }], 'player');
    setNotification("Vous décidez de conserver la Relique d'Ys.");
  };

  const handleSubmergeRelic = () => {
    applyMutations(
      [
        { type: 'remove_item', itemId: 'relique_ys', quantity: 1 },
        { type: 'set_relic_outcome', outcome: 'submerged' },
        { type: 'rep_delta', faction: 'ancienne_foi', delta: 15 }
      ],
      'player'
    );
    setNotification("La Relique d'Ys retourne aux flots éternels de la baie.");
  };

  return (
    <div
      style={modalBackdrop}
      data-testid="character-sheet"
      onClick={(e) => {
        if (e.target === e.currentTarget) setOpenPanel('none');
      }}
    >
      <div style={modalCard}>
        {/* Header */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: '12px',
            marginBottom: '18px'
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: '24px', color: '#f3e5c8' }}>{character.name}</h2>
            <div style={{ fontSize: '13px', color: '#8ab4c4', marginTop: '3px' }}>
              {archetype.name} · Niveau {character.level} · Endurance {Math.round(stamina)} /{' '}
              {maxStamina}
            </div>
          </div>

          <button
            type="button"
            data-testid="character-close-btn"
            onClick={() => setOpenPanel('none')}
            style={{
              background: '#1e2c35',
              color: '#f2e4c9',
              border: '1px solid rgba(201, 169, 110, 0.45)',
              borderRadius: '6px',
              padding: '7px 14px',
              fontSize: '13px',
              cursor: 'pointer',
              fontFamily: 'inherit'
            }}
          >
            Fermer [Esc / Tab / C]
          </button>
        </div>

        {/* Top 6 Abilities */}
        <div style={{ marginBottom: '18px' }}>
          <div style={sectionTitle}>Caractéristiques</div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))',
              gap: '10px'
            }}
          >
            {ABILITY_IDS.map((abId) => {
              const score = character.abilities[abId];
              const mod = getAbilityModifier(score);
              return (
                <div
                  key={abId}
                  style={{
                    background: '#131d24',
                    border: '1px solid rgba(130, 152, 164, 0.28)',
                    borderRadius: '7px',
                    padding: '10px',
                    textAlign: 'center'
                  }}
                >
                  <div style={{ fontSize: '11px', color: '#9fb0b8', textTransform: 'uppercase' }}>
                    {abId} · {ABILITY_LABELS[abId]}
                  </div>
                  <div style={{ fontSize: '22px', fontWeight: 700, color: '#f3e5c8', margin: '3px 0' }}>
                    {score}
                  </div>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: '#e5c687' }}>
                    {formatSigned(mod)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Main 2-column grid */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
            gap: '20px'
          }}
        >
          {/* Left: 11 Skills + Spells */}
          <div>
            <div style={sectionTitle}>Compétences (Maîtrise +2)</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', marginBottom: '18px' }}>
              {SKILL_IDS.map((skillId) => {
                const proficient = character.proficiencies.includes(skillId);
                const bonus = getSkillBonus(character, skillId);
                const abId = SKILL_ABILITY_MAP[skillId];
                return (
                  <div
                    key={skillId}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '6px 10px',
                      borderRadius: '5px',
                      background: proficient ? 'rgba(201, 169, 110, 0.12)' : '#121c22',
                      border: proficient
                        ? '1px solid rgba(201, 169, 110, 0.42)'
                        : '1px solid rgba(130, 152, 164, 0.18)',
                      fontSize: '13px'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ color: proficient ? '#e5c687' : '#586973', fontSize: '14px' }}>
                        {proficient ? '●' : '○'}
                      </span>
                      <span style={{ color: proficient ? '#f5e7cb' : '#c6d1d7', fontWeight: proficient ? 700 : 400 }}>
                        {SKILL_LABELS[skillId]}
                      </span>
                      <span style={{ fontSize: '11px', color: '#8498a3' }}>({abId})</span>
                    </div>
                    <strong style={{ color: bonus >= 0 ? '#8fd3a8' : '#d96b6b' }}>
                      {formatSigned(bonus)}
                    </strong>
                  </div>
                );
              })}
            </div>

            <div style={sectionTitle}>Arts runiques connus</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {character.knownSpells.map((spellId) => {
                const spell = SPELLS[spellId];
                return (
                  <div
                    key={spellId}
                    style={{
                      background: '#121c22',
                      border: '1px solid rgba(126, 196, 207, 0.3)',
                      borderRadius: '6px',
                      padding: '8px 11px'
                    }}
                  >
                    <div style={{ fontSize: '13px', fontWeight: 700, color: '#7ec4cf' }}>
                      {spell.name} ({spell.bretonName}) · {spell.staminaCost} end.
                    </div>
                    <div style={{ fontSize: '12px', color: '#b4c3cb', marginTop: '3px' }}>
                      {spell.description}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right: Factions, Inventory & Encumbrance, Relic Choice */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
            <div>
              <div style={sectionTitle}>Réputation des factions</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '9px' }}>
                {FACTION_IDS.map((factionId) => {
                  const score = worldState.reputation[factionId];
                  const absPct = Math.min(100, Math.abs(score)) / 2; // 0..50% from center
                  const isPos = score >= 0;
                  return (
                    <div
                      key={factionId}
                      style={{
                        background: '#121c22',
                        border: '1px solid rgba(130, 152, 164, 0.22)',
                        borderRadius: '6px',
                        padding: '8px 10px'
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          fontSize: '13px',
                          marginBottom: '5px'
                        }}
                      >
                        <span style={{ color: '#e5d4b3' }}>{FACTION_LABELS[factionId]}</span>
                        <strong style={{ color: score > 0 ? '#58b982' : score < 0 ? '#d96b6b' : '#aebdc4' }}>
                          {formatSigned(score)}
                        </strong>
                      </div>
                      <div
                        style={{
                          position: 'relative',
                          height: '7px',
                          background: '#0a1014',
                          borderRadius: '4px',
                          overflow: 'hidden'
                        }}
                      >
                        <div
                          style={{
                            position: 'absolute',
                            left: '50%',
                            top: 0,
                            bottom: 0,
                            width: '1px',
                            background: 'rgba(255,255,255,0.28)'
                          }}
                        />
                        <div
                          style={{
                            position: 'absolute',
                            top: 0,
                            bottom: 0,
                            left: isPos ? '50%' : `${50 - absPct}%`,
                            width: `${absPct}%`,
                            background: isPos ? '#58b982' : '#d96b6b'
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div>
              <div
                style={{
                  ...sectionTitle,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center'
                }}
              >
                <span>Besace & Encombrement</span>
                <span style={{ color: encumbered ? '#e26a6a' : '#e5c687', fontSize: '12px' }}>
                  {totalWeight.toFixed(2)} / {character.maxCarryWeightKg.toFixed(1)} kg
                </span>
              </div>

              {encumbered && (
                <div
                  data-testid="encumbrance-warning"
                  style={{
                    marginBottom: '10px',
                    padding: '8px 10px',
                    borderRadius: '6px',
                    background: 'rgba(217, 107, 107, 0.16)',
                    border: '1px solid rgba(217, 107, 107, 0.55)',
                    color: '#f2b1b1',
                    fontSize: '12px'
                  }}
                >
                  Surcharge ! Votre besace dépasse votre capacité de charge ({character.maxCarryWeightKg} kg).
                </div>
              )}

              {character.inventory.length === 0 ? (
                <div style={{ fontSize: '13px', color: '#8fa1ab' }}>Votre besace est vide.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {character.inventory.map((entry) => {
                    const def = ITEM_CATALOG[entry.itemId];
                    const stackWeight = def.weightKg * entry.quantity;
                    return (
                      <div
                        key={entry.itemId}
                        style={{
                          background: '#121c22',
                          border: '1px solid rgba(130, 152, 164, 0.22)',
                          borderRadius: '6px',
                          padding: '8px 10px',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'flex-start',
                          gap: '10px'
                        }}
                      >
                        <div>
                          <div style={{ fontSize: '13px', fontWeight: 700, color: '#f2e4c9' }}>
                            {def.name}{' '}
                            <span style={{ color: '#e5c687', fontWeight: 400 }}>×{entry.quantity}</span>
                          </div>
                          <div style={{ fontSize: '11px', color: '#9fb0b8', marginTop: '2px' }}>
                            {def.description}
                          </div>
                        </div>
                        <div style={{ fontSize: '12px', color: '#8ab4c4', whiteSpace: 'nowrap' }}>
                          {stackWeight.toFixed(2)} kg
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Relic of Ys Quick Decision */}
            {(relicCount > 0 || worldState.flags.relicTaken) && (
              <div
                data-testid="relic-decision-box"
                style={{
                  background: 'rgba(28, 40, 48, 0.72)',
                  border: '1px solid rgba(229, 198, 135, 0.45)',
                  borderRadius: '8px',
                  padding: '12px 14px'
                }}
              >
                <div style={{ fontSize: '13px', fontWeight: 700, color: '#e5c687', marginBottom: '5px' }}>
                  Destin de la Relique d'Ys
                </div>
                <div style={{ fontSize: '12px', color: '#cbd6dc', marginBottom: '10px' }}>
                  État actuel : <strong>{RELIC_OUTCOME_LABELS[worldState.flags.relicOutcome]}</strong>
                </div>

                {relicCount > 0 && worldState.flags.relicOutcome === 'none' && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                    <button
                      type="button"
                      onClick={handleKeepRelic}
                      style={{
                        background: '#22313b',
                        color: '#f2e4c9',
                        border: '1px solid #c9a96e',
                        borderRadius: '5px',
                        padding: '7px 12px',
                        fontSize: '12px',
                        cursor: 'pointer',
                        fontFamily: 'inherit'
                      }}
                    >
                      Conserver la Relique d'Ys
                    </button>
                    <button
                      type="button"
                      onClick={handleSubmergeRelic}
                      style={{
                        background: nearIsleOrOffshore ? '#1c3b46' : '#182b33',
                        color: '#9ee4ee',
                        border: '1px solid #7ec4cf',
                        borderRadius: '5px',
                        padding: '7px 12px',
                        fontSize: '12px',
                        cursor: 'pointer',
                        fontFamily: 'inherit'
                      }}
                    >
                      Rendre aux flots (Submerger)
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
