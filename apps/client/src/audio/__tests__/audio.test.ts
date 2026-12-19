import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createCharacterFromArchetype,
  createInitialWorldState,
  toPlayerSummary,
  type SurfaceMaterial
} from '@penn-ar-bed/shared';
import { eventBus } from '../../state/eventBus';
import type { BoatState } from '../../state/gameStore';
import { aiClient } from '../../services/aiClient';
import {
  AudioEngine,
  type AudioBufferLike,
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
  type AudioListenerLike,
  type AudioParamLike,
  type BiquadFilterNodeLike,
  type GainNodeLike,
  type OscillatorNodeLike,
  type PannerNodeLike
} from '../AudioEngine';
import { AdaptiveMusic, D_DORIAN_FREQUENCIES, computeMusicState } from '../AdaptiveMusic';
import { FOOTSTEP_PROFILES, FootstepSystem } from '../FootstepSystem';
import {
  SPATIAL_ANCHORS,
  SpatialSoundSystem,
  isBellsOfYsConditionActive
} from '../SpatialSound';
import { NoopVoicePort, createVoicePort } from '../VoicePort';

function createMockParam(initialValue = 0): AudioParamLike & {
  setValueAtTime: ReturnType<typeof vi.fn>;
  linearRampToValueAtTime: ReturnType<typeof vi.fn>;
  exponentialRampToValueAtTime: ReturnType<typeof vi.fn>;
} {
  const param = {
    value: initialValue,
    setValueAtTime: vi.fn((val: number) => {
      param.value = val;
    }),
    linearRampToValueAtTime: vi.fn((val: number) => {
      param.value = val;
    }),
    exponentialRampToValueAtTime: vi.fn((val: number) => {
      param.value = val;
    })
  };
  return param;
}

interface MockAudioRecorder {
  context: AudioContextLike;
  gains: GainNodeLike[];
  panners: PannerNodeLike[];
  filters: BiquadFilterNodeLike[];
  oscillators: OscillatorNodeLike[];
  bufferSources: AudioBufferSourceNodeLike[];
  resumeSpy: ReturnType<typeof vi.fn>;
  closeSpy: ReturnType<typeof vi.fn>;
}

function createMockAudioContext(options?: {
  legacyListener?: boolean;
  initialState?: AudioContextState;
}): MockAudioRecorder {
  const gains: GainNodeLike[] = [];
  const panners: PannerNodeLike[] = [];
  const filters: BiquadFilterNodeLike[] = [];
  const oscillators: OscillatorNodeLike[] = [];
  const bufferSources: AudioBufferSourceNodeLike[] = [];

  let state: AudioContextState = options?.initialState ?? 'suspended';

  const listener: AudioListenerLike = options?.legacyListener
    ? {
        setPosition: vi.fn(),
        setOrientation: vi.fn()
      }
    : {
        positionX: createMockParam(0),
        positionY: createMockParam(0),
        positionZ: createMockParam(0),
        forwardX: createMockParam(0),
        forwardY: createMockParam(0),
        forwardZ: createMockParam(-1),
        upX: createMockParam(0),
        upY: createMockParam(1),
        upZ: createMockParam(0)
      };

  const resumeSpy = vi.fn(async () => {
    state = 'running';
  });
  const closeSpy = vi.fn(async () => {
    state = 'closed';
  });

  const context: AudioContextLike = {
    get state() {
      return state;
    },
    currentTime: 1.5,
    sampleRate: 44100,
    destination: {
      connect: vi.fn(),
      disconnect: vi.fn()
    },
    listener,
    createGain: () => {
      const node: GainNodeLike = {
        gain: createMockParam(1),
        connect: vi.fn(),
        disconnect: vi.fn()
      };
      gains.push(node);
      return node;
    },
    createPanner: () => {
      const node: PannerNodeLike = {
        panningModel: 'equalpower',
        distanceModel: 'inverse',
        refDistance: 1,
        maxDistance: 10000,
        rolloffFactor: 1,
        positionX: createMockParam(0),
        positionY: createMockParam(0),
        positionZ: createMockParam(0),
        connect: vi.fn(),
        disconnect: vi.fn()
      };
      panners.push(node);
      return node;
    },
    createBiquadFilter: () => {
      const node: BiquadFilterNodeLike = {
        type: 'lowpass',
        frequency: createMockParam(350),
        Q: createMockParam(1),
        gain: createMockParam(0),
        connect: vi.fn(),
        disconnect: vi.fn()
      };
      filters.push(node);
      return node;
    },
    createOscillator: () => {
      const node: OscillatorNodeLike = {
        type: 'sine',
        frequency: createMockParam(440),
        detune: createMockParam(0),
        start: vi.fn(),
        stop: vi.fn(),
        connect: vi.fn(),
        disconnect: vi.fn()
      };
      oscillators.push(node);
      return node;
    },
    createBufferSource: () => {
      const node: AudioBufferSourceNodeLike = {
        buffer: null,
        loop: false,
        playbackRate: createMockParam(1),
        start: vi.fn(),
        stop: vi.fn(),
        connect: vi.fn(),
        disconnect: vi.fn()
      };
      bufferSources.push(node);
      return node;
    },
    createBuffer: (channels: number, length: number, sampleRate: number): AudioBufferLike => {
      const channelArrays = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        getChannelData: (ch: number) => channelArrays[ch]
      };
    },
    resume: resumeSpy,
    close: closeSpy
  };

  return {
    context,
    gains,
    panners,
    filters,
    oscillators,
    bufferSources,
    resumeSpy,
    closeSpy
  };
}

