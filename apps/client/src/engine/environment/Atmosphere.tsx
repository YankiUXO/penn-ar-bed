import { Component, Suspense, useMemo, useRef, type ReactNode } from 'react';
import * as THREE from 'three';
import { Environment } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import type { WeatherType } from '@penn-ar-bed/shared';
import { getTerrainHeight } from '@penn-ar-bed/shared';
import { useGameStore } from '../../state/gameStore';
import { getAssetUrl } from '../assets/AssetManager';

const RAIN_COUNT = 900;
const RAIN_BOX_RADIUS = 24;
const RAIN_BOX_HEIGHT = 18;
const MIST_BANK_COUNT = 48;

const WEATHER_FOG_DENSITY: Record<WeatherType, number> = {
  clear: 0.0032,
  mist: 0.0095,
  drizzle: 0.0115,
  squall: 0.0165
};

const COLOR_ZENITH_CLEAR = new THREE.Color('#3b5b78');
const COLOR_ZENITH_MIST = new THREE.Color('#4c5b63');
const COLOR_ZENITH_SQUALL = new THREE.Color('#27333c');
const COLOR_HORIZON_CLEAR = new THREE.Color('#9cb4c2');
const COLOR_HORIZON_MIST = new THREE.Color('#829199');
const COLOR_HORIZON_SQUALL = new THREE.Color('#4a5861');
const COLOR_DUSK_HORIZON = new THREE.Color('#b0775e');
const COLOR_DUSK_ZENITH = new THREE.Color('#2c334a');
const COLOR_NIGHT_ZENITH = new THREE.Color('#070d15');
const COLOR_NIGHT_HORIZON = new THREE.Color('#13202c');

const COLOR_SUN_MIDDAY = new THREE.Color('#f2eee6');
const COLOR_SUN_OVERCAST = new THREE.Color('#e2e8ea');
const COLOR_SUN_LOW = new THREE.Color('#e3a274');
const COLOR_MOON = new THREE.Color('#8ab0db');

const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uZenithColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uTime;
  uniform vec2 uWindOffset;
  uniform float uCloudCoverage;
  uniform float uNightFactor;
  uniform float uDuskFactor;

  varying vec3 vWorldDir;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.52;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = rot * p * 2.04 + vec2(1.7, 9.2);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    float elev = max(0.0, dir.y);

    // Atmospheric Rayleigh-like sky gradient
    float horizonCurve = pow(1.0 - elev, 2.6);
    vec3 sky = mix(uZenithColor, uHorizonColor, horizonCurve);

    // Sun / Moon scattering glow & disc
    vec3 sunDir = normalize(uSunDir);
    float sunCos = max(0.0, dot(dir, sunDir));
    float sunGlow = pow(sunCos, 6.0) * (0.38 + 0.35 * uDuskFactor) * (1.0 - 0.55 * uCloudCoverage);
    float sunHalo = pow(sunCos, 64.0) * 0.55 * (1.0 - 0.6 * uCloudCoverage);
    float sunDisc = smoothstep(0.9985, 0.9996, sunCos) * (1.0 - 0.72 * uCloudCoverage);
    sky += uSunColor * (sunGlow + sunHalo + sunDisc * 1.4);

    // Subtle stars at night above horizon
    if (uNightFactor > 0.15 && dir.y > 0.06) {
      vec2 starUv = floor((dir.xz / (dir.y + 0.12)) * 115.0);
      float starSeed = hash(starUv);
      if (starSeed > 0.9945) {
        float twinkle = 0.65 + 0.35 * sin(uTime * 2.4 + starSeed * 62.0);
        float starFade = smoothstep(0.06, 0.35, dir.y) * uNightFactor * (1.0 - uCloudCoverage * 0.85);
        sky += vec3(0.85, 0.92, 1.0) * twinkle * starFade * 0.9;
      }
    }

    // Layered procedural Atlantic clouds projected onto sky plane
    if (dir.y > 0.015) {
      vec2 cloudUv = (dir.xz / (dir.y + 0.22)) * 0.95 + uWindOffset;
      float c1 = fbm(cloudUv * 1.15);
      float c2 = fbm(cloudUv * 2.4 - uWindOffset * 0.45 + vec2(3.1, -2.4));
      float cloudField = c1 * 0.72 + c2 * 0.28;
      float threshold = mix(0.58, 0.26, uCloudCoverage);
      float cloudMask = smoothstep(threshold, threshold + 0.32, cloudField);
      cloudMask *= smoothstep(0.015, 0.2, dir.y);

      // Silver-lining lighting on sunward edges
      float lightEdge = pow(sunCos, 3.0) * (1.0 - cloudField * 0.6);
      vec3 cloudDark = mix(uHorizonColor * 0.62, vec3(0.11, 0.15, 0.19), uNightFactor * 0.85);
      vec3 cloudBright = mix(vec3(0.92, 0.93, 0.94), uSunColor, 0.38 + 0.45 * uDuskFactor);
      cloudBright = mix(cloudBright, vec3(0.28, 0.36, 0.48), uNightFactor * 0.82);

      vec3 cloudColor = mix(cloudDark, cloudBright, clamp(0.35 + lightEdge * 0.75 - cloudField * 0.25, 0.0, 1.0));
      sky = mix(sky, cloudColor, cloudMask * 0.88);
    }

    // Mist veil near horizon to seamlessly match exponential fog
    float mistBand = pow(1.0 - clamp(abs(dir.y), 0.0, 1.0), 7.5);
    sky = mix(sky, uHorizonColor, mistBand * 0.92);

    gl_FragColor = vec4(sky, 1.0);
  }
