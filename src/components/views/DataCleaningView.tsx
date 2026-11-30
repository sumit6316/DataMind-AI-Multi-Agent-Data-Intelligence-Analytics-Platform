import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Sparkles,
  Table2,
  TableProperties,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import { apiFetch, downloadAuthorizedFile } from '../../lib/api';
import { datasetCaption, useDatasets } from '../../lib/useDatasets';
import { takeCleaningDraft } from '../../lib/toolDrafts';
import { CleaningOptions, DatasetItem, QualityReport } from '../../types/datamind';
import { useToast } from '../ToastProvider';
import { TaskProgress } from '../TaskProgress';
import { CsvPreviewModal } from '../CsvPreviewModal';
import { DatasetProfiler } from '../DatasetProfiler';

function ChangeSamples({report}:{report:QualityReport}) {
  if (!report.changes?.length) return null;
  return <details className="text-xs"><summary className="cursor-pointer font-semibold">Changed records · first {report.changes.length}</summary>
    <ol className="mt-2 space-y-1 max-h-40 overflow-auto">
      {report.changes.map((c,i) => <li key={i}>Row {c.row}{c.removed ? ' · removed' : ` · ${c.column}: ${JSON.stringify(c.before)} → ${JSON.stringify(c.after)}`}</li>)}
    </ol></details>;
}

