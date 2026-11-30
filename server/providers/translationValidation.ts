import { francAll } from 'franc-min';

const codes: Record<string, string> = {
  en: 'eng',
  es: 'spa',
  fr: 'fra',
  de: 'deu',
  hi: 'hin',
  ja: 'jpn',
  pt: 'por',
};
const languageIds = Object.values(codes);
function numbers(text: string) {
  const normalized = text.normalize('NFKC').replace(/[०-९]/g, (n) => String(n.charCodeAt(0) - 0x966));
  return (normalized.match(/\d+(?:[.,]\d+)*/g) ?? [])
    .map((n) => n.replace(/[.,](?=\d{3}(?:[.,]|$))/g, '').replace(',', '.'))
    .sort()
    .join('|');
}
export function validateTranslation(output: string, input: string, source?: string, target?: string) {
  if (typeof output !== 'string' || !output.trim()) throw Error('No translation returned.');
  const text = output.trim();
  if (numbers(text) !== numbers(input)) throw Error('Quantities changed in translation.');
  if (!target || !codes[target] || !/\p{L}/u.test(input)) return text;
  if (target === 'hi' && !/\p{Script=Devanagari}/u.test(text))
    throw Error('Expected Hindi translation.');
  if (target === 'ja' && !/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(text))
    throw Error('Expected Japanese translation.');
  if (
    source &&
    source !== 'auto' &&
    source !== target &&
    text.toLocaleLowerCase() === input.trim().toLocaleLowerCase() &&
    input.trim().split(/\s+/).length >= 3
  )
    throw Error('The model repeated the source.');
  // Short names and loanwords have too little evidence for confident language identification.
  if (text.length >= 16 && text.split(/\s+/).length >= 3) {
    const ranked = francAll(text, { only: languageIds, minLength: 10 });
    const expected = ranked.find(([code]) => code === codes[target]);
    if (ranked[0]?.[0] !== 'und' && ranked[0]?.[0] !== codes[target] && (!expected || expected[1] < 0.8))
      throw Error('The result does not match the selected language.');
  }
  return text;
}
