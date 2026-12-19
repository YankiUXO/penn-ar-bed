import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { useGameStore } from '../../state/gameStore';

const OFFSET_LOCAL = new THREE.Vector3(0.36, -0.32, -0.58);

export function Lantern() {
  const { camera } = useThree();
  const groupRef = useRef<THREE.Group>(null);
  const lightRef = useRef<THREE.PointLight>(null);
  const flameRef = useRef<THREE.Mesh>(null);
  const worldPos = useMemo(() => new THREE.Vector3(), []);
  const swayOffset = useMemo(() => new THREE.Vector3(), []);

  const materials = useMemo(() => {
    const brass = new THREE.MeshStandardMaterial({
      color: '#8f6b36',
      roughness: 0.38,
      metalness: 0.78
    });
    const iron = new THREE.MeshStandardMaterial({
      color: '#2b2e33',
      roughness: 0.6,
      metalness: 0.72
    });
    const glass = new THREE.MeshStandardMaterial({
      color: '#ffe0a3',
      emissive: '#ff9c38',
      emissiveIntensity: 0.6,
      transparent: true,
      opacity: 0.42,
      roughness: 0.2
    });
    const flame = new THREE.MeshBasicMaterial({
      color: '#ffcf6e'
    });
    return { brass, iron, glass, flame };
  }, []);

  useFrame((state) => {
    const group = groupRef.current;
    if (!group) return;

    const { phase, lanternOn, lanternOilSeconds } = useGameStore.getState();
    const visible = phase === 'playing' && lanternOn;
    group.visible = visible;

    if (!visible) {
      if (lightRef.current) lightRef.current.intensity = 0;
      return;
    }

    const t = state.clock.elapsedTime;
    const oilFactor = Math.min(1, Math.max(0.18, lanternOilSeconds / 24));
    const flicker =
      0.9 +
      0.08 * Math.sin(t * 11.3) +
      0.05 * Math.sin(t * 23.7) +
      0.03 * Math.cos(t * 37.1);

    // Subtle hand sway
    swayOffset.set(
      OFFSET_LOCAL.x + Math.sin(t * 1.9) * 0.008,
      OFFSET_LOCAL.y + Math.cos(t * 3.4) * 0.01,
      OFFSET_LOCAL.z
    );

    worldPos.copy(swayOffset).applyQuaternion(camera.quaternion).add(camera.position);
    group.position.copy(worldPos);
    group.quaternion.copy(camera.quaternion);
    group.rotateX(0.08);
    group.rotateY(-0.15);

    if (lightRef.current) {
      lightRef.current.intensity = 4.2 * oilFactor * flicker;
      lightRef.current.distance = 14 + 6 * oilFactor;
    }

    if (flameRef.current) {
      const s = 0.75 + 0.35 * oilFactor * flicker;
      flameRef.current.scale.set(s, s * 1.25, s);
    }
  });

  return (
    <group ref={groupRef} visible={false} name="player-lantern">
      {/* Base reservoir */}
      <mesh position={[0, -0.1, 0]} material={materials.brass}>
        <cylinderGeometry args={[0.062, 0.072, 0.055, 10]} />
      </mesh>
      {/* Glass chimney */}
      <mesh position={[0, 0.0, 0]} material={materials.glass}>
        <cylinderGeometry args={[0.048, 0.052, 0.145, 10]} />
      </mesh>
      {/* Top cap */}
      <mesh position={[0, 0.09, 0]} material={materials.iron}>
        <coneGeometry args={[0.072, 0.05, 10]} />
      </mesh>
      {/* Vertical cage struts */}
      {[0, Math.PI * 0.5, Math.PI, Math.PI * 1.5].map((ang, i) => (
        <mesh
          key={`strut-${i}`}
          position={[Math.cos(ang) * 0.054, 0.0, Math.sin(ang) * 0.054]}
          material={materials.iron}
        >
          <cylinderGeometry args={[0.005, 0.005, 0.16, 4]} />
        </mesh>
      ))}
      {/* Glowing flame */}
      <mesh ref={flameRef} position={[0, -0.015, 0]} material={materials.flame}>
        <sphereGeometry args={[0.022, 8, 8]} />
      </mesh>
      <pointLight
        ref={lightRef}
        position={[0, 0.02, 0]}
        color="#ffad4d"
        intensity={0}
        distance={18}
        decay={2}
        castShadow={false}
      />
    </group>
  );
}
