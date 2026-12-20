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

export const CAPSULE_HALF_HEIGHT = 0.5;
export const CAPSULE_RADIUS = 0.35;
export const CAPSULE_HALF_EXTENT = 0.85;
export const EYE_OFFSET_Y = 0.80;
export const SPAWN_CAMERA_YAW = Math.PI + 0.34;
export const CAMERA_YAW_EVENT = 'penn-ar-bed:camera-yaw';

const WALK_SPEED = 4.6;
const SPRINT_SPEED = 7.4;
const SWIM_SPEED = 2.8;
const JUMP_VELOCITY = 5.6;
const HELM_LOCAL_OFFSET = new THREE.Vector3(0, 1.35, -1.75);

const PREVENT_DEFAULT_CODES = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space'
]);

const POI_DISCOVERY_RADII: Array<{ id: PoiId; radius: number }> = [
  { id: 'dock', radius: 16 },
  { id: 'chapel', radius: 18 },
  { id: 'cove', radius: 18 },
  { id: 'isle', radius: 22 }
];

export interface PennArBedDebugTelemetry {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly cameraY: number;
  readonly terrainY: number;
  readonly floorY: number;
  readonly yaw: number;
  readonly pitch: number;
  readonly isGrounded: boolean;
  readonly onQuayDeck: boolean;
}

