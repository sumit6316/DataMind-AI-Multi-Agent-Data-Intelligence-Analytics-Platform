import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  AudioLines,
  ChartNoAxesCombined,
  Database,
  FileSearch,
  ListFilter,
  ScanLine,
  Sparkles,
  Upload,
  Workflow,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useWorkspace } from '../../lib/workspace';
import { formatAgentLabel, formatShortDate } from '../ComicPrimitives';
import {
  DataQualitySummaryChart,
  type QualityAggregateSummary,
  type QualityDatasetMetric,
} from '../DataQualitySummaryChart';
import { RecentFilesWidget } from '../RecentFilesWidget';
import '../workspace-insights.css';

export type WorkspaceTab =
  | 'overview'
  | 'cleaning'
  | 'profiler'
  | 'visualization'
  | 'sql'
  | 'documents'
  | 'chat'
  | 'studio'
  | 'history'
  | 'settings';

interface OverviewResponse {
  summary: QualityAggregateSummary & {
    cachedProfiles: number;
    totalDocuments: number;
    totalTasks: number;
  };
  datasets: (QualityDatasetMetric & {
    originalFilename?: string;
    createdAt: string;
    updatedAt: string;
  })[];
  documents: {
    id: string;
    name: string;
    pageCount: number;
    createdAt: string;
    isDemo: boolean;
  }[];
  recentTasks: {
    id: string;
    agent_type: string;
    title: string;
    status: string;
    created_at: string;
  }[];
}

interface OverviewViewProps {
  onNavigate: (tab: WorkspaceTab, targetId?: string) => void;
  onOpenQuickUpload: () => void;
  refreshSignal?: number;
  isDemoUser: boolean;
}

const modules = [
  { tab: 'cleaning', label: 'Clean data', icon: ListFilter },
  { tab: 'profiler', label: 'Profile columns', icon: ScanLine },
  { tab: 'visualization', label: 'Build a chart', icon: ChartNoAxesCombined },
  { tab: 'sql', label: 'Query with SQL', icon: Database },
  { tab: 'documents', label: 'Explore documents', icon: FileSearch },
  { tab: 'chat', label: 'Ask AI', icon: Sparkles },
  { tab: 'studio', label: 'Transcribe audio', icon: AudioLines },
] as const;

function WorkspaceMotif() {
  const frame = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const node = frame.current;
    if (!node || !window.IntersectionObserver) return;
    let inView = false;
    const update = () => setVisible(inView && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      update();
    });
    observer.observe(node);
    document.addEventListener('visibilitychange', update);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  return (
    <div
      className="wi-motif"
      ref={frame}
      aria-hidden="true"
      data-visible={visible}
    >
      <div className="wi-orbit wi-orbit-outer" />
      <div className="wi-orbit wi-orbit-inner" />
      <div className="wi-planes">
        <i />
        <i />
        <i />
        <i />
        <Sparkles size={19} strokeWidth={1.5} />
      </div>
    </div>
  );
}

