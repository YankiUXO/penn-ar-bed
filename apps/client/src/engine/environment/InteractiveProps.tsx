import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { RigidBody } from '@react-three/rapier';
import {
  LANDMARK_COORDS,
  QUAY_BOUNDS,
  createCharacterFromArchetype,
  getSkillBonus,
  getTerrainHeight,
  type SkillId
} from '@penn-ar-bed/shared';
import { useGameStore } from '../../state/gameStore';
import { AssetManager } from '../assets/AssetManager';
import type { InteractionTarget } from '../player/InteractionRay';

export type PropInteractionKind =
  | 'stele'
  | 'chest'
  | 'currents'
  | 'bell_shrine'
  | 'boat_mooring';

export interface PropInteractionOptions {
  skill?: SkillId;
  relicChoice?: 'submerged' | 'kept';
  rng?: () => number;
}

export interface PropInteractionOutcome {
  handled: boolean;
  kind: PropInteractionKind;
  success: boolean;
  message: string;
  locked?: boolean;
}

const CURRENTS_MARKER_XZ = { x: 10, z: 4 } as const;
const MOORING_RING_POS: [number, number, number] = [2.45, QUAY_BOUNDS.deckY, 11.8];

let submergeConfirmArmedAt = 0;

function pickBestUnlockedApproach(
  candidates: ReadonlyArray<{ skill: SkillId; dc: number }>,
  targetId: string,
  lockedChecks: readonly string[],
  preferredSkill?: SkillId
): { skill: SkillId; dc: number } | null {
  const state = useGameStore.getState();
  const character = state.character ?? createCharacterFromArchetype('erudit_barde');

  if (preferredSkill) {
    const match = candidates.find((c) => c.skill === preferredSkill);
    if (match && !lockedChecks.includes(`${targetId}:${match.skill}`)) {
      return match;
    }
  }

  const unlocked = candidates.filter((c) => !lockedChecks.includes(`${targetId}:${c.skill}`));
  if (unlocked.length === 0) return null;

  unlocked.sort(
    (a, b) =>
      getSkillBonus(character, b.skill) - b.dc - (getSkillBonus(character, a.skill) - a.dc)
  );
  return unlocked[0];
}

