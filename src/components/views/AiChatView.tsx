import React, { useEffect, useRef, useState } from 'react';
import {
  Bot,
  MessageSquarePlus,
  Paperclip,
  Send,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import {
  ChartOutput, ChartConfig, RetrievedChunk,
  ChatMessageItem,
  ChatSessionItem,
  DatasetItem,
  DbConnectionItem,
  DocumentItem,
  SqlExecutionResult,
} from '../../types/datamind';
import { formatAgentLabel, formatShortDate } from '../ComicPrimitives';
import { ChartRenderer } from '../ChartRenderer';
import { useToast } from '../ToastProvider';

import {useWorkspace} from '../../lib/workspace';
import {stageCleaningDraft, stageSqlDraft, stageChartDraft, stageSourceCitation} from '../../lib/toolDrafts';
import type {CleaningOptions} from '../../../server/agents/cleaningAgent';
import './intelligence.css';

export function AiChatView() {
  const { toast } = useToast();
  const [sessions, setSessions] = useState<ChatSessionItem[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>('');
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [datasets, setDatasets] = useState<DatasetItem[]>([]);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [connections, setConnections] = useState<DbConnectionItem[]>([]);

  const ws = useWorkspace();
  const {datasetId: attachDatasetId, selectDataset: setAttachDatasetId, documentId: attachDocumentId,
    setDocumentId: setAttachDocumentId, connectionId: attachConnId, setConnectionId: setAttachConnId} = ws;
  const pending = useRef<AbortController | null>(null);
  const activeLoad = useRef(0);
  const [assetsReady,setAssetsReady] = useState(false);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const loadWorkspaceAssets = async (openRecent = false) => {
    try {
      const [sessRes, dsRes, docRes, dbRes] = await Promise.all([
        apiFetch<{ sessions: ChatSessionItem[] }>('/chat/sessions'),
        apiFetch<{ datasets: DatasetItem[] }>('/datasets'),
        apiFetch<{ documents: DocumentItem[] }>('/documents'),
        apiFetch<{ connections: DbConnectionItem[] }>('/sql/connections'),
      ]);
      setSessions(sessRes.sessions);
      setDatasets(dsRes.datasets);
      setDocuments(docRes.documents);
      setConnections(dbRes.connections);

      setAssetsReady(true);
      if (openRecent && sessRes.sessions[0]) {
        setActiveSessionId(sessRes.sessions[0].id);
        await loadMessages(sessRes.sessions[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load chat workspace');
    }
  };

  const loadMessages = async (sessionId: string) => {
    const loading = ++activeLoad.current;
    setError(null);
    setMessages([]);
    try {
      const res = await apiFetch<{ messages: ChatMessageItem[] }>(
        `/chat/sessions/${sessionId}/messages`
      );
      if (loading === activeLoad.current) setMessages(res.messages);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load messages');
    }
  };

  useEffect(() => {
    loadWorkspaceAssets(!ws.chatDraft);
    return () => { pending.current?.abort(); ++activeLoad.current; };
  }, []);
  useEffect(() => {
    if (ws.chatDraft) { setInput(ws.chatDraft); ws.setChatDraft(''); }
  }, [ws.chatDraft]);
  useEffect(() => {
    if (ws.refreshKey) void loadWorkspaceAssets(false);
  }, [ws.refreshKey]);

  useEffect(() => {
    const feed = endRef.current?.parentElement;
    if (feed) feed.scrollTop = feed.scrollHeight;
  }, [messages, sending]);

  const handleNewChat = () => {
    ++activeLoad.current;
    setInput('');
    setActiveSessionId('');
    setMessages([]);
    setError(null);
  };

  const handleDeleteSession = async (id: string) => {
    if (!confirm('Delete this thread and its saved messages?')) return;
    try { await apiFetch(`/chat/sessions/${id}`, { method: 'DELETE' }); }
    catch (err) {setError(err instanceof Error ? err.message : 'Could not delete this thread.'); return;}
    if (activeSessionId === id) {
      setActiveSessionId('');
      setMessages([]);
    }
    await loadWorkspaceAssets();
  };

  const handleQuickAttachUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingFile(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('file', file);
      if (file.name.toLowerCase().endsWith('.csv')) {
        const res = await apiFetch<{ dataset: DatasetItem }>('/datasets/upload', {
          method: 'POST',
          body: form,
        });
        ws.refresh();
        setAttachDatasetId(res.dataset.id);
        toast.success('CSV Attached', `Uploaded and attached "${res.dataset.name}".`);
      } else {
        const res = await apiFetch<{ document: DocumentItem }>('/documents/upload', {
          method: 'POST',
          body: form,
        });
        ws.refresh();
        setAttachDocumentId(res.document.id);
        toast.success('Document Attached', `Indexed and attached "${res.document.name}".`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Attachment upload failed';
      setError(msg);
      toast.error('Attachment Upload Failed', msg);
    } finally {
      setUploadingFile(false);
      e.target.value = '';
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || sending) return;
    const text = input.trim();
    setInput('');
    setError(null);
    setSending(true);
    const controller = new AbortController();
    pending.current = controller;

    const optimisticUserMsg: ChatMessageItem = {
      id: `temp_${Date.now()}`,
      role: 'user',
      content: text,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUserMsg]);

    try {
      const res = await apiFetch<{
        sessionId: string;
        userMessage: ChatMessageItem;
        assistantMessage: ChatMessageItem;
      }>('/chat/send', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({
          version: ws.version,
          sessionId: activeSessionId || undefined,
          message: text,
          datasetId: attachDatasetId || undefined,
          documentId: attachDocumentId || undefined,
          connectionId: attachConnId || undefined,
        }),
      });

      setActiveSessionId(res.sessionId);
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== optimisticUserMsg.id),
        res.userMessage,
        res.assistantMessage,
      ]);
      const sessRes = await apiFetch<{ sessions: ChatSessionItem[] }>('/chat/sessions');
      setSessions(sessRes.sessions);
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUserMsg.id));
      setInput(text);
      const msg = controller.signal.aborted ? 'Request cancelled. Your draft is ready to edit or resend.' : err instanceof Error ? err.message : 'Orchestrator request failed';
      setError(msg);
      if (!controller.signal.aborted) toast.error('Analysis unsuccessful', msg);
    } finally {
      pending.current = null;
      setSending(false);
    }
  };

  return (
    <div className="intelligence-surface chat-workspace grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Chat Sessions Sidebar */}
      <div className="lg:col-span-3 comic-panel rounded-2xl p-4 bg-surface space-y-4">
        <button
          type="button"
          disabled={sending || uploadingFile}
          onClick={handleNewChat}
          className="w-full comic-btn dm-gradient text-white font-display font-bold text-xs py-2.5 px-4 rounded-xl flex items-center justify-center gap-2 cursor-pointer"
        >
          <MessageSquarePlus className="w-4 h-4" />
          New Analysis Thread
        </button>

        <div className="space-y-1.5 max-h-[520px] overflow-y-auto">
          {sessions.length === 0 ? (
            <p className="text-xs text-muted p-2">
              No saved threads yet. Start typing to route a task through the AI
              Orchestrator.
            </p>
          ) : (
            sessions.map((s) => (
              <div
                key={s.id}
                className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border-2 cursor-pointer ${
                  activeSessionId === s.id
                    ? 'border-rule dm-gradient-soft'
                    : 'border-transparent hover:bg-inset'
                }`}
              >
                <button
                  type="button"
                  disabled={sending || uploadingFile}
                  onClick={() => {
                    setActiveSessionId(s.id);
                    loadMessages(s.id);
                  }}
                  className="text-left flex-1 min-w-0 cursor-pointer"
                >
                  <p className="text-xs font-bold truncate">{s.title}</p>
                  <p className="text-[11px] text-muted">
                    {formatShortDate(s.updated_at)}
                  </p>
                </button>
                <button
                  type="button"
                  disabled={sending || uploadingFile}
                  onClick={() => handleDeleteSession(s.id)}
                  aria-label="Delete thread"
                  className="text-muted hover:text-danger p-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Main Chat Panel */}
      <div className="lg:col-span-9 comic-panel rounded-2xl bg-surface flex flex-col h-[700px]">
        {/* Attachment Toolbar */}
        <div className="p-4 border-b-2 border-rule bg-inset rounded-t-2xl flex flex-wrap items-center gap-3">
          <span className="text-xs font-mono font-bold text-muted flex items-center gap-1.5">
            <Paperclip className="w-3.5 h-3.5" />
            Context:
          </span>

          <select
            value={attachDatasetId}
            onChange={(e) => setAttachDatasetId(e.target.value)}
            disabled={sending || uploadingFile}
            aria-label="Attach CSV dataset"
            className="px-2.5 py-1.5 rounded-lg border border-rule bg-surface text-xs max-w-[190px]"
          >
            <option value="">Choose dataset</option>
            {datasets.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} (ID {d.id.slice(-5)})
              </option>
            ))}
          </select>

          {attachDatasetId && <select aria-label="Dataset version" value={ws.version} disabled={sending}
            onChange={e => ws.setVersion(e.target.value as 'original'|'cleaned')}>
            <option value="original">Original CSV</option>
            <option value="cleaned" disabled={!datasets.find(d=>d.id===attachDatasetId)?.hasCleaned}>Cleaned CSV</option>
          </select>}
          <select
            value={attachConnId}
            onChange={(e) => setAttachConnId(e.target.value)}
            disabled={sending || uploadingFile}
            aria-label="Attach SQL connection"
            className="px-2.5 py-1.5 rounded-lg border border-rule bg-surface text-xs max-w-[190px]"
          >
            <option value="">Choose database</option>
            {connections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} (ID {c.id.slice(-5)})
              </option>
            ))}
          </select>

          <select
            value={attachDocumentId}
            onChange={(e) => setAttachDocumentId(e.target.value)}
            disabled={sending || uploadingFile}
            aria-label="Attach document"
            className="px-2.5 py-1.5 rounded-lg border border-rule bg-surface text-xs max-w-[190px]"
          >
            <option value="">Choose document</option>
            {documents.map((doc) => (
              <option key={doc.id} value={doc.id}>
                {doc.name} (ID {doc.id.slice(-5)})
              </option>
            ))}
          </select>

          <label className="ml-auto comic-btn bg-surface text-ink text-xs font-bold px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            {uploadingFile ? 'Uploading...' : 'Attach File'}
            <input
              type="file"
              accept=".csv,.pdf,.txt,.md"
              onChange={handleQuickAttachUpload}
              disabled={uploadingFile || sending}
              className="sr-only"
            />
          </label>
        </div>

        {/* Messages Feed */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center max-w-lg mx-auto">
              <div className="w-12 h-12 rounded-2xl border-2 border-rule dm-gradient flex items-center justify-center mb-4">
                <Bot className="w-6 h-6 text-white" />
              </div>
              <h2 className="font-display text-xl font-extrabold mb-2">
                What would you like to analyze?
              </h2>
              <p className="text-sm text-muted mb-5">
                Choose a source above to explore a dataset, draft a query, or ask about a document.
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                {[
                  'Clean my uploaded dataset and remove duplicate records.',
                  'Show monthly revenue by region using a line chart.',
                  'Find the top five customers from my database.',
                  'Summarize the uploaded PDF report.',
                ].map((example) => (
                  <button
                    key={example}
                    type="button"
                    onClick={() => setInput(example)}
                    className="text-xs font-medium px-3 py-2 rounded-xl border-2 border-rule bg-surface hover-dm-soft cursor-pointer text-left"
                  >
                    {example}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${
                  msg.role === 'user' ? 'items-end' : 'items-start'
                }`}
              >
                <div
                  className={`max-w-[92%] lg:max-w-[85%] rounded-2xl border-2 border-rule p-4 ${
                    msg.role === 'user'
                      ? 'dm-gradient text-white'
                      : 'bg-surface text-ink'
                  }`}
                >
                  {msg.role === 'assistant' && (
                    <p className="text-[11px] font-mono font-bold text-teal-ink mb-1.5">
                      {formatAgentLabel(msg.agentUsed)}
                    </p>
                  )}
                  <p className="text-sm whitespace-pre-wrap leading-relaxed">
                    {msg.content}
                  </p>

                  {msg.artifact && (() => {
                    const {type, data} = msg.artifact;
                    const id = String(data.datasetId || data.documentId || data.connectionId || '');
                    if (!id) return null;
                    const list = type === 'rag' ? documents : type === 'sql' ? connections : datasets;
                    if (assetsReady && !list.some(item => item.id === id)) return <p className="source-scope">Source no longer available · saved result</p>;
                    const tab = type === 'rag' ? 'documents' : type === 'sql' ? 'sql' : type === 'profile' ? 'profiler' : type === 'chart' ? 'visualization' : 'cleaning';
                    const label = {documents: 'Open source document', sql:'Review query in SQL Assistant', profiler:'Inspect profile', visualization:'Open chart in builder', cleaning: type === 'cleaning_plan' ? 'Review proposed cleaning rules' : 'Open cleaned dataset'}[tab];
                    return <button className="artifact-link" type="button" onClick={() => {
                      if (tab === 'cleaning' && type === 'cleaning_plan' && data.options) stageCleaningDraft(id,data.options as CleaningOptions);
                      if (tab === 'sql' && typeof data.sql === 'string') stageSqlDraft(id,data.sql);
                      if (tab === 'visualization' && data.config) stageChartDraft(id,data.config as ChartConfig);
                      if (['profiler','visualization','cleaning'].includes(tab)) ws.selectDataset(id,data.version === 'cleaned' || type === 'cleaning' ? 'cleaned' : 'original');
                      ws.navigate(tab,id);
                    }}>{label} ↗</button>;
                  })()}
                  {msg.artifact?.type === 'rag' && Array.isArray(msg.artifact.data.citations) &&
                    documents.some(doc => doc.id === msg.artifact?.data.documentId) && (
                      <div className="chat-citations">{(msg.artifact.data.citations as RetrievedChunk[]).filter(c => c.cited && c.highlightPassage).map(c =>
                        <button type="button" key={c.index} onClick={() => {
                          const id = String(msg.artifact!.data.documentId);
                          stageSourceCitation(id,c); ws.navigate('documents',id);
                        }}>Page {c.pageEstimate} · “{c.highlightPassage}”</button>
                      )}</div>)}
                  {/* Inline Agent Artifacts */}
                  {msg.artifact?.type === 'chart' &&
                    Boolean(msg.artifact.data?.output) && (
                      <div className="mt-4 pt-4 border-t border-rule">
                        <ChartRenderer
                          output={msg.artifact.data.output as ChartOutput}
                          height={280}
                        />
                      </div>
                    )}

                  {msg.artifact?.type === 'cleaning' && (
                    <div className="mt-3 p-3 rounded-xl bg-inset border border-rule text-xs font-mono space-y-1">
                      <p className="font-bold">
                        Quality: {String(msg.artifact.data.beforeQuality)}% →{' '}
                        {String(msg.artifact.data.afterQuality)}% · Rows:{' '}
                        {String(msg.artifact.data.beforeRows)} →{' '}
                        {String(msg.artifact.data.afterRows)}
                      </p>
                    </div>
                  )}

                  {msg.artifact?.type === 'sql' && (
                    <div className="mt-3 space-y-2">
                      {Boolean(msg.artifact.data.sql) && (
                        <pre className="p-3 rounded-xl bg-code text-code-ink text-xs font-mono overflow-x-auto">
                          {String(msg.artifact.data.sql)}
                        </pre>
                      )}
                      {Boolean(msg.artifact.data.result) && (() => {
                        const res = msg.artifact.data.result as SqlExecutionResult;
                        if (!res.rows || res.rows.length === 0) return null;
                        return (
                          <div className="overflow-x-auto max-h-56 border border-rule rounded-xl">
                            <table className="w-full text-left text-xs font-mono">
                              <thead className="bg-inset border-b border-rule">
                                <tr>
                                  {res.columns.map((c) => (
                                    <th key={c} className="py-1.5 px-2.5">
                                      {c}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-rule">
                                {res.rows.slice(0, 15).map((r, i) => (
                                  <tr key={i}>
                                    {res.columns.map((c) => (
                                      <td key={c} className="py-1.5 px-2.5 tabular-nums">
                                        {String(r[c] ?? 'NULL')}
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
              </div>
            ))
          )}

          {sending && (
            <div role="status" className="flex items-start">
              <div className="rounded-2xl border-2 border-rule bg-selected px-4 py-3 text-xs font-mono font-bold">
                Analyzing your request…
              </div>
            </div>
          )}
          <div ref={endRef} />
        </div>

        {error && (
          <div role="status" className="mx-4 mb-2 p-3 rounded-xl border-2 border-danger bg-danger-tint text-xs font-medium text-danger">
            {error}
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={handleSend}
          className="p-4 border-t-2 border-rule bg-surface rounded-b-2xl flex gap-3"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            aria-label="Message to analyst assistant" disabled={sending}
            placeholder="Describe a cleaning, chart, SQL, or PDF task..."
            className="flex-1 px-4 py-2.5 rounded-xl border-2 border-rule bg-inset text-sm focus:outline-none focus:ring-2 focus:ring-teal-ink"
          />
          {sending && <button type="button" className="artifact-link" onClick={() => pending.current?.abort()}>Cancel</button>}
          <button
            type="submit"
            disabled={sending || !input.trim() || uploadingFile}
            className="comic-btn dm-ai-action text-white font-display font-bold text-xs px-5 py-2.5 rounded-xl inline-flex items-center gap-2 cursor-pointer disabled:opacity-60 whitespace-nowrap"
          >
            <Send className="w-4 h-4" />
            {error && input ? 'Send again' : 'Send'}
          </button>
        </form>
      </div>
    </div>
  );
}
