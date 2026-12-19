import { useMemo, useState, type CSSProperties } from 'react';
import {
  ABILITY_IDS,
  ABILITY_LABELS,
  ABILITY_MAX,
  ABILITY_MIN,
  ARCHETYPES,
  ARCHETYPE_IDS,
  FACTION_LABELS,
  ITEM_CATALOG,
  SKILL_LABELS,
  SPELLS,
  adjustCharacterAbilities,
  createCharacterFromArchetype,
  getAbilityModifier,
  getAbilityTotal,
  getSkillBonus,
  type AbilityId,
  type AbilityScores,
  type ArchetypeId,
  type FactionId
} from '@penn-ar-bed/shared';
import { useGameStore } from '../state/gameStore';

function formatSigned(value: number): string {
  return value >= 0 ? `+${value}` : `${value}`;
}

const backdropStyle: CSSProperties = {
  position: 'absolute',
  inset: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: 'radial-gradient(circle at 50% 25%, rgba(20, 34, 42, 0.88), rgba(8, 13, 17, 0.94))',
  backdropFilter: 'blur(6px)',
  padding: '20px',
  zIndex: 30,
  overflowY: 'auto'
};

const cardContainerStyle: CSSProperties = {
  maxWidth: '1040px',
  width: '100%',
  maxHeight: '92vh',
  overflowY: 'auto',
  background: 'linear-gradient(180deg, #152028 0%, #0f171d 100%)',
  border: '1px solid rgba(201, 169, 110, 0.48)',
  borderRadius: '10px',
  padding: '24px 28px',
  boxShadow: '0 24px 64px rgba(0, 0, 0, 0.72)',
  color: '#ece4d6'
};

