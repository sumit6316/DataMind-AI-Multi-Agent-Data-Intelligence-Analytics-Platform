import React, { useEffect, useState } from 'react';
import { Table2, TableProperties, Upload } from 'lucide-react';
import { datasetCaption, useDatasets } from '../../lib/useDatasets';
import { apiFetch } from '../../lib/api';
import { DatasetItem } from '../../types/datamind';
import { DatasetProfiler } from '../DatasetProfiler';
import { CsvPreviewModal } from '../CsvPreviewModal';
import { useToast } from '../ToastProvider';

export function DatasetProfilerView({
  initialDatasetId,
}: {
  initialDatasetId?: string;
}) {
  const { toast } = useToast();
  const {datasets, selectedId, selectDataset, dataset: activeDataset, refresh, loading, datasetError} = useDatasets(initialDatasetId);
  const [uploading, setUploading] = useState(false);
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleUploadCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await apiFetch<{ dataset: DatasetItem }>('/datasets/upload', {
        method: 'POST',
        body: form,
      });
      toast.success(
        'Dataset Profiled',
        `Computed column statistics for "${res.dataset.name}".`
      );
      selectDataset(res.dataset.id, 'original'); refresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'CSV upload failed';
      setError(msg);
      toast.error('Upload Failed', msg);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-6 data-workflow">
      {/* Top Dataset Selector & Upload Bar */}
      <div className="comic-panel rounded-2xl p-5 bg-surface flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="comic-btn dm-gradient text-white font-display font-bold text-xs px-4 py-2.5 rounded-xl inline-flex items-center gap-2 cursor-pointer whitespace-nowrap">
            <Upload className="w-4 h-4" />
            {uploading ? 'Profiling CSV...' : 'Upload CSV to Profile'}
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
              aria-label="Select dataset to profile"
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
          <button
            type="button"
            onClick={() => setPreviewModalOpen(true)}
            className="comic-btn bg-surface text-ink font-display font-bold text-xs px-4 py-2.5 rounded-xl inline-flex items-center gap-2 cursor-pointer whitespace-nowrap self-start lg:self-auto"
          >
            <Table2 className="w-4 h-4" />
            Preview CSV
          </button>
        )}
      </div>

      {(error || datasetError) && (
        <div className="p-4 rounded-xl border-2 border-danger bg-danger-tint text-sm font-medium text-danger">
          {error || datasetError}
        </div>
      )}

      {loading ? (
        <div className="comic-panel rounded-2xl p-8 bg-surface animate-pulse h-64" />
      ) : !activeDataset ? (
        <div className="comic-panel rounded-2xl p-10 bg-surface text-center">
          <TableProperties className="w-10 h-10 mx-auto text-ink mb-3" />
          <h2 className="font-display text-xl font-extrabold mb-2">
            No Dataset Selected
          </h2>
          <p className="text-sm text-muted max-w-md mx-auto">
            Upload a CSV dataset above to inspect column-level mean, median, null
            counts, skewness, and distribution histograms.
          </p>
        </div>
      ) : (
        <DatasetProfiler dataset={activeDataset} />
      )}

      <CsvPreviewModal
        dataset={activeDataset}
        isOpen={previewModalOpen}
        onClose={() => setPreviewModalOpen(false)}
      />
    </div>
  );
}
