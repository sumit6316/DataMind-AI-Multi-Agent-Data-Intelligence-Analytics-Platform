import type { CleaningOptions, DatasetProfile } from './cleaningAgent.ts';
import type { ChartConfig } from './visualizationAgent.ts';
import type { TableSchema } from './sqlAgent.ts';
import { CapabilityUnavailable } from '../providers/providerGateway.ts';

/** Treat punctuation and camel case as separators; never interpolate user text as SQL identifiers. */
function words(text: string) {
  return text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function resultObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Expected structured analytical output.');
  return value as Record<string, unknown>;
}

export function textField(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 32768)
    throw new Error('Missing or oversized analytical response field.');
  return value.trim();
}

export function checkedCleaning(value: unknown, columns: string[]): CleaningOptions {
  const v = resultObject(value);
  const missing = ['none', 'drop_rows', 'fill_mean', 'fill_median', 'fill_mode', 'fill_constant'];
  if (
    !missing.includes(String(v.missingStrategy)) ||
    !['none', 'cap_iqr', 'remove_iqr'].includes(String(v.outlierStrategy)) ||
    [v.removeDuplicates, v.trimWhitespace, v.standardizeTypes].some(
      (flag) => typeof flag !== 'boolean',
    )
  )
    throw new Error('Invalid cleaning rule.');
  const strategies = Object.entries(resultObject(v.columnStrategies ?? {}));
  if (strategies.some(([name, rule]) => !columns.includes(name) || !missing.includes(String(rule))))
    throw new Error('Unknown cleaning field or rule.');
  if (
    (v.missingStrategy === 'fill_constant' ||
      strategies.some(([, rule]) => rule === 'fill_constant')) &&
    (typeof v.customConstant !== 'string' || !v.customConstant.trim())
  )
    throw new Error('Missing imputation constant.');
  return {
    removeDuplicates: v.removeDuplicates as boolean,
    trimWhitespace: v.trimWhitespace as boolean,
    standardizeTypes: v.standardizeTypes as boolean,
    missingStrategy: v.missingStrategy as CleaningOptions['missingStrategy'],
    outlierStrategy: v.outlierStrategy as CleaningOptions['outlierStrategy'],
    columnStrategies: Object.assign(
      Object.create(null),
      Object.fromEntries(strategies),
    ) as CleaningOptions['columnStrategies'],
    customConstant: typeof v.customConstant === 'string' ? v.customConstant : undefined,
  };
}
function named(request: string, name: string) {
  const phrase = ' ' + words(request) + ' ',
    field = words(name);
  return (
    phrase.includes(' ' + field + ' ') ||
    phrase.includes(' ' + field + 's ') ||
    (!!field && phrase.includes(' ' + field.replaceAll(' ', '') + ' '))
  );
}
function aggregation(text: string): ChartConfig['aggregation'] {
  if (/\b(mean|average|avg)\b/i.test(text)) return 'avg';
  if (/\b(minimum|min|lowest)\b/i.test(text)) return 'min';
  if (/\b(maximum|max|highest)\b/i.test(text)) return 'max';
  if (
    /\b(sum|total)\b/i.test(text) &&
    !/\b(total (number|count)|total (rows|records))\b/i.test(text)
  )
    return 'sum';
  if (/\b(count|how many|number of|frequency)\b/i.test(text)) return 'count';
  return 'none';
}
const numeric = (type: string) => /int|float|double|number|decimal|numeric|real|money/i.test(type);
const afterBy = (s: string) =>
  s.match(
    /\b(?:group(?:ed)? by|by|per|for each)\s+(.+?)(?=\s+(?:where|with|order|sort|limit)|$)/i,
  )?.[1] ?? '';
const noUnsupported = (s: string, capability: 'sql' | 'chart') => {
  if (
    /\b(?:join|median|percentile|distinct count|percent change|moving average|year.over.year|month.over.month|forecast)\b/i.test(
      s,
    )
  )
    throw new CapabilityUnavailable(
      capability,
      'This request needs a model, or a more specific count, sum, average, minimum or maximum.',
    );
};

