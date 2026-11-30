import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import type { WorkspaceTab } from '../components/views/OverviewView';

export type DatasetVersion = 'original' | 'cleaned';
type Selection = {
  datasetId: string;
  version: DatasetVersion;
  documentId: string;
  connectionId: string;
};
const emptySelection: Selection = {
  datasetId: '',
  version: 'original',
  documentId: '',
  connectionId: '',
};
const pages = new Set([
  'overview',
  'cleaning',
  'profiler',
  'visualization',
  'sql',
  'documents',
  'chat',
  'studio',
  'history',
  'settings',
]);
function currentPage(): WorkspaceTab {
  const slug = location.hash.slice(1).replace(/^\//, '');
  return pages.has(slug) ? (slug as WorkspaceTab) : 'overview';
}

export function useWorkspaceState(userId: string) {
  const storageKey = 'dm.selection.v1.' + userId;
  const [selection, setSelection] = useState<Selection>(() => {
    try {
      return {
        ...emptySelection,
        ...JSON.parse(sessionStorage.getItem(storageKey) || '{}'),
      };
    } catch {
      return emptySelection;
    }
  });
  const [tab, setTab] = useState(currentPage);
  const [taskId, setTaskId] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [chatDraft, setChatDraft] = useState('');
  const refresh = useCallback(() => setRefreshKey((key) => key + 1), []);
  const selectDataset = useCallback(
    (id: string, v?: DatasetVersion) =>
      setSelection((s) => {
        const version = v ?? (s.datasetId === id ? s.version : 'original');
        return s.datasetId === id && s.version === version
          ? s
          : { ...s, datasetId: id, version };
      }),
    [],
  );
  const setVersion = useCallback(
    (version: DatasetVersion) =>
      setSelection((s) => (s.version === version ? s : { ...s, version })),
    [],
  );
  const setDocumentId = useCallback(
    (documentId: string) =>
      setSelection((s) =>
        s.documentId === documentId ? s : { ...s, documentId },
      ),
    [],
  );
  const setConnectionId = useCallback(
    (connectionId: string) =>
      setSelection((s) =>
        s.connectionId === connectionId ? s : { ...s, connectionId },
      ),
    [],
  );
  const navigate = useCallback(
    (next: WorkspaceTab, targetId?: string) => {
      if (targetId && ['cleaning', 'visualization', 'profiler'].includes(next))
        selectDataset(targetId);
      if (targetId && next === 'sql') setConnectionId(targetId);
      if (targetId && next === 'documents') setDocumentId(targetId);
      if (next === 'history') setTaskId(targetId || '');
      if (currentPage() !== next) history.pushState(null, '', '#/' + next);
      setTab(next);
    },
    [selectDataset, setConnectionId, setDocumentId],
  );
  useEffect(() => {
    const follow = () => setTab(currentPage());
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);
  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(selection));
    } catch {
      /* Memory-only in private mode. */
    }
  }, [selection, storageKey]);
  return {
    ...selection,
    selectDataset,
    setVersion,
    setDocumentId,
    setConnectionId,
    tab,
    navigate,
    taskId,
    refreshKey,
    refresh,
    chatDraft,
    setChatDraft,
  };
}
export const WorkspaceContext = createContext<ReturnType<
  typeof useWorkspaceState
> | null>(null);
export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('Workspace selection is unavailable.');
  return ctx;
}
