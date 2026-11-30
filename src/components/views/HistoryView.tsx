import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  History,
  RefreshCw,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useWorkspace } from '../../lib/workspace';
import type { TaskItem } from '../../types/datamind';
import { formatAgentLabel, formatShortDate } from '../ComicPrimitives';
import '../workspace-insights.css';

const pageSize = 20;
interface TaskPage {
  tasks: TaskItem[];
  agents: string[];
  total: number;
  offset: number;
}

function TaskData({
  label,
  value,
}: {
  label: string;
  value: Record<string, unknown>;
}) {
  return (
    <section>
      <h3>{label}</h3>
      <pre tabIndex={0} aria-label={label}>
        {JSON.stringify(value, null, 2)}
      </pre>
    </section>
  );
}

export function HistoryView({ initialTaskId }: { initialTaskId?: string }) {
  const { navigate, refreshKey } = useWorkspace();
  const [page, setPage] = useState<TaskPage | null>(null);
  const [filter, setFilter] = useState('');
  const [offset, setOffset] = useState(0);
  const [focusId, setFocusId] = useState(initialTaskId);
  const [openId, setOpenId] = useState(initialTaskId);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const rowRef = useRef<HTMLButtonElement>(null);
  const lastFocused = useRef('');
  useEffect(() => {
    setFilter('');
    setOffset(0);
    setFocusId(initialTaskId);
    setOpenId(initialTaskId);
    lastFocused.current = '';
  }, [initialTaskId]);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({
      limit: String(pageSize),
      offset: String(offset),
      agent: filter,
    });
    if (focusId) params.set('focusId', focusId);
    setLoading(true);
    setError('');
    apiFetch<TaskPage>('/tasks?' + params, { signal: controller.signal })
      .then(setPage)
      .catch((e) => {
        if (!controller.signal.aborted)
          setError(e.message || 'Unable to load task history.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [offset, filter, focusId, refresh, refreshKey]);
  useEffect(() => {
    if (!page?.tasks.some((t) => t.status === 'running')) return;
    const timer = window.setTimeout(() => setRefresh((n) => n + 1), 3500);
    return () => clearTimeout(timer);
  }, [page]);
  useEffect(() => {
    if (focusId && rowRef.current && lastFocused.current !== focusId) {
      rowRef.current.focus({ preventScroll: true });
      rowRef.current.scrollIntoView({ block: 'nearest' });
      lastFocused.current = focusId;
    }
  }, [focusId, page]);
  const move = (next: number) => {
    setOpenId(undefined);
    setFocusId(undefined);
    setOffset(next);
  };
  return (
    <section className="wi-card wi-section">
      <header className="wi-section-title wi-wrap">
        <h2>Analysis runs</h2>
        <div className="wi-controls">
          <select
            className="wi-select"
            aria-label="Filter task history by agent"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              move(0);
            }}
          >
            <option value="">All agents</option>
            {page?.agents.map((a) => (
              <option key={a} value={a}>
                {formatAgentLabel(a)}
              </option>
            ))}
          </select>
          <button
            className="wi-secondary"
            disabled={loading}
            onClick={() => setRefresh((n) => n + 1)}
          >
            <RefreshCw size={14} />
            Refresh
          </button>
        </div>
      </header>
      {error ? (
        <p className="wi-error" role="alert">
          {error}
        </p>
      ) : !page ? (
        <div
          className="wi-skeleton"
          role="status"
          aria-label="Loading task history"
        />
      ) : page.tasks.length === 0 ? (
        <div className="wi-blank">
          <History size={26} />
          <b>No runs recorded</b>
          <p>
            Run a cleaning job or execute a SQL query to see its inputs and
            results.
          </p>
        </div>
      ) : (
        <div className="wi-list" aria-busy={loading}>
          {page.tasks.map((t) => (
            <article key={t.id}>
              <button
                type="button"
                className="wi-item wi-task-item"
                aria-expanded={openId === t.id}
                aria-controls={'detail-' + t.id}
                ref={focusId === t.id ? rowRef : undefined}
                onClick={() => setOpenId(openId === t.id ? undefined : t.id)}
              >
                <span className="wi-grow">
                  <b>{t.title}</b>
                  <small>
                    {formatAgentLabel(t.agentType)}{' '}
                    <time dateTime={t.createdAt}>
                      {formatShortDate(t.createdAt)}
                    </time>
                  </small>
                </span>
                <span className="wi-status" data-status={t.status}>
                  {t.status}
                </span>
                {openId === t.id ? (
                  <ChevronDown size={16} />
                ) : (
                  <ChevronRight size={16} />
                )}
              </button>
              {openId === t.id && (
                <div id={'detail-' + t.id} className="wi-task-detail">
                  <p className="wi-caption">
                    {t.completedAt
                      ? `Finished ${new Date(t.completedAt).toLocaleString()}`
                      : `Started ${new Date(t.createdAt).toLocaleString()}`}
                  </p>
                  {t.errorMessage && (
                    <p className="wi-error">{t.errorMessage}</p>
                  )}
                  {t.sourceDocument && (
                    <div className="wi-source">
                      {t.sourceDocument.available && t.sourceDocument.id ? (
                        <button
                          className="wi-link"
                          onClick={() =>
                            navigate('documents', t.sourceDocument!.id!)
                          }
                        >
                          Open document: {t.sourceDocument.name}
                        </button>
                      ) : (
                        <p>
                          {t.sourceDocument.id
                            ? 'Source document no longer available.'
                            : 'This run did not record a source document ID.'}
                          {t.sourceDocument.name && (
                            <> {t.sourceDocument.name}</>
                          )}
                        </p>
                      )}
                    </div>
                  )}
                  <TaskData label="Inputs" value={t.input} />
                  {t.output && <TaskData label="Outcome" value={t.output} />}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
      {page && page.total > pageSize && (
        <footer className="wi-pager">
          <span>
            {page.offset + 1} to {Math.min(page.offset + pageSize, page.total)}{' '}
            of {page.total}
          </span>
          <button
            className="wi-secondary"
            aria-label="Previous page"
            disabled={loading || !page.offset}
            onClick={() => move(page.offset - pageSize)}
          >
            <ChevronLeft size={16} />
          </button>
          <button
            className="wi-secondary"
            aria-label="Next page"
            disabled={loading || page.offset + pageSize >= page.total}
            onClick={() => move(page.offset + pageSize)}
          >
            <ChevronRight size={16} />
          </button>
        </footer>
      )}
    </section>
  );
}
