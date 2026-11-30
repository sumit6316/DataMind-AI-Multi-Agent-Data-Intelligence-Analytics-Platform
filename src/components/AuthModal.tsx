import React, { useState } from 'react';
import { Lock, Sparkles, UserPlus, X } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import { User } from '../types/datamind';
import { Dialog } from './WorkspaceUI';

interface AuthModalProps {
  initialMode: 'login' | 'register';
  onClose: () => void;
  onAuthenticated: (user: User) => void;
}

export function AuthModal({
  initialMode,
  onClose,
  onAuthenticated,
}: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const endpoint = mode === 'register' ? '/auth/register' : '/auth/login';
      const payload =
        mode === 'register' ? { name, email, password } : { email, password };
      const res = await apiFetch<{ token: string; user: User }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  const handleDemo = async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: User }>('/auth/demo', {
        method: 'POST',
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not enter Demo Mode');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog label="DataMind account" onClose={onClose} className="auth-dialog">
      <div className="comic-panel rounded-2xl w-full max-w-md bg-surface p-7 relative">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close authentication modal"
          className="absolute top-4 right-4 w-9 h-9 rounded-lg border-2 border-rule bg-surface flex items-center justify-center hover-dm-gradient cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <p className="text-xs font-mono font-semibold text-teal-ink mb-1">
          DataMind Workspace
        </p>
        <h2 className="font-display text-2xl font-extrabold mb-5">
          {mode === 'login' ? 'Sign In to Your Account' : 'Create Analyst Account'}
        </h2>

        <div className="grid grid-cols-2 gap-2 p-1 bg-inset border-2 border-rule rounded-xl mb-5">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`py-2 text-xs font-display font-bold rounded-lg cursor-pointer transition-colors ${
              mode === 'login'
                ? 'dm-gradient text-white border border-rule'
                : 'text-muted hover:text-ink'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setError(null);
            }}
            className={`py-2 text-xs font-display font-bold rounded-lg cursor-pointer transition-colors ${
              mode === 'register'
                ? 'dm-gradient text-white border border-rule'
                : 'text-muted hover:text-ink'
            }`}
          >
            Create Account
          </button>
        </div>

        {error && (
          <div className="mb-4 p-3 rounded-xl border-2 border-danger bg-danger-tint text-xs font-medium text-danger">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'register' && (
            <div>
              <label htmlFor="auth-name" className="block text-xs font-bold mb-1">Full name</label>
              <input
                id="auth-name" autoComplete="name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Jordan Blake"
                className="w-full px-3.5 py-2.5 rounded-lg border-2 border-rule bg-surface text-sm focus:outline-none focus:ring-2 focus:ring-teal-ink"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className="block text-xs font-bold mb-1">Email address</label>
            <input
              id="auth-email" autoComplete="email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="analyst@team.org"
              className="w-full px-3.5 py-2.5 rounded-lg border-2 border-rule bg-surface text-sm focus:outline-none focus:ring-2 focus:ring-teal-ink"
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-xs font-bold mb-1">Password</label>
            <input
              id="auth-password" autoComplete={mode==='login'?'current-password':'new-password'}
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 6 characters"
              className="w-full px-3.5 py-2.5 rounded-lg border-2 border-rule bg-surface text-sm focus:outline-none focus:ring-2 focus:ring-teal-ink"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full comic-btn bg-action text-white font-display font-bold text-sm py-3 rounded-xl flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            {mode === 'login' ? (
              <>
                <Lock className="w-4 h-4" />
                {loading ? 'Signing In...' : 'Sign In'}
              </>
            ) : (
              <>
                <UserPlus className="w-4 h-4" />
                {loading ? 'Creating Account...' : 'Create Account'}
              </>
            )}
          </button>
        </form>

        <div className="my-5 flex items-center gap-3 text-xs text-muted">
          <div className="flex-1 h-px bg-code/20" />
          <span>or explore pre-loaded sample data</span>
          <div className="flex-1 h-px bg-code/20" />
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={handleDemo}
          className="w-full comic-btn bg-action text-white font-display font-bold text-sm py-3 rounded-xl flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
        >
          <Sparkles className="w-4 h-4" />
          Enter Demo Mode (Sample Workspace)
        </button>
      </div>
    </Dialog>
  );
}
