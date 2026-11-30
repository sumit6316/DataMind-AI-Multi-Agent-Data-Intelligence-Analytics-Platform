import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Columns,
  Search,
  TableProperties,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useTheme } from './ThemeProvider';
import { useWorkspace } from '../lib/workspace';
import { ColumnProfile, DatasetItem } from '../types/datamind';

type ProfilerTab = 'summary' | 'column' | 'audit';
type TypeFilter = 'all' | 'numeric' | 'categorical';

interface DatasetProfilerProps {
  dataset: DatasetItem | null;
}

function formatNum(val: number | undefined, decimals = 2): string {
  if (val === undefined || val === null || Number.isNaN(val)) return '—';
  if (Number.isInteger(val)) return val.toLocaleString();
  return Number(val.toFixed(decimals)).toLocaleString(undefined, {
    maximumFractionDigits: decimals,
  });
}

function describeSkewness(skew: number | undefined): {
  label: string;
  toneClass: string;
} {
  if (skew === undefined || Number.isNaN(skew)) {
    return { label: 'Unavailable', toneClass: 'text-muted' };
  }
  const abs = Math.abs(skew);
  if (abs < 0.5) {
    return { label: 'Symmetric', toneClass: 'text-teal-ink' };
  }
  if (skew > 0) {
    return {
      label: abs >= 1 ? 'High Right-Skew' : 'Right-Skewed',
      toneClass: abs >= 1 ? 'text-danger' : 'text-ai-ink',
    };
  }
  return {
    label: abs >= 1 ? 'High Left-Skew' : 'Left-Skewed',
    toneClass: abs >= 1 ? 'text-danger' : 'text-ai-ink',
  };
}

