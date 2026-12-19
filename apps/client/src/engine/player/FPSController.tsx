import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { CapsuleCollider, RigidBody, type RapierRigidBody } from '@react-three/rapier';
import {
  DEFAULT_WAVE_SPECTRUM,
  PLAYER_SPAWN,
  POI_COORDS,
  QUAY_BOUNDS,
  getSeaScaleForWeather,
  getSurfaceMaterial,
  getTerrainHeight,
  getWaveHeight,
  type PoiId
} from '@penn-ar-bed/shared';
import { eventBus } from '../../state/eventBus';
import { useGameStore } from '../../state/gameStore';
import { resolveInteractionTarget } from './InteractionRay';

const EYE_OFFSET_Y = 0.62;
const WALK_SPEED = 4.6;
const SPRINT_SPEED = 7.4;
const SWIM_SPEED = 2.8;
const JUMP_VELOCITY = 5.6;
const HELM_LOCAL_OFFSET = new THREE.Vector3(0, 1.35, -1.75);

const POI_DISCOVERY_RADII: Array<{ id: PoiId; radius: number }> = [
  { id: 'dock', radius: 16 },
  { id: 'chapel', radius: 18 },
  { id: 'cove', radius: 18 },
  { id: 'isle', radius: 22 }
];

export function FPSController() {
  const { camera, gl, scene } = useThree();
  const bodyRef = useRef<RapierRigidBody>(null);

  const keysRef = useRef<Set<string>>(new Set());
  // Spawn overlooking Porzh-Gwenn quay, moored boat, bay, and Isle of the Bell (+Z / +X)
  const yawRef = useRef(Math.PI + 0.34);
  const pitchRef = useRef(-0.07);
  const footstepDistRef = useRef(0);
  const bobPhaseRef = useRef(0);
  const bobAmpRef = useRef(0);
  const rayTimerRef = useRef(0);
  const lastSyncPosRef = useRef<[number, number, number]>([...PLAYER_SPAWN]);
  const prevBoatPoseRef = useRef<{ x: number; y: number; z: number; yaw: number } | null>(null);

  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const forwardVec = useMemo(() => new THREE.Vector3(), []);
  const rightVec = useMemo(() => new THREE.Vector3(), []);
  const moveVec = useMemo(() => new THREE.Vector3(), []);
  const helmWorldOffset = useMemo(() => new THREE.Vector3(), []);

  useEffect(() => {
    camera.rotation.order = 'YXZ';
    camera.position.set(PLAYER_SPAWN[0], PLAYER_SPAWN[1] + EYE_OFFSET_Y, PLAYER_SPAWN[2]);
    camera.rotation.set(pitchRef.current, yawRef.current, 0);
  }, [camera]);

  // Keyboard & Pointer Lock listeners using physical event.code
  useEffect(() => {
    const dom = gl.domElement;

    const onKeyDown = (e: KeyboardEvent) => {
      keysRef.current.add(e.code);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
    };

    const onBlur = () => {
      keysRef.current.clear();
    };

    const onMouseMove = (e: MouseEvent) => {
      const { phase, openPanel } = useGameStore.getState();
      if (phase !== 'playing' || openPanel !== 'none') return;
      if (document.pointerLockElement !== dom) return;

      const sensitivity = 0.0022;
      yawRef.current -= e.movementX * sensitivity;
      pitchRef.current = Math.max(
        -1.42,
        Math.min(1.42, pitchRef.current - e.movementY * sensitivity)
      );
    };

    const onCanvasClick = () => {
      const { phase, openPanel } = useGameStore.getState();
      if (phase === 'playing' && openPanel === 'none' && document.pointerLockElement !== dom) {
        try {
          const res = dom.requestPointerLock?.() as unknown;
          if (res && typeof (res as Promise<void>).catch === 'function') {
            (res as Promise<void>).catch(() => {});
          }
        } catch {
          // Ignore pointer-lock rejection in headless browsers
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    document.addEventListener('mousemove', onMouseMove);
    dom.addEventListener('click', onCanvasClick);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('mousemove', onMouseMove);
      dom.removeEventListener('click', onCanvasClick);
    };
  }, [gl]);

  // Release pointer lock automatically when opening UI panels or returning to selection
  const openPanel = useGameStore((s) => s.openPanel);
  const phase = useGameStore((s) => s.phase);
  useEffect(() => {
    if ((openPanel !== 'none' || phase !== 'playing') && document.pointerLockElement) {
      try {
        document.exitPointerLock?.();
      } catch {
        // Ignore
      }
    }
  }, [openPanel, phase]);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const body = bodyRef.current;
    if (!body) return;

    const store = useGameStore.getState();

    // Freeze physics motion during archetype selection
    if (store.phase !== 'playing') {
      body.setTranslation({ x: PLAYER_SPAWN[0], y: PLAYER_SPAWN[1], z: PLAYER_SPAWN[2] }, true);
      body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      camera.position.set(PLAYER_SPAWN[0], PLAYER_SPAWN[1] + EYE_OFFSET_Y, PLAYER_SPAWN[2]);
      camera.rotation.set(pitchRef.current, yawRef.current, 0);
      return;
    }

    const keys = keysRef.current;
    const { boatState } = store;

    // Camera look always remains responsive even at helm
    camera.rotation.order = 'YXZ';
    camera.rotation.y = yawRef.current;
    camera.rotation.x = pitchRef.current;

    const uiBlocked = store.openPanel !== 'none';

    // 1. Helm Seat Lock
    if (boatState.isAtHelm) {
      helmWorldOffset.copy(HELM_LOCAL_OFFSET).applyAxisAngle(THREE.Object3D.DEFAULT_UP, boatState.yaw);
      const hx = boatState.position[0] + helmWorldOffset.x;
      const hy = boatState.position[1] + helmWorldOffset.y;
      const hz = boatState.position[2] + helmWorldOffset.z;

      body.setTranslation({ x: hx, y: hy, z: hz }, true);
      body.setLinvel({ x: 0, y: 0, z: 0 }, true);

      camera.position.set(hx, hy + EYE_OFFSET_Y, hz);
      store.tickSurvival(dt, false);
      prevBoatPoseRef.current = {
        x: boatState.position[0],
        y: boatState.position[1],
        z: boatState.position[2],
        yaw: boatState.yaw
      };

      // Update playerPos if shifted noticeably
      const lastPos = lastSyncPosRef.current;
      if (Math.hypot(hx - lastPos[0], hy - lastPos[1], hz - lastPos[2]) > 0.15) {
        lastSyncPosRef.current = [hx, hy, hz];
        store.setPlayerPos([hx, hy, hz]);
      }
      return;
    }

    const currentTrans = body.translation();
    let px = currentTrans.x;
    let py = currentTrans.y;
    let pz = currentTrans.z;

    // 2. Deck Coupling when walking freely on the boat
    if (boatState.isOnBoat) {
      const prev = prevBoatPoseRef.current;
      const bx = boatState.position[0];
      const by = boatState.position[1];
      const bz = boatState.position[2];
      const bYaw = boatState.yaw;

      if (prev) {
        const dx = bx - prev.x;
        const dy = by - prev.y;
        const dz = bz - prev.z;
        const dYaw = bYaw - prev.yaw;

        if (Math.abs(dx) > 1e-5 || Math.abs(dy) > 1e-5 || Math.abs(dz) > 1e-5 || Math.abs(dYaw) > 1e-5) {
          const relX = px - prev.x;
          const relZ = pz - prev.z;
          const cosY = Math.cos(dYaw);
          const sinY = Math.sin(dYaw);
          const rotX = relX * cosY + relZ * sinY;
          const rotZ = -relX * sinY + relZ * cosY;

          px = bx + rotX;
          py = py + dy;
          pz = bz + rotZ;
          yawRef.current += dYaw;
          body.setTranslation({ x: px, y: py, z: pz }, true);
        }
      }
      prevBoatPoseRef.current = { x: bx, y: by, z: bz, yaw: bYaw };
    } else {
      prevBoatPoseRef.current = null;
    }

    // 3. Movement vector from physical event.code
    let moveForward = 0;
    let moveRight = 0;
    if (!uiBlocked) {
      if (keys.has('KeyW') || keys.has('ArrowUp')) moveForward += 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) moveForward -= 1;
      if (keys.has('KeyD') || keys.has('ArrowRight')) moveRight += 1;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) moveRight -= 1;
    }

    const isMoving = moveForward !== 0 || moveRight !== 0;
    const wantsSprint = !uiBlocked && (keys.has('ShiftLeft') || keys.has('ShiftRight'));

    // Determine water / ground state
    const terrainY = getTerrainHeight(px, pz);
    const onQuayDeck =
      px >= QUAY_BOUNDS.minX &&
      px <= QUAY_BOUNDS.maxX &&
      pz >= QUAY_BOUNDS.minZ &&
      pz <= QUAY_BOUNDS.maxZ;
    const floorY = onQuayDeck ? Math.max(terrainY, QUAY_BOUNDS.deckY) : terrainY;
    const waveY =
      getWaveHeight(
        px,
        pz,
        state.clock.elapsedTime,
        DEFAULT_WAVE_SPECTRUM,
        getSeaScaleForWeather(store.worldState.weather)
      ) + store.worldState.tideHeight;

    const inWater = !boatState.isOnBoat && py - 0.5 < waveY && terrainY < waveY - 0.35;
    const isSprinting = isMoving && wantsSprint && !inWater && store.stamina > 2;

    store.tickSurvival(dt, isSprinting);

    forwardVec.set(-Math.sin(yawRef.current), 0, -Math.cos(yawRef.current)).normalize();
    rightVec.set(Math.cos(yawRef.current), 0, -Math.sin(yawRef.current)).normalize();

    moveVec.set(0, 0, 0);
    if (isMoving) {
      moveVec.addScaledVector(forwardVec, moveForward).addScaledVector(rightVec, moveRight);
      if (moveVec.lengthSq() > 1e-6) moveVec.normalize();
    }

    const speed = inWater ? SWIM_SPEED : isSprinting ? SPRINT_SPEED : WALK_SPEED;
    const currentVel = body.linvel();
    let nextVy = currentVel.y;

    const capsuleBottom = py - 0.85;
    const isGrounded =
      boatState.isOnBoat
        ? Math.abs(currentVel.y) < 0.35
        : capsuleBottom <= floorY + 0.32 && Math.abs(currentVel.y) < 0.5;

    if (inWater) {
      // Water buoyancy keeps eye level comfortably above wave crest
      const targetBodyY = waveY - 0.15;
      const submergence = targetBodyY - py;
      nextVy = Math.max(-2.0, Math.min(3.2, submergence * 6.5 - currentVel.y * 0.35));
    } else if (!uiBlocked && keys.has('Space') && isGrounded) {
      nextVy = JUMP_VELOCITY;
    }

    body.setLinvel(
      {
        x: moveVec.x * speed,
        y: nextVy,
        z: moveVec.z * speed
      },
      true
    );

    // 4. Footsteps
    if (isMoving && isGrounded && !inWater) {
      footstepDistRef.current += speed * dt;
      const stepStride = isSprinting ? 1.45 : 1.95;
      if (footstepDistRef.current >= stepStride) {
        footstepDistRef.current = 0;
        const surface = boatState.isOnBoat ? 'wood' : getSurfaceMaterial(px, pz);
        eventBus.emit('onFootstep', {
          surface,
          position: [px, py - 0.85, pz],
          sprinting: isSprinting
        });
      }
    }

    // 5. Camera sync (with organic walk/sprint head-bob) & POI auto-discovery
    const targetBobAmp = isMoving && isGrounded && !inWater ? (isSprinting ? 0.055 : 0.032) : 0;
    bobAmpRef.current += (targetBobAmp - bobAmpRef.current) * Math.min(1, dt * 10);
    if (bobAmpRef.current > 0.001) {
      bobPhaseRef.current += dt * (isSprinting ? 11.2 : 7.8);
    }
    const bobY = Math.sin(bobPhaseRef.current * 2) * bobAmpRef.current;
    const bobSide = Math.cos(bobPhaseRef.current) * bobAmpRef.current * 0.45;
    camera.position.set(
      px + rightVec.x * bobSide,
      py + EYE_OFFSET_Y + bobY,
      pz + rightVec.z * bobSide
    );

    const lastPos = lastSyncPosRef.current;
    if (Math.hypot(px - lastPos[0], py - lastPos[1], pz - lastPos[2]) > 0.12) {
      lastSyncPosRef.current = [px, py, pz];
      store.setPlayerPos([px, py, pz]);

      for (const poi of POI_DISCOVERY_RADII) {
        const coords = POI_COORDS[poi.id];
        if (Math.hypot(px - coords.x, pz - coords.z) <= poi.radius) {
          store.discoverPoi(poi.id);
        }
      }
    }

    // 6. Interaction raycast (throttled ~20 Hz)
    rayTimerRef.current += dt;
    if (rayTimerRef.current >= 0.05) {
      rayTimerRef.current = 0;
      const target = uiBlocked ? null : resolveInteractionTarget(raycaster, camera, scene, 3.5);
      const prevTarget = store.hoveredTarget;
      const changed =
        (target === null) !== (prevTarget === null) ||
        (target !== null &&
          prevTarget !== null &&
          (target.kind !== prevTarget.kind || target.label !== prevTarget.label));

      if (changed) {
        store.setHoveredTarget(target);
      }
    }
  });

  return (
    <RigidBody
      ref={bodyRef}
      type="dynamic"
      position={PLAYER_SPAWN}
      enabledRotations={[false, false, false]}
      mass={72}
      linearDamping={0.4}
      friction={0.1}
      name="player-capsule"
    >
      <CapsuleCollider args={[0.5, 0.35]} />
    </RigidBody>
  );
}
