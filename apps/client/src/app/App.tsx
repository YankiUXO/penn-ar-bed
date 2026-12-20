import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame } from '@react-three/fiber';
import { Physics } from '@react-three/rapier';
import {
  AdaptiveMusic,
  FootstepSystem,
  SpatialSoundSystem,
  audioEngine,
  createVoicePort,
  type VoicePort
} from '../audio';
import { AssetManager, type AssetPreloadProgress } from '../engine/assets/AssetManager';
import { Atmosphere } from '../engine/environment/Atmosphere';
import { Foliage } from '../engine/environment/Foliage';
import { Hamlet } from '../engine/environment/Hamlet';
import { InteractiveProps, executePropInteraction } from '../engine/environment/InteractiveProps';
import { Ocean } from '../engine/environment/Ocean';
import { PostProcessing } from '../engine/environment/PostProcessing';
import { Terrain } from '../engine/environment/Terrain';
import { BoatController } from '../engine/maritime/BoatController';
import { DockZone } from '../engine/maritime/DockZone';
import { WorldNPCs } from '../engine/npcs/NPCEntity';
import { FPSController } from '../engine/player/FPSController';
import type { InteractionTarget } from '../engine/player/InteractionRay';
import { Lantern } from '../engine/player/Lantern';
import { SpellsVFX } from '../engine/player/SpellsVFX';
import { aiClient } from '../services/aiClient';
import { hasByokApiKey } from '../services/browserGemini';
import { useGameStore } from '../state/gameStore';
import { AiSettingsModal } from '../ui/AiSettingsModal';
import { ArchetypeSelector } from '../ui/ArchetypeSelector';
import { CharacterSheet } from '../ui/CharacterSheet';
import { DialoguePanel } from '../ui/DialoguePanel';
import { DiceOverlay } from '../ui/DiceOverlay';
import { HUD } from '../ui/HUD';
import { JournalPanel } from '../ui/JournalPanel';
import { LoadingScreen } from '../ui/LoadingScreen';
import { InputManager } from './InputManager';

interface AudioBridgeProps {
  onAudioReadyChange: (ready: boolean) => void;
  onVoicePortChange: (voicePort: VoicePort) => void;
}

function AudioBridge({ onAudioReadyChange, onVoicePortChange }: AudioBridgeProps) {
  const spatialRef = useRef<SpatialSoundSystem | null>(null);
  const footstepRef = useRef<FootstepSystem | null>(null);
  const musicRef = useRef<AdaptiveMusic | null>(null);
  const voicePortRef = useRef<VoicePort | null>(null);
  const readyRef = useRef<boolean>(audioEngine.isInitialized());

  const camPos = useMemo(() => new THREE.Vector3(), []);
  const camForward = useMemo(() => new THREE.Vector3(), []);
  const camUp = useMemo(() => new THREE.Vector3(), []);
  const camQuat = useMemo(() => new THREE.Quaternion(), []);

  useEffect(() => {
    const detachGesture = audioEngine.attachGestureUnlock();
    const spatial = new SpatialSoundSystem(audioEngine);
    const footsteps = new FootstepSystem(audioEngine, true);
    const music = new AdaptiveMusic(audioEngine);
    const voicePort = createVoicePort('noop');

    spatialRef.current = spatial;
    footstepRef.current = footsteps;
    musicRef.current = music;
    voicePortRef.current = voicePort;
    onVoicePortChange(voicePort);

    const initializedNow = audioEngine.isInitialized();
    readyRef.current = initializedNow;
    onAudioReadyChange(initializedNow);

    return () => {
      detachGesture();
      spatial.dispose();
      footsteps.dispose();
      music.dispose();
      voicePort.stop();
      spatialRef.current = null;
      footstepRef.current = null;
      musicRef.current = null;
      voicePortRef.current = null;
    };
  }, [onAudioReadyChange, onVoicePortChange]);

  useFrame(({ camera }, delta) => {
    const dt = Math.min(delta, 0.05);

    const isInit = audioEngine.isInitialized();
    if (isInit !== readyRef.current) {
      readyRef.current = isInit;
      onAudioReadyChange(isInit);
    }

    if (isInit) {
      camera.getWorldPosition(camPos);
      camera.getWorldDirection(camForward);
      camera.getWorldQuaternion(camQuat);
      camUp.set(0, 1, 0).applyQuaternion(camQuat).normalize();

      audioEngine.syncListener(
        [camPos.x, camPos.y, camPos.z],
        [camForward.x, camForward.y, camForward.z],
        [camUp.x, camUp.y, camUp.z]
      );
    }

    const { worldState, boatState } = useGameStore.getState();
    spatialRef.current?.update(dt, worldState, boatState);
    musicRef.current?.update(dt, worldState, boatState);
  });

  return null;
}

