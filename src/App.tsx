import React, { lazy, Suspense, useEffect, useState } from 'react';
import { apiFetch, setAuthToken } from './lib/api';
import { clearToolDrafts } from './lib/toolDrafts';
import { User } from './types/datamind';
const StudioLanding = lazy(() => import('./components/StudioLanding').then(module => ({default:module.StudioLanding})));
import { AuthModal } from './components/AuthModal';
import { DashboardLayout } from './components/DashboardLayout';
import { ToastProvider, useToast } from './components/ToastProvider';
import { ThemeProvider } from './components/ThemeProvider';

function DataMindAppContent() {
  const [user, setUser] = useState<User | null>(null);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register' | null>(
    null
  );
  const [demoLoading, setDemoLoading] = useState(false);
  const { toast, clearToasts } = useToast();
  const [restoring, setRestoring] = useState(() => sessionStorage.getItem('dm.signed-in') === '1');
  useEffect(() => {
    if (!restoring) return;
    let active = true;
    apiFetch<{user:User}>('/auth/me').then(res => { if (active) setUser(res.user); })
      .catch(() => { if(active) sessionStorage.removeItem('dm.signed-in'); })
      .finally(() => { if (active) setRestoring(false); });
    return () => { active = false; };
  }, [restoring]);
  useEffect(() => {
    if (user) sessionStorage.setItem('dm.signed-in','1');
  }, [user]);

  const handleEnterDemo = async () => {
    setDemoLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: User }>('/auth/demo', {
        method: 'POST',
      });
      setAuthToken(res.token);
      setUser(res.user);
      setAuthModalMode(null);
      toast.success(
        'Demo Mode Ready',
        'Your private workspace includes sample CSVs, a retail database, and an operations brief.'
      );
    } catch (err) {
      toast.error(
        'Could Not Enter Demo Mode',
        err instanceof Error ? err.message : 'Unable to start Demo Mode.'
      );
    } finally {
      setDemoLoading(false);
    }
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/auth/logout', { method: 'POST' });
    } catch (error) {
      toast.error('Sign-out failed', error instanceof Error ? error.message : 'Try again once connected.');
      return;
    }
    sessionStorage.removeItem('dm.signed-in');
    if (user) sessionStorage.removeItem('dm.selection.v1.' + user.id);
    clearToolDrafts();
    clearToasts();
    history.replaceState(null,'',location.pathname + location.search);
    setAuthToken(null);
    setUser(null);
  };

  if (restoring) return <main className="session-loading" role="status">Opening your workspace…</main>;
  if (user) {
    return (
      <DashboardLayout
        user={user}
        onUserUpdated={setUser}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <>
      <Suspense fallback={<main className="session-loading" role="status">Opening DataMind…</main>}><StudioLanding
        onOpenAuth={(mode = 'login') => setAuthModalMode(mode)}
        onEnterDemo={handleEnterDemo}
        demoLoading={demoLoading}
      /></Suspense>
      {authModalMode && (
        <AuthModal
          initialMode={authModalMode}
          onClose={() => setAuthModalMode(null)}
          onAuthenticated={(u) => {
            setUser(u);
            setAuthModalMode(null);
            toast.success(
              u.isDemo ? 'Demo Mode Ready' : 'Welcome to DataMind',
              `Signed in as ${u.name}.`
            );
          }}
        />
      )}
    </>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <DataMindAppContent />
      </ToastProvider>
    </ThemeProvider>
  );
}
