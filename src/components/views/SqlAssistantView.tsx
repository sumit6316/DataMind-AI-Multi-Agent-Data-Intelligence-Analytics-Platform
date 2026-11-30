import React, { useEffect, useState, useRef } from 'react';
import {
  CheckCircle2,
  Database,
  Download,
  Play,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import Papa from 'papaparse';
import { useWorkspace } from '../../lib/workspace';
import { datasetCaption } from '../../lib/useDatasets';
import { takeSqlDraft } from '../../lib/toolDrafts';
import { apiFetch } from '../../lib/api';
import {
  DatasetItem,
  DbConnectionItem,
  SqlExecutionResult,
} from '../../types/datamind';
import { useToast } from '../ToastProvider';

export function SqlAssistantView({
  initialConnId,
}: {
  initialConnId?: string;
}) {
  const { toast } = useToast();
  const {datasetId,selectDataset,version,setVersion,connectionId,setConnectionId,refresh} = useWorkspace();
  const [saving,setSaving]=useState(false);
  const [page,setPage]=useState(0);
  const activeRequest=useRef<AbortController | null>(null);
  const [connections, setConnections] = useState<DbConnectionItem[]>([]);
  const [datasets, setDatasets] = useState<DatasetItem[]>([]);
  const selectedConnId = connectionId || initialConnId || '';
  const setSelectedConnId = setConnectionId;
  const [question, setQuestion] = useState('');
  const [sqlText, setSqlText] = useState('');
  const [targetDialect,setTargetDialect]=useState('');
  const [translation,setTranslation]=useState('');
  const [reviewing,setReviewing]=useState(false);
  const [explanation, setExplanation] = useState('');
  const [optimizationTips, setOptimizationTips] = useState<string[]>([]);
  const [isValidReadOnly, setIsValidReadOnly] = useState(true);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [execResult, setExecResult] = useState<SqlExecutionResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Add connection modal/panel state
  const [showAddPanel, setShowAddPanel] = useState<'none' | 'csv' | 'external'>('none');
  const csvToConvert = datasetId || datasets[0]?.id || '';
  const [tableNameInput, setTableNameInput] = useState('');
  const [extForm, setExtForm] = useState({
    name: '',
    dbType: 'postgresql',
    host: '',
    port: 5432,
    databaseName: '',
    username: 'readonly_analyst',
    schemaText:
      'CREATE TABLE sales (id INT PRIMARY KEY, region TEXT, amount NUMERIC, sale_date DATE);',
  });

  const loadAll = async (pickId?: string) => {
    setLoading(true);
    try {
      const [connRes, dsRes] = await Promise.all([
        apiFetch<{ connections: DbConnectionItem[] }>('/sql/connections'),
        apiFetch<{ datasets: DatasetItem[] }>('/datasets'),
      ]);
      setConnections(connRes.connections);
      setDatasets(dsRes.datasets);
      const id = connRes.connections.find(c => c.id === (pickId || selectedConnId))?.id ?? connRes.connections[0]?.id ?? '';
      setSelectedConnId(id);
      if (!datasetId && dsRes.datasets[0]) selectDataset(dsRes.datasets[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load SQL connections');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll(initialConnId);
  }, [initialConnId]);

  useEffect(() => {
    setTargetDialect(''); setTranslation('');
    setExecResult(null); setExplanation(''); setOptimizationTips([]); setError(null); setValidationError(null);
    setSqlText(takeSqlDraft(selectedConnId) ?? '');
    return () => activeRequest.current?.abort();
  },[selectedConnId]);
  const activeConn = connections.find((c) => c.id === selectedConnId) ?? null;

  async function reviewQuery() {
    if(!activeConn || !sqlText.trim()) return;
    const controller=new AbortController(); activeRequest.current?.abort(); activeRequest.current=controller;
    setReviewing(true);setValidationError(null);setTranslation('');
    try {
      const result=await apiFetch<{sql:string;source:string;target:string;parser:string;explanation:string}>('/sql/review',{
        method:'POST',signal:controller.signal,body:JSON.stringify({connectionId:activeConn.id,sql:sqlText,targetDialect:targetDialect || activeConn.dbType}),
      });
      if(controller.signal.aborted)return;
      if(result.source===result.target) setSqlText(result.sql);
      else setTranslation(result.sql);
      setExplanation(result.explanation);
      toast.success('Query checked',result.source===result.target && result.parser==='sqlite' ? 'Validated against the local schema. Install SQLGlot for pretty printing.' : 'Validated against the selected schema.');
    }catch(e){if(!controller.signal.aborted)setValidationError(e instanceof Error?e.message:'SQL review failed.');}
    finally{setReviewing(false);}
  }

  const handleGenerateSql = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConn || !question.trim()) return;
    const controller = new AbortController(); activeRequest.current = controller;
    setGenerating(true);
    setError(null);
    setValidationError(null);
    try {
      const res = await apiFetch<{
        sql: string;
        explanation: string;
        optimizationTips: string[];
        isValidReadOnly: boolean;
        validationError?: string;
      }>('/sql/generate', {
        signal: controller.signal,
        method: 'POST',
        body: JSON.stringify({
          connectionId: activeConn.id,
          question: question.trim(),
        }),
      });
      if (controller.signal.aborted) return;
      setSqlText(res.sql); setExecResult(null); setTranslation('');
      setExplanation(res.explanation);
      setOptimizationTips(res.optimizationTips || []);
      setIsValidReadOnly(res.isValidReadOnly);
      if (!res.isValidReadOnly && res.validationError) {
        setValidationError(res.validationError);
        toast.error('SQL Validation Blocked', res.validationError);
      } else {
        toast.success('SQL Generated', 'Read-only query is ready to execute.');
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      const msg = err instanceof Error ? err.message : 'SQL generation failed';
      setError(msg);
      toast.error('SQL Generation Failed', msg);
    } finally {
      setGenerating(false);
    }
  };

  const handleExecuteSql = async () => {
    if (!activeConn || !sqlText.trim()) return;
    const controller = new AbortController(); activeRequest.current = controller;
    setExecResult(null); setExecuting(true);
    setError(null);
    try {
      const res = await apiFetch<{ result: SqlExecutionResult }>('/sql/execute', {
        signal:controller.signal,
        method: 'POST',
        body: JSON.stringify({
          connectionId: activeConn.id,
          sql: sqlText.trim(),
        }),
      });
      if (controller.signal.aborted) return;
      setExecResult(res.result); setPage(0); refresh();
      toast.success(
        'Query Executed',
        `Returned ${res.result.rowCount} row(s) in ${res.result.executionMs}ms.`
      );
    } catch (err) {
      if (controller.signal.aborted) return;
      const msg = err instanceof Error ? err.message : 'Query execution failed';
      setError(msg);
      toast.error('Database Query Error', msg);
    } finally {
      setExecuting(false);
    }
  };

  const handleConvertCsv = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!csvToConvert || saving) return;
    setSaving(true); setError(null);
    try {
      const res = await apiFetch<{ connection: DbConnectionItem }>(
        '/sql/connections/from-dataset',
        {
          method: 'POST',
          body: JSON.stringify({
            datasetId: csvToConvert,
            version: datasets.find(d=>d.id===csvToConvert)?.hasCleaned ? version : 'original',
            tableName: tableNameInput.trim() || undefined,
          }),
        }
      );
      setShowAddPanel('none');
      setTableNameInput('');
      toast.success('SQL Table Created', `Registered "${res.connection.name}".`);
      await loadAll(res.connection.id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not register CSV table';
      setError(msg);
      toast.error('CSV Table Registration Failed', msg);
    } finally {setSaving(false);}
  };

  const handleAddExternal = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiFetch<{ connection: DbConnectionItem }>(
        '/sql/connections/external',
        {
          method: 'POST',
          body: JSON.stringify(extForm),
        }
      );
      setShowAddPanel('none');
      toast.success('Schema saved', `Saved "${res.connection.name}".`);
      await loadAll(res.connection.id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save connection';
      setError(msg);
      toast.error('Connection Save Failed', msg);
    }
  };

  const handleDeleteConn = async (id: string) => {
    if (!window.confirm('Remove this saved SQL connection?')) return;
    try {
      await apiFetch(`/sql/connections/${id}`, { method: 'DELETE' });
      setSelectedConnId('');
      setExecResult(null);
      toast.info('Connection Removed', 'Database connection deleted.');
      await loadAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Delete failed';
      setError(msg);
      toast.error('Delete Failed', msg);
    }
  };

  const handleExportResultsCsv = () => {
    if (!execResult || execResult.rows.length === 0) return;
    const blob = new Blob([Papa.unparse(execResult.rows,{columns:execResult.columns})], {type:'text/csv;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sql_query_results.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6 data-workflow">
      {/* Connection Bar */}
      <div className="comic-panel rounded-2xl p-5 bg-surface flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          {connections.length > 0 && (
            <select
              value={selectedConnId}
              onChange={(e) => {
                setSelectedConnId(e.target.value);
                setExecResult(null);
                setSqlText('');
                setExplanation('');
              }}
              aria-label="Select database connection"
              className="px-3.5 py-2.5 rounded-xl border-2 border-rule bg-surface text-sm font-semibold"
            >
              {connections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.dbType})
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() =>
              setShowAddPanel(showAddPanel === 'csv' ? 'none' : 'csv')
            }
            className="comic-btn dm-gradient text-white font-display font-bold text-xs px-4 py-2.5 rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            CSV to SQL Table
          </button>

          <button
            type="button"
            onClick={() =>
              setShowAddPanel(showAddPanel === 'external' ? 'none' : 'external')
            }
            className="comic-btn bg-surface text-ink font-display font-bold text-xs px-4 py-2.5 rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Database className="w-4 h-4" />
            Configure External Schema
          </button>
        </div>

        <div className="flex items-center gap-3 text-xs font-mono text-teal-ink">
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span>Read-only queries</span>
          {activeConn && (
            <button
              type="button"
              onClick={() => handleDeleteConn(activeConn.id)}
              className="text-danger hover:underline inline-flex items-center gap-1 ml-2 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Remove
            </button>
          )}
        </div>
      </div>

      {/* Add CSV-to-SQL Panel */}
      {showAddPanel === 'csv' && (
        <form
          onSubmit={handleConvertCsv}
          className="comic-panel rounded-2xl p-6 dm-gradient-soft space-y-4"
        >
          <h2 className="font-display text-lg font-extrabold">
            Create a table from CSV
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="sql-csv-source" className="block text-xs font-bold mb-1">Source dataset</label>
              <select
                value={csvToConvert}
                onChange={(e) => selectDataset(e.target.value)} id="sql-csv-source"
                className="w-full px-3 py-2 rounded-lg border-2 border-rule bg-surface text-sm"
              >
                {datasets.map((d) => (
                  <option key={d.id} value={d.id}>
                    {datasetCaption(d)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="sql-table-name" className="block text-xs font-bold mb-1">
                SQL Table Name (Optional)
              </label>
              <input
                id="sql-table-name"
                type="text"
                value={tableNameInput}
                onChange={(e) => setTableNameInput(e.target.value)}
                placeholder="e.g. monthly_sales"
                className="w-full px-3 py-2 rounded-lg border-2 border-rule bg-surface text-sm"
              />
            </div>
          </div>
          <label className="field">Source version<select aria-label="Source version" value={datasets.find(d=>d.id===csvToConvert)?.hasCleaned ? version : 'original'} onChange={e=>setVersion(e.target.value as typeof version)}><option value="original">Original CSV</option><option value="cleaned" disabled={!datasets.find(d=>d.id===csvToConvert)?.hasCleaned}>Cleaned CSV</option></select></label>
          <div className="flex gap-3">
            <button disabled={!csvToConvert || saving}
              type="submit"
              className="comic-btn bg-action text-white font-display font-bold text-xs px-5 py-2.5 rounded-xl cursor-pointer"
            >
              {saving?'Creating table…':'Create queryable table'}
            </button>
            <button
              type="button"
              onClick={() => setShowAddPanel('none')}
              className="text-xs font-bold px-4 py-2 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* External DB Config Panel (No password stored) */}
      {showAddPanel === 'external' && (
        <form
          onSubmit={handleAddExternal}
          className="comic-panel rounded-2xl p-6 bg-surface space-y-4"
        >
          <h2 className="font-display text-lg font-extrabold">
            Add Read-Only External Database Schema
          </h2>
          <p className="text-xs text-muted">
            Database passwords are never stored in browser or metadata. Provide your
            dialect, read-only user metadata, and table DDL so the SQL Agent can
            generate and optimize queries for your schema.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="field">Connection name
            <input
              type="text"
              required
              placeholder="Connection Name"
              value={extForm.name}
              onChange={(e) => setExtForm({ ...extForm, name: e.target.value })}
              className="px-3 py-2 rounded-lg border-2 border-rule bg-surface text-sm"
            /></label>
            <label className="field">SQL dialect
            <select
              value={extForm.dbType}
              onChange={(e) =>
                setExtForm({
                  ...extForm,
                  dbType: e.target.value,
                  port: e.target.value === 'postgresql' ? 5432 : 3306,
                })
              }
              className="px-3 py-2 rounded-lg border-2 border-rule bg-surface text-sm"
            >
              <option value="postgresql">PostgreSQL</option>
              <option value="mysql">MySQL</option>
            </select></label>
            <label className="field">Read-only username
            <input
              type="text"
              placeholder="Read-only Username"
              value={extForm.username}
              onChange={(e) => setExtForm({ ...extForm, username: e.target.value })}
              className="px-3 py-2 rounded-lg border-2 border-rule bg-surface text-sm"
            /></label>
          </div>
          <div>
            <label htmlFor="external-schema-ddl" className="block text-xs font-bold mb-1">
              Table DDL Schema (CREATE TABLE statements)
            </label>
            <textarea
              id="external-schema-ddl"
              rows={4}
              value={extForm.schemaText}
              onChange={(e) => setExtForm({ ...extForm, schemaText: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border-2 border-rule bg-surface font-mono text-xs"
            />
          </div>
          <div className="flex gap-3">
            <button
              type="submit"
              className="comic-btn bg-action text-white font-display font-bold text-xs px-5 py-2.5 rounded-xl cursor-pointer"
            >
              Save Read-Only Schema
            </button>
            <button
              type="button"
              onClick={() => setShowAddPanel('none')}
              className="text-xs font-bold px-4 py-2 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {error && (
        <div className="p-4 rounded-xl border-2 border-danger bg-danger-tint text-sm font-medium text-danger">
          {error}
        </div>
      )}

      {loading ? (
        <div className="comic-panel rounded-2xl p-8 bg-surface animate-pulse h-56" />
      ) : !activeConn ? (
        <div className="comic-panel rounded-2xl p-10 bg-surface text-center">
          <Database className="w-10 h-10 mx-auto text-ink mb-3" />
          <h2 className="font-display text-xl font-extrabold mb-2">
            No Database Connection Configured
          </h2>
          <p className="text-sm text-muted">
            Convert any uploaded CSV into a live SQLite table above or enter Demo Mode
            to query the Northwind Retail Analytics database.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Schema Explorer */}
          <div className="lg:col-span-4 comic-panel rounded-2xl p-5 bg-surface space-y-4">
            <div>
              <h2 className="font-display text-base font-extrabold">
                Schema Explorer
              </h2>
              <p className="text-xs text-muted font-mono">
                {activeConn.schema.length} table(s) ·{' '}
                {activeConn.executableInSandbox ? 'Queryable SQLite snapshot' : 'Schema only · execution unavailable'}
              </p>
            </div>

            <div tabIndex={0} role="region" aria-label="Database schema" className="space-y-3 max-h-[460px] overflow-y-auto pr-1">
              {activeConn.schema.map((tbl) => (
                <div
                  key={tbl.tableName}
                  className="border-2 border-rule rounded-xl bg-surface p-3.5"
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className="font-mono font-bold text-xs text-ink">
                      {tbl.tableName}
                    </span>
                    <span className="font-mono text-[11px] text-muted tabular-nums">
                      {activeConn.executableInSandbox ? `${tbl.rowCount} rows` : 'Schema only'}
                    </span>
                  </div>
                  <div className="space-y-1">
                    {tbl.columns.map((c) => (
                      <div
                        key={c.name}
                        className="flex items-center justify-between text-[11px] font-mono"
                      >
                        <span className="font-medium">
                          {c.name}
                          {c.pk ? ' (PK)' : ''}
                        </span>
                        <span className="text-teal-ink">{c.type}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Query Workbench */}
          <div className="lg:col-span-8 space-y-5">
            {/* Natural Language Input */}
            <form
              onSubmit={handleGenerateSql}
              className="comic-panel rounded-2xl p-5 bg-surface space-y-3"
            >
              <label className="block font-display text-base font-extrabold">
                Ask about your tables
              </label>
              <div className="flex flex-col sm:flex-row gap-3">
                <input
                  type="text" aria-label="Natural-language SQL question"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder='Ask a question using the tables in your schema'
                  className="flex-1 px-4 py-2.5 rounded-xl border-2 border-rule bg-surface text-sm focus:outline-none focus:ring-2 focus:ring-teal-ink"
                />
                <button
                  type="submit"
                  disabled={generating || !question.trim()}
                  className="comic-btn dm-gradient text-white font-display font-bold text-xs px-5 py-2.5 rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  <Sparkles className="w-4 h-4" />
                  {generating ? 'Generating SQL...' : 'Generate SQL'}
                </button>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                {[
                  `Show the first 10 rows of ${activeConn.schema[0]?.tableName || 'this table'}`,
                  `Count the rows in ${activeConn.schema[0]?.tableName || 'this table'}`,
                ].map((ex) => (
                  <button
                    key={ex}
                    type="button"
                    onClick={() => setQuestion(ex)}
                    className="text-[11px] font-medium px-2.5 py-1 rounded-lg border border-rule bg-surface hover-dm-soft cursor-pointer"
                  >
                    {ex}
                  </button>
                ))}
              </div>
            </form>

            {/* Generated SQL Review + Execute */}
            <div className="comic-panel rounded-2xl p-5 bg-surface space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="font-display text-base font-extrabold">
                  Query editor
                </h3>
                <button
                  type="button"
                  disabled={executing || !sqlText.trim() || !activeConn.executableInSandbox}
                  onClick={handleExecuteSql}
                  className="comic-btn bg-action text-white font-display font-bold text-xs px-4 py-2 rounded-xl inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5" />
                  {executing ? 'Running Query...' : 'Execute Read-Only SQL'}
                </button>
              </div>

              <textarea
                rows={5}
                value={sqlText}
                onChange={(e) => {
                  setSqlText(e.target.value);
                  setTranslation(''); activeRequest.current?.abort();
                  setValidationError(null);
                  setIsValidReadOnly(true); setExecResult(null); setExplanation('');
                }}
                aria-label="SQL query" placeholder="Write a read-only query, or generate one above…"
                className="w-full p-4 rounded-xl border-2 border-rule bg-code text-code-ink font-mono text-xs leading-relaxed focus:outline-none"
              />

              {validationError && (
                <p className="text-xs font-bold text-danger">
                  Blocked: {validationError}
                </p>
              )}

              <div className="analysis-tools">
                <label className="field">Output dialect
                  <select value={targetDialect || activeConn.dbType} onChange={e=>{setTargetDialect(e.target.value);setTranslation('');activeRequest.current?.abort();}}>
                    <option value="sqlite">SQLite</option><option value="postgresql">PostgreSQL</option><option value="mysql">MySQL</option>
                  </select>
                </label>
                <button type="button" disabled={!sqlText.trim() || reviewing || generating || executing} onClick={reviewQuery}>
                  {reviewing?'Checking…':targetDialect && targetDialect!==activeConn.dbType?'Convert SQL':'Format and validate'}
                </button>
              </div>
              {translation && <label className="field">Converted query ({targetDialect})
                <textarea readOnly rows={5} className="w-full p-3 font-mono" value={translation}/>
              </label>}

              {explanation && (
                <div className="p-4 rounded-xl border border-rule bg-surface space-y-2 text-xs">
                  <p className="font-bold flex items-center gap-1.5 text-teal-ink">
                    <CheckCircle2 className="w-4 h-4" />
                    Query Explanation
                  </p>
                  <p className="text-muted leading-relaxed">{explanation}</p>
                  {optimizationTips.length > 0 && (
                    <div className="pt-2 border-t border-rule">
                      <p className="font-bold text-ink mb-1">
                        Optimization Suggestions:
                      </p>
                      <ul className="list-disc pl-4 space-y-0.5 text-muted">
                        {optimizationTips.map((tip, idx) => (
                          <li key={idx}>{tip}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {!isValidReadOnly && (
                <p className="text-xs text-danger font-semibold">
                  Write or fix a valid SELECT query above before execution.
                </p>
              )}
            </div>

            {/* Results Table */}
            {execResult && (
              <div className="comic-panel rounded-2xl p-5 bg-surface space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-base font-extrabold">
                      Query Results
                    </h3>
                    <p className="text-xs font-mono text-muted tabular-nums">
                      {execResult.rowCount} row(s) · {execResult.executionMs}ms
                      {execResult.truncated ? ' · result limit reached' : ''}
                    </p>
                  </div>
                  {execResult.rows.length > 0 && (
                    <button
                      type="button"
                      onClick={handleExportResultsCsv}
                      className="comic-btn bg-inset text-ink text-xs font-bold px-3.5 py-2 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download CSV
                    </button>
                  )}
                </div>

                {execResult.rows.length>50 && <nav className="analysis-tools" aria-label="Query results pages"><button disabled={!page} onClick={()=>setPage(p=>p-1)}>Previous</button><span>Page {page+1} of {Math.ceil(execResult.rows.length/50)}</span><button disabled={(page+1)*50>=execResult.rows.length} onClick={()=>setPage(p=>p+1)}>Next</button></nav>}
                {execResult.rows.length === 0 ? (
                  <p className="text-sm text-muted py-4">
                    Query executed cleanly and returned 0 rows.
                  </p>
                ) : (
                  <div tabIndex={0} role="region" aria-label="SQL result rows" className="overflow-x-auto max-h-96 border border-rule rounded-xl">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="sticky top-0 bg-inset border-b-2 border-rule">
                        <tr>
                          {execResult.columns.map((col) => (
                            <th
                              key={col}
                              className="py-2.5 px-3 font-mono font-bold whitespace-nowrap"
                            >
                              {col}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-rule font-mono">
                        {execResult.rows.slice(page*50,(page+1)*50).map((row, idx) => (
                          <tr key={idx} className="hover-dm-soft">
                            {execResult.columns.map((col) => (
                              <td
                                key={col}
                                className="py-2 px-3 whitespace-nowrap tabular-nums"
                              >
                                {row[col] === null || row[col] === undefined
                                  ? 'NULL'
                                  : String(row[col])}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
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
