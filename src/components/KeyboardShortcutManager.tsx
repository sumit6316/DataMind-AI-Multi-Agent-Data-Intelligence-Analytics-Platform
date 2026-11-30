import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileSpreadsheet,
  FileText,
  Keyboard,
  Play,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { DatasetItem, DocumentItem } from '../types/datamind';
import { WorkspaceTab } from './views/OverviewView';
import { useToast } from './ToastProvider';
import { TaskProgress } from './TaskProgress';
import { Dialog, modKey } from './WorkspaceUI';

export interface ShortcutDefinition {
  id: string;
  keys: string;
  label: string;
  description: string;
  group: 'Global Actions' | 'Workspace Navigation';
  run: () => void;
}

interface KeyboardShortcutManagerProps {
  onOpenSearch: () => void;
  onNavigateTab: (tab: WorkspaceTab, targetId?: string) => void;
  onAssetUploaded: () => void;
  quickUploadOpen: boolean;
  onQuickUploadOpenChange: (open: boolean) => void;
  helpOpen: boolean;
  onHelpOpenChange: (open: boolean) => void;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  return target.isContentEditable;
}

export function KeyboardShortcutManager({
  onOpenSearch,
  onNavigateTab,
  onAssetUploaded,
  quickUploadOpen,
  onQuickUploadOpenChange,
  helpOpen,
  onHelpOpenChange,
}: KeyboardShortcutManagerProps) {
  const { toast } = useToast();
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [customName, setCustomName] = useState('');
  const [openAfterUpload, setOpenAfterUpload] = useState(true);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{
    label: string;
    detail: string;
    value?: number;
    status: 'running' | 'completed' | 'error';
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadRequest = useRef<AbortController | null>(null);
  useEffect(()=>()=>uploadRequest.current?.abort(), []);

  const shortcuts = useMemo<ShortcutDefinition[]>(
    () => [
      {
        id: 'open-search',
        keys: 'Ctrl + K',
        label: 'Open Search',
        description: 'Focus global search for datasets, PDFs, tasks, and settings.',
        group: 'Global Actions',
        run: () => {
          onHelpOpenChange(false);
          onQuickUploadOpenChange(false);
          onOpenSearch();
        },
      },
      {
        id: 'quick-upload',
        keys: 'Ctrl + U',
        label: 'Quick Upload',
        description: 'Open quick uploader for CSV datasets or PDF documents.',
        group: 'Global Actions',
        run: () => {
          onHelpOpenChange(false);
          onQuickUploadOpenChange(true);
        },
      },
      {
        id: 'nav-dashboard',
        keys: 'Ctrl + D',
        label: 'Navigate to Dashboard',
        description: 'Jump directly to the Overview Dashboard.',
        group: 'Global Actions',
        run: () => {
          onHelpOpenChange(false);
          onQuickUploadOpenChange(false);
          onNavigateTab('overview');
        },
      },
      {
        id: 'show-shortcuts',
        keys: 'Ctrl + /',
        label: 'Shortcut Reference',
        description: 'Open or close this keyboard shortcut manager.',
        group: 'Global Actions',
        run: () => {
          onQuickUploadOpenChange(false);
          onHelpOpenChange(!helpOpen);
        },
      },
      {
        id: 'nav-cleaning',
        keys: 'Ctrl + Shift + C',
        label: 'Data Cleaning',
        description: 'Switch to Data Cleaning & CSV export.',
        group: 'Workspace Navigation',
        run: () => {
          onHelpOpenChange(false);
          onNavigateTab('cleaning');
        },
      },
      {
        id: 'nav-profiler',
        keys: 'Ctrl + Shift + P',
        label: 'Dataset Profiler',
        description: 'Open column statistics (mean, median, nulls, skewness).',
        group: 'Workspace Navigation',
        run: () => {
          onHelpOpenChange(false);
          onNavigateTab('profiler');
        },
      },
      {
        id: 'nav-viz',
        keys: 'Ctrl + Shift + V',
        label: 'Data Visualization',
        description: 'Open interactive charts & visualization builder.',
        group: 'Workspace Navigation',
        run: () => {
          onHelpOpenChange(false);
          onNavigateTab('visualization');
        },
      },
      {
        id: 'nav-sql',
        keys: 'Ctrl + Shift + S',
        label: 'AI SQL Assistant',
        description: 'Open natural-language Text-to-SQL workspace.',
        group: 'Workspace Navigation',
        run: () => {
          onHelpOpenChange(false);
          onNavigateTab('sql');
        },
      },
      {
        id: 'nav-docs',
        keys: 'Ctrl + Shift + R',
        label: 'Document Intelligence',
        description: 'Open PDF RAG Q&A & Source Citation viewer.',
        group: 'Workspace Navigation',
        run: () => {
          onHelpOpenChange(false);
          onNavigateTab('documents');
        },
      },
      {
        id: 'nav-chat',
        keys: 'Ctrl + Shift + A',
        label: 'AI Orchestrator Chat',
        description: 'Open multi-agent conversational assistant.',
        group: 'Workspace Navigation',
        run: () => {
          onHelpOpenChange(false);
          onNavigateTab('chat');
        },
      },
    ],
    [
      helpOpen,
      onHelpOpenChange,
      onNavigateTab,
      onOpenSearch,
      onQuickUploadOpenChange,
    ]
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      if (event.key === 'Escape') {
        if (quickUploadOpen) {
          event.preventDefault();
          onQuickUploadOpenChange(false);
          return;
        }
        if (helpOpen) {
          event.preventDefault();
          onHelpOpenChange(false);
          return;
        }
      }

      // Primary global modifier shortcuts work anywhere inside the app
      if (mod && !event.shiftKey && !event.altKey) {
        if (key === 'k') {
          event.preventDefault();
          onHelpOpenChange(false);
          onQuickUploadOpenChange(false);
          onOpenSearch();
          return;
        }
        if (key === 'u') {
          event.preventDefault();
          onHelpOpenChange(false);
          onQuickUploadOpenChange(true);
          return;
        }
        if (key === 'd') {
          event.preventDefault();
          onHelpOpenChange(false);
          onQuickUploadOpenChange(false);
          onNavigateTab('overview');
          return;
        }
        if (key === '/') {
          event.preventDefault();
          onQuickUploadOpenChange(false);
          onHelpOpenChange(!helpOpen);
          return;
        }
      }

      // Secondary workspace navigation shortcuts: Ctrl + Shift + Letter
      if (mod && event.shiftKey && !event.altKey) {
        const navMap: Record<string, WorkspaceTab> = {
          c: 'cleaning',
          p: 'profiler',
          v: 'visualization',
          s: 'sql',
          r: 'documents',
          a: 'chat',
        };
        const target = navMap[key];
        if (target) {
          event.preventDefault();
          onHelpOpenChange(false);
          onQuickUploadOpenChange(false);
          onNavigateTab(target);
          return;
        }
      }

      // '?' opens shortcut cheat sheet when focus is not inside a text field
      if (!mod && !event.altKey && event.key === '?' && !isEditableElement(event.target)) {
        event.preventDefault();
        onQuickUploadOpenChange(false);
        onHelpOpenChange(!helpOpen);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    helpOpen,
    onHelpOpenChange,
    onNavigateTab,
    onOpenSearch,
    onQuickUploadOpenChange,
    quickUploadOpen,
  ]);

  const handleUploadFile = async (file: File) => {
    const lower = file.name.toLowerCase();
    const isCsv = lower.endsWith('.csv');
    const isDoc =
      lower.endsWith('.pdf') || lower.endsWith('.txt') || lower.endsWith('.md');

    if (!isCsv && !isDoc) {
      const msg = 'Supported formats: .csv datasets or .pdf, .txt, and .md documents.';
      setUploadError(msg);
      toast.error('Unsupported File', msg);
      return;
    }

    setUploadError(null);
    setUploading(true);
    setProgress({
      label: isCsv ? `Profiling ${file.name}` : `Indexing ${file.name}`,
      detail: isCsv
        ? 'Parsing columns, null counts & skewness...'
        : 'Extracting pages and generating vector embeddings...',
      status: 'running',
    });

    try {
      const form = new FormData();
      form.append('file', file);
      if (customName.trim()) {
        form.append('name', customName.trim());
      }

      if (isCsv) {
        uploadRequest.current = new AbortController();
        const res = await apiFetch<{ dataset: DatasetItem }>('/datasets/upload', {
          signal: uploadRequest.current.signal,
          method: 'POST',
          body: form,
        });
        setProgress({
          label: `Uploaded "${res.dataset.name}"`,
          detail: `${res.dataset.rowCount} rows × ${res.dataset.colCount} columns`,
          value: 100,
          status: 'completed',
        });
        toast.success(
          'CSV Uploaded',
          `"${res.dataset.name}" (${res.dataset.rowCount} rows) is ready.`
        );
        onAssetUploaded();
        setCustomName('');
        {
          setProgress(null);
          onQuickUploadOpenChange(false);
          if (openAfterUpload) {
            onNavigateTab('cleaning', res.dataset.id);
          }
        }
      } else {
        uploadRequest.current = new AbortController();
        const res = await apiFetch<{ document: DocumentItem }>('/documents/upload', {
          signal: uploadRequest.current.signal,
          method: 'POST',
          body: form,
        });
        setProgress({
          label: `Indexed "${res.document.name}"`,
          detail: `${res.document.pageCount} page(s) ready for cited Q&A`,
          value: 100,
          status: 'completed',
        });
        toast.success(
          'Document Indexed',
          `"${res.document.name}" is ready in Document Intelligence.`
        );
        onAssetUploaded();
        setCustomName('');
        {
          setProgress(null);
          onQuickUploadOpenChange(false);
          if (openAfterUpload) {
            onNavigateTab('documents', res.document.id);
          }
        }
      }
    } catch (err) {
      if (uploadRequest.current?.signal.aborted) return;
      const msg = err instanceof Error ? err.message : 'Quick upload failed';
      setUploadError(msg);
      setProgress({
        label: 'Upload failed',
        detail: msg,
        value: 100,
        status: 'error',
      });
      toast.error('Quick Upload Failed', msg);
    } finally {
      setUploading(false);
    }
  };

  return (
    <>
      {/* Quick Upload Modal (Ctrl+U) */}
      {quickUploadOpen && (
        <Dialog label="Import a file" onClose={() => onQuickUploadOpenChange(false)} className="upload-dialog">
          <div className="comic-panel rounded-2xl bg-surface w-full max-w-lg p-6 space-y-5">
            <div className="flex items-start justify-between gap-3 pb-3 border-b-2 border-rule">
              <div>
                <h2 className="font-display text-xl font-extrabold">
                  Import a file
                </h2>
                <p className="text-xs text-muted mt-0.5">
                  Upload a dataset or index a document in your workspace.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onQuickUploadOpenChange(false)}
                aria-label="Close quick upload"
                className="comic-btn bg-surface text-ink p-2 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label
                htmlFor="quick-upload-name"
                className="block text-xs font-bold mb-1.5"
              >
                Optional Display Name
              </label>
              <input
                id="quick-upload-name"
                type="text"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="Defaults to uploaded filename..."
                className="w-full px-3.5 py-2 rounded-xl border-2 border-rule bg-surface text-sm focus:outline-none"
              />
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file && !uploading) void handleUploadFile(file);
              }}
              className={`rounded-2xl border-2 border-dashed border-rule p-7 text-center transition-colors ${
                dragging ? 'dm-gradient-soft' : 'bg-surface'
              }`}
            >
              <Upload className="w-8 h-8 mx-auto text-ink mb-2.5" />
              <p className="font-display font-bold text-sm mb-1">
                Drag and drop a file here, or browse
              </p>
              <p className="text-xs text-muted mb-4">
                Supports <span className="font-mono">.csv</span> datasets and{' '}
                <span className="font-mono">.pdf / .txt / .md</span> documents
              </p>

              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="comic-btn dm-gradient text-white font-display font-bold text-xs px-4 py-2.5 rounded-xl inline-flex items-center gap-2 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  {uploading ? 'Uploading…' : 'Choose file'}
                </button>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.pdf,.txt,.md,text/csv,application/pdf,text/plain"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleUploadFile(file);
                  e.target.value = '';
                }}
                className="hidden"
              />
            </div>

            <label className="flex items-center gap-2.5 text-xs font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={openAfterUpload}
                onChange={(e) => setOpenAfterUpload(e.target.checked)}
                className="w-4 h-4 accent-teal-ink"
              />
              Open Data Cleaning or Document Intelligence immediately after upload
            </label>

            {progress && (
              <TaskProgress
                label={progress.label}
                detail={progress.detail}
                progress={progress.value}
                status={progress.status}
                variant="teal"
              />
            )}

            {uploadError && (
              <div className="p-3 rounded-xl border-2 border-danger bg-danger-tint text-xs font-medium text-danger">
                {uploadError}
              </div>
            )}

            <div className="flex items-center justify-between text-[11px] font-mono text-muted pt-1">
              <span className="inline-flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5" />
                Esc to close
              </span>
              <span>{modKey} K · Search workspace</span>
            </div>
          </div>
        </Dialog>
      )}

      {/* Keyboard Shortcuts Reference Modal (Ctrl+/ or ?) */}
      {helpOpen && (
        <Dialog label="Keyboard shortcuts" onClose={() => onHelpOpenChange(false)} className="shortcuts-dialog">
          <div className="comic-panel rounded-2xl bg-surface w-full max-w-2xl p-6 space-y-5 max-h-[85vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3 pb-3 border-b-2 border-rule">
              <div className="flex items-center gap-2.5">
                <Keyboard className="w-5 h-5 text-teal-ink shrink-0" />
                <div>
                  <h2 className="font-display text-xl font-extrabold">
                    Keyboard shortcuts
                  </h2>
                  <p className="text-xs text-muted">
                    Press any shortcut below or click Run to trigger it immediately.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onHelpOpenChange(false)}
                aria-label="Close keyboard shortcuts"
                className="comic-btn bg-surface text-ink p-2 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {(['Global Actions', 'Workspace Navigation'] as const).map((group) => {
              const items = shortcuts.filter((s) => s.group === group);
              return (
                <div key={group} className="space-y-2.5">
                  <p className="text-xs font-mono font-bold text-muted">
                    {group}
                  </p>
                  <div className="border-2 border-rule rounded-xl bg-surface divide-y divide-rule">
                    {items.map((item) => (
                      <div
                        key={item.id}
                        className="p-3.5 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-display font-bold text-sm text-ink">
                            {item.label}
                          </p>
                          <p className="text-xs text-muted">
                            {item.description}
                          </p>
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0">
                          <kbd className="px-2.5 py-1 rounded-lg border-2 border-rule bg-inset font-mono text-xs font-bold text-ink whitespace-nowrap">
                            {item.keys.replace('Ctrl', modKey)}
                          </kbd>
                          <button
                            type="button"
                            onClick={item.run}
                            className="comic-btn dm-gradient text-white text-xs font-bold px-3 py-1.5 rounded-lg inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <Play className="w-3 h-3" />
                            Run
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </Dialog>
      )}
    </>
  );
}
