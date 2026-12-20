import { useEffect, useState, type CSSProperties } from 'react';
import {
  POI_COORDS,
  POI_IDS,
  SPELLS,
  getItemQuantity,
  type PoiId,
  type WeatherType
} from '@penn-ar-bed/shared';
import { CAMERA_YAW_EVENT, SPAWN_CAMERA_YAW } from '../engine/player/FPSController';
import { hasByokApiKey } from '../services/browserGemini';
import { useGameStore, type PointOfSail } from '../state/gameStore';

const WEATHER_LABELS: Record<WeatherType, string> = {
  clear: 'Clair',
  mist: 'Brume',
  drizzle: 'Crachin',
  squall: 'Grain'
};

const WEATHER_COLORS: Record<WeatherType, string> = {
  clear: '#8fd3a8',
  mist: '#a8c3ce',
  drizzle: '#7ec4cf',
  squall: '#e5a94c'
};

const POINT_OF_SAIL_LABELS: Record<PointOfSail, string> = {
  no_go: 'Bout au vent (Zone morte)',
  close_hauled: 'Près serré',
  beam_reach: 'Travers',
  broad_reach: 'Largue',
  running: 'Vent arrière'
};

const POI_SHORT_LABELS: Record<PoiId, string> = {
  dock: 'Quai',
  chapel: 'Chapelle',
  cove: 'Crique',
  isle: 'Îlot'
};

const CARDINALS: Array<{ label: string; deg: number }> = [
  { label: 'N', deg: 0 },
  { label: 'NE', deg: 45 },
  { label: 'E', deg: 90 },
  { label: 'SE', deg: 135 },
  { label: 'S', deg: 180 },
  { label: 'SO', deg: 225 },
  { label: 'O', deg: 270 },
  { label: 'NO', deg: 315 }
];

