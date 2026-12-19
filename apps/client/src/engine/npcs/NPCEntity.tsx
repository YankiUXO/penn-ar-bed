import { useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Html } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { CapsuleCollider, RigidBody } from '@react-three/rapier';
import { LANDMARK_COORDS, getTerrainHeight } from '@penn-ar-bed/shared';
import { useGameStore } from '../../state/gameStore';
import type { InteractionTarget } from '../player/InteractionRay';

export type NpcId = 'yannig_ar_bleiz' | 'katell_ar_gwern';

export interface NPCEntityProps {
  npcId: NpcId;
}

interface NpcVisualConfig {
  name: string;
  role: string;
  x: number;
  z: number;
  defaultYaw: number;
  interactionLabel: string;
}

const NPC_CONFIGS: Record<NpcId, NpcVisualConfig> = {
  yannig_ar_bleiz: {
    name: 'Yannig ar Bleiz',
    role: 'Charpentier de marine',
    x: LANDMARK_COORDS.yannig.x,
    z: LANDMARK_COORDS.yannig.z,
    defaultYaw: -0.75,
    interactionLabel: 'Parler à Yannig ar Bleiz'
  },
  katell_ar_gwern: {
    name: 'Katell ar Gwern',
    role: 'Herboriste des landes',
    x: LANDMARK_COORDS.katell.x,
    z: LANDMARK_COORDS.katell.z,
    defaultYaw: 0.95,
    interactionLabel: 'Parler à Katell ar Gwern'
  }
};

function lerpAngle(current: number, target: number, alpha: number): number {
  const diff = Math.atan2(Math.sin(target - current), Math.cos(target - current));
  return current + diff * alpha;
}