async function syncRumorsFromServer(sessionId: string): Promise<void> {
  try {
    const serverRumors = await aiClient.fetchRumors(sessionId);
    if (serverRumors.length === 0) return;

    const current = useGameStore.getState();
    if (current.sessionId !== sessionId) return;

    const merged = [...current.rumors];
    for (const rumor of serverRumors) {
      if (!merged.some((existing) => existing.id === rumor.id)) {
        merged.push(rumor);
      }
    }

    if (merged.length !== current.rumors.length) {
      current.setWorldState({ rumors: merged });
    }
  } catch {
    // Gracefully ignore when backend server is offline or unreachable
  }
}

export function App() {
  const phase = useGameStore((s) => s.phase);
  const openPanel = useGameStore((s) => s.openPanel);
  const setOpenPanel = useGameStore((s) => s.setOpenPanel);
  const sessionId = useGameStore((s) => s.sessionId);
  const notification = useGameStore((s) => s.notification);
  const setNotification = useGameStore((s) => s.setNotification);

  const [audioInitialized, setAudioInitialized] = useState<boolean>(() =>
    audioEngine.isInitialized()
  );
  const [audioMuted, setAudioMuted] = useState<boolean>(() => audioEngine.isMuted());
  const [voicePort, setVoicePort] = useState<VoicePort>(() => createVoicePort('noop'));
  const [preloadState, setPreloadState] = useState<AssetPreloadProgress>({
    loaded: 0,
    total: 1,
    progress: 0,
    currentLabel: 'Initialisation du havre...',
    ready: false,
    errors: []
  });
  const [bypassLoadErrors, setBypassLoadErrors] = useState(false);

  const assetsReady =
    preloadState.ready && (preloadState.errors.length === 0 || bypassLoadErrors);

  useEffect(() => {
    let cancelled = false;
    void AssetManager.preloadWorldAssets((state) => {
      if (!cancelled) {
        setPreloadState(state);
      }
    }).then((finalState) => {
      if (!cancelled) {
        setPreloadState(finalState);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleRetryPreload = useCallback(() => {
    setBypassLoadErrors(false);
    setPreloadState({
      loaded: 0,
      total: 1,
      progress: 0,
      currentLabel: 'Nouvelle tentative de chargement...',
      ready: false,
      errors: []
    });
    void AssetManager.preloadWorldAssets(
      (state) => {
        setPreloadState(state);
      },
      { forceRetry: true }
    ).then((finalState) => {
      setPreloadState(finalState);
    });
  }, []);

  const handleContinueAfterErrors = useCallback(() => {
    setBypassLoadErrors(true);
  }, []);

  useEffect(() => {
    if (!notification) return;
    const timer = window.setTimeout(() => setNotification(null), 4500);
    return () => window.clearTimeout(timer);
  }, [notification, setNotification]);

  useEffect(() => {
    if (phase !== 'playing') return;
    void syncRumorsFromServer(sessionId);
  }, [phase, sessionId]);

  const handleInteractTarget = useCallback((target: InteractionTarget) => {
    if (target.kind === 'boat_helm' || target.kind === 'boat_board') {
      return;
    }

    if (target.kind === 'npc') {
      const { sessionId: activeSessionId, openDialogue } = useGameStore.getState();
      openDialogue(target.npcId);
      void syncRumorsFromServer(activeSessionId);
      return;
    }

    executePropInteraction(target.kind);
    const latest = useGameStore.getState();
    void aiClient.saveWorldState(latest.sessionId, latest.worldState).catch(() => {});
  }, []);

  const handleToggleAudio = useCallback(() => {
    const nextMuted = !audioEngine.isMuted();
    audioEngine.setMuted(nextMuted);
    setAudioMuted(nextMuted);

    void audioEngine.resume().then((ok) => {
      if (ok) {
        setAudioInitialized(audioEngine.isInitialized());
      }
    });
  }, []);

  return (
    <div style={{ position: 'relative', width: '100vw', height: '100vh', overflow: 'hidden' }}>
      <Canvas
        shadows="percentage"
        dpr={[1, 1.75]}
        gl={{
          antialias: true,
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 0.90
        }}
        camera={{ fov: 64, near: 0.15, far: 520 }}
      >
        <Atmosphere />
        <Lantern />
        <SpellsVFX />
        <Ocean />
        <PostProcessing />
        <AudioBridge
          onAudioReadyChange={setAudioInitialized}
          onVoicePortChange={setVoicePort}
        />

        <Suspense fallback={null}>
          <Physics gravity={[0, -9.81, 0]}>
            <Terrain />
            <Foliage />
            <Hamlet />
            <InteractiveProps />
            <WorldNPCs />
            <BoatController />
            <DockZone />
            <FPSController />
          </Physics>
        </Suspense>
      </Canvas>

      <InputManager onInteractTarget={handleInteractTarget} />

      {!assetsReady && (
        <LoadingScreen
          progress={preloadState}
          onRetry={handleRetryPreload}
          onContinue={handleContinueAfterErrors}
        />
      )}

      {phase === 'archetype_select' && <ArchetypeSelector />}

      {phase === 'playing' && (
        <>
          <HUD />
          <DiceOverlay />
          <CharacterSheet />
          <JournalPanel />
          <DialoguePanel />
        </>
      )}

      <AiSettingsModal />

      {phase === 'archetype_select' && (
        <button
          type="button"
          data-testid="title-btn-ai"
          onClick={() => setOpenPanel(openPanel === 'ai_settings' ? 'none' : 'ai_settings')}
          title="Configurer la clé API Gemini (BYOK)"
          style={{
            position: 'absolute',
            top: '124px',
            right: '16px',
            zIndex: 35,
            background: 'rgba(12, 19, 24, 0.82)',
            color: hasByokApiKey() ? '#7fd8a6' : '#e5d4b3',
            border: hasByokApiKey()
              ? '1px solid rgba(88, 185, 130, 0.58)'
              : '1px solid rgba(201, 169, 110, 0.42)',
            borderRadius: '6px',
            padding: '5px 10px',
            fontSize: '11px',
            cursor: 'pointer',
            fontFamily: 'inherit',
            backdropFilter: 'blur(4px)',
            boxShadow: '0 4px 14px rgba(0, 0, 0, 0.4)'
          }}
        >
          {hasByokApiKey() ? 'IA : Gemini' : 'IA : Configurer'}
        </button>
      )}

      <button
        type="button"
        data-testid="audio-toggle"
        data-audio-initialized={audioInitialized ? 'true' : 'false'}
        data-voice-port={voicePort.isSupported !== undefined ? 'ready' : 'unavailable'}
        onClick={handleToggleAudio}
        aria-label={audioMuted ? 'Réactiver le son' : 'Couper le son'}
        style={{
          position: 'absolute',
          top: '88px',
          right: '16px',
          zIndex: 35,
          background: 'rgba(12, 19, 24, 0.82)',
          color: audioMuted ? '#9fb0b8' : '#e5d4b3',
          border: audioMuted
            ? '1px solid rgba(150, 165, 175, 0.38)'
            : '1px solid rgba(201, 169, 110, 0.48)',
          borderRadius: '6px',
          padding: '5px 10px',
          fontSize: '11px',
          cursor: 'pointer',
          fontFamily: 'inherit',
          backdropFilter: 'blur(4px)',
          boxShadow: '0 4px 14px rgba(0, 0, 0, 0.4)'
        }}
      >
        {audioMuted ? 'Son coupé' : audioInitialized ? 'Audio 3D actif' : 'Audio 3D'}
      </button>
    </div>
  );
}

export default App;