export function DataCleaningView({
  initialDatasetId,
}: {
  initialDatasetId?: string;
}) {
  const { toast } = useToast();
  const { datasets, dataset: activeDataset, selectedId, selectDataset, version: previewTab, setVersion: setPreviewTab, refresh, loading: loadingList, datasetError } = useDatasets(initialDatasetId);
  const [impact, setImpact] = useState<{ key:string; report:QualityReport } | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [recommending, setRecommending] = useState(false);
  const [downloadingVersion, setDownloadingVersion] = useState<
    'cleaned' | 'original' | null
  >(null);
  const [taskProgress, setTaskProgress] = useState<{
    label: string;
    detail: string;
    value?: number;
    status: 'running' | 'completed' | 'error';
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [workspaceTab, setWorkspaceTab] = useState<'cleaning' | 'profiler'>('cleaning');
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [aiAdvice, setAiAdvice] = useState<{
    summary: string;
    columnNotes: Array<{ column: string; advice: string }>;
  } | null>(null);

  const [options, setOptions] = useState<CleaningOptions>({
    missingStrategy: 'fill_median',
    columnStrategies: {},
    customConstant: '',
    removeDuplicates: true,
    trimWhitespace: true,
    standardizeTypes: true,
    outlierStrategy: 'none',
  });

  useEffect(() => {
    setAiAdvice(null); setImpact(null); setError(null); setSuccessMsg(null);
    const draft = takeCleaningDraft(selectedId);
    setOptions(prev => ({...prev, columnStrategies: {}, ...draft}));
  }, [selectedId]);

  const requestKey = JSON.stringify([selectedId, options]);
  const reviewed = impact?.key === requestKey ? impact.report : null;
  const previewImpact = async () => {
    if (!activeDataset) return;
    setPreviewing(true); setError(null);
    try {
      const report = await apiFetch<QualityReport>(`/datasets/${activeDataset.id}/clean-preview`, {method:'POST', body:JSON.stringify(options)});
      setImpact({key:requestKey, report});
    } catch (err) { setError(err instanceof Error ? err.message : 'Preview failed. Check the rules and try again.'); }
    finally { setPreviewing(false); }
  };

  const handleUploadCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setSuccessMsg(null);
    setUploading(true);
    setTaskProgress({
      label: `Uploading & profiling ${file.name}`,
      detail: 'Parsing CSV columns and scanning for missing values & duplicates...',
      status: 'running',
    });

    try {
      const form = new FormData();
      form.append('file', file);
      const res = await apiFetch<{ dataset: DatasetItem }>('/datasets/upload', {
        method: 'POST',
        body: form,
      });
      setTaskProgress({
        label: `Profiled ${res.dataset.name}`,
        detail: `${res.dataset.rowCount} rows × ${res.dataset.colCount} columns ready`,
        value: 100,
        status: 'completed',
      });
      const msg = `Uploaded "${res.dataset.name}" (${res.dataset.rowCount} rows).`;
      setSuccessMsg(msg);
      toast.success('CSV Uploaded', msg);
      selectDataset(res.dataset.id, 'original'); refresh();
      setTimeout(() => setTaskProgress(null), 1600);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'CSV upload failed';
      setTaskProgress({
        label: 'CSV upload failed',
        detail: msg,
        value: 100,
        status: 'error',
      });
      setError(msg);
      toast.error('CSV Upload Failed', msg);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleAskAiStrategy = async () => {
    if (!activeDataset) return;
    setError(null);
    setRecommending(true);
    try {
      const res = await apiFetch<{
        summary: string;
        recommendedOptions: CleaningOptions;
        columnNotes: Array<{ column: string; advice: string }>;
      }>(`/datasets/${activeDataset.id}/recommend`, { method: 'POST' });
      setOptions((prev) => ({
        ...prev,
        ...res.recommendedOptions,
      }));
      setAiAdvice({ summary: res.summary, columnNotes: res.columnNotes });
      setSuccessMsg('Recommended rules are ready to preview.');
      toast.success('Strategy ready', 'Review the suggested cleaning rules.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not fetch AI recommendation';
      setError(msg);
      toast.error('AI Recommendation Failed', msg);
    } finally {
      setRecommending(false);
    }
  };

  const handleRunClean = async () => {
    if (!activeDataset || !reviewed) return;
    setError(null);
    setSuccessMsg(null);
    setCleaning(true);
    setTaskProgress({
      label: `Cleaning "${activeDataset.name}"`,
      detail: 'Applying missing-value imputation, deduplication & type checks...',
      status: 'running',
    });

    try {
      await apiFetch(`/datasets/${activeDataset.id}/clean`, {
        method: 'POST',
        body: JSON.stringify(options),
      });
      setTaskProgress({
        label: `Cleaned "${activeDataset.name}"`,
        detail: 'Before/after quality report generated',
        value: 100,
        status: 'completed',
      });
      selectDataset(activeDataset.id, 'cleaned'); refresh(); setImpact(null);
      setSuccessMsg('Data cleaning complete! Inspect the before/after report below.');
      toast.success('Dataset Cleaned', `Cleaned "${activeDataset.name}" successfully.`);
      setTimeout(() => setTaskProgress(null), 1600);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Cleaning execution failed';
      setTaskProgress({
        label: 'Data cleaning failed',
        detail: msg,
        value: 100,
        status: 'error',
      });
      setError(msg);
      toast.error('Cleaning Failed', msg);
    } finally {
      setCleaning(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Delete this dataset and its cleaned CSV? This cannot be undone.')) return;
    setError(null);
    try {
      await apiFetch(`/datasets/${id}`, { method: 'DELETE' });
      selectDataset(datasets.find(d => d.id !== id)?.id ?? '', 'original');
      toast.info('Dataset Deleted', 'Removed dataset from workspace.');
      refresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not delete dataset';
      setError(msg);
      toast.error('Delete Failed', msg);
    }
  };

  const handleDownload = async (version: 'cleaned' | 'original') => {
    if (!activeDataset || downloadingVersion) return;
    setDownloadingVersion(version);
    try {
      const baseName = activeDataset.originalFilename.toLowerCase().endsWith('.csv')
        ? activeDataset.originalFilename
        : `${activeDataset.originalFilename}.csv`;
      const name = version === 'cleaned' ? `cleaned_${baseName}` : baseName;
      await downloadAuthorizedFile(
        `/datasets/${activeDataset.id}/download?version=${version}`,
        name
      );
      toast.success('CSV Exported', `Downloaded ${name}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Download failed';
      setError(msg);
      toast.error('Download Failed', msg);
    } finally {
      setDownloadingVersion(null);
    }
  };

  const profile = activeDataset?.profile;
  const qReport = activeDataset?.qualityReport;
  const displayProfile = qReport ? qReport.afterProfile : profile;
  const previewRows =
    previewTab === 'cleaned' && activeDataset?.cleanedPreview
      ? activeDataset.cleanedPreview
      : activeDataset?.originalPreview ?? [];

  return (
    <div className="space-y-6 data-workflow">
      {/* Top Bar: Upload + Dataset Selector */}
      <div className="comic-panel rounded-2xl p-5 bg-surface flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="comic-btn dm-gradient text-white font-display font-bold text-xs px-4 py-2.5 rounded-xl inline-flex items-center gap-2 cursor-pointer whitespace-nowrap">
            <Upload className="w-4 h-4" />
            {uploading ? 'Uploading CSV...' : 'Upload CSV Dataset'}
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={handleUploadCsv}
              disabled={uploading}
              className="hidden"
            />
          </label>

          {datasets.length > 0 && (
            <select
              value={selectedId}
              onChange={(e) => {
                selectDataset(e.target.value, 'original');
              }}
              aria-label="Select dataset"
              className="px-3.5 py-2.5 rounded-xl border-2 border-rule bg-surface text-sm font-semibold focus:outline-none"
            >
              {datasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {datasetCaption(d)}
                </option>
              ))}
            </select>
          )}
        </div>

        {activeDataset && (
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setPreviewModalOpen(true)}
              className="comic-btn bg-surface text-ink font-display font-bold text-xs px-4 py-2.5 rounded-xl inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <Table2 className="w-4 h-4" />
              Preview CSV
            </button>
            {activeDataset.hasCleaned && (
              <button
                type="button"
                disabled={downloadingVersion !== null}
                onClick={() => handleDownload('cleaned')}
                className="comic-btn bg-action text-white font-display font-bold text-xs px-4 py-2.5 rounded-xl inline-flex items-center gap-2 cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                <Download className="w-4 h-4" />
                {downloadingVersion === 'cleaned'
                  ? 'Exporting CSV...'
                  : 'Download Cleaned CSV'}
              </button>
            )}
            <button
              type="button"
              onClick={() => handleDelete(activeDataset.id)}
              title="Delete dataset"
              className="comic-btn bg-surface text-danger font-bold text-xs px-3 py-2.5 rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
              Delete
            </button>
          </div>
        )}
      </div>

      {taskProgress && (
        <TaskProgress
          label={taskProgress.label}
          detail={taskProgress.detail}
          progress={taskProgress.value}
          status={taskProgress.status}
          variant="yellow"
        />
      )}

      {(error || datasetError) && (
        <div className="p-4 rounded-xl border-2 border-danger bg-danger-tint text-sm font-medium text-danger">
          {error || datasetError}
        </div>
      )}

      {successMsg && (
        <div className="p-4 rounded-xl border-2 border-rule bg-selected text-sm font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-teal-ink shrink-0" />
          {successMsg}
        </div>
      )}

      {loadingList ? (
        <div className="comic-panel rounded-2xl p-8 bg-surface motion-safe:animate-pulse h-48" />
      ) : !activeDataset || !profile || !displayProfile ? (
        <div className="comic-panel rounded-2xl p-10 bg-surface text-center">
          <Wand2 className="w-10 h-10 mx-auto text-ink mb-3" />
          <h2 className="font-display text-xl font-extrabold mb-2">
            No CSV Dataset Selected
          </h2>
          <p className="text-sm text-muted max-w-md mx-auto">
            Upload a CSV file above to automatically profile columns, detect missing
            values, duplicates, and outliers, and apply transparent cleaning rules.
          </p>
        </div>
      ) : (
        <>
          {/* Cleaning Pipeline vs Dataset Profiler Tab Switch */}
          <div className="flex items-center gap-1.5 p-1 bg-inset border-2 border-rule rounded-xl w-fit">
            <button
              type="button"
              onClick={() => setWorkspaceTab('cleaning')}
              className={`px-4 py-2 rounded-lg text-xs font-display font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                workspaceTab === 'cleaning'
                  ? 'bg-code text-white'
                  : 'text-muted hover:text-ink'
              }`}
            >
              <Wand2 className="w-3.5 h-3.5" />
              Cleaning & Audit
            </button>
            <button
              type="button"
              onClick={() => setWorkspaceTab('profiler')}
              className={`px-4 py-2 rounded-lg text-xs font-display font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                workspaceTab === 'profiler'
                  ? 'bg-code text-white'
                  : 'text-muted hover:text-ink'
              }`}
            >
              <TableProperties className="w-3.5 h-3.5" />
              Dataset Profiler
            </button>
          </div>

          {workspaceTab === 'profiler' ? (
            <DatasetProfiler dataset={activeDataset} />
          ) : (
            <>
              {/* Before & After Quality Summary */}
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="comic-panel-sm rounded-xl p-4 bg-surface">
              <p className="text-xs text-muted">Quality Score</p>
              <p className="font-display text-2xl font-extrabold tabular-nums mt-1">
                {qReport ? (
                  <>
                    <span className="text-muted line-through text-lg mr-2">
                      {qReport.beforeProfile.qualityScore}%
                    </span>
                    <span className="text-teal-ink">
                      {qReport.afterProfile.qualityScore}%
                    </span>
                  </>
                ) : (
                  `${profile.qualityScore}%`
                )}
              </p>
            </div>

            <div className="comic-panel-sm rounded-xl p-4 bg-surface">
              <p className="text-xs text-muted">Rows</p>
              <p className="font-display text-2xl font-extrabold tabular-nums mt-1">
                {qReport ? (
                  <>
                    <span className="text-muted text-base mr-1.5">
                      {qReport.beforeProfile.rowCount} →
                    </span>
                    {qReport.afterProfile.rowCount}
                  </>
                ) : (
                  profile.rowCount
                )}
              </p>
            </div>

            <div className="comic-panel-sm rounded-xl p-4 bg-surface">
              <p className="text-xs text-muted">Missing Cells</p>
              <p className="font-display text-2xl font-extrabold tabular-nums mt-1">
                {qReport ? (
                  <>
                    <span className="text-muted text-base mr-1.5">
                      {qReport.beforeProfile.totalMissingCells} →
                    </span>
                    {qReport.afterProfile.totalMissingCells}
                  </>
                ) : (
                  profile.totalMissingCells
                )}
              </p>
            </div>

            <div className="comic-panel-sm rounded-xl p-4 bg-surface">
              <p className="text-xs text-muted">Duplicate Rows</p>
              <p className="font-display text-2xl font-extrabold tabular-nums mt-1">
                {qReport ? (
                  <>
                    <span className="text-muted text-base mr-1.5">
                      {qReport.beforeProfile.duplicateRowCount} →
                    </span>
                    {qReport.afterProfile.duplicateRowCount}
                  </>
                ) : (
                  profile.duplicateRowCount
                )}
              </p>
            </div>

            <div className="comic-panel-sm rounded-xl p-4 bg-surface">
              <p className="text-xs text-muted">Completeness</p>
              <p className="font-display text-2xl font-extrabold tabular-nums mt-1">
                {displayProfile.completenessPct}%
              </p>
            </div>
          </div>

          <p className="text-xs text-muted">Structural score = percent of cells present minus 25 × the fraction of duplicate rows. Statistical outliers are review flags. This score does not measure semantic accuracy.</p>
          {/* Strategy Controls + Detected Issues */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6 comic-panel rounded-2xl p-6 bg-surface space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-display text-lg font-extrabold">
                  Cleaning rules
                </h2>
                <button
                  type="button"
                  disabled={recommending}
                  onClick={handleAskAiStrategy}
                  className="comic-btn dm-gradient text-white font-display font-bold text-xs px-3.5 py-2 rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {recommending ? 'Analyzing...' : 'Suggest a strategy'}
                </button>
              </div>

              {aiAdvice && (
                <div className="p-4 rounded-xl border-2 border-rule bg-selected text-xs space-y-2">
                  <p className="font-bold text-ink">Cleaning recommendation</p>
                  <p className="text-muted">{aiAdvice.summary}</p>
                  {aiAdvice.columnNotes.length > 0 && (
                    <ul className="list-disc pl-4 space-y-1 text-muted">
                      {aiAdvice.columnNotes.slice(0, 4).map((n) => (
                        <li key={n.column}>
                          <strong>{n.column}:</strong> {n.advice}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold mb-1.5">
                    Missing Value Strategy
                  </label>
                  <select
                    value={options.missingStrategy}
                    onChange={(e) =>
                      setOptions({
                        ...options,
                        missingStrategy: e.target.value as CleaningOptions['missingStrategy'],
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg border-2 border-rule bg-surface text-sm"
                  >
                    <option value="fill_median">Median (numeric columns)</option>
                    <option value="fill_mean">Mean (numeric columns)</option>
                    <option value="fill_mode">Fill all with Mode (Most frequent)</option>
                    <option value="fill_constant">Fill with Custom Constant</option>
                    <option value="drop_rows">Drop Rows with Missing Values</option>
                    <option value="none">Leave Missing Values Unchanged</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold mb-1.5">
                    Outlier Handling (1.5×IQR)
                  </label>
                  <select
                    value={options.outlierStrategy}
                    onChange={(e) =>
                      setOptions({
                        ...options,
                        outlierStrategy: e.target.value as CleaningOptions['outlierStrategy'],
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg border-2 border-rule bg-surface text-sm"
                  >
                    <option value="none">Preserve Outliers (No Modification)</option>
                    <option value="cap_iqr">Cap Outliers to 1.5×IQR Fences</option>
                    <option value="remove_iqr">Remove Rows Containing Outliers</option>
                  </select>
                </div>
              </div>

              {(options.missingStrategy === 'fill_constant' || Object.values(options.columnStrategies ?? {}).includes('fill_constant')) && (
                <div>
                  <label className="block text-xs font-bold mb-1.5">
                    Custom Constant Replacement
                  </label>
                  <input
                    type="text"
                    value={options.customConstant || ''}
                    onChange={(e) =>
                      setOptions({ ...options, customConstant: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-lg border-2 border-rule bg-surface text-sm"
                  />
                </div>
              )}

              <div className="space-y-2.5 pt-1">
                <label className="flex items-center gap-2.5 text-sm font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={options.removeDuplicates}
                    onChange={(e) =>
                      setOptions({ ...options, removeDuplicates: e.target.checked })
                    }
                    className="w-4 h-4 accent-action"
                  />
                  Remove exact duplicate rows
                </label>
                <label className="flex items-center gap-2.5 text-sm font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={options.trimWhitespace}
                    onChange={(e) =>
                      setOptions({ ...options, trimWhitespace: e.target.checked })
                    }
                    className="w-4 h-4 accent-action"
                  />
                  Trim leading & trailing whitespace
                </label>
                <label className="flex items-center gap-2.5 text-sm font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={options.standardizeTypes}
                    onChange={(e) =>
                      setOptions({ ...options, standardizeTypes: e.target.checked })
                    }
                    className="w-4 h-4 accent-action"
                  />
                  Standardize numbers ($/commas), ISO dates, and booleans
                </label>
              </div>

              <p className="text-xs text-muted">Rules run on the original CSV. Mean and median need numeric observations. Empty columns stay empty unless you enter a constant or remove rows.</p>
              {reviewed && <div role="status" className="rounded-xl bg-inset p-4 space-y-2 text-sm">
                <strong>Review before applying</strong>
                <p>{reviewed.removedRowCount} rows will be removed and {reviewed.changedCellCount} displayed values will change in surviving rows. {activeDataset.hasCleaned ? 'This replaces your current cleaned version.' : 'The original file stays available.'}</p>
                <ChangeSamples report={reviewed} />
              </div>}
              <button
                type="button"
                disabled={cleaning || previewing}
                onClick={reviewed ? handleRunClean : previewImpact}
                className="w-full comic-btn bg-action text-white font-display font-bold text-sm py-3 rounded-xl flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <Wand2 className="w-4 h-4" />
                {cleaning ? 'Applying rules…' : previewing ? 'Calculating impact…' : reviewed ? 'Confirm & save cleaned CSV' : 'Preview cleaning impact'}
              </button>
            </div>

            {/* Detected Issues & Applied Operations */}
            <div className="lg:col-span-6 comic-panel rounded-2xl p-6 bg-surface space-y-5">
              <h2 className="font-display text-lg font-extrabold">
                Audit & changes
              </h2>

              {qReport && <ChangeSamples report={qReport} />}
              {qReport && qReport.operationsApplied.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-mono font-bold text-teal-ink">
                    Operations Applied in Latest Run
                  </p>
                  <div className="divide-y divide-rule border-2 border-rule rounded-xl bg-surface">
                    {qReport.operationsApplied.map((op, i) => (
                      <div key={i} className="p-3 flex items-start justify-between gap-3">
                        <div>
                          <p className="text-xs font-bold">{op.operation}</p>
                          <p className="text-xs text-muted">{op.detail}</p>
                        </div>
                        <span className="font-mono text-xs font-bold text-teal-ink shrink-0 tabular-nums">
                          {op.affectedCount} affected
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <p className="text-xs font-mono font-bold text-muted mb-2">
                  Original Dataset Audit ({profile.issues.length} finding(s))
                </p>
                {profile.issues.length === 0 ? (
                  <p className="text-sm text-teal-ink font-medium">
                    No structural issues detected in this dataset.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                    {profile.issues.map((iss, idx) => (
                      <div
                        key={idx}
                        className="p-3 rounded-xl border border-rule bg-surface text-xs flex items-start gap-2.5"
                      >
                        <AlertTriangle
                          className={`w-4 h-4 shrink-0 mt-0.5 ${
                            iss.severity === 'high'
                              ? 'text-danger'
                              : iss.severity === 'medium'
                              ? 'text-ai-ink'
                              : 'text-teal-ink'
                          }`}
                        />
                        <div>
                          <p className="font-bold">
                            {iss.column} · {iss.severity}
                          </p>
                          <p className="text-muted">{iss.issue}</p>
                          <p className="text-teal-ink mt-0.5">{iss.recommendation}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Column Profiling Table (with Per-Column Missing Strategy Override) */}
          <div className="comic-panel rounded-2xl p-6 bg-surface">
            <h2 className="font-display text-lg font-extrabold mb-4">
              Column rules
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b-2 border-rule text-muted font-mono">
                    <th className="py-2.5 pr-4">Column</th>
                    <th className="py-2.5 pr-4">Type</th>
                    <th className="py-2.5 pr-4 text-right">Missing</th>
                    <th className="py-2.5 pr-4 text-right">Unique</th>
                    <th className="py-2.5 pr-4 text-right">Outliers</th>
                    <th className="py-2.5 pr-4">Stats / Samples</th>
                    <th className="py-2.5">Missing Override</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-rule">
                  {profile.columns.map((col) => (
                    <tr key={col.name} className="hover-dm-soft">
                      <td className="py-2.5 pr-4 font-bold">{col.name}</td>
                      <td className="py-2.5 pr-4 font-mono text-teal-ink">
                        {col.inferredType}
                      </td>
                      <td className="py-2.5 pr-4 text-right font-mono tabular-nums">
                        {col.missingCount} ({col.missingPct}%)
                      </td>
                      <td className="py-2.5 pr-4 text-right font-mono tabular-nums">
                        {col.uniqueCount}
                      </td>
                      <td className="py-2.5 pr-4 text-right font-mono tabular-nums">
                        {col.outlierCount}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-[11px] text-muted">
                        {col.mean !== undefined
                          ? `min ${col.min}, median ${col.median}, max ${col.max}`
                          : col.sampleValues.slice(0, 2).join(', ')}
                      </td>
                      <td className="py-2.5">
                        <select
                          value={options.columnStrategies?.[col.name] || ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            setOptions((prev) => {
                              const next = { ...(prev.columnStrategies || {}) };
                              if (!val) delete next[col.name];
                              else next[col.name] = val as CleaningOptions['missingStrategy'];
                              return { ...prev, columnStrategies: next };
                            });
                          }}
                          className="px-2 py-1 rounded border border-rule bg-surface text-[11px]"
                        >
                          <option value="">Use Global ({options.missingStrategy})</option>
                          {(col.inferredType === 'number' || col.inferredType === 'integer') && (
                            <>
                              <option value="fill_median">Fill Median</option>
                              <option value="fill_mean">Fill Mean</option>
                            </>
                          )}
                          <option value="fill_mode">Fill Mode</option>
                          <option value="fill_constant">Fill Constant</option>
                          <option value="drop_rows">Drop Rows</option>
                          <option value="none">Ignore</option>
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Original vs Cleaned Data Preview */}
          <div className="comic-panel rounded-2xl p-6 bg-surface">
            <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
              <h2 className="font-display text-lg font-extrabold">
                Dataset Preview (First 50 Rows)
              </h2>
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1 p-1 bg-inset border-2 border-rule rounded-xl">
                  <button
                    type="button"
                    onClick={() => setPreviewTab('original')}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                      previewTab === 'original'
                        ? 'dm-gradient text-white'
                        : 'text-muted'
                    }`}
                  >
                    Original CSV
                  </button>
                  <button
                    type="button"
                    disabled={!activeDataset.cleanedPreview}
                    onClick={() => setPreviewTab('cleaned')}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer disabled:opacity-40 ${
                      previewTab === 'cleaned'
                        ? 'bg-action text-white'
                        : 'text-muted'
                    }`}
                  >
                    Cleaned CSV
                  </button>
                </div>

                <button
                  type="button"
                  disabled={downloadingVersion !== null}
                  onClick={() =>
                    handleDownload(
                      previewTab === 'cleaned' && activeDataset.hasCleaned
                        ? 'cleaned'
                        : 'original'
                    )
                  }
                  className="comic-btn bg-surface text-ink font-display font-bold text-xs px-3.5 py-2 rounded-xl inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60"
                >
                  <Download className="w-3.5 h-3.5" />
                  {previewTab === 'cleaned' && activeDataset.hasCleaned
                    ? 'Export Cleaned CSV'
                    : 'Export Original CSV'}
                </button>
              </div>
            </div>

            <div className="overflow-x-auto max-h-96 border border-rule rounded-xl bg-surface">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-inset border-b-2 border-rule">
                  <tr>
                    {activeDataset.columns.map((col) => (
                      <th key={col} className="py-2.5 px-3 font-mono font-bold whitespace-nowrap">
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-rule font-mono">
                  {previewRows.map((row, rIdx) => (
                    <tr key={rIdx} className="hover-dm-soft">
                      {activeDataset.columns.map((col) => {
                        const val = row[col] ?? '';
                        const isEmpty = val.trim() === '';
                        return (
                          <td
                            key={col}
                            className={`py-2 px-3 whitespace-nowrap tabular-nums ${
                              isEmpty ? 'bg-danger-tint text-danger italic' : ''
                            }`}
                          >
                            {isEmpty ? 'null' : val}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
            </>
          )}
        </>
      )}

      <CsvPreviewModal
        dataset={activeDataset}
        isOpen={previewModalOpen}
        onClose={() => setPreviewModalOpen(false)}
      />
    </div>
  );
}
