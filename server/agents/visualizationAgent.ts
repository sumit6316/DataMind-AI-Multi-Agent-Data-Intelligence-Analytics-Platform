import fs from 'fs';
import { parseCsvText, numericValue, isMissingValue, isIdentifier } from './cleaningAgent.ts';
import { runDatasetJob } from '../lib/datasetJobs.ts';
import { aiJson, Type } from '../providers/language.ts';
import { localChart, resultObject, textField } from './localAnalytics.ts';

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

const toNum = (value: string | undefined) => numericValue(value ?? '');

function sortSeries(series: Array<{label:string; value:number}>, order: ChartConfig['sortBy']) {
  if (order === 'value_desc') series.sort((a,b) => b.value-a.value);
  if (order === 'value_asc') series.sort((a,b) => a.value-b.value);
  if (order === 'label_asc') series.sort((a,b) => a.label.localeCompare(b.label));
  return series;
}

export function buildChartData(filePath: string, config: ChartConfig): ChartOutput {
  const csvText = fs.readFileSync(filePath, 'utf-8');
  const { headers, rows } = parseCsvText(csvText);

  if (!config || !['bar','line','pie','scatter','histogram','boxplot'].includes(config.chartType)) throw new Error('Choose a supported chart type.');
  if (!headers.includes(config.xAxis) || !headers.includes(config.yAxis)) throw new Error('Choose axis fields from this dataset.');
  if (!['sum','avg','count','min','max','none'].includes(config.aggregation)) throw new Error('Choose a supported aggregation.');
  if (config.sortBy && !['none','value_desc','value_asc','label_asc'].includes(config.sortBy)) throw new Error('Unsupported sort order.');
  if (config.filterColumn && !headers.includes(config.filterColumn)) throw new Error('Choose a filter column from the dataset.');
  if (config.filterOperator && !['equals','contains','lt','gt'].includes(config.filterOperator)) throw new Error('Unsupported filter operator.');
  if (config.bins !== undefined && (!Number.isInteger(config.bins) || config.bins < 4 || config.bins > 20)) throw new Error('Choose between 4 and 20 bins.');
  if (config.filterColumn && config.filterValue && ['lt','gt'].includes(config.filterOperator ?? '') && toNum(config.filterValue) === null) throw new Error('Numeric comparisons require a numeric filter value.');
  const numerical = new Set<string>();
  if (['scatter', 'histogram'].includes(config.chartType)) numerical.add(config.xAxis);
  if (config.chartType !== 'histogram' && (config.aggregation !== 'count' || ['scatter','boxplot'].includes(config.chartType))) numerical.add(config.yAxis);
  for (const col of numerical) {
    const values = rows.map(row => row[col]).filter(v => !isMissingValue(v));
    if (isIdentifier(col, values) || values.some(v => toNum(v) === null)) throw new Error(`Choose a numeric measurement for "${col}", or use record count for categories and identifiers.`);
  }
  if (rows.length === 0 || headers.length === 0) {
    return {
      chartType: config.chartType,
      title: config.title || 'Empty Dataset',
      xLabel: config.xLabel || config.xAxis,
      yLabel: config.yLabel || config.yAxis,
      data: [],
      rowCountUsed: 0,
    };
  }

  // Filter rows if filter is active
  let filtered = rows;
  if (config.filterColumn && config.filterValue !== undefined && config.filterValue.trim() !== '') {
    const col = config.filterColumn;
    const fVal = config.filterValue.trim().toLowerCase();
    const op = config.filterOperator ?? 'equals';
    filtered = rows.filter((r) => {
      const cell = (r[col] ?? '').trim();
      if (op === 'equals') return cell.toLowerCase() === fVal;
      if (op === 'contains') return cell.toLowerCase().includes(fVal);
      const cellNum = toNum(cell);
      const targetNum = toNum(config.filterValue);
      if (cellNum === null || targetNum === null) return false;
      if (op === 'gt') return cellNum > targetNum;
      if (op === 'lt') return cellNum < targetNum;
      return true;
    });
  }

  const xCol = config.xAxis || headers[0];
  const yCol = config.yAxis || headers[1] || headers[0];
  const title = config.title || (config.aggregation === 'count' && ['bar','pie','line'].includes(config.chartType) ? `Record count by ${xCol}` : `${yCol} by ${xCol}`);
  const xLabel = config.xLabel || xCol;
  const yLabel = config.yLabel || (config.aggregation === 'count' && !['scatter','boxplot'].includes(config.chartType) ? 'Records' : yCol);

  // Histogram on X (or Y if numeric)
  if (config.chartType === 'histogram') {
    const targetCol = xCol;
    const vals = filtered.map((r) => toNum(r[targetCol])).filter((n): n is number => n !== null);
    if (vals.length === 0) {
      return { chartType: 'histogram', title, xLabel: targetCol, yLabel: 'Frequency', data: [], rowCountUsed: 0 };
    }
    let min = vals[0], max = vals[0];
    for (const v of vals) { min = Math.min(min, v); max = Math.max(max, v); }
    const binCount = max === min ? 1 : (config.bins ?? 8);
    const step = max === min ? 1 : (max - min) / binCount;
    const bins = Array.from({ length: binCount }, (_, i) => {
      const start = min + i * step;
      const end = start + step;
      return {
        label: max === min ? String(min) : `${Number(start.toPrecision(5))}–${Number(end.toPrecision(5))}`, 
        value: 0,
        start,
        end,
      };
    });
    for (const v of vals) {
      const idx = max === min ? 0 : Math.min(binCount - 1, Math.floor((v - min) / step));
      bins[idx].value += 1;
    }
    return {
      chartType: 'histogram',
      title: config.title || `Distribution of ${targetCol}`,
      xLabel: config.xLabel || targetCol,
      yLabel: config.yLabel || 'Count',
      data: bins.map((b) => ({ label: b.label, value: b.value })),
      rowCountUsed: vals.length,
    };
  }

  // Box plot grouped by X on numeric Y
  if (config.chartType === 'boxplot') {
    const groups = new Map<string, number[]>();
    for (const r of filtered) {
      const key = (r[xCol] ?? '').trim() || '(empty)';
      const num = toNum(r[yCol]);
      if (num !== null) {
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(num);
      }
    }
    const quantile = (sorted: number[], q: number) => {
      const pos = (sorted.length - 1) * q;
      const base = Math.floor(pos);
      const rest = pos - base;
      return sorted[base + 1] !== undefined
        ? sorted[base] + rest * (sorted[base + 1] - sorted[base])
        : sorted[base];
    };
    const data = Array.from(groups.entries())
      .slice(0, 15)
      .map(([label, arr]) => {
        const sorted = [...arr].sort((a, b) => a - b);
        const min = sorted[0];
        const q1 = quantile(sorted, 0.25);
        const median = quantile(sorted, 0.5);
        const q3 = quantile(sorted, 0.75);
        const max = sorted[sorted.length - 1];
        return {
          label,
          min, q1, median, q3, max,
          iqrRange: [q1, q3],
          count: sorted.length,
        };
      });
    return {
      chartType: 'boxplot',
      title: config.title || `Box Plot · ${yCol} across ${xCol}`,
      xLabel,
      yLabel,
      data,
      rowCountUsed: data.reduce((sum, group) => sum + group.count, 0),
      note: groups.size > 15 ? `Showing the first 15 of ${groups.size} groups.` : undefined,
    };
  }

  // Scatter plot (raw numeric X and numeric Y)
  if (config.chartType === 'scatter') {
    const points: Array<Record<string, unknown>> = [];
    for (const r of filtered) {
      const xNum = toNum(r[xCol]);
      const yNum = toNum(r[yCol]);
      if (xNum !== null && yNum !== null) {
        points.push({ x: xNum, y: yNum, label: `${xNum}, ${yNum}` });
      }
    }
    return {
      chartType: 'scatter',
      title,
      xLabel,
      yLabel,
      data: points.slice(0, 400),
      rowCountUsed: Math.min(400, points.length),
      note: points.length > 400 ? 'Showing the first 400 numeric pairs.' : undefined,
    };
  }

  // Bar / Line / Pie with aggregation
  if (config.aggregation === 'none') {
    const raw = filtered.flatMap((r,i) => {
      const value = toNum(r[yCol]);
      return value === null ? [] : [{ label:r[xCol]?.trim() || `Row ${i+1}`, value }];
    });
    if (config.chartType === 'pie' && raw.some(r => r.value < 0)) throw new Error('Pie charts require non-negative values.');
    const rawSeries = sortSeries(raw, config.sortBy).slice(0, 60);
    return {
      chartType: config.chartType,
      title,
      xLabel,
      yLabel,
      data: rawSeries,
      rowCountUsed: rawSeries.length,
      note: raw.length > 60 ? 'Showing the first 60 sorted values.' : undefined,
    };
  }

  const buckets = new Map<string, number[]>();
  for (const r of filtered) {
    const key = (r[xCol] ?? '').trim() || '(empty)';
    const num = toNum(r[yCol]);
    if (!buckets.has(key)) buckets.set(key, []);
    if (num !== null) buckets.get(key)!.push(num);
    else if (config.aggregation === 'count') buckets.get(key)!.push(1);
  }

  let series = Array.from(buckets.entries()).filter(([,nums]) => nums.length).map(([label, nums]) => {
    let value = 0;
    if (config.aggregation === 'count') {
      value = nums.length;
    } else if (nums.length > 0) {
      if (config.aggregation === 'sum') value = nums.reduce((a, b) => a + b, 0);
      else if (config.aggregation === 'avg') value = nums.reduce((a, b) => a + b, 0) / nums.length;
      else if (config.aggregation === 'min') value = nums.reduce((a,b) => Math.min(a,b));
      else if (config.aggregation === 'max') value = nums.reduce((a,b) => Math.max(a,b));
    }
    return { label, value };
  });

  sortSeries(series, config.sortBy);
  if (config.chartType === 'pie' && series.some(r => r.value < 0)) throw new Error('Pie charts require non-negative values.');
  const limit = config.chartType === 'pie' ? 12 : 40;
  const note = series.length > limit ? `Showing the first ${limit} of ${series.length} categories.` : undefined;
  series = series.slice(0, limit);

  return {
    chartType: config.chartType,
    title,
    xLabel,
    yLabel,
    data: series, note,
    rowCountUsed: series.reduce((sum, item) => sum + (buckets.get(item.label)?.length ?? 0), 0),
  };
}

