import { useState } from 'react';
import { ArrowRight, ScanLine } from 'lucide-react';

export interface QualityDatasetMetric {
  id: string;
  name: string;
  rowCount: number;
  colCount: number;
  qualityScore: number;
  missingCells: number;
  duplicateRows: number;
  outlierFlags: number;
  isCleaned: boolean;
  isDemo: boolean;
}

export interface QualityAggregateSummary {
  totalDatasets: number;
  totalCells: number;
  totalRows: number;
  totalMissingCells: number;
  totalDuplicateRows: number;
  totalOutlierFlags: number;
  cleanPct: number;
}

export function DataQualitySummaryChart({ summary, datasets, onOpenCleaning }: {
  summary: QualityAggregateSummary;
  datasets: QualityDatasetMetric[];
  onOpenCleaning: (id?: string) => void;
}) {
  const [scope, setScope] = useState('');
  const dataset = datasets.find(d => d.id === scope);
  const rows = dataset?.rowCount ?? summary.totalRows;
  const cells = dataset ? dataset.rowCount * dataset.colCount : summary.totalCells;
  const missing = dataset?.missingCells ?? summary.totalMissingCells;
  const pct = cells ? 100 * (1 - missing / cells) : 0;
  const duplicates = dataset?.duplicateRows ?? summary.totalDuplicateRows;
  const flags = dataset?.outlierFlags ?? summary.totalOutlierFlags;
  return <section className="wi-card wi-section">
    <header className="wi-section-title"><h2>Data quality</h2>
      {!!datasets.length && <select className="wi-select" aria-label="Quality dataset" value={dataset?.id ?? ''} onChange={e => setScope(e.target.value)}>
        <option value="">All datasets</option>{datasets.map(d => <option key={d.id} value={d.id}>{d.name} · {d.id.slice(-6)}</option>)}
      </select>}
    </header>
    {datasets.length === 0 ? <div className="wi-blank"><ScanLine size={28}/><b>No profiles yet</b><p>Each imported CSV adds a quality profile here.</p></div> : <>
      <div className="wi-quality">
        <div className="wi-ring">
          <svg viewBox="0 0 120 120" role="img" aria-label={`${cells - missing} populated cells of ${cells} total`}>
            <circle cx="60" cy="60" r="51" fill="none" stroke="var(--dm-border)" strokeWidth="9"/>
            <circle cx="60" cy="60" r="51" fill="none" stroke="var(--dm-primary)" strokeWidth="9" pathLength="100" strokeDasharray={`${pct} 100`} transform="rotate(-90 60 60)"/>
          </svg><span><strong>{cells ? `${Number(pct.toFixed(1))}%` : '—'}</strong><small>populated cells</small></span>
        </div>
        <dl className="wi-quality-list">
          <div><dt>Missing cells</dt><dd>{missing.toLocaleString()} <small>/ {cells.toLocaleString()} cells</small></dd></div>
          <div><dt>Duplicate rows</dt><dd>{duplicates.toLocaleString()} <small>/ {rows.toLocaleString()} rows</small></dd></div>
          <div><dt>Outlier flags</dt><dd>{flags.toLocaleString()} <small>values to review</small></dd></div>
        </dl>
      </div>
      <p className="wi-caption">Latest version of each dataset. Outlier flags mark values beyond the 1.5×IQR fences and may be valid observations.</p>
      <button className="wi-link" onClick={() => onOpenCleaning(dataset?.id)}>Inspect data <ArrowRight size={14}/></button>
    </>}
  </section>;
}