function makeBoatState(overrides?: Partial<BoatState>): BoatState {
  return {
    position: [5.5, 0, 13],
    yaw: 0,
    roll: 0,
    pitch: 0,
    sailHoisted: false,
    sailTrim: 0.65,
    yardAngle: 0,
    rudderAngle: 0,
    anchored: true,
    isOnBoat: false,
    isAtHelm: false,
    pointOfSail: 'beam_reach',
    apparentWindKnots: 12,
    apparentWindAngleRad: Math.PI * 0.5,
    ...overrides
  };
}

describe('AudioEngine', () => {
  it('lazy-initializes on resume, toggles mute, adjusts master volume, and syncs modern listener', async () => {
    const mock = createMockAudioContext({ legacyListener: false });
    const factory = vi.fn(() => mock.context);
    const engine = new AudioEngine(factory);

    expect(engine.isInitialized()).toBe(false);
    expect(factory).not.toHaveBeenCalled();

    // Mute before initialization should still apply once resumed
    engine.setMasterVolume(0.7);
    engine.setMuted(true);
    expect(engine.isMuted()).toBe(true);

    const ok = await engine.resume();
    expect(ok).toBe(true);
    expect(engine.isInitialized()).toBe(true);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(mock.resumeSpy).toHaveBeenCalledTimes(1);
    expect(mock.gains[0].gain.value).toBe(0);

    engine.setMuted(false);
    expect(engine.isMuted()).toBe(false);
    expect(mock.gains[0].gain.value).toBeCloseTo(0.7, 5);

    engine.setMasterVolume(1.4); // clamped to 1
    expect(mock.gains[0].gain.value).toBe(1);

    engine.syncListener([1, 2, 3], [0, 0, -1], [0, 1, 0]);
    expect(mock.context.listener.positionX?.value).toBe(1);
    expect(mock.context.listener.positionY?.value).toBe(2);
    expect(mock.context.listener.positionZ?.value).toBe(3);
    expect(mock.context.listener.forwardZ?.value).toBe(-1);
    expect(mock.context.listener.upY?.value).toBe(1);

    await engine.dispose();
    expect(engine.isInitialized()).toBe(false);
    expect(mock.closeSpy).toHaveBeenCalledTimes(1);
  });

  it('syncs legacy AudioListener via setPosition and setOrientation', async () => {
    const mock = createMockAudioContext({ legacyListener: true });
    const engine = new AudioEngine(() => mock.context);
    await engine.resume();

    engine.syncListener([-10, 2, -28], [0.5, 0, 0.86], [0, 1, 0]);
    expect(mock.context.listener.setPosition).toHaveBeenCalledWith(-10, 2, -28);
    expect(mock.context.listener.setOrientation).toHaveBeenCalledWith(0.5, 0, 0.86, 0, 1, 0);

    await engine.dispose();
  });
});

