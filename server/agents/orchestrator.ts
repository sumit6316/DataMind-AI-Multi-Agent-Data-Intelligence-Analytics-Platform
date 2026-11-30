import {
  DatasetRecord,
  DbConnectionRecord,
  DocumentRecord,
  connectionFile,
  datasetFile,
  executeSql,
  newId,
  queryAll,
} from '../db/store.ts';
import { runDatasetJob } from '../lib/datasetJobs.ts';
import { generateChartFromPrompt } from './visualizationAgent.ts';
import { generateSqlFromNaturalLanguage, type TableSchema } from './sqlAgent.ts';
import { answerDocumentQuestion, documentSource, summarizeDocument } from './ragAgent.ts';
import { aiJson, aiText, Type } from '../providers/language.ts';
import { pythonClassifierEndpoint } from '../providers/classifierEndpoint.ts';
import {
  CapabilityUnavailable,
  currentProviderSignal,
  runCapability,
} from '../providers/providerGateway.ts';
import {
  checkedCleaning,
  describeProfile,
  localCleaningRequest,
  resultObject,
} from './localAnalytics.ts';

const agents = [
  'data_cleaning',
  'profile',
  'visualization',
  'sql',
  'rag',
  'general_analyst',
] as const;
type AgentRoute = (typeof agents)[number];
export interface OrchestratorInput {
  userId: string;
  message: string;
  datasetId?: string;
  documentId?: string;
  connectionId?: string;
  version?: 'original' | 'cleaned';
  sessionId?: string;
  signal?: AbortSignal;
}
export interface OrchestratorOutput {
  agentUsed: AgentRoute;
  reasoning: string;
  reply: string;
  artifact?: {
    type: 'cleaning_plan' | 'profile' | 'chart' | 'sql' | 'rag';
    data: Record<string, unknown>;
  };
  taskId: string;
}

export function chooseAsset<T extends { id: string; name: string }>(
  list: T[],
  id: string | undefined,
  message: string,
  kind: string,
): T {
  if (id) {
    const selected = list.find((item) => item.id === id);
    if (!selected)
      throw new Error(`This ${kind} is no longer available. Select another in the context bar.`);
    return selected;
  }
  const named = list.filter((item) => message.toLowerCase().includes(item.name.toLowerCase()));
  if (named.length === 1) return named[0];
  if (!named.length && list.length === 1) return list[0];
  throw new Error(
    list.length
      ? `Select the intended ${kind} in the context bar, then send again.`
      : `Add a ${kind} to your workspace and try again.`,
  );
}

async function classify(input: OrchestratorInput, conversation: string): Promise<AgentRoute> {
  const message = input.message.toLowerCase();
  if (/\b(clean|trim whitespace|remove duplicates|deduplicate|impute|fill missing)\b/.test(message))
    return 'data_cleaning';
  if (/\b(profile|distribution of missing|missing values|completeness|statistics)\b/.test(message))
    return 'profile';
  if (/\b(plot|chart|graph|visualiz\w*|histogram|boxplot)\b/.test(message)) return 'visualization';
  if (/\b(sql|database|query)\b/.test(message)) return 'sql';
  if (/\b(document|pdf|passage|summarize the report)\b/.test(message)) return 'rag';
  if (
    (input.datasetId || /\b(dataset|spreadsheet|csv)\b/i.test(message)) &&
    /\b(mean|average|median|min|max|minimum|maximum|outliers?|skew|summari[sz]e|interpret|insights?|describe|quality|how many rows|column names)\b/i.test(
      message,
    )
  )
    return 'profile';
  if (input.documentId && /\b(what|who|when|summari[sz]e|where|why|explain)\b/i.test(message))
    return 'rag';
  if (input.connectionId && /\b(list|count|select|show|average|total|print)\b/i.test(message))
    return 'sql';
  const classifierEndpoint = pythonClassifierEndpoint();
  if (classifierEndpoint) {
    try {
      return await runCapability<AgentRoute>(
        'classification',
        [
          {
            id: 'python-classifier',
            timeoutMs: 2500,
            async run(signal) {
              const response = await fetch(classifierEndpoint, {
                method: 'POST',
                redirect: 'error',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ user_request: input.message }),
                signal,
              });
              if (!response.ok)
                throw Object.assign(new Error('Classifier unavailable.'), {
                  status: response.status,
                });
              const data = resultObject(await response.json());
              return data.agent as AgentRoute;
            },
            validate(agent) {
              if (!agents.includes(agent)) throw new Error('Unsupported classification.');
              return agent;
            },
          },
        ],
        { signal: input.signal },
      );
    } catch (error) {
      input.signal?.throwIfAborted();
      currentProviderSignal()?.throwIfAborted();
      if (!(error instanceof CapabilityUnavailable)) throw error;
    }
  }
  input.signal?.throwIfAborted();
  const decision = await aiJson({
    capability: 'classification',
    prompt: `Classify this request using recent conversation context. Available tools: ${agents.join(', ')}. Attachments: ${[input.datasetId && 'dataset', input.connectionId && 'database', input.documentId && 'document'].filter(Boolean).join(', ')}. Recent messages: ${conversation}\nCurrent request: ${input.message}`,
    schema: {
      type: Type.OBJECT,
      properties: { agent: { type: Type.STRING, enum: [...agents] } },
      required: ['agent'],
    },
    validate(raw) {
      const agent = resultObject(raw).agent as AgentRoute;
      if (!agents.includes(agent)) throw new Error('Unknown workspace intent.');
      return { agent };
    },
    local: () => ({ agent: 'general_analyst' as AgentRoute }),
  });
  if (!agents.includes(decision.agent))
    throw new Error('Could not identify a supported tool. Try a more specific request.');
  return decision.agent;
}