export function NPCEntity({ npcId }: NPCEntityProps) {
  const config = NPC_CONFIGS[npcId];

  const worldPos = useMemo<[number, number, number]>(() => {
    const y = getTerrainHeight(config.x, config.z);
    return [config.x, y, config.z];
  }, [config.x, config.z]);

  const interactionTarget = useMemo<InteractionTarget>(
    () => ({
      kind: 'npc',
      npcId,
      label: config.interactionLabel
    }),
    [npcId, config.interactionLabel]
  );

  const rootGroupRef = useRef<THREE.Group>(null);
  const bodyTurnRef = useRef<THREE.Group>(null);
  const headRef = useRef<THREE.Group>(null);
  const currentBodyYaw = useRef(config.defaultYaw);
  const currentHeadYaw = useRef(0);
  const currentHeadPitch = useRef(0);

  const [showBadge, setShowBadge] = useState(false);
  const showBadgeRef = useRef(false);

  const isTargeted = useGameStore(
    (s) => s.hoveredTarget?.kind === 'npc' && s.hoveredTarget.npcId === npcId
  );
  const flags = useGameStore((s) => s.worldState.flags);
  const phase = useGameStore((s) => s.phase);

  const statusText = useMemo(() => {
    if (npcId === 'yannig_ar_bleiz') {
      if (flags.boatStolen) return 'Furieux — Barque dérobée';
      if (flags.relicOutcome === 'yannig') return 'Détenteur de la Relique';
      if (flags.boatUnlocked) return 'Barque confiée';
      return config.role;
    }
    if (flags.relicOutcome === 'katell') return 'Gardienne de la Relique';
    if (flags.steleDeciphered) return 'Connaît les runes';
    return config.role;
  }, [npcId, flags, config.role]);

  const materials = useMemo(() => {
    const skin = new THREE.MeshStandardMaterial({
      color: npcId === 'yannig_ar_bleiz' ? '#c99c7c' : '#d6b298',
      roughness: 0.72,
      metalness: 0.02
    });
    const woolTunic = new THREE.MeshStandardMaterial({
      color: npcId === 'yannig_ar_bleiz' ? '#364958' : '#2d3f35',
      roughness: 0.9,
      metalness: 0.02
    });
    const cloakOrApron = new THREE.MeshStandardMaterial({
      color: npcId === 'yannig_ar_bleiz' ? '#6e4e37' : '#222b26',
      roughness: 0.86,
      metalness: 0.04
    });
    const linen = new THREE.MeshStandardMaterial({
      color: '#ded7c8',
      roughness: 0.85,
      metalness: 0.01
    });
    const darkWool = new THREE.MeshStandardMaterial({
      color: '#25282c',
      roughness: 0.88,
      metalness: 0.03
    });
    const leather = new THREE.MeshStandardMaterial({
      color: '#4b3423',
      roughness: 0.72,
      metalness: 0.08
    });
    const wood = new THREE.MeshStandardMaterial({
      color: '#6e5239',
      roughness: 0.8,
      metalness: 0.03
    });
    const hemp = new THREE.MeshStandardMaterial({
      color: '#a89368',
      roughness: 0.92,
      metalness: 0.02
    });
    const beardHair = new THREE.MeshStandardMaterial({
      color: npcId === 'yannig_ar_bleiz' ? '#4a382c' : '#58524d',
      roughness: 0.88
    });
    const herbGreen = new THREE.MeshStandardMaterial({
      color: '#4b6b42',
      roughness: 0.85
    });

    return {
      skin,
      woolTunic,
      cloakOrApron,
      linen,
      darkWool,
      leather,
      wood,
      hemp,
      beardHair,
      herbGreen
    };
  }, [npcId]);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const t = state.clock.elapsedTime;
    const store = useGameStore.getState();
    const [px, py, pz] = store.playerPos;

    const dx = px - worldPos[0];
    const dz = pz - worldPos[2];
    const horizDist = Math.hypot(dx, dz);

    const withinTurnRadius = horizDist <= 8.0 && horizDist > 0.05;
    const targetWorldYaw = withinTurnRadius ? Math.atan2(dx, dz) : config.defaultYaw;

    currentBodyYaw.current = lerpAngle(
      currentBodyYaw.current,
      targetWorldYaw,
      1 - Math.exp(-3.4 * dt)
    );

    if (bodyTurnRef.current) {
      bodyTurnRef.current.rotation.y = currentBodyYaw.current;
      bodyTurnRef.current.position.y = Math.sin(t * 1.7 + (npcId === 'yannig_ar_bleiz' ? 0 : 1.5)) * 0.012;
    }

    if (headRef.current) {
      let desiredHeadYaw = 0;
      let desiredHeadPitch = 0;
      if (withinTurnRadius) {
        const diff = Math.atan2(
          Math.sin(targetWorldYaw - currentBodyYaw.current),
          Math.cos(targetWorldYaw - currentBodyYaw.current)
        );
        desiredHeadYaw = THREE.MathUtils.clamp(diff, -0.65, 0.65);
        const eyeDeltaY = py + 0.62 - (worldPos[1] + 1.56);
        desiredHeadPitch = THREE.MathUtils.clamp(
          -Math.atan2(eyeDeltaY, Math.max(1.2, horizDist)),
          -0.25,
          0.22
        );
      }
      currentHeadYaw.current = THREE.MathUtils.lerp(
        currentHeadYaw.current,
        desiredHeadYaw,
        1 - Math.exp(-6.5 * dt)
      );
      currentHeadPitch.current = THREE.MathUtils.lerp(
        currentHeadPitch.current,
        desiredHeadPitch,
        1 - Math.exp(-6.5 * dt)
      );
      headRef.current.rotation.y = currentHeadYaw.current;
      headRef.current.rotation.x = currentHeadPitch.current;
    }

    const targeted =
      store.hoveredTarget?.kind === 'npc' && store.hoveredTarget.npcId === npcId;
    const shouldShow = store.phase === 'playing' && (targeted || horizDist <= 6.5);
    if (shouldShow !== showBadgeRef.current) {
      showBadgeRef.current = shouldShow;
      setShowBadge(shouldShow);
    }
  });

  return (
    <RigidBody
      type="fixed"
      colliders={false}
      position={worldPos}
      name={`npc-body-${npcId}`}
    >
      <CapsuleCollider args={[0.55, 0.32]} position={[0, 0.87, 0]} />

      <group
        ref={rootGroupRef}
        userData={{ interactionTarget }}
        name={`npc-${npcId}`}
      >
        <group ref={bodyTurnRef} rotation={[0, config.defaultYaw, 0]}>
          {npcId === 'yannig_ar_bleiz' ? (
            /* YANNIG AR BLEIZ — Dock shipwright in wool tunic/cap holding mallet & rope */
            <>
              {/* Boots & legs */}
              <mesh position={[-0.12, 0.38, 0]} material={materials.darkWool} castShadow>
                <cylinderGeometry args={[0.085, 0.075, 0.72, 8]} />
              </mesh>
              <mesh position={[0.12, 0.38, 0]} material={materials.darkWool} castShadow>
                <cylinderGeometry args={[0.085, 0.075, 0.72, 8]} />
              </mesh>
              <mesh position={[-0.12, 0.08, 0.04]} material={materials.leather} castShadow>
                <boxGeometry args={[0.13, 0.14, 0.22]} />
              </mesh>
              <mesh position={[0.12, 0.08, 0.04]} material={materials.leather} castShadow>
                <boxGeometry args={[0.13, 0.14, 0.22]} />
              </mesh>

              {/* Woollen shipwright tunic */}
              <mesh position={[0, 1.02, 0]} material={materials.woolTunic} castShadow>
                <cylinderGeometry args={[0.21, 0.24, 0.68, 10]} />
              </mesh>
              {/* Leather belt & shipwright apron */}
              <mesh position={[0, 0.82, 0.06]} material={materials.cloakOrApron} castShadow>
                <boxGeometry args={[0.34, 0.42, 0.26]} />
              </mesh>
              <mesh position={[0, 0.86, 0]} material={materials.leather}>
                <cylinderGeometry args={[0.245, 0.245, 0.07, 10]} />
              </mesh>

              {/* Left arm holding coiled hemp rope */}
              <mesh
                position={[0.26, 1.06, 0.05]}
                rotation={[0.25, 0, -0.18]}
                material={materials.woolTunic}
                castShadow
              >
                <cylinderGeometry args={[0.06, 0.052, 0.54, 7]} />
              </mesh>
              <mesh position={[0.3, 0.8, 0.14]} material={materials.skin}>
                <sphereGeometry args={[0.05, 7, 7]} />
              </mesh>
              <mesh
                position={[0.31, 0.78, 0.18]}
                rotation={[0.3, 0.4, 0]}
                material={materials.hemp}
                castShadow
              >
                <torusGeometry args={[0.12, 0.032, 6, 14]} />
              </mesh>

              {/* Right arm holding wooden shipwright mallet */}
              <mesh
                position={[-0.26, 1.05, 0.08]}
                rotation={[-0.45, 0, 0.18]}
                material={materials.woolTunic}
                castShadow
              >
                <cylinderGeometry args={[0.06, 0.052, 0.54, 7]} />
              </mesh>
              <mesh position={[-0.3, 0.84, 0.22]} material={materials.skin}>
                <sphereGeometry args={[0.05, 7, 7]} />
              </mesh>
              <group position={[-0.3, 0.86, 0.3]} rotation={[0.85, 0, 0.1]}>
                <mesh material={materials.wood} castShadow>
                  <cylinderGeometry args={[0.022, 0.025, 0.42, 6]} />
                </mesh>
                <mesh position={[0, 0.22, 0]} rotation={[0, 0, Math.PI / 2]} material={materials.wood} castShadow>
                  <cylinderGeometry args={[0.065, 0.065, 0.18, 8]} />
                </mesh>
              </group>

              {/* Head, beard & Breton fisherman's wool cap */}
              <group ref={headRef} position={[0, 1.48, 0]}>
                <mesh material={materials.skin} castShadow>
                  <sphereGeometry args={[0.135, 12, 12]} />
                </mesh>
                <mesh position={[0, -0.055, 0.075]} material={materials.beardHair}>
                  <sphereGeometry args={[0.105, 10, 10]} />
                </mesh>
                {/* Woollen cap */}
                <mesh position={[0, 0.085, -0.01]} rotation={[-0.15, 0, 0]} material={materials.darkWool} castShadow>
                  <cylinderGeometry args={[0.125, 0.145, 0.11, 10]} />
                </mesh>
                <mesh position={[0, 0.145, -0.02]} material={materials.darkWool}>
                  <sphereGeometry args={[0.115, 10, 8]} />
                </mesh>
              </group>
            </>
          ) : (
            /* KATELL AR GWERN — Moorland herbalist in dark cloak/linen coif with herb satchel */
            <>
              {/* Gown & cloak skirt */}
              <mesh position={[0, 0.56, 0]} material={materials.woolTunic} castShadow receiveShadow>
                <cylinderGeometry args={[0.18, 0.34, 1.06, 10]} />
              </mesh>
              {/* Dark moorland wool cloak & mantle */}
              <mesh position={[0, 1.08, -0.02]} material={materials.cloakOrApron} castShadow>
                <cylinderGeometry args={[0.2, 0.29, 0.62, 10]} />
              </mesh>
              <mesh position={[0, 1.32, 0]} material={materials.cloakOrApron} castShadow>
                <torusGeometry args={[0.2, 0.065, 6, 14]} />
              </mesh>

              {/* Leather herb satchel slung at right hip */}
              <group position={[-0.25, 0.78, 0.08]} rotation={[0.1, 0.2, -0.15]}>
                <mesh material={materials.leather} castShadow>
                  <boxGeometry args={[0.12, 0.22, 0.2]} />
                </mesh>
                <mesh position={[0, 0.12, 0]} material={materials.herbGreen}>
                  <coneGeometry args={[0.06, 0.14, 5]} />
                </mesh>
              </group>

              {/* Left arm holding wooden staff */}
              <mesh
                position={[0.23, 1.04, 0.06]}
                rotation={[-0.25, 0, -0.14]}
                material={materials.cloakOrApron}
                castShadow
              >
                <cylinderGeometry args={[0.055, 0.05, 0.5, 7]} />
              </mesh>
              <mesh position={[0.28, 0.85, 0.18]} material={materials.skin}>
                <sphereGeometry args={[0.045, 7, 7]} />
              </mesh>
              <mesh position={[0.31, 0.82, 0.2]} rotation={[0.04, 0, 0]} material={materials.wood} castShadow>
                <cylinderGeometry args={[0.024, 0.02, 1.62, 7]} />
              </mesh>

              {/* Right arm holding herb bundle */}
              <mesh
                position={[-0.23, 1.02, 0.08]}
                rotation={[-0.35, 0, 0.15]}
                material={materials.cloakOrApron}
                castShadow
              >
                <cylinderGeometry args={[0.055, 0.05, 0.5, 7]} />
              </mesh>
              <mesh position={[-0.26, 0.82, 0.22]} material={materials.skin}>
                <sphereGeometry args={[0.045, 7, 7]} />
              </mesh>
              <mesh position={[-0.26, 0.86, 0.26]} rotation={[0.5, 0.2, 0]} material={materials.herbGreen}>
                <coneGeometry args={[0.06, 0.18, 6]} />
              </mesh>

              {/* Head & Breton white linen coif */}
              <group ref={headRef} position={[0, 1.48, 0]}>
                <mesh material={materials.skin} castShadow>
                  <sphereGeometry args={[0.125, 12, 12]} />
                </mesh>
                {/* Linen coif framing face */}
                <mesh position={[0, 0.03, -0.02]} material={materials.linen} castShadow>
                  <sphereGeometry args={[0.138, 12, 10]} />
                </mesh>
                <mesh position={[0, 0.12, -0.04]} rotation={[-0.25, 0, 0]} material={materials.linen} castShadow>
                  <cylinderGeometry args={[0.11, 0.145, 0.18, 10]} />
                </mesh>
                {/* Face front cut forward */}
                <mesh position={[0, -0.005, 0.045]} material={materials.skin}>
                  <sphereGeometry args={[0.102, 10, 10]} />
                </mesh>
              </group>
            </>
          )}
        </group>

        {/* Floating name & status badge when targeted or nearby */}
        {showBadge && phase === 'playing' && (
          <Html
            position={[0, 2.08, 0]}
            center
            distanceFactor={9}
            style={{ pointerEvents: 'none', userSelect: 'none' }}
          >
            <div
              style={{
                background: isTargeted
                  ? 'rgba(15, 24, 30, 0.92)'
                  : 'rgba(12, 19, 24, 0.78)',
                border: isTargeted ? '1px solid #d4b170' : '1px solid rgba(180, 165, 135, 0.4)',
                borderRadius: '6px',
                padding: '4px 10px',
                textAlign: 'center',
                whiteSpace: 'nowrap',
                boxShadow: '0 4px 14px rgba(0, 0, 0, 0.45)'
              }}
            >
              <div
                style={{
                  fontSize: '13px',
                  fontWeight: 700,
                  color: '#e5c687'
                }}
              >
                {config.name}
              </div>
              <div
                style={{
                  fontSize: '11px',
                  color: '#b8c8d0',
                  marginTop: '1px'
                }}
              >
                {statusText}
              </div>
            </div>
          </Html>
        )}
      </group>
    </RigidBody>
  );
}

export function WorldNPCs() {
  return (
    <group name="world-npcs">
      <NPCEntity npcId="yannig_ar_bleiz" />
      <NPCEntity npcId="katell_ar_gwern" />
    </group>
  );
}
