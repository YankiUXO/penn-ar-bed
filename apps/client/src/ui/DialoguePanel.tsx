import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import {
  SKILL_LABELS,
  getItemQuantity,
  toPlayerSummary
} from '@penn-ar-bed/shared';
import { evaluateDialogue, resolveDialogue } from '../services/aiClient';
import { hasByokApiKey } from '../services/browserGemini';
import { useGameStore } from '../state/gameStore';

interface NpcMeta {
  name: string;
  role: string;
  factionLabel: string;
  greeting: string;
  defaultSuggestions: string[];
}

const NPC_META: Record<string, NpcMeta> = {
  yannig_ar_bleiz: {
    name: 'Yannig ar Bleiz',
    role: 'Charpentier de marine · Quai de Porzh-Gwenn',
    factionLabel: 'Gens de Mer',
    greeting:
      '« La brume se lève tôt sur Douarnenez, voyageur. Si tu lorgnes ma barque, il faudra mieux que de belles paroles. »',
    defaultSuggestions: [
      "Que murmure-t-on à propos de l'Îlot de la Cloche ?",
      "À quelles conditions me prêteriez-vous votre barque ?"
    ]
  },
  katell_ar_gwern: {
    name: 'Katell ar Gwern',
    role: 'Herboriste & Gardienne · Chapelle Saint-Tugen',
    factionLabel: 'Ancienne Foi',
    greeting:
      '« Les pierres anciennes se souviennent de ceux qui marchent sur la lande. Que cherchez-vous près de Saint-Tugen ? »',
    defaultSuggestions: [
      "Pouvez-vous m'éclairer sur la stèle runique ?",
      "Que savez-vous de la Relique d'Ys et de Yannig ?"
    ]
  }
};

function getMoodInfo(mood: number): { label: string; color: string } {
  if (mood >= 25) return { label: `Allié (${mood})`, color: '#58b982' };
  if (mood >= 8) return { label: `Bienveillant (+${mood})`, color: '#8fd3a8' };
  if (mood <= -25) return { label: `Hostile (${mood})`, color: '#e26a6a' };
  if (mood <= -8) return { label: `Méfiant (${mood})`, color: '#e5a94c' };
  return { label: `Prudent (${mood >= 0 ? `+${mood}` : mood})`, color: '#a8bac2' };
}

const modalBackdrop: CSSProperties = {
  position: 'absolute',
  inset: 0,
  background: 'rgba(7, 12, 16, 0.76)',
  backdropFilter: 'blur(5px)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '20px',
  zIndex: 40
};

const modalCard: CSSProperties = {
  maxWidth: '820px',
  width: '100%',
  maxHeight: '88vh',
  display: 'flex',
  flexDirection: 'column',
  background: 'linear-gradient(180deg, #152028 0%, #0f171d 100%)',
  border: '1px solid rgba(201, 169, 110, 0.52)',
  borderRadius: '10px',
  padding: '20px 24px',
  color: '#ece4d6',
  boxShadow: '0 22px 58px rgba(0, 0, 0, 0.78)'
};