export function ArchetypeSelector() {
  const phase = useGameStore((s) => s.phase);
  const keyboardLayout = useGameStore((s) => s.keyboardLayout);
  const selectArchetype = useGameStore((s) => s.selectArchetype);
  const startSession = useGameStore((s) => s.startSession);
  const toggleKeyboardLayout = useGameStore((s) => s.toggleKeyboardLayout);

  const [selectedId, setSelectedId] = useState<ArchetypeId>('erudit_barde');
  const [customName, setCustomName] = useState<string>(
    ARCHETYPES.erudit_barde.defaultCharacterName
  );
  const [nameTouched, setNameTouched] = useState(false);
  const [abilities, setAbilities] = useState<AbilityScores>({
    ...ARCHETYPES.erudit_barde.abilities
  });

  const activeArchetype = ARCHETYPES[selectedId];
  const expectedTotal = getAbilityTotal(activeArchetype.abilities);
  const currentTotal = getAbilityTotal(abilities);
  const remainingPool = expectedTotal - currentTotal;

  const previewCharacter = useMemo(() => {
    const base = createCharacterFromArchetype(selectedId, customName);
    if (remainingPool !== 0) {
      return base;
    }
    try {
      return adjustCharacterAbilities(base, abilities);
    } catch {
      return base;
    }
  }, [selectedId, customName, abilities, remainingPool]);

  if (phase !== 'archetype_select') {
    return null;
  }

  const handleSelectArchetype = (id: ArchetypeId) => {
    setSelectedId(id);
    setAbilities({ ...ARCHETYPES[id].abilities });
    if (!nameTouched) {
      setCustomName(ARCHETYPES[id].defaultCharacterName);
    }
  };

  const handleAdjustAbility = (abilityId: AbilityId, delta: -1 | 1) => {
    setAbilities((prev) => {
      const current = prev[abilityId];
      const nextScore = current + delta;
      if (nextScore < ABILITY_MIN || nextScore > ABILITY_MAX) {
        return prev;
      }
      if (delta === 1 && remainingPool <= 0) {
        return prev;
      }
      return {
        ...prev,
        [abilityId]: nextScore
      };
    });
  };

  const handleResetAbilities = () => {
    setAbilities({ ...activeArchetype.abilities });
  };

  const handleEmbark = () => {
    if (remainingPool !== 0) return;
    const finalName = customName.trim() || activeArchetype.defaultCharacterName;
    selectArchetype(selectedId, finalName, abilities);
    startSession();
  };

  return (
    <div style={backdropStyle} data-testid="archetype-selector">
      <div style={cardContainerStyle}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: '16px',
            flexWrap: 'wrap',
            borderBottom: '1px solid rgba(201, 169, 110, 0.25)',
            paddingBottom: '14px',
            marginBottom: '18px'
          }}
        >
          <div>
            <div
              style={{
                fontSize: '12px',
                letterSpacing: '0.16em',
                textTransform: 'uppercase',
                color: '#c9a96e',
                marginBottom: '4px'
              }}
            >
              Finistère · XIVe siècle · Baie de Douarnenez
            </div>
            <h1 style={{ margin: 0, fontSize: '28px', color: '#f3e5c8', fontWeight: 700 }}>
              Penn-ar-Bed : Chroniques des Brumes
            </h1>
            <p style={{ margin: '6px 0 0', color: '#9fb0b8', fontSize: '14px' }}>
              Choisissez votre origine, forgez vos aptitudes et embarquez vers le havre de Porzh-Gwenn.
            </p>
          </div>

          <button
            type="button"
            onClick={toggleKeyboardLayout}
            data-testid="archetype-layout-toggle"
            style={{
              background: '#1c2a33',
              color: '#e5d4b3',
              border: '1px solid rgba(201, 169, 110, 0.45)',
              borderRadius: '6px',
              padding: '8px 14px',
              fontSize: '13px',
              cursor: 'pointer',
              fontFamily: 'inherit'
            }}
          >
            Clavier : <strong>{keyboardLayout.toUpperCase()}</strong>
          </button>
        </div>

        {/* 3 Breton Archetype Cards */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
            gap: '14px',
            marginBottom: '20px'
          }}
        >
          {ARCHETYPE_IDS.map((id) => {
            const arch = ARCHETYPES[id];
            const isSelected = id === selectedId;
            return (
              <button
                key={id}
                type="button"
                onClick={() => handleSelectArchetype(id)}
                data-testid={`archetype-card-${id}`}
                style={{
                  textAlign: 'left',
                  background: isSelected
                    ? 'linear-gradient(180deg, #22323d 0%, #18252d 100%)'
                    : '#162128',
                  border: isSelected
                    ? '2px solid #e5c687'
                    : '1px solid rgba(130, 152, 164, 0.35)',
                  borderRadius: '8px',
                  padding: '15px 16px',
                  color: '#ece4d6',
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                  boxShadow: isSelected ? '0 0 18px rgba(229, 198, 135, 0.16)' : 'none',
                  transition: 'border-color 0.15s ease, background 0.15s ease'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ fontSize: '17px', fontWeight: 700, color: '#e5c687' }}>
                    {arch.name}
                  </div>
                  {isSelected && (
                    <span
                      style={{
                        fontSize: '11px',
                        padding: '2px 7px',
                        borderRadius: '4px',
                        background: 'rgba(229, 198, 135, 0.18)',
                        color: '#f2dcab',
                        border: '1px solid rgba(229, 198, 135, 0.5)'
                      }}
                    >
                      Sélectionné
                    </span>
                  )}
                </div>
                <div style={{ fontSize: '12px', color: '#8ab4c4', margin: '4px 0 9px' }}>
                  {arch.subtitle}
                </div>
                <p style={{ fontSize: '13px', lineHeight: 1.45, margin: '0 0 10px', color: '#cad4d8' }}>
                  {arch.description}
                </p>
                <div style={{ fontSize: '12px', color: '#b8c6cd' }}>
                  <strong>Maîtrises :</strong>{' '}
                  {arch.proficiencies.map((s) => SKILL_LABELS[s]).join(', ')}
                </div>
              </button>
            );
          })}
        </div>

        {/* Customization & Detailed Inspection */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
            gap: '18px',
            background: 'rgba(13, 21, 27, 0.72)',
            border: '1px solid rgba(150, 165, 175, 0.25)',
            borderRadius: '8px',
            padding: '18px'
          }}
        >
          {/* Left: Name & Point-Swap Abilities */}
          <div>
            <label
              htmlFor="traveler-name-input"
              style={{
                display: 'block',
                fontSize: '12px',
                textTransform: 'uppercase',
                letterSpacing: '0.08em',
                color: '#c9a96e',
                marginBottom: '6px'
              }}
            >
              Nom du voyageur
            </label>
            <input
              id="traveler-name-input"
              type="text"
              value={customName}
              maxLength={40}
              onChange={(e) => {
                setNameTouched(true);
                setCustomName(e.target.value);
              }}
              placeholder={activeArchetype.defaultCharacterName}
              style={{
                width: '100%',
                boxSizing: 'border-box',
                background: '#0d1419',
                border: '1px solid rgba(201, 169, 110, 0.45)',
                borderRadius: '6px',
                padding: '9px 12px',
                color: '#f2eadb',
                fontSize: '15px',
                fontFamily: 'inherit',
                marginBottom: '16px'
              }}
            />

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: '10px',
                gap: '8px'
              }}
            >
              <div>
                <div
                  style={{
                    fontSize: '12px',
                    textTransform: 'uppercase',
                    letterSpacing: '0.08em',
                    color: '#c9a96e'
                  }}
                >
                  Caractéristiques ({ABILITY_MIN}–{ABILITY_MAX})
                </div>
                <div style={{ fontSize: '12px', color: '#9fb0b8', marginTop: '2px' }}>
                  Échangez des points tout en conservant la somme totale ({expectedTotal}).
                </div>
              </div>
              <button
                type="button"
                onClick={handleResetAbilities}
                style={{
                  background: '#1c2a33',
                  color: '#c9d5db',
                  border: '1px solid rgba(150, 168, 178, 0.35)',
                  borderRadius: '5px',
                  padding: '5px 10px',
                  fontSize: '12px',
                  cursor: 'pointer',
                  fontFamily: 'inherit'
                }}
              >
                Réinitialiser
              </button>
            </div>

            {remainingPool > 0 && (
              <div
                style={{
                  marginBottom: '10px',
                  padding: '7px 10px',
                  borderRadius: '6px',
                  background: 'rgba(229, 169, 76, 0.16)',
                  border: '1px solid rgba(229, 169, 76, 0.55)',
                  color: '#f6d28b',
                  fontSize: '13px'
                }}
              >
                Points disponibles à répartir : <strong>{remainingPool}</strong> (Total actuel :{' '}
                {currentTotal} / {expectedTotal})
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px' }}>
              {ABILITY_IDS.map((abId) => {
                const score = abilities[abId];
                const mod = getAbilityModifier(score);
                const canDec = score > ABILITY_MIN;
                const canInc = score < ABILITY_MAX && remainingPool > 0;
                return (
                  <div
                    key={abId}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      background: '#141f26',
                      border: '1px solid rgba(130, 152, 164, 0.25)',
                      borderRadius: '6px',
                      padding: '8px 10px'
                    }}
                  >
                    <div>
                      <div style={{ fontSize: '13px', fontWeight: 700, color: '#e5d4b3' }}>
                        {abId}{' '}
                        <span style={{ fontWeight: 400, color: '#9fb0b8', fontSize: '12px' }}>
                          {ABILITY_LABELS[abId]}
                        </span>
                      </div>
                      <div style={{ fontSize: '12px', color: '#8ab4c4' }}>
                        Mod. {formatSigned(mod)}
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <button
                        type="button"
                        aria-label={`Diminuer ${ABILITY_LABELS[abId]}`}
                        disabled={!canDec}
                        onClick={() => handleAdjustAbility(abId, -1)}
                        style={{
                          width: '26px',
                          height: '26px',
                          borderRadius: '4px',
                          border: '1px solid rgba(201, 169, 110, 0.4)',
                          background: canDec ? '#1e2c35' : '#11191f',
                          color: canDec ? '#f2e4c9' : '#55656e',
                          cursor: canDec ? 'pointer' : 'not-allowed',
                          fontWeight: 700
                        }}
                      >
                        -
                      </button>
                      <span
                        data-testid={`ability-score-${abId}`}
                        style={{
                          minWidth: '22px',
                          textAlign: 'center',
                          fontWeight: 700,
                          fontSize: '15px',
                          color: '#f5e7cb'
                        }}
                      >
                        {score}
                      </span>
                      <button
                        type="button"
                        aria-label={`Augmenter ${ABILITY_LABELS[abId]}`}
                        disabled={!canInc}
                        onClick={() => handleAdjustAbility(abId, 1)}
                        style={{
                          width: '26px',
                          height: '26px',
                          borderRadius: '4px',
                          border: '1px solid rgba(201, 169, 110, 0.4)',
                          background: canInc ? '#1e2c35' : '#11191f',
                          color: canInc ? '#f2e4c9' : '#55656e',
                          cursor: canInc ? 'pointer' : 'not-allowed',
                          fontWeight: 700
                        }}
                      >
                        +
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right: Proficiencies, Gear, Reputation, Spells */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              <div
                style={{
                  flex: '1 1 130px',
                  background: '#141f26',
                  border: '1px solid rgba(130, 152, 164, 0.25)',
                  borderRadius: '6px',
                  padding: '9px 12px'
                }}
              >
                <div style={{ fontSize: '11px', color: '#9fb0b8', textTransform: 'uppercase' }}>
                  Endurance max
                </div>
                <div style={{ fontSize: '17px', fontWeight: 700, color: '#58b982' }}>
                  {previewCharacter.maxStamina}
                </div>
              </div>
              <div
                style={{
                  flex: '1 1 130px',
                  background: '#141f26',
                  border: '1px solid rgba(130, 152, 164, 0.25)',
                  borderRadius: '6px',
                  padding: '9px 12px'
                }}
              >
                <div style={{ fontSize: '11px', color: '#9fb0b8', textTransform: 'uppercase' }}>
                  Charge max
                </div>
                <div style={{ fontSize: '17px', fontWeight: 700, color: '#e5c687' }}>
                  {previewCharacter.maxCarryWeightKg} kg
                </div>
              </div>
            </div>

            <div>
              <div
                style={{
                  fontSize: '12px',
                  textTransform: 'uppercase',
                  letterSpacing: '0.08em',
                  color: '#c9a96e',
                  marginBottom: '6px'
                }}
              >
                Compétences maîtrisées (+2)
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                {activeArchetype.proficiencies.map((skillId) => (
                  <span
                    key={skillId}
                    style={{
                      fontSize: '12px',
                      padding: '4px 9px',
                      borderRadius: '4px',
                      background: '#1a2831',
                      border: '1px solid rgba(201, 169, 110, 0.35)',
                      color: '#ece4d6'
                    }}
                  >
                    {SKILL_LABELS[skillId]} ({formatSigned(getSkillBonus(previewCharacter, skillId))})
                  </span>
                ))}
              </div>
            </div>

            <div>
              <div
                style={{
                  fontSize: '12px',
                  textTransform: 'uppercase',
                  letterSpacing: '0.08em',
                  color: '#c9a96e',
                  marginBottom: '6px'
                }}
              >
                Besace de départ
              </div>
              <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '13px', color: '#cbd6dc', lineHeight: 1.5 }}>
                {activeArchetype.startingGear.map((item) => {
                  const def = ITEM_CATALOG[item.itemId];
                  return (
                    <li key={item.itemId}>
                      {def.name} ×{item.quantity}{' '}
                      <span style={{ color: '#8da1ab', fontSize: '12px' }}>
                        ({(def.weightKg * item.quantity).toFixed(2)} kg)
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
              <div>
                <div
                  style={{
                    fontSize: '12px',
                    textTransform: 'uppercase',
                    letterSpacing: '0.08em',
                    color: '#c9a96e',
                    marginBottom: '4px'
                  }}
                >
                  Renommée initiale
                </div>
                <div style={{ fontSize: '12px', color: '#b7c7cf' }}>
                  {Object.entries(activeArchetype.startingReputation).map(([fId, val]) => (
                    <span key={fId} style={{ marginRight: '10px' }}>
                      {FACTION_LABELS[fId as FactionId]} :{' '}
                      <strong style={{ color: (val ?? 0) >= 0 ? '#58b982' : '#d96b6b' }}>
                        {formatSigned(val ?? 0)}
                      </strong>
                    </span>
                  ))}
                </div>
              </div>

              <div>
                <div
                  style={{
                    fontSize: '12px',
                    textTransform: 'uppercase',
                    letterSpacing: '0.08em',
                    color: '#7ec4cf',
                    marginBottom: '4px'
                  }}
                >
                  Sorts utilitaires
                </div>
                <div style={{ fontSize: '12px', color: '#b7c7cf' }}>
                  {activeArchetype.knownSpells.map((sId) => SPELLS[sId].name).join(' · ')}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Embark Footer */}
        <div
          style={{
            marginTop: '20px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '12px'
          }}
        >
          <div style={{ fontSize: '12px', color: '#9fb0b8' }}>
            Astuce : Aucun chronomètre fatal — explorez à votre rythme par la parole, le troc ou la discrétion.
          </div>
          <button
            type="button"
            disabled={remainingPool !== 0}
            onClick={handleEmbark}
            data-testid="embark-button"
            style={{
              background:
                remainingPool === 0
                  ? 'linear-gradient(180deg, #cfa968 0%, #a47e3f 100%)'
                  : '#273238',
              color: remainingPool === 0 ? '#111619' : '#7b8c94',
              border: '1px solid rgba(242, 220, 171, 0.65)',
              borderRadius: '7px',
              padding: '12px 24px',
              fontSize: '15px',
              fontWeight: 700,
              fontFamily: 'inherit',
              cursor: remainingPool === 0 ? 'pointer' : 'not-allowed',
              boxShadow: remainingPool === 0 ? '0 8px 22px rgba(201, 169, 110, 0.25)' : 'none'
            }}
          >
            Embarquer vers Porzh-Gwenn
          </button>
        </div>
      </div>
    </div>
  );
}
