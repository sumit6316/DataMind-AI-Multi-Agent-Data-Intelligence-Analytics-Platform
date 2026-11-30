import type { CleaningOptions } from '../../server/agents/cleaningAgent';
import type { ChartConfig, RetrievedChunk } from '../types/datamind';

// One-time handoffs between the chat artifact and its editable workspace.
let cleaning: { id: string; options: CleaningOptions } | undefined;
let sql: { id: string; query: string } | undefined;
let citation: { id: string; passage: RetrievedChunk } | undefined;
export function stageSourceCitation(id: string, passage: RetrievedChunk) {
  citation = { id, passage };
}
export function takeSourceCitation(id: string) {
  if (citation?.id !== id) return;
  const draft = citation;
  citation = undefined;
  return draft.passage;
}
let chart: { id: string; config: ChartConfig } | undefined;
export function clearToolDrafts() {
  cleaning = undefined;
  sql = undefined;
  citation = undefined;
  chart = undefined;
}
export function stageCleaningDraft(id: string, options: CleaningOptions) {
  cleaning = { id, options };
}
export function stageSqlDraft(id: string, query: string) {
  sql = { id, query };
}
export function stageChartDraft(id: string, config: ChartConfig) {
  chart = { id, config };
}
export function takeChartDraft(id: string) {
  if (chart?.id !== id) return;
  const draft = chart;
  chart = undefined;
  return draft.config;
}
export function takeCleaningDraft(id: string) {
  if (cleaning?.id !== id) return;
  const draft = cleaning;
  cleaning = undefined;
  return draft.options;
}
export function takeSqlDraft(id: string) {
  if (sql?.id !== id) return;
  const draft = sql;
  sql = undefined;
  return draft.query;
}
