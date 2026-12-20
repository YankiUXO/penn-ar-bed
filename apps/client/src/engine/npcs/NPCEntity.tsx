import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Html } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { CapsuleCollider, RigidBody } from '@react-three/rapier';
import { LANDMARK_COORDS, getTerrainHeight } from '@penn-ar-bed/shared';
import { useGameStore } from '../../state/gameStore';
import { AssetManager } from '../assets/AssetManager';
import type { InteractionTarget } from '../player/InteractionRay';

export type NpcId = 'yannig_ar_bleiz' | 'katell_ar_gwern';

export interface NPCEntityProps {
  npcId: NpcId;
}

interface NpcVisualConfig {
  assetId: 'npc_yannig' | 'npc_katell';
  name: string;
  role: string;
  x: number;
  z: number;
  defaultYaw: number;
  eyeHeight: number;
  interactionLabel: string;
}

const NPC_CONFIGS: Record<NpcId, NpcVisualConfig> = {
  yannig_ar_bleiz: {
    assetId: 'npc_yannig',
    name: 'Yannig ar Bleiz',
    role: 'Charpentier de marine',
    x: LANDMARK_COORDS.yannig.x,
    z: LANDMARK_COORDS.yannig.z,
    defaultYaw: -0.75,
    eyeHeight: 1.56,
    interactionLabel: 'Parler à Yannig ar Bleiz'
  },
  katell_ar_gwern: {
    assetId: 'npc_katell',
    name: 'Katell ar Gwern',
    role: 'Herboriste des landes',
    x: LANDMARK_COORDS.katell.x,
    z: LANDMARK_COORDS.katell.z,
    defaultYaw: 0.95,
    eyeHeight: 1.49,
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

  const [npcModel, setNpcModel] = useState<THREE.Group | null>(null);

  const rootGroupRef = useRef<THREE.Group>(null);
  const bodyTurnRef = useRef<THREE.Group>(null);
  const mixerRef = useRef<THREE.AnimationMixer | null>(null);
  const headBoneRef = useRef<THREE.Object3D | null>(null);
  const headRestQuatRef = useRef<THREE.Quaternion>(new THREE.Quaternion());
  const headOffsetEuler = useMemo(() => new THREE.Euler(0, 0, 0, 'YXZ'), []);
  const headOffsetQuat = useMemo(() => new THREE.Quaternion(), []);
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

  useEffect(() => {
    let cancelled = false;
    let localMixer: THREE.AnimationMixer | null = null;
    const clonedMaterials: THREE.Material[] = [];

    const muteNpcMaterial = (rawMat: THREE.Material): THREE.Material => {
      const mat = rawMat.clone();
      clonedMaterials.push(mat);
      if ((mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
        const stdMat = mat as THREE.MeshStandardMaterial;
        const matName = stdMat.name.toLowerCase();
        if (matName === 'red') {
          stdMat.color.set('#47535b');
        } else {
          const hsl = { h: 0, s: 0, l: 0 };
          stdMat.color.getHSL(hsl);
          if (hsl.s > 0.32) {
            hsl.s *= 0.42;
            if (matName !== 'skin') {
              hsl.l = THREE.MathUtils.lerp(hsl.l, 0.24, 0.2);
            }
            stdMat.color.setHSL(hsl.h, hsl.s, hsl.l);
          }
        }
        stdMat.roughness = Math.max(stdMat.roughness, 0.82);
        stdMat.metalness = Math.min(stdMat.metalness, 0.05);
        stdMat.envMapIntensity = 0.6;
        stdMat.needsUpdate = true;
      }
      return mat;
    };

    AssetManager.loadGltf(config.assetId)
      .then((group) => {
        if (cancelled) return;

        group.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const mesh = obj as THREE.Mesh;
            if (Array.isArray(mesh.material)) {
              mesh.material = mesh.material.map(muteNpcMaterial);
            } else if (mesh.material) {
              mesh.material = muteNpcMaterial(mesh.material);
            }
          }
        });

        const headBone = group.getObjectByName('Head') ?? null;
        headBoneRef.current = headBone;
        if (headBone) {
          headRestQuatRef.current.copy(headBone.quaternion);
        }

        if (group.animations.length > 0) {
          localMixer = new THREE.AnimationMixer(group);
          const idleClip =
            THREE.AnimationClip.findByName(group.animations, 'idle') ?? group.animations[0];
          const action = localMixer.clipAction(idleClip);
          action.reset().play();
          mixerRef.current = localMixer;
        }

        setNpcModel(group);
      })
      .catch((err) => {
        console.error(`Failed to load NPC model "${config.assetId}"`, err);
      });

    return () => {
      cancelled = true;
      if (localMixer) {
        localMixer.stopAllAction();
      }
      for (const mat of clonedMaterials) {
        mat.dispose();
      }
      mixerRef.current = null;
      headBoneRef.current = null;
    };
  }, [config.assetId]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const store = useGameStore.getState();
    const [px, py, pz] = store.playerPos;

    if (mixerRef.current) {
      mixerRef.current.update(dt);
    }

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
    }

    if (headBoneRef.current) {
      let desiredHeadYaw = 0;
      let desiredHeadPitch = 0;
      if (withinTurnRadius) {
        const diff = Math.atan2(
          Math.sin(targetWorldYaw - currentBodyYaw.current),
          Math.cos(targetWorldYaw - currentBodyYaw.current)
        );
        desiredHeadYaw = THREE.MathUtils.clamp(diff, -0.55, 0.55);
        const eyeDeltaY = py + 0.8 - (worldPos[1] + config.eyeHeight);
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
      headOffsetEuler.set(currentHeadPitch.current, currentHeadYaw.current, 0, 'YXZ');
      headOffsetQuat.setFromEuler(headOffsetEuler);
      headBoneRef.current.quaternion.copy(headRestQuatRef.current).multiply(headOffsetQuat);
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
          {npcModel && <primitive object={npcModel} />}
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
