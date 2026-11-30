import { currentProviderSignal } from '../providers/providerGateway.ts';
import { setTimeout as sleep } from 'node:timers/promises';
export { withProviderSignal } from '../providers/providerGateway.ts';
import { GoogleGenAI, Type } from '@google/genai';

export const GEMINI_TEXT_MODEL = process.env.GEMINI_TEXT_MODEL?.trim() || 'gemini-4-hydrogen';
export const GEMINI_FALLBACK_TEXT_MODEL =
  process.env.GEMINI_FALLBACK_TEXT_MODEL?.trim() || 'gemini-3.5-flash-lite';
export const GEMINI_EMBED_MODEL = 'gemini-embedding-2';
export const GEMINI_OMNI_MODEL = process.env.GEMINI_VIDEO_MODEL?.trim() || 'gemini-omni-1.2-flash';
export const GEMINI_LIVE_TRANSCRIBE_MODEL = process.env.GEMINI_TRANSCRIPTION_MODEL?.trim() || 'gemini-3.5-transcribe-live';

let cachedClient: GoogleGenAI | null = null;
let cachedLiveClient: GoogleGenAI | null = null;

function getErrorStatus(error: unknown): number | null {
  if (typeof error === 'object' && error !== null && 'status' in error) {
    const status = Number(error.status);
    if (Number.isInteger(status)) return status;
  }

  const match = String(error).match(/\b(400|401|403|404|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : null;
}

function isTransientGeminiError(error: unknown): boolean {
  const status = getErrorStatus(error);
  return (status !== null && [500, 502, 503, 504].includes(status)) || isTransportError(error);
}

function isTransportError(error: unknown): boolean {
  return error instanceof Error && /fetch failed|ENOTFOUND|ECONNRESET|ETIMEDOUT|network error/i.test(error.message);
}

/**
 * Retries transient provider overloads once, then switches to a lower-latency
 * model that is available to the same API key. This keeps ordinary requests
 * working when a single Gemini model is temporarily at capacity.
 */
async function generateWithFallback<T>(
  generate: (model: string) => Promise<T>
): Promise<T> {
  const models = [...new Set([GEMINI_TEXT_MODEL, GEMINI_FALLBACK_TEXT_MODEL].filter(Boolean))];

  let transportFailed = false;
  for (const [index, model] of models.entries()) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      currentProviderSignal()?.throwIfAborted();
      try {
        return await generate(model);
      } catch (error) {
        currentProviderSignal()?.throwIfAborted();
        const status = getErrorStatus(error);
        if (status === 429) throw new Error('Gemini reached a request limit. Check the project quota in Google AI Studio and retry when capacity is available.');
        if (status === 401 || status === 403 || /API_KEY_INVALID|API key not valid/i.test(String(error))) {
          throw new Error('Gemini rejected the credentials or model access. Check the server API key and its project permissions, then restart DataMind.');
        }
        if (status === 404 && index + 1 < models.length) break;
        if (status === 404) throw new Error('The configured Gemini text models are unavailable to this project. Choose supported text models in the server environment and restart DataMind.');
        if (!isTransientGeminiError(error)) throw new Error('Gemini could not complete this request. Review the input and try again.');
        transportFailed = isTransportError(error);
        if (attempt === 0) await sleep(350 + Math.floor(Math.random() * 300), undefined, {signal:currentProviderSignal()});
      }
    }
  }

  throw new Error(
    transportFailed ? 'DataMind could not reach Gemini. Check the server’s network connection and retry.' :
      'Gemini is temporarily busy after retrying the available models. Please try again in a moment.'
  );
}

export function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY;
  return Boolean(key && key.trim() && key !== 'MY_GEMINI_API_KEY');
}

export function getGeminiClient(): GoogleGenAI {
  if (!isGeminiConfigured()) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Set it in the server environment and restart DataMind.'
    );
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        retryOptions: {attempts:1},
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedClient;
}

export function getLiveGeminiClient(): GoogleGenAI {
  if (!isGeminiConfigured()) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Set it in the server environment and restart DataMind.'
    );
  }
  if (!cachedLiveClient) {
    cachedLiveClient = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        retryOptions: {attempts:1},
        apiVersion: 'v1beta',
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedLiveClient;
}

export async function generateText(
  prompt: string,
  systemInstruction?: string
): Promise<string> {
  const ai = getGeminiClient();
  const response = await generateWithFallback((model) =>
    ai.models.generateContent({
      model,
      contents: prompt,
      config: {systemInstruction, abortSignal: currentProviderSignal()},
    })
  );
  return (response.text ?? '').trim();
}

export async function generateJson<T>(
  prompt: string,
  responseSchema: Record<string, unknown>,
  systemInstruction?: string
): Promise<T> {
  const ai = getGeminiClient();
  const response = await generateWithFallback((model) =>
    ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        systemInstruction,
        abortSignal: currentProviderSignal(),
        responseMimeType: 'application/json',
        responseSchema,
      },
    })
  );
  const raw = (response.text ?? '').trim();
  return JSON.parse(raw) as T;
}

export async function animateImageWithOmniFlash(params: {
  imageBase64: string;
  mimeType: string;
  prompt: string;
  aspectRatio: '16:9' | '9:16';
  duration: string;
}): Promise<{ videoBase64: string; mimeType: string; interactionId: string }> {
  const ai = getGeminiClient();
  const interaction = await ai.interactions.create(
    {
      model: GEMINI_OMNI_MODEL,
      input: [
        {
          type: 'image',
          mime_type: params.mimeType,
          data: params.imageBase64,
        },
        {
          type: 'text',
          text: params.prompt,
        },
      ],
      background: false,
      store: false,
      stream: false,
      response_format: {
        type: 'video',
        delivery: 'inline',
        aspect_ratio: params.aspectRatio,
        duration: params.duration,
      },
    },
    { maxRetries: 0, timeout: 300000, signal: currentProviderSignal() }
  );

  const videoPart = interaction.output_video;
  if (!videoPart || !videoPart.data) {
    throw new Error('Omni Flash returned no video output for this request.');
  }

  return {
    videoBase64: videoPart.data,
    mimeType: videoPart.mime_type || 'video/mp4',
    interactionId: interaction.id,
  };
}

export { Type };
