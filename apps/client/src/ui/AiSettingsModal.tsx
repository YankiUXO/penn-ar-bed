import { useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import {
  DEFAULT_GEMINI_MODEL,
  GEMINI_MODEL_OPTIONS,
  clearByokConfig,
  getByokConfig,
  saveByokConfig,
  testByokConnection,
  type GeminiEndpointPreference
} from '../services/browserGemini';
import { useGameStore } from '../state/gameStore';

const backdropStyle: CSSProperties = {
  position: 'absolute',
  inset: 0,
  background: 'rgba(7, 12, 16, 0.78)',
  backdropFilter: 'blur(5px)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '20px',
  zIndex: 60
};

const cardStyle: CSSProperties = {
  maxWidth: '520px',
  width: '100%',
  background: 'linear-gradient(180deg, #16222a 0%, #0e161c 100%)',
  border: '1px solid rgba(201, 169, 110, 0.55)',
  borderRadius: '10px',
  padding: '22px 24px',
  color: '#ece4d6',
  boxShadow: '0 22px 58px rgba(0, 0, 0, 0.8)'
};

const inputStyle: CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  background: '#0b1217',
  color: '#f2e8d5',
  border: '1px solid rgba(201, 169, 110, 0.35)',
  borderRadius: '6px',
  padding: '9px 11px',
  fontSize: '13px',
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
};

const buttonBase: CSSProperties = {
  borderRadius: '6px',
  padding: '7px 13px',
  fontSize: '12px',
  cursor: 'pointer',
  fontFamily: 'inherit',
  fontWeight: 600
};

