import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import {
  DEFAULT_WAVE_SPECTRUM,
  getSeaScaleForWeather,
  getTerrainHeight,
  type WeatherType
} from '@penn-ar-bed/shared';
import { useGameStore } from '../../state/gameStore';

const OCEAN_WIDTH = 360;
const OCEAN_DEPTH = 380;
const OCEAN_CENTER_Z = 45;
const SEGMENTS_X = 180;
const SEGMENTS_Z = 190;

const WEATHER_FOG_DENSITY: Record<WeatherType, number> = {
  clear: 0.0032,
  mist: 0.0095,
  drizzle: 0.0115,
  squall: 0.0165
};

const COLOR_DAY_CLEAR = new THREE.Color('#9cb4c2');
const COLOR_DAY_MIST = new THREE.Color('#829199');
const COLOR_DAY_SQUALL = new THREE.Color('#4a5861');
const COLOR_DUSK = new THREE.Color('#b0775e');
const COLOR_NIGHT = new THREE.Color('#13202c');
const COLOR_SUN_MIDDAY = new THREE.Color('#e2e8ea');
const COLOR_SUN_LOW = new THREE.Color('#e3a274');
const COLOR_MOON = new THREE.Color('#7fa2c9');

const COLOR_DEEP_DAY = new THREE.Color('#0d2b38');
const COLOR_DEEP_NIGHT = new THREE.Color('#061219');
const COLOR_SHALLOW_DAY = new THREE.Color('#1f6b6c');
const COLOR_SHALLOW_NIGHT = new THREE.Color('#0c282c');

function computeSunElevation(timeOfDay: number): number {
  const phase = ((timeOfDay - 6) / 14) * Math.PI;
  if (timeOfDay >= 6 && timeOfDay <= 20) {
    return Math.sin(phase);
  }
  return -0.25;
}

const OCEAN_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uSeaScale;
  uniform vec2 uWaveDir[5];
  uniform vec4 uWaveParams[5];
  uniform float uTideHeight;

  attribute float aTerrainY;

  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying float vWaterDepth;
  varying float vWaveHeight;
  varying float vSlopeFactor;

  const float PI = 3.14159265359;
  const float GRAVITY = 9.81;
  const float WAVE_COUNT = 5.0;

  void main() {
    vec4 baseWorld = modelMatrix * vec4(position, 1.0);
    vec2 baseXZ = baseWorld.xz;

    vec3 disp = vec3(0.0);
    float nxAcc = 0.0;
    float nyAcc = 0.0;
    float nzAcc = 0.0;

    for (int i = 0; i < 5; i++) {
      vec2 dirRaw = uWaveDir[i];
      float dirLen = length(dirRaw);
      vec2 dir = dirLen > 0.00001 ? dirRaw / dirLen : vec2(0.0, -1.0);

      vec4 wp = uWaveParams[i];
      float amp = wp.x * uSeaScale;
      float wavelength = wp.y;
      float steepness = wp.z;
      float speed = wp.w;

      if (amp > 0.00001 && wavelength > 0.00001) {
        float k = (2.0 * PI) / wavelength;
        float omega = sqrt(GRAVITY * k) * speed;
        float denom = k * amp * WAVE_COUNT;
        float Q = denom > 0.000001 ? min(steepness, 1.0) / denom : 0.0;
        float theta = k * dot(dir, baseXZ) - omega * uTime;
        float cosTheta = cos(theta);
        float sinTheta = sin(theta);

        disp.x += Q * amp * dir.x * cosTheta;
        disp.z += Q * amp * dir.y * cosTheta;
        disp.y += amp * sinTheta;

        nxAcc += dir.x * k * amp * cosTheta;
        nyAcc += Q * k * amp * sinTheta;
        nzAcc += dir.y * k * amp * cosTheta;
      }
    }

    vec3 displacedWorld = vec3(
      baseWorld.x + disp.x,
      baseWorld.y + disp.y + uTideHeight,
      baseWorld.z + disp.z
    );

    vec3 rawNormal = vec3(-nxAcc, 1.0 - nyAcc, -nzAcc);
    float nLen = length(rawNormal);
    vec3 analyticNormal = nLen > 0.00001 ? rawNormal / nLen : vec3(0.0, 1.0, 0.0);

    vWorldPos = displacedWorld;
    vec3 worldN = (modelMatrix * vec4(analyticNormal, 0.0)).xyz;
    float wnLen = length(worldN);
    vWorldNormal = wnLen > 0.00001 ? worldN / wnLen : vec3(0.0, 1.0, 0.0);
    vWaterDepth = displacedWorld.y - aTerrainY;
    vWaveHeight = disp.y;
    vSlopeFactor = clamp(1.0 - analyticNormal.y, 0.0, 1.0);

    gl_Position = projectionMatrix * viewMatrix * vec4(displacedWorld, 1.0);
  }
