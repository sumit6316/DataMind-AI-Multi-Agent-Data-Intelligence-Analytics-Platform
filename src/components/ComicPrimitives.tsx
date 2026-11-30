import React, { useState } from 'react';
import { Sparkles } from 'lucide-react';

interface ComicImgProps {
  src: string;
  alt: string;
  className?: string;
  fallbackTitle?: string;
}

export function ComicImg({ src, alt, className = '', fallbackTitle }: ComicImgProps) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center dm-gradient border-2 border-rule p-6 text-center ${className}`}
      >
        <Sparkles className="w-8 h-8 text-white mb-2" />
        <span className="font-display font-bold text-sm text-white">
          {fallbackTitle || alt}
        </span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

export function formatAgentLabel(agent: string | null | undefined): string {
  switch (agent) {
    case 'data_cleaning':
      return 'Data Cleaning Agent';
    case 'visualization':
      return 'Visualization Agent';
    case 'sql':
      return 'SQL Agent';
    case 'rag':
      return 'Document Intelligence';
    case 'profile':
      return 'Dataset Profiler';
    case 'media_omni':
      return 'Video Studio';
    case 'orchestrator':
      return 'AI Orchestrator';
    case 'general_analyst':
      return 'AI Chat';
    default:
      return agent?.replaceAll('_', ' ') || 'Workspace';
  }
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
