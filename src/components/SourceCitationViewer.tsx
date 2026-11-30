import React, { useEffect, useMemo, useRef } from 'react';
import {
  BookOpenCheck,
  ChevronLeft,
  ChevronRight,
  FileText,
  Sparkles,
  X,
} from 'lucide-react';
import { DocumentItem, DocumentPage, RetrievedChunk } from '../types/datamind';

interface SourceCitationViewerProps {
  document: DocumentItem;
  currentPage: number;
  onPageChange: (page: number) => void;
  activeCitations: RetrievedChunk[];
  selectedCitation: RetrievedChunk | null;
  onSelectCitation: (citation: RetrievedChunk | null) => void;
  onExplainSelection: () => void;
}

interface HighlightSegment {
  text: string;
  kind: 'plain' | 'primary' | 'secondary';
}

function buildFlexiblePattern(passage: string): RegExp | null {
  const trimmed = passage.trim();
  if (!trimmed.length) return null;
  const words = trimmed
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return null;
  const escapedWords = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(escapedWords.join('\\s+'), 'i');
}

function findPassageMatchRange(
  pageText: string,
  citation: RetrievedChunk
): { start: number; end: number } | null {
  const pattern = buildFlexiblePattern(citation.highlightPassage || citation.text);
  const match = pattern?.exec(pageText);
  return match ? {start: match.index, end: match.index + match[0].length} : null;
}

function buildHighlightedSegments(
  pageText: string,
  pageNumber: number,
  activeCitations: RetrievedChunk[],
  selectedCitation: RetrievedChunk | null
): { segments: HighlightSegment[]; hasPrimaryMatch: boolean } {
  if (!pageText) {
    return { segments: [{ text: '', kind: 'plain' }], hasPrimaryMatch: false };
  }

  const citationsOnPage = activeCitations.filter((c) => c.pageEstimate === pageNumber);
  if (citationsOnPage.length === 0) {
    return { segments: [{ text: pageText, kind: 'plain' }], hasPrimaryMatch: false };
  }

  const ranges: Array<{ start: number; end: number; kind: 'primary' | 'secondary' }> = [];

  if (selectedCitation && selectedCitation.pageEstimate === pageNumber) {
    const match = findPassageMatchRange(pageText, selectedCitation);
    if (match) {
      ranges.push({ ...match, kind: 'primary' });
    }
  }

  for (const cit of citationsOnPage) {
    if (selectedCitation && cit.index === selectedCitation.index) continue;
    const match = findPassageMatchRange(pageText, cit);
    if (match) {
      const overlaps = ranges.some(
        (r) => !(match.end <= r.start || match.start >= r.end)
      );
      if (!overlaps) {
        ranges.push({ ...match, kind: 'secondary' });
      }
    }
  }

  if (ranges.length === 0) {
    return { segments: [{ text: pageText, kind: 'plain' }], hasPrimaryMatch: false };
  }

  ranges.sort((a, b) => a.start - b.start);

  const segments: HighlightSegment[] = [];
  let cursor = 0;
  let hasPrimaryMatch = false;

  for (const r of ranges) {
    if (r.start > cursor) {
      segments.push({ text: pageText.slice(cursor, r.start), kind: 'plain' });
    }
    if (r.kind === 'primary') hasPrimaryMatch = true;
    segments.push({ text: pageText.slice(r.start, r.end), kind: r.kind });
    cursor = r.end;
  }

  if (cursor < pageText.length) {
    segments.push({ text: pageText.slice(cursor), kind: 'plain' });
  }

  return { segments, hasPrimaryMatch };
}

