import type { CSSProperties } from 'react';
import type { AssetPreloadProgress } from '../engine/assets/AssetManager';

interface LoadingScreenProps {
  progress: AssetPreloadProgress;
  onRetry: () => void;
  onContinue: () => void;
}

const overlayStyle: CSSProperties = {
  position: 'fixed',
  inset: 0,
  zIndex: 50,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '24px',
  background:
    'radial-gradient(circle at 50% 25%, rgba(22, 38, 46, 0.96) 0%, rgba(10, 17, 22, 0.99) 70%, #070c10 100%)',
  backdropFilter: 'blur(8px)',
  color: '#ece4d6'
};

const cardStyle: CSSProperties = {
  width: '100%',
  maxWidth: '580px',
  background: 'linear-gradient(180deg, rgba(21, 32, 40, 0.96) 0%, rgba(13, 21, 27, 0.98) 100%)',
  border: '1px solid rgba(201, 169, 110, 0.48)',
  borderRadius: '10px',
  padding: '28px 30px',
  boxShadow: '0 24px 64px rgba(0, 0, 0, 0.78)'
};

export function LoadingScreen({ progress, onRetry, onContinue }: LoadingScreenProps) {
  const clampedPct = Math.max(0, Math.min(100, Math.round(progress.progress * 100)));
  const hasErrors = progress.ready && progress.errors.length > 0;

  return (
    <div style={overlayStyle} data-testid="loading-screen" role="status" aria-live="polite">
      <div style={cardStyle}>
        <div
          style={{
            fontSize: '11px',
            letterSpacing: '0.18em',
            textTransform: 'uppercase',
            color: '#c9a96e',
            marginBottom: '6px'
          }}
        >
          Finistère · XIVe siècle · Havre de Porzh-Gwenn
        </div>

        <h1
          style={{
            margin: 0,
            fontSize: '26px',
            fontWeight: 700,
            color: '#f3e5c8',
            lineHeight: 1.25
          }}
        >
          Penn-ar-Bed : Chroniques des Brumes
        </h1>

        <p style={{ margin: '8px 0 22px', fontSize: '13.5px', color: '#9fb0b8', lineHeight: 1.5 }}>
          Préparation des modèles photogrammétriques, textures PBR 2K et houle d&apos;Iroise...
        </p>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'baseline',
            marginBottom: '8px',
            fontSize: '13px'
          }}
        >
          <span style={{ color: '#d7cab0', fontWeight: 600 }}>
            {progress.loaded} / {progress.total} ressources
          </span>
          <span style={{ color: '#e5c687', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
            {clampedPct}%
          </span>
        </div>

        <div
          role="progressbar"
          aria-label="Progression du chargement des ressources 3D"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={clampedPct}
          style={{
            width: '100%',
            height: '10px',
            borderRadius: '999px',
            background: '#0b1217',
            border: '1px solid rgba(150, 168, 178, 0.28)',
            overflow: 'hidden',
            marginBottom: '12px'
          }}
        >
          <div
            style={{
              width: `${clampedPct}%`,
              height: '100%',
              borderRadius: '999px',
              background: hasErrors
                ? 'linear-gradient(90deg, #b87a3d 0%, #d99b52 100%)'
                : 'linear-gradient(90deg, #4b8c87 0%, #c9a96e 100%)',
              transition: 'width 0.16s ease-out'
            }}
          />
        </div>

        <div
          style={{
            fontSize: '12.5px',
            color: '#9bb0ba',
            minHeight: '18px',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis'
          }}
          title={progress.currentLabel}
        >
          {progress.currentLabel}
        </div>

        {hasErrors && (
          <div
            style={{
              marginTop: '18px',
              padding: '12px 14px',
              borderRadius: '7px',
              background: 'rgba(180, 92, 62, 0.15)',
              border: '1px solid rgba(217, 118, 86, 0.45)',
              color: '#f2cbbd',
              fontSize: '12.5px'
            }}
          >
            <div style={{ fontWeight: 700, marginBottom: '6px' }}>
              {progress.errors.length} ressource{progress.errors.length > 1 ? 's' : ''} n&apos;a pas pu être préchargée :
            </div>
            <ul style={{ margin: '0 0 12px', paddingLeft: '18px', maxHeight: '88px', overflowY: 'auto' }}>
              {progress.errors.slice(0, 4).map((err, idx) => (
                <li key={idx} style={{ marginBottom: '2px' }}>
                  {err}
                </li>
              ))}
              {progress.errors.length > 4 && (
                <li>...et {progress.errors.length - 4} autre(s).</li>
              )}
            </ul>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={onRetry}
                style={{
                  background: '#1c2a33',
                  color: '#e5d4b3',
                  border: '1px solid rgba(201, 169, 110, 0.5)',
                  borderRadius: '6px',
                  padding: '8px 14px',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  fontFamily: 'inherit'
                }}
              >
                Réessayer
              </button>
              <button
                type="button"
                data-testid="loading-continue-btn"
                onClick={onContinue}
                style={{
                  background: 'linear-gradient(180deg, #cfa968 0%, #a47e3f 100%)',
                  color: '#111619',
                  border: '1px solid rgba(242, 220, 171, 0.65)',
                  borderRadius: '6px',
                  padding: '8px 14px',
                  fontSize: '13px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  fontFamily: 'inherit'
                }}
              >
                Continuer malgré tout
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
