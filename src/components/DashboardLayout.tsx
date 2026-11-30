import React, {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  AudioLines,
  ChevronDown,
  ChevronRight,
  Keyboard,
  Layers3,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { User } from '../types/datamind';
import { WorkspaceContext, useWorkspaceState } from '../lib/workspace';
import { CommandPalette } from './CommandPalette';
import { destinations, Dialog, modKey } from './WorkspaceUI';
import { KeyboardShortcutManager } from './KeyboardShortcutManager';
import { OverviewView, type WorkspaceTab } from './views/OverviewView';
const Cleaning = lazy(() =>
  import('./views/DataCleaningView').then((m) => ({
    default: m.DataCleaningView,
  })),
);
const Profiler = lazy(() =>
  import('./views/DatasetProfilerView').then((m) => ({
    default: m.DatasetProfilerView,
  })),
);
const Charts = lazy(() =>
  import('./views/VisualizationView').then((m) => ({
    default: m.VisualizationView,
  })),
);
const Sql = lazy(() =>
  import('./views/SqlAssistantView').then((m) => ({
    default: m.SqlAssistantView,
  })),
);
const Documents = lazy(() =>
  import('./views/DocumentRagView').then((m) => ({
    default: m.DocumentRagView,
  })),
);
const Chat = lazy(() =>
  import('./views/AiChatView').then((m) => ({ default: m.AiChatView })),
);
const Studio = lazy(() =>
  import('./views/MediaStudioView').then((m) => ({
    default: m.MediaStudioView,
  })),
);
const HistoryView = lazy(() =>
  import('./views/HistoryView').then((m) => ({ default: m.HistoryView })),
);
const Settings = lazy(() =>
  import('./views/SettingsView').then((m) => ({ default: m.SettingsView })),
);

class ModuleBoundary extends React.Component<
  { children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <section className="module-error" role="alert">
        <h2>This view could not open</h2>
        <p>Reload the workspace to try again.</p>
        <button onClick={() => location.reload()}>Reload workspace</button>
      </section>
    ) : (
      this.props.children
    );
  }
}