export function executePropInteraction(
  kind: PropInteractionKind,
  options: PropInteractionOptions = {}
): PropInteractionOutcome {
  const state = useGameStore.getState();
  const { worldState, lockedChecks, activeSpells } = state;

  switch (kind) {
    case 'stele': {
      if (worldState.flags.steleDeciphered) {
        const message =
          "La stèle de Saint-Tugen est déjà déchiffrée : ses runes désignent l'Îlot de la Cloche au large.";
        state.setNotification(message);
        return { handled: true, kind, success: true, message };
      }

      const approach = pickBestUnlockedApproach(
        [
          { skill: 'arcane', dc: 12 },
          { skill: 'histoire', dc: 12 }
        ],
        'stele',
        lockedChecks,
        options.skill
      );

      if (!approach) {
        if (activeSpells.gwelRemainingSec > 0) {
          state.setWorldState({
            flags: { ...useGameStore.getState().worldState.flags, steleDeciphered: true }
          });
          state.applyMutations(
            [
              { type: 'reveal_poi', poiId: 'isle' },
              { type: 'set_quest_stage', questId: 'secret_chapelle', stage: 'completed' },
              {
                type: 'add_rumor',
                rumorId: 'stele_ys_clue',
                text: "La Vision Runique éclaire la stèle : une relique d'Ys repose au sud de l'Îlot de la Cloche (-35, 139)."
              }
            ],
            'stele'
          );
          const message =
            "Gwel-Ar-C'hoad révèle les runes de la stèle ! Le chemin vers l'Îlot de la Cloche apparaît.";
          state.setNotification(message);
          return { handled: true, kind, success: true, message };
        }

        const message =
          "Les runes vous échappent pour l'instant. Utilisez Vision Runique [2] ou interrogez Katell ar Gwern.";
        state.setNotification(message);
        return { handled: true, kind, success: false, locked: true, message };
      }

      const result = state.triggerSkillCheck({
        skill: approach.skill,
        dc: approach.dc,
        targetId: 'stele',
        approachKey: approach.skill,
        label: 'Déchiffrer la stèle de Saint-Tugen',
        rng: options.rng
      });

      if (result.ok && result.success) {
        state.setWorldState({
          flags: { ...useGameStore.getState().worldState.flags, steleDeciphered: true }
        });
        state.applyMutations(
          [
            { type: 'reveal_poi', poiId: 'isle' },
            { type: 'set_quest_stage', questId: 'secret_chapelle', stage: 'completed' },
            {
              type: 'add_rumor',
              rumorId: 'stele_ys_clue',
              text: "Les runes de Saint-Tugen révèlent l'Îlot de la Cloche et sa relique engloutie (-35, 139)."
            }
          ],
          'stele'
        );
        const message =
          "Stèle déchiffrée ! Les gravures révèlent la passe vers l'Îlot de la Cloche.";
        state.setNotification(message);
        return { handled: true, kind, success: true, message };
      }

      const message = result.ok
        ? `Les runes résistent (${result.total} vs DD ${approach.dc}). Essayez une autre voie ou invoquez Gwel-Ar-C'hoad [2].`
        : 'Approche déjà tentée.';
      state.setNotification(message);
      return { handled: true, kind, success: false, locked: !result.ok, message };
    }

    case 'chest': {
      if (worldState.flags.chestOpened) {
        const message = 'Le coffre des contrebandiers est déjà ouvert et vidé.';
        state.setNotification(message);
        return { handled: true, kind, success: true, message };
      }

      const approach = pickBestUnlockedApproach(
        [
          { skill: 'escamotage', dc: 12 },
          { skill: 'athletisme', dc: 13 }
        ],
        'chest',
        lockedChecks,
        options.skill
      );

      if (!approach) {
        // Fail-forward noisy pry with driftwood so chest never soft-locks
        state.setWorldState({
          flags: { ...useGameStore.getState().worldState.flags, chestOpened: true }
        });
        state.applyMutations(
          [
            { type: 'give_item', itemId: 'pieces_argent', quantity: 10 },
            { type: 'give_item', itemId: 'lettre_contrebande', quantity: 1 },
            { type: 'give_item', itemId: 'huile_lanterne', quantity: 1 },
            { type: 'reveal_poi', poiId: 'cove' },
            { type: 'set_quest_stage', questId: 'contrebande_crique', stage: 'completed' },
            { type: 'rep_delta', faction: 'marins', delta: -5 },
            {
              type: 'add_rumor',
              rumorId: 'cove_smuggling_letter',
              text: 'Une lettre de contrebande découverte dans la crique compromet Yannig ar Bleiz.'
            }
          ],
          'chest'
        );
        const message =
          "Vous forcez enfin le coffre au pied-de-biche ! (+10 argent, lettre de contrebande, huile ; Marins -5).";
        state.setNotification(message);
        return { handled: true, kind, success: true, message };
      }

      const result = state.triggerSkillCheck({
        skill: approach.skill,
        dc: approach.dc,
        targetId: 'chest',
        approachKey: approach.skill,
        label: 'Ouvrir le coffre des contrebandiers',
        rng: options.rng
      });

      if (result.ok && result.success) {
        state.setWorldState({
          flags: { ...useGameStore.getState().worldState.flags, chestOpened: true }
        });
        state.applyMutations(
          [
            { type: 'give_item', itemId: 'pieces_argent', quantity: 10 },
            { type: 'give_item', itemId: 'lettre_contrebande', quantity: 1 },
            { type: 'give_item', itemId: 'huile_lanterne', quantity: 1 },
            { type: 'reveal_poi', poiId: 'cove' },
            { type: 'set_quest_stage', questId: 'contrebande_crique', stage: 'completed' },
            {
              type: 'add_rumor',
              rumorId: 'cove_smuggling_letter',
              text: 'Une lettre de contrebande découverte dans la crique compromet Yannig ar Bleiz.'
            }
          ],
          'chest'
        );
        const message =
          "Coffre ouvert ! +10 pièces d'argent, Lettre de contrebande et Fiole d'huile.";
        state.setNotification(message);
        return { handled: true, kind, success: true, message };
      }

      const message = result.ok
        ? `La serrure tient bon (${result.total} vs DD ${approach.dc}). Tentez une autre méthode.`
        : 'Approche déjà tentée.';
      state.setNotification(message);
      return { handled: true, kind, success: false, locked: !result.ok, message };
    }

    case 'currents': {
      if (worldState.flags.currentsRead) {
        const message = 'Les courants du chenal sont déjà repérés vers l’Îlot de la Cloche.';
        state.setNotification(message);
        return { handled: true, kind, success: true, message };
      }

      const result = state.triggerSkillCheck({
        skill: 'survie',
        dc: 11,
        targetId: 'currents',
        approachKey: 'survie',
        label: 'Observer les courants de la baie',
        rng: options.rng
      });

      if (result.ok && result.success) {
        state.setWorldState({
          flags: { ...useGameStore.getState().worldState.flags, currentsRead: true }
        });
        useGameStore.setState((s) => ({
          activeSpells: {
            ...s.activeSpells,
            visionAdvantagePending: true
          }
        }));
        state.applyMutations(
          [
            {
              type: 'add_rumor',
              rumorId: 'safe_channel_currents',
              text: "Depuis le chenal de Porzh-Gwenn, la passe sûre évite les brisants en obliquant vers l'Îlot de la Cloche."
            }
          ],
          'currents'
        );
        const message =
          'Courants lus ! Le chenal sûr est tracé et vous obtenez un avantage de navigation.';
        state.setNotification(message);
        return { handled: true, kind, success: true, message };
      }

      if (!result.ok && activeSpells.gwelRemainingSec > 0) {
        state.setWorldState({
          flags: { ...useGameStore.getState().worldState.flags, currentsRead: true }
        });
        useGameStore.setState((s) => ({
          activeSpells: {
            ...s.activeSpells,
            visionAdvantagePending: true
          }
        }));
        const message =
          "Vision Runique illumine les hauts-fonds ! Le chenal sûr apparaît sous la surface.";
        state.setNotification(message);
        return { handled: true, kind, success: true, message };
      }

      const message = result.ok
        ? `Les remous brouillent votre lecture (${result.total} vs DD 11). Invoquez Vision Runique [2] pour sonder le chenal.`
        : "Lecture déjà tentée. Invoquez Vision Runique [2] pour percer les remous.";
      state.setNotification(message);
      return { handled: true, kind, success: false, locked: !result.ok, message };
    }

    case 'bell_shrine': {
      if (!worldState.flags.relicTaken) {
        const approach = pickBestUnlockedApproach(
          [
            { skill: 'perception', dc: 12 },
            { skill: 'arcane', dc: 12 }
          ],
          'bell_shrine',
          lockedChecks,
          options.skill
        );

        if (!approach) {
          // Fail-forward cold dive recovery
          state.applyMutations(
            [
              { type: 'give_item', itemId: 'relique_ys', quantity: 1 },
              { type: 'reveal_poi', poiId: 'isle' },
              { type: 'set_quest_stage', questId: 'relique_d_ys', stage: 'relic_recovered' }
            ],
            'bell_shrine'
          );
          useGameStore.setState((s) => ({
            stamina: Math.max(5, s.stamina - 15)
          }));
          const message =
            "Dans un sursaut glacé, vous arrachez la Relique d'Ys aux algues (-15 Endurance).";
          state.setNotification(message);
          return { handled: true, kind, success: true, message };
        }

        const result = state.triggerSkillCheck({
          skill: approach.skill,
          dc: approach.dc,
          targetId: 'bell_shrine',
          approachKey: approach.skill,
          label: "Sonder le Sanctuaire de la Cloche d'Ys",
          rng: options.rng
        });

        if (result.ok && result.success) {
          state.applyMutations(
            [
              { type: 'give_item', itemId: 'relique_ys', quantity: 1 },
              { type: 'reveal_poi', poiId: 'isle' },
              { type: 'set_quest_stage', questId: 'relique_d_ys', stage: 'relic_recovered' }
            ],
            'bell_shrine'
          );
          const message =
            "Relique d'Ys récupérée ! Gardez-la, immergez-la ici, ou rapportez-la à Yannig / Katell.";
          state.setNotification(message);
          return { handled: true, kind, success: true, message };
        }

        const message = result.ok
          ? `Le courant englouti repousse votre prise (${result.total} vs DD 12). Essayez une autre approche.`
          : 'Approche déjà tentée.';
        state.setNotification(message);
        return { handled: true, kind, success: false, locked: !result.ok, message };
      }

      if (worldState.flags.relicOutcome === 'none') {
        if (options.relicChoice === 'kept') {
          state.applyMutations([{ type: 'set_relic_outcome', outcome: 'kept' }], 'bell_shrine');
          const message = "Vous choisissez de garder la Relique d'Ys pour vous-même.";
          state.setNotification(message);
          return { handled: true, kind, success: true, message };
        }

        const now = Date.now();
        const confirmed =
          options.relicChoice === 'submerged' ||
          (submergeConfirmArmedAt > 0 &&
            now - submergeConfirmArmedAt > 750 &&
            now - submergeConfirmArmedAt < 10000);

        if (confirmed) {
          submergeConfirmArmedAt = 0;
          state.applyMutations(
            [
              { type: 'remove_item', itemId: 'relique_ys', quantity: 1 },
              { type: 'rep_delta', faction: 'ancienne_foi', delta: 15 },
              { type: 'set_relic_outcome', outcome: 'submerged' }
            ],
            'bell_shrine'
          );
          const message =
            "Vous rendez la Relique d'Ys aux profondeurs de l'Îlot (Ancienne Foi +15).";
          state.setNotification(message);
          return { handled: true, kind, success: true, message };
        }

        submergeConfirmArmedAt = now;
        const message =
          "Relique d'Ys en main : rapportez-la à Yannig ou Katell, ou réactivez le sanctuaire pour l'immerger à jamais.";
        state.setNotification(message);
        return { handled: true, kind, success: true, message };
      }

      const message = "La cloche d'Ys tinte doucement sous la houle.";
      state.setNotification(message);
      return { handled: true, kind, success: true, message };
    }

    case 'boat_mooring': {
      if (worldState.flags.boatUnlocked) {
        const message = 'La barque est déjà détachée et prête à appareiller.';
        state.setNotification(message);
        return { handled: true, kind, success: true, message };
      }

      const { timeOfDay } = worldState;
      const isNightWindow = timeOfDay >= 20 || timeOfDay < 5;
      if (!isNightWindow) {
        const message =
          'Trop de témoins sur le quai en plein jour ! Revenez entre 20h00 et 05h00 (ou parlez à Yannig).';
        state.setNotification(message);
        return { handled: true, kind, success: false, message };
      }

      const stealthRes = state.triggerSkillCheck({
        skill: 'discretion',
        dc: 12,
        targetId: 'boat_mooring',
        approachKey: 'discretion',
        label: 'Approcher le cadenas sans bruit',
        rng: options.rng
      });

      const athRes = state.triggerSkillCheck({
        skill: 'athletisme',
        dc: 10,
        targetId: 'boat_mooring',
        approachKey: 'athletisme',
        label: "Forcer la chaîne d'amarrage",
        rng: options.rng
      });

      const cleanTheft =
        stealthRes.ok && stealthRes.success && athRes.ok && athRes.success;

      useGameStore.getState().setWorldState({
        flags: {
          ...useGameStore.getState().worldState.flags,
          boatStolen: true
        }
      });

      if (cleanTheft) {
        state.applyMutations(
          [
            { type: 'unlock_boat', method: 'leverage' },
            { type: 'rep_delta', faction: 'marins', delta: -15 },
            {
              type: 'add_rumor',
              rumorId: 'boat_stolen',
              text: 'La barque de Yannig ar Bleiz a disparu du quai pendant la nuit.'
            }
          ],
          'boat_mooring'
        );
        const message =
          'Chaîne libérée sans bruit dans la nuit ! La barque est détachée (Marins -15).';
        state.setNotification(message);
        return { handled: true, kind, success: true, message };
      }

      // Fail-forward noisy theft: wakes harbor onlookers, steeper marins penalty, still unlocks boat
      state.applyMutations(
        [
          { type: 'unlock_boat', method: 'leverage' },
          { type: 'rep_delta', faction: 'marins', delta: -20 },
          {
            type: 'add_rumor',
            rumorId: 'boat_stolen',
            text: "Le fracas d'une chaîne brisée a alerté Porzh-Gwenn : la barque de Yannig a été volée !"
          }
        ],
        'boat_mooring'
      );
      const message =
        'Le cadenas cède avec fracas ! Yannig a entendu le vacarme, mais la barque est libre (Marins -20).';
      state.setNotification(message);
      return { handled: true, kind, success: true, message };
    }
  }
}

