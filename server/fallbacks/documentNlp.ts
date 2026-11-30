import { createRequire } from 'node:module';
import type { WinkMethods, ItemToken, TokenItsFunction } from 'wink-nlp';
import type { RetrievedChunk } from '../agents/ragAgent.ts';

const require = createRequire(import.meta.url);
let engine: WinkMethods | undefined;
function nlp(): WinkMethods {
  return (engine ??= require('wink-nlp')(require('wink-eng-lite-web-model')));
}
const segmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' });
const questionWords = new Set([
  'many',
  'much',
  'tell',
  'say',
  'document',
  'according',
  'report',
  'please',
  'give',
  'describe',
  'state',
  'list',
  'question',
  'mention',
  'identify',
  'number',
  'total',
  'information',
]);
export function terms(text: string) {
  const parser = nlp();
  const values = new Set<string>();
  // wink's declaration for lemma omits the internal cache argument accepted by token.out.
  const lemma = parser.its.lemma as unknown as TokenItsFunction<string>;
  parser
    .readDoc(text)
    .tokens()
    .each((t: ItemToken) => {
      const word = String(t.out(lemma)).toLocaleLowerCase();
      if (!t.out(parser.its.stopWordFlag) && /[\p{L}\p{N}]/u.test(word) && !questionWords.has(word))
        values.add(word);
    });
  return values;
}
function sentences(text: string) {
  return text
    .split(/\n+/)
    .flatMap((line) => Array.from(segmenter.segment(line), (s) => s.segment.trim()))
    .filter(Boolean);
}
function intersection(a: Set<string>, b: Set<string>) {
  let count = 0;
  for (const term of a) if (b.has(term)) count++;
  return count;
}
function sentenceAnalysis(text: string) {
  const parser = nlp(),
    doc = parser.readDoc(text);
  const entities = doc.entities().out(parser.its.detail) as Array<{ value: string; type: string }>;
  const sentiment = Number(doc.out(parser.its.sentiment));
  return { entities, sentiment };
}
export function salientSentences(text: string, count = 5) {
  const rows = sentences(text).map((sentence, i) => ({ sentence, i, words: terms(sentence) }));
  const freq = new Map<string, number>();
  for (const { words } of rows) for (const term of words) freq.set(term, (freq.get(term) ?? 0) + 1);
  const ranked = rows
    .map((row) => {
      const centrality = Array.from(row.words).reduce(
        (score, t) => score + Math.log1p(freq.get(t) ?? 0),
        0,
      );
      return {
        ...row,
        score:
          centrality / Math.sqrt(Math.max(1, row.words.size)) + (/\d/.test(row.sentence) ? 0.45 : 0),
      };
    })
    .sort((a, b) => b.score - a.score);
  const picked: typeof rows = [];
  for (const row of ranked) {
    if (
      picked.some(
        (prev) =>
          prev.sentence === row.sentence ||
          intersection(prev.words, row.words) /
            Math.max(1, prev.words.size + row.words.size - intersection(prev.words, row.words)) >
            0.7,
      )
    )
      continue;
    picked.push(row);
    if (picked.length === count) break;
  }
  return picked.sort((a, b) => a.i - b.i);
}
export const noEvidence = () => ({
  answer: 'The retrieved passages do not provide enough verified evidence to answer this question.',
  grounded: false,
  citedPassages: [],
});
export function extractiveAnswer(question: string, chunks: RetrievedChunk[]) {
  const anchors = terms(question);
  if (!anchors.size) return noEvidence();
  const concentration = /^\s*(?:when|how (?:many|much|long)|what (?:year|date|percentage|amount))/i.test(
    question,
  );
  // If a question introduces an unsupported subject or predicate, lexical proximity alone cannot establish an answer.
  const rows = chunks
    .flatMap((chunk) =>
      sentences(chunk.text).map((quote) => {
        const words = terms(quote);
        let score = intersection(anchors, words) / anchors.size;
        if (
          score < 1 ||
          (concentration &&
            !/\d|\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|hundred|million|billion)\b/i.test(
              quote,
            ))
        )
          score = 0;
        return { quote, chunkNumber: chunk.index + 1, score: score && score + 0.05 * chunk.score };
      }),
    )
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score);
  if (!rows.length) return noEvidence();
  const { quote, chunkNumber } = rows[0];
  return {
    answer: quote + ' [Chunk #' + chunkNumber + ']',
    grounded: true,
    citedPassages: [{ quote, chunkNumber }],
  };
}
export function extractiveSummary(text: string) {
  return salientSentences(text)
    .map(({ sentence }) => {
      if (sentence.length <= 1100) return '• ' + sentence;
      const boundary = sentence.lastIndexOf(' ', 1090);
      return '• ' + sentence.slice(0, boundary > 0 ? boundary : 1090) + '…';
    })
    .join('\n');
}
export function extractiveQuestions(text: string) {
  return salientSentences(text).map(({ sentence, words }) => {
    const { entities } = sentenceAnalysis(sentence);
    const key = entities.find(
      (entity) => sentence.includes(entity.value) && entity.value !== sentence,
    )?.value;
    if (key)
      return {
        question: 'Complete the source statement: “' + sentence.replace(key, '___') + '”',
        suggestedAnswer: key,
      };
    const topic = Array.from(words).slice(0, 2).join(' / ');
    return {
      question: topic
        ? 'What does the source say about ' + topic + '?'
        : 'What statement appears in this passage?',
      suggestedAnswer: sentence,
    };
  });
}
export function extractiveExplanation(selected: string, context: string) {
  const { entities, sentiment } = sentenceAnalysis(selected);
  const details: string[] = [];
  const definitions = Array.from(
    selected.matchAll(/\b([\p{L}][\p{L} -]{1,45}?) (?:means|refers to|is defined as) ([^.!?\n]+)/giu),
  );
  for (const match of definitions.slice(0, 2))
    details.push(match[1].trim() + ' means ' + match[2].trim() + '.');
  const labels: Record<string, string> = {
    DATE: 'Date',
    TIME: 'Time',
    MONEY: 'Amount',
    PERCENT: 'Percentage',
    QUANTITY: 'Quantity',
    DURATION: 'Duration',
    CARDINAL: 'Number',
  };
  for (const entity of entities.slice(0, 5))
    if (labels[entity.type]) details.push(labels[entity.type] + ' · ' + entity.value);
  if (Math.abs(sentiment) >= 0.35)
    details.push('The English wording has a ' + (sentiment < 0 ? 'negative' : 'positive') + ' tone.');
  const anchors = terms(selected);
  const nearby = sentences(context)
    .filter((s) => !s.includes(selected) && !selected.includes(s))
    .map((s) => ({ s, hits: intersection(anchors, terms(s)) }))
    .sort((a, b) => b.hits - a.hits)[0];
  if (nearby?.hits) details.push('Related statement in the document: “' + nearby.s + '”');
  if (!details.length) {
    const keywords = Array.from(anchors).slice(0, 5);
    return (
      'Passage: “' +
      selected +
      '”' +
      (keywords.length ? '\nKey terms in the passage: ' + keywords.join(', ') + '.' : '')
    );
  }
  return 'Passage: “' + selected + '”\n' + details.join('\n');
}