export function OverviewView({
  onNavigate,
  onOpenQuickUpload,
  refreshSignal = 0,
  isDemoUser,
}: OverviewViewProps) {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const { refresh, refreshKey, selectDataset } = useWorkspace();

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    apiFetch<OverviewResponse>('/overview', { signal: controller.signal })
      .then(setData)
      .catch((err) => {
        if (!controller.signal.aborted)
          setError(err.message || 'Unable to load the workspace.');
      });
    return () => controller.abort();
  }, [refreshSignal, refreshKey, reload]);
  useEffect(() => {
    if (!data?.recentTasks.some((task) => task.status === 'running')) return;
    const timer = window.setTimeout(() => setReload((n) => n + 1), 3000);
    return () => clearTimeout(timer);
  }, [data]);

  if (error)
    return (
      <div className="wi-card wi-state" role="alert">
        <p>{error}</p>
        <button
          className="wi-secondary"
          onClick={() => setReload((n) => n + 1)}
        >
          Retry overview
        </button>
      </div>
    );
  if (!data)
    return (
      <div
        className="wi-card wi-skeleton"
        role="status"
        aria-label="Loading workspace summary"
      />
    );
  const { summary, datasets, recentTasks, documents } = data;
  const metrics = [
    {
      label: 'Datasets',
      value: summary.totalDatasets.toLocaleString(),
      note: `${summary.totalRows.toLocaleString()} profiled rows`,
      tab: 'profiler',
    },
    {
      label: 'Cell completeness',
      value: summary.totalCells > 0 ? `${summary.cleanPct}%` : '—',
      note: `${summary.totalMissingCells.toLocaleString()} missing cells`,
      tab: 'cleaning',
    },
    {
      label: 'Documents',
      value: summary.totalDocuments.toLocaleString(),
      note: `${documents.reduce((n, d) => n + d.pageCount, 0).toLocaleString()} source pages`,
      tab: 'documents',
    },
    {
      label: 'Analysis tasks',
      value: summary.totalTasks.toLocaleString(),
      note: recentTasks[0]
        ? `Latest run ${formatShortDate(recentTasks[0].created_at)}`
        : 'No runs recorded',
      tab: 'history',
    },
  ] as const;
  const openDataset = (tab: 'cleaning' | 'profiler', id?: string) => {
    const record = datasets.find((d) => d.id === id);
    if (record)
      selectDataset(record.id, record.isCleaned ? 'cleaned' : 'original');
    onNavigate(tab, id);
  };

  return (
    <div className="wi-page">
      <section className="wi-hero">
        <div className="wi-hero-content">
          <div className="wi-hero-head">
            <h1>Workspace overview</h1>
            <time dateTime={new Date().toLocaleDateString('en-CA')}>
              {new Intl.DateTimeFormat(undefined, {
                month: 'short',
                day: 'numeric',
              }).format(new Date())}
            </time>
          </div>
          {isDemoUser ? (
            <p>Private demo workspace with sample files.</p>
          ) : (
            !datasets.length &&
            !documents.length && (
              <p>Import a CSV or document to start an analysis.</p>
            )
          )}
          <button
            type="button"
            className="wi-primary"
            onClick={onOpenQuickUpload}
          >
            <Upload size={15} />
            Import a file
          </button>
        </div>
        <WorkspaceMotif />
      </section>
      <div className="wi-card wi-metrics">
        {metrics.map(({ label, value, note, tab }) => (
          <button
            className="wi-metric"
            key={label}
            onClick={() => onNavigate(tab)}
          >
            <span className="wi-metric-top">{label}</span>
            <strong key={value}>{value}</strong>
            <small>{note}</small>
          </button>
        ))}
      </div>
      <div className="wi-split">
        {summary.cachedProfiles > 0 && <p role="status" className="wi-caption" style={{gridColumn:'1 / -1'}}>
          Totals include {summary.cachedProfiles} saved {summary.cachedProfiles === 1 ? 'profile' : 'profiles'} that could not be refreshed. Re-import the source CSV to recalculate those statistics.
        </p>}
        <RecentFilesWidget
          datasets={datasets}
          onOpenDataset={(id) => openDataset('profiler', id)}
          onOpenCleaning={(id) => openDataset('cleaning', id)}
          onChanged={refresh}
        />
        <DataQualitySummaryChart
          summary={summary}
          datasets={datasets}
          onOpenCleaning={(id) => openDataset('cleaning', id)}
        />
      </div>
      <div className="wi-split">
        <section className="wi-card wi-section">
          <header className="wi-section-title">
            <h2>Recent activity</h2>
            <button className="wi-link" onClick={() => onNavigate('history')}>
              View history <ArrowRight size={14} />
            </button>
          </header>
          {recentTasks.length ? (
            <div className="wi-list">
              {recentTasks.slice(0, 5).map((t) => (
                <button
                  className="wi-item"
                  key={t.id}
                  onClick={() => onNavigate('history', t.id)}
                >
                  <span className="wi-tile">
                    <Workflow size={16} />
                  </span>
                  <span className="wi-grow">
                    <b>{t.title}</b>
                    <small>
                      {formatAgentLabel(t.agent_type)}{' '}
                      <time>{formatShortDate(t.created_at)}</time>
                    </small>
                  </span>
                  <span className="wi-status" data-status={t.status}>
                    {t.status}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <p className="wi-empty">
              Your analysis runs will appear here with their status and results.
            </p>
          )}
        </section>
        <section className="wi-card wi-section">
          <header className="wi-section-title">
            <h2>Document library</h2>
            <button
              className="wi-link"
              aria-label="Open Document Intelligence"
              onClick={() => onNavigate('documents')}
            >
              <ArrowUpRight size={17} />
            </button>
          </header>
          {documents.length ? (
            <div className="wi-list">
              {documents.slice(0, 4).map((d) => (
                <button
                  className="wi-item"
                  key={d.id}
                  onClick={() => onNavigate('documents', d.id)}
                >
                  <span className="wi-tile wi-tile-ai">
                    <FileSearch size={17} />
                  </span>
                  <span className="wi-grow">
                    <b>{d.name}</b>
                    <small>
                      {d.pageCount} {d.pageCount === 1 ? 'page' : 'pages'}{' '}
                      <time>{formatShortDate(d.createdAt)}</time>
                    </small>
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <p className="wi-empty">
              Imported documents will appear here for search and cited answers.
            </p>
          )}
        </section>
      </div>
      <section className="wi-card wi-section">
        <header className="wi-section-title">
          <h2>Analysis tools</h2>
        </header>
        <div className="wi-shortcuts">
          {modules.map(({ tab, label, icon: Icon }) => (
            <button key={tab} onClick={() => onNavigate(tab)}>
              <Icon size={15} />
              {label}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