export async function generateChartFromPrompt(
  filePath: string,
  instruction: string,
): Promise<{ config: ChartConfig; rationale: string }> {
  const { profile } = await runDatasetJob({ op: 'profile', path: filePath });

  const schemaSummary = profile.columns.map((c) => ({
    name: c.name,
    type: c.inferredType,
    uniqueCount: c.uniqueCount,
    sampleValues: c.sampleValues,
  }));

  const proposed = await aiJson({
    capability: 'chart',
    prompt: `User visualization request: "${instruction}"\nAvailable dataset columns:\n${JSON.stringify(
      schemaSummary,
      null,
      2,
    )}\nChoose exact column names from the list above.`,
    schema: {
      type: Type.OBJECT,
      properties: {
        chartType: {
          type: Type.STRING,
          description: 'One of: bar, line, pie, scatter, histogram, boxplot',
        },
        xAxis: { type: Type.STRING },
        yAxis: { type: Type.STRING },
        aggregation: {
          type: Type.STRING,
          description: 'One of: none, sum, avg, count, min, max',
        },
        sortBy: {
          type: Type.STRING,
          description: 'One of: none, value_desc, value_asc, label_asc',
        },
        title: { type: Type.STRING },
        xLabel: { type: Type.STRING },
        yLabel: { type: Type.STRING },
        rationale: { type: Type.STRING },
      },
      required: [
        'chartType',
        'xAxis',
        'yAxis',
        'aggregation',
        'sortBy',
        'title',
        'xLabel',
        'yLabel',
        'rationale',
      ],
    },
    system:
      'Use the exact schema fields. Count records for identifiers. Choose a numeric measurement for numeric axes.',
    validate(raw) {
      const v = resultObject(raw),
        chartType = v.chartType as ChartType,
        aggregation = v.aggregation as AggregationType;
      const x = profile.columns.find((c) => c.name === v.xAxis),
        y = profile.columns.find((c) => c.name === v.yAxis);
      const numeric = (c: typeof x) =>
        c?.inferredType === 'number' || c?.inferredType === 'integer';
      if (
        !x ||
        !y ||
        !['bar', 'line', 'pie', 'scatter', 'histogram', 'boxplot'].includes(chartType) ||
        !['none', 'count', 'avg', 'sum', 'min', 'max'].includes(aggregation) ||
        !['none', 'value_desc', 'value_asc', 'label_asc'].includes(String(v.sortBy))
      )
        throw new Error('Invalid chart specification.');
      if (
        (['scatter', 'histogram'].includes(chartType) && !numeric(x)) ||
        (chartType !== 'histogram' &&
          (aggregation !== 'count' || ['scatter', 'boxplot'].includes(chartType)) &&
          !numeric(y))
      )
        throw new Error('Choose a numeric measurement for the requested chart.');
      return {
        chartType,
        xAxis: x.name,
        yAxis: y.name,
        aggregation,
        sortBy: v.sortBy as ChartConfig['sortBy'],
        title: textField(v.title),
        xLabel: textField(v.xLabel),
        yLabel: textField(v.yLabel),
        rationale: textField(v.rationale),
      };
    },
    local: () => localChart(instruction, profile),
  });
  const { rationale: _reason, ...config } = proposed;
  return {
    config,
    rationale:
      config.chartType +
      ' chart using ' +
      config.xAxis +
      ' and ' +
      config.yAxis +
      ' from the selected CSV. ' +
      (config.aggregation === 'none'
        ? 'Uses the observed measurements.'
        : 'Aggregation: ' + config.aggregation + '.'),
  };
}
