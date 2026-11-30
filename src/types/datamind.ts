export interface User {
  id: string;
  email: string;
  name: string;
  role: string;
  isDemo: boolean;
}

export interface ColumnProfile {
  name: string;
  inferredType: 'integer' | 'number' | 'boolean' | 'date' | 'string' | 'identifier';
  nonNullCount: number;
  missingCount: number;
  missingPct: number;
  uniqueCount: number;
  sampleValues: string[];
  min?: number;
  max?: number;
  mean?: number;
  median?: number;
  stdDev?: number;
  q1?: number;
  q3?: number;
  skewness?: number;
  outlierCount: number;
  topValues: Array<{ value: string; count: number }>;
  histogram?: Array<{ bin: string; count: number }>;
}

export interface DatasetProfile {
  rowCount: number;
  colCount: number;
  duplicateRowCount: number;
  totalMissingCells: number;
  totalCells: number;
  completenessPct: number;
  qualityScore: number;
  columns: ColumnProfile[];
  issues: Array<{
    severity: 'high' | 'medium' | 'low';
    column: string;
    issue: string;
    recommendation: string;
  }>;
}

export interface CleaningOptions {
  missingStrategy: 'none' | 'drop_rows' | 'fill_mean' | 'fill_median' | 'fill_mode' | 'fill_constant';
  columnStrategies?: Record<string, CleaningOptions['missingStrategy']>;
  customConstant?: string;
  removeDuplicates: boolean;
  trimWhitespace: boolean;
  standardizeTypes: boolean;
  outlierStrategy: 'none' | 'cap_iqr' | 'remove_iqr';
}

export interface QualityReport {
  changes?: Array<{row:number; column?:string; before?:string; after?:string; removed?:boolean}>;
  changedCellCount?: number;
  removedRowCount?: number;
  beforeProfile: DatasetProfile;
  afterProfile: DatasetProfile;
  operationsApplied: Array<{
    operation: string;
    detail: string;
    affectedCount: number;
  }>;
}

export interface DatasetItem {
  profileIsCached?: boolean;
  cleanedUnavailable?: boolean;
  id: string;
  name: string;
  originalFilename: string;
  rowCount: number;
  colCount: number;
  columns: string[];
  profile: DatasetProfile;
  qualityReport: QualityReport | null;
  hasCleaned: boolean;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
  originalPreview?: Record<string, string>[];
  cleanedPreview?: Record<string, string>[] | null;
}

export type ChartType = 'bar' | 'line' | 'pie' | 'scatter' | 'histogram' | 'boxplot';
export type AggregationType = 'none' | 'sum' | 'avg' | 'count' | 'min' | 'max';

export interface ChartConfig {
  chartType: ChartType;
  xAxis: string;
  yAxis: string;
  aggregation: AggregationType;
  filterColumn?: string;
  filterOperator?: 'equals' | 'contains' | 'gt' | 'lt';
  filterValue?: string;
  sortBy?: 'none' | 'value_desc' | 'value_asc' | 'label_asc';
  bins?: number;
  title?: string;
  xLabel?: string;
  yLabel?: string;
  palette?: string;
}

export interface ChartOutput {
  chartType: ChartType;
  title: string;
  xLabel: string;
  yLabel: string;
  data: Array<Record<string, unknown>>;
  rowCountUsed: number;
  note?: string;
}

export interface TableSchema {
  tableName: string;
  rowCount: number;
  columns: Array<{ name: string; type: string; pk: boolean }>;
}

export interface DbConnectionItem {
  id: string;
  name: string;
  dbType: string;
  host?: string | null;
  port?: number | null;
  databaseName?: string | null;
  username?: string | null;
  readOnly: boolean;
  executableInSandbox: boolean;
  schema: TableSchema[];
  isDemo: boolean;
  createdAt: string;
}

export interface SqlExecutionResult {
  columns: string[];
  rows: Array<Record<string, unknown>>;
  rowCount: number;
  executionMs: number;
  truncated: boolean;
}

export interface DocumentPage {
  pageNumber: number;
  text: string;
}

export interface DocumentItem {
  id: string;
  name: string;
  originalFilename: string;
  pageCount: number;
  charCount: number;
  fullText?: string;
  pages?: DocumentPage[];
  originalPages?: boolean;
  summary?: string | null;
  chunkCount?: number;
  hasVectorEmbeddings?: boolean;
  vectorChunkCount?: number;
  isDemo: boolean;
  createdAt: string;
}

export interface RetrievedChunk {
  index: number;
  pageEstimate: number;
  text: string;
  score: number;
  cited?: boolean;
  highlightPassage?: string;
}

export interface ChatSessionItem {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface ChatMessageItem {
  id: string;
  role: 'user' | 'assistant';
  agentUsed?: string | null;
  reasoning?: string;
  content: string;
  attachments?: {
    datasetId?: string;
    documentId?: string;
    connectionId?: string;
  } | null;
  artifact?: {
    type: 'cleaning' | 'cleaning_plan' | 'profile' | 'chart' | 'sql' | 'rag';
    data: Record<string, unknown>;
  } | null;
  createdAt: string;
}

export interface TaskItem {
  sourceDocument?: { id: string | null; name: string | null; available: boolean } | null;
  id: string;
  agentType: string;
  title: string;
  status: string;
  input: Record<string, unknown>;
  output: Record<string, unknown> | null;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
}
