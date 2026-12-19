import { useEffect, useState } from 'react';
import { SKILL_LABELS } from '@penn-ar-bed/shared';
import { eventBus, type DiceRollDisplay } from '../state/eventBus';

function formatSigned(value: number): string {
  return value >= 0 ? `+${value}` : `${value}`;
}

export function DiceOverlay() {
  const [activeRoll, setActiveRoll] = useState<DiceRollDisplay | null>(null);
  const [settled, setSettled] = useState(false);
  const [faceValue, setFaceValue] = useState(20);

  useEffect(() => {
    let settleTimer: number | undefined;
    let dismissTimer: number | undefined;
    let spinInterval: number | undefined;

    const clearTimers = () => {
      if (settleTimer !== undefined) window.clearTimeout(settleTimer);
      if (dismissTimer !== undefined) window.clearTimeout(dismissTimer);
      if (spinInterval !== undefined) window.clearInterval(spinInterval);
    };

    const unsubscribe = eventBus.on('onRollComplete', (roll) => {
      clearTimers();
      setActiveRoll(roll);
      setSettled(false);
      setFaceValue(Math.floor(Math.random() * 20) + 1);

      spinInterval = window.setInterval(() => {
        setFaceValue(Math.floor(Math.random() * 20) + 1);
      }, 60);

      settleTimer = window.setTimeout(() => {
        if (spinInterval !== undefined) window.clearInterval(spinInterval);
        setFaceValue(roll.natural);
        setSettled(true);
      }, 650);

      dismissTimer = window.setTimeout(() => {
        clearTimers();
        setActiveRoll(null);
      }, 4000);
    });

    return () => {
      clearTimers();
      unsubscribe();
    };
  }, []);

  if (!activeRoll) {
    return null;
  }

  const outcomeLabel = activeRoll.isCriticalSuccess
    ? 'RÉUSSITE CRITIQUE !'
    : activeRoll.isCriticalFailure
      ? 'ÉCHEC CRITIQUE !'
      : activeRoll.success
        ? 'SUCCÈS'
        : 'ÉCHEC';

  const accentColor = activeRoll.isCriticalSuccess
    ? '#f0cf85'
    : activeRoll.isCriticalFailure
      ? '#e26a6a'
      : activeRoll.success
        ? '#58b982'
        : '#d96b6b';

  return (
    <div
      data-testid="dice-overlay"
      onClick={() => setActiveRoll(null)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          setActiveRoll(null);
        }
      }}
      style={{
        position: 'absolute',
        top: '132px',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 45,
        pointerEvents: 'auto',
        cursor: 'pointer',
        minWidth: '300px',
        maxWidth: '400px',
        background: 'linear-gradient(180deg, rgba(19, 29, 36, 0.96), rgba(11, 17, 22, 0.96))',
        border: `2px solid ${settled ? accentColor : '#c9a96e'}`,
        borderRadius: '10px',
        padding: '16px 20px',
        boxShadow: '0 18px 46px rgba(0, 0, 0, 0.75)',
        textAlign: 'center',
        color: '#ece4d6'
      }}
    >
      <style>{`
        @keyframes penD20Spin {
          0% { transform: rotate(0deg) scale(0.92); }
          50% { transform: rotate(180deg) scale(1.06); }
          100% { transform: rotate(360deg) scale(0.95); }
        }
      `}</style>

      <div style={{ fontSize: '12px', color: '#c9a96e', textTransform: 'uppercase', letterSpacing: '0.1em' }}>
        {activeRoll.label ?? 'Jet de compétence'}
      </div>
      <div style={{ fontSize: '16px', fontWeight: 700, color: '#f3e5c8', marginTop: '3px' }}>
        {SKILL_LABELS[activeRoll.skill]} · DD {activeRoll.dc}
      </div>

      {activeRoll.mode !== 'normal' && (
        <div
          style={{
            display: 'inline-block',
            marginTop: '6px',
            padding: '2px 8px',
            borderRadius: '4px',
            fontSize: '11px',
            background:
              activeRoll.mode === 'advantage'
                ? 'rgba(88, 185, 130, 0.2)'
                : 'rgba(217, 107, 107, 0.2)',
            color: activeRoll.mode === 'advantage' ? '#7ce2a7' : '#eb8d8d',
            border: `1px solid ${activeRoll.mode === 'advantage' ? '#58b982' : '#d96b6b'}`
          }}
        >
          {activeRoll.mode === 'advantage' ? 'Avantage (2d20↑)' : 'Désavantage (2d20↓)'}
        </div>
      )}

      {/* Animated d20 badge */}
      <div style={{ display: 'flex', justifyContent: 'center', margin: '14px 0 10px' }}>
        <div
          style={{
            width: '74px',
            height: '74px',
            borderRadius: '14px',
            background: 'radial-gradient(circle at 35% 30%, #2a3c48, #141f27)',
            border: `2px solid ${settled ? accentColor : '#e5c687'}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '30px',
            fontWeight: 700,
            color: settled ? accentColor : '#f5e7cb',
            boxShadow: settled ? `0 0 20px ${accentColor}44` : '0 0 12px rgba(229, 198, 135, 0.25)',
            animation: settled ? 'none' : 'penD20Spin 0.45s linear infinite'
          }}
        >
          {faceValue}
        </div>
      </div>

      {activeRoll.rolls.length > 1 && settled && (
        <div style={{ display: 'flex', justifyContent: 'center', gap: '8px', marginBottom: '8px' }}>
          {activeRoll.rolls.map((die, idx) => {
            const isChosen = die === activeRoll.natural;
            return (
              <span
                key={`${idx}-${die}`}
                style={{
                  fontSize: '12px',
                  padding: '2px 8px',
                  borderRadius: '4px',
                  background: isChosen ? 'rgba(229, 198, 135, 0.2)' : 'rgba(255,255,255,0.05)',
                  border: isChosen ? '1px solid #e5c687' : '1px solid rgba(150,165,175,0.25)',
                  color: isChosen ? '#f3e5c8' : '#8fa1ab'
                }}
              >
                d20 : {die}
              </span>
            );
          })}
        </div>
      )}

      {settled ? (
        <>
          <div style={{ fontSize: '14px', color: '#cbd6dc' }}>
            Naturel <strong>{activeRoll.natural}</strong> {formatSigned(activeRoll.bonus)} ={' '}
            <strong style={{ fontSize: '17px', color: '#f5e7cb' }}>{activeRoll.total}</strong>{' '}
            <span style={{ color: '#9fb0b8' }}>(DD {activeRoll.dc})</span>
          </div>
          <div
            data-testid="dice-outcome"
            style={{
              marginTop: '8px',
              fontSize: '16px',
              fontWeight: 700,
              letterSpacing: '0.06em',
              color: accentColor
            }}
          >
            {outcomeLabel}
          </div>
        </>
      ) : (
        <div style={{ fontSize: '13px', color: '#a8bac2' }}>Lancer en cours...</div>
      )}

      <div style={{ fontSize: '11px', color: '#7c8f99', marginTop: '8px' }}>
        Cliquer pour fermer
      </div>
    </div>
  );
}
