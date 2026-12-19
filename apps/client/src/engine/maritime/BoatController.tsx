import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { CuboidCollider, RigidBody, useRapier, type RapierRigidBody } from '@react-three/rapier';
import {
  LANDMARK_COORDS,
  getSeaScaleForWeather,
  getTerrainHeight,
  getWaterDepth
} from '@penn-ar-bed/shared';
import { eventBus } from '../../state/eventBus';
import { useGameStore } from '../../state/gameStore';
import { AssetManager } from '../assets/AssetManager';
import { computeHullBuoyancy, DEFAULT_BOAT_MASS_KG } from './buoyancy';
import { findNearestDockZone } from './DockZone';
import {
  MAX_RUDDER_RAD,
  MAX_SAIL_TRIM,
  MAX_YARD_RAD,
  MIN_SAIL_TRIM,
  computeSailAndOarForces
} from './sailPhysics';

const INITIAL_BOAT_POS: [number, number, number] = [
  LANDMARK_COORDS.mooredBoat.x,
  0.4,
  LANDMARK_COORDS.mooredBoat.z
];
const INITIAL_BOAT_YAW = Math.PI * 0.15;
const ANCHOR_MAX_DRIFT_M = 4.0;
const ANCHOR_MAX_DEPTH_M = 15.0;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function findDryShorePointNear(x: number, z: number): [number, number, number] {
  let bestX = x;
  let bestZ = z;
  let bestH = getTerrainHeight(x, z);

  for (let radius = 2.0; radius <= 7.0; radius += 1.5) {
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const sx = x + Math.cos(a) * radius;
      const sz = z + Math.sin(a) * radius;
      const h = getTerrainHeight(sx, sz);
      if (h > bestH) {
        bestH = h;
        bestX = sx;
        bestZ = sz;
      }
    }
    if (bestH >= 0.25) break;
  }

  return [bestX, Math.max(0.2, bestH) + 1.0, bestZ];
}

