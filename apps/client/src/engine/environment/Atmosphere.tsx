import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import type { WeatherType } from '@penn-ar-bed/shared';
import { useGameStore } from '../../state/gameStore';

const RAIN_COUNT = 750;
const RAIN_BOX_RADIUS = 24;
const RAIN_BOX_HEIGHT = 18;

const WEATHER_FOG_DENSITY: Record<WeatherType, number> = {
  clear: 0.004,
  mist: 0.0125,
  drizzle: 0.0155,
  squall: 0.022
};

const COLOR_DAY_CLEAR = new THREE.Color('#86a3b5');
const COLOR_DAY_MIST = new THREE.Color('#7f9097');
const COLOR_DAY_SQUALL = new THREE.Color('#475761');
const COLOR_DUSK = new THREE.Color('#6f585d');
const COLOR_NIGHT = new THREE.Color('#0c1318');
const COLOR_SUN_MIDDAY = new THREE.Color('#fff1d6');
const COLOR_SUN_LOW = new THREE.Color('#f7a96d');
const COLOR_MOON = new THREE.Color('#7fa2c9');

function computeSunElevation(timeOfDay: number): number {
  // Peak around 13:00, horizon around 6:00 & 20:00
  const phase = ((timeOfDay - 6) / 14) * Math.PI;
  if (timeOfDay >= 6 && timeOfDay <= 20) {
    return Math.sin(phase);
  }
  return -0.25;
}

