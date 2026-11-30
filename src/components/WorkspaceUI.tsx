import { useEffect, useRef, type ReactNode } from 'react';
import {
  Activity,
  AudioLines,
  BookOpenText,
  ChartNoAxesCombined,
  Database,
  History,
  LayoutGrid,
  ListFilter,
  Settings2,
  Sparkles,
} from 'lucide-react';
import type { WorkspaceTab } from './views/OverviewView';

export const destinations = [
  {
    id: 'overview',
    label: 'Overview',
    group: 'Workspace',
    icon: LayoutGrid,
    detail: 'Workspace summary and recent files',
  },
  {
    id: 'cleaning',
    label: 'Data Cleaning',
    group: 'Analysis',
    icon: ListFilter,
    detail: 'Preview changes, apply rules and export a cleaned CSV.',
  },
  {
    id: 'profiler',
    label: 'Dataset Profiler',
    group: 'Analysis',
    icon: Activity,
    detail: 'Explore distributions, missing values and column statistics.',
  },
  {
    id: 'visualization',
    label: 'Data Visualization',
    group: 'Analysis',
    icon: ChartNoAxesCombined,
    detail: 'Build a chart from your data and export the plotted series.',
  },
  {
    id: 'sql',
    label: 'AI SQL Assistant',
    group: 'Analysis',
    icon: Database,
    detail: 'Explore schemas, review queries and run read-only SQL.',
  },
  {
    id: 'documents',
    label: 'Document Intelligence',
    group: 'Intelligence',
    icon: BookOpenText,
    detail: 'Read source passages and ask questions with citations.',
  },
  {
    id: 'chat',
    label: 'AI Chat',
    group: 'Intelligence',
    icon: Sparkles,
    detail:
      'Work with your datasets, databases and documents in one conversation.',
  },
  {
    id: 'studio',
    label: 'Live Audio & Video',
    group: 'Intelligence',
    icon: AudioLines,
    detail: 'Transcribe audio and generate video from an image.',
  },
  {
    id: 'history',
    label: 'History',
    group: 'Preferences',
    icon: History,
    detail: 'Review task inputs, results and failures across your workspace.',
  },
  {
    id: 'settings',
    label: 'Settings',
    group: 'Preferences',
    icon: Settings2,
    detail: 'Manage your analyst profile, preferences and integrations.',
  },
] satisfies Array<{
  id: WorkspaceTab;
  label: string;
  group: string;
  icon: typeof LayoutGrid;
  detail: string;
}>;

export const modKey = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
export function Dialog({
  label,
  onClose,
  children,
  className = '',
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement as HTMLElement | null;
    dialog.showModal();
    return () => {
      dialog.close();
      opener?.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={'dm-dialog ' + className}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target !== ref.current) return;
        const r = ref.current.getBoundingClientRect();
        if (
          e.clientX < r.left ||
          e.clientX > r.right ||
          e.clientY < r.top ||
          e.clientY > r.bottom
        )
          onClose();
      }}
    >
      {children}
    </dialog>
  );
}
