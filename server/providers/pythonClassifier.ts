// Persistent, private stdio bridge for the optional standalone Python orchestrator.
import { createInterface } from 'node:readline';
import { aiJson, Type } from './language.ts';
const agents = ['data_cleaning', 'visualization', 'sql', 'rag', 'general_analyst'];
const keys = ['agent', 'reasoning', 'chart_type', 'x_axis', 'y_axis', 'sql'];
const schema = {
  type: Type.OBJECT,
  properties: {
    ...Object.fromEntries(keys.map((k) => [k, { type: Type.STRING }])),
    agent: { type: Type.STRING, enum: agents },
  },
  required: ['agent'],
};
for await (const line of createInterface({ input: process.stdin })) {
  try {
    const input = JSON.parse(line);
    if (typeof input.request !== 'string' || line.length > 32_000) throw Error();
    const result = await aiJson({
      capability: 'classification',
      system:
        'Select an analyst tool. Include only relevant chart axes or a read-only SQL suggestion grounded in the supplied schema.',
      prompt: JSON.stringify(input),
      schema,
      validate: (raw) => {
        if (!raw || typeof raw !== 'object' || !('agent' in raw) || !agents.includes(String(raw.agent)))
          throw Error();
        return Object.fromEntries(
          Object.entries(raw).filter(
            ([k, v]) => keys.includes(k) && typeof v === 'string' && v.length < 12_000,
          ),
        );
      },
    });
    process.stdout.write(JSON.stringify(result) + '\n');
  } catch {
    process.stdout.write('null\n');
  }
}