export function localSql(question: string, schema: TableSchema[], dialect: string) {
  noUnsupported(question, 'sql');
  const namedTables = schema.filter((t) => named(question, t.tableName));
  const candidates = namedTables.length
    ? namedTables
    : schema.length === 1
      ? schema
      : schema.filter((t) => t.columns.some((c) => named(question, c.name)));
  if (candidates.length !== 1)
    throw new CapabilityUnavailable(
      'sql',
      'Name one table from the selected schema to draft a local query.',
    );
  const table = candidates[0],
    q = (s: string) =>
      dialect.toLowerCase() === 'mysql'
        ? '`' + s.replaceAll('`', '``') + '`'
        : '"' + s.replaceAll('"', '""') + '"';
  const where = question.match(/\bwhere\s+(.+?)(?=\s+(?:group by|order by|limit)\s|$)/i);
  let clause = '';
  if (where) {
    const comparison = where[1]
      .trim()
      .replace(/[?.]$/, '')
      .match(/^(.+?)\s*(>=|<=|!=|<>|=|>|<|equals\b|is\b|greater than\b|less than\b)\s*(.+)$/i);
    const col = comparison && table.columns.find((c) => words(c.name) === words(comparison[1]));
    if (!comparison || !col || /\b(and|or)\b/i.test(comparison[3]))
      throw new CapabilityUnavailable('sql', 'Use one filter in the form “where column = value”.');
    const raw = comparison[3].trim().replace(/^(['"])(.*)\1$/, '$2');
    if (!raw || raw.length > 160)
      throw new CapabilityUnavailable('sql', 'Enter a single filter value.');
    const op =
      ({ equals: '=', is: '=', 'greater than': '>', 'less than': '<' } as Record<string, string>)[
        comparison[2].toLowerCase()
      ] ?? comparison[2];
    if (numeric(col.type) && !/^[+-]?\d+(?:\.\d+)?$/.test(raw))
      throw new CapabilityUnavailable('sql', 'Use a numeric comparison value for '+col.name+'.');
    if (/^not\b/i.test(comparison[3].trim()) || /^null$/i.test(raw))
      throw new CapabilityUnavailable('sql','Use the SQL editor for negation or SQL NULL predicates.');
    const literal =
      /^[+-]?\d+(?:\.\d+)?$/.test(raw) && numeric(col.type)
        ? raw
        : "'" + raw.replaceAll("'", "''") + "'";
    clause = ' WHERE ' + q(col.name) + ' ' + op + ' ' + literal;
  } else if (
    /\b(?:where|whose|filter(?:ed)?|equal(?:s| to)|greater than|less than|between|since|excluding|only (?:in|for))\b/i.test(
      question,
    )
  ) {
    throw new CapabilityUnavailable(
      'sql',
      'Specify the filter as “where column = value” to include it in a local query.',
    );
  }
  const request = where ? question.replace(where[0], '') : question;
  const fields = table.columns.filter((c) => named(request, c.name));
  const aggregate = aggregation(request);
  const groupText = afterBy(request);
  const groups =
    aggregate !== 'none' && groupText ? table.columns.filter((c) => named(groupText, c.name)) : [];
  if (aggregate !== 'none' && groupText && !groups.length)
    throw new CapabilityUnavailable('sql', 'Name the exact column to group by.');
  const measures = fields.filter((c) => numeric(c.type) && !groups.includes(c));
  let label: string, projections: string[];
  if (aggregate === 'count') {
    label = 'count';
    projections = ['COUNT(*)'];
  } else if (aggregate !== 'none') {
    if (measures.length !== 1)
      throw new CapabilityUnavailable('sql', 'Name one numeric column to aggregate.');
    label = aggregate + '_' + measures[0].name;
    projections = [aggregate.toUpperCase() + '(' + q(measures[0].name) + ')'];
  } else {
    label = 'rows';
    const selection=request.match(/^(?:please\s+)?(?:show|select|list|print)\s+(?:all\s+)?(.+?)(?=\s+from\b|\s+order by\b|\s+limit\b|$)/i)?.[1];
    const requested=selection?.split(/,|\s+and\s+/i);
    if (requested && requested.length>1 && requested.some(part=>!table.columns.some(c=>named(part,c.name))))
      throw new CapabilityUnavailable('sql','Name each requested column as it appears in the selected schema.');
    if (
      !fields.length &&
      !/\b(?:all (rows|records|columns)|(?:show|list) all\s*[?.]?$|sample|preview|first \d+ (?:rows|records)|top \d+ (?:rows|records))\b/i.test(
        request,
      )
    )
      throw new CapabilityUnavailable(
        'sql',
        'Name the columns to list, or ask for a count, average or total by a field.',
      );
    projections = fields.length ? fields.map((c) => q(c.name)) : ['*'];
  }
  if (aggregate !== 'none')
    projections = [...groups.map((c) => q(c.name)), projections[0] + ' AS ' + q(label)];
  let sql = 'SELECT ' + projections.join(', ') + ' FROM ' + q(table.tableName) + clause;
  if (groups.length) sql += ' GROUP BY ' + groups.map((c) => q(c.name)).join(', ');
  const order = /\b(top|bottom|descending|ascending|rank|order by|sort by|highest|lowest)\b/i.test(
    request,
  );
  if (order) {
    const field =
      aggregate !== 'none'
        ? label
        : (fields.find((c) => named(request.split(/\b(?:sort|order) by\b/i)[1] ?? '', c.name))
            ?.name ?? measures[0]?.name);
    if (!field) throw new CapabilityUnavailable('sql', 'Name the field to sort by.');
    sql +=
      ' ORDER BY ' +
      q(field) +
      (/\b(bottom|lowest|asc|ascending)\b/i.test(request) ? ' ASC' : ' DESC');
  }
  const limit = request.match(/\b(?:top|bottom|first|limit)\s+(\d{1,4})\b/i)?.[1];
  if (limit) sql += ' LIMIT ' + Math.min(500, Math.max(1, Number(limit)));
  return {
    sql,
    explanation:
      'Reads ' +
      table.tableName +
      ' and ' +
      (aggregate === 'none'
        ? 'lists ' + (fields.map((c) => c.name).join(', ') || 'its columns')
        : 'computes ' + label) +
      (groups.length ? ' for each ' + groups.map((c) => c.name).join(', ') : '') +
      '.',
    optimizationTips: [] as string[],
  };
}

export function localChart(request: string, profile: DatasetProfile) {
  noUnsupported(request, 'chart');
  if (/\b(where|filter|excluding|since|between)\b/i.test(request))
    throw new CapabilityUnavailable(
      'chart',
      'Use the chart editor’s filter controls to include this condition.',
    );
  const selected = profile.columns.filter((c) => named(request, c.name));
  const measures = selected.filter((c) => numeric(c.inferredType));
  const categories = selected.filter((c) => !numeric(c.inferredType));
  const allNumeric = profile.columns.filter((c) => numeric(c.inferredType));
  const recommendation =
    /\b(recommend|suggest|choose|suitable|best chart)\b/i.test(request) && !selected.length;
  const suggestedGroup = recommendation
    ? profile.columns.find(
        (c) =>
          c.inferredType !== 'identifier' &&
          !numeric(c.inferredType) &&
          c.uniqueCount > 0 &&
          c.uniqueCount <= 40,
      )
    : undefined;
  const type: ChartConfig['chartType'] = /scatter|relationship|correlation/i.test(request)
    ? 'scatter'
    : /box\s?plot/i.test(request)
      ? 'boxplot'
      : /histogram|distribution/i.test(request)
        ? 'histogram'
        : /pie|share|proportion/i.test(request)
          ? 'pie'
          : /line|trend/i.test(request)
            ? 'line'
            : recommendation && !suggestedGroup && allNumeric.length
              ? 'histogram'
              : 'bar';
  const group =
    profile.columns.find((c) => named(afterBy(request), c.name)) ?? categories[0] ?? suggestedGroup;
  const generalHistogram =
    /^(?:(?:please|show|plot|make|create|draw|a|an|the|me)\s+)*histogram[.!?]?$/i.test(
      request.trim(),
    );
  const measure =
    measures.find((c) => c !== group) ??
    (recommendation || (generalHistogram && allNumeric.length === 1) ? allNumeric[0] : undefined);
  let x: DatasetProfile['columns'][number] | undefined = group,
    y: DatasetProfile['columns'][number] | undefined = measure;
  let agg = recommendation && suggestedGroup ? ('count' as const) : aggregation(request);
  if (type === 'scatter') {
    if (measures.length !== 2)
      throw new CapabilityUnavailable('chart', 'Name two numeric fields for the scatter plot.');
    [x, y] = [...measures].sort(
      (a, b) => words(request).indexOf(words(a.name)) - words(request).indexOf(words(b.name)),
    );
    agg = 'none';
  } else if (type === 'histogram') {
    x = measure;
    y = measure;
    agg = 'none';
  } else {
    if (!x && selected.length === 1 && agg === 'count') x = selected[0];
    if (!x && type === 'line') x = profile.columns.find((c) => c.inferredType === 'date');
    if (type === 'boxplot') agg = 'none';
    else if (!y && agg === 'none') agg = 'count';
    else if (agg === 'none') agg = type === 'line' ? 'none' : 'sum';
    if (agg === 'count') y = x;
  }
  if (!x || !y)
    throw new CapabilityUnavailable(
      'chart',
      'Name the grouping column and numeric measure, or ask for a row count by one column.',
    );
  const config: ChartConfig = {
    chartType: type,
    xAxis: x.name,
    yAxis: y.name,
    aggregation: agg,
    sortBy: /\b(top|highest|descending)\b/i.test(request) ? 'value_desc' : 'none',
    title:
      type === 'histogram'
        ? 'Distribution of ' + x.name
        : agg === 'count'
          ? 'Record count by ' + x.name
          : y.name + ' by ' + x.name,
    xLabel: x.name,
    yLabel: type === 'histogram' || agg === 'count' ? 'Count' : y.name,
  };
  return {
    ...config,
    rationale:
      'Uses ' +
      x.name +
      (x === y ? '' : ' and ' + y.name) +
      ' from the selected CSV. ' +
      (agg === 'none' ? 'The chart uses the observed values.' : 'Aggregation: ' + agg + '.'),
  };
}

export function localCleaning(profile: DatasetProfile) {
  const columnStrategies: NonNullable<CleaningOptions['columnStrategies']> = Object.create(null);
  const columnNotes = profile.columns
    .filter((c) => c.missingCount || c.outlierCount)
    .map((c) => {
      if (c.missingCount && numeric(c.inferredType) && c.median !== undefined)
        columnStrategies[c.name] = 'fill_median';
      const missing = c.missingCount
        ? c.missingCount +
          ' missing; ' +
          (columnStrategies[c.name]
            ? 'preview median imputation.'
            : 'review absent values before changing them.')
        : '';
      return {
        column: c.name,
        advice: [missing, c.outlierCount ? c.outlierCount + ' IQR flags to inspect.' : '']
          .filter(Boolean)
          .join(' '),
      };
    });
  const options: CleaningOptions = {
    removeDuplicates: profile.duplicateRowCount > 0,
    trimWhitespace: true,
    standardizeTypes: false,
    missingStrategy: 'none',
    columnStrategies,
    outlierStrategy: 'none',
  };
  return {
    summary:
      'Profiled ' +
      profile.rowCount +
      ' rows: ' +
      profile.totalMissingCells +
      ' missing cells and ' +
      profile.duplicateRowCount +
      ' exact duplicates. Review the proposed changes before applying them.',
    recommendedOptions: options,
    columnNotes,
  };
}

export function localCleaningRequest(message: string): CleaningOptions {
  const options: CleaningOptions = {
    removeDuplicates: /deduplicat|duplicates?/i.test(message),
    trimWhitespace: /trim|whitespace/i.test(message),
    standardizeTypes: /standardiz|standardis|normalize types/i.test(message),
    missingStrategy: 'none',
    outlierStrategy: 'none',
  };
  if (/\b(drop|remove)\b.*\b(missing|null)\b/i.test(message)) options.missingStrategy = 'drop_rows';
  else if (/\b(impute|fill|replace)\b/i.test(message)) {
    const method = message.match(/\b(mean|average|median|mode)\b/i)?.[1]?.toLowerCase();
    if (!method)
      throw new CapabilityUnavailable(
        'cleaning',
        'Specify mean, median or mode for missing-value imputation.',
      );
    options.missingStrategy =
      method === 'median' ? 'fill_median' : method === 'mode' ? 'fill_mode' : 'fill_mean';
  }
  if (/\bcap\b.*outliers?/i.test(message)) options.outlierStrategy = 'cap_iqr';
  else if (/\b(?:remove|drop)\b.*outliers?/i.test(message)) options.outlierStrategy = 'remove_iqr';
  if (/\b(?:don.t|not|except|exclude|only in)\b/i.test(message))
    throw new CapabilityUnavailable(
      'cleaning',
      'Review the individual cleaning checkboxes for exclusions or column-specific rules.',
    );
  if (!Object.values(options).some((v) => v === true || (typeof v === 'string' && v !== 'none')))
    throw new CapabilityUnavailable(
      'cleaning',
      'Choose a cleaning operation, such as removing exact duplicates or trimming whitespace.',
    );
  return options;
}

export function describeProfile(
  name: string,
  version: string,
  profile: DatasetProfile,
  request: string,
) {
  const base =
    name +
    ' (' +
    version +
    '): ' +
    profile.rowCount +
    ' rows, ' +
    profile.colCount +
    ' columns, ' +
    profile.totalMissingCells +
    ' missing cells and ' +
    profile.duplicateRowCount +
    ' duplicate rows.';
  const mentioned = profile.columns.filter((c) => named(request, c.name));
  const focus = mentioned.length
    ? mentioned
    : [...profile.columns].sort((a, b) => b.missingCount - a.missingCount).slice(0, 3);
  return [
    base,
    ...focus.map(
      (c) =>
        c.name +
        ': ' +
        c.inferredType +
        ', ' +
        c.missingCount +
        ' missing, ' +
        c.uniqueCount +
        ' distinct' +
        (c.mean === undefined
          ? ''
          : ', mean ' +
            Number(c.mean.toPrecision(6)) +
            ', median ' +
            c.median +
            ', range ' +
            c.min +
            '–' +
            c.max) +
        (c.outlierCount ? ', ' + c.outlierCount + ' IQR flags' : '') +
        '.',
    ),
  ].join('\n');
}
