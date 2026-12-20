import { useEffect, useMemo, useRef, useState } from 'react';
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
  const [barqueModel, setBarqueModel] = useState<THREE.Group | null>(null);

  const boatBodyRef = useRef<RapierRigidBody>(null);
  const yardGroupRef = useRef<THREE.Object3D | null>(null);
  const sailMeshRef = useRef<THREE.Object3D | null>(null);
  const sailBaseScaleRef = useRef<THREE.Vector3>(new THREE.Vector3(1, 1, 1));
  const furledSailRef = useRef<THREE.Object3D | null>(null);
  const rudderGroupRef = useRef<THREE.Object3D | null>(null);
  const pennantGroupRef = useRef<THREE.Object3D | null>(null);
  const portOarRef = useRef<THREE.Object3D | null>(null);
  const starboardOarRef = useRef<THREE.Object3D | null>(null);
  const hullGroupRef = useRef<THREE.Object3D | null>(null);
  const mooringPostRef = useRef<THREE.Object3D | null>(null);
  const helmTillerRef = useRef<THREE.Object3D | null>(null);

  const keysRef = useRef<Set<string>>(new Set());
  const charsRef = useRef<Set<string>>(new Set());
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

  // Load barque.glb exclusively via AssetManager and bind named sub-nodes
  useEffect(() => {
    let cancelled = false;

    AssetManager.loadGltf('barque')
      .then((group) => {
        if (cancelled) return;
        hullGroupRef.current = group.getObjectByName('barque-hull') ?? null;
        mooringPostRef.current = group.getObjectByName('barque-mooring-post') ?? null;
        helmTillerRef.current = group.getObjectByName('barque-helm-tiller') ?? null;
        rudderGroupRef.current = group.getObjectByName('barque-rudder-group') ?? null;
        yardGroupRef.current = group.getObjectByName('barque-yard-group') ?? null;
        sailMeshRef.current = group.getObjectByName('barque-sail') ?? null;
        furledSailRef.current = group.getObjectByName('barque-furled-sail') ?? null;
        pennantGroupRef.current = group.getObjectByName('barque-pennant') ?? null;
        portOarRef.current = group.getObjectByName('barque-oar-port') ?? null;
        starboardOarRef.current = group.getObjectByName('barque-oar-starboard') ?? null;

        if (sailMeshRef.current) {
          sailBaseScaleRef.current.copy(sailMeshRef.current.scale);
        }

        if (helmTillerRef.current) {
          helmTillerRef.current.userData.interactionTarget = {
            kind: 'boat_helm',
            label: 'Prendre la barre'
          };
        }

        const initialBoat = useGameStore.getState().boatState;
        if (sailMeshRef.current) {
          sailMeshRef.current.visible = initialBoat.sailHoisted;
        }
        if (furledSailRef.current) {
          furledSailRef.current.visible = !initialBoat.sailHoisted;
        }
        if (portOarRef.current) {
          portOarRef.current.visible = !initialBoat.sailHoisted;
        }
        if (starboardOarRef.current) {
          starboardOarRef.current.visible = !initialBoat.sailHoisted;
        }

        setBarqueModel(group);
      })
      .catch((err) => {
        console.error('Failed to load barque.glb', err);
      });

    return () => {
      cancelled = true;
      hullGroupRef.current = null;
      mooringPostRef.current = null;
      helmTillerRef.current = null;
      rudderGroupRef.current = null;
      yardGroupRef.current = null;
      sailMeshRef.current = null;
      furledSailRef.current = null;
      pennantGroupRef.current = null;
      portOarRef.current = null;
      starboardOarRef.current = null;
    };
  }, []);

  // Update interactive userData on hull & mooring post dynamically
  useEffect(() => {
    if (hullGroupRef.current) {
      hullGroupRef.current.userData.interactionTarget = {
        kind: 'boat_board',
        label: isOnBoat ? 'Débarquer sur la rive' : 'Monter à bord'
      };
    }
  }, [barqueModel, isOnBoat]);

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
  }, [barqueModel, boatUnlocked]);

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
      const store = useGameStore.getState();
      if (store.phase !== 'playing' || store.openPanel !== 'none') return;
      if (
        e.target instanceof HTMLElement &&
        (e.target.tagName === 'INPUT' ||
          e.target.tagName === 'TEXTAREA' ||
          e.target.tagName === 'SELECT' ||
          e.target.isContentEditable)
      ) {
        return;
      }

      keysRef.current.add(e.code);
      if (e.key) {
        charsRef.current.add(e.key.toLowerCase());
      }
      if (e.repeat) return;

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
      if (e.key) {
        charsRef.current.delete(e.key.toLowerCase());
      }
    };

    const onBlur = () => {
      keysRef.current.clear();
      charsRef.current.clear();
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
      keysRef.current.clear();
      charsRef.current.clear();
      body.setTranslation(
        { x: INITIAL_BOAT_POS[0], y: INITIAL_BOAT_POS[1], z: INITIAL_BOAT_POS[2] },
        true
      );
      body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      return;
    }

    const keys = keysRef.current;
    const chars = charsRef.current;
    const { boatState, worldState } = store;
    const uiBlocked = store.openPanel !== 'none';
    if (uiBlocked) {
      keys.clear();
      chars.clear();
    }

    let nextRudder = boatState.rudderAngle;
    let nextYard = boatState.yardAngle;
    let nextTrim = boatState.sailTrim;
    let rowInput = 0;

    if (boatState.isAtHelm && !uiBlocked) {
      // Rudder ±35° (AZERTY Q/D, QWERTY A/D, ArrowLeft/ArrowRight; port = +yaw)
      const rudderLeft = keys.has('KeyA') || keys.has('ArrowLeft') || chars.has('q');
      const rudderRight = keys.has('KeyD') || keys.has('ArrowRight') || chars.has('d');
      const rudderDir = (rudderLeft ? 1 : 0) - (rudderRight ? 1 : 0);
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

      // Sail trim (0.25..1.0) or Oar stroke (+1 / -1) (AZERTY Z/S, QWERTY W/S, ArrowUp/ArrowDown)
      const powerForward =
        keys.has('KeyW') || keys.has('ArrowUp') || chars.has('z') || chars.has('w');
      const powerBackward = keys.has('KeyS') || keys.has('ArrowDown') || chars.has('s');
      const powerDir = (powerForward ? 1 : 0) - (powerBackward ? 1 : 0);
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
        const baseScale = sailBaseScaleRef.current;
        sailMeshRef.current.scale.set(baseScale.x, baseScale.y * nextTrim, baseScale.z);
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

      {/* CC0 Barque .glb loaded via AssetManager.loadGltf('barque') */}
      {barqueModel && <primitive object={barqueModel} />}
    </RigidBody>
  );
}