export async function runOrchestrator(input: OrchestratorInput): Promise<OrchestratorOutput> {
  const taskId = newId('task');
  const version = input.version ?? 'original';
  executeSql(
    'INSERT INTO tasks (id, user_id, agent_type, title, status, input_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [
      taskId,
      input.userId,
      'orchestrator',
      input.message.slice(0, 80),
      'running',
      JSON.stringify({
        message: input.message,
        datasetId: input.datasetId,
        documentId: input.documentId,
        connectionId: input.connectionId,
        version,
      }),
      new Date().toISOString(),
    ],
  );
  try {
    const history = input.sessionId
      ? queryAll<{ role: string; content: string }>(
          'SELECT role, content FROM chat_messages WHERE session_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 8',
          [input.sessionId, input.userId],
        )
      : [];
    const conversation = history
      .reverse()
      .map((m) => `${m.role}: ${m.content.slice(0, 1000)}`)
      .join('\n');
    const agentUsed = await classify(input, conversation);
    input.signal?.throwIfAborted();
    let reply: string;
    let artifact: OrchestratorOutput['artifact'];
    if (agentUsed === 'rag') {
      const docs = queryAll<DocumentRecord>('SELECT * FROM documents WHERE user_id = ?', [
        input.userId,
      ]);
      const doc = chooseAsset(docs, input.documentId, input.message, 'document');
      if (/\bsummar(?:ize|ise|y)\b/i.test(input.message)) {
        reply = await summarizeDocument(doc.name, doc.full_text);
        artifact = {
          type: 'rag',
          data: { documentId: doc.id, documentName: doc.name, mode: 'summary' },
        };
      } else {
        const { chunks } = await documentSource(doc);
        const qa = await answerDocumentQuestion(doc.name, input.message, chunks);
        reply = qa.answer;
        artifact = {
          type: 'rag',
          data: { documentId: doc.id, documentName: doc.name, ...qa },
        };
      }
    } else if (agentUsed === 'sql') {
      const conns = queryAll<DbConnectionRecord>('SELECT * FROM db_connections WHERE user_id = ?', [
        input.userId,
      ]);
      const conn = chooseAsset(conns, input.connectionId, input.message, 'database');
      const result = await generateSqlFromNaturalLanguage(
        input.message,
        JSON.parse(conn.schema_json) as TableSchema[],
        conn.db_type,
      );
      if (!result.isValidReadOnly)
        throw new Error(
          result.validationError || 'The proposed query failed read-only validation.',
        );
      reply = `Prepared a query for ${conn.name}. ${result.explanation} ${connectionFile(conn) ? 'Review it in SQL Assistant before execution.' : 'This connection currently supplies a schema only.'}`;
      artifact = {
        type: 'sql',
        data: { connectionId: conn.id, sql: result.sql },
      };
    } else if (agentUsed === 'general_analyst') {
      reply = await aiText({
        capability: 'chat',
        prompt: `Conversation:\n${conversation}\nRequest:\n${input.message}`,
        system:
          'Provide concise general analytical guidance. You have no dataset or executed results in this turn.',
        local: () =>
          /^(hi|hello|hey)\b/i.test(input.message.trim())
            ? 'Hello! Select a dataset for a profile, a document for a cited answer, or a database for read-only SQL.'
            : 'I can answer from a selected workspace source. Ask for column statistics, a cleaning preview, a chart, a read-only query, or evidence from a document. Open-ended conversation requires a configured language model.',
      });
    } else {
      const datasets = queryAll<DatasetRecord>('SELECT * FROM datasets WHERE user_id = ?', [
        input.userId,
      ]);
      const ds = chooseAsset(datasets, input.datasetId, input.message, 'dataset');
      const source = datasetFile(ds, agentUsed === 'data_cleaning' ? 'original' : version);
      if (!source)
        throw new Error(
          'The selected CSV version is unavailable. Choose the original version or clean the file first.',
        );
      if (agentUsed === 'visualization') {
        const { config, rationale } = await generateChartFromPrompt(source, input.message);
        const output = await runDatasetJob({
          op: 'chart',
          path: source,
          config,
        });
        reply = rationale;
        artifact = {
          type: 'chart',
          data: { datasetId: ds.id, version, config, output },
        };
      } else if (agentUsed === 'profile') {
        const { profile } = await runDatasetJob({
          op: 'profile',
          path: source,
        });
        const facts = describeProfile(ds.name, version, profile, input.message).split('\n');
        if (/interpret|insight|explain|summari[sz]e/i.test(input.message) && facts.length > 1) {
          // Models select evidence; the application renders the computed values verbatim.
          const chosen = await aiJson({
            capability: 'profile',
            prompt:
              'Choose relevant fact indices for this question: ' +
              input.message +
              '\n' +
              JSON.stringify(facts.map((value, index) => ({ index, value }))),
            schema: {
              type: Type.OBJECT,
              properties: { indices: { type: Type.ARRAY, items: { type: Type.INTEGER } } },
              required: ['indices'],
            },
            validate(raw) {
              const indices = resultObject(raw).indices;
              if (
                !Array.isArray(indices) ||
                !indices.length ||
                indices.some((n) => !Number.isInteger(n) || n < 0 || n >= facts.length)
              )
                throw new Error('Unknown profile evidence.');
              return { indices: [...new Set([0, ...indices])].slice(0, 6) as number[] };
            },
            local: () => ({ indices: facts.map((_, i) => i).slice(0, 6) }),
          });
          reply = chosen.indices.map((i) => facts[i]).join('\n');
        } else reply = facts.join('\n');
        artifact = { type: 'profile', data: { datasetId: ds.id, version } };
      } else {
        const options = await aiJson({
          capability: 'cleaning',
          prompt: `Propose only the cleaning rules explicitly requested here: ${input.message}. Set unrequested rules to false or none.`,
          schema: {
            type: Type.OBJECT,
            properties: {
              removeDuplicates: { type: Type.BOOLEAN },
              trimWhitespace: { type: Type.BOOLEAN },
              standardizeTypes: { type: Type.BOOLEAN },
              missingStrategy: {
                type: Type.STRING,
                enum: ['none', 'drop_rows', 'fill_mean', 'fill_median', 'fill_mode'],
              },
              outlierStrategy: {
                type: Type.STRING,
                enum: ['none', 'cap_iqr', 'remove_iqr'],
              },
            },
            required: [
              'removeDuplicates',
              'trimWhitespace',
              'standardizeTypes',
              'missingStrategy',
              'outlierStrategy',
            ],
          },
          validate: (raw) => checkedCleaning(raw, []),
          local: () => localCleaningRequest(input.message),
        });
        const preview = await runDatasetJob({
          op: 'clean',
          path: source,
          options,
        });
        reply = `Cleaning preview for the original ${ds.name}: ${preview.beforeProfile.rowCount} → ${preview.afterProfile.rowCount} rows. Review and apply the proposed rules in Data Cleaning to save a cleaned version.`;
        artifact = {
          type: 'cleaning_plan',
          data: {
            datasetId: ds.id,
            version: 'original',
            options,
            operations: preview.operationsApplied,
          },
        };
      }
    }
    input.signal?.throwIfAborted();
    executeSql(
      'UPDATE tasks SET agent_type = ?, status = ?, output_json = ?, completed_at = ? WHERE id = ?',
      [
        agentUsed,
        'completed',
        JSON.stringify({ reply, artifact }),
        new Date().toISOString(),
        taskId,
      ],
    );
    return {
      agentUsed,
      reply,
      artifact,
      taskId,
      reasoning: 'Routed to the workspace tool.',
    };
  } catch (error) {
    const status = input.signal?.aborted ? 'cancelled' : 'failed';
    const message = input.signal?.aborted
      ? 'Request cancelled.'
      : error instanceof Error
        ? error.message
        : 'Analysis failed.';
    executeSql('UPDATE tasks SET status = ?, error_message = ?, completed_at = ? WHERE id = ?', [
      status,
      message,
      new Date().toISOString(),
      taskId,
    ]);
    if (!input.signal?.aborted && error instanceof Error) throw error;
    throw new Error(message);
  }
}