describe('SpatialSoundSystem', () => {
  it('creates HRTF inverse-distance PannerNodes and reacts to Bells of Ys and boat hull creaks', async () => {
    const mock = createMockAudioContext();
    const engine = new AudioEngine(() => mock.context);
    await engine.resume();

    const spatial = new SpatialSoundSystem(engine);
    const world = createInitialWorldState('audio-test');
    world.timeOfDay = 13.0; // clear midday
    world.weather = 'clear';

    const boat = makeBoatState({ position: [12, 0.2, 34], roll: 0 });
    spatial.update(0.5, world, boat);

    const panners = spatial.getPanners();
    expect(Object.keys(panners)).toEqual([
      'moor_wind',
      'surf_harbor',
      'surf_cove',
      'boat_hull',
      'bells_of_ys'
    ]);

    for (const panner of Object.values(panners)) {
      expect(panner?.panningModel).toBe('HRTF');
      expect(panner?.distanceModel).toBe('inverse');
    }

    expect(panners.moor_wind?.positionX?.value).toBe(SPATIAL_ANCHORS.moorWind[0]);
    expect(panners.moor_wind?.positionY?.value).toBe(SPATIAL_ANCHORS.moorWind[1]);
    expect(panners.moor_wind?.positionZ?.value).toBe(SPATIAL_ANCHORS.moorWind[2]);

    expect(panners.surf_harbor?.positionX?.value).toBe(SPATIAL_ANCHORS.surfHarbor[0]);
    expect(panners.surf_cove?.positionX?.value).toBe(SPATIAL_ANCHORS.surfCove[0]);
    expect(panners.bells_of_ys?.positionZ?.value).toBe(SPATIAL_ANCHORS.bellsOfYs[2]);
    expect(panners.boat_hull?.positionX?.value).toBe(12);
    expect(panners.boat_hull?.positionZ?.value).toBe(34);

    // Clear midday should NOT chime Bells of Ys
    expect(isBellsOfYsConditionActive(world)).toBe(false);
    expect(spatial.getChimeCount()).toBe(0);

    // Nightfall triggers submerged Bells of Ys intermittently
    world.timeOfDay = 22.5;
    expect(isBellsOfYsConditionActive(world)).toBe(true);
    spatial.update(2.5, world, boat);
    expect(spatial.getChimeCount()).toBeGreaterThanOrEqual(1);

    // Mist during day also triggers Bells of Ys
    world.timeOfDay = 11;
    world.weather = 'mist';
    expect(isBellsOfYsConditionActive(world)).toBe(true);

    // Rapid boat roll + squall scales and triggers hull creaks
    world.weather = 'squall';
    const rolledBoat = makeBoatState({ position: [14, 0.8, 38], roll: 0.42 });
    spatial.update(0.1, world, rolledBoat);
    expect(spatial.getCreakCount()).toBeGreaterThanOrEqual(1);
    expect(spatial.getLastHullCreakGain()).toBeGreaterThan(0.1);
    expect(panners.boat_hull?.positionX?.value).toBe(14);
    expect(panners.boat_hull?.positionZ?.value).toBe(38);

    spatial.dispose();
    await engine.dispose();
  });
});

describe('FootstepSystem', () => {
  beforeEach(() => {
    eventBus.clear();
  });

  it('synthesizes distinct triggers for mud, stone, grass, wood, and sand on eventBus onFootstep', async () => {
    const mock = createMockAudioContext();
    const engine = new AudioEngine(() => mock.context);
    await engine.resume();

    const footsteps = new FootstepSystem(engine);
    const surfaces: SurfaceMaterial[] = ['mud', 'stone', 'grass', 'wood', 'sand'];

    for (const surface of surfaces) {
      const filtersBefore = mock.filters.length;
      const oscBefore = mock.oscillators.length;

      eventBus.emit('onFootstep', {
        surface,
        position: [1, 0, 2],
        sprinting: surface === 'stone'
      });

      const createdFilter = mock.filters[filtersBefore];
      const createdOsc = mock.oscillators[oscBefore];
      expect(createdFilter).toBeDefined();
      expect(createdOsc).toBeDefined();
      expect(createdFilter.type).toBe(FOOTSTEP_PROFILES[surface].filterType);
      expect(createdFilter.Q.value).toBe(FOOTSTEP_PROFILES[surface].filterQ);
    }

    expect(footsteps.getStepCount()).toBe(5);

    // Manifest / custom buffer override support
    const overrideBuf = mock.context.createBuffer(1, 512, 44100);
    footsteps.registerBufferOverride('stone', overrideBuf);
    const srcCountBefore = mock.bufferSources.length;
    eventBus.emit('onFootstep', {
      surface: 'stone',
      position: [0, 1.1, 0],
      sprinting: false
    });
    expect(mock.bufferSources.length).toBe(srcCountBefore + 1);
    expect(mock.bufferSources[srcCountBefore].buffer).toBe(overrideBuf);

    footsteps.dispose();
    await engine.dispose();
  });
});

describe('AdaptiveMusic', () => {
  it('safely handles uninitialized engine and reacts to squall/night/sailing states in D Dorian', async () => {
    const uninitEngine = new AudioEngine(() => createMockAudioContext().context);
    const silentMusic = new AdaptiveMusic(uninitEngine);
    const world = createInitialWorldState('music-test');
    const boat = makeBoatState();

    // Must not throw before user gesture initializes AudioContext
    expect(() => silentMusic.update(0.5, world, boat)).not.toThrow();

    const mock = createMockAudioContext();
    const engine = new AudioEngine(() => mock.context);
    await engine.resume();

    const music = new AdaptiveMusic(engine);
    world.timeOfDay = 12;
    world.weather = 'clear';
    music.update(0.3, world, boat);

    expect(music.getHarpNotesPlayed()).toBe(1);
    expect(music.getDrumBeatsPlayed()).toBe(0);
    // D3 + A3 viol drone oscillators + harp oscillators use D Dorian frequencies
    expect(D_DORIAN_FREQUENCIES.length).toBe(8);
    expect(mock.oscillators.some((o) => Math.abs(o.frequency.value - 146.83) < 0.1)).toBe(true);
    expect(mock.oscillators.some((o) => Math.abs(o.frequency.value - 220) < 0.1)).toBe(true);

    // Night + squall + sailing activates frame drum and adapts tempo/cutoff
    world.timeOfDay = 23;
    world.weather = 'squall';
    const sailingBoat = makeBoatState({ isOnBoat: true });
    const mood = computeMusicState(world, sailingBoat);
    expect(mood.isNight).toBe(true);
    expect(mood.isSquall).toBe(true);
    expect(mood.drumActive).toBe(true);

    music.update(0.5, world, sailingBoat);
    expect(music.getDrumBeatsPlayed()).toBeGreaterThanOrEqual(1);

    music.dispose();
    await engine.dispose();
  });
});

