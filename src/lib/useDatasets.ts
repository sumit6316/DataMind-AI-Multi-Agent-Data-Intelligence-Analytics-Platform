import { useEffect, useState } from 'react';
import { apiFetch } from './api';
import { useWorkspace } from './workspace';
import type { DatasetItem } from '../types/datamind';

import '../components/views/data-workflows.css';
export function datasetCaption(dataset: DatasetItem) {
  const cached = dataset.profileIsCached ? ', cached profile' : '';
  const unavailable = dataset.cleanedUnavailable ? ', cleaned CSV unavailable' : '';
  return `${dataset.name} (${dataset.rowCount.toLocaleString()} rows, ID ${dataset.id.slice(-6)}${cached}${unavailable})`;
}

export function useDatasets(initialId?: string, detail = true) {
  const { datasetId, selectDataset, version, setVersion, refreshKey, refresh } =
    useWorkspace();
  const [datasets, setDatasets] = useState<DatasetItem[]>([]);
  const [catalogRevision, setCatalogRevision] = useState(-1);
  const [loaded, setLoaded] = useState<DatasetItem | null>(null);
  const [pending, setPending] = useState(true);
  const [detailPending, setDetailPending] = useState(false);
  const [datasetError, setDatasetError] = useState('');
  useEffect(() => {
    let current = true;
    setPending(true);
    setDatasetError('');
    apiFetch<{ datasets: DatasetItem[] }>('/datasets')
      .then((res) => {
        if (current) {
          setDatasets(res.datasets);
          setCatalogRevision(refreshKey);
        }
      })
      .catch((err) => {
        if (current) setDatasetError(err.message);
      })
      .finally(() => {
        if (current) setPending(false);
      });
    return () => {
      current = false;
    };
  }, [refreshKey]);
  const summary =
    datasets.find((d) => d.id === (datasetId || initialId)) ??
    (catalogRevision === refreshKey ? datasets[0] : undefined);
  const selectedId = summary?.id ?? '';
  useEffect(() => {
    if (
      !pending &&
      !datasetError &&
      catalogRevision === refreshKey &&
      datasetId !== selectedId
    ) {
      selectDataset(selectedId, 'original');
    }
  }, [
    pending,
    catalogRevision,
    refreshKey,
    datasetError,
    selectedId,
    datasetId,
    selectDataset,
  ]);
  useEffect(() => {
    if (!selectedId || !detail) return;
    let current = true;
    setDetailPending(true);
    setDatasetError('');
    apiFetch<{ dataset: DatasetItem }>(`/datasets/${selectedId}`)
      .then((res) => {
        if (current) setLoaded(res.dataset);
      })
      .catch((err) => {
        if (current) setDatasetError(err.message);
      })
      .finally(() => {
        if (current) setDetailPending(false);
      });
    return () => {
      current = false;
    };
  }, [selectedId, refreshKey, detail]);
  return {
    datasets,
    selectedId,
    selectDataset,
    version: summary?.hasCleaned ? version : ('original' as const),
    setVersion,
    loading: pending || (detail && !!selectedId && detailPending),
    refresh,
    datasetError,
    dataset: detail
      ? loaded?.id === selectedId
        ? loaded
        : null
      : (summary ?? null),
  };
}