export function AiSettingsModal() {
  const openPanel = useGameStore((s) => s.openPanel);
  const setOpenPanel = useGameStore((s) => s.setOpenPanel);
  const setNotification = useGameStore((s) => s.setNotification);

  const [apiKeyInput, setApiKeyInput] = useState('');
  const [model, setModel] = useState<string>(DEFAULT_GEMINI_MODEL);
  const [endpointMode, setEndpointMode] = useState<GeminiEndpointPreference>('auto');
  const [persist, setPersist] = useState(false);
  const [savedConfig, setSavedConfig] = useState(() => getByokConfig());
  const [testing, setTesting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    kind: 'ok' | 'error' | 'info';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (openPanel !== 'ai_settings') return;
    const current = getByokConfig();
    setSavedConfig(current);
    setApiKeyInput(current?.apiKey ?? '');
    const savedModel = current?.model;
    const validModel =
      savedModel && (GEMINI_MODEL_OPTIONS as readonly string[]).includes(savedModel)
        ? savedModel
        : DEFAULT_GEMINI_MODEL;
    setModel(validModel);
    setEndpointMode(current?.endpointMode ?? 'auto');
    setPersist(current?.persist ?? false);
    setStatusMessage(null);
  }, [openPanel]);

  useEffect(() => {
    if (openPanel !== 'ai_settings') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        setOpenPanel('none');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openPanel, setOpenPanel]);

  if (openPanel !== 'ai_settings') return null;

  const activeModeLabel = savedConfig
    ? savedConfig.endpointMode === 'vertex_express'
      ? 'Gemini BYOK actif — Vertex AI Express'
      : savedConfig.endpointMode === 'ai_studio'
        ? 'Gemini BYOK actif — Google AI Studio'
        : 'Gemini BYOK actif — Auto (AI Studio → Vertex AI)'
    : 'Hors-ligne (Mock déterministe)';

  const handleClose = () => {
    setOpenPanel('none');
  };

  const handleTestAndSave = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = apiKeyInput.trim();
    if (!trimmed) {
      setStatusMessage({
        kind: 'error',
        text: 'Collez d’abord votre clé API Gemini (AQ.… ou AIza…).'
      });
      return;
    }

    setTesting(true);
    setStatusMessage({ kind: 'info', text: 'Test de connexion à Gemini en cours…' });

    const res = await testByokConnection(trimmed, model, endpointMode);
    setTesting(false);

    if (res.ok) {
      const next = saveByokConfig({
        apiKey: trimmed,
        model: res.model,
        persist,
        endpointMode: res.mode
      });
      setSavedConfig(next);
      setEndpointMode(res.mode);
      setStatusMessage({
        kind: 'ok',
        text: `Connexion réussie (${
          res.mode === 'vertex_express' ? 'Vertex AI Express' : 'Google AI Studio'
        } · ${res.model}). Les PNJ utilisent désormais Gemini.`
      });
      setNotification('IA Gemini BYOK activée pour les dialogues.');
    } else {
      setStatusMessage({
        kind: 'error',
        text: `Échec du test : ${res.error ?? 'erreur inconnue'}`
      });
    }
  };

  const handleSaveWithoutTest = () => {
    const trimmed = apiKeyInput.trim();
    if (!trimmed) {
      setStatusMessage({
        kind: 'error',
        text: 'Veuillez saisir une clé API Gemini avant d’enregistrer.'
      });
      return;
    }
    const next = saveByokConfig({ apiKey: trimmed, model, persist, endpointMode });
    setSavedConfig(next);
    setStatusMessage({
      kind: 'ok',
      text: `Clé enregistrée (${persist ? 'localStorage' : 'sessionStorage'}).`
    });
    setNotification('Clé Gemini enregistrée dans ce navigateur.');
  };

  const handleClear = () => {
    clearByokConfig();
    setSavedConfig(null);
    setApiKeyInput('');
    setStatusMessage({
      kind: 'info',
      text: 'Clé supprimée du navigateur. Retour au mode hors-ligne (Mock).'
    });
    setNotification('Clé Gemini effacée — retour au mode Mock.');
  };

  return (
    <div
      data-testid="ai-settings-modal"
      style={backdropStyle}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div style={cardStyle}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: '12px',
            borderBottom: '1px solid rgba(201, 169, 110, 0.25)',
            paddingBottom: '12px',
            marginBottom: '14px'
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: '20px', color: '#f3e5c8' }}>
              Réglages IA · Gemini (BYOK)
            </h2>
            <div
              style={{
                marginTop: '5px',
                fontSize: '12px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                color: savedConfig ? '#7fd8a6' : '#a8bac2'
              }}
            >
              <span
                style={{
                  width: '8px',
                  height: '8px',
                  borderRadius: '50%',
                  background: savedConfig ? '#58b982' : '#7b8e99'
                }}
              />
              {activeModeLabel}
            </div>
          </div>

          <button
            type="button"
            data-testid="ai-settings-close"
            onClick={handleClose}
            style={{
              ...buttonBase,
              background: '#1e2c35',
              color: '#f2e4c9',
              border: '1px solid rgba(201, 169, 110, 0.4)'
            }}
          >
            Fermer [Esc]
          </button>
        </div>

        <p style={{ margin: '0 0 14px', fontSize: '12px', lineHeight: 1.5, color: '#b5c4cc' }}>
          Votre clé reste <strong>exclusivement dans ce navigateur</strong> et n’est jamais envoyée
          ni stockée sur GitHub. En mode <strong>Auto</strong>, <strong>Google AI Studio</strong>{' '}
          (<code>generativelanguage.googleapis.com</code>) est essayé en premier, avec bascule
          automatique vers <strong>Vertex AI Express</strong> si nécessaire.
        </p>

        <form onSubmit={handleTestAndSave} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '12px' }}>
            <span style={{ color: '#e5d4b3' }}>Clé API Gemini</span>
            <input
              type="password"
              data-testid="ai-settings-key-input"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder="Collez votre clé AQ.… ou AIza…"
              autoComplete="off"
              spellCheck={false}
              style={inputStyle}
            />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '12px' }}>
            <span style={{ color: '#e5d4b3' }}>Endpoint</span>
            <select
              data-testid="ai-settings-endpoint-select"
              value={endpointMode}
              onChange={(e) => setEndpointMode(e.target.value as GeminiEndpointPreference)}
              style={{ ...inputStyle, fontFamily: 'inherit' }}
            >
              <option value="auto">Auto (AI Studio → Vertex AI)</option>
              <option value="ai_studio">Google AI Studio</option>
              <option value="vertex_express">Vertex AI Express</option>
            </select>
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '12px' }}>
            <span style={{ color: '#e5d4b3' }}>Modèle</span>
            <select
              data-testid="ai-settings-model-select"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              style={{ ...inputStyle, fontFamily: 'inherit' }}
            >
              {GEMINI_MODEL_OPTIONS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>

          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              fontSize: '12px',
              color: '#c9d6dc',
              cursor: 'pointer'
            }}
          >
            <input
              type="checkbox"
              data-testid="ai-settings-persist"
              checked={persist}
              onChange={(e) => setPersist(e.target.checked)}
            />
            <span>
              Mémoriser dans ce navigateur (<code>localStorage</code>) — sinon onglet courant uniquement
            </span>
          </label>

          {statusMessage && (
            <div
              data-testid="ai-settings-status"
              style={{
                padding: '9px 11px',
                borderRadius: '6px',
                fontSize: '12px',
                lineHeight: 1.4,
                background:
                  statusMessage.kind === 'ok'
                    ? 'rgba(35, 92, 61, 0.45)'
                    : statusMessage.kind === 'error'
                      ? 'rgba(115, 36, 36, 0.45)'
                      : 'rgba(28, 52, 68, 0.55)',
                border: `1px solid ${
                  statusMessage.kind === 'ok'
                    ? '#58b982'
                    : statusMessage.kind === 'error'
                      ? '#d96b6b'
                      : '#7ec4cf'
                }`,
                color: '#f2e9d8'
              }}
            >
              {statusMessage.text}
            </div>
          )}

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '4px' }}>
            <button
              type="submit"
              data-testid="ai-settings-test-save"
              disabled={testing}
              style={{
                ...buttonBase,
                background: testing ? '#3c4c47' : '#2e6b4f',
                color: '#f5efe2',
                border: '1px solid #58b982'
              }}
            >
              {testing ? 'Test en cours…' : 'Tester & Activer'}
            </button>

            <button
              type="button"
              data-testid="ai-settings-save"
              disabled={testing}
              onClick={handleSaveWithoutTest}
              style={{
                ...buttonBase,
                background: '#233440',
                color: '#e5d4b3',
                border: '1px solid rgba(201, 169, 110, 0.45)'
              }}
            >
              Enregistrer sans tester
            </button>

            {savedConfig && (
              <button
                type="button"
                data-testid="ai-settings-clear"
                disabled={testing}
                onClick={handleClear}
                style={{
                  ...buttonBase,
                  background: '#362123',
                  color: '#f0b8b8',
                  border: '1px solid rgba(226, 106, 106, 0.5)',
                  marginLeft: 'auto'
                }}
              >
                Effacer la clé
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
