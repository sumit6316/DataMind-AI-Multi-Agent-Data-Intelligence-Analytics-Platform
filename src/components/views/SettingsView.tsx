import { useEffect, useState } from 'react';
import { Check, Moon, RefreshCw, Sun } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type { User } from '../../types/datamind';
import { useTheme } from '../ThemeProvider';
import '../workspace-insights.css';

interface Health {
  storageBackend: 'sqlite' | 'mongodb';
  ai: {
    mode: string;
    gemini: string;
    localModel: string;
    localState: string;
    localCompute?: string;
    capabilities: {
      id: string;
      label: string;
      local: string;
      cloud: string;
      lastProvider: string | null;
    }[];
  };
  pythonServiceConfigured: boolean;
}

export function SettingsView({
  user,
  onUserUpdated,
}: {
  user: User;
  onUserUpdated: (user: User) => void;
}) {
  const { theme, setTheme, reducedMotion, systemReducedMotion, setReducedMotion } = useTheme();
  const [name, setName] = useState(user.name);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [saveError, setSaveError] = useState('');
  const [health, setHealth] = useState<Health | null>(null);
  const [healthError, setHealthError] = useState('');
  const [check, setCheck] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setHealth(null);
    setHealthError('');
    apiFetch<Health>('/health', { signal: controller.signal })
      .then(setHealth)
      .catch((e) => {
        if (!controller.signal.aborted)
          setHealthError(e.message || 'Could not read server configuration.');
      });
    return () => controller.abort();
  }, [check]);
  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFeedback('');
    setSaveError('');
    try {
      const { user: next } = await apiFetch<{ user: User }>('/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ name: name.trim() }),
      });
      onUserUpdated(next);
      setName(next.name);
      setFeedback('Saved.');
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : 'Could not update your profile. Try again.');
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="wi-page wi-settings">
      <section className="wi-card wi-section">
        <header className="wi-section-title">
          <h2>Account</h2>
        </header>
        <form onSubmit={saveProfile}>
          <div className="wi-form-grid">
            <label>
              Display name
              <input
                className="wi-input"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setFeedback('');
                }}
                required
                minLength={2}
                maxLength={100}
                autoComplete="name"
              />
            </label>
            <label>
              {user.isDemo ? 'Account type' : 'Email address'}
              <input className="wi-input" value={user.isDemo ? 'Private demo' : user.email} readOnly />
            </label>
          </div>
          <div className="wi-controls">
            <button
              type="submit"
              className="wi-primary"
              disabled={saving || name.trim() === user.name || name.trim().length < 2}
            >
              {saving ? 'Saving…' : 'Save profile'}
            </button>
            <span className="wi-helper" role="status">
              {feedback}
            </span>
          </div>
          {saveError && (
            <p role="alert" className="wi-error">
              {saveError}
            </p>
          )}
        </form>
      </section>
      <section className="wi-card wi-section">
        <header className="wi-section-title">
          <h2>Appearance</h2>
        </header>
        <fieldset>
          <legend>Theme on this device</legend>
          <div className="wi-theme-options">
            {(['light', 'dark'] as const).map((option) => (
              <label key={option} className="wi-theme-choice" data-active={option === theme}>
                <input
                  type="radio"
                  name="workspace-theme"
                  value={option}
                  checked={option === theme}
                  onChange={() => setTheme(option)}
                />
                {option === 'light' ? <Sun size={18} /> : <Moon size={18} />}{' '}
                {option === 'light' ? 'Light' : 'Dark'}
                {theme === option && <Check size={15} />}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="wi-motion-choice">
          <span>
            <b>Reduce motion</b>
            <small>
              {systemReducedMotion
                ? 'Enabled by your device accessibility settings.'
                : 'Skip transitions, chart animation, and decorative movement.'}
            </small>
          </span>
          <input
            type="checkbox"
            checked={reducedMotion}
            disabled={systemReducedMotion}
            onChange={(e) => setReducedMotion(e.target.checked)}
          />
        </label>
      </section>
      <section className="wi-card wi-section">
        <header className="wi-section-title">
          <h2>Server integrations</h2>
          <button
            className="wi-secondary"
            disabled={!health && !healthError}
            onClick={() => setCheck((n) => n + 1)}
          >
            <RefreshCw size={14} />
            Refresh
          </button>
        </header>
        {healthError ? (
          <p role="alert" className="wi-error">
            {healthError}
          </p>
        ) : !health ? (
          <p className="wi-helper" role="status">
            Reading configuration…
          </p>
        ) : (
          <dl className="wi-integrations">
            <div>
              <dt>Workspace storage</dt>
              <dd>
                <b>
                  {health.storageBackend === 'mongodb' ? 'SQLite with MongoDB mirror' : 'Local SQLite'}
                </b>
                <small>
                  {health.storageBackend === 'mongodb'
                    ? 'The server mirrors database records to MongoDB. Uploaded files stay on this server.'
                    : 'Records and uploaded files are stored on this server.'}
                </small>
              </dd>
            </div>
            <div>
              <dt>AI providers</dt>
              <dd>
                <b>{health.ai.mode}</b>
                <small>Gemini · {health.ai.gemini}</small>
                <small>
                  Ollama · {health.ai.localModel || 'Local model'} · {health.ai.localState}
                  {health.ai.localCompute ? ' · ' + health.ai.localCompute : ''}
                </small>
                <details>
                  <summary>Capability status</summary>
                  <ul>
                    {health.ai.capabilities.map((cap) => (
                      <li key={cap.id}>
                        <strong>{cap.label}</strong>
                        <small>{cap.local}</small>
                        <small>
                          Gemini · {cap.cloud}
                          {cap.lastProvider ? ' · Last used ' + cap.lastProvider : ''}
                        </small>
                      </li>
                    ))}
                  </ul>
                </details>
              </dd>
            </div>
            <div>
              <dt>Python classifier</dt>
              <dd>
                <b>
                  {health.pythonServiceConfigured ? 'Service URL configured' : 'Optional service off'}
                </b>
                <small>
                  {health.pythonServiceConfigured
                    ? 'AI Chat checks this service when routing a request.'
                    : 'Set PYTHON_AI_SERVICE_URL on the server to use a separate classifier.'}
                </small>
              </dd>
            </div>
          </dl>
        )}
      </section>
    </div>
  );
}
