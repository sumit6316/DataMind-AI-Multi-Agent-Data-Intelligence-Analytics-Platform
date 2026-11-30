import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  FileSearch,
  HelpCircle,
  Languages,
  Send,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { DocumentItem, RetrievedChunk } from '../../types/datamind';
import { useToast } from '../ToastProvider';
import { TaskProgress } from '../TaskProgress';
import { SourceCitationViewer } from '../SourceCitationViewer';

import {takeSourceCitation} from '../../lib/toolDrafts';
import { useWorkspace } from '../../lib/workspace';
import './intelligence.css';

type RagToolTab = 'qa' | 'summary' | 'translate' | 'questions' | 'explain';

export function DocumentRagView({
  initialDocId,
}: {
  initialDocId?: string;
}) {
  const {documentId} = useWorkspace();
  return <DocumentTools key={documentId || initialDocId} initialDocId={documentId || initialDocId}/>;
}

function DocumentTools({initialDocId}: {initialDocId?: string}) {
  const {toast} = useToast();
  const {setDocumentId, refresh, refreshKey} = useWorkspace();
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [selectedId, setSelectedId] = useState(initialDocId || '');
  const [activeDoc, setActiveDoc] = useState<DocumentItem | null>(null);
  const [toolTab, setToolTab] = useState<RagToolTab>('qa');
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [working, setWorking] = useState(false);
  const [embedProgress, setEmbedProgress] = useState<{
    label: string;
    detail: string;
    value?: number;
    status: 'running' | 'completed' | 'error';
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Q&A & Source Citation Viewer state
  const [question, setQuestion] = useState('');
  const [qaHistory, setQaHistory] = useState<
    Array<{
      question: string;
      answer: string;
      grounded: boolean;
      citations: RetrievedChunk[];
    }>
  >([]);
  const [activeAnswerIdx, setActiveAnswerIdx] = useState<number>(0);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [selectedCitation, setSelectedCitation] = useState<RetrievedChunk | null>(
    null
  );

  // Summary, Translation, Questions, Selection Explain
  const [summaryText, setSummaryText] = useState('');
  const [targetLang, setTargetLang] = useState('Spanish');
  const [sourceLang, setSourceLang] = useState('auto');
  const [translationText, setTranslationText] = useState('');
  const [generatedQuestions, setGeneratedQuestions] = useState<
    Array<{ question: string; suggestedAnswer: string }>
  >([]);
  const [selectedPassage, setSelectedPassage] = useState('');
  const [explanationText, setExplanationText] = useState('');

  const loadDocuments = async (pickId?: string) => {
    setLoading(true);
    try {
      const res = await apiFetch<{ documents: DocumentItem[] }>('/documents');
      setDocuments(res.documents);
      const requested = pickId || selectedId;
      if (requested && !res.documents.some(doc => doc.id === requested)) {
        setSelectedId('');
        setActiveDoc(null);
        setError('This source document is no longer available. Select another document or upload a file.');
        return;
      }
      const id = requested || res.documents[0]?.id || '';
      setDocumentId(id);
      if (id) {
        setSelectedId(id);
        if (id === initialDocId) await loadDocDetail(id);
      } else {
        setActiveDoc(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load documents');
    } finally {
      setLoading(false);
    }
  };

  const loadDocDetail = async (id: string) => {
    try {
      const res = await apiFetch<{ document: DocumentItem }>(`/documents/${id}`);
      setActiveDoc(res.document);
      const staged = takeSourceCitation(id);
      const passage = staged?.highlightPassage;
      const sourcePage = passage && res.document.pages?.find(page => page.text.replace(/\s+/g,' ').includes(passage.replace(/\s+/g,' ')));
      const fromChat = staged && sourcePage ? {...staged,pageEstimate:sourcePage.pageNumber} : null;
      if (staged && !fromChat) setError('This historical passage could not be located in the current source.');
      setSummaryText(res.document.summary || '');
      setQaHistory([]);
      setSelectedPassage('');
      setActiveAnswerIdx(0);
      setCurrentPage(fromChat?.pageEstimate || 1);
      setSelectedCitation(fromChat || null);
      setTranslationText('');
      setGeneratedQuestions([]);
      setExplanationText('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to open document');
    }
  };

  useEffect(() => {
    loadDocuments(initialDocId);
  }, [initialDocId,refreshKey]);

  const handleUploadDoc = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    setEmbedProgress({
      label: `Indexing ${file.name}`,
      detail: 'Extracting source pages and preparing searchable passages…',
      status: 'running',
    });

    try {
      const form = new FormData();
      form.append('file', file);
      const res = await apiFetch<{ document: DocumentItem }>('/documents/upload', {
        method: 'POST',
        body: form,
      });
      setEmbedProgress({
        label: `Indexed "${res.document.name}"`,
        detail: `${res.document.pageCount} page(s) · ready for RAG queries`,
        value: 100,
        status: 'completed',
      });
      toast.success('Document Indexed', `"${res.document.name}" is ready for RAG Q&A.`);
      refresh();
      setDocumentId(res.document.id);
      setTimeout(() => setEmbedProgress(null), 1600);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'PDF upload failed';
      setEmbedProgress({
        label: 'Document embedding failed',
        detail: msg,
        status: 'error',
      });
      setError(msg);
      toast.error('Document Upload Failed', msg);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDoc || !question.trim()) return;
    setWorking(true);
    setError(null);
    const q = question.trim();
    try {
      const res = await apiFetch<{
        answer: string;
        grounded: boolean;
        citations: RetrievedChunk[];
      }>(`/documents/${activeDoc.id}/ask`, {
        method: 'POST',
        body: JSON.stringify({ question: q }),
      });
      setQaHistory((prev) => [{ question: q, ...res }, ...prev]);
      setActiveAnswerIdx(0);
      if (res.citations && res.citations.length > 0) {
        const primary = res.citations[0];
        setSelectedCitation(primary);
        setCurrentPage(primary.pageEstimate);
      } else {
        setSelectedCitation(null);
      }
      setQuestion('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not answer question';
      setError(msg);
      toast.error('Document Q&A Error', msg);
    } finally {
      setWorking(false);
    }
  };

  const handleJumpToCitation = (answerIdx: number, citation: RetrievedChunk) => {
    setActiveAnswerIdx(answerIdx);
    setSelectedCitation(citation);
    setCurrentPage(citation.pageEstimate);
  };

  const renderAnswerWithInlineCitations = (
    answer: string,
    citations: RetrievedChunk[],
    answerIdx: number
  ) => {
    const parts = answer.split(/(\[Chunk\s*#?\d+\])/gi);
    return parts.map((part, i) => {
      const match = part.match(/^\[Chunk\s*#?(\d+)\]$/i);
      if (!match) return <React.Fragment key={i}>{part}</React.Fragment>;
      const chunkNum = Number(match[1]);
      const found = citations.find((c) => c.index + 1 === chunkNum);
      if (!found) return <React.Fragment key={i}>{part}</React.Fragment>;
      const isActive =
        activeAnswerIdx === answerIdx && selectedCitation?.index === found.index;
      return (
        <button
          key={i}
          type="button"
          onClick={() => handleJumpToCitation(answerIdx, found)}
          title={`Jump to Page ${found.pageEstimate} and highlight Chunk #${chunkNum}`}
          className={`inline-flex items-center gap-1 mx-0.5 px-1.5 py-0.5 rounded border text-xs font-mono font-bold cursor-pointer align-baseline transition-colors ${
            isActive
              ? 'dm-gradient text-white border-rule ring-1 ring-rule'
              : 'bg-selected text-ink border-teal-ink hover-dm-gradient'
          }`}
        >
          [Chunk #{chunkNum} · p.{found.pageEstimate}]
        </button>
      );
    });
  };

  const handleSummarize = async () => {
    if (!activeDoc) return;
    setWorking(true);
    setError(null);
    try {
      const res = await apiFetch<{ summary: string }>(
        `/documents/${activeDoc.id}/summarize`,
        { method: 'POST' }
      );
      setSummaryText(res.summary);
      toast.success('Summary Generated', `Summarized "${activeDoc.name}".`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Summarization failed';
      setError(msg);
      toast.error('Summarization Failed', msg);
    } finally {
      setWorking(false);
    }
  };

  const handleTranslate = async () => {
    if (!activeDoc) return;
    setWorking(true);
    setError(null);
    try {
      const res = await apiFetch<{ translation: string }>(
        `/documents/${activeDoc.id}/translate`,
        {
          method: 'POST',
          body: JSON.stringify({
            targetLanguage: targetLang,
            sourceLanguage: sourceLang,
            text: selectedPassage.trim() || activeDoc.pages?.[currentPage - 1]?.text,
          }),
        }
      );
      setTranslationText(res.translation);
      toast.success('Translation Ready', `Translated excerpt to ${targetLang}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Translation failed';
      setError(msg);
      toast.error('Translation Failed', msg);
    } finally {
      setWorking(false);
    }
  };

  const handleGenerateQuestions = async () => {
    if (!activeDoc) return;
    setWorking(true);
    setError(null);
    try {
      const res = await apiFetch<{
        items: Array<{ question: string; suggestedAnswer: string }>;
      }>(`/documents/${activeDoc.id}/questions`, { method: 'POST' });
      setGeneratedQuestions(res.items);
      toast.success('Questions Generated', `Created ${res.items.length} study questions.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Question generation failed';
      setError(msg);
      toast.error('Question Generation Failed', msg);
    } finally {
      setWorking(false);
    }
  };

  const handleExplainSelection = async () => {
    if (!activeDoc || !selectedPassage.trim()) return;
    setWorking(true);
    setError(null);
    try {
      const res = await apiFetch<{ explanation: string }>(
        `/documents/${activeDoc.id}/explain`,
        {
          method: 'POST',
          body: JSON.stringify({ selectedText: selectedPassage.trim() }),
        }
      );
      setExplanationText(res.explanation);
      toast.success('Passage Explained', 'Added contextual explanation below.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Explanation failed';
      setError(msg);
      toast.error('Explanation Failed', msg);
    } finally {
      setWorking(false);
    }
  };

  const handleCaptureBrowserSelection = () => {
    const sel = window.getSelection()?.toString().trim();
    if (sel && sel.length >= 3) {
      if (!activeDoc?.pages?.[currentPage - 1]?.text.includes(sel)) return;
      setSelectedPassage(sel);
      setToolTab('explain');
    }
  };

  const handleDeleteDoc = async (id: string) => {
    if (!window.confirm(`Remove “${activeDoc?.name}” from your workspace and search index?`)) return;
    try {
      await apiFetch(`/documents/${id}`, { method: 'DELETE' });
      setSelectedId('');
      toast.info('Document Deleted', 'Removed document from RAG index.');
      setDocumentId(documents.find(doc => doc.id !== id)?.id || '');
      refresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Delete failed';
      setError(msg);
      toast.error('Delete Failed', msg);
    }
  };

  return (
    <div className="intelligence-surface document-workspace space-y-6">
      {/* Top Upload & Doc Switcher */}
      <div className="comic-panel rounded-2xl p-5 bg-surface flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="comic-btn dm-gradient text-white font-display font-bold text-xs px-4 py-2.5 rounded-xl inline-flex items-center gap-2 cursor-pointer whitespace-nowrap">
            <Upload className="w-4 h-4" />
            {uploading ? 'Indexing PDF...' : 'Upload PDF / Document'}
            <input
              type="file"
              accept=".pdf,.txt,.md,application/pdf,text/plain"
              onChange={handleUploadDoc}
              disabled={uploading}
              className="sr-only"
            />
          </label>

          {documents.length > 0 && (
            <select
              value={selectedId}
              disabled={working || uploading}
              onChange={(e) => {
                setDocumentId(e.target.value);
              }}
              aria-label="Select document"
              className="px-3.5 py-2.5 rounded-xl border-2 border-rule bg-surface text-sm font-semibold"
            >
              {!selectedId && <option value="">Choose a document</option>}
              {documents.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} · {d.pageCount} pg · {d.id.slice(-5)}
                </option>
              ))}
            </select>
          )}
        </div>

        {activeDoc && (
          <div className="flex items-center gap-4 text-xs font-mono text-muted">
            <span>
              {activeDoc.chunkCount ?? 0} chunk(s) ·{' '}
              {activeDoc.hasVectorEmbeddings
                ? activeDoc.vectorChunkCount !== undefined && activeDoc.vectorChunkCount < (activeDoc.chunkCount ?? 0)
                  ? `Semantic search on ${activeDoc.vectorChunkCount} passages · lexical search on all`
                  : 'Semantic and lexical search'
                : 'Lexical search'}
            </span>
            <button
              type="button"
              disabled={working || uploading}
              onClick={() => handleDeleteDoc(activeDoc.id)}
              className="text-danger font-bold hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete
            </button>
          </div>
        )}
      </div>

      {embedProgress && (
        <TaskProgress
          label={embedProgress.label}
          detail={embedProgress.detail}
          progress={embedProgress.value}
          status={embedProgress.status}
          variant="teal"
        />
      )}

      {error && (
        <div role="alert" className="p-4 rounded-xl border-2 border-danger bg-danger-tint text-sm font-medium text-danger">
          {error}
        </div>
      )}

      {loading ? (
        <div className="comic-panel rounded-2xl p-8 bg-surface animate-pulse h-64" />
      ) : !activeDoc ? (
        <div className="comic-panel rounded-2xl p-10 bg-surface text-center">
          <FileSearch className="w-10 h-10 mx-auto text-ink mb-3" />
          <h2 className="font-display text-xl font-extrabold mb-2">
            {documents.length ? 'Choose a source document' : 'Upload your first document'}
          </h2>
          <p className="text-sm text-muted max-w-md mx-auto">
            Upload a PDF, Markdown, or text file above to extract passages, compute
            vector embeddings, and ask grounded questions with source citations.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Source Citation PDF Viewer */}
          <div className="lg:col-span-6">
            <SourceCitationViewer
              document={activeDoc}
              currentPage={currentPage}
              onPageChange={page => {setCurrentPage(page);setSelectedPassage('');setExplanationText('');setTranslationText('');}}
              activeCitations={qaHistory[activeAnswerIdx]?.citations ?? (selectedCitation ? [selectedCitation] : [])}
              selectedCitation={selectedCitation}
              onSelectCitation={setSelectedCitation}
              onExplainSelection={handleCaptureBrowserSelection}
            />
          </div>

          {/* RAG Tools Panel */}
          <div className="lg:col-span-6 comic-panel rounded-2xl p-5 bg-surface space-y-5">
            {/* Tool Mode Tabs */}
            <div className="flex flex-wrap gap-1.5 p-1 bg-inset border-2 border-rule rounded-xl">
              {[
                { id: 'qa' as RagToolTab, label: 'Ask Document', icon: FileSearch },
                { id: 'summary' as RagToolTab, label: 'Summarize', icon: BookOpen },
                { id: 'translate' as RagToolTab, label: 'Translate', icon: Languages },
                { id: 'questions' as RagToolTab, label: 'Generate Q&A', icon: HelpCircle },
                { id: 'explain' as RagToolTab, label: 'Explain Text', icon: Sparkles },
              ].map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={toolTab === t.id}
                    onClick={() => setToolTab(t.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                      toolTab === t.id
                        ? 'dm-gradient text-white border border-rule'
                        : 'text-muted hover:text-ink'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {t.label}
                  </button>
                );
              })}
            </div>

            <p className="source-scope">{toolTab === 'translate' ? selectedPassage.trim() ? 'Source · selected passage' : `Source · page ${currentPage}` : toolTab === 'explain' ? 'Source · selected passage' : toolTab === 'questions' && activeDoc.charCount > 18000 ? 'Source · first 18,000 characters' : 'Source · whole document'}</p>
            {toolTab === 'qa' && (
              <div className="space-y-4">
                <form onSubmit={handleAsk} className="flex gap-2.5">
                  <input
                    type="text"
                    aria-label="Document question"
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    placeholder="Ask a grounded question about this document..."
                    className="flex-1 px-4 py-2.5 rounded-xl border-2 border-rule bg-surface text-sm focus:outline-none focus:ring-2 focus:ring-teal-ink"
                  />
                  <button
                    type="submit"
                    disabled={working || !question.trim()}
                    className="comic-btn dm-ai-action text-white font-display font-bold text-xs px-5 py-2.5 rounded-xl inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {working ? 'Searching...' : 'Ask'}
                  </button>
                </form>

                {qaHistory.length === 0 ? (
                  <p className="text-xs text-muted py-4">
                    Answers are strictly grounded in retrieved document chunks. Click any
                    source citation below an answer to jump to the exact page and
                    highlight the passage in the PDF viewer.
                  </p>
                ) : (
                  <div className="space-y-4 max-h-[500px] overflow-y-auto pr-1">
                    {qaHistory.map((item, idx) => (
                      <div
                        key={idx}
                        className="p-4 rounded-xl border-2 border-rule bg-surface space-y-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="font-display font-bold text-sm">
                            Q: {item.question}
                          </p>
                          <span
                            className={`text-[11px] font-mono font-bold shrink-0 ${
                              item.grounded ? 'text-teal-ink' : 'text-danger'
                            }`}
                          >
                            {item.grounded ? 'Source verified' : 'Insufficient Context'}
                          </span>
                        </div>
                        <p className="text-sm text-muted whitespace-pre-wrap leading-relaxed">
                          {renderAnswerWithInlineCitations(
                            item.answer,
                            item.citations,
                            idx
                          )}
                        </p>
                        {item.citations.length > 0 && (
                          <div className="pt-2 border-t border-rule space-y-2">
                            <p className="text-[11px] font-mono font-bold text-muted">
                              Source Citations (click to navigate & highlight in PDF)
                            </p>
                            {item.citations.slice(0, 4).map((c) => {
                              const isSelected =
                                activeAnswerIdx === idx &&
                                selectedCitation?.index === c.index;
                              return (
                                <button
                                  key={c.index}
                                  type="button"
                                  onClick={() => handleJumpToCitation(idx, c)}
                                  className={`w-full text-left p-2.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                                    isSelected
                                      ? 'dm-gradient-soft border-2 border-rule'
                                      : 'bg-inset border-rule hover:bg-selected hover:border-rule'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2 mb-1">
                                    <span className="font-mono text-[11px] font-bold text-teal-ink tabular-nums">
                                      Passage #{c.index + 1} · Page {c.pageEstimate}
                                      {c.cited ? ' · Cited' : ''}
                                    </span>
                                    <span className="font-mono text-[11px] font-bold text-teal-ink shrink-0">
                                      {isSelected
                                        ? 'Viewing passage'
                                        : `Go to Page ${c.pageEstimate} →`}
                                    </span>
                                  </div>
                                  <p className="text-muted line-clamp-2">
                                    {c.highlightPassage || c.text}
                                  </p>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {toolTab === 'summary' && (
              <div className="space-y-4">
                <button
                  type="button"
                  disabled={working}
                  onClick={handleSummarize}
                  className="comic-btn bg-action text-white font-display font-bold text-xs px-5 py-2.5 rounded-xl inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <Sparkles className="w-4 h-4" />
                  {working ? 'Summarizing...' : 'Summarize document'}
                </button>
                {summaryText && (
                  <div className="p-4 rounded-xl border-2 border-rule bg-surface text-sm leading-relaxed whitespace-pre-wrap">
                    {summaryText}
                  </div>
                )}
              </div>
            )}

            {toolTab === 'translate' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-2 text-sm">From
                    <select value={sourceLang} onChange={e=>setSourceLang(e.target.value)}
                      className="px-3 py-2 rounded-lg border-2 border-rule bg-surface text-sm font-medium">
                      {['auto','English','Spanish','French','German','Hindi','Japanese','Portuguese'].map(lang=><option key={lang} value={lang}>{lang==='auto'?'Detect language':lang}</option>)}
                    </select>
                  </label>
                  <label className="inline-flex items-center gap-2 text-sm">To
                  <select
                    aria-label="Translation language"
                    value={targetLang}
                    onChange={(e) => setTargetLang(e.target.value)}
                    className="px-3 py-2 rounded-lg border-2 border-rule bg-surface text-sm font-medium"
                  >
                    <option value="English">English</option>
                    <option value="Spanish">Spanish</option>
                    <option value="French">French</option>
                    <option value="German">German</option>
                    <option value="Hindi">Hindi</option>
                    <option value="Japanese">Japanese</option>
                    <option value="Portuguese">Portuguese</option>
                  </select></label>
                  <button
                    type="button"
                    disabled={working || !(selectedPassage.trim() || activeDoc.pages?.[currentPage-1]?.text.trim())}
                    onClick={handleTranslate}
                    className="comic-btn dm-gradient text-white font-display font-bold text-xs px-5 py-2.5 rounded-xl cursor-pointer disabled:opacity-60"
                  >
                    {working
                      ? 'Translating...'
                      : selectedPassage.trim()
                      ? 'Translate Highlighted Passage'
                      : 'Translate current page'}
                  </button>
                </div>
                {translationText && (
                  <div className="p-4 rounded-xl border-2 border-rule bg-surface text-sm leading-relaxed whitespace-pre-wrap">
                    {translationText}
                  </div>
                )}
              </div>
            )}

            {toolTab === 'questions' && (
              <div className="space-y-4">
                <button
                  type="button"
                  disabled={working}
                  onClick={handleGenerateQuestions}
                  className="comic-btn dm-gradient text-white font-display font-bold text-xs px-5 py-2.5 rounded-xl inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <HelpCircle className="w-4 h-4" />
                  {working ? 'Generating Q&A...' : 'Generate questions'}
                </button>
                <div className="space-y-3">
                  {generatedQuestions.map((item, idx) => (
                    <div
                      key={idx}
                      className="p-4 rounded-xl border-2 border-rule bg-surface space-y-1.5"
                    >
                      <p className="font-display font-bold text-sm">
                        {idx + 1}. {item.question}
                      </p>
                      <p className="text-xs text-muted leading-relaxed">
                        {item.suggestedAnswer}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {toolTab === 'explain' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-bold mb-1.5">
                    Selected / Pasted Passage
                  </label>
                  <textarea
                    rows={3}
                    aria-label="Selected source passage"
                    value={selectedPassage}
                    onChange={(e) => setSelectedPassage(e.target.value)}
                    placeholder="Highlight text in the left viewer or paste a sentence here..."
                    className="w-full p-3 rounded-xl border-2 border-rule bg-surface text-sm"
                  />
                </div>
                <button
                  type="button"
                  disabled={working || !selectedPassage.trim()}
                  onClick={handleExplainSelection}
                  className="comic-btn dm-ai-action text-white font-display font-bold text-xs px-5 py-2.5 rounded-xl inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <Sparkles className="w-4 h-4" />
                  {working ? 'Explaining...' : 'Explain Selected Passage'}
                </button>
                {explanationText && (
                  <div className="p-4 rounded-xl border-2 border-rule bg-surface text-sm leading-relaxed whitespace-pre-wrap">
                    {explanationText}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
