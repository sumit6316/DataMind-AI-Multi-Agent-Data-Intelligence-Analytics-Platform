import { useState } from 'react';
import { Check, FileSpreadsheet, ListFilter, Pencil, Trash2, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatShortDate } from './ComicPrimitives';
import { useToast } from './ToastProvider';

interface RecentFileDataset {
  id: string;
  name: string;
  rowCount: number;
  colCount: number;
  isCleaned: boolean;
  cleanedUnavailable?: boolean;
  isDemo: boolean;
  createdAt: string;
}

interface RecentFilesWidgetProps {
  datasets: RecentFileDataset[];
  onOpenDataset: (id: string) => void;
  onOpenCleaning: (id: string) => void;
  onChanged: () => void;
}

export function RecentFilesWidget({ datasets, onOpenDataset, onOpenCleaning, onChanged }: RecentFilesWidgetProps) {
  const { toast } = useToast();
  const [edit, setEdit] = useState<{ id: string; action: 'rename' | 'delete'; value: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!edit || busy) return;
    const { id, action, value } = edit;
    setBusy(true);
    try {
      const path = '/datasets/' + encodeURIComponent(id);
      if (action === 'rename') await apiFetch(path, { method: 'PATCH', body: JSON.stringify({ name: value.trim() }) });
      else await apiFetch(path, { method: 'DELETE' });
      toast.success(action === 'rename' ? 'Dataset renamed' : 'Dataset deleted');
      setEdit(null);
      onChanged();
    } catch (e) {
      toast.error('Could not update dataset', e instanceof Error ? e.message : 'Try again.');
    } finally { setBusy(false); }
  }
  return <section className="wi-card wi-section">
    <header className="wi-section-title"><h2>Recent datasets</h2><span className="wi-count">{datasets.length.toLocaleString()}</span></header>
    {!datasets.length ? <div className="wi-blank"><FileSpreadsheet size={28}/><b>No datasets yet</b><p>Import a CSV to preview records and start profiling.</p></div>
    : <div className="wi-list">{datasets.slice(0,5).map(ds => <div key={ds.id} className="wi-file">
      <div className="wi-file-line"><button className="wi-file-open" onClick={() => onOpenDataset(ds.id)} title={`Open ${ds.name} in Dataset Profiler`}>
        <span className="wi-tile"><FileSpreadsheet size={18}/></span>
        <span className="wi-grow"><b>{ds.name}</b><small className="wi-file-meta"><span>{ds.rowCount.toLocaleString()} × {ds.colCount}</span><span>{ds.isCleaned ? 'Cleaned' : 'Original'}</span>{ds.cleanedUnavailable && <span>Cleaned CSV unavailable</span>}{ds.isDemo && <span>Sample</span>}</small>
          <small>{formatShortDate(ds.createdAt)}{datasets.filter(d => d.name === ds.name).length > 1 ? ` (${ds.id.slice(-6)})` : ''}</small></span>
      </button>
      <div className="wi-file-actions">
        <button aria-label={`Clean ${ds.name}`} title="Clean dataset" onClick={() => onOpenCleaning(ds.id)}><ListFilter size={16}/></button>
        <button aria-label={`Rename ${ds.name}`} title="Rename dataset" disabled={busy} onClick={() => setEdit({ id: ds.id, action: 'rename', value: ds.name })}><Pencil size={14}/></button>
        <button aria-label={`Delete ${ds.name}`} title="Delete dataset" disabled={busy} onClick={() => setEdit({ id: ds.id, action: 'delete', value: ds.name })}><Trash2 size={14}/></button>
      </div></div>
      {edit?.id === ds.id && <form className="wi-file-edit" onSubmit={e => { e.preventDefault(); void save(); }} onKeyDown={e => { if (e.key === 'Escape' && !busy) setEdit(null); }}>
        {edit.action === 'rename' ? <input autoFocus required maxLength={120} aria-label="New dataset name" value={edit.value} onChange={e => setEdit({ ...edit, value: e.target.value })}/> : <p>Delete this dataset and its cleaned CSV?</p>}
        <button className={edit.action === 'delete' ? 'wi-danger' : 'wi-secondary'} disabled={busy || !edit.value.trim()} type="submit">{busy ? 'Saving…' : edit.action === 'delete' ? 'Delete dataset' : <><Check size={14}/>Save</>}</button>
        <button className="wi-secondary" type="button" disabled={busy} onClick={() => setEdit(null)}><X size={14}/>Cancel</button>
      </form>}
    </div>)}</div>}
  </section>;
}