describe('VoicePort', () => {
  it('exposes NoopVoicePort by default via createVoicePort()', async () => {
    const port = createVoicePort();
    expect(port).toBeInstanceOf(NoopVoicePort);
    expect(port.isSupported()).toBe(false);
    await expect(port.speak('Degemer mat e Porzh-Gwenn')).resolves.toBeUndefined();
    expect(() => port.stop()).not.toThrow();
  });
});

describe('aiClient', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('calls backend /api endpoints with typed payloads and unwraps responses cleanly', async () => {
    const world = createInitialWorldState('sess-ai-1');
    const character = createCharacterFromArchetype('erudit_barde', 'Mael');
    const playerSummary = toPlayerSummary(character, world);

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/health')) {
        return new Response(JSON.stringify({ status: 'ok', provider: 'mock' }), { status: 200 });
      }
      if (url.endsWith('/api/dialogue/evaluate')) {
        return new Response(
          JSON.stringify({
            requiresCheck: true,
            skill: 'persuasion',
            dc: 12,
            approachKey: 'diplomatie',
            reason: 'Yannig jauge votre bonne foi.'
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/dialogue/resolve')) {
        return new Response(
          JSON.stringify({
            reply: 'Prenez les avirons, mais revenez avant le jusant.',
            moodDelta: 6,
            memorySummary: 'A obtenu la barque par diplomatie.',
            mutations: [{ type: 'unlock_boat', method: 'social' }],
            suggestedReplies: ['Merci, Yannig.']
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/world/state')) {
        return new Response(JSON.stringify({ worldState: world, questLog: [] }), { status: 200 });
      }
      if (url.includes('/api/world/rumors')) {
        return new Response(
          JSON.stringify({
            sessionId: 'sess-ai-1',
            rumors: [
              {
                id: 'rum-1',
                title: 'Cloches',
                text: 'Les cloches sonnent sous la brume.',
                sourceNpcId: 'katell_ar_gwern'
              }
            ]
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/save')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.includes('/api/save/')) {
        return new Response(JSON.stringify({ worldState: world, character }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    });

    vi.stubGlobal('fetch', fetchMock);

    const health = await aiClient.checkHealth();
    expect(health).toEqual({ ok: true, provider: 'mock' });

    const evalRes = await aiClient.evaluateDialogue({
      sessionId: 'sess-ai-1',
      npcId: 'yannig_ar_bleiz',
      playerMessage: 'Je dois atteindre l’îlot.',
      worldState: world,
      playerSummary,
      lockedApproaches: []
    });
    expect(evalRes.requiresCheck).toBe(true);
    expect(evalRes.skill).toBe('persuasion');

    const resolveRes = await aiClient.resolveDialogue({
      sessionId: 'sess-ai-1',
      npcId: 'yannig_ar_bleiz',
      playerMessage: 'Je dois atteindre l’îlot.',
      approachKey: 'diplomatie',
      checkResult: {
        skill: 'persuasion',
        dc: 12,
        rollTotal: 15,
        natural: 10,
        success: true,
        isCriticalSuccess: false,
        isCriticalFailure: false
      },
      worldState: world,
      playerSummary
    });
    expect(resolveRes.mutations[0]).toEqual({ type: 'unlock_boat', method: 'social' });

    const fetchedWorld = await aiClient.fetchWorldState('sess-ai-1');
    expect(fetchedWorld.sessionId).toBe('sess-ai-1');

    await aiClient.saveWorldState('sess-ai-1', world);
    const rumors = await aiClient.fetchRumors('sess-ai-1');
    expect(rumors).toHaveLength(1);

    await aiClient.saveGame('sess-ai-1', world, character);
    const loaded = await aiClient.loadGame('sess-ai-1');
    expect(loaded.worldState.sessionId).toBe('sess-ai-1');
    expect(loaded.character?.name).toBe('Mael');
  });
});