export function BoatController() {
  const { rigidBodyStates } = useRapier();
  const boatBodyRef = useRef<RapierRigidBody>(null);
  const yardGroupRef = useRef<THREE.Group>(null);
  const sailMeshRef = useRef<THREE.Mesh>(null);
  const furledSailRef = useRef<THREE.Mesh>(null);
  const rudderGroupRef = useRef<THREE.Group>(null);
  const pennantGroupRef = useRef<THREE.Group>(null);
  const portOarRef = useRef<THREE.Group>(null);
  const starboardOarRef = useRef<THREE.Group>(null);
  const hullGroupRef = useRef<THREE.Group>(null);
  const mooringPostRef = useRef<THREE.Group>(null);

  const keysRef = useRef<Set<string>>(new Set());
  const anchorPointRef = useRef<{ x: number; z: number } | null>({
    x: LANDMARK_COORDS.mooredBoat.x,
    z: LANDMARK_COORDS.mooredBoat.z
  });
  const oarPhaseRef = useRef(0);
  const capsizeCooldownRef = useRef(0);

  const quatTmp = useMemo(() => new THREE.Quaternion(), []);
  const eulerTmp = useMemo(() => new THREE.Euler(0, 0, 0, 'YXZ'), []);
  const starboardVec = useMemo(() => new THREE.Vector3(), []);
  const upVec = useMemo(() => new THREE.Vector3(), []);
  const localVecTmp = useMemo(() => new THREE.Vector3(), []);

  const boatUnlocked = useGameStore((s) => s.worldState.flags.boatUnlocked);
  const isOnBoat = useGameStore((s) => s.boatState.isOnBoat);

  const materials = useMemo(() => {
    const oakHull = AssetManager.createWeatheredWoodMaterial({
      repeat: [2, 3],
      tint: '#785a40',
      cacheKey: 'boat-oak-hull'
    });
    const darkOak = AssetManager.createWeatheredWoodMaterial({
      repeat: [1, 2],
      tint: '#4f3a29',
      cacheKey: 'boat-dark-oak'
    });
    const sailLinen = new THREE.MeshStandardMaterial({
      color: '#dfd5bf',
      roughness: 0.88,
      metalness: 0.02,
      side: THREE.DoubleSide
    });
    const furledLinen = new THREE.MeshStandardMaterial({
      color: '#c9bea7',
      roughness: 0.9,
      metalness: 0.02
    });
    const rope = new THREE.MeshStandardMaterial({
      color: '#8b7757',
      roughness: 0.92,
      metalness: 0.02
    });
    const iron = new THREE.MeshStandardMaterial({
      color: '#2e3236',
      roughness: 0.5,
      metalness: 0.8
    });
    const pennant = new THREE.MeshStandardMaterial({
      color: '#9c2f27',
      roughness: 0.72,
      metalness: 0.05,
      side: THREE.DoubleSide
    });

    return { oakHull, darkOak, sailLinen, furledLinen, rope, iron, pennant };
  }, []);

  const hullGeometry = useMemo(() => {
    // Sculpted 5.2m x 2.1m medieval Breton barque hull shell (curved ribs/planks profile)
    const length = 5.2;
    const halfLen = length / 2;
    const maxHalfBeam = 1.05;
    const stations = 12;
    const profilePts = 7; // port gunwale -> port bilge -> keel -> starboard bilge -> starboard gunwale

    const vertices: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let s = 0; s <= stations; s++) {
      const t = s / stations; // 0 = stern (-Z), 1 = bow (+Z)
      const z = -halfLen + t * length;

      // Taper beam sharply at bow, moderately at transom stern
      const bowTaper = t > 0.5 ? Math.pow(Math.cos(((t - 0.5) / 0.5) * (Math.PI / 2)), 0.68) : 1.0;
      const sternTaper = t < 0.35 ? 0.58 + 0.42 * Math.sin(((t / 0.35) * Math.PI) / 2) : 1.0;
      const beam = maxHalfBeam * bowTaper * sternTaper;

      // Sheer line rises slightly at bow & stern
      const sheerLift = 0.18 * Math.pow(Math.abs(t - 0.48) * 2, 1.8);
      const gunwaleY = 0.48 + sheerLift;
      const keelY = -0.34 + 0.14 * Math.pow(Math.max(0, t - 0.7) / 0.3, 2);

      const ring: Array<[number, number]> = [
        [-beam, gunwaleY],
        [-beam * 0.92, 0.08],
        [-beam * 0.56, keelY + 0.12],
        [0, keelY],
        [beam * 0.56, keelY + 0.12],
        [beam * 0.92, 0.08],
        [beam, gunwaleY]
      ];

      for (let p = 0; p < profilePts; p++) {
        vertices.push(ring[p][0], ring[p][1], z);
        uvs.push(t * 2, p / (profilePts - 1));
      }
    }

    for (let s = 0; s < stations; s++) {
      for (let p = 0; p < profilePts - 1; p++) {
        const a = s * profilePts + p;
        const b = (s + 1) * profilePts + p;
        const c = (s + 1) * profilePts + (p + 1);
        const d = s * profilePts + (p + 1);
        indices.push(a, d, b);
        indices.push(b, d, c);
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geom.setIndex(indices);
    geom.computeVertexNormals();
    return geom;
  }, []);

  const sailGeometry = useMemo(() => {
    const geom = new THREE.PlaneGeometry(2.45, 2.25, 10, 8);
    // Subtle wind-billow curve along +Z
    const pos = geom.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const nx = x / 1.225;
      const ny = y / 1.125;
      const belly = Math.max(0, 1 - nx * nx * 0.75) * Math.max(0, 1 - ny * ny * 0.65) * 0.28;
      pos.setZ(i, belly);
    }
    geom.computeVertexNormals();
    return geom;
  }, []);

  const pennantGeometry = useMemo(() => {
    const shape = new THREE.Shape();
    shape.moveTo(0, 0.08);
    shape.lineTo(0, -0.08);
    shape.lineTo(0.68, 0);
    shape.closePath();
    const geom = new THREE.ShapeGeometry(shape);
    // Orient along +Z local (downwind direction when rotated around Y)
    geom.rotateY(-Math.PI / 2);
    return geom;
  }, []);

  // Update interactive userData on hull & mooring post dynamically
  useEffect(() => {
    if (hullGroupRef.current) {
      hullGroupRef.current.userData.interactionTarget = {
        kind: 'boat_board',
        label: isOnBoat ? 'Débarquer sur la rive' : 'Monter à bord'
      };
    }
  }, [isOnBoat]);

  useEffect(() => {
    if (mooringPostRef.current) {
      if (!boatUnlocked) {
        mooringPostRef.current.userData.interactionTarget = {
          kind: 'boat_mooring',
          label: 'Amarres de la barque'
        };
      } else {
        delete mooringPostRef.current.userData.interactionTarget;
      }
    }
  }, [boatUnlocked]);

  const movePlayerCapsule = (x: number, y: number, z: number) => {
    for (const rbState of rigidBodyStates.values()) {
      if (rbState.object?.name === 'player-capsule') {
        rbState.rigidBody.setTranslation({ x, y, z }, true);
        rbState.rigidBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
        useGameStore.getState().setPlayerPos([x, y, z]);
        return true;
      }
    }
    return false;
  };

  // Helm & boarding/disembarking keyboard handlers (physical event.code)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      keysRef.current.add(e.code);
      if (e.repeat) return;

      const store = useGameStore.getState();
      if (store.phase !== 'playing' || store.openPanel !== 'none') return;

      const { boatState, worldState, hoveredTarget, keyboardLayout } = store;

      // Active Helm Discrete Toggles
      if (boatState.isAtHelm) {
        if (e.code === 'KeyV') {
          const nextHoisted = !boatState.sailHoisted;
          store.updateBoatState({ sailHoisted: nextHoisted });
          store.setNotification(
            nextHoisted
              ? 'Voile carrée hissée ([Z/S] Écoute · [A/E] Vergue).'
              : 'Voile carguée — passage aux avirons ([Z/S] Ramer).'
          );
          return;
        }

        if (e.code === 'KeyR') {
          const body = boatBodyRef.current;
          const pos = body ? body.translation() : { x: boatState.position[0], z: boatState.position[2] };
          const depth = getWaterDepth(pos.x, pos.z);

          if (!boatState.anchored) {
            if (depth >= ANCHOR_MAX_DEPTH_M) {
              store.setNotification(
                `Fond trop profond (${depth.toFixed(1)}m > 15m) pour jeter l'ancre !`
              );
              return;
            }
            anchorPointRef.current = { x: pos.x, z: pos.z };
            store.updateBoatState({ anchored: true });
            store.setNotification(`Ancre mouillée (${depth.toFixed(1)}m de fond).`);
          } else {
            anchorPointRef.current = null;
            store.updateBoatState({ anchored: false });
            store.setNotification('Ancre levée — la barque est libre.');
          }
          return;
        }

        if (e.code === 'KeyF' || e.code === 'Space') {
          store.updateBoatState({ isAtHelm: false });
          store.setNotification('Barre lâchée — vous pouvez circuler sur le pont.');
          return;
        }
        return;
      }

      // Boarding / Taking Helm / Disembarking when NOT at helm
      const isInteractKey =
        e.code === 'KeyE' || (keyboardLayout === 'qwerty' && e.code === 'KeyF');
      if (!isInteractKey) return;

      if (hoveredTarget?.kind === 'boat_helm') {
        if (!worldState.flags.boatUnlocked) {
          store.setNotification(
            'La barque est verrouillée par Yannig ar Bleiz. Parlez-lui, payez le passage ou détachez les amarres de nuit.'
          );
          return;
        }
        store.updateBoatState({ isOnBoat: true, isAtHelm: true });
        store.setNotification(
          'À la barre : [Q/D] Gouvernail · [A/E] Vergue · [V] Voile/Avirons · [R] Ancre · [F/Espace] Quitter'
        );
        return;
      }

      if (hoveredTarget?.kind === 'boat_board') {
        if (boatState.isOnBoat) {
          const [bx, , bz] = boatState.position;
          const nearest = findNearestDockZone(bx, bz);
          const depth = getWaterDepth(bx, bz);

          if (nearest.inRange) {
            const [sx, sy, sz] = nearest.zone.shoreLandingPos;
            movePlayerCapsule(sx, sy, sz);
            store.updateBoatState({ isOnBoat: false, isAtHelm: false });
            store.setNotification(`Débarqué : ${nearest.zone.name}.`);
          } else if (depth < 1.35) {
            const [sx, sy, sz] = findDryShorePointNear(bx, bz);
            movePlayerCapsule(sx, sy, sz);
            store.updateBoatState({ isOnBoat: false, isAtHelm: false });
            store.setNotification('Vous mettez pied à terre.');
          } else {
            store.setNotification(
              "Trop loin du rivage pour débarquer (approchez d'un mouillage ou d'une grève)."
            );
          }
          return;
        }

        if (!worldState.flags.boatUnlocked) {
          store.setNotification(
            'La barque est amarrée par Yannig ar Bleiz. Gagnez sa confiance, payez-le ou agissez de nuit.'
          );
          return;
        }

        const body = boatBodyRef.current;
        const bx = body ? body.translation().x : boatState.position[0];
        const by = body ? body.translation().y : boatState.position[1];
        const bz = body ? body.translation().z : boatState.position[2];
        const bYaw = boatState.yaw;

        // Place player cleanly on deck slightly aft of mast
        const deckWorldX = bx + Math.sin(bYaw) * -0.45;
        const deckWorldZ = bz + Math.cos(bYaw) * -0.45;
        movePlayerCapsule(deckWorldX, by + 1.15, deckWorldZ);
        store.updateBoatState({ isOnBoat: true, isAtHelm: false });
        store.setNotification('À bord de la barque. Regardez la barre à la poupe pour gouverner.');
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
    };

    const onBlur = () => {
      keysRef.current.clear();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [rigidBodyStates]);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.04);
    const body = boatBodyRef.current;
    if (!body) return;

    const store = useGameStore.getState();
    if (capsizeCooldownRef.current > 0) {
      capsizeCooldownRef.current = Math.max(0, capsizeCooldownRef.current - dt);
    }

    const trans = body.translation();
    const rot = body.rotation();
    const linvel = body.linvel();
    const angvel = body.angvel();

    quatTmp.set(rot.x, rot.y, rot.z, rot.w);
    eulerTmp.setFromQuaternion(quatTmp, 'YXZ');
    const yaw = eulerTmp.y;
    const pitch = eulerTmp.x;

    // Continuous roll angle even under combined pitch/yaw
    starboardVec.set(1, 0, 0).applyQuaternion(quatTmp);
    upVec.set(0, 1, 0).applyQuaternion(quatTmp);
    const roll = Math.atan2(starboardVec.y, upVec.y);

    if (store.phase !== 'playing') {
      body.setTranslation(
        { x: INITIAL_BOAT_POS[0], y: INITIAL_BOAT_POS[1], z: INITIAL_BOAT_POS[2] },
        true
      );
      body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      return;
    }

    const keys = keysRef.current;
    const { boatState, worldState } = store;
    const uiBlocked = store.openPanel !== 'none';

    let nextRudder = boatState.rudderAngle;
    let nextYard = boatState.yardAngle;
    let nextTrim = boatState.sailTrim;
    let rowInput = 0;

    if (boatState.isAtHelm && !uiBlocked) {
      // KeyA / KeyD -> rudder ±35° (KeyA = port = +yaw)
      const rudderDir = (keys.has('KeyA') ? 1 : 0) - (keys.has('KeyD') ? 1 : 0);
      if (rudderDir !== 0) {
        nextRudder = clamp(nextRudder + rudderDir * 1.85 * dt, -MAX_RUDDER_RAD, MAX_RUDDER_RAD);
      } else {
        // Gentle self-centering when helm tiller released
        const decay = 1.15 * dt;
        nextRudder = Math.abs(nextRudder) <= decay ? 0 : nextRudder - Math.sign(nextRudder) * decay;
      }

      // KeyQ / KeyE -> yardarm -60°..+60°
      const yardDir = (keys.has('KeyQ') ? 1 : 0) - (keys.has('KeyE') ? 1 : 0);
      if (yardDir !== 0) {
        nextYard = clamp(nextYard + yardDir * 1.15 * dt, -MAX_YARD_RAD, MAX_YARD_RAD);
      }

      // KeyW / KeyS -> Sail trim (0.25..1.0) or Oar stroke (+1 / -1)
      const powerDir = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
      if (boatState.sailHoisted) {
        if (powerDir !== 0) {
          nextTrim = clamp(nextTrim + powerDir * 0.65 * dt, MIN_SAIL_TRIM, MAX_SAIL_TRIM);
        }
      } else {
        rowInput = powerDir;
      }
    } else {
      const decay = 1.4 * dt;
      nextRudder = Math.abs(nextRudder) <= decay ? 0 : nextRudder - Math.sign(nextRudder) * decay;
    }

    // 1. Multi-point Gerstner Buoyancy
    const seaScale = getSeaScaleForWeather(worldState.weather);
    const buoyancy = computeHullBuoyancy({
      position: [trans.x, trans.y, trans.z],
      quaternion: [rot.x, rot.y, rot.z, rot.w],
      linearVelocity: [linvel.x, linvel.y, linvel.z],
      angularVelocity: [angvel.x, angvel.y, angvel.z],
      timeSec: state.clock.elapsedTime,
      tideHeight: worldState.tideHeight,
      seaScale,
      massKg: DEFAULT_BOAT_MASS_KG
    });

    // 2. Square-Rigged Sail & Oar Physics
    const sailOut = computeSailAndOarForces({
      boatYaw: yaw,
      boatRoll: roll,
      boatVelocity: [linvel.x, linvel.y, linvel.z],
      windDirectionRad: worldState.wind.directionRad,
      windSpeedKnots: worldState.wind.speedKnots,
      gustFactor: worldState.wind.gustFactor,
      sailHoisted: boatState.sailHoisted,
      sailTrim: nextTrim,
      yardAngle: nextYard,
      rudderAngle: nextRudder,
      rowInput,
      submersionRatio: buoyancy.submersionRatio
    });

    // 3. Apply impulses (buoyancy + sail/oar)
    let fx = buoyancy.force[0] + sailOut.worldForce[0];
    const fy = buoyancy.force[1];
    let fz = buoyancy.force[2] + sailOut.worldForce[2];

    // Anchor restoring spring (keeps boat within 4m of anchor drop point)
    if (boatState.anchored) {
      if (!anchorPointRef.current) {
        anchorPointRef.current = { x: trans.x, z: trans.z };
      }
      const ax = anchorPointRef.current.x;
      const az = anchorPointRef.current.z;
      const dx = trans.x - ax;
      const dz = trans.z - az;
      const dist = Math.hypot(dx, dz);

      if (dist > 0.35) {
        const stretch = dist > ANCHOR_MAX_DRIFT_M ? dist - ANCHOR_MAX_DRIFT_M : 0;
        const springK = dist > ANCHOR_MAX_DRIFT_M ? 3400 : 420;
        const pullMag = (dist * 420 + stretch * springK) / dist;
        fx -= dx * pullMag;
        fz -= dz * pullMag;
      }
      // Mooring rope horizontal damping
      fx -= linvel.x * 480;
      fz -= linvel.z * 480;
    }

    const tx = buoyancy.torque[0] + sailOut.worldTorque[0];
    const ty = buoyancy.torque[1] + sailOut.worldTorque[1];
    const tz = buoyancy.torque[2] + sailOut.worldTorque[2];

    body.applyImpulse(
      {
        x: clamp(fx * dt, -3500, 3500),
        y: clamp(fy * dt, -3500, 3500),
        z: clamp(fz * dt, -3500, 3500)
      },
      true
    );
    body.applyTorqueImpulse(
      {
        x: clamp(tx * dt, -2200, 2200),
        y: clamp(ty * dt, -2200, 2200),
        z: clamp(tz * dt, -2200, 2200)
      },
      true
    );

    // 4. Shallow water grounding protection (never sink below seabed)
    const seabedY = getTerrainHeight(trans.x, trans.z);
    const minHullY = seabedY + 0.34;
    let clampedY = trans.y;
    if (trans.y < minHullY) {
      clampedY = minHullY;
      body.setTranslation({ x: trans.x, y: clampedY, z: trans.z }, true);
      if (linvel.y < 0) {
        body.setLinvel({ x: linvel.x * 0.85, y: 0, z: linvel.z * 0.85 }, true);
      }
    }

    // 5. Auto-disembark safeguard if player walks/jumps off the boat deck
    if (boatState.isOnBoat && !boatState.isAtHelm) {
      const [px, , pz] = store.playerPos;
      localVecTmp.set(px - trans.x, 0, pz - trans.z);
      localVecTmp.applyAxisAngle(THREE.Object3D.DEFAULT_UP, -yaw);
      if (Math.abs(localVecTmp.x) > 1.55 || Math.abs(localVecTmp.z) > 3.1) {
        store.updateBoatState({ isOnBoat: false });
      }
    }

    // 6. Non-punitive capsize detection & fail-forward shore recovery (|roll| > 65°)
    if (sailOut.isCapsized && capsizeCooldownRef.current <= 0) {
      // If nobody is aboard (e.g. moored boat settling in waves), quietly self-right without disturbing the player
      if (!boatState.isOnBoat && !boatState.isAtHelm) {
        const nearest = findNearestDockZone(trans.x, trans.z);
        const [rx, ry, rz] = nearest.zone.boatMooringPos;
        body.setTranslation({ x: rx, y: ry, z: rz }, true);
        body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
        body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        body.setAngvel({ x: 0, y: 0, z: 0 }, true);
        return;
      }
      capsizeCooldownRef.current = 4.0;

      if (store.lanternOn) {
        store.toggleLantern();
      }

      const check = store.triggerSkillCheck({
        skill: 'athletisme',
        dc: 11,
        targetId: `capsize-${Math.round(state.clock.elapsedTime * 10)}`,
        approachKey: 'capsize_swim',
        label: 'Chavirage — Survie en mer'
      });
      const checkSuccess = check.ok ? check.success : false;

      const nearest = findNearestDockZone(trans.x, trans.z);
      const [rx, ry, rz] = nearest.zone.boatMooringPos;
      const [sx, sy, sz] = nearest.zone.shoreLandingPos;

      anchorPointRef.current = { x: rx, z: rz };
      body.setTranslation({ x: rx, y: ry, z: rz }, true);
      body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      body.setAngvel({ x: 0, y: 0, z: 0 }, true);

      movePlayerCapsule(sx, sy, sz);

      store.updateBoatState({
        position: [rx, ry, rz],
        yaw: 0,
        roll: 0,
        pitch: 0,
        sailHoisted: false,
        anchored: true,
        isOnBoat: false,
        isAtHelm: false
      });

      eventBus.emit('onCapsize', {
        position: [trans.x, clampedY, trans.z],
        checkSuccess,
        recoveryPoi: nearest.zone.poiId
      });

      store.setNotification(
        checkSuccess
          ? `Chavirage ! Vous nagez vigoureusement jusqu'à ${nearest.zone.name} ; votre lanterne s'est éteinte.`
          : `Chavirage ! Les courants vous rejettent épuisé sur ${nearest.zone.name} ; votre lanterne s'est éteinte.`
      );
      return;
    }

    // 7. Visual rig updates (yardarm, sail trim/furl, oars, rudder, mast telltale pennant)
    if (yardGroupRef.current) {
      yardGroupRef.current.rotation.y = nextYard;
    }
    if (sailMeshRef.current && furledSailRef.current) {
      sailMeshRef.current.visible = boatState.sailHoisted;
      furledSailRef.current.visible = !boatState.sailHoisted;
      if (boatState.sailHoisted) {
        sailMeshRef.current.scale.set(1, nextTrim, 1);
        sailMeshRef.current.position.y = -1.15 * nextTrim;
      }
    }
    if (rudderGroupRef.current) {
      rudderGroupRef.current.rotation.y = nextRudder;
    }
    if (pennantGroupRef.current) {
      const flutter =
        Math.sin(state.clock.elapsedTime * (5 + sailOut.apparentWindKnots * 0.45)) * 0.08;
      pennantGroupRef.current.rotation.y = sailOut.pennantLocalYawRad + flutter;
    }
    if (portOarRef.current && starboardOarRef.current) {
      const rowingActive = !boatState.sailHoisted;
      portOarRef.current.visible = rowingActive;
      starboardOarRef.current.visible = rowingActive;
      if (rowingActive) {
        if (Math.abs(rowInput) > 0.05) {
          oarPhaseRef.current += rowInput * dt * 4.2;
        }
        const sweep = Math.sin(oarPhaseRef.current) * 0.45;
        const dip = Math.cos(oarPhaseRef.current) * 0.18;
        portOarRef.current.rotation.set(0, sweep, 0.25 + dip);
        starboardOarRef.current.rotation.set(0, -sweep, -0.25 - dip);
      }
    }

    // 8. Sync state to Zustand store
    store.updateBoatState({
      position: [trans.x, clampedY, trans.z],
      yaw,
      roll,
      pitch,
      rudderAngle: nextRudder,
      yardAngle: nextYard,
      sailTrim: nextTrim,
      pointOfSail: sailOut.pointOfSail,
      apparentWindKnots: sailOut.apparentWindKnots,
      apparentWindAngleRad: sailOut.apparentWindAngleRad
    });
  });

  return (
    <RigidBody
      ref={boatBodyRef}
      type="dynamic"
      colliders={false}
      position={INITIAL_BOAT_POS}
      rotation={[0, INITIAL_BOAT_YAW, 0]}
      linearDamping={0.05}
      angularDamping={0.05}
      canSleep={false}
      name="breton-barque"
    >
      {/* Physics Colliders: Deck floor + Gunwales + Bow/Stern stops */}
      <CuboidCollider args={[0.92, 0.24, 2.35]} position={[0, -0.11, 0]} mass={DEFAULT_BOAT_MASS_KG} />
      <CuboidCollider args={[0.09, 0.28, 2.15]} position={[-0.95, 0.34, 0]} mass={0.1} />
      <CuboidCollider args={[0.09, 0.28, 2.15]} position={[0.95, 0.34, 0]} mass={0.1} />
      <CuboidCollider args={[0.65, 0.3, 0.12]} position={[0, 0.36, -2.38]} mass={0.1} />
      <CuboidCollider args={[0.45, 0.34, 0.18]} position={[0, 0.4, 2.38]} mass={0.1} />

      {/* Interactive Hull & Gunwales Group */}
      <group ref={hullGroupRef} name="barque-hull">
        {/* Main curved oak plank hull */}
        <mesh geometry={hullGeometry} material={materials.oakHull} castShadow receiveShadow />

        {/* Deck planking */}
        <mesh position={[0, 0.12, 0]} material={materials.darkOak} receiveShadow castShadow>
          <boxGeometry args={[1.68, 0.06, 4.35]} />
        </mesh>

        {/* Keel timber */}
        <mesh position={[0, -0.37, 0.05]} material={materials.darkOak} castShadow>
          <boxGeometry args={[0.12, 0.16, 4.7]} />
        </mesh>

        {/* Bow stempost & sternpost */}
        <mesh position={[0, 0.42, 2.48]} rotation={[0.35, 0, 0]} material={materials.darkOak} castShadow>
          <boxGeometry args={[0.14, 0.95, 0.18]} />
        </mesh>
        <mesh position={[0, 0.42, -2.48]} rotation={[-0.18, 0, 0]} material={materials.darkOak} castShadow>
          <boxGeometry args={[0.16, 0.85, 0.16]} />
        </mesh>

        {/* Port & Starboard gunwale rails */}
        <mesh position={[-0.98, 0.52, -0.1]} material={materials.darkOak} castShadow receiveShadow>
          <boxGeometry args={[0.12, 0.12, 4.2]} />
        </mesh>
        <mesh position={[0.98, 0.52, -0.1]} material={materials.darkOak} castShadow receiveShadow>
          <boxGeometry args={[0.12, 0.12, 4.2]} />
        </mesh>

        {/* 3 Oak thwarts (rowing/sailing benches) */}
        {[-1.05, 0.05, 1.15].map((tz, i) => (
          <mesh
            key={`thwart-${i}`}
            position={[0, 0.34, tz]}
            material={materials.oakHull}
            castShadow
            receiveShadow
          >
            <boxGeometry args={[1.64, 0.08, 0.32]} />
          </mesh>
        ))}
      </group>

      {/* Mooring Rope Post (only interactable when boatUnlocked === false) */}
      <group ref={mooringPostRef} position={[-0.68, 0.62, 1.85]} name="barque-mooring-post">
        <mesh material={materials.darkOak} castShadow>
          <cylinderGeometry args={[0.07, 0.09, 0.48, 8]} />
        </mesh>
        <mesh position={[0, 0.1, 0]} rotation={[Math.PI / 2, 0, 0]} material={materials.rope}>
          <torusGeometry args={[0.095, 0.025, 6, 12]} />
        </mesh>
      </group>

      {/* Rudder & Tiller Helm Target at Stern (0, 1.0, -1.75) */}
      <group
        position={[0, 0.52, -2.52]}
        userData={{ interactionTarget: { kind: 'boat_helm', label: 'Prendre la barre' } }}
        name="barque-helm-tiller"
      >
        <group ref={rudderGroupRef}>
          {/* Submerged rudder blade */}
          <mesh position={[0, -0.45, -0.12]} material={materials.darkOak} castShadow>
            <boxGeometry args={[0.08, 0.85, 0.48]} />
          </mesh>
          {/* Iron pintle straps */}
          <mesh position={[0, -0.18, -0.02]} material={materials.iron}>
            <boxGeometry args={[0.11, 0.07, 0.22]} />
          </mesh>
          {/* Tiller bar extending forward into stern cockpit around (0, 1.0, -1.75) */}
          <mesh position={[0, 0.42, 0.52]} rotation={[0.12, 0, 0]} material={materials.oakHull} castShadow>
            <boxGeometry args={[0.09, 0.09, 1.25]} />
          </mesh>
        </group>
        {/* Invisible raycast comfort hitbox at tiller seat (0, 1.0, -1.75 in boat space) */}
        <mesh position={[0, 0.48, 0.77]} visible={false}>
          <boxGeometry args={[0.65, 0.65, 0.95]} />
        </mesh>
      </group>

      {/* Mast, Rotating Yardarm, Square Linen Sail & Dynamic Telltale Pennant */}
      <group position={[0, 0.12, 0.35]} name="barque-mast-rig">
        {/* Main oak mast */}
        <mesh position={[0, 2.05, 0]} material={materials.darkOak} castShadow>
          <cylinderGeometry args={[0.065, 0.105, 4.1, 10]} />
        </mesh>

        {/* Masthead telltale pennant (penon) pointing downwind in apparent wind */}
        <group ref={pennantGroupRef} position={[0, 4.08, 0]} name="barque-pennant">
          <mesh geometry={pennantGeometry} material={materials.pennant} castShadow />
        </group>

        {/* Rotating Yardarm & Square Linen Sail */}
        <group ref={yardGroupRef} position={[0, 3.35, 0]}>
          {/* Yardarm wooden spar */}
          <mesh rotation={[0, 0, Math.PI / 2]} material={materials.darkOak} castShadow>
            <cylinderGeometry args={[0.045, 0.045, 2.75, 8]} />
          </mesh>

          {/* Hoisted Square Linen Sail */}
          <mesh
            ref={sailMeshRef}
            position={[0, -1.15, 0.06]}
            geometry={sailGeometry}
            material={materials.sailLinen}
            castShadow
            receiveShadow
          />

          {/* Furled sail bundle when lowered */}
          <mesh
            ref={furledSailRef}
            position={[0, -0.1, 0.05]}
            rotation={[0, 0, Math.PI / 2]}
            material={materials.furledLinen}
            castShadow
            visible={false}
          >
            <cylinderGeometry args={[0.11, 0.11, 2.35, 8]} />
          </mesh>
        </group>
      </group>

      {/* Port & Starboard Animated Oars (visible when sail furled) */}
      <group ref={portOarRef} position={[-0.98, 0.56, 0.25]} name="barque-oar-port">
        <mesh position={[-1.05, -0.15, 0]} rotation={[0, 0, Math.PI / 2 + 0.18]} material={materials.oakHull} castShadow>
          <cylinderGeometry args={[0.032, 0.038, 2.4, 7]} />
        </mesh>
        <mesh position={[-2.15, -0.35, 0]} rotation={[0.15, 0, 0.18]} material={materials.darkOak} castShadow>
          <boxGeometry args={[0.42, 0.14, 0.035]} />
        </mesh>
      </group>

      <group ref={starboardOarRef} position={[0.98, 0.56, 0.25]} name="barque-oar-starboard">
        <mesh position={[1.05, -0.15, 0]} rotation={[0, 0, Math.PI / 2 - 0.18]} material={materials.oakHull} castShadow>
          <cylinderGeometry args={[0.032, 0.038, 2.4, 7]} />
        </mesh>
        <mesh position={[2.15, -0.35, 0]} rotation={[0.15, 0, -0.18]} material={materials.darkOak} castShadow>
          <boxGeometry args={[0.42, 0.14, 0.035]} />
        </mesh>
      </group>
    </RigidBody>
  );
}
