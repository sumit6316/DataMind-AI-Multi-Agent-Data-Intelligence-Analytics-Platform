import React, { useEffect, useRef, useState } from 'react';
import Papa from 'papaparse';
import { BarChart3, Download, Sparkles, Upload } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useDatasets, datasetCaption } from '../../lib/useDatasets';
import { takeChartDraft } from '../../lib/toolDrafts';
import type {
  ChartConfig,
  ChartOutput,
  ChartType,
  DatasetItem,
  DatasetProfile,
} from '../../types/datamind';
import { ChartRenderer } from '../ChartRenderer';
import { CsvPreviewModal } from '../CsvPreviewModal';
import './data-workflows.css';

const kinds: ChartType[] = ['bar', 'line', 'pie', 'scatter', 'histogram', 'boxplot'];
const aggregates = ['bar', 'line', 'pie'];
function initialConfig(profile: DatasetProfile): ChartConfig {
  const x =
    (
      profile.columns.find((c) => ['string', 'date', 'boolean'].includes(c.inferredType)) ??
      profile.columns[0]
    )?.name || '';
  return {
    chartType: 'bar',
    xAxis: x,
    yAxis: x,
    aggregation: 'count',
    sortBy: 'value_desc',
    bins: 8,
  };
}
function download(data: string, type: string, filename: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function VisualizationView({ initialDatasetId }: { initialDatasetId?: string }) {
  const {
    datasets,
    dataset,
    selectedId,
    selectDataset,
    version,
    setVersion,
    refresh,
    loading,
    datasetError,
  } = useDatasets(initialDatasetId, false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [preview, setPreview] = useState(false);
  async function upload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await apiFetch<{ dataset: DatasetItem }>('/datasets/upload', {
        method: 'POST',
        body: form,
      });
      selectDataset(res.dataset.id, 'original');
      refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="data-workflow space-y-5">
      <section className="analysis-toolbar">
        <label className="field">
          Dataset
          <select
            aria-label="Chart dataset"
            value={selectedId}
            onChange={(e) => selectDataset(e.target.value)}
          >
            {datasets.map((d) => (
              <option key={d.id} value={d.id}>
                {datasetCaption(d)}
              </option>
            ))}
          </select>
        </label>
        {dataset && (
          <label className="field">
            Version
            <select
              aria-label="Version"
              value={version}
              onChange={(e) => setVersion(e.target.value as typeof version)}
            >
              <option value="original">Original CSV</option>
              <option disabled={!dataset.hasCleaned} value="cleaned">
                Cleaned CSV
              </option>
            </select>
          </label>
        )}
        <div className="analysis-tools">
          {dataset && (
            <button className="analysis-secondary" onClick={() => setPreview(true)}>
              Preview CSV
            </button>
          )}
          <label className="analysis-primary relative">
            <Upload size={15} />
            {busy ? 'Uploading…' : 'Upload CSV'}
            <input
              className="absolute inset-0 w-full opacity-0 cursor-pointer"
              type="file"
              disabled={busy}
              accept=".csv"
              onChange={upload}
            />
          </label>
        </div>
      </section>
      {(error || datasetError) && (
        <p role="alert" className="analysis-error">
          {error || datasetError}
        </p>
      )}
      {loading ? (
        <p role="status">Loading datasets…</p>
      ) : dataset ? (
        <ChartStudio key={dataset.id} dataset={dataset} version={version} />
      ) : (
        <section className="analysis-card">
          <BarChart3 />
          <h2>Build your first chart</h2>
          <p>Upload a CSV to explore a distribution or compare groups.</p>
        </section>
      )}
      <CsvPreviewModal datasetId={selectedId} isOpen={preview} onClose={() => setPreview(false)} />
    </div>
  );
}

function ChartStudio({
  dataset,
  version,
}: {
  dataset: DatasetItem;
  version: 'original' | 'cleaned';
}) {
  const profile = (version === 'cleaned' && dataset.qualityReport?.afterProfile) || dataset.profile;
  const columns = dataset.columns;
  const numeric = profile.columns.filter((c) => c.mean !== undefined).map((c) => c.name);
  const [cfg, setCfg] = useState<ChartConfig>(() => initialConfig(profile));
  const [output, setOutput] = useState<ChartOutput | null>(null),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(false);
  const [prompt, setPrompt] = useState(''),
    [busy, setBusy] = useState(false),
    [aiError, setAiError] = useState(''),
    [reason, setReason] = useState('');
  const [palette, setPalette] = useState('teal');
  const ref = useRef<HTMLDivElement>(null);
  const aiRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    const draft = takeChartDraft(dataset.id);
    if (draft) setCfg(draft);
  }, [dataset.id]);
  useEffect(
    () => () => {
      aiRequest.current?.abort();
    },
    [dataset.id, version],
  );
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    setLoading(true);
    setError('');
    setOutput(null);
    const timer = setTimeout(async () => {
      try {
        const res = await apiFetch<{ output: ChartOutput }>('/visualizations/build', {
          method: 'POST',
          signal,
          body: JSON.stringify({
            datasetId: dataset.id,
            useCleaned: version === 'cleaned',
            config: cfg,
          }),
        });
        if (!signal.aborted) setOutput(res.output);
      } catch (e) {
        if (!signal.aborted) setError((e as Error).message);
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }, 150);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [cfg, version, dataset.id]);
  function update(patch: Partial<ChartConfig>) {
    setCfg((prev) => ({ ...prev, ...patch }));
    setReason('');
  }
  function setKind(kind: ChartType) {
    const x =
      kind === 'histogram' || kind === 'scatter'
        ? numeric.includes(cfg.xAxis)
          ? cfg.xAxis
          : numeric[0] || ''
        : cfg.xAxis;
    const y =
      kind === 'scatter' || kind === 'boxplot'
        ? numeric.includes(cfg.yAxis)
          ? cfg.yAxis
          : numeric.find((v) => v !== x) || numeric[0] || ''
        : kind === 'histogram'
          ? x
          : cfg.yAxis;
    update({
      chartType: kind,
      xAxis: x,
      yAxis: y,
      aggregation: aggregates.includes(kind) ? 'count' : 'none',
      xLabel: '',
      yLabel: '',
      title: '',
    });
  }
  async function ask(e: React.FormEvent) {
    e.preventDefault();
    if (!prompt.trim() || busy) return;
    const controller = new AbortController();
    aiRequest.current = controller;
    setBusy(true);
    setAiError('');
    setReason('');
    try {
      const res = await apiFetch<{ config: ChartConfig; rationale: string }>(
        '/visualizations/prompt',
        {
          method: 'POST',
          signal: controller.signal,
          body: JSON.stringify({
            datasetId: dataset.id,
            useCleaned: version === 'cleaned',
            instruction: prompt.trim(),
          }),
        },
      );
      if (!controller.signal.aborted) {
        setCfg(res.config);
        setReason(res.rationale);
      }
    } catch (e) {
      if (!controller.signal.aborted) setAiError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function svgExport() {
    const svg = ref.current?.querySelector('svg');
    if (!svg || !output) return;
    const copy = svg.cloneNode(true) as SVGSVGElement;
    copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    copy.setAttribute('width', String(svg.clientWidth));
    copy.setAttribute('height', String(svg.clientHeight));
    const style = getComputedStyle(ref.current!);
    for (const key of ['--dm-muted', '--dm-ink', '--dm-border', '--dm-surface', '--dm-primary'])
      copy.style.setProperty(key, style.getPropertyValue(key));
    copy.style.backgroundColor = style.getPropertyValue('--dm-surface');
    download(
      new XMLSerializer().serializeToString(copy),
      'image/svg+xml',
      dataset.name + '-chart.svg',
    );
  }
  const isAggregate = aggregates.includes(cfg.chartType);
  const metricRequired =
    cfg.chartType === 'scatter' ||
    cfg.chartType === 'boxplot' ||
    (isAggregate && cfg.aggregation !== 'count');
  const fieldOptions = (fields: string[]) =>
    fields.map((name) => <option key={name}>{name}</option>);
  return (
    <>
      <form className="chart-ai" onSubmit={ask}>
        <Sparkles size={18} />
        <input
          aria-label="Chart request"
          placeholder="Describe a chart using your columns…"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
        />
        <button disabled={busy || !prompt.trim()}>{busy ? 'Generating…' : 'Ask AI to plot'}</button>
      </form>
      {aiError && (
        <p className="analysis-error" role="alert">
          {aiError}
        </p>
      )}
      {reason && <p className="analysis-note">{reason}</p>}
      <div className="studio-grid">
        <section className="analysis-card chart-controls">
          <h2>Chart controls</h2>
          <div className="chart-kinds">
            {kinds.map((kind) => (
              <button
                key={kind}
                aria-pressed={cfg.chartType === kind}
                disabled={!numeric.length && !aggregates.includes(kind)}
                title={
                  !numeric.length && !aggregates.includes(kind)
                    ? 'Requires a numeric measurement'
                    : kind
                }
                onClick={() => setKind(kind)}
              >
                {kind}
              </button>
            ))}
          </div>
          <label className="field">
            {cfg.chartType === 'histogram' ? 'Measurement' : 'X axis'}
            <select
              aria-label="X axis"
              value={cfg.xAxis}
              onChange={(e) =>
                update({
                  xAxis: e.target.value,
                  ...(cfg.chartType === 'histogram' ? { yAxis: e.target.value } : {}),
                })
              }
            >
              {fieldOptions(['scatter', 'histogram'].includes(cfg.chartType) ? numeric : columns)}
            </select>
          </label>
          {isAggregate && (
            <label className="field">
              Aggregation
              <select
                value={cfg.aggregation}
                onChange={(e) =>
                  update({
                    aggregation: e.target.value as ChartConfig['aggregation'],
                    yAxis: numeric.includes(cfg.yAxis) ? cfg.yAxis : numeric[0] || cfg.xAxis,
                    yLabel: '',
                  })
                }
              >
                <option value="count">Record count</option>
                {['sum', 'avg', 'min', 'max', 'none'].map((v, i) => (
                  <option disabled={!numeric.length} value={v} key={v}>
                    {['Sum', 'Average', 'Minimum', 'Maximum', 'Raw values'][i]}
                  </option>
                ))}
              </select>
            </label>
          )}
          {metricRequired && (
            <label className="field">
              Y measurement
              <select value={cfg.yAxis} onChange={(e) => update({ yAxis: e.target.value })}>
                {fieldOptions(numeric)}
              </select>
            </label>
          )}
          {isAggregate && (
            <label className="field">
              Sort order
              <select
                value={cfg.sortBy || 'none'}
                onChange={(e) => update({ sortBy: e.target.value as ChartConfig['sortBy'] })}
              >
                <option value="none">File order</option>
                <option value="value_desc">Highest first</option>
                <option value="value_asc">Lowest first</option>
                <option value="label_asc">Alphabetical</option>
              </select>
            </label>
          )}
          {cfg.chartType === 'histogram' && (
            <label className="field">
              Bins · {cfg.bins || 8}
              <input
                type="range"
                min="4"
                max="20"
                value={cfg.bins || 8}
                onChange={(e) => update({ bins: Number(e.target.value) })}
              />
            </label>
          )}
          <details className="chart-extra">
            <summary>Filter rows</summary>
            <label className="field">
              Column
              <select
                aria-label="Column"
                value={cfg.filterColumn || ''}
                onChange={(e) =>
                  update({
                    filterColumn: e.target.value,
                    filterValue: '',
                    filterOperator: 'equals',
                  })
                }
              >
                <option value="">All rows</option>
                {fieldOptions(columns)}
              </select>
            </label>
            {cfg.filterColumn && (
              <>
                <label className="field">
                  Comparison
                  <select
                    value={cfg.filterOperator || 'equals'}
                    onChange={(e) =>
                      update({ filterOperator: e.target.value as ChartConfig['filterOperator'] })
                    }
                  >
                    <option value="equals">Equals</option>
                    <option value="contains">Contains</option>
                    {numeric.includes(cfg.filterColumn) && (
                      <>
                        <option value="gt">Greater than</option>
                        <option value="lt">Less than</option>
                      </>
                    )}
                  </select>
                </label>
                <label className="field">
                  Filter value
                  <input
                    aria-label="Filter value"
                    value={cfg.filterValue || ''}
                    onChange={(e) => update({ filterValue: e.target.value })}
                  />
                </label>
              </>
            )}
          </details>
          <details className="chart-extra">
            <summary>Labels & appearance</summary>
            {(['title', 'xLabel', 'yLabel'] as const).map((key, i) => (
              <label key={key} className="field">
                {['Chart title', 'X label', 'Y label'][i]}
                <input value={cfg[key] || ''} onChange={(e) => update({ [key]: e.target.value })} />
              </label>
            ))}
            <label className="field">
              Palette
              <select value={palette} onChange={(e) => setPalette(e.target.value)}>
                <option value="teal">Tidal</option>
                <option value="popart">Spectrum</option>
                <option value="mustard">Violet</option>
              </select>
            </label>
          </details>
        </section>
        <section className="analysis-card chart-canvas">
          <div className="chart-heading">
            <div>
              <h2>{output?.title || cfg.title || 'Chart preview'}</h2>
              <p>
                {output
                  ? output.rowCountUsed.toLocaleString() +
                    ' represented rows · ' +
                    output.data.length +
                    ' plotted points'
                  : loading
                    ? 'Updating chart…'
                    : 'Check chart settings'}
              </p>
            </div>
          </div>
          {error && (
            <p role="alert" className="analysis-error">
              {error}
            </p>
          )}
          {output && (
            <ChartRenderer height={340} output={output} palette={palette} containerRef={ref} />
          )}
          {output?.note && <p className="analysis-note">{output.note}</p>}
          <div className="chart-footer">
            <button
              className="analysis-secondary"
              disabled={!output?.data.length}
              onClick={svgExport}
            >
              <Download size={14} />
              Export SVG
            </button>
            <button
              className="analysis-secondary"
              disabled={!output?.data.length}
              onClick={() =>
                output &&
                download(
                  Papa.unparse(output.data),
                  'text/csv;charset=utf-8',
                  dataset.name + '-series.csv',
                )
              }
            >
              <Download size={14} />
              Export series CSV
            </button>
          </div>
        </section>
      </div>
    </>
  );
}