export function DialoguePanel() {
  const openPanel = useGameStore((s) => s.openPanel);
  const activeDialogue = useGameStore((s) => s.activeDialogue);
  const character = useGameStore((s) => s.character);
  const worldState = useGameStore((s) => s.worldState);
  const closeDialogue = useGameStore((s) => s.closeDialogue);
  const setOpenPanel = useGameStore((s) => s.setOpenPanel);
  const setActiveDialogue = useGameStore((s) => s.setActiveDialogue);
  const triggerSkillCheck = useGameStore((s) => s.triggerSkillCheck);
  const applyMutations = useGameStore((s) => s.applyMutations);

  const [inputText, setInputText] = useState('');
  const transcriptRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (transcriptRef.current) {
      transcriptRef.current.scrollTop = transcriptRef.current.scrollHeight;
    }
  }, [activeDialogue?.history.length, activeDialogue?.pendingCheck, activeDialogue?.loading]);

  const npcId = activeDialogue?.npcId ?? 'yannig_ar_bleiz';
  const meta: NpcMeta = NPC_META[npcId] ?? {
    name: npcId,
    role: 'Habitant du Finistère',
    factionLabel: 'Porzh-Gwenn',
    greeting: '« Bonjour, voyageur. »',
    defaultSuggestions: ['Parlez-moi de Porzh-Gwenn.']
  };

  // Build contextual 3-paths quick prompts
  const quickPathPrompts = useMemo(() => {
    const prompts: Array<{ label: string; message: string }> = [];
    const inv = character?.inventory ?? [];
    const silver = getItemQuantity(inv, 'pieces_argent');
    const hasLetter = getItemQuantity(inv, 'lettre_contrebande') > 0;
    const hasHerbs = getItemQuantity(inv, 'herbe_sainte') > 0;
    const hasRope = getItemQuantity(inv, 'cordage') > 0;
    const hasRelic = getItemQuantity(inv, 'relique_ys') > 0;

    if (npcId === 'yannig_ar_bleiz') {
      if (!worldState.flags.boatUnlocked) {
        prompts.push({
          label: 'Voie sociale · Convaincre',
          message:
            "Les anciens et les marins ont besoin de savoir ce qui menace la baie : confiez-moi votre barque."
        });
        if (silver >= 10) {
          prompts.push({
            label: 'Troc · 10 pièces d’argent',
            message: 'Je vous propose 10 pièces d’argent pour louer votre barque.'
          });
        }
        if (hasLetter) {
          prompts.push({
            label: 'Levier · Lettre de contrebande',
            message:
              'J’ai trouvé cette lettre de contrebande dans la crique. Prêtez-moi la barque et je garde le silence.'
          });
        }
        if (hasRope) {
          prompts.push({
            label: 'Service · Offrir cordage',
            message: 'J’ai un bon cordage de chanvre pour votre gréement si vous me laissez prendre la mer.'
          });
        }
      }
      if (hasRelic && worldState.flags.relicOutcome === 'none') {
        prompts.push({
          label: "Remettre la Relique d'Ys",
          message: "Je vous confie la Relique d'Ys pour la mettre à l'abri sur le quai."
        });
      }
    } else if (npcId === 'katell_ar_gwern') {
      if (hasHerbs) {
        prompts.push({
          label: 'Offrir herbe sainte',
          message: "Je vous apporte de l'herbe sainte cueillie sur la lande."
        });
      }
      if (hasRelic && worldState.flags.relicOutcome === 'none') {
        prompts.push({
          label: "Remettre la Relique d'Ys",
          message: "Je vous remets la Relique d'Ys afin que l'Ancienne Foi veille sur elle."
        });
      }
    }

    return prompts;
  }, [character?.inventory, npcId, worldState.flags.boatUnlocked, worldState.flags.relicOutcome]);

  if (openPanel !== 'dialogue' || !activeDialogue) {
    return null;
  }

  const moodInfo = getMoodInfo(activeDialogue.mood);
  const suggestions =
    activeDialogue.suggestedReplies.length > 0
      ? activeDialogue.suggestedReplies
      : meta.defaultSuggestions;

  const handleSendMessage = async (rawMessage: string) => {
    const playerMessage = rawMessage.trim();
    if (!playerMessage || activeDialogue.loading) return;

    const state = useGameStore.getState();
    if (!state.character) return;

    const targetNpcId = state.activeDialogue?.npcId ?? npcId;
    const prefix = `${targetNpcId}:`;
    const lockedApproaches = state.lockedChecks
      .filter((key) => key.startsWith(prefix))
      .map((key) => key.slice(prefix.length));

    setInputText('');
    setActiveDialogue((prev) =>
      prev
        ? {
            ...prev,
            history: [
              ...prev.history,
              { speaker: 'player', text: playerMessage, timestamp: Date.now() }
            ],
            pendingCheck: undefined,
            loading: true,
            error: undefined
          }
        : null
    );

    try {
      const response = await evaluateDialogue({
        sessionId: state.sessionId,
        npcId: targetNpcId,
        playerMessage,
        worldState: state.worldState,
        playerSummary: toPlayerSummary(state.character, state.worldState),
        lockedApproaches
      });

      if (!response.requiresCheck || response.shortCircuit) {
        const sc = response.shortCircuit;
        if (sc && sc.mutations.length > 0) {
          applyMutations(sc.mutations, targetNpcId);
        }

        setActiveDialogue((prev) =>
          prev
            ? {
                ...prev,
                history: [
                  ...prev.history,
                  {
                    speaker: 'npc',
                    text: sc?.reply ?? response.reason,
                    timestamp: Date.now()
                  }
                ],
                mood: Math.max(-100, Math.min(100, prev.mood + (sc?.moodDelta ?? 0))),
                suggestedReplies: sc?.suggestedReplies ?? prev.suggestedReplies,
                pendingCheck: undefined,
                loading: false,
                error: undefined
              }
            : null
        );
        return;
      }

      if (response.skill && response.dc && response.approachKey) {
        const pending = {
          skill: response.skill,
          dc: response.dc,
          approachKey: response.approachKey,
          reason: response.reason,
          playerMessage
        };
        setActiveDialogue((prev) =>
          prev
            ? {
                ...prev,
                history: [
                  ...prev.history,
                  {
                    speaker: 'system',
                    text: `Arbitrage : ${response.reason}`,
                    timestamp: Date.now()
                  }
                ],
                pendingCheck: pending,
                loading: false,
                error: undefined
              }
            : null
        );
      } else {
        setActiveDialogue((prev) =>
          prev
            ? {
                ...prev,
                loading: false,
                error: 'Réponse de dialogue incomplète du serveur.'
              }
            : null
        );
      }
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Erreur réseau inconnue';
      setActiveDialogue((prev) =>
        prev
          ? {
              ...prev,
              loading: false,
              error: `Serveur narratif hors ligne ou injoignable (${detail}). Vérifiez que apps/server tourne sur le port 3001.`
            }
          : null
      );
    }
  };

  const handleRollPendingCheck = async () => {
    const current = useGameStore.getState().activeDialogue;
    if (!current || !current.pendingCheck || current.loading) return;

    const pending = current.pendingCheck;
    const targetNpcId = current.npcId;

    const checkResult = triggerSkillCheck({
      skill: pending.skill,
      dc: pending.dc,
      targetId: targetNpcId,
      approachKey: pending.approachKey,
      label: `Dialogue · ${meta.name}`
    });

    if (!checkResult.ok) {
      setActiveDialogue((prev) =>
        prev
          ? {
              ...prev,
              pendingCheck: undefined,
              history: [
                ...prev.history,
                {
                  speaker: 'system',
                  text: `Approche déjà tentée (${pending.approachKey}). Essayez une autre voie.`,
                  timestamp: Date.now()
                }
              ]
            }
          : null
      );
      return;
    }

    setActiveDialogue((prev) => (prev ? { ...prev, loading: true, error: undefined } : null));

    const latest = useGameStore.getState();
    if (!latest.character) return;

    try {
      const resolved = await resolveDialogue({
        sessionId: latest.sessionId,
        npcId: targetNpcId,
        playerMessage: pending.playerMessage,
        approachKey: pending.approachKey,
        checkResult: {
          skill: checkResult.skill,
          dc: checkResult.dc,
          rollTotal: checkResult.total,
          natural: checkResult.natural,
          success: checkResult.success,
          isCriticalSuccess: checkResult.isCriticalSuccess,
          isCriticalFailure: checkResult.isCriticalFailure
        },
        worldState: latest.worldState,
        playerSummary: toPlayerSummary(latest.character, latest.worldState)
      });

      if (resolved.mutations.length > 0) {
        applyMutations(resolved.mutations, targetNpcId);
      }

      const rollLine = `[${SKILL_LABELS[checkResult.skill]} : d20(${checkResult.natural}) ${
        checkResult.bonus >= 0 ? `+${checkResult.bonus}` : checkResult.bonus
      } = ${checkResult.total} vs DD ${checkResult.dc} · ${
        checkResult.isCriticalSuccess
          ? 'Réussite critique'
          : checkResult.isCriticalFailure
            ? 'Échec critique'
            : checkResult.success
              ? 'Succès'
              : 'Échec'
      }]`;

      setActiveDialogue((prev) =>
        prev
          ? {
              ...prev,
              history: [
                ...prev.history,
                { speaker: 'system', text: rollLine, timestamp: Date.now() },
                { speaker: 'npc', text: resolved.reply, timestamp: Date.now() }
              ],
              mood: Math.max(-100, Math.min(100, prev.mood + resolved.moodDelta)),
              suggestedReplies: resolved.suggestedReplies,
              pendingCheck: undefined,
              loading: false,
              error: undefined
            }
          : null
      );
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Erreur réseau inconnue';
      setActiveDialogue((prev) =>
        prev
          ? {
              ...prev,
              pendingCheck: undefined,
              loading: false,
              history: [
                ...prev.history,
                {
                  speaker: 'system',
                  text: `Jet enregistré (${SKILL_LABELS[checkResult.skill]} ${checkResult.total} vs DD ${checkResult.dc}), mais le serveur narratif est hors ligne.`,
                  timestamp: Date.now()
                }
              ],
              error: `Serveur narratif hors ligne ou injoignable (${detail}).`
            }
          : null
      );
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void handleSendMessage(inputText);
  };

  return (
    <div
      style={modalBackdrop}
      data-testid="dialogue-panel"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeDialogue();
      }}
    >
      <div style={modalCard}>
        {/* NPC Header */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: '12px',
            borderBottom: '1px solid rgba(201, 169, 110, 0.28)',
            paddingBottom: '12px',
            marginBottom: '12px'
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <h2 style={{ margin: 0, fontSize: '22px', color: '#f3e5c8' }}>{meta.name}</h2>
              <span
                data-testid="dialogue-mood"
                style={{
                  fontSize: '12px',
                  padding: '2px 9px',
                  borderRadius: '4px',
                  background: 'rgba(18, 28, 35, 0.9)',
                  border: `1px solid ${moodInfo.color}`,
                  color: moodInfo.color
                }}
              >
                Humeur : {moodInfo.label}
              </span>
              <button
                type="button"
                data-testid="dialogue-ai-badge"
                onClick={() => setOpenPanel('ai_settings')}
                title="Configurer la clé API Gemini (BYOK)"
                style={{
                  fontSize: '11px',
                  padding: '2px 8px',
                  borderRadius: '4px',
                  background: 'rgba(18, 28, 35, 0.9)',
                  border: hasByokApiKey()
                    ? '1px solid rgba(88, 185, 130, 0.65)'
                    : '1px solid rgba(150, 170, 180, 0.4)',
                  color: hasByokApiKey() ? '#7fd8a6' : '#a8bac2',
                  cursor: 'pointer',
                  fontFamily: 'inherit'
                }}
              >
                {hasByokApiKey() ? 'IA : Gemini' : 'IA : Mock'}
              </button>
            </div>
            <div style={{ fontSize: '12px', color: '#8ab4c4', marginTop: '4px' }}>
              {meta.role} · {meta.factionLabel}
            </div>
          </div>

          <button
            type="button"
            data-testid="dialogue-close-btn"
            onClick={closeDialogue}
            style={{
              background: '#1e2c35',
              color: '#f2e4c9',
              border: '1px solid rgba(201, 169, 110, 0.45)',
              borderRadius: '6px',
              padding: '6px 13px',
              fontSize: '13px',
              cursor: 'pointer',
              fontFamily: 'inherit'
            }}
          >
            Quitter [Esc]
          </button>
        </div>

        {/* Transcript */}
        <div
          ref={transcriptRef}
          data-testid="dialogue-transcript"
          style={{
            flex: '1 1 auto',
            minHeight: '200px',
            maxHeight: '340px',
            overflowY: 'auto',
            background: '#0c1419',
            border: '1px solid rgba(130, 152, 164, 0.24)',
            borderRadius: '8px',
            padding: '12px 14px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            marginBottom: '12px'
          }}
        >
          <div
            style={{
              alignSelf: 'flex-start',
              maxWidth: '88%',
              background: '#16232b',
              border: '1px solid rgba(201, 169, 110, 0.28)',
              borderRadius: '7px',
              padding: '9px 12px',
              fontSize: '14px',
              color: '#ece4d6',
              lineHeight: 1.45
            }}
          >
            {meta.greeting}
          </div>

          {activeDialogue.history.map((entry, idx) => {
            if (entry.speaker === 'system') {
              return (
                <div
                  key={`${entry.timestamp}-${idx}`}
                  style={{
                    alignSelf: 'center',
                    fontSize: '12px',
                    color: '#e5c687',
                    background: 'rgba(201, 169, 110, 0.1)',
                    border: '1px solid rgba(201, 169, 110, 0.25)',
                    borderRadius: '5px',
                    padding: '4px 10px',
                    textAlign: 'center'
                  }}
                >
                  {entry.text}
                </div>
              );
            }
            const isPlayer = entry.speaker === 'player';
            return (
              <div
                key={`${entry.timestamp}-${idx}`}
                style={{
                  alignSelf: isPlayer ? 'flex-end' : 'flex-start',
                  maxWidth: '86%',
                  background: isPlayer ? '#1f3340' : '#16232b',
                  border: isPlayer
                    ? '1px solid rgba(126, 196, 207, 0.35)'
                    : '1px solid rgba(201, 169, 110, 0.3)',
                  borderRadius: '7px',
                  padding: '9px 12px',
                  fontSize: '14px',
                  color: isPlayer ? '#e2f2f5' : '#ece4d6',
                  lineHeight: 1.45
                }}
              >
                <div
                  style={{
                    fontSize: '11px',
                    color: isPlayer ? '#7ec4cf' : '#e5c687',
                    marginBottom: '2px',
                    fontWeight: 700
                  }}
                >
                  {isPlayer ? character?.name ?? 'Vous' : meta.name}
                </div>
                {entry.text}
              </div>
            );
          })}

          {activeDialogue.loading && (
            <div style={{ fontSize: '12px', color: '#8ab4c4', fontStyle: 'italic' }}>
              {meta.name} réfléchit...
            </div>
          )}
        </div>

        {/* Offline / Error Banner */}
        {activeDialogue.error && (
          <div
            data-testid="dialogue-error"
            style={{
              marginBottom: '10px',
              padding: '8px 12px',
              borderRadius: '6px',
              background: 'rgba(217, 107, 107, 0.16)',
              border: '1px solid rgba(217, 107, 107, 0.5)',
              color: '#f2b1b1',
              fontSize: '12px'
            }}
          >
            {activeDialogue.error}
          </div>
        )}

        {/* Pending D&D Skill Check Arbitration Box */}
        {activeDialogue.pendingCheck && (
          <div
            data-testid="dialogue-pending-check"
            style={{
              marginBottom: '12px',
              padding: '12px 14px',
              borderRadius: '8px',
              background: 'rgba(201, 169, 110, 0.14)',
              border: '1px solid #e5c687',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '12px',
              flexWrap: 'wrap'
            }}
          >
            <div>
              <div style={{ fontSize: '13px', fontWeight: 700, color: '#f3e5c8' }}>
                Jet requis : {SKILL_LABELS[activeDialogue.pendingCheck.skill]} (DD{' '}
                {activeDialogue.pendingCheck.dc})
              </div>
              <div style={{ fontSize: '12px', color: '#cbd6dc', marginTop: '2px' }}>
                {activeDialogue.pendingCheck.reason}
              </div>
            </div>

            <button
              type="button"
              data-testid="dialogue-roll-btn"
              disabled={activeDialogue.loading}
              onClick={() => void handleRollPendingCheck()}
              style={{
                background: 'linear-gradient(180deg, #cfa968 0%, #a47e3f 100%)',
                color: '#111619',
                border: '1px solid #f2dcab',
                borderRadius: '6px',
                padding: '9px 16px',
                fontSize: '13px',
                fontWeight: 700,
                cursor: activeDialogue.loading ? 'not-allowed' : 'pointer',
                fontFamily: 'inherit'
              }}
            >
              Lancer le dé ({SKILL_LABELS[activeDialogue.pendingCheck.skill]} DD{' '}
              {activeDialogue.pendingCheck.dc})
            </button>
          </div>
        )}

        {/* Quick 3-Paths Convenience Prompts */}
        {quickPathPrompts.length > 0 && !activeDialogue.pendingCheck && (
          <div style={{ marginBottom: '8px' }}>
            <div style={{ fontSize: '11px', color: '#c9a96e', marginBottom: '5px', textTransform: 'uppercase' }}>
              Voies rapides
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
              {quickPathPrompts.map((qp) => (
                <button
                  key={qp.label}
                  type="button"
                  disabled={activeDialogue.loading}
                  onClick={() => void handleSendMessage(qp.message)}
                  style={{
                    background: 'rgba(201, 169, 110, 0.14)',
                    color: '#f2dcab',
                    border: '1px solid rgba(201, 169, 110, 0.45)',
                    borderRadius: '5px',
                    padding: '5px 10px',
                    fontSize: '12px',
                    cursor: activeDialogue.loading ? 'not-allowed' : 'pointer',
                    fontFamily: 'inherit'
                  }}
                >
                  {qp.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Suggested Reply Chips */}
        {suggestions.length > 0 && !activeDialogue.pendingCheck && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '10px' }}>
            {suggestions.map((reply) => (
              <button
                key={reply}
                type="button"
                disabled={activeDialogue.loading}
                onClick={() => void handleSendMessage(reply)}
                style={{
                  background: '#17242c',
                  color: '#c9d7de',
                  border: '1px solid rgba(130, 152, 164, 0.35)',
                  borderRadius: '14px',
                  padding: '5px 11px',
                  fontSize: '12px',
                  cursor: activeDialogue.loading ? 'not-allowed' : 'pointer',
                  fontFamily: 'inherit',
                  textAlign: 'left'
                }}
              >
                {reply}
              </button>
            ))}
          </div>
        )}

        {/* Free-text Input Form */}
        <form onSubmit={handleSubmit} style={{ display: 'flex', gap: '8px' }}>
          <input
            type="text"
            data-testid="dialogue-input"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            disabled={activeDialogue.loading || Boolean(activeDialogue.pendingCheck)}
            placeholder={
              activeDialogue.pendingCheck
                ? 'Lancez le dé ci-dessus pour résoudre cette tentative...'
                : `Parler à ${meta.name}...`
            }
            style={{
              flex: 1,
              background: '#0b1216',
              border: '1px solid rgba(201, 169, 110, 0.4)',
              borderRadius: '6px',
              padding: '9px 12px',
              color: '#f2eadb',
              fontSize: '14px',
              fontFamily: 'inherit'
            }}
          />
          <button
            type="submit"
            data-testid="dialogue-send-btn"
            disabled={
              activeDialogue.loading ||
              Boolean(activeDialogue.pendingCheck) ||
              inputText.trim().length === 0
            }
            style={{
              background: '#22333e',
              color: '#f3e5c8',
              border: '1px solid rgba(201, 169, 110, 0.5)',
              borderRadius: '6px',
              padding: '9px 16px',
              fontSize: '14px',
              fontWeight: 700,
              cursor:
                activeDialogue.loading ||
                Boolean(activeDialogue.pendingCheck) ||
                inputText.trim().length === 0
                  ? 'not-allowed'
                  : 'pointer',
              fontFamily: 'inherit'
            }}
          >
            Dire
          </button>
        </form>
      </div>
    </div>
  );
}