`;

const OCEAN_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uSeaScale;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSkyColor;
  uniform vec3 uDeepColor;
  uniform vec3 uShallowColor;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform float uGwelVision;

  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying float vWaterDepth;
  varying float vWaveHeight;
  varying float vSlopeFactor;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
      v += a * valueNoise(p);
      p = p * 2.03 + vec2(17.1, 31.7);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 toCam = cameraPosition - vWorldPos;
    float dist = length(toCam);
    vec3 V = dist > 0.0001 ? toCam / dist : vec3(0.0, 1.0, 0.0);
    vec3 L = length(uSunDir) > 0.0001 ? normalize(uSunDir) : vec3(0.0, 1.0, 0.0);

    // Subtle capillary surface micro-ripples attenuated over distance
    float rippleFade = 1.0 - smoothstep(18.0, 110.0, dist);
    vec2 uvA = vWorldPos.xz * 0.42 + vec2(uTime * 0.19, -uTime * 0.13);
    vec2 uvB = vWorldPos.xz * 0.95 + vec2(-uTime * 0.24, uTime * 0.17);
    float rA = valueNoise(uvA) - 0.5;
    float rB = valueNoise(uvB) - 0.5;
    vec3 N = normalize(
      vWorldNormal + vec3(rA * 0.12 + rB * 0.07, 0.0, rB * 0.12 - rA * 0.07) * rippleFade
    );

    float ndotv = clamp(dot(N, V), 0.0, 1.0);
    float ndotl = max(dot(N, L), 0.0);

    // Schlick Fresnel without pow(0, ...) NaN risk
    float oneMinusNdotV = 1.0 - ndotv;
    float fresnel5 = oneMinusNdotV * oneMinusNdotV;
    fresnel5 = fresnel5 * fresnel5 * oneMinusNdotV;
    float fresnel = 0.025 + 0.975 * fresnel5;

    // Water depth color blend (shallow turquoise to deep Atlantic slate)
    float depthClamped = max(vWaterDepth, 0.0);
    float depthFactor = 1.0 - exp(-depthClamped * 0.26);
    vec3 waterBody = mix(uShallowColor, uDeepColor, depthFactor);

    // Diffuse sky & directional irradiance
    float sunLum = clamp(dot(uSunColor, vec3(0.299, 0.587, 0.114)), 0.05, 1.5);
    vec3 diffuseWater = waterBody * (0.45 * uSkyColor + 0.55 * (uSkyColor * 0.4 + uSunColor * ndotl));

    // Subsurface turquoise scattering on backlit / raised wave crests
    float crestFactor = smoothstep(0.02, 0.55, vWaveHeight / max(uSeaScale, 0.35));
    float forwardScatter = max(dot(V, -L), 0.0);
    float scatterIntensity = crestFactor * (0.35 + 0.65 * forwardScatter * forwardScatter * forwardScatter);
    vec3 sssColor = vec3(0.05, 0.46, 0.48) * (0.35 + 0.65 * sunLum);
    vec3 waterLit = diffuseWater + sssColor * scatterIntensity * (0.4 + 0.6 * vSlopeFactor);

    // Sky reflection gradient
    vec3 R = reflect(-V, N);
    float skyElev = clamp(R.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 zenithColor = uSkyColor * vec3(0.82, 0.9, 1.02);
    vec3 reflectedSky = mix(uFogColor, zenithColor, smoothstep(0.45, 0.95, skyElev));

    vec3 color = mix(waterLit, reflectedSky, clamp(fresnel * 0.85, 0.0, 0.92));

    // Specular sun / moon glint
    vec3 H = normalize(L + V);
    float ndoth = max(dot(N, H), 0.0001);
    float specSharp = pow(ndoth, 220.0) * 1.45;
    float specBroad = pow(ndoth, 28.0) * 0.14;
    color += uSunColor * (specSharp + specBroad) * smoothstep(0.0, 0.15, L.y + 0.1);

    // Crest whitecaps
    float foamNoise = fbm(vWorldPos.xz * 0.35 + vec2(uTime * 0.16, -uTime * 0.11));
    float crestWhitecap = smoothstep(0.26, 0.62, vSlopeFactor + crestFactor * 0.38);
    crestWhitecap *= smoothstep(0.32, 0.72, foamNoise + 0.22 * uSeaScale);

    // Shoreline & reef foam where (waterY - aTerrainY) < 0.75
    float shoreBand = 1.0 - smoothstep(0.0, 0.75, depthClamped);
    float shoreCut = smoothstep(-0.22, 0.03, vWaterDepth);
    float surfWave = 0.5 + 0.5 * sin(depthClamped * 14.0 - uTime * 2.5 + foamNoise * 4.5);
    float shoreFoam = shoreBand * shoreCut * smoothstep(0.18, 0.78, surfWave * 0.65 + foamNoise * 0.65);

    float totalFoam = clamp(max(crestWhitecap * 0.85, shoreFoam), 0.0, 1.0);
    vec3 foamColor = mix(uSkyColor * 0.55 + vec3(0.45), vec3(0.88, 0.93, 0.95), 0.65) *
      clamp(0.45 + 0.65 * sunLum, 0.35, 1.15);
    color = mix(color, foamColor, totalFoam);

    // Vision Runique (Gwel-Ar-C'hoad) subtle underwater shoal & reef channel highlight
    if (uGwelVision > 0.001 && vWaterDepth > -0.1 && vWaterDepth < 3.4) {
      float shoalBand = smoothstep(3.4, 0.4, depthClamped) * smoothstep(-0.1, 0.15, vWaterDepth);
      float contour = 0.5 + 0.5 * sin(depthClamped * 9.0 - uTime * 1.8);
      float pulse = 0.55 + 0.45 * sin(uTime * 2.2 + vWorldPos.x * 0.15 + vWorldPos.z * 0.15);
      vec3 runeGlow = vec3(0.18, 0.82, 0.78) * shoalBand * (0.3 + 0.7 * contour) * pulse * uGwelVision;
      color += runeGlow * 0.42;
    }

    // Exponential fog matching Atmosphere.tsx (exp(-pow(dist * uFogDensity, 2.0)))
    float fogArg = dist * uFogDensity;
    float fogFactor = clamp(1.0 - exp(-(fogArg * fogArg)), 0.0, 1.0);
    color = mix(color, uFogColor, fogFactor);

    // Smooth wet-shore alpha edge & semi-translucent shallows
    float shoreAlpha = smoothstep(-0.08, 0.07, vWaterDepth);
    float baseAlpha = mix(0.64, 0.96, clamp(depthFactor + fresnel * 0.45, 0.0, 1.0));
    float alpha = clamp(mix(baseAlpha, 0.97, totalFoam) * shoreAlpha, 0.0, 1.0);

    gl_FragColor = vec4(color, alpha);
  }
`;