export function DatasetProfiler({ dataset }: DatasetProfilerProps) {
  const {reducedMotion} = useTheme();
  const [activeTab, setActiveTab] = useState<ProfilerTab>('summary');
  const {version: profileVersion, setVersion: setProfileVersion} = useWorkspace();
  const [sort, setSort] = useState('source');
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [selectedColName, setSelectedColName] = useState<string>('');

  useEffect(() => {
    setSelectedColName(dataset?.profile.columns[0]?.name ?? '');
  }, [dataset?.id, dataset?.hasCleaned]);

  const activeProfile = useMemo(() => {
    if (!dataset) return null;
    if (profileVersion === 'cleaned' && dataset.qualityReport?.afterProfile) {
      return dataset.qualityReport.afterProfile;
    }
    return dataset.profile;
  }, [dataset, profileVersion]);

  const filteredColumns = useMemo(() => {
    if (!activeProfile) return [];
    const q = searchQuery.trim().toLowerCase();
    return activeProfile.columns.filter((col) => {
      const isNum = col.inferredType === 'number' || col.inferredType === 'integer';
      if (typeFilter === 'numeric' && !isNum) return false;
      if (typeFilter === 'categorical' && isNum) return false;
      if (q && !col.name.toLowerCase().includes(q) && !col.inferredType.includes(q)) {
        return false;
      }
      return true;
    }).sort((a,b) => sort === 'name' ? a.name.localeCompare(b.name) : sort === 'missing' ? b.missingCount-a.missingCount : sort === 'distinct' ? b.uniqueCount-a.uniqueCount : 0);
  }, [activeProfile, searchQuery, typeFilter, sort]);

  const selectedColumn: ColumnProfile | null = useMemo(() => {
    if (!activeProfile || activeProfile.columns.length === 0) return null;
    return (
      activeProfile.columns.find((c) => c.name === selectedColName) ??
      activeProfile.columns[0]
    );
  }, [activeProfile, selectedColName]);

  const numericColumns = useMemo(
    () =>
      (activeProfile?.columns ?? []).filter(
        (c) => c.inferredType === 'number' || c.inferredType === 'integer'
      ),
    [activeProfile]
  );

  const nullAuditChartData = useMemo(
    () =>
      (activeProfile?.columns ?? []).map((c) => ({
        name: c.name.length > 14 ? `${c.name.slice(0, 12)}…` : c.name,
        fullName: c.name,
        nullCount: c.missingCount,
        missingPct: c.missingPct,
      })),
    [activeProfile]
  );

  const skewnessChartData = useMemo(
    () =>
      numericColumns.filter(c => c.skewness !== undefined).map((c) => ({
        name: c.name.length > 14 ? `${c.name.slice(0, 12)}…` : c.name,
        fullName: c.name,
        skewness: c.skewness ?? 0,
      })),
    [numericColumns]
  );

  if (!dataset || !activeProfile) {
    return (
      <div className="comic-panel rounded-2xl p-10 bg-surface text-center">
        <TableProperties className="w-10 h-10 mx-auto text-ink mb-3" />
        <h3 className="font-display text-lg font-extrabold mb-1">
          No CSV Dataset to Profile
        </h3>
        <p className="text-sm text-muted max-w-md mx-auto">
          Upload or select a CSV dataset to inspect column-level mean, median, null
          counts, skewness, and value distributions.
        </p>
      </div>
    );
  }

  return (
    <div className="comic-panel rounded-2xl p-6 bg-surface space-y-5">
      {/* Profiler Header + Profile Version Toggle */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b-2 border-rule">
        <div>
          <h2 className="font-display text-xl font-extrabold">
            {dataset.name}
          </h2>
          <p className="text-xs font-mono text-muted mt-1 tabular-nums">
            {activeProfile.rowCount.toLocaleString()} rows × {activeProfile.colCount} columns.
            {' '}{activeProfile.totalMissingCells.toLocaleString()} missing cells ({activeProfile.completenessPct}% complete).
          </p>
        </div>

        {dataset.hasCleaned && dataset.qualityReport && (
          <div className="flex items-center gap-1 p-1 bg-inset border-2 border-rule rounded-xl shrink-0">
            <button
              type="button"
              onClick={() => setProfileVersion('original')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap ${
                profileVersion === 'original'
                  ? 'dm-gradient text-white'
                  : 'text-muted hover:text-ink'
              }`}
            >
              Original Profile
            </button>
            <button
              type="button"
              onClick={() => setProfileVersion('cleaned')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap ${
                profileVersion === 'cleaned'
                  ? 'bg-action text-white'
                  : 'text-muted hover:text-ink'
              }`}
            >
              Cleaned Profile
            </button>
          </div>
        )}
      </div>

      <p className="text-xs text-muted">Distinct counts exclude missing markers. Quartiles use linear interpolation. Standard deviation uses the full population. Adjusted sample skewness needs at least three varying observations. IQR flags mark values beyond the quartiles by 1.5 times their spread.</p>
      {/* Tabbed Navigation Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Dataset Profiler Views"
          onKeyDown={event => {
            const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
            const current = tabs.indexOf(document.activeElement as HTMLButtonElement);
            if (current < 0) return;
            const next = {ArrowRight:(current + 1) % tabs.length, ArrowLeft:(current + tabs.length - 1) % tabs.length, Home:0, End:tabs.length - 1}[event.key];
            if (next === undefined) return;
            event.preventDefault();
            tabs[next].focus();
            tabs[next].click();
          }}
          className="flex flex-wrap items-center gap-1.5 p-1 bg-inset border-2 border-rule rounded-xl"
        >
          {[
            {
              id: 'summary' as ProfilerTab,
              label: 'Summary Statistics',
              icon: TableProperties,
            },
            {
              id: 'column' as ProfilerTab,
              label: 'Column Deep-Dive',
              icon: Columns,
            },
            {
              id: 'audit' as ProfilerTab,
              label: 'Nulls & Skewness',
              icon: BarChart3,
            },
          ].map((tab) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={'profile-tab-' + tab.id}
                tabIndex={selected ? 0 : -1}
                aria-controls={selected ? 'profile-panel-' + tab.id : undefined}
                aria-selected={selected}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-2 rounded-lg text-xs font-display font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors ${
                  selected
                    ? 'bg-code text-white'
                    : 'text-muted hover:text-ink'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {activeTab === 'summary' && (
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label="Sort profiled columns" value={sort} onChange={e => setSort(e.target.value)} className="rounded-lg p-2 border text-xs bg-surface">
              <option value="source">File order</option><option value="name">Alphabetical</option><option value="missing">Most missing</option><option value="distinct">Most distinct</option>
            </select>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter columns..."
                aria-label="Filter profiled columns"
                className="pl-8 pr-3 py-1.5 rounded-xl border-2 border-rule bg-surface text-xs font-medium focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-inset border-2 border-rule rounded-xl">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'numeric', label: 'Numeric' },
                  { id: 'categorical', label: 'Text & Dates' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setTypeFilter(f.id)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap ${
                    typeFilter === f.id
                      ? 'dm-gradient text-white'
                      : 'text-muted'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Tab 1: Full Summary Statistics Table */}
      {activeTab === 'summary' && (
        <div role="tabpanel" tabIndex={0} id="profile-panel-summary" aria-labelledby="profile-tab-summary" className="overflow-x-auto border-2 border-rule rounded-xl bg-surface">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-inset border-b-2 border-rule font-mono text-muted">
                <th className="py-3 px-3.5">Column</th>
                <th className="py-3 px-3">Type</th>
                <th className="py-3 px-3 text-right">Mean</th>
                <th className="py-3 px-3 text-right">Median</th>
                <th className="py-3 px-3 text-right">Null Counts</th>
                <th className="py-3 px-3 text-right">Skewness</th>
                <th className="py-3 px-3 text-right">Std Dev</th>
                <th className="py-3 px-3 text-right">Min / Max</th>
                <th className="py-3 px-3 text-right">Outliers</th>
                <th className="py-3 px-3.5 text-right">Unique</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rule">
              {filteredColumns.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-muted">
                    No columns match the current filter.
                  </td>
                </tr>
              ) : (
                filteredColumns.map((col) => {
                  const skewInfo = describeSkewness(col.skewness);
                  const isNumeric =
                    col.inferredType === 'number' || col.inferredType === 'integer';
                  return (
                    <tr
                      key={col.name}
                      onClick={() => {
                        setSelectedColName(col.name);
                        setActiveTab('column');
                      }}
                      className="hover-dm-soft cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 px-3.5 font-bold text-ink whitespace-nowrap">
                        {col.name}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-teal-ink whitespace-nowrap">
                        {col.inferredType}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {isNumeric ? formatNum(col.mean) : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {isNumeric ? formatNum(col.median) : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <span
                          className={
                            col.missingCount > 0 ? 'text-danger font-bold' : ''
                          }
                        >
                          {col.missingCount}
                        </span>
                        <span className="text-muted ml-1">
                          ({col.missingPct}%)
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {isNumeric && col.skewness !== undefined ? (
                          <div>
                            <span className="font-bold">
                              {col.skewness > 0 ? `+${col.skewness.toFixed(3)}` : col.skewness.toFixed(3)}
                            </span>
                            <span className={`block text-[10px] font-sans ${skewInfo.toneClass}`}>
                              {skewInfo.label}
                            </span>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {isNumeric ? formatNum(col.stdDev) : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-muted">
                        {isNumeric
                          ? `${formatNum(col.min)} / ${formatNum(col.max)}`
                          : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {col.outlierCount}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {col.uniqueCount}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Tab 2: Per-Column Deep-Dive */}
      {activeTab === 'column' && selectedColumn && (
        <div role="tabpanel" tabIndex={0} id="profile-panel-column" aria-labelledby="profile-tab-column" className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Column Selector List */}
          <div className="lg:col-span-4 border-2 border-rule rounded-xl bg-surface divide-y divide-rule max-h-[440px] overflow-y-auto">
            {activeProfile.columns.map((col) => {
              const active = col.name === selectedColumn.name;
              return (
                <button
                  key={col.name}
                  type="button"
                  onClick={() => setSelectedColName(col.name)}
                  className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                    active
                      ? 'dm-gradient text-white'
                      : 'hover:bg-inset text-ink'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="font-display font-bold text-xs truncate">
                      {col.name}
                    </p>
                    <p
                      className={`text-[11px] font-mono ${
                        active ? 'text-white/85' : 'text-muted'
                      }`}
                    >
                      {col.inferredType} · {col.uniqueCount} unique
                    </p>
                  </div>
                  <span
                    className={`text-[11px] font-mono tabular-nums shrink-0 ${
                      active ? 'text-white/90' : 'text-muted'
                    }`}
                  >
                    {col.missingCount} null
                  </span>
                </button>
              );
            })}
          </div>

          {/* Selected Column Profile Details */}
          <div className="lg:col-span-8 space-y-5">
            <div className="border-2 border-rule rounded-xl p-5 bg-surface space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-rule">
                <div>
                  <h3 className="font-display text-lg font-extrabold">
                    {selectedColumn.name}
                  </h3>
                  <p className="text-xs font-mono text-teal-ink">
                    {selectedColumn.inferredType} · {selectedColumn.nonNullCount} non-null ·{' '}
                    {selectedColumn.missingCount} null ({selectedColumn.missingPct}%)
                  </p>
                </div>
                {selectedColumn.skewness !== undefined && (
                  <div className="text-right">
                    <p className="font-mono text-xs font-bold tabular-nums">
                      Skewness:{' '}
                      {selectedColumn.skewness > 0
                        ? `+${selectedColumn.skewness.toFixed(3)}`
                        : selectedColumn.skewness.toFixed(3)}
                    </p>
                    <p
                      className={`text-xs font-semibold ${
                        describeSkewness(selectedColumn.skewness).toneClass
                      }`}
                    >
                      {describeSkewness(selectedColumn.skewness).label}
                    </p>
                  </div>
                )}
              </div>

              {/* 4 Core KPI Cells: Mean, Median, Null Count, Skewness (+ Spread) */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-xl border border-rule bg-inset">
                  <p className="text-[11px] font-mono text-muted">Mean</p>
                  <p className="font-display text-xl font-extrabold tabular-nums mt-0.5">
                    {formatNum(selectedColumn.mean)}
                  </p>
                </div>
                <div className="p-3 rounded-xl border border-rule bg-inset">
                  <p className="text-[11px] font-mono text-muted">Median</p>
                  <p className="font-display text-xl font-extrabold tabular-nums mt-0.5">
                    {formatNum(selectedColumn.median)}
                  </p>
                </div>
                <div className="p-3 rounded-xl border border-rule bg-inset">
                  <p className="text-[11px] font-mono text-muted">Null Count</p>
                  <p
                    className={`font-display text-xl font-extrabold tabular-nums mt-0.5 ${
                      selectedColumn.missingCount > 0 ? 'text-danger' : 'text-teal-ink'
                    }`}
                  >
                    {selectedColumn.missingCount}
                  </p>
                </div>
                <div className="p-3 rounded-xl border border-rule bg-inset">
                  <p className="text-[11px] font-mono text-muted">Skewness</p>
                  <p className="font-display text-xl font-extrabold tabular-nums mt-0.5">
                    {selectedColumn.skewness !== undefined
                      ? selectedColumn.skewness.toFixed(3)
                      : '—'}
                  </p>
                </div>
              </div>

              {/* Extended Numeric or Categorical Breakdown */}
              {selectedColumn.mean !== undefined && (
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs font-mono tabular-nums pt-1">
                  <div>
                    <span className="text-muted block">Min</span>
                    <span className="font-bold">{formatNum(selectedColumn.min)}</span>
                  </div>
                  <div>
                    <span className="text-muted block">Q1 (25%)</span>
                    <span className="font-bold">{formatNum(selectedColumn.q1)}</span>
                  </div>
                  <div>
                    <span className="text-muted block">Q3 (75%)</span>
                    <span className="font-bold">{formatNum(selectedColumn.q3)}</span>
                  </div>
                  <div>
                    <span className="text-muted block">Max</span>
                    <span className="font-bold">{formatNum(selectedColumn.max)}</span>
                  </div>
                  <div>
                    <span className="text-muted block">Std Dev / Outliers</span>
                    <span className="font-bold">
                      {formatNum(selectedColumn.stdDev)} / {selectedColumn.outlierCount}
                    </span>
                  </div>
                </div>
              )}

              {/* Distribution Chart (Numeric Histogram or Top Frequent Values) */}
              <div className="pt-2">
                <p className="text-xs font-mono font-bold text-muted mb-2">
                  {selectedColumn.histogram && selectedColumn.histogram.length > 0
                    ? 'Value Distribution Histogram'
                    : 'Most Frequent Values'}
                </p>
                <div className="h-52 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    {selectedColumn.histogram && selectedColumn.histogram.length > 0 ? (
                      <BarChart data={selectedColumn.histogram}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--dm-border)" />
                        <XAxis dataKey="bin" tick={{ fontSize: 10, fill: 'var(--dm-muted)' }} />
                        <YAxis tick={{ fontSize: 10, fill: 'var(--dm-muted)' }} allowDecimals={false} />
                        <Tooltip contentStyle={{borderRadius:8,background:"var(--dm-surface)",border:"1px solid var(--dm-border)",color:"var(--dm-ink)"}}/>
                        <Bar isAnimationActive={!reducedMotion} animationDuration={220}
                          dataKey="count"
                          name="Rows"
                          fill="#0D9488"
                          stroke="var(--dm-border)"
                          strokeWidth={1.5}
                          radius={[4, 4, 0, 0]}
                        />
                      </BarChart>
                    ) : (
                      <BarChart data={selectedColumn.topValues}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--dm-border)" />
                        <XAxis dataKey="value" tick={{ fontSize: 10, fill: 'var(--dm-muted)' }} />
                        <YAxis tick={{ fontSize: 10, fill: 'var(--dm-muted)' }} allowDecimals={false} />
                        <Tooltip contentStyle={{borderRadius:8,background:"var(--dm-surface)",border:"1px solid var(--dm-border)",color:"var(--dm-ink)"}}/>
                        <Bar isAnimationActive={!reducedMotion} animationDuration={220}
                          dataKey="count"
                          name="Count"
                          fill="#6276a8"
                          stroke="var(--dm-border)"
                          strokeWidth={1.5}
                          radius={[4, 4, 0, 0]}
                        />
                      </BarChart>
                    )}
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Sample Values */}
              <div className="pt-2 border-t border-rule text-xs">
                <span className="font-mono font-bold text-muted mr-2">
                  Sample values:
                </span>
                <span className="font-mono text-muted">
                  {selectedColumn.sampleValues.length > 0
                    ? selectedColumn.sampleValues.join(' · ')
                    : 'None'}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tab 3: Nulls & Skewness Audit */}
      {activeTab === 'audit' && (
        <div role="tabpanel" tabIndex={0} id="profile-panel-audit" aria-labelledby="profile-tab-audit" className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-6 border-2 border-rule rounded-xl p-4 bg-surface space-y-3">
            <h3 className="font-display font-extrabold text-sm">
              Null / Missing Cell Count by Column
            </h3>
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={nullAuditChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--dm-border)" />
                  <XAxis dataKey="name" tick={{ fontSize: 10, fill: 'var(--dm-muted)' }} />
                  <YAxis tick={{ fontSize: 10, fill: 'var(--dm-muted)' }} allowDecimals={false} />
                  <Tooltip contentStyle={{borderRadius:8,background:"var(--dm-surface)",border:"1px solid var(--dm-border)",color:"var(--dm-ink)"}}/>
                  <Bar isAnimationActive={!reducedMotion} animationDuration={220}
                    dataKey="nullCount"
                    name="Null Cells"
                    fill="#697fa3"
                    stroke="var(--dm-border)"
                    strokeWidth={1.5}
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="lg:col-span-6 border-2 border-rule rounded-xl p-4 bg-surface space-y-3">
            <h3 className="font-display font-extrabold text-sm">
              Numeric Column Skewness Profile
            </h3>
            {skewnessChartData.length === 0 ? (
              <p className="text-xs text-muted py-16 text-center">
                No numeric columns detected in this dataset.
              </p>
            ) : (
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={skewnessChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--dm-border)" />
                    <XAxis dataKey="name" tick={{ fontSize: 10, fill: 'var(--dm-muted)' }} />
                    <YAxis tick={{ fontSize: 10, fill: 'var(--dm-muted)' }} />
                    <ReferenceLine y={0} stroke="var(--dm-border)" strokeWidth={1.5} />
                    <Tooltip contentStyle={{borderRadius:8,background:"var(--dm-surface)",border:"1px solid var(--dm-border)",color:"var(--dm-ink)"}}/>
                    <Bar isAnimationActive={!reducedMotion} animationDuration={220}
                      dataKey="skewness"
                      name="Skewness"
                      stroke="var(--dm-border)"
                      strokeWidth={1.5}
                      radius={[4, 4, 0, 0]}
                    >
                      {skewnessChartData.map((entry, idx) => (
                        <Cell
                          key={idx}
                          fill={Math.abs(entry.skewness) >= 1 ? '#8b73b2' : '#0d847d'}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          <div className="lg:col-span-12 border-2 border-rule rounded-xl p-4 bg-surface space-y-2.5">
            <h3 className="font-display font-extrabold text-sm">
              Automated Profile Findings ({activeProfile.issues.length})
            </h3>
            {activeProfile.issues.length === 0 ? (
              <p className="text-xs text-teal-ink font-medium">
                Zero structural anomalies detected in this dataset profile.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {activeProfile.issues.map((iss, idx) => (
                  <div
                    key={idx}
                    className="p-3 rounded-xl border border-rule bg-inset text-xs flex items-start gap-2.5"
                  >
                    <AlertTriangle
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        iss.severity === 'high'
                          ? 'text-danger'
                          : iss.severity === 'medium'
                          ? 'text-ai-ink'
                          : 'text-teal-ink'
                      }`}
                    />
                    <div>
                      <p className="font-bold">
                        {iss.column} · {iss.severity}
                      </p>
                      <p className="text-muted">{iss.issue}</p>
                      <p className="text-teal-ink mt-0.5">{iss.recommendation}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