declare global {
  interface Window {
    __pennArBedDebug?: PennArBedDebugTelemetry;
  }
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function updateDebugTelemetry(data: PennArBedDebugTelemetry): void {
  window.__pennArBedDebug = Object.freeze({ ...data });
}

export function FPSController() {
  const { camera, gl, scene } = useThree();
  const bodyRef = useRef<RapierRigidBody>(null);

  const codesRef = useRef<Set<string>>(new Set());
  const charsRef = useRef<Set<string>>(new Set());
  // Spawn overlooking Porzh-Gwenn quay, moored boat, bay, and Isle of the Bell (+Z / +X)
  const yawRef = useRef(SPAWN_CAMERA_YAW);
  const lastEmittedYawRef = useRef<number>(SPAWN_CAMERA_YAW);
  const pitchRef = useRef(-0.07);
  const footstepDistRef = useRef(0);
  const bobPhaseRef = useRef(0);
  const bobAmpRef = useRef(0);
  const rayTimerRef = useRef(0);
  const jumpCooldownRef = useRef(0);
  const lastSyncPosRef = useRef<[number, number, number]>([...PLAYER_SPAWN]);
  const prevBoatPoseRef = useRef<{ x: number; y: number; z: number; yaw: number } | null>(null);

  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const forwardVec = useMemo(() => new THREE.Vector3(), []);
  const rightVec = useMemo(() => new THREE.Vector3(), []);
  const moveVec = useMemo(() => new THREE.Vector3(), []);
  const helmWorldOffset = useMemo(() => new THREE.Vector3(), []);

  const emitCameraYaw = (force = false) => {
    if (force || Math.abs(yawRef.current - lastEmittedYawRef.current) > 1e-6) {
      lastEmittedYawRef.current = yawRef.current;
      window.dispatchEvent(new CustomEvent<number>(CAMERA_YAW_EVENT, { detail: yawRef.current }));
    }
  };

  useEffect(() => {
    camera.rotation.order = 'YXZ';
    camera.position.set(PLAYER_SPAWN[0], PLAYER_SPAWN[1] + EYE_OFFSET_Y, PLAYER_SPAWN[2]);
    camera.rotation.set(pitchRef.current, yawRef.current, 0);
    emitCameraYaw(true);
  }, [camera]);

  // Keyboard (physical event.code + layout-aware event.key), Pointer Lock & drag-look fallback
  useEffect(() => {
    const dom = gl.domElement;

    const clearMovementKeys = () => {
      codesRef.current.clear();
      charsRef.current.clear();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const store = useGameStore.getState();
      if (store.phase !== 'playing') return;
      if (isEditableElement(e.target)) return;

      if (store.openPanel !== 'none') {
        clearMovementKeys();
        return;
      }

      if (PREVENT_DEFAULT_CODES.has(e.code)) {
        e.preventDefault();
      }

      codesRef.current.add(e.code);
      if (e.key) {
        charsRef.current.add(e.key.toLowerCase());
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      codesRef.current.delete(e.code);
      if (e.key) {
        charsRef.current.delete(e.key.toLowerCase());
      }
    };

    const onBlur = () => {
      clearMovementKeys();
    };

    const onPointerLockChange = () => {
      if (document.pointerLockElement !== dom) {
        clearMovementKeys();
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      const { phase, openPanel } = useGameStore.getState();
      if (phase !== 'playing' || openPanel !== 'none') return;

      const isPointerLocked = document.pointerLockElement === dom;
      const isDraggingCanvas = (e.buttons & 1) !== 0 && e.target === dom;
      if (!isPointerLocked && !isDraggingCanvas) return;

      const sensitivity = 0.0022;
      yawRef.current -= e.movementX * sensitivity;
      pitchRef.current = Math.max(
        -1.42,
        Math.min(1.42, pitchRef.current - e.movementY * sensitivity)
      );
      emitCameraYaw();
    };

    const onCanvasClick = () => {
      const { phase, openPanel } = useGameStore.getState();
      if (phase !== 'playing' || openPanel !== 'none') return;

      if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
        document.activeElement.blur();
      }

      if (document.pointerLockElement !== dom) {
        try {
          const res = dom.requestPointerLock?.() as unknown;
          if (res && typeof (res as Promise<void>).catch === 'function') {
            (res as Promise<void>).catch(() => {});
          }
        } catch {
          // Ignore pointer-lock rejection in headless browsers / sandboxed iframes
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    document.addEventListener('pointerlockchange', onPointerLockChange);
    document.addEventListener('mousemove', onMouseMove);
    dom.addEventListener('click', onCanvasClick);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      document.removeEventListener('mousemove', onMouseMove);
      dom.removeEventListener('click', onCanvasClick);
    };
  }, [gl]);

  // Clear stuck keys and release pointer lock when opening UI panels or leaving play phase
  const openPanel = useGameStore((s) => s.openPanel);
  const phase = useGameStore((s) => s.phase);
  useEffect(() => {
    if (openPanel !== 'none' || phase !== 'playing') {
      codesRef.current.clear();
      charsRef.current.clear();
      if (document.pointerLockElement) {
        try {
          document.exitPointerLock?.();
        } catch {
          // Ignore
        }
      }
    } else {
      emitCameraYaw(true);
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
      const spawnCamY = PLAYER_SPAWN[1] + EYE_OFFSET_Y;
      camera.position.set(PLAYER_SPAWN[0], spawnCamY, PLAYER_SPAWN[2]);
      camera.rotation.set(pitchRef.current, yawRef.current, 0);
      const spawnTerrainY = getTerrainHeight(PLAYER_SPAWN[0], PLAYER_SPAWN[2]);
      updateDebugTelemetry({
        x: PLAYER_SPAWN[0],
        y: PLAYER_SPAWN[1],
        z: PLAYER_SPAWN[2],
        cameraY: spawnCamY,
        terrainY: spawnTerrainY,
        floorY: spawnTerrainY,
        yaw: yawRef.current,
        pitch: pitchRef.current,
        isGrounded: false,
        onQuayDeck: false
      });
      return;
    }

    if (jumpCooldownRef.current > 0) {
      jumpCooldownRef.current = Math.max(0, jumpCooldownRef.current - dt);
    }

    const codes = codesRef.current;
    const chars = charsRef.current;
    const { boatState } = store;

    // Camera look always remains responsive even at helm
    camera.rotation.order = 'YXZ';
    camera.rotation.y = yawRef.current;
    camera.rotation.x = pitchRef.current;

    const uiBlocked = store.openPanel !== 'none';
    if (uiBlocked) {
      codes.clear();
      chars.clear();
    }

    // 1. Helm Seat Lock
    if (boatState.isAtHelm) {
      helmWorldOffset.copy(HELM_LOCAL_OFFSET).applyAxisAngle(THREE.Object3D.DEFAULT_UP, boatState.yaw);
      const hx = boatState.position[0] + helmWorldOffset.x;
      const hy = boatState.position[1] + helmWorldOffset.y;
      const hz = boatState.position[2] + helmWorldOffset.z;

      body.setTranslation({ x: hx, y: hy, z: hz }, true);
      body.setLinvel({ x: 0, y: 0, z: 0 }, true);

      const helmCamY = hy + EYE_OFFSET_Y;
      camera.position.set(hx, helmCamY, hz);
      store.tickSurvival(dt, false);
      prevBoatPoseRef.current = {
        x: boatState.position[0],
        y: boatState.position[1],
        z: boatState.position[2],
        yaw: boatState.yaw
      };

      const lastPos = lastSyncPosRef.current;
      if (Math.hypot(hx - lastPos[0], hy - lastPos[1], hz - lastPos[2]) > 0.15) {
        lastSyncPosRef.current = [hx, hy, hz];
        store.setPlayerPos([hx, hy, hz]);
      }

      const helmTerrainY = getTerrainHeight(hx, hz);
      updateDebugTelemetry({
        x: hx,
        y: hy,
        z: hz,
        cameraY: helmCamY,
        terrainY: helmTerrainY,
        floorY: hy - CAPSULE_HALF_EXTENT,
        yaw: yawRef.current,
        pitch: pitchRef.current,
        isGrounded: true,
        onQuayDeck: false
      });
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
          emitCameraYaw();
          body.setTranslation({ x: px, y: py, z: pz }, true);
        }
      }
      prevBoatPoseRef.current = { x: bx, y: by, z: bz, yaw: bYaw };
    } else {
      prevBoatPoseRef.current = null;
    }

    // 3. Movement vector supporting AZERTY (ZQSD), QWERTY (WASD), and Arrow keys
    let moveForward = 0;
    let moveRight = 0;
    if (!uiBlocked) {
      if (codes.has('KeyW') || codes.has('ArrowUp') || chars.has('z') || chars.has('w')) {
        moveForward += 1;
      }
      if (codes.has('KeyS') || codes.has('ArrowDown') || chars.has('s')) {
        moveForward -= 1;
      }
      if (codes.has('KeyD') || codes.has('ArrowRight') || chars.has('d')) {
        moveRight += 1;
      }
      if (codes.has('KeyA') || codes.has('ArrowLeft') || chars.has('q') || chars.has('a')) {
        moveRight -= 1;
      }
    }

    const isMoving = moveForward !== 0 || moveRight !== 0;
    const wantsSprint = !uiBlocked && (codes.has('ShiftLeft') || codes.has('ShiftRight'));

    // Determine water / ground / quay deck state
    const terrainY = getTerrainHeight(px, pz);
    const onQuayDeck =
      px >= QUAY_BOUNDS.minX &&
      px <= QUAY_BOUNDS.maxX &&
      pz >= QUAY_BOUNDS.minZ &&
      pz <= QUAY_BOUNDS.maxZ;
    const floorY =
      onQuayDeck && py >= QUAY_BOUNDS.deckY - 0.25
        ? Math.max(terrainY, QUAY_BOUNDS.deckY)
        : terrainY;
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

    // Anti-tunneling analytical floor clamp on land / quay
    if (!boatState.isOnBoat && !inWater) {
      const minBodyY = floorY + CAPSULE_HALF_EXTENT;
      if (py < minBodyY - 0.02) {
        py = minBodyY;
        body.setTranslation({ x: px, y: py, z: pz }, true);
        nextVy = Math.max(0, nextVy);
      }
    }

    const capsuleBottom = py - CAPSULE_HALF_EXTENT;
    const isGrounded = boatState.isOnBoat
      ? Math.abs(currentVel.y) < 0.35
      : jumpCooldownRef.current <= 0 &&
        capsuleBottom <= floorY + 0.32 &&
        currentVel.y > -1.5 &&
        currentVel.y < 4.5;

    let isJumping = false;
    if (inWater) {
      // Water buoyancy keeps eye level comfortably above wave crest
      const targetBodyY = waveY - 0.15;
      const submergence = targetBodyY - py;
      nextVy = Math.max(-2.0, Math.min(3.2, submergence * 6.5 - currentVel.y * 0.35));
    } else if (!uiBlocked && codes.has('Space') && isGrounded) {
      nextVy = JUMP_VELOCITY;
      jumpCooldownRef.current = 0.2;
      isJumping = true;
    }

    // Look-ahead slope assist to prevent uphill stalls on moorland slopes & steps
    if (isMoving && isGrounded && !isJumping && !inWater && !boatState.isOnBoat) {
      const aheadX = px + moveVec.x * 0.45;
      const aheadZ = pz + moveVec.z * 0.45;
      const aheadTerrainY = getTerrainHeight(aheadX, aheadZ);
      const aheadOnQuay =
        aheadX >= QUAY_BOUNDS.minX &&
        aheadX <= QUAY_BOUNDS.maxX &&
        aheadZ >= QUAY_BOUNDS.minZ &&
        aheadZ <= QUAY_BOUNDS.maxZ;
      const aheadFloorY =
        aheadOnQuay && py >= QUAY_BOUNDS.deckY - 0.25
          ? Math.max(aheadTerrainY, QUAY_BOUNDS.deckY)
          : aheadTerrainY;
      const deltaY = aheadFloorY - floorY;
      if (deltaY > 0.005 && deltaY <= 0.35) {
        nextVy = Math.max(nextVy, deltaY * speed * 1.4);
      }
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
          position: [px, py - CAPSULE_HALF_EXTENT, pz],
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
    const camY = py + EYE_OFFSET_Y + bobY;
    camera.position.set(
      px + rightVec.x * bobSide,
      camY,
      pz + rightVec.z * bobSide
    );

    updateDebugTelemetry({
      x: px,
      y: py,
      z: pz,
      cameraY: camY,
      terrainY,
      floorY,
      yaw: yawRef.current,
      pitch: pitchRef.current,
      isGrounded,
      onQuayDeck
    });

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
      friction={0}
      restitution={0}
      canSleep={false}
      ccd={true}
      colliders={false}
      name="player-capsule"
    >
      <CapsuleCollider args={[CAPSULE_HALF_HEIGHT, CAPSULE_RADIUS]} friction={0} restitution={0} />
    </RigidBody>
  );
}
