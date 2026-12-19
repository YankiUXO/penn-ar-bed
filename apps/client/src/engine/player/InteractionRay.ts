import * as THREE from 'three';

export type InteractionTarget =
  | { kind: 'npc'; npcId: 'yannig_ar_bleiz' | 'katell_ar_gwern'; label: string }
  | { kind: 'boat_helm'; label: string }
  | { kind: 'boat_board'; label: string }
  | { kind: 'boat_mooring'; label: string }
  | { kind: 'stele'; label: string }
  | { kind: 'chest'; label: string }
  | { kind: 'currents'; label: string }
  | { kind: 'bell_shrine'; label: string };

const VALID_KINDS = new Set<InteractionTarget['kind']>([
  'npc',
  'boat_helm',
  'boat_board',
  'boat_mooring',
  'stele',
  'chest',
  'currents',
  'bell_shrine'
]);

export function isInteractionTarget(value: unknown): value is InteractionTarget {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.kind !== 'string' || !VALID_KINDS.has(candidate.kind as InteractionTarget['kind'])) {
    return false;
  }
  if (typeof candidate.label !== 'string') return false;
  if (candidate.kind === 'npc') {
    return candidate.npcId === 'yannig_ar_bleiz' || candidate.npcId === 'katell_ar_gwern';
  }
  return true;
}

export function findInteractionTargetInAncestors(
  object: THREE.Object3D | null
): InteractionTarget | null {
  let current: THREE.Object3D | null = object;
  while (current) {
    const candidate = current.userData?.interactionTarget;
    if (isInteractionTarget(candidate)) {
      return candidate;
    }
    current = current.parent;
  }
  return null;
}

const CENTER_NDC = new THREE.Vector2(0, 0);

export function resolveInteractionTarget(
  raycaster: THREE.Raycaster,
  camera: THREE.Camera,
  scene: THREE.Object3D,
  maxDistance = 3.5
): InteractionTarget | null {
  raycaster.setFromCamera(CENTER_NDC, camera);
  raycaster.near = 0.1;
  raycaster.far = maxDistance;

  const hits = raycaster.intersectObjects(scene.children, true);
  for (const hit of hits) {
    if (hit.distance > maxDistance) break;
    const target = findInteractionTargetInAncestors(hit.object);
    if (target) {
      return target;
    }
  }
  return null;
}
