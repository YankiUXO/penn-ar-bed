import type { CSSProperties } from 'react';
import { POI_COORDS, POI_IDS, QUEST_IDS, type PoiId } from '@penn-ar-bed/shared';
import { useGameStore } from '../state/gameStore';

const POI_META: Record<PoiId, { name: string; hint: string }> = {
  dock: { name: 'Quai de Porzh-Gwenn', hint: 'Barque de Yannig & havre' },
  chapel: { name: 'Chapelle Saint-Tugen', hint: 'Stèle runique & Katell' },
  cove: { name: 'Crique des Contrebandiers', hint: 'Grève abritée & coffre' },
  isle: { name: "Îlot de la Cloche", hint: 'Sanctuaire englouti au large' }
};

const NPC_NAMES: Record<string, string> = {
  yannig_ar_bleiz: 'Yannig ar Bleiz',
  katell_ar_gwern: 'Katell ar Gwern',
  system: 'Chronique côtière',
  player: 'Voyageur'
};

function mapWorldX(x: number): number {
  return 180 + (x / 95) * 150;
}

function mapWorldZ(z: number): number {
  return 28 + ((z + 75) / 240) * 304;
}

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
  maxWidth: '1020px',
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

export function JournalPanel() {
  const openPanel = useGameStore((s) => s.openPanel);
  const quests = useGameStore((s) => s.quests);
  const rumors = useGameStore((s) => s.rumors);
  const worldState = useGameStore((s) => s.worldState);
  const playerPos = useGameStore((s) => s.playerPos);
  const boatState = useGameStore((s) => s.boatState);
  const setOpenPanel = useGameStore((s) => s.setOpenPanel);

  if (openPanel !== 'journal') {
    return null;
  }

  const px = mapWorldX(playerPos[0]);
  const pz = mapWorldZ(playerPos[2]);
  const bx = mapWorldX(boatState.position[0]);
  const bz = mapWorldZ(boatState.position[2]);
  const boatDeg = (boatState.yaw * 180) / Math.PI;

  return (
    <div
      style={modalBackdrop}
      data-testid="journal-panel"
      onClick={(e) => {
        if (e.target === e.currentTarget) setOpenPanel('none');
      }}
    >
      <div style={modalCard}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
            marginBottom: '18px'
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: '24px', color: '#f3e5c8' }}>
              Journal de Bord & Carte Côtière
            </h2>
            <div style={{ fontSize: '13px', color: '#8ab4c4', marginTop: '3px' }}>
              Porzh-Gwenn · Baie de Douarnenez · Jour {worldState.dayCount}
            </div>
          </div>

          <button
            type="button"
            data-testid="journal-close-btn"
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
            Fermer [Esc / J]
          </button>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))',
            gap: '22px'
          }}
        >
          {/* Left: Quests + World Progress + Rumors */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
            <div>
              <div style={sectionTitle}>Quêtes & Pistes</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '9px' }}>
                {QUEST_IDS.map((qId) => {
                  const q = quests[qId];
                  return (
                    <div
                      key={qId}
                      style={{
                        background: '#121c22',
                        border: q.completed
                          ? '1px solid rgba(88, 185, 130, 0.5)'
                          : '1px solid rgba(201, 169, 110, 0.25)',
                        borderRadius: '7px',
                        padding: '10px 12px'
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: '8px'
                        }}
                      >
                        <span style={{ fontSize: '14px', fontWeight: 700, color: '#f3e5c8' }}>
                          {q.title}
                        </span>
                        <span
                          style={{
                            fontSize: '11px',
                            padding: '2px 8px',
                            borderRadius: '4px',
                            background: q.completed
                              ? 'rgba(88, 185, 130, 0.18)'
                              : 'rgba(201, 169, 110, 0.14)',
                            color: q.completed ? '#7ce2a7' : '#e5c687',
                            border: `1px solid ${q.completed ? 'rgba(88,185,130,0.45)' : 'rgba(201,169,110,0.35)'}`
                          }}
                        >
                          {q.completed ? 'Accomplie' : q.stage}
                        </span>
                      </div>
                      <p style={{ margin: '6px 0 0', fontSize: '12px', color: '#bdcad0', lineHeight: 1.45 }}>
                        {q.description}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>

            <div>
              <div style={sectionTitle}>Rumeurs & Notes ({rumors.length})</div>
              {rumors.length === 0 ? (
                <div
                  style={{
                    background: '#121c22',
                    border: '1px solid rgba(130, 152, 164, 0.2)',
                    borderRadius: '6px',
                    padding: '10px 12px',
                    fontSize: '12px',
                    color: '#93a5af'
                  }}
                >
                  Aucune rumeur consignée pour l'instant. Interrogez Yannig au quai ou Katell près de la chapelle.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {rumors.map((rumor) => (
                    <div
                      key={rumor.id}
                      style={{
                        background: '#121c22',
                        border: '1px solid rgba(126, 196, 207, 0.28)',
                        borderRadius: '6px',
                        padding: '9px 12px'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                        <strong style={{ fontSize: '13px', color: '#e5c687' }}>{rumor.title}</strong>
                        <span style={{ fontSize: '11px', color: '#7ec4cf' }}>
                          {NPC_NAMES[rumor.sourceNpcId] ?? rumor.sourceNpcId}
                        </span>
                      </div>
                      <div style={{ fontSize: '12px', color: '#cbd6dc', marginTop: '4px', lineHeight: 1.45 }}>
                        {rumor.text}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right: Annotated SVG Coastal Map */}
          <div>
            <div style={sectionTitle}>Carte annotée de Porzh-Gwenn</div>
            <div
              style={{
                background: '#0d151b',
                border: '1px solid rgba(201, 169, 110, 0.42)',
                borderRadius: '8px',
                padding: '12px'
              }}
            >
              <svg
                viewBox="0 0 360 360"
                width="100%"
                style={{ display: 'block', borderRadius: '6px', background: '#11222d' }}
                aria-label="Carte côtière de Porzh-Gwenn"
              >
                <defs>
                  <radialGradient id="isleGlow" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stopColor="#2b4238" />
                    <stop offset="100%" stopColor="#11222d" />
                  </radialGradient>
                </defs>

                {/* Subtle grid lines */}
                <g stroke="rgba(201,169,110,0.08)" strokeWidth="1">
                  <line x1="0" y1="90" x2="360" y2="90" />
                  <line x1="0" y1="180" x2="360" y2="180" />
                  <line x1="0" y1="270" x2="360" y2="270" />
                  <line x1="90" y1="0" x2="90" y2="360" />
                  <line x1="180" y1="0" x2="180" y2="360" />
                  <line x1="270" y1="0" x2="270" y2="360" />
                </g>

                {/* Moorland & Coastal Cliffs */}
                <path
                  d="M 0,0 L 360,0 L 360,136 C 325,134 300,100 278,100 C 254,100 245,126 218,128 C 198,129 194,120 180,120 C 162,120 156,134 128,136 C 85,138 42,148 0,140 Z"
                  fill="#233229"
                  stroke="#c9a96e"
                  strokeOpacity="0.45"
                  strokeWidth="1.5"
                />

                {/* Quay stone pier */}
                <rect x="174" y="116" width="12" height="26" rx="2" fill="#6b6458" stroke="#c9a96e" strokeWidth="1" />

                {/* Offshore Isle of the Bell */}
                <ellipse
                  cx={mapWorldX(POI_COORDS.isle.x)}
                  cy={mapWorldZ(POI_COORDS.isle.z)}
                  rx="24"
                  ry="20"
                  fill="#28392e"
                  stroke="#c9a96e"
                  strokeOpacity="0.5"
                  strokeWidth="1.4"
                />

                {/* Sea navigation dashed track */}
                <path
                  d={`M ${mapWorldX(POI_COORDS.dock.x)},${mapWorldZ(POI_COORDS.dock.z) + 18} Q 155,215 ${mapWorldX(POI_COORDS.isle.x) + 14},${mapWorldZ(POI_COORDS.isle.z) - 8}`}
                  fill="none"
                  stroke="#7ec4cf"
                  strokeOpacity="0.45"
                  strokeWidth="1.5"
                  strokeDasharray="4 4"
                />

                {/* Compass Rose */}
                <g transform="translate(322, 40)">
                  <circle cx="0" cy="0" r="18" fill="rgba(12,19,24,0.72)" stroke="#c9a96e" strokeOpacity="0.5" />
                  <polygon points="0,-13 4,-2 -4,-2" fill="#e5c687" />
                  <polygon points="0,13 4,2 -4,2" fill="#6b7e88" />
                  <text x="0" y="-19" textAnchor="middle" fill="#e5c687" fontSize="9" fontWeight="bold">
                    N
                  </text>
                </g>

                {/* POIs */}
                {POI_IDS.map((poiId) => {
                  const pt = POI_COORDS[poiId];
                  const sx = mapWorldX(pt.x);
                  const sy = mapWorldZ(pt.z);
                  const discovered = worldState.discoveredPois.includes(poiId);
                  return (
                    <g key={poiId} transform={`translate(${sx}, ${sy})`}>
                      <circle
                        cx="0"
                        cy="0"
                        r={discovered ? 6 : 5}
                        fill={discovered ? '#e5c687' : '#243540'}
                        stroke={discovered ? '#0f171d' : '#c9a96e'}
                        strokeDasharray={discovered ? undefined : '2 2'}
                        strokeWidth="1.5"
                      />
                      <text
                        x="0"
                        y="-10"
                        textAnchor="middle"
                        fill={discovered ? '#f5e7cb' : '#9fb0b8'}
                        fontSize="10"
                        fontWeight={discovered ? 'bold' : 'normal'}
                      >
                        {discovered ? POI_META[poiId].name : `${POI_META[poiId].name} (?)`}
                      </text>
                    </g>
                  );
                })}

                {/* Boat marker */}
                <g transform={`translate(${bx}, ${bz}) rotate(${180 - boatDeg})`}>
                  <polygon
                    points="0,-9 5,6 0,3 -5,6"
                    fill={worldState.flags.boatUnlocked ? '#7ec4cf' : '#c9a96e'}
                    stroke="#0c1318"
                    strokeWidth="1.2"
                  />
                </g>

                {/* Player marker */}
                <g transform={`translate(${px}, ${pz})`}>
                  <circle cx="0" cy="0" r="8" fill="#58b982" fillOpacity="0.28" />
                  <circle cx="0" cy="0" r="4.5" fill="#58b982" stroke="#ffffff" strokeWidth="1.4" />
                </g>
              </svg>

              {/* Map Legend */}
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '12px',
                  marginTop: '10px',
                  fontSize: '12px',
                  color: '#bdcad0'
                }}
              >
                <span>
                  <span style={{ color: '#58b982' }}>●</span> Votre position
                </span>
                <span>
                  <span style={{ color: '#7ec4cf' }}>▲</span> Barque (
                  {worldState.flags.boatUnlocked ? 'Débloquée' : 'Amarrée'})
                </span>
                <span>
                  <span style={{ color: '#e5c687' }}>●</span> Lieu découvert ({worldState.discoveredPois.length}/4)
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