export function Atmosphere() {
  const { scene, camera } = useThree();
  const dirLightRef = useRef<THREE.DirectionalLight>(null);
  const hemiLightRef = useRef<THREE.HemisphereLight>(null);
  const fogRef = useRef<THREE.FogExp2>(null);
  const rainMeshRef = useRef<THREE.InstancedMesh>(null);

  const skyColorRef = useRef(new THREE.Color('#7f9097'));
  const tmpColor = useMemo(() => new THREE.Color(), []);
  const dummy = useMemo(() => new THREE.Object3D(), []);

  // Deterministic initial raindrop offsets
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
      speeds[i] = 13 + rand() * 6;
    }
    return { offsets, speeds };
  }, []);

  const rainGeo = useMemo(() => new THREE.CylinderGeometry(0.012, 0.012, 0.55, 4), []);
  const rainMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#b7cad6',
        transparent: true,
        opacity: 0.42,
        depthWrite: false
      }),
    []
  );

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const state = useGameStore.getState();
    const { timeOfDay, weather, wind } = state.worldState;
    const tanNozActive = state.activeSpells.tanNozRemainingSec > 0;

    const sunElev = computeSunElevation(timeOfDay);
    const isDay = sunElev > 0;
    const dayFactor = Math.max(0, Math.min(1, sunElev));
    const twilightFactor = Math.max(0, 1 - Math.abs(sunElev) * 3.5);

    // Base sky color by weather & time of day
    if (weather === 'clear') {
      tmpColor.copy(COLOR_DAY_CLEAR);
    } else if (weather === 'squall') {
      tmpColor.copy(COLOR_DAY_SQUALL);
    } else {
      tmpColor.copy(COLOR_DAY_MIST);
    }

    if (twilightFactor > 0) {
      tmpColor.lerp(COLOR_DUSK, twilightFactor * 0.55);
    }
    if (!isDay) {
      tmpColor.lerp(COLOR_NIGHT, 0.92);
    } else {
      tmpColor.lerp(COLOR_NIGHT, (1 - dayFactor) * 0.55);
    }

    skyColorRef.current.copy(tmpColor);
    scene.background = skyColorRef.current;

    // Fog density reacts to weather and Tan-Noz fog-piercing spell
    if (fogRef.current) {
      const baseFog = WEATHER_FOG_DENSITY[weather] ?? 0.012;
      const nightBoost = isDay ? 1.0 : 1.15;
      const spellScale = tanNozActive ? 0.52 : 1.0;
      fogRef.current.density = baseFog * nightBoost * spellScale;
      fogRef.current.color.copy(skyColorRef.current);
    }

    // Directional Sun / Moon light
    if (dirLightRef.current) {
      const sunAzimuth = ((timeOfDay - 6) / 14) * Math.PI;
      if (isDay) {
        const sunX = -Math.cos(sunAzimuth) * 75;
        const sunY = Math.max(10, Math.sin(sunAzimuth) * 65);
        const sunZ = 35;
        dirLightRef.current.position.set(
          camera.position.x + sunX,
          sunY,
          camera.position.z + sunZ
        );
        dirLightRef.current.target.position.set(camera.position.x, 0, camera.position.z);
        dirLightRef.current.target.updateMatrixWorld();

        const weatherAtten = weather === 'squall' ? 0.45 : weather === 'drizzle' ? 0.65 : 1.0;
        dirLightRef.current.intensity = (0.45 + 1.45 * dayFactor) * weatherAtten;
        dirLightRef.current.color
          .copy(COLOR_SUN_LOW)
          .lerp(COLOR_SUN_MIDDAY, Math.min(1, dayFactor * 1.3));
      } else {
        dirLightRef.current.position.set(
          camera.position.x + 35,
          48,
          camera.position.z - 25
        );
        dirLightRef.current.target.position.set(camera.position.x, 0, camera.position.z);
        dirLightRef.current.target.updateMatrixWorld();
        dirLightRef.current.intensity = 0.34;
        dirLightRef.current.color.copy(COLOR_MOON);
      }
    }

    if (hemiLightRef.current) {
      hemiLightRef.current.intensity = isDay ? 0.48 + 0.32 * dayFactor : 0.24;
      hemiLightRef.current.color.copy(isDay ? skyColorRef.current : COLOR_MOON);
      hemiLightRef.current.groundColor.set(isDay ? '#2e3832' : '#0f161b');
    }

    // Crachin / Squall rain streaks around camera
    if (rainMeshRef.current) {
      const raining = weather === 'drizzle' || weather === 'squall';
      rainMeshRef.current.visible = raining;

      if (raining) {
        const windSpeedFactor = weather === 'squall' ? 1.7 : 0.75;
        const slantX = Math.sin(wind.directionRad) * windSpeedFactor * 2.2;
        const slantZ = Math.cos(wind.directionRad) * windSpeedFactor * 2.2;
        const tiltAngle = weather === 'squall' ? 0.28 : 0.14;
        rainMat.opacity = weather === 'squall' ? 0.56 : 0.36;

        const { offsets, speeds } = rainSeeds;
        const camX = camera.position.x;
        const camY = camera.position.y;
        const camZ = camera.position.z;

        for (let i = 0; i < RAIN_COUNT; i++) {
          const idx = i * 3;
          offsets[idx] += slantX * dt;
          offsets[idx + 1] -= speeds[i] * dt;
          offsets[idx + 2] += slantZ * dt;

          if (offsets[idx + 1] < -2) {
            offsets[idx + 1] += RAIN_BOX_HEIGHT;
          }
          if (offsets[idx] > RAIN_BOX_RADIUS) offsets[idx] -= RAIN_BOX_RADIUS * 2;
          if (offsets[idx] < -RAIN_BOX_RADIUS) offsets[idx] += RAIN_BOX_RADIUS * 2;
          if (offsets[idx + 2] > RAIN_BOX_RADIUS) offsets[idx + 2] -= RAIN_BOX_RADIUS * 2;
          if (offsets[idx + 2] < -RAIN_BOX_RADIUS) offsets[idx + 2] += RAIN_BOX_RADIUS * 2;

          dummy.position.set(camX + offsets[idx], camY + offsets[idx + 1] - 4, camZ + offsets[idx + 2]);
          dummy.rotation.set(tiltAngle * Math.cos(wind.directionRad), 0, -tiltAngle * Math.sin(wind.directionRad));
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
      <color attach="background" args={['#7f9097']} />
      <fogExp2 ref={fogRef} attach="fog" args={['#7f9097', 0.012]} />

      <hemisphereLight ref={hemiLightRef} args={['#96aebc', '#2d3933', 0.65]} />

      <directionalLight
        ref={dirLightRef}
        position={[-40, 42, 25]}
        intensity={1.5}
        castShadow
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
        shadow-camera-near={2}
        shadow-camera-far={180}
        shadow-camera-left={-65}
        shadow-camera-right={65}
        shadow-camera-top={65}
        shadow-camera-bottom={-65}
        shadow-bias={-0.0004}
      />

      <instancedMesh
        ref={rainMeshRef}
        args={[rainGeo, rainMat, RAIN_COUNT]}
        frustumCulled={false}
        visible={false}
      />
    </>
  );
}