export function Ocean() {
  const { scene } = useThree();
  const gwelBlendRef = useRef<number>(0);

  const tmpSkyColor = useMemo(() => new THREE.Color('#829199'), []);
  const tmpSunColor = useMemo(() => new THREE.Color('#e2e8ea'), []);
  const tmpDeepColor = useMemo(() => new THREE.Color('#0d2b38'), []);
  const tmpShallowColor = useMemo(() => new THREE.Color('#1f6b6c'), []);
  const tmpSunDir = useMemo(() => new THREE.Vector3(-0.5, 0.65, 0.45).normalize(), []);

  const geometry = useMemo(() => {
    const geom = new THREE.PlaneGeometry(OCEAN_WIDTH, OCEAN_DEPTH, SEGMENTS_X, SEGMENTS_Z);
    geom.rotateX(-Math.PI / 2);
    geom.translate(0, 0, OCEAN_CENTER_Z);

    const pos = geom.attributes.position as THREE.BufferAttribute;
    const terrainHeights = new Float32Array(pos.count);

    for (let i = 0; i < pos.count; i++) {
      const worldX = pos.getX(i);
      const worldZ = pos.getZ(i);
      terrainHeights[i] = getTerrainHeight(worldX, worldZ);
    }

    geom.setAttribute('aTerrainY', new THREE.Float32BufferAttribute(terrainHeights, 1));
    return geom;
  }, []);

  const material = useMemo(() => {
    const waveDirs = DEFAULT_WAVE_SPECTRUM.map((w) =>
      new THREE.Vector2(w.dirX, w.dirZ).normalize()
    );
    const waveParams = DEFAULT_WAVE_SPECTRUM.map(
      (w) => new THREE.Vector4(w.amplitude, w.wavelength, w.steepness, w.speed)
    );

    return new THREE.ShaderMaterial({
      vertexShader: OCEAN_VERTEX_SHADER,
      fragmentShader: OCEAN_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: true,
      side: THREE.FrontSide,
      uniforms: {
        uTime: { value: 0 },
        uSeaScale: { value: getSeaScaleForWeather(useGameStore.getState().worldState.weather) },
        uWaveDir: { value: waveDirs },
        uWaveParams: { value: waveParams },
        uSunDir: { value: new THREE.Vector3(-0.5, 0.65, 0.45).normalize() },
        uSunColor: { value: new THREE.Color('#e2e8ea') },
        uSkyColor: { value: new THREE.Color('#829199') },
        uDeepColor: { value: new THREE.Color('#0d2b38') },
        uShallowColor: { value: new THREE.Color('#1f6b6c') },
        uFogColor: { value: new THREE.Color('#829199') },
        uFogDensity: { value: 0.0125 },
        uTideHeight: { value: 0.15 },
        uGwelVision: { value: 0.0 }
      }
    });
  }, []);

  useEffect(() => {
    return () => {
      geometry.dispose();
      material.dispose();
    };
  }, [geometry, material]);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1);
    const storeState = useGameStore.getState();
    const { weather, timeOfDay, tideHeight, fogDensity } = storeState.worldState;
    const tanNozActive = storeState.activeSpells.tanNozRemainingSec > 0;
    const gwelActive = storeState.activeSpells.gwelRemainingSec > 0;

    const seaScale = getSeaScaleForWeather(weather);

    const targetGwel = gwelActive ? 1.0 : 0.0;
    gwelBlendRef.current = THREE.MathUtils.lerp(
      gwelBlendRef.current,
      targetGwel,
      1 - Math.exp(-dt * 4.5)
    );

    const sunElev = computeSunElevation(timeOfDay);
    const isDay = sunElev > 0;
    const dayFactor = Math.max(0, Math.min(1, sunElev));
    const twilightFactor = Math.max(0, 1 - Math.abs(sunElev) * 3.5);

    // Sky color synchronized with Atmosphere.tsx
    if (weather === 'clear') {
      tmpSkyColor.copy(COLOR_DAY_CLEAR);
    } else if (weather === 'squall') {
      tmpSkyColor.copy(COLOR_DAY_SQUALL);
    } else {
      tmpSkyColor.copy(COLOR_DAY_MIST);
    }

    if (twilightFactor > 0) {
      tmpSkyColor.lerp(COLOR_DUSK, twilightFactor * 0.55);
    }
    if (!isDay) {
      tmpSkyColor.lerp(COLOR_NIGHT, 0.92);
    } else {
      tmpSkyColor.lerp(COLOR_NIGHT, (1 - dayFactor) * 0.55);
    }

    // Sun / Moon direction & color synchronized with Atmosphere.tsx
    if (isDay) {
      const sunAzimuth = ((timeOfDay - 6) / 14) * Math.PI;
      const sunX = -Math.cos(sunAzimuth) * 75;
      const sunY = Math.max(10, Math.sin(sunAzimuth) * 65);
      const sunZ = 35;
      tmpSunDir.set(sunX, sunY, sunZ).normalize();

      const weatherAtten = weather === 'squall' ? 0.55 : weather === 'drizzle' ? 0.72 : weather === 'mist' ? 0.88 : 1.0;
      const sunIntensity = (0.55 + 0.55 * dayFactor) * weatherAtten;
      if (weather !== 'clear') {
        tmpSunColor
          .copy(COLOR_SUN_MIDDAY)
          .lerp(COLOR_SUN_LOW, twilightFactor * 0.35)
          .multiplyScalar(sunIntensity);
      } else {
        tmpSunColor
          .copy(COLOR_SUN_LOW)
          .lerp(COLOR_SUN_MIDDAY, Math.min(1, dayFactor * 1.3))
          .multiplyScalar(sunIntensity);
      }
    } else {
      tmpSunDir.set(35, 48, -25).normalize();
      tmpSunColor.copy(COLOR_MOON).multiplyScalar(0.42);
    }

    // Deep & shallow ocean palette adapts smoothly between day and night
    const waterDayMix = isDay ? 0.35 + 0.65 * dayFactor : 0.0;
    tmpDeepColor.copy(COLOR_DEEP_NIGHT).lerp(COLOR_DEEP_DAY, waterDayMix);
    tmpShallowColor.copy(COLOR_SHALLOW_NIGHT).lerp(COLOR_SHALLOW_DAY, waterDayMix);

    // Match Atmosphere.tsx exponential fog color & density
    let activeFogDensity: number;
    if (scene.fog instanceof THREE.FogExp2) {
      activeFogDensity = scene.fog.density;
      material.uniforms.uFogColor.value.copy(scene.fog.color);
    } else {
      const baseFog = WEATHER_FOG_DENSITY[weather] ?? fogDensity ?? 0.0125;
      const nightBoost = isDay ? 1.0 : 1.15;
      const spellScale = tanNozActive ? 0.52 : 1.0;
      activeFogDensity = baseFog * nightBoost * spellScale;
      material.uniforms.uFogColor.value.copy(tmpSkyColor);
    }

    material.uniforms.uTime.value = state.clock.elapsedTime;
    material.uniforms.uSeaScale.value = seaScale;
    material.uniforms.uSunDir.value.copy(tmpSunDir);
    material.uniforms.uSunColor.value.copy(tmpSunColor);
    material.uniforms.uSkyColor.value.copy(tmpSkyColor);
    material.uniforms.uDeepColor.value.copy(tmpDeepColor);
    material.uniforms.uShallowColor.value.copy(tmpShallowColor);
    material.uniforms.uFogDensity.value = activeFogDensity;
    material.uniforms.uTideHeight.value = tideHeight;
    material.uniforms.uGwelVision.value = gwelBlendRef.current;
  });

  return (
    <mesh
      name="gerstner-ocean"
      geometry={geometry}
      material={material}
      frustumCulled={false}
    />
  );
}
