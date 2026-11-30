import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const cloud = vi.hoisted(() => ({ json: vi.fn(), text: vi.fn() }));
vi.mock('../server/lib/gemini.ts', async (original) => ({
  ...(await original<typeof import('../server/lib/gemini.ts')>()),
  isGeminiConfigured: () => true,
  generateJson: cloud.json,
  generateText: cloud.text,
}));
import {
  answerDocumentQuestion,
  chunkDocumentText,
  generateDocumentQuestions,
  summarizeDocument,
} from '../server/agents/ragAgent.ts';
import { lastProvider } from '../server/providers/providerGateway.ts';

beforeEach(() => vi.stubEnv('DATAMIND_OLLAMA_DISABLED', '1'));
afterEach(() => vi.unstubAllEnvs());
const source = 'Citrine shipped 317 crates. Violet shipped 53 crates.';

it('routes a cloud answer with unsupported measurements and a real-looking citation through the exact-quote fallback', async () => {
  cloud.json.mockResolvedValue({
    grounded: true,
    answer: 'Citrine shipped 830 crates [Chunk #1].',
    citedPassages: [{ chunkNumber: 1, quote: 'Citrine shipped 317 crates.' }],
  });
  const result = await answerDocumentQuestion(
    'Synthetic inventory',
    'How many crates did Citrine ship?',
    chunkDocumentText(source, 1),
  );
  expect(result.answer).toContain('317');
  expect(result.answer).not.toContain('830');
  expect(result.citations[0].highlightPassage).toBe('Citrine shipped 317 crates.');
  expect(lastProvider('documentQA')).toBe('rules');
});

it('rejects malformed cloud study cards and unsupported summary quantities', async () => {
  cloud.json.mockResolvedValue({ items: [{ question: 'When?', suggestedAnswer: 'Mars' }] });
  const study = await generateDocumentQuestions('Synthetic inventory', source);
  expect(study.every((item) => source.includes(item.suggestedAnswer))).toBe(true);
  expect(lastProvider('study')).toBe('rules');
  cloud.text.mockResolvedValue('Shipments reached 21,000 crates.');
  expect(await summarizeDocument('Synthetic inventory', source)).toContain('317 crates');
  expect(lastProvider('summary')).toBe('rules');
});