export function InteractiveProps() {
  const chestOpened = useGameStore((s) => s.worldState.flags.chestOpened);
  const steleDeciphered = useGameStore((s) => s.worldState.flags.steleDeciphered);
  const relicTaken = useGameStore((s) => s.worldState.flags.relicTaken);
  const boatUnlocked = useGameStore((s) => s.worldState.flags.boatUnlocked);
  const currentsRead = useGameStore((s) => s.worldState.flags.currentsRead);
  const gwelActive = useGameStore((s) => s.activeSpells.gwelRemainingSec > 0);

  const chestLidRef = useRef<THREE.Group>(null);
  const relicGroupRef = useRef<THREE.Group>(null);
  const runeMatRef = useRef<THREE.MeshStandardMaterial>(null);

  const elevations = useMemo(() => {
    return {
      steleY: getTerrainHeight(LANDMARK_COORDS.stele.x, LANDMARK_COORDS.stele.z),
      chestY: getTerrainHeight(LANDMARK_COORDS.coveChest.x, LANDMARK_COORDS.coveChest.z),
      currentsY: getTerrainHeight(CURRENTS_MARKER_XZ.x, CURRENTS_MARKER_XZ.z),
      bellShrineY: getTerrainHeight(
        LANDMARK_COORDS.bellShrine.x,
        LANDMARK_COORDS.bellShrine.z
      )
    };
  }, []);

  const materials = useMemo(() => {
    const granite = AssetManager.createGraniteMaterial({
      repeat: [1, 2],
      tint: '#858a87',
      cacheKey: 'props-granite'
    });
    const darkGranite = AssetManager.createGraniteMaterial({
      repeat: [1, 1],
      tint: '#5f6464',
      cacheKey: 'props-dark-granite'
    });
    const wood = AssetManager.createWeatheredWoodMaterial({
      repeat: [1, 2],
      tint: '#785f48',
      cacheKey: 'props-wood'
    });
    const iron = new THREE.MeshStandardMaterial({
      color: '#2d3136',
      roughness: 0.52,
      metalness: 0.78
    });
    const bronzeGold = new THREE.MeshStandardMaterial({
      color: '#d4a64a',
      emissive: '#946218',
      emissiveIntensity: 0.45,
      roughness: 0.28,
      metalness: 0.85
    });
    const brass = new THREE.MeshStandardMaterial({
      color: '#9c7d44',
      roughness: 0.42,
      metalness: 0.74
    });
    const beaconCloth = new THREE.MeshStandardMaterial({
      color: '#a34832',
      roughness: 0.82,
      metalness: 0.04
    });

    return { granite, darkGranite, wood, iron, bronzeGold, brass, beaconCloth };
  }, []);

  const targets = useMemo<{
    stele: InteractionTarget;
    chest: InteractionTarget;
    currents: InteractionTarget;
    bellShrine: InteractionTarget;
    boatMooring: InteractionTarget;
  }>(
    () => ({
      stele: { kind: 'stele', label: 'Stèle runique de Saint-Tugen' },
      chest: { kind: 'chest', label: 'Coffre des contrebandiers' },
      currents: { kind: 'currents', label: 'Observer les courants de la baie' },
      bellShrine: { kind: 'bell_shrine', label: "Sanctuaire de la Cloche d'Ys" },
      boatMooring: { kind: 'boat_mooring', label: "Chaîne d'amarrage de la barque" }
    }),
    []
  );

  // Currents marker sits at (10, 4) where seabed is ~ -3.3m; rise post up to +2.0m above sea level
  const currentsPostHeight = Math.max(2.4, 2.1 - elevations.currentsY);
  const currentsPostCenterY = currentsPostHeight * 0.5;
  const currentsHeadY = currentsPostHeight - 0.35;

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const t = state.clock.elapsedTime;

    // Smooth chest lid opening animation
    if (chestLidRef.current) {
      const targetAngle = chestOpened ? -Math.PI * 0.58 : 0;
      chestLidRef.current.rotation.x = THREE.MathUtils.lerp(
        chestLidRef.current.rotation.x,
        targetAngle,
        1 - Math.exp(-8 * dt)
      );
    }

    // Subtle Relic of Ys shimmer before taken
    if (relicGroupRef.current && !relicTaken) {
      relicGroupRef.current.rotation.y = t * 0.85;
      relicGroupRef.current.position.y = 0.62 + Math.sin(t * 2.2) * 0.06;
    }

    // Stele rune emissive glow intensity
    if (runeMatRef.current) {
      const targetEmissive = gwelActive ? 2.4 : steleDeciphered ? 1.35 : 0.38;
      runeMatRef.current.emissiveIntensity = THREE.MathUtils.lerp(
        runeMatRef.current.emissiveIntensity,
        targetEmissive + (gwelActive ? 0.35 * Math.sin(t * 4) : 0),
        1 - Math.exp(-6 * dt)
      );
    }
  });

  return (
    <group name="interactive-world-props">
      {/* 1. Runic Stele at LANDMARK_COORDS.stele (-52, -41) */}
      <RigidBody type="fixed" name="prop-stele-body">
        <group
          position={[LANDMARK_COORDS.stele.x, elevations.steleY, LANDMARK_COORDS.stele.z]}
          rotation={[0, 0.45, 0]}
          userData={{ interactionTarget: targets.stele }}
          name="prop-runic-stele"
        >
          {/* Base plinth */}
          <mesh position={[0, 0.16, 0]} material={materials.darkGranite} castShadow receiveShadow>
            <boxGeometry args={[1.35, 0.32, 0.95]} />
          </mesh>
          {/* Tapered granite menhir shaft */}
          <mesh position={[0, 1.45, 0]} material={materials.granite} castShadow receiveShadow>
            <cylinderGeometry args={[0.32, 0.52, 2.55, 6]} />
          </mesh>
          {/* Carved capstone crest */}
          <mesh position={[0, 2.82, 0]} material={materials.darkGranite} castShadow>
            <coneGeometry args={[0.34, 0.48, 6]} />
          </mesh>
          {/* Emissive rune bands */}
          {[0.95, 1.45, 1.95].map((ry, idx) => (
            <mesh key={`stele-rune-${idx}`} position={[0, ry, 0]} rotation={[0.04 * idx, 0.3 * idx, 0]}>
              <cylinderGeometry args={[0.45 - idx * 0.04, 0.47 - idx * 0.04, 0.075, 6]} />
              <meshStandardMaterial
                ref={idx === 1 ? runeMatRef : undefined}
                color={gwelActive ? '#7cf7ff' : '#6cb9c4'}
                emissive={gwelActive ? '#52e8ff' : '#4097a8'}
                emissiveIntensity={gwelActive ? 2.4 : steleDeciphered ? 1.35 : 0.38}
                roughness={0.35}
              />
            </mesh>
          ))}
        </group>
      </RigidBody>

      {/* 2. Smugglers' Chest at LANDMARK_COORDS.coveChest (62, -23) */}
      <RigidBody type="fixed" name="prop-chest-body">
        <group
          position={[
            LANDMARK_COORDS.coveChest.x,
            elevations.chestY,
            LANDMARK_COORDS.coveChest.z
          ]}
          rotation={[0, -0.85, 0]}
          userData={{ interactionTarget: targets.chest }}
          name="prop-smugglers-chest"
        >
          {/* Chest lower oak body */}
          <mesh position={[0, 0.28, 0]} material={materials.wood} castShadow receiveShadow>
            <boxGeometry args={[1.08, 0.56, 0.68]} />
          </mesh>
          {/* Iron corner & center straps */}
          {[-0.42, 0, 0.42].map((sx, idx) => (
            <mesh key={`chest-strap-${idx}`} position={[sx, 0.28, 0]} material={materials.iron}>
              <boxGeometry args={[0.06, 0.58, 0.71]} />
            </mesh>
          ))}
          {/* Iron lockplate on front */}
          <mesh position={[0, 0.42, 0.36]} material={materials.brass}>
            <boxGeometry args={[0.16, 0.18, 0.04]} />
          </mesh>
          {/* Gold/silver glints visible inside when opened */}
          {chestOpened && (
            <mesh position={[0, 0.46, 0]} material={materials.bronzeGold}>
              <boxGeometry args={[0.75, 0.12, 0.42]} />
            </mesh>
          )}
          {/* Pivoted oak + iron lid */}
          <group ref={chestLidRef} position={[0, 0.56, -0.34]}>
            <mesh position={[0, 0.12, 0.34]} material={materials.wood} castShadow>
              <boxGeometry args={[1.1, 0.24, 0.7]} />
            </mesh>
            {[-0.42, 0.42].map((sx, idx) => (
              <mesh key={`lid-band-${idx}`} position={[sx, 0.12, 0.34]} material={materials.iron}>
                <boxGeometry args={[0.065, 0.26, 0.73]} />
              </mesh>
            ))}
          </group>
        </group>
      </RigidBody>

      {/* 3. Currents Vantage Sea-Marker Post at (10, 4) */}
      <RigidBody type="fixed" name="prop-currents-body">
        <group
          position={[CURRENTS_MARKER_XZ.x, elevations.currentsY, CURRENTS_MARKER_XZ.z]}
          userData={{ interactionTarget: targets.currents }}
          name="prop-currents-marker"
        >
          {/* Main weathered timber piling rooted in seabed / shore */}
          <mesh
            position={[0, currentsPostCenterY, 0]}
            material={materials.wood}
            castShadow
            receiveShadow
          >
            <cylinderGeometry args={[0.14, 0.2, currentsPostHeight, 8]} />
          </mesh>
          {/* Iron band collar */}
          <mesh position={[0, currentsHeadY - 0.35, 0]} material={materials.iron}>
            <cylinderGeometry args={[0.16, 0.16, 0.12, 8]} />
          </mesh>
          {/* Cross-arm pointing toward offshore channel & Îlot */}
          <mesh
            position={[0, currentsHeadY, 0]}
            rotation={[0, 0.35, 0]}
            material={materials.wood}
            castShadow
          >
            <boxGeometry args={[1.15, 0.14, 0.14]} />
          </mesh>
          {/* Brass tide / wind indicator vane */}
          <mesh position={[0, currentsHeadY + 0.36, 0]} material={materials.brass} castShadow>
            <coneGeometry args={[0.12, 0.45, 6]} />
          </mesh>
          {/* Pennant cloth marker (brighter once currentsRead) */}
          <mesh
            position={[0.42, currentsHeadY - 0.18, 0.14]}
            material={currentsRead ? materials.bronzeGold : materials.beaconCloth}
          >
            <boxGeometry args={[0.38, 0.22, 0.04]} />
          </mesh>
        </group>
      </RigidBody>

      {/* 4. Bell Shrine & Relic of Ys at LANDMARK_COORDS.bellShrine (-35, 139) */}
      <RigidBody type="fixed" name="prop-bell-shrine-body">
        <group
          position={[
            LANDMARK_COORDS.bellShrine.x,
            elevations.bellShrineY,
            LANDMARK_COORDS.bellShrine.z
          ]}
          rotation={[0, 0.25, 0]}
          userData={{ interactionTarget: targets.bellShrine }}
          name="prop-bell-shrine"
        >
          {/* Submerged weathered altar stones */}
          <mesh position={[0, 0.15, 0]} material={materials.darkGranite} receiveShadow>
            <cylinderGeometry args={[1.45, 1.75, 0.4, 8]} />
          </mesh>
          {/* Twin ancient bell-arch columns */}
          <mesh position={[-0.85, 1.15, 0]} material={materials.granite} castShadow receiveShadow>
            <boxGeometry args={[0.48, 2.0, 0.52]} />
          </mesh>
          <mesh position={[0.85, 1.15, 0]} material={materials.granite} castShadow receiveShadow>
            <boxGeometry args={[0.48, 2.0, 0.52]} />
          </mesh>
          {/* Crown stone arch lintel */}
          <mesh position={[0, 2.25, 0]} material={materials.granite} castShadow>
            <boxGeometry args={[2.35, 0.42, 0.62]} />
          </mesh>
          {/* Ancient submerged bronze bell */}
          <mesh position={[0, 1.68, 0]} material={materials.brass} castShadow>
            <cylinderGeometry args={[0.22, 0.38, 0.48, 12]} />
          </mesh>

          {/* Bronze-gold Relique d'Ys (hidden once relicTaken === true) */}
          {!relicTaken && (
            <group ref={relicGroupRef} position={[0, 0.62, 0]} name="prop-relic-ys">
              <mesh material={materials.bronzeGold} castShadow>
                <octahedronGeometry args={[0.26, 0]} />
              </mesh>
              <mesh rotation={[Math.PI / 2, 0, 0]} material={materials.bronzeGold}>
                <torusGeometry args={[0.34, 0.03, 8, 20]} />
              </mesh>
              <pointLight color="#ffd27d" intensity={1.8} distance={7} decay={2} />
            </group>
          )}
        </group>
      </RigidBody>

      {/* 5. Night Boat Mooring Chain & Ring at Quay Bollard (hidden once unlocked) */}
      {!boatUnlocked && (
        <group
          position={MOORING_RING_POS}
          userData={{ interactionTarget: targets.boatMooring }}
          name="prop-boat-mooring"
        >
          <mesh position={[0, 0.72, 0]} material={materials.iron} castShadow>
            <torusGeometry args={[0.16, 0.04, 8, 16]} />
          </mesh>
          <mesh position={[0.48, 0.42, 0.25]} rotation={[0.4, 0.5, 0.2]} material={materials.iron}>
            <cylinderGeometry args={[0.035, 0.035, 1.15, 6]} />
          </mesh>
          <mesh position={[0.18, 0.08, 0.12]} material={materials.wood}>
            <torusGeometry args={[0.28, 0.055, 6, 14]} />
          </mesh>
        </group>
      )}
    </group>
  );
}