export function SourceCitationViewer({
  document,
  currentPage,
  onPageChange,
  activeCitations,
  selectedCitation,
  onSelectCitation,
  onExplainSelection,
}: SourceCitationViewerProps) {
  const primaryMarkRef = useRef<HTMLElement | null>(null);

  const pages: DocumentPage[] = useMemo(() => {
    if (document.pages && document.pages.length > 0) {
      return document.pages;
    }
    return [{ pageNumber: 1, text: document.fullText || '' }];
  }, [document.pages, document.fullText]);

  const totalPages = Math.max(1, pages.length);
  const safePage = Math.min(totalPages, Math.max(1, currentPage));
  const activePageObj = pages[safePage - 1] ?? { pageNumber: safePage, text: '' };

  const citedPageSet = useMemo(
    () => new Set(activeCitations.map((c) => c.pageEstimate)),
    [activeCitations]
  );

  const { segments, hasPrimaryMatch } = useMemo(
    () =>
      buildHighlightedSegments(
        activePageObj.text,
        safePage,
        activeCitations,
        selectedCitation
      ),
    [activePageObj.text, safePage, activeCitations, selectedCitation]
  );

  useEffect(() => {
    if (hasPrimaryMatch && primaryMarkRef.current) {
      primaryMarkRef.current.scrollIntoView({
        behavior: 'instant',
        block: 'center',
      });
    }
  }, [hasPrimaryMatch, safePage, selectedCitation?.index]);

  const selectedCitationPos = selectedCitation
    ? activeCitations.findIndex((c) => c.index === selectedCitation.index)
    : -1;

  const jumpCitation = (delta: number) => {
    if (activeCitations.length === 0) return;
    const base = selectedCitationPos >= 0 ? selectedCitationPos : 0;
    const nextIdx =
      (base + delta + activeCitations.length) % activeCitations.length;
    const target = activeCitations[nextIdx];
    onSelectCitation(target);
    onPageChange(target.pageEstimate);
  };

  return (
    <div className="comic-panel rounded-2xl p-5 bg-surface space-y-3.5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-rule">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-teal-ink shrink-0" />
            <h2 className="font-display text-base font-extrabold truncate">
              {document.name}
            </h2>
          </div>
          <p className="text-xs font-mono text-muted mt-0.5 tabular-nums">
            {document.originalPages === false ? 'Saved text · Original page layout unavailable' : `Source text · Page ${safePage} of ${totalPages}`}
          </p>
        </div>

        <button
          type="button"
          onClick={onExplainSelection}
          className="comic-btn dm-gradient text-white text-xs font-bold px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap"
        >
          <Sparkles className="w-3.5 h-3.5" />
          Use selected text
        </button>
      </div>

      {/* Active Citation Navigation Bar */}
      {selectedCitation && (
        <div className="p-3 rounded-xl border-2 border-rule dm-gradient-soft flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <BookOpenCheck className="w-4 h-4 text-teal-ink shrink-0" />
            <div className="min-w-0 text-xs">
              <p className="font-display font-bold text-ink truncate">
                Highlighting Chunk #{selectedCitation.index + 1} on Page{' '}
                {selectedCitation.pageEstimate}
              </p>
              <p className="font-mono text-[11px] text-muted tabular-nums">
                Retrieval score {selectedCitation.score.toFixed(2)}
                {selectedCitation.cited ? ' · Cited in Answer' : ' · Retrieved Context'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {activeCitations.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => jumpCitation(-1)}
                  aria-label="Previous source citation"
                  className="comic-btn bg-surface text-ink text-xs font-bold px-2.5 py-1 rounded-lg inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Prev Citation
                </button>
                <button
                  type="button"
                  onClick={() => jumpCitation(1)}
                  aria-label="Next source citation"
                  className="comic-btn bg-surface text-ink text-xs font-bold px-2.5 py-1 rounded-lg inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  Next Citation
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => onSelectCitation(null)}
              aria-label="Clear highlighted citation"
              className="p-1.5 rounded-lg border border-rule bg-surface hover:bg-danger-tint cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Page Navigation Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-inset border-2 border-rule rounded-xl px-3 py-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => onPageChange(Math.max(1, safePage - 1))}
            className="px-2.5 py-1 rounded-lg border border-rule bg-surface text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 whitespace-nowrap"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            Prev
          </button>
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => onPageChange(Math.min(totalPages, safePage + 1))}
            className="px-2.5 py-1 rounded-lg border border-rule bg-surface text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 whitespace-nowrap"
          >
            Next
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {totalPages <= 10 ? (
            pages.map((p) => {
              const isCurrent = p.pageNumber === safePage;
              const hasCitation = citedPageSet.has(p.pageNumber);
              return (
                <button
                  key={p.pageNumber}
                  type="button"
                  onClick={() => onPageChange(p.pageNumber)}
                  title={
                    hasCitation
                      ? `Page ${p.pageNumber} (contains cited passage)`
                      : `Jump to Page ${p.pageNumber}`
                  }
                  className={`min-w-[30px] h-7 px-2 rounded-lg text-xs font-mono font-bold tabular-nums cursor-pointer transition-colors ${
                    isCurrent
                      ? 'bg-code text-white border border-rule'
                      : hasCitation
                      ? 'bg-selected text-ink border border-teal-ink'
                      : 'bg-surface text-muted border border-rule hover:border-rule'
                  }`}
                >
                  {p.pageNumber}
                </button>
              );
            })
          ) : (
            <select
              aria-label="Jump to PDF page"
              value={safePage}
              onChange={(e) => onPageChange(Number(e.target.value))}
              className="px-2.5 py-1 rounded-lg border border-rule bg-surface text-xs font-mono font-bold"
            >
              {pages.map((p) => (
                <option key={p.pageNumber} value={p.pageNumber}>
                  Page {p.pageNumber}
                  {citedPageSet.has(p.pageNumber) ? ' (Cited)' : ''}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Rendered PDF Page Canvas */}
      <div

        className="p-5 rounded-xl border-2 border-rule bg-surface max-h-[480px] overflow-y-auto select-text space-y-3"
      >
        <div className="flex items-center justify-between text-[11px] font-mono text-muted pb-2 border-b border-rule">
          <span>
            {document.originalFilename} · Page {safePage} / {totalPages}
          </span>
          {citedPageSet.has(safePage) && (
            <span className="text-teal-ink font-bold">
              Source passages highlighted below
            </span>
          )}
        </div>

        {activePageObj.text.trim().length === 0 ? (
          <p className="text-sm italic text-muted py-6 text-center">
            No extractable text was found on page {safePage}.
          </p>
        ) : (
          <div className="text-sm leading-relaxed whitespace-pre-wrap font-sans text-muted">
            {segments.map((seg, idx) => {
              if (seg.kind === 'primary') {
                return (
                  <mark
                    key={idx}
                    ref={(el) => {
                      if (el) primaryMarkRef.current = el;
                    }}
                    className="dm-gradient text-white px-1.5 py-0.5 rounded ring-2 ring-rule font-semibold"
                  >
                    {seg.text}
                  </mark>
                );
              }
              if (seg.kind === 'secondary') {
                return (
                  <mark
                    key={idx}
                    className="bg-selected text-ink px-0.5 rounded border-b-2 border-teal-ink"
                  >
                    {seg.text}
                  </mark>
                );
              }
              return <React.Fragment key={idx}>{seg.text}</React.Fragment>;
            })}
          </div>
        )}
      </div>
    </div>
  );
}
