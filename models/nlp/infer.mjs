// Isolated process. The only network-enabled part of the model runtime is provision.mjs.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

globalThis.fetch = async () => {
  throw Error('Network disabled in local inference');
};
const manifest = JSON.parse(await readFile(new URL('./manifest.json', import.meta.url), 'utf8'));
const weights = process.env.DATAMIND_NLP_MODELS || fileURLToPath(new URL('./weights/', import.meta.url));
let current, pipe;
async function model(capability) {
  if (current !== capability) {
    await pipe?.dispose();
    pipe = undefined;
    current = undefined;
    const { env, pipeline } = await import('@huggingface/transformers');
    env.allowRemoteModels = false;
    env.useBrowserCache = false;
    env.useFSCache = false;
    const { model, revision } = manifest[capability];
    pipe = await pipeline(
      capability === 'embedding' ? 'feature-extraction' : 'translation',
      path.join(weights, model, revision),
      {
        local_files_only: true,
        device: 'cpu',
        dtype: 'q8',
        session_options: { intraOpNumThreads: 2, interOpNumThreads: 1 },
      },
    );
    current = capability;
  }
  return pipe;
}

async function translate(text, source, target) {
  if (source === 'auto') {
    const { franc } = await import('franc-min');
    const codes = { eng: 'en', spa: 'es', fra: 'fr', deu: 'de', hin: 'hi', jpn: 'ja', por: 'pt' };
    source = codes[franc(text, { minLength: 10 })];
    if (!source) throw Error('Choose the source language for this passage.');
  }
  if (source === target) return text;
  const translator = await model('translation');
  // Keep paragraph boundaries. Bisect at a word boundary until the tokenizer confirms the input fits.
  async function part(value) {
    if (!value.trim()) return value;
    const tokens = translator.tokenizer(value, { truncation: false }).input_ids.dims.at(-1);
    if (tokens > 192) {
      let middle = Math.floor(value.length / 2);
      const space = value.lastIndexOf(' ', middle);
      if (space > middle / 2) middle = space + 1;
      return (await part(value.slice(0, middle))) + ' ' + (await part(value.slice(middle)));
    }
    const result = await translator(value, {
      src_lang: source,
      tgt_lang: target,
      max_new_tokens: Math.min(512, tokens * 3 + 32),
      num_beams: 2,
    });
    const translation = result[0]?.translation_text?.trim();
    if (!translation) throw Error('Empty translation');
    return translation;
  }
  const translated = [];
  for (const paragraph of text.split('\n')) translated.push(await part(paragraph));
  return translated.join('\n');
}

process.on('message', async ({ id, job }) => {
  try {
    let value;
    if (job.capability === 'extractive-summary' || job.capability === 'extractive-study') {
      const { tsImport } = await import('tsx/esm/api');
      const nlp = await tsImport('../../server/fallbacks/documentNlp.ts', import.meta.url);
      value =
        job.capability === 'extractive-summary'
          ? nlp.extractiveSummary(job.text)
          : nlp.extractiveQuestions(job.text);
    } else if (job.capability === 'embedding') {
      const encoder = await model('embedding');
      value = [];
      for (let i = 0; i < job.texts.length; i += 8) {
        const result = await encoder(job.texts.slice(i, i + 8), { pooling: 'mean', normalize: true });
        value.push(...result.tolist());
      }
    } else {
      value = await translate(job.text, job.source, job.target);
    }
    process.send({
      id,
      value,
      rssBytes: process.memoryUsage().rss,
      peakRssKiB: process.resourceUsage().maxRSS,
    });
  } catch (error) {
    if (error?.message === 'Choose the source language for this passage.') {
      process.send({ id, code: 'source-language', error: error.message });
      return;
    }
    process.send({
      id,
      error:
        'Local document model could not complete inference. Check model integrity and available memory.',
    });
  }
});
process.on('disconnect', () => process.exit(0));
