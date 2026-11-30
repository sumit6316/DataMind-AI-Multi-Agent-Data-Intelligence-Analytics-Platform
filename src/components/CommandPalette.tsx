import { useEffect, useMemo, useState, useRef } from 'react';
import {
  Search,
  CornerDownLeft,
  Database,
  FileSpreadsheet,
  FileText,
  History,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useWorkspace } from '../lib/workspace';
import { destinations, Dialog } from './WorkspaceUI';
import type { WorkspaceTab } from './views/OverviewView';
type Asset = { id: string; name: string; createdAt: string };
type Index = {
  datasets: (Asset & { rowCount: number })[];
  documents: (Asset & { pageCount: number })[];
  connections: Asset[];
  recentTasks: { id: string; title: string; status: string }[];
};
type Match = {
  id?: string;
  tab: WorkspaceTab;
  name: string;
  info: string;
  icon: typeof Search;
  group: string;
};
export function CommandPalette({ close }: { close: () => void }) {
  const { navigate } = useWorkspace();
  const [query, setQuery] = useState('');
  const [highlight, setHighlight] = useState(0);
  const [index, setIndex] = useState<Index>();
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  const options = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    apiFetch<Index>('/overview', { signal: controller.signal })
      .then(setIndex)
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [attempt]);
  const matches = useMemo(() => {
    const items: Match[] = destinations.map((d) => ({
      tab: d.id,
      name: d.label,
      info: d.group,
      group: 'Destinations',
      icon: d.icon,
    }));
    const identity = (a: Asset) =>
      new Date(a.createdAt).toLocaleDateString() + ', ID ' + a.id.slice(-6);
    index?.datasets.forEach((d) =>
      items.push({
        tab: 'profiler',
        id: d.id,
        name: d.name,
        info: d.rowCount + ' rows, ' + identity(d),
        group: 'Datasets',
        icon: FileSpreadsheet,
      }),
    );
    index?.documents.forEach((d) =>
      items.push({
        tab: 'documents',
        id: d.id,
        name: d.name,
        info: d.pageCount + ' pages, ' + identity(d),
        group: 'Documents',
        icon: FileText,
      }),
    );
    index?.connections.forEach((d) =>
      items.push({
        tab: 'sql',
        id: d.id,
        name: d.name,
        info: identity(d),
        group: 'Databases',
        icon: Database,
      }),
    );
    index?.recentTasks.forEach((t) =>
      items.push({
        tab: 'history',
        id: t.id,
        name: t.title,
        info: t.status,
        group: 'Recent tasks',
        icon: History,
      }),
    );
    const terms = query.toLowerCase().trim().split(/\s+/);
    return items.filter((i) =>
      terms.every((t) =>
        (i.name + ' ' + i.info + ' ' + i.group + ' ' + (i.id || ''))
          .toLowerCase()
          .includes(t),
      ),
    );
  }, [query, index]);
  const open = (m: Match) => {
    navigate(m.tab, m.id);
    close();
  };
  useEffect(() => {
    options.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest' });
  }, [highlight]);
  return (
    <Dialog label="Search workspace" onClose={close} className="dm-command">
      <div className="palette-input">
        <Search size={19} />
        <input
          autoFocus
          type="search"
          role="combobox"
          aria-expanded="true"
          aria-label="Search workspace"
          aria-controls="palette-options"
          aria-activedescendant={
            matches.length ? 'dm-opt-' + highlight : undefined
          }
          placeholder="Search files, tasks or destinations…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setHighlight(0);
          }}
          onKeyDown={(e) => {
            if (!matches.length) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setHighlight(
                (i) =>
                  (i + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) %
                  matches.length,
              );
            }
            if (e.key === 'Enter') {
              e.preventDefault();
              open(matches[highlight]);
            }
          }}
        />
        <button aria-label="Close search" onClick={close}>
          <X size={17} />
        </button>
      </div>
      <div
        className="command-list"
        ref={options}
        role="listbox"
        id="palette-options"
        aria-label="Matches"
      >
        {matches.map((m, i) => (
          <div key={m.tab + '-' + (m.id || '')}>
            {matches[i - 1]?.group !== m.group && (
              <p className="command-category">{m.group}</p>
            )}
            <button
              id={'dm-opt-' + i}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={i === highlight}
              className="command-result"
              onClick={() => open(m)}
            >
              <m.icon size={17} />
              <span>
                <strong>{m.name}</strong>
                <small>{m.info}</small>
              </span>
            </button>
          </div>
        ))}
        {!matches.length && (
          <p className="palette-note">No results for “{query}”.</p>
        )}
      </div>
      {error && (
        <p role="alert" className="palette-note">
          File search unavailable.{' '}
          <button onClick={() => retry((n) => n + 1)}>Retry</button>
        </p>
      )}
      <footer className="palette-note">
        {!index && !error ? 'Loading workspace files…' : '↑ ↓ to navigate'}{' '}
        <span>
          <CornerDownLeft size={13} /> Open
        </span>
      </footer>
    </Dialog>
  );
}