export function DashboardLayout({
  user,
  onUserUpdated,
  onLogout,
}: {
  user: User;
  onUserUpdated: (u: User) => void;
  onLogout: () => void;
}) {
  const ws = useWorkspaceState(user.id);
  const [lastEngine,setLastEngine] = useState('');
  useEffect(() => {
    setLastEngine('');
    const update = (event:Event) => setLastEngine((event as CustomEvent<string>).detail);
    window.addEventListener('datamind:provider',update);
    return () => window.removeEventListener('datamind:provider',update);
  },[user.id]);
  const [collapsed, setCollapsed] = useState(
    () => localStorage.getItem('dm.nav.rail') === '1',
  );
  const [overlay, setOverlay] = useState<
    'search' | 'upload' | 'shortcuts' | 'drawer' | 'assistant' | null
  >(null);
  const close = useCallback(() => setOverlay(null), []);
  const dest = destinations.find((d) => d.id === ws.tab) || destinations[0];
  const navigate = (tab: WorkspaceTab, id?: string) => {
    ws.navigate(tab, id);
    close();
  };
  const [prompt, setPrompt] = useState('');
  const accountMenu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
    document.title = dest.label + ' · DataMind';
    if (accountMenu.current) accountMenu.current.open = false;
  }, [dest]);
  useEffect(() => {
    localStorage.setItem('dm.nav.rail', collapsed ? '1' : '0');
  }, [collapsed]);
  const toggleUpload = (open: boolean) =>
    setOverlay((v) => (open ? 'upload' : v === 'upload' ? null : v));
  const toggleHelp = (open: boolean) =>
    setOverlay((v) => (open ? 'shortcuts' : v === 'shortcuts' ? null : v));
  const startChat = (s: string) => {
    ws.setChatDraft(s.trim());
    setPrompt('');
    navigate('chat');
  };
  const sidebar = (mobile = false) => (
    <>
      <div className="brand-row">
        <div className="dm-brand-icon" aria-hidden="true">
          <AudioLines size={23} />
        </div>
        <div className="brand-type">
          DataMind<span>Analyst workspace</span>
        </div>
        {mobile && (
          <button
            className="tool-icon"
            aria-label="Close navigation"
            onClick={close}
          >
            <X size={18} />
          </button>
        )}
      </div>
      <nav className="dm-nav" aria-label="Workspace navigation">
        {['Workspace', 'Analysis', 'Intelligence', 'Preferences'].map(
          (group) => (
            <section key={group}>
              <h2>{group}</h2>
              {destinations
                .filter((d) => d.group === group)
                .map((d) => (
                  <a
                    href={'#/' + d.id}
                    key={d.id}
                    title={d.label}
                    aria-label={d.label}
                    aria-current={ws.tab === d.id ? 'page' : undefined}
                    onClick={(e) => {
                      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)
                        return;
                      e.preventDefault();
                      navigate(d.id);
                    }}
                  >
                    <d.icon size={17} />
                    <span>{d.label}</span>
                    {ws.tab === d.id && <i aria-hidden="true" />}
                  </a>
                ))}
            </section>
          ),
        )}
      </nav>
      <footer className="dm-nav-foot">
        <button
          title="Keyboard shortcuts"
          className="nav-utility"
          onClick={() => setOverlay('shortcuts')}
        >
          <Keyboard size={16} />
          <span>Keyboard shortcuts</span>
          <kbd>?</kbd>
        </button>
        <details
          ref={mobile ? undefined : accountMenu}
          className="account-menu"
        >
          <summary title="Account menu">
            <b className="dm-avatar" aria-hidden="true">
              {user.name
                .split(/\s+/)
                .slice(0, 2)
                .map((s) => s[0])
                .join('')}
            </b>
            <span>
              <strong>{user.name}</strong>
              <small>
                {user.isDemo ? 'Demo workspace' : 'Personal workspace'}
              </small>
            </span>
            <i className="sr-only">Account menu</i>
            <ChevronDown size={14} />
          </summary>
          <div>
            <button onClick={() => navigate('settings')}>
              Account settings
            </button>
            <button onClick={onLogout}>
              <LogOut size={14} /> Sign out
            </button>
          </div>
        </details>
      </footer>
    </>
  );
  return (
    <WorkspaceContext.Provider value={ws}>
      <div className={'dm-shell' + (collapsed ? ' is-rail' : '')}>
        <a
          href="#workspace-content"
          onClick={(e) => {
            e.preventDefault();
            document.getElementById('workspace-content')?.focus();
          }}
          className="dm-skip"
        >
          Skip to workspace
        </a>
        <aside className="dm-sidebar">{sidebar()}</aside>
        <div className="dm-work">
          <header className="dm-top">
            <button
              className="tool-icon dm-mobile-toggle"
              aria-label="Open navigation"
              onClick={() => setOverlay('drawer')}
            >
              <Menu size={19} />
            </button>
            <button
              className="tool-icon dm-rail-toggle"
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              onClick={() => setCollapsed((v) => !v)}
            >
              {collapsed ? (
                <PanelLeftOpen size={18} />
              ) : (
                <PanelLeftClose size={18} />
              )}
            </button>
            <div className="dm-crumb">
              <Layers3 size={15} />
              <span>{user.isDemo ? 'Demo workspace' : 'Workspace'}</span>
              <ChevronRight size={12} />
              <strong>{dest.label}</strong>
              {lastEngine && <small className="dm-provider" title={'Last completed operation · ' + lastEngine}>
                {lastEngine === 'gemini' ? 'Online AI' : ['rules','ffmpeg'].includes(lastEngine) ? 'Local processing' : 'Local AI'}
              </small>}
            </div>
            <button
              className="top-search"
              onClick={() => setOverlay('search')}
              aria-label={`Search workspace, ${modKey} K`}
            >
              <Search size={15} />
              <span>Search workspace</span>
              <kbd>{modKey} K</kbd>
            </button>
            <button
              className="tool-icon top-upload"
              aria-label="Quick upload"
              title="Quick upload"
              onClick={() => setOverlay('upload')}
            >
              <Plus size={18} />
            </button>
          </header>
          <main id="workspace-content" tabIndex={-1} className="dm-main">
            <div className="workspace-page" key={ws.tab}>
              {ws.tab !== 'overview' && (
                <div
                  className={
                    'module-heading ' +
                    (dest.group === 'Intelligence'
                      ? 'intelligence-heading'
                      : '')
                  }
                >
                  <div className="module-icon">
                    <dest.icon size={24} />
                  </div>
                  <div>
                    <h1>{dest.label}</h1>
                    <p>{dest.detail}</p>
                  </div>
                </div>
              )}
              <ModuleBoundary>
                <Suspense
                  fallback={
                    <div className="module-skeleton" role="status">
                      Loading {dest.label}…
                    </div>
                  }
                >
                  {ws.tab === 'overview' && (
                    <OverviewView
                      onNavigate={navigate}
                      onOpenQuickUpload={() => setOverlay('upload')}
                      refreshSignal={ws.refreshKey}
                      isDemoUser={user.isDemo}
                    />
                  )}
                  {ws.tab === 'cleaning' && (
                    <Cleaning initialDatasetId={ws.datasetId} />
                  )}
                  {ws.tab === 'profiler' && (
                    <Profiler initialDatasetId={ws.datasetId} />
                  )}
                  {ws.tab === 'visualization' && (
                    <Charts initialDatasetId={ws.datasetId} />
                  )}
                  {ws.tab === 'sql' && <Sql initialConnId={ws.connectionId} />}
                  {ws.tab === 'documents' && (
                    <Documents initialDocId={ws.documentId} />
                  )}
                  {ws.tab === 'chat' && <Chat />}
                  {ws.tab === 'studio' && <Studio />}
                  {ws.tab === 'history' && (
                    <HistoryView initialTaskId={ws.taskId} />
                  )}
                  {ws.tab === 'settings' && (
                    <Settings user={user} onUserUpdated={onUserUpdated} />
                  )}
                </Suspense>
              </ModuleBoundary>
            </div>
          </main>
          {ws.tab !== 'chat' && (
            <div className="assistant-dock">
              <button
                type="button"
                onClick={() => setOverlay('assistant')}
                aria-expanded={overlay === 'assistant'}
                title="Open analyst assistant"
              >
                <Sparkles size={16} />
                <span>Ask DataMind</span>
              </button>
            </div>
          )}
        </div>
        {overlay === 'drawer' && (
          <Dialog
            label="Workspace navigation"
            onClose={close}
            className="dm-drawer"
          >
            {sidebar(true)}
          </Dialog>
        )}
        {overlay === 'search' && <CommandPalette close={close} />}
        {overlay === 'assistant' && (
          <Dialog
            label="Analyst assistant"
            className="assistant-sheet"
            onClose={close}
          >
            <div className="assistant-sheet-head">
              <Sparkles size={20} />
              <h2>Analyst assistant</h2>
              <button
                className="tool-icon"
                onClick={close}
                aria-label="Close assistant"
              >
                <X size={16} />
              </button>
            </div>
            <label htmlFor="assistant-draft">Continue in AI Chat</label>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                startChat(prompt);
              }}
            >
              <textarea
                autoFocus
                id="assistant-draft"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Ask about your workspace…"
                rows={3}
              />
              <button className="assistant-open" type="submit">
                Open in AI Chat
              </button>
            </form>
            <p>
              {ws.datasetId
                ? 'Dataset ' + ws.datasetId.slice(-6) + ' (' + ws.version + ')'
                : dest.label}
              {ws.documentId ? ', document ' + ws.documentId.slice(-6) : ''}
            </p>
          </Dialog>
        )}
        <KeyboardShortcutManager
          onOpenSearch={() => setOverlay('search')}
          onNavigateTab={navigate}
          onAssetUploaded={ws.refresh}
          quickUploadOpen={overlay === 'upload'}
          onQuickUploadOpenChange={toggleUpload}
          helpOpen={overlay === 'shortcuts'}
          onHelpOpenChange={toggleHelp}
        />
      </div>
    </WorkspaceContext.Provider>
  );
}
