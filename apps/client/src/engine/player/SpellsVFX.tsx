import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { LANDMARK_COORDS, getTerrainHeight } from '@penn-ar-bed/shared';
import { useGameStore } from '../../state/gameStore';

const WISP_PARTICLE_COUNT = 10;

const SAFE_CHANNEL_POINTS: ReadonlyArray<[number, number]> = [
  [4, 22],
  [-1, 40],
  [-7, 58],
  [-13, 76],
  [-19, 94],
  [-23, 111],
  [-26, 125]
];

export function SpellsVFX() {
  const wispGroupRef = useRef<THREE.Group>(null);
  const wispCoreRef = useRef<THREE.Mesh>(null);
  const wispHaloRef = useRef<THREE.Mesh>(null);
  const wispRingRef = useRef<THREE.Group>(null);
  const wispLightRef = useRef<THREE.PointLight>(null);

  const gwelGroupRef = useRef<THREE.Group>(null);
  const pulseRingRef = useRef<THREE.Mesh>(null);
  const innerRuneRef = useRef<THREE.Mesh>(null);
  const steleHighlightRef = useRef<THREE.Group>(null);
  const bellHighlightRef = useRef<THREE.Group>(null);
  const channelGroupRef = useRef<THREE.Group>(null);

  const wispWorldPos = useRef(new THREE.Vector3());
  const wispTargetPos = useRef(new THREE.Vector3());
  const wispInitialized = useRef(false);

  const positions = useMemo(() => {
    const steleY = getTerrainHeight(LANDMARK_COORDS.stele.x, LANDMARK_COORDS.stele.z);
    const bellY = getTerrainHeight(LANDMARK_COORDS.bellShrine.x, LANDMARK_COORDS.bellShrine.z);
    return {
      stele: [LANDMARK_COORDS.stele.x, steleY + 2.85, LANDMARK_COORDS.stele.z] as [
        number,
        number,
        number
      ],
      bellShrine: [
        LANDMARK_COORDS.bellShrine.x,
        Math.max(0.25, bellY) + 2.25,
        LANDMARK_COORDS.bellShrine.z
      ] as [number, number, number]
    };
  }, []);

  const materials = useMemo(() => {
    const wispCore = new THREE.MeshBasicMaterial({
      color: '#d8fffb',
      fog: false
    });
    const wispAmberCore = new THREE.MeshBasicMaterial({
      color: '#ffd782',
      transparent: true,
      opacity: 0.78,
      fog: false,
      depthWrite: false
    });
    const wispHalo = new THREE.MeshBasicMaterial({
      color: '#73efe6',
      transparent: true,
      opacity: 0.3,
      blending: THREE.AdditiveBlending,
      fog: false,
      depthWrite: false
    });
    const wispMoteCyan = new THREE.MeshBasicMaterial({
      color: '#9cf7f0',
      transparent: true,
      opacity: 0.9,
      fog: false,
      depthWrite: false
    });
    const wispMoteAmber = new THREE.MeshBasicMaterial({
      color: '#ffcf70',
      transparent: true,
      opacity: 0.9,
      fog: false,
      depthWrite: false
    });

    const pulseRing = new THREE.MeshBasicMaterial({
      color: '#5cf0ff',
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      fog: false,
      depthWrite: false
    });
    const goldRune = new THREE.MeshBasicMaterial({
      color: '#ffd66e',
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      fog: false,
      depthWrite: false
    });
    const cyanRune = new THREE.MeshBasicMaterial({
      color: '#62f2ff',
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      fog: false,
      depthWrite: false
    });
    const beaconBeam = new THREE.MeshBasicMaterial({
      color: '#62f2ff',
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      fog: false,
      depthWrite: false
    });

    return {
      wispCore,
      wispAmberCore,
      wispHalo,
      wispMoteCyan,
      wispMoteAmber,
      pulseRing,
      goldRune,
      cyanRune,
      beaconBeam
    };
  }, []);

  const wispParticles = useMemo(() => {
    return Array.from({ length: WISP_PARTICLE_COUNT }, (_, idx) => {
      const angle = (idx / WISP_PARTICLE_COUNT) * Math.PI * 2;
      const radius = 0.16 + (idx % 2) * 0.05;
      const yOffset = ((idx % 3) - 1) * 0.045;
      return {
        angle,
        radius,
        yOffset,
        isAmber: idx % 3 === 0,
        size: idx % 2 === 0 ? 0.018 : 0.013
      };
    });
  }, []);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const t = state.clock.elapsedTime;
    const { phase, playerPos, activeSpells } = useGameStore.getState();

    // 1. Feu Follet (Tan-Noz)
    const tanActive = phase === 'playing' && activeSpells.tanNozRemainingSec > 0;
    if (wispGroupRef.current) {
      wispGroupRef.current.visible = tanActive;
      if (tanActive) {
        const orbitAngle = t * 0.95;
        wispTargetPos.current.set(
          playerPos[0] + Math.cos(orbitAngle) * 0.82,
          playerPos[1] + 0.72 + Math.sin(t * 2.4) * 0.14,
          playerPos[2] + Math.sin(orbitAngle) * 0.82
        );

        if (!wispInitialized.current) {
          wispWorldPos.current.copy(wispTargetPos.current);
          wispInitialized.current = true;
        } else {
          const smooth = 1 - Math.exp(-6.0 * dt);
          wispWorldPos.current.lerp(wispTargetPos.current, smooth);
        }

        wispGroupRef.current.position.copy(wispWorldPos.current);

        const fadeTail = Math.min(1, activeSpells.tanNozRemainingSec / 3.0);
        const pulse = 0.9 + 0.14 * Math.sin(t * 5.2) + 0.06 * Math.cos(t * 9.7);

        if (wispCoreRef.current) {
          const s = (0.85 + 0.2 * pulse) * fadeTail;
          wispCoreRef.current.scale.setScalar(s);
        }
        if (wispHaloRef.current) {
          const hs = (1.0 + 0.28 * Math.sin(t * 3.8)) * fadeTail;
          wispHaloRef.current.scale.setScalar(hs);
          materials.wispHalo.opacity = 0.32 * fadeTail;
        }
        if (wispRingRef.current) {
          wispRingRef.current.rotation.y = t * 2.2;
          wispRingRef.current.rotation.z = Math.sin(t * 1.4) * 0.32;
        }
        if (wispLightRef.current) {
          wispLightRef.current.intensity = 5.6 * pulse * fadeTail;
          wispLightRef.current.distance = 28;
        }
      } else {
        wispInitialized.current = false;
        if (wispLightRef.current) {
          wispLightRef.current.intensity = 0;
        }
      }
    }

    // 2. Vision Runique (Gwel-Ar-C'hoad)
    const gwelActive = phase === 'playing' && activeSpells.gwelRemainingSec > 0;
    if (gwelGroupRef.current) {
      gwelGroupRef.current.visible = gwelActive;
      if (gwelActive) {
        const fadeTail = Math.min(1, activeSpells.gwelRemainingSec / 2.5);

        if (pulseRingRef.current) {
          const cycle = (t * 0.42) % 1;
          const radiusScale = 1 + cycle * 14.5;
          pulseRingRef.current.position.set(playerPos[0], playerPos[1] - 0.55, playerPos[2]);
          pulseRingRef.current.scale.set(radiusScale, radiusScale, 1);
          materials.pulseRing.opacity = (1 - cycle) * 0.52 * fadeTail;
        }

        if (innerRuneRef.current) {
          innerRuneRef.current.position.set(playerPos[0], playerPos[1] - 0.52, playerPos[2]);
          innerRuneRef.current.rotation.z = t * 0.8;
          materials.goldRune.opacity = (0.65 + 0.2 * Math.sin(t * 4)) * fadeTail;
        }

        if (steleHighlightRef.current) {
          steleHighlightRef.current.rotation.y = t * 1.1;
          steleHighlightRef.current.position.y =
            positions.stele[1] + Math.sin(t * 2.1) * 0.18;
        }

        if (bellHighlightRef.current) {
          bellHighlightRef.current.rotation.y = -t * 1.25;
          bellHighlightRef.current.position.y =
            positions.bellShrine[1] + Math.cos(t * 2.0) * 0.22;
        }

        if (channelGroupRef.current) {
          const children = channelGroupRef.current.children;
          for (let i = 0; i < children.length; i++) {
            const beacon = children[i];
            beacon.position.y = 0.68 + Math.sin(t * 2.2 + i * 0.8) * 0.12;
            beacon.rotation.y = t * 1.3 + i * 0.5;
          }
        }
      }
    }
  });

  return (
    <group name="spells-vfx">
      {/* Feu Follet (Tan-Noz) */}
      <group ref={wispGroupRef} visible={false} name="spell-tan-noz-wisp">
        <mesh ref={wispCoreRef} material={materials.wispCore}>
          <sphereGeometry args={[0.075, 14, 14]} />
        </mesh>
        <mesh material={materials.wispAmberCore}>
          <sphereGeometry args={[0.052, 12, 12]} />
        </mesh>
        <mesh ref={wispHaloRef} material={materials.wispHalo}>
          <sphereGeometry args={[0.17, 14, 14]} />
        </mesh>
        <group ref={wispRingRef}>
          {wispParticles.map((p, idx) => (
            <mesh
              key={`wisp-mote-${idx}`}
              position={[Math.cos(p.angle) * p.radius, p.yOffset, Math.sin(p.angle) * p.radius]}
              material={p.isAmber ? materials.wispMoteAmber : materials.wispMoteCyan}
            >
              <sphereGeometry args={[p.size, 6, 6]} />
            </mesh>
          ))}
        </group>
        <pointLight
          ref={wispLightRef}
          color="#a8f5eb"
          intensity={0}
          distance={28}
          decay={1.35}
          castShadow={false}
        />
      </group>

      {/* Vision Runique (Gwel-Ar-C'hoad) */}
      <group ref={gwelGroupRef} visible={false} name="spell-gwel-ar-choad">
        {/* Expanding translucent pulse ring around player */}
        <mesh
          ref={pulseRingRef}
          rotation={[-Math.PI / 2, 0, 0]}
          material={materials.pulseRing}
        >
          <ringGeometry args={[0.88, 1.0, 48]} />
        </mesh>
        <mesh
          ref={innerRuneRef}
          rotation={[-Math.PI / 2, 0, 0]}
          material={materials.goldRune}
        >
          <ringGeometry args={[1.38, 1.48, 32]} />
        </mesh>

        {/* Highlight above Runic Stele */}
        <group
          ref={steleHighlightRef}
          position={positions.stele}
          name="gwel-stele-highlight"
        >
          <mesh rotation={[Math.PI / 2, 0, 0]} material={materials.cyanRune}>
            <torusGeometry args={[0.72, 0.035, 8, 28]} />
          </mesh>
          <mesh rotation={[0, 0, Math.PI / 4]} material={materials.goldRune}>
            <octahedronGeometry args={[0.24, 0]} />
          </mesh>
          <mesh position={[0, -0.9, 0]} material={materials.beaconBeam}>
            <cylinderGeometry args={[0.18, 0.45, 2.4, 12, 1, true]} />
          </mesh>
        </group>

        {/* Highlight above Bell Shrine */}
        <group
          ref={bellHighlightRef}
          position={positions.bellShrine}
          name="gwel-bell-shrine-highlight"
        >
          <mesh rotation={[Math.PI / 2, 0, 0]} material={materials.goldRune}>
            <torusGeometry args={[1.1, 0.05, 8, 32]} />
          </mesh>
          <mesh rotation={[Math.PI / 2, 0, 0]} material={materials.cyanRune}>
            <torusGeometry args={[0.7, 0.035, 8, 24]} />
          </mesh>
          <mesh material={materials.goldRune}>
            <octahedronGeometry args={[0.32, 0]} />
          </mesh>
          <mesh position={[0, -0.6, 0]} material={materials.beaconBeam}>
            <cylinderGeometry args={[0.28, 0.75, 4.0, 14, 1, true]} />
          </mesh>
        </group>

        {/* Safe channel beacons between Porzh-Gwenn and Îlot de la Cloche */}
        <group ref={channelGroupRef} name="gwel-safe-channel-beacons">
          {SAFE_CHANNEL_POINTS.map(([bx, bz], idx) => (
            <group key={`channel-beacon-${idx}`} position={[bx, 0.68, bz]}>
              <mesh material={idx % 2 === 0 ? materials.cyanRune : materials.goldRune}>
                <octahedronGeometry args={[0.26, 0]} />
              </mesh>
              <mesh position={[0, -0.45, 0]} rotation={[-Math.PI / 2, 0, 0]} material={materials.cyanRune}>
                <ringGeometry args={[0.62, 0.78, 20]} />
              </mesh>
            </group>
          ))}
        </group>
      </group>
    </group>
  );
}