`;

function computeSunElevation(timeOfDay: number): number {
  const phase = ((timeOfDay - 6) / 14) * Math.PI;
  if (timeOfDay >= 6 && timeOfDay <= 20) {
    return Math.sin(phase);
  }
  return -0.25;
}

class EnvErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  render(): ReactNode {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

function createMistTexture(): THREE.Texture {
  const isJsdom = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
  if (typeof document !== 'undefined' && !isJsdom) {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(
        size * 0.5,
        size * 0.5,
        size * 0.06,
        size * 0.5,
        size * 0.5,
        size * 0.5
      );
      grad.addColorStop(0, 'rgba(225, 234, 238, 0.65)');
      grad.addColorStop(0.42, 'rgba(205, 218, 224, 0.34)');
      grad.addColorStop(0.75, 'rgba(185, 200, 208, 0.1)');
      grad.addColorStop(1, 'rgba(180, 195, 204, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      return tex;
    }
  }
  const data = new Uint8Array([210, 220, 225, 0]);
  return new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
}

interface MistBank {
  baseX: number;
  baseZ: number;
  baseY: number;
  scaleX: number;
  scaleY: number;
  speed: number;
  phase: number;
}

export function Atmosphere() {
  const { scene, camera } = useThree();
  const dirLightRef = useRef<THREE.DirectionalLight>(null);
  const hemiLightRef = useRef<THREE.HemisphereLight>(null);
  const fogRef = useRef<THREE.FogExp2>(null);
  const skyMeshRef = useRef<THREE.Mesh>(null);
  const rainMeshRef = useRef<THREE.InstancedMesh>(null);
  const mistMeshRef = useRef<THREE.InstancedMesh>(null);

  const zenithColorRef = useRef(new THREE.Color('#4c5b63'));
  const horizonColorRef = useRef(new THREE.Color('#829199'));
  const sunDirRef = useRef(new THREE.Vector3(0.4, 0.5, 0.7).normalize());
  const sunColorRef = useRef(new THREE.Color('#e2e8ea'));
  const windOffsetRef = useRef(new THREE.Vector2(0, 0));
  const envIntensityRef = useRef(0.58);

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const hdrUrl = useMemo(() => getAssetUrl('assets/env/breton_overcast_1k.hdr'), []);

  const skyMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SKY_VERTEX_SHADER,
        fragmentShader: SKY_FRAGMENT_SHADER,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          uZenithColor: { value: new THREE.Color('#4c5b63') },
          uHorizonColor: { value: new THREE.Color('#829199') },
          uSunDir: { value: new THREE.Vector3(0.4, 0.5, 0.7).normalize() },
          uSunColor: { value: new THREE.Color('#e2e8ea') },
          uTime: { value: 0 },
          uWindOffset: { value: new THREE.Vector2(0, 0) },
          uCloudCoverage: { value: 0.62 },
          uNightFactor: { value: 0 },
          uDuskFactor: { value: 0 }
        }
      }),
    []
  );

  // Volumetric-feeling soft mist layers drifting across the moor, bay, and Isle of the Bell
  const mistBanks = useMemo<MistBank[]>(() => {
    const banks: MistBank[] = [];
    let s = 88123;
    const rand = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
    for (let i = 0; i < MIST_BANK_COUNT; i++) {
      const aroundIsle = i % 3 === 0;
      const x = aroundIsle ? -65 + rand() * 62 : -85 + rand() * 165;
      const z = aroundIsle ? 105 + rand() * 60 : -70 + rand() * 100;
      const terrainY = getTerrainHeight(x, z);
      const baseY = Math.max(0.8, terrainY) + 1.4 + rand() * 3.8;
      banks.push({
        baseX: x,
        baseZ: z,
        baseY,
        scaleX: 18 + rand() * 24,
        scaleY: 5.5 + rand() * 5.5,
        speed: 0.45 + rand() * 0.75,
        phase: rand() * Math.PI * 2
      });
    }
    return banks;
  }, []);

  const mistGeo = useMemo(() => new THREE.PlaneGeometry(1, 1), []);
  const mistMat = useMemo(() => {
    const map = createMistTexture();
    return new THREE.MeshBasicMaterial({
      map,
      color: new THREE.Color('#c8d6dc'),
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.DoubleSide
    });
  }, []);

  // Deterministic rain streaks
  const rainSeeds = useMemo(() => {
    const offsets = new Float32Array(RAIN_COUNT * 3);
    const speeds = new Float32Array(RAIN_COUNT);
    let s = 424242;
    const rand = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
    for (let i = 0; i < RAIN_COUNT; i++) {
      offsets[i * 3] = (rand() - 0.5) * RAIN_BOX_RADIUS * 2;
      offsets[i * 3 + 1] = rand() * RAIN_BOX_HEIGHT;
      offsets[i * 3 + 2] = (rand() - 0.5) * RAIN_BOX_RADIUS * 2;
      speeds[i] = 14 + rand() * 6;
    }
    return { offsets, speeds };
  }, []);

  const rainGeo = useMemo(() => new THREE.CylinderGeometry(0.01, 0.01, 0.65, 4), []);
  const rainMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#bdd0dc',
        transparent: true,
        opacity: 0.36,
        depthWrite: false
      }),
    []
  );

  useFrame((rootState, delta) => {
    const dt = Math.min(delta, 0.05);
    const elapsed = rootState.clock.elapsedTime;
    const state = useGameStore.getState();
    const { timeOfDay, weather, wind } = state.worldState;
    const tanNozActive = state.activeSpells.tanNozRemainingSec > 0;

    const sunElev = computeSunElevation(timeOfDay);
    const isDay = sunElev > 0;
    const dayFactor = Math.max(0, Math.min(1, sunElev));
    const nightFactor = isDay ? Math.max(0, 1 - dayFactor * 2.2) : 1.0;
    const duskFactor = Math.max(0, 1 - Math.abs(sunElev) * 3.2);

    // Sky zenith & horizon colors
    if (weather === 'clear') {
      zenithColorRef.current.copy(COLOR_ZENITH_CLEAR);
      horizonColorRef.current.copy(COLOR_HORIZON_CLEAR);
    } else if (weather === 'squall') {
      zenithColorRef.current.copy(COLOR_ZENITH_SQUALL);
      horizonColorRef.current.copy(COLOR_HORIZON_SQUALL);
    } else {
      zenithColorRef.current.copy(COLOR_ZENITH_MIST);
      horizonColorRef.current.copy(COLOR_HORIZON_MIST);
    }

    if (duskFactor > 0) {
      zenithColorRef.current.lerp(COLOR_DUSK_ZENITH, duskFactor * 0.55);
      horizonColorRef.current.lerp(COLOR_DUSK_HORIZON, duskFactor * 0.65);
    }

    zenithColorRef.current.lerp(COLOR_NIGHT_ZENITH, nightFactor * 0.92);
    horizonColorRef.current.lerp(COLOR_NIGHT_HORIZON, nightFactor * 0.9);
    scene.background = horizonColorRef.current;

    // Update sky dome uniforms & center dome on camera
    const windRad = wind.directionRad;
    const windSpeedScale = 0.004 + wind.speedKnots * 0.00055;
    windOffsetRef.current.x += Math.sin(windRad) * windSpeedScale * dt;
    windOffsetRef.current.y += Math.cos(windRad) * windSpeedScale * dt;

    const sunAzimuth = ((timeOfDay - 6) / 14) * Math.PI;
    if (isDay) {
      sunDirRef.current
        .set(-Math.cos(sunAzimuth) * 0.85, Math.max(0.08, Math.sin(sunAzimuth) * 0.8), 0.55)
        .normalize();
      if (weather !== 'clear') {
        sunColorRef.current
          .copy(COLOR_SUN_OVERCAST)
          .lerp(COLOR_SUN_LOW, duskFactor * 0.35);
      } else {
        sunColorRef.current
          .copy(COLOR_SUN_LOW)
          .lerp(COLOR_SUN_MIDDAY, Math.min(1, dayFactor * 1.4));
      }
    } else {
      sunDirRef.current.set(0.35, 0.55, 0.72).normalize();
      sunColorRef.current.copy(COLOR_MOON);
    }

    const cloudCoverage =
      weather === 'clear'
        ? 0.34
        : weather === 'mist'
          ? 0.66
          : weather === 'drizzle'
            ? 0.78
            : 0.92;

    if (skyMeshRef.current) {
      skyMeshRef.current.position.copy(camera.position);
    }
    skyMaterial.uniforms.uZenithColor.value.copy(zenithColorRef.current);
    skyMaterial.uniforms.uHorizonColor.value.copy(horizonColorRef.current);
    skyMaterial.uniforms.uSunDir.value.copy(sunDirRef.current);
    skyMaterial.uniforms.uSunColor.value.copy(sunColorRef.current);
    skyMaterial.uniforms.uTime.value = elapsed;
    skyMaterial.uniforms.uWindOffset.value.copy(windOffsetRef.current);
    skyMaterial.uniforms.uCloudCoverage.value = cloudCoverage;
    skyMaterial.uniforms.uNightFactor.value = nightFactor;
    skyMaterial.uniforms.uDuskFactor.value = duskFactor;

    // Exponential fog synced seamlessly to horizon
    if (fogRef.current) {
      const baseFog = WEATHER_FOG_DENSITY[weather] ?? 0.0095;
      const nightBoost = isDay ? 1.0 : 1.18;
      const spellScale = tanNozActive ? 0.52 : 1.0;
      fogRef.current.density = baseFog * nightBoost * spellScale;
      fogRef.current.color.copy(horizonColorRef.current);
    }

    // Scale IBL intensity gently with time of day & weather (0.50 - 0.68 in daylight)
    const weatherEnvTarget =
      weather === 'squall' ? 0.50 : weather === 'drizzle' ? 0.56 : weather === 'mist' ? 0.62 : 0.68;
    envIntensityRef.current = isDay ? THREE.MathUtils.lerp(0.50, weatherEnvTarget, dayFactor) : 0.16;
    if ('environmentIntensity' in scene) {
      (scene as THREE.Scene & { environmentIntensity: number }).environmentIntensity =
        envIntensityRef.current;
    }

    // Directional Sun / Moon light (0.85 - 1.25 weather-attenuated in daylight)
    if (dirLightRef.current) {
      const dist = 90;
      dirLightRef.current.position.set(
        camera.position.x + sunDirRef.current.x * dist,
        Math.max(12, sunDirRef.current.y * dist),
        camera.position.z + sunDirRef.current.z * dist
      );
      dirLightRef.current.target.position.set(camera.position.x, 0, camera.position.z);
      dirLightRef.current.target.updateMatrixWorld();

      if (isDay) {
        const weatherDirTarget =
          weather === 'squall' ? 0.85 : weather === 'drizzle' ? 0.98 : weather === 'mist' ? 1.10 : 1.25;
        dirLightRef.current.intensity = THREE.MathUtils.lerp(0.85, weatherDirTarget, dayFactor);
        dirLightRef.current.color.copy(sunColorRef.current);
      } else {
        dirLightRef.current.intensity = 0.42;
        dirLightRef.current.color.copy(COLOR_MOON);
      }
    }

    if (hemiLightRef.current) {
      const weatherHemiScale =
        weather === 'squall' ? 0.86 : weather === 'drizzle' ? 0.93 : 1.0;
      hemiLightRef.current.intensity = isDay
        ? THREE.MathUtils.lerp(0.48, 0.62 * weatherHemiScale, dayFactor)
        : 0.22;
      hemiLightRef.current.color.copy(isDay ? horizonColorRef.current : COLOR_MOON);
      hemiLightRef.current.groundColor.set(isDay ? '#2b3227' : '#0d151b');
    }

    // Update drifting volumetric mist billboards
    if (mistMeshRef.current) {
      const mistTargetOpacity =
        (weather === 'clear' ? 0.07 : weather === 'mist' ? 0.24 : weather === 'drizzle' ? 0.19 : 0.26) *
        (tanNozActive ? 0.45 : 1.0) *
        (isDay ? 1.0 : 0.72);
      mistMat.opacity = mistTargetOpacity;
      mistMat.color.copy(horizonColorRef.current).lerp(new THREE.Color('#dfe8ec'), 0.35);

      const wx = Math.sin(windRad);
      const wz = Math.cos(windRad);
      for (let i = 0; i < mistBanks.length; i++) {
        const b = mistBanks[i];
        const drift = Math.sin(elapsed * 0.14 * b.speed + b.phase) * 9.0;
        const px = b.baseX + wx * drift;
        const pz = b.baseZ + wz * drift;
        const py = b.baseY + Math.sin(elapsed * 0.25 + b.phase) * 0.45;

        dummy.position.set(px, py, pz);
        // Billboard horizontally toward camera
        const lookYaw = Math.atan2(camera.position.x - px, camera.position.z - pz);
        dummy.rotation.set(0, lookYaw, 0);
        dummy.scale.set(b.scaleX, b.scaleY, 1);
        dummy.updateMatrix();
        mistMeshRef.current.setMatrixAt(i, dummy.matrix);
      }
      mistMeshRef.current.instanceMatrix.needsUpdate = true;
    }

    // Crachin / Squall rain streaks around camera
    if (rainMeshRef.current) {
      const raining = weather === 'drizzle' || weather === 'squall';
      rainMeshRef.current.visible = raining;

      if (raining) {
        const slantX = Math.sin(windRad) * (weather === 'squall' ? 0.26 : 0.11);
        const slantZ = Math.cos(windRad) * (weather === 'squall' ? 0.26 : 0.11);
        const fallMult = weather === 'squall' ? 1.45 : 0.95;

        for (let i = 0; i < RAIN_COUNT; i++) {
          const i3 = i * 3;
          let y = rainSeeds.offsets[i3 + 1] - rainSeeds.speeds[i] * fallMult * dt;
          if (y < -2) {
            y += RAIN_BOX_HEIGHT;
          }
          rainSeeds.offsets[i3 + 1] = y;

          dummy.position.set(
            camera.position.x + rainSeeds.offsets[i3],
            camera.position.y - 4 + y,
            camera.position.z + rainSeeds.offsets[i3 + 2]
          );
          dummy.rotation.set(slantZ, 0, -slantX);
          dummy.scale.set(1, weather === 'squall' ? 1.35 : 0.9, 1);
          dummy.updateMatrix();
          rainMeshRef.current.setMatrixAt(i, dummy.matrix);
        }
        rainMeshRef.current.instanceMatrix.needsUpdate = true;
      }
    }
  });

  return (
    <>
      <fogExp2 ref={fogRef} attach="fog" args={['#829199', 0.0095]} />

      {/* Atmospheric Breton Sky Dome */}
      <mesh
        ref={skyMeshRef}
        name="breton-sky-dome"
        material={skyMaterial}
        frustumCulled={false}
        renderOrder={-10}
      >
        <sphereGeometry args={[430, 32, 20]} />
      </mesh>

      {/* Real Coastal HDRI Image-Based Lighting (IBL) */}
      <EnvErrorBoundary>
        <Suspense fallback={null}>
          <Environment files={hdrUrl} environmentIntensity={0.58} />
        </Suspense>
      </EnvErrorBoundary>

      <hemisphereLight ref={hemiLightRef} args={['#829199', '#2b3227', 0.56]} />
      <directionalLight
        ref={dirLightRef}
        position={[40, 55, 35]}
        intensity={1.08}
        castShadow
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
        shadow-bias={-0.0004}
        shadow-normalBias={0.03}
        shadow-camera-near={1}
        shadow-camera-far={200}
        shadow-camera-left={-80}
        shadow-camera-right={80}
        shadow-camera-top={80}
        shadow-camera-bottom={-80}
      />

      {/* Volumetric ground mist banks */}
      <instancedMesh
        ref={mistMeshRef}
        args={[mistGeo, mistMat, MIST_BANK_COUNT]}
        frustumCulled={false}
        renderOrder={2}
      />

      {/* Breton crachin & squall streaks */}
      <instancedMesh
        ref={rainMeshRef}
        args={[rainGeo, rainMat, RAIN_COUNT]}
        visible={false}
        frustumCulled={false}
      />
    </>
  );
}