function formatTime(hours: number): string {
  const wrapped = ((hours % 24) + 24) % 24;
  const h = Math.floor(wrapped);
  const m = Math.floor((wrapped - h) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function getDayPhaseLabel(hours: number): string {
  if (hours >= 20 || hours < 6) return 'Nuit';
  if (hours < 8.5) return 'Aube';
  if (hours >= 17.5) return 'Crépuscule';
  return 'Jour';
}

function normalizeAnglePi(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function degLabel(rad: number): string {
  return `${Math.round((rad * 180) / Math.PI)}°`;
}

const panelGlass: CSSProperties = {
  background: 'rgba(12, 19, 24, 0.8)',
  border: '1px solid rgba(201, 169, 110, 0.34)',
  borderRadius: '7px',
  backdropFilter: 'blur(4px)',
  boxShadow: '0 8px 24px rgba(0, 0, 0, 0.45)'
};

const quickButtonStyle: CSSProperties = {
  background: 'rgba(25, 37, 45, 0.92)',
  color: '#e5d4b3',
  border: '1px solid rgba(201, 169, 110, 0.4)',
  borderRadius: '5px',
  padding: '4px 9px',
  fontSize: '11px',
  cursor: 'pointer',
  fontFamily: 'inherit'
};

export function HUD() {
  const phase = useGameStore((s) => s.phase);
  const character = useGameStore((s) => s.character);
  const worldState = useGameStore((s) => s.worldState);
  const playerPos = useGameStore((s) => s.playerPos);
  const boatState = useGameStore((s) => s.boatState);
  const lanternOn = useGameStore((s) => s.lanternOn);
  const lanternOilSeconds = useGameStore((s) => s.lanternOilSeconds);
  const activeSpells = useGameStore((s) => s.activeSpells);
  const stamina = useGameStore((s) => s.stamina);
  const maxStamina = useGameStore((s) => s.maxStamina);
  const hoveredTarget = useGameStore((s) => s.hoveredTarget);
  const notification = useGameStore((s) => s.notification);
  const openPanel = useGameStore((s) => s.openPanel);
  const keyboardLayout = useGameStore((s) => s.keyboardLayout);

  const setOpenPanel = useGameStore((s) => s.setOpenPanel);
  const advanceTime = useGameStore((s) => s.advanceTime);
  const toggleKeyboardLayout = useGameStore((s) => s.toggleKeyboardLayout);
  const castSpell = useGameStore((s) => s.castSpell);
  const toggleLantern = useGameStore((s) => s.toggleLantern);

  // Track camera yaw smoothly in sync with FPSController (pointer-lock, drag fallback & boat rotation)
  const [cameraYaw, setCameraYaw] = useState<number>(
    () => window.__pennArBedDebug?.yaw ?? SPAWN_CAMERA_YAW
  );

  useEffect(() => {
    const onCameraYaw = (e: Event) => {
      const nextYaw = (e as CustomEvent<number>).detail;
      if (typeof nextYaw === 'number' && Number.isFinite(nextYaw)) {
        setCameraYaw(nextYaw);
      }
    };

    window.addEventListener(CAMERA_YAW_EVENT, onCameraYaw);
    return () => window.removeEventListener(CAMERA_YAW_EVENT, onCameraYaw);
  }, []);

  if (phase !== 'playing') {
    return null;
  }

  // Convert FPSController yaw to clockwise heading from North (-Z = 0 rad)
  const headingRad = Math.atan2(-Math.sin(cameraYaw), -Math.cos(cameraYaw));
  const headingDeg = ((headingRad * 180) / Math.PI + 360) % 360;
  const compassHalfFovRad = Math.PI * 0.48;

  const oilFlasks = character ? getItemQuantity(character.inventory, 'huile_lanterne') : 0;
  const staminaPct = maxStamina > 0 ? Math.max(0, Math.min(100, (stamina / maxStamina) * 100)) : 0;
  const interactKeyLabel = keyboardLayout === 'azerty' ? 'E' : 'F';
  const isNight = worldState.timeOfDay >= 20 || worldState.timeOfDay < 6;

  return (
    <div
      data-testid="game-hud"
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        padding: '14px 16px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        zIndex: 10
      }}
    >
      {/* Top Row: Quick Actions | Compass | Time & Weather */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(200px, 1fr) minmax(260px, 420px) minmax(200px, 1fr)',
          alignItems: 'start',
          gap: '12px'
        }}
      >
        {/* Top-Left: Character badge + quick panel controls */}
        <div style={{ ...panelGlass, padding: '10px 12px', pointerEvents: 'auto', justifySelf: 'start' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ fontWeight: 700, color: '#e5c687', fontSize: '14px' }}>
              {character?.name ?? 'Voyageur'}
            </span>
            <span style={{ fontSize: '11px', color: '#8fa5b0' }}>Niv. {character?.level ?? 1}</span>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '8px' }}>
            <button
              type="button"
              data-testid="hud-btn-character"
              onClick={() => setOpenPanel(openPanel === 'character' ? 'none' : 'character')}
              style={quickButtonStyle}
            >
              [C] Fiche
            </button>
            <button
              type="button"
              data-testid="hud-btn-journal"
              onClick={() => setOpenPanel(openPanel === 'journal' ? 'none' : 'journal')}
              style={quickButtonStyle}
            >
              [J] Journal
            </button>
            <button
              type="button"
              data-testid="hud-btn-advance-time"
              onClick={() => advanceTime(2)}
              style={quickButtonStyle}
            >
              [T] +2h
            </button>
            <button
              type="button"
              data-testid="hud-btn-layout"
              onClick={toggleKeyboardLayout}
              style={quickButtonStyle}
            >
              [{keyboardLayout.toUpperCase()}]
            </button>
            <button
              type="button"
              data-testid="hud-btn-ai"
              onClick={() => setOpenPanel(openPanel === 'ai_settings' ? 'none' : 'ai_settings')}
              title="Configurer la clé API Gemini (BYOK)"
              style={{
                ...quickButtonStyle,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                borderColor: hasByokApiKey()
                  ? 'rgba(88, 185, 130, 0.65)'
                  : 'rgba(201, 169, 110, 0.4)'
              }}
            >
              <span
                style={{
                  width: '6px',
                  height: '6px',
                  borderRadius: '50%',
                  background: hasByokApiKey() ? '#58b982' : '#7b8e99'
                }}
              />
              [IA]
            </button>
          </div>
        </div>

        {/* Top-Center: Compass Bar */}
        <div
          style={{
            ...panelGlass,
            padding: '7px 12px 9px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '4px'
          }}
        >
          <div
            style={{
              position: 'relative',
              width: '100%',
              height: '26px',
              overflow: 'hidden',
              borderBottom: '1px solid rgba(201, 169, 110, 0.28)'
            }}
          >
            {/* Center lubber line */}
            <div
              style={{
                position: 'absolute',
                left: '50%',
                top: 0,
                bottom: 0,
                width: '2px',
                transform: 'translateX(-50%)',
                background: '#e5c687'
              }}
            />

            {/* Cardinal markers */}
            {CARDINALS.map((c) => {
              const rad = (c.deg * Math.PI) / 180;
              const rel = normalizeAnglePi(rad - headingRad);
              if (Math.abs(rel) > compassHalfFovRad) return null;
              const leftPct = 50 + (rel / compassHalfFovRad) * 46;
              return (
                <div
                  key={c.label}
                  style={{
                    position: 'absolute',
                    left: `${leftPct}%`,
                    top: '2px',
                    transform: 'translateX(-50%)',
                    fontSize: c.label.length === 1 ? '12px' : '10px',
                    fontWeight: c.label.length === 1 ? 700 : 500,
                    color: c.label === 'N' ? '#e5c687' : '#a9bac2'
                  }}
                >
                  {c.label}
                </div>
              );
            })}

            {/* POI markers */}
            {POI_IDS.map((poiId) => {
              const coords = POI_COORDS[poiId];
              const dx = coords.x - playerPos[0];
              const dz = coords.z - playerPos[2];
              const dist = Math.round(Math.hypot(dx, dz));
              const bearing = Math.atan2(dx, -dz);
              const rel = normalizeAnglePi(bearing - headingRad);
              if (Math.abs(rel) > compassHalfFovRad) return null;
              const leftPct = 50 + (rel / compassHalfFovRad) * 46;
              const discovered = worldState.discoveredPois.includes(poiId);
              return (
                <div
                  key={poiId}
                  style={{
                    position: 'absolute',
                    left: `${leftPct}%`,
                    bottom: '1px',
                    transform: 'translateX(-50%)',
                    fontSize: '10px',
                    color: discovered ? '#7ec4cf' : '#c9a96e',
                    whiteSpace: 'nowrap',
                    textShadow: '0 1px 3px rgba(0,0,0,0.9)'
                  }}
                >
                  ◆ {discovered ? POI_SHORT_LABELS[poiId] : '?'} ({dist}m)
                </div>
              );
            })}
          </div>
          <div style={{ fontSize: '11px', color: '#9fb0b8' }}>
            Cap {Math.round(headingDeg)}° · {worldState.discoveredPois.length}/4 lieux découverts
          </div>
        </div>

        {/* Top-Right: Time, Tide & Weather */}
        <div
          style={{
            ...panelGlass,
            padding: '10px 13px',
            textAlign: 'right',
            justifySelf: 'end',
            minWidth: '205px'
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '8px' }}>
            <span style={{ fontSize: '13px', fontWeight: 700, color: '#f3e5c8' }}>
              Jour {worldState.dayCount} · {formatTime(worldState.timeOfDay)}
            </span>
            <span
              style={{
                fontSize: '11px',
                padding: '2px 7px',
                borderRadius: '4px',
                background: isNight ? 'rgba(65, 92, 130, 0.35)' : 'rgba(201, 169, 110, 0.16)',
                color: isNight ? '#b4cff2' : '#e5c687',
                border: '1px solid rgba(201, 169, 110, 0.3)'
              }}
            >
              {getDayPhaseLabel(worldState.timeOfDay)}
            </span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px', fontSize: '12px' }}>
            <span style={{ color: '#9fb0b8' }}>
              Marée {worldState.tideHeight >= 0 ? '+' : ''}
              {worldState.tideHeight.toFixed(2)}m
            </span>
            <span
              data-testid="hud-weather-badge"
              style={{
                color: WEATHER_COLORS[worldState.weather],
                fontWeight: 700
              }}
            >
              • {WEATHER_LABELS[worldState.weather]}
            </span>
          </div>
        </div>
      </div>

      {/* Center Crosshair, Interaction Prompt & Toast Notification */}
      <div
        style={{
          position: 'absolute',
          top: '50%',
          left: '50%',
          transform: 'translate(-50%, -50%)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '10px'
        }}
      >
        <div
          style={{
            width: hoveredTarget ? '9px' : '6px',
            height: hoveredTarget ? '9px' : '6px',
            borderRadius: '50%',
            background: hoveredTarget ? '#f0cf85' : 'rgba(245, 236, 215, 0.85)',
            border: hoveredTarget ? '2px solid rgba(12, 19, 24, 0.9)' : 'none',
            boxShadow: '0 0 6px rgba(0, 0, 0, 0.85)',
            transition: 'all 0.12s ease'
          }}
        />
        {hoveredTarget && openPanel === 'none' && !boatState.isAtHelm && (
          <div
            data-testid="hud-interact-prompt"
            style={{
              background: 'rgba(12, 19, 24, 0.88)',
              border: '1px solid #c9a96e',
              borderRadius: '6px',
              padding: '5px 12px',
              fontSize: '13px',
              color: '#f5e7cb',
              boxShadow: '0 6px 16px rgba(0,0,0,0.6)'
            }}
          >
            <strong style={{ color: '#e5c687' }}>[{interactKeyLabel}]</strong> {hoveredTarget.label}
          </div>
        )}
      </div>

      {notification && (
        <div
          data-testid="hud-notification"
          style={{
            position: 'absolute',
            top: '88px',
            left: '50%',
            transform: 'translateX(-50%)',
            background: 'rgba(15, 24, 31, 0.92)',
            border: '1px solid #d4b170',
            borderRadius: '7px',
            padding: '8px 18px',
            color: '#f5e7cb',
            fontSize: '13px',
            boxShadow: '0 10px 26px rgba(0, 0, 0, 0.65)',
            maxWidth: '520px',
            textAlign: 'center'
          }}
        >
          {notification}
        </div>
      )}

      {/* Bottom Row: Survival + Spells | Controls Hint | Maritime Instruments */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-end',
          gap: '14px',
          flexWrap: 'wrap'
        }}
      >
        {/* Bottom-Left: Stamina, Lantern & Spells */}
        <div style={{ ...panelGlass, padding: '11px 14px', minWidth: '250px', pointerEvents: 'auto' }}>
          {/* Stamina */}
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '4px' }}>
            <span style={{ color: '#cbd6dc' }}>Endurance</span>
            <span style={{ color: staminaPct < 25 ? '#e5a94c' : '#8fd3a8', fontWeight: 700 }}>
              {Math.round(stamina)} / {maxStamina}
            </span>
          </div>
          <div
            style={{
              width: '100%',
              height: '7px',
              background: '#0b1115',
              borderRadius: '4px',
              overflow: 'hidden',
              border: '1px solid rgba(130, 152, 164, 0.25)',
              marginBottom: '10px'
            }}
          >
            <div
              style={{
                width: `${staminaPct}%`,
                height: '100%',
                background:
                  staminaPct < 25
                    ? 'linear-gradient(90deg, #c97b3e, #e5a94c)'
                    : 'linear-gradient(90deg, #3f8f66, #58b982)',
                transition: 'width 0.1s linear'
              }}
            />
          </div>

          {/* Lantern */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontSize: '12px',
              marginBottom: '9px'
            }}
          >
            <button
              type="button"
              onClick={toggleLantern}
              style={{
                ...quickButtonStyle,
                borderColor: lanternOn ? '#e5a94c' : 'rgba(130,152,164,0.35)',
                color: lanternOn ? '#ffd089' : '#9fb0b8'
              }}
            >
              [L] Lanterne : {lanternOn ? 'Allumée' : 'Éteinte'}
            </button>
            <span style={{ color: lanternOn ? '#ffd089' : '#9fb0b8' }}>
              {Math.ceil(lanternOilSeconds)}s · {oilFlasks} fiole{oilFlasks > 1 ? 's' : ''}
            </span>
          </div>

          {/* Active Spells */}
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              data-testid="hud-spell-tan-noz"
              onClick={() => castSpell('tan_noz')}
              style={{
                ...quickButtonStyle,
                flex: '1 1 110px',
                textAlign: 'left',
                borderColor:
                  activeSpells.tanNozRemainingSec > 0
                    ? '#7ec4cf'
                    : 'rgba(201, 169, 110, 0.35)'
              }}
            >
              <div style={{ fontWeight: 700, color: '#e5d4b3' }}>[1] {SPELLS.tan_noz.name}</div>
              <div style={{ fontSize: '11px', color: activeSpells.tanNozRemainingSec > 0 ? '#7ec4cf' : '#8fa5b0' }}>
                {activeSpells.tanNozRemainingSec > 0
                  ? `Actif ${Math.ceil(activeSpells.tanNozRemainingSec)}s`
                  : activeSpells.tanNozCooldownSec > 0
                    ? `Recharge ${Math.ceil(activeSpells.tanNozCooldownSec)}s`
                    : `${SPELLS.tan_noz.staminaCost} end.`}
              </div>
            </button>

            <button
              type="button"
              data-testid="hud-spell-gwel"
              onClick={() => castSpell('gwel_ar_choad')}
              style={{
                ...quickButtonStyle,
                flex: '1 1 110px',
                textAlign: 'left',
                borderColor:
                  activeSpells.gwelRemainingSec > 0 || activeSpells.visionAdvantagePending
                    ? '#c9a96e'
                    : 'rgba(201, 169, 110, 0.35)'
              }}
            >
              <div style={{ fontWeight: 700, color: '#e5d4b3' }}>[2] {SPELLS.gwel_ar_choad.name}</div>
              <div
                style={{
                  fontSize: '11px',
                  color:
                    activeSpells.gwelRemainingSec > 0
                      ? '#e5c687'
                      : activeSpells.visionAdvantagePending
                        ? '#58b982'
                        : '#8fa5b0'
                }}
              >
                {activeSpells.gwelRemainingSec > 0
                  ? `Actif ${Math.ceil(activeSpells.gwelRemainingSec)}s`
                  : activeSpells.gwelCooldownSec > 0
                    ? `Recharge ${Math.ceil(activeSpells.gwelCooldownSec)}s`
                    : activeSpells.visionAdvantagePending
                      ? 'Avantage prêt'
                      : `${SPELLS.gwel_ar_choad.staminaCost} end.`}
              </div>
            </button>
          </div>
        </div>

        {/* Bottom-Center: Compact Foot Controls Legend (when not at helm) */}
        {!boatState.isAtHelm && !boatState.isOnBoat && openPanel === 'none' && (
          <div
            style={{
              background: 'rgba(12, 19, 24, 0.68)',
              border: '1px solid rgba(150, 165, 175, 0.22)',
              borderRadius: '6px',
              padding: '6px 12px',
              fontSize: '11px',
              color: '#aebdc4'
            }}
          >
            Cliquer pour regarder · {keyboardLayout === 'azerty' ? 'ZQSD' : 'WASD'} / Flèches · Maj
            Courir · Espace Sauter · [{interactKeyLabel}] Interagir
          </div>
        )}

        {/* Bottom-Right: Maritime Instrument Cluster */}
        {(boatState.isOnBoat || boatState.isAtHelm) && (
          <div
            data-testid="hud-maritime-cluster"
            style={{
              ...panelGlass,
              padding: '12px 15px',
              minWidth: '310px',
              maxWidth: '410px'
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '12px',
                borderBottom: '1px solid rgba(201, 169, 110, 0.24)',
                paddingBottom: '7px',
                marginBottom: '8px'
              }}
            >
              <div>
                <div style={{ fontSize: '11px', color: '#c9a96e', textTransform: 'uppercase' }}>
                  {boatState.isAtHelm ? 'À la barre' : 'Sur le pont'}
                </div>
                <div style={{ fontSize: '14px', fontWeight: 700, color: '#f3e5c8' }}>
                  {POINT_OF_SAIL_LABELS[boatState.pointOfSail]}
                </div>
              </div>

              {/* Relative Apparent Wind Vane SVG */}
              <svg width="48" height="48" viewBox="0 0 48 48" aria-label="Girouette de vent apparent">
                <circle cx="24" cy="24" r="20" fill="#0d151a" stroke="#c9a96e" strokeOpacity="0.45" />
                <polygon points="24,7 27,15 21,15" fill="#8fa5b0" opacity="0.6" />
                <g
                  transform={`translate(24,24) rotate(${(boatState.apparentWindAngleRad * 180) / Math.PI})`}
                >
                  <line x1="0" y1="14" x2="0" y2="-13" stroke="#7ec4cf" strokeWidth="2.2" />
                  <polygon points="0,-16 4,-7 -4,-7" fill="#7ec4cf" />
                </g>
              </svg>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                gap: '6px 12px',
                fontSize: '12px',
                color: '#cbd6dc',
                marginBottom: '8px'
              }}
            >
              <div>
                Vent apparent :{' '}
                <strong style={{ color: '#7ec4cf' }}>
                  {boatState.apparentWindKnots.toFixed(1)} nds ({degLabel(boatState.apparentWindAngleRad)})
                </strong>
              </div>
              <div>
                Ancre :{' '}
                <strong style={{ color: boatState.anchored ? '#e5a94c' : '#58b982' }}>
                  {boatState.anchored ? 'Mouillée' : 'Levée'}
                </strong>
              </div>
              <div>
                Gouvernail : <strong>{degLabel(boatState.rudderAngle)}</strong>
              </div>
              <div>
                Vergue : <strong>{degLabel(boatState.yardAngle)}</strong>
              </div>
              <div style={{ gridColumn: '1 / -1' }}>
                Propulsion :{' '}
                <strong style={{ color: boatState.sailHoisted ? '#e5c687' : '#a8c3ce' }}>
                  {boatState.sailHoisted
                    ? `Voile carrée hissée (écoute ${Math.round(boatState.sailTrim * 100)}%)`
                    : 'À la rame (voile affalée)'}
                </strong>
              </div>
            </div>

            <div
              style={{
                fontSize: '11px',
                lineHeight: 1.45,
                color: '#a8bac2',
                background: 'rgba(10, 16, 20, 0.65)',
                borderRadius: '5px',
                padding: '6px 8px'
              }}
            >
              {boatState.isAtHelm ? (
                <>
                  <div>
                    {keyboardLayout === 'azerty'
                      ? '[Q/D] Gouvernail · [A/E] Vergue · [Z/S] Écoute / Rames'
                      : '[A/D] Gouvernail · [Q/E] Vergue · [W/S] Écoute / Rames'}
                  </div>
                  <div style={{ color: '#e5c687', marginTop: '2px' }}>
                    [V] Voile/Rames · [R] Ancre · [F] / [Espace] Quitter la barre
                  </div>
                </>
              ) : (
                <div>
                  [{interactKeyLabel}] Prendre la barre ou débarquer · Déplacement libre sur le pont
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
