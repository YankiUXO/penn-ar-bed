import { useEffect } from 'react';
import type { InteractionTarget } from '../engine/player/InteractionRay';
import { useGameStore } from '../state/gameStore';

export interface InputManagerProps {
  onInteractTarget?: (target: InteractionTarget) => void;
}

const MOVEMENT_CODES = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'KeyZ',
  'KeyQ',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
  'ShiftLeft',
  'ShiftRight'
]);

const MOVEMENT_CHARS = new Set(['z', 'q', 's', 'd', 'w', 'a']);

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable || target.closest('[contenteditable="true"]') !== null;
}

export function InputManager({ onInteractTarget }: InputManagerProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;

      const state = useGameStore.getState();
      if (state.phase !== 'playing') return;

      if (e.code === 'Escape') {
        if (state.openPanel !== 'none') {
          e.preventDefault();
          if (state.openPanel === 'dialogue') {
            state.closeDialogue();
          } else {
            state.setOpenPanel('none');
          }
        }
        return;
      }

      // Do not trigger global hotkeys while typing in inputs
      if (isEditableElement(e.target)) return;

      // Never swallow or intercept ZQSD / WASD / Arrow movement keys
      if (MOVEMENT_CODES.has(e.code) || (e.key && MOVEMENT_CHARS.has(e.key.toLowerCase()))) {
        return;
      }

      if (e.code === 'Tab' || e.code === 'KeyC') {
        if (state.openPanel === 'dialogue') return;
        e.preventDefault();
        state.setOpenPanel(state.openPanel === 'character' ? 'none' : 'character');
        return;
      }

      if (e.code === 'KeyJ') {
        if (state.openPanel === 'dialogue') return;
        e.preventDefault();
        state.setOpenPanel(state.openPanel === 'journal' ? 'none' : 'journal');
        return;
      }

      if (state.openPanel !== 'none') return;

      if (e.code === 'KeyL') {
        state.toggleLantern();
        return;
      }

      if (e.code === 'Digit1') {
        state.castSpell('tan_noz');
        return;
      }

      if (e.code === 'Digit2') {
        state.castSpell('gwel_ar_choad');
        return;
      }

      if (e.code === 'KeyT') {
        state.advanceTime(2);
        return;
      }

      const isInteractKey =
        e.code === 'KeyE' ||
        (state.keyboardLayout === 'qwerty' && e.code === 'KeyF' && !state.boatState.isAtHelm);

      if (isInteractKey && !state.boatState.isAtHelm && state.hoveredTarget) {
        e.preventDefault();
        if (onInteractTarget) {
          onInteractTarget(state.hoveredTarget);
        } else if (state.hoveredTarget.kind === 'npc') {
          state.openDialogue(state.hoveredTarget.npcId);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onInteractTarget]);

  return null;
}
