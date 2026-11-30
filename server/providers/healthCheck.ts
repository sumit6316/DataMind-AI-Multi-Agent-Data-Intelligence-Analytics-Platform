import { isGeminiConfigured } from '../lib/gemini.ts';
import { getLlmReadiness } from './localLlmProvider.ts';
import { getNlpReadiness } from './documentModels.ts';
import { getMediaReadiness } from './mediaReadiness.ts';
import { lastProvider, providerState, type Capability } from './providerGateway.ts';

const capabilities: { id: Capability; label: string; rules?: string }[] = [
  { id: 'classification', label: 'Intent recognition', rules: 'Intent rules' },
  { id: 'cleaning', label: 'Cleaning', rules: 'Profile-based rules' },
  { id: 'profile', label: 'Dataset insights', rules: 'Computed statistics' },
  { id: 'chart', label: 'Visualizations', rules: 'Schema-based charts' },
  { id: 'sql', label: 'SQL', rules: 'Schema-based queries' },
  { id: 'chat', label: 'AI Chat', rules: 'Workspace actions' },
  { id: 'documentQA', label: 'Document questions', rules: 'Passage retrieval' },
  { id: 'summary', label: 'Summaries', rules: 'Extractive summary' },
  { id: 'study', label: 'Study questions', rules: 'Passage-based questions' },
  { id: 'explanation', label: 'Selected text', rules: 'Passage context' },
  { id: 'embedding', label: 'Search', rules: 'Lexical search' },
  { id: 'translation', label: 'Translation' },
  { id: 'transcription', label: 'Audio files' },
  { id: 'streaming', label: 'Microphone' },
  { id: 'video', label: 'Video' },
];
export async function getAiHealth() {
  const [llm, nlp, media] = await Promise.all([
    getLlmReadiness(),
    getNlpReadiness(),
    getMediaReadiness(),
  ]);
  const cloud = providerState('gemini');
  const configured = isGeminiConfigured();
  const gemini = !configured
    ? 'Key absent'
    : cloud.blocked
      ? 'Cooling down'
      : cloud.verified
        ? 'Recently verified'
        : 'Awaiting request';
  const initializing = llm.ready && providerState('ollama').busy && !providerState('ollama').verified;
  const mode =
    gemini === 'Recently verified'
      ? 'Online AI'
      : gemini === 'Awaiting request'
        ? 'Online AI configured'
        : initializing
          ? 'Model initializing'
          : llm.ready
            ? 'Local AI'
            : 'Limited offline mode';
  return {
    mode,
    gemini,
    localModel: llm.model,
    localState: llm.state,
    localCompute: llm.compute,
    capabilities: capabilities.map(({ id, label, rules }) => {
      const alternatives: string[] = [];
      const add = (ready: boolean, provider: string, name: string) => {
        if (ready && !providerState(provider, id).blocked) alternatives.push(name);
      };
      if (id === 'translation') add(nlp.translation, 'm2m100', 'M2M100');
      if (!['embedding', 'transcription', 'streaming', 'video'].includes(id))
        add(llm.ready, 'ollama', 'Local LLM');
      if (id === 'embedding') add(nlp.embedding, 'minilm', 'MiniLM semantic search');
      if (id === 'transcription') {
        add(media.whisper, 'whisper', 'Whisper.cpp');
        add(media.sherpa, 'sherpa', 'Sherpa ONNX');
      }
      if (id === 'streaming') {
        add(media.sherpa, 'sherpa', 'Sherpa ONNX');
        add(media.whisper, 'whisper', 'Whisper windowed audio');
      }
      if (id === 'video') {
        add(media.comfyui, 'comfyui', 'ComfyUI');
        add(media.ffmpeg, 'ffmpeg', 'FFmpeg camera motion');
      }
      if (rules) alternatives.push(rules);
      const current = providerState('gemini', id);
      return {
        id,
        label,
        local: alternatives.join(' · ') || 'Model unavailable',
        lastProvider: lastProvider(id) ?? null,
        cloud: !configured
          ? 'Key absent'
          : current.blocked
            ? 'Cooling down'
            : current.verified
              ? 'Recently verified'
              : 'Awaiting request',
      };
    }),
  };
}
