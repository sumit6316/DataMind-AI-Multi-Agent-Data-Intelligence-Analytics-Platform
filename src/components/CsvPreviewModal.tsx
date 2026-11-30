import React, { useEffect, useState } from 'react';
import { Columns, FileSpreadsheet, Table2, X } from 'lucide-react';
import { useWorkspace } from '../lib/workspace';
import { apiFetch } from '../lib/api';
import { Dialog } from './WorkspaceUI';
import { DatasetItem } from '../types/datamind';

export interface CsvPreviewModalProps {
  dataset?: DatasetItem | null;
  datasetId?: string | null;
  isOpen: boolean;
  onClose: () => void;
}

export function CsvPreviewModal({
  dataset: initialDataset,
  datasetId,
  isOpen,
  onClose,
}: CsvPreviewModalProps) {
  const [loadedDataset, setLoadedDataset] = useState<DatasetItem | null>(
    initialDataset ?? null
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'rows' | 'schema'>('rows');
  const { version, setVersion: setVersionTab } = useWorkspace();
  const versionTab = loadedDataset?.hasCleaned ? version : 'original';

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;

    if (initialDataset && initialDataset.originalPreview) {
      setLoadedDataset(initialDataset);
      setError(null);
      return;
    }

    const targetId = datasetId || initialDataset?.id;
    if (!targetId) return;

    let cancelled = false;
    setLoading(true);
    setError(null);
    apiFetch<{ dataset: DatasetItem }>(`/datasets/${targetId}`)
      .then((res) => {
        if (cancelled) return;
        setLoadedDataset(res.dataset);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Unable to load CSV preview.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, initialDataset, datasetId]);

  if (!isOpen) return null;

  const activeVersionRows =
    versionTab === 'cleaned' && loadedDataset?.cleanedPreview
      ? loadedDataset.cleanedPreview
      : loadedDataset?.originalPreview ?? [];
  const firstTenRows = activeVersionRows.slice(0, 10);

  const schemaProfile = loadedDataset?.qualityReport
    ? versionTab === 'cleaned'
      ? loadedDataset.qualityReport.afterProfile
      : loadedDataset.qualityReport.beforeProfile
    : loadedDataset?.profile;

  return (
    <Dialog label="CSV preview" onClose={onClose} className="w-full max-w-5xl">
      <div className="w-full max-h-[90dvh] flex flex-col bg-surface overflow-hidden">
        {/* Comic Header */}
        <div className="px-6 py-4 border-b-[3px] border-rule halftone-yellow flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl border-2 border-rule bg-surface shadow-sm flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5 text-ink" />
            </div>
            <div className="min-w-0">
              <h2
                id="csv-preview-modal-title"
                className="font-display text-lg lg:text-xl font-bold truncate text-ink"
              >
                {loadedDataset ? `CSV Preview: ${loadedDataset.name}` : 'CSV Preview'}
              </h2>
              {loadedDataset && (
                <p className="text-xs text-muted tabular-nums truncate">
                  {loadedDataset.originalFilename} ({(schemaProfile?.rowCount ?? loadedDataset.rowCount).toLocaleString()} rows × {loadedDataset.colCount} columns)
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close CSV preview"
            className="comic-btn bg-surface text-ink p-2 rounded-xl cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Sub-Toolbar: Rows vs Schema + Original/Cleaned Switch */}
        {loadedDataset && !loading && !error && (
          <div className="px-6 py-3 border-b-2 border-rule bg-inset flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-1.5 p-1 bg-surface border-2 border-rule rounded-xl">
              <button
                type="button"
                onClick={() => setViewMode('rows')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-display font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  viewMode === 'rows'
                    ? 'dm-gradient text-white border border-rule'
                    : 'text-muted hover:text-ink'
                }`}
              >
                <Table2 className="w-3.5 h-3.5" />
                First {firstTenRows.length} Rows
              </button>
              <button
                type="button"
                onClick={() => setViewMode('schema')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-display font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  viewMode === 'schema'
                    ? 'bg-action text-white border border-rule'
                    : 'text-muted hover:text-ink'
                }`}
              >
                <Columns className="w-3.5 h-3.5" />
                Schema ({loadedDataset.columns.length} Columns)
              </button>
            </div>

            {loadedDataset.cleanedPreview && (
              <div className="flex items-center gap-1.5 p-1 bg-surface border-2 border-rule rounded-xl">
                <button
                  type="button"
                  onClick={() => setVersionTab('original')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                    versionTab === 'original'
                      ? 'bg-code text-white'
                      : 'text-muted'
                  }`}
                >
                  Original CSV
                </button>
                <button
                  type="button"
                  onClick={() => setVersionTab('cleaned')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                    versionTab === 'cleaned'
                      ? 'bg-action text-white'
                      : 'text-muted'
                  }`}
                >
                  Cleaned CSV
                </button>
              </div>
            )}
          </div>
        )}

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto flex-1">
          {loading ? (
            <div className="h-56 rounded-xl border-2 border-rule bg-surface animate-pulse flex items-center justify-center text-xs font-mono text-muted">
              Loading CSV rows and schema profile...
            </div>
          ) : error ? (
            <div className="p-4 rounded-xl border-2 border-danger bg-danger-tint text-sm font-medium text-danger">
              {error}
            </div>
          ) : !loadedDataset ? (
            <p className="text-sm text-muted">No dataset selected.</p>
          ) : viewMode === 'rows' ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs text-muted font-mono tabular-nums">
                <span>
                  Showing first {firstTenRows.length} of{' '}
                  {(schemaProfile?.rowCount ?? loadedDataset.rowCount).toLocaleString()} total rows
                </span>
                <span>{loadedDataset.columns.length} columns</span>
              </div>

              <div className="overflow-x-auto rounded-xl border border-rule shadow-sm bg-surface">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b-2 border-rule dm-gradient-soft">
                      <th className="py-2.5 px-3 font-mono font-bold text-ink border-r border-rule w-12">
                        #
                      </th>
                      {loadedDataset.columns.map((col) => (
                        <th
                          key={col}
                          className="py-2.5 px-3 font-display font-extrabold text-ink whitespace-nowrap border-r last:border-r-0 border-rule"
                        >
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rule">
                    {firstTenRows.map((row, rowIdx) => (
                      <tr key={rowIdx} className="hover:bg-inset">
                        <td className="py-2 px-3 font-mono text-muted tabular-nums border-r border-rule">
                          {rowIdx + 1}
                        </td>
                        {loadedDataset.columns.map((col) => {
                          const val = row[col];
                          const isMissing = val === undefined || val === null || val === '';
                          return (
                            <td
                              key={col}
                              className={`py-2 px-3 whitespace-nowrap max-w-[220px] truncate border-r last:border-r-0 border-rule font-mono ${
                                isMissing ? 'text-danger italic' : 'text-ink'
                              }`}
                            >
                              {isMissing ? 'empty' : String(val)}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {schemaProfile && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3 rounded-xl border-2 border-rule bg-surface">
                    <p className="text-[11px] font-mono text-muted">Total Rows</p>
                    <p className="font-display font-extrabold text-lg tabular-nums">
                      {schemaProfile.rowCount.toLocaleString()}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl border-2 border-rule bg-surface">
                    <p className="text-[11px] font-mono text-muted">Columns</p>
                    <p className="font-display font-extrabold text-lg tabular-nums">
                      {schemaProfile.colCount}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl border-2 border-rule bg-surface">
                    <p className="text-[11px] font-mono text-muted">Missing Cells</p>
                    <p className="font-display font-extrabold text-lg tabular-nums text-danger">
                      {schemaProfile.totalMissingCells.toLocaleString()}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl border-2 border-rule bg-surface">
                    <p className="text-[11px] font-mono text-muted">Duplicate Rows</p>
                    <p className="font-display font-extrabold text-lg tabular-nums text-ai-ink">
                      {schemaProfile.duplicateRowCount.toLocaleString()}
                    </p>
                  </div>
                </div>
              )}

              <div className="overflow-x-auto rounded-xl border border-rule shadow-sm bg-surface">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b-2 border-rule bg-selected">
                      <th className="py-2.5 px-3 font-display font-extrabold">Column Name</th>
                      <th className="py-2.5 px-3 font-display font-extrabold">Inferred Type</th>
                      <th className="py-2.5 px-3 font-display font-extrabold text-right">
                        Non-Null
                      </th>
                      <th className="py-2.5 px-3 font-display font-extrabold text-right">
                        Missing
                      </th>
                      <th className="py-2.5 px-3 font-display font-extrabold text-right">
                        Unique
                      </th>
                      <th className="py-2.5 px-3 font-display font-extrabold">Sample Values</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rule">
                    {(schemaProfile?.columns ?? loadedDataset.profile.columns).map((col) => (
                      <tr key={col.name} className="hover:bg-inset">
                        <td className="py-2.5 px-3 font-mono font-bold text-ink">
                          {col.name}
                        </td>
                        <td className="py-2.5 px-3 font-mono font-semibold text-teal-ink">
                          {col.inferredType}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-right">
                          {col.nonNullCount.toLocaleString()}
                        </td>
                        <td
                          className={`py-2.5 px-3 font-mono tabular-nums text-right ${
                            col.missingCount > 0 ? 'text-danger font-bold' : 'text-muted'
                          }`}
                        >
                          {col.missingCount} ({col.missingPct}%)
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-right">
                          {col.uniqueCount.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-muted max-w-xs truncate">
                          {col.sampleValues.length > 0 ? col.sampleValues.join(', ') : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t-[2.5px] border-rule bg-inset flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="comic-btn dm-gradient text-white font-display font-bold text-xs px-5 py-2 rounded-xl cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </Dialog>
  );
}
