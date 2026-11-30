import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  FileAudio,
  Film,
  Mic,
  MicOff,
  Save,
  Sparkles,
  Upload,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useToast } from '../ToastProvider';
import { useWorkspace } from '../../lib/workspace';
import './intelligence.css';
import { TaskProgress } from '../TaskProgress';

interface MediaJob {
  id: string;
  title: string;
  status: string;
  createdAt: string;
  videoUrl: string | null;
  error: string | null;
  provider?: string;
  mode?: string;
}
interface MediaReadiness {
  gemini: boolean;
  sherpa: boolean;
  whisper: boolean;
  comfyui: boolean;
  ffmpeg: boolean;
}
const engineLabel = (provider?: string) =>
  ({
    gemini: 'Gemini',
    sherpa: 'Sherpa ONNX (local)',
    whisper: 'Whisper (local)',
    comfyui: 'ComfyUI (local)',
    ffmpeg: 'FFmpeg camera motion (local)',
  })[provider || ''] || '';
type StudioTab = 'transcribe' | 'video';

function float32ToInt16Base64(float32: Float32Array): string {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function MediaStudioView() {
  const { toast } = useToast();
  const { refresh } = useWorkspace();
  const [tab, setTab] = useState<StudioTab>('transcribe');

  // =====================================
  // LIVE AUDIO TRANSCRIPTION STATE
  // =====================================
  const [feedMode, setFeedMode] = useState<'mic' | 'file'>('mic');
  const [isStreaming, setIsStreaming] = useState(false);
  const [statusText, setStatusText] = useState('Idle');
  const [interimText, setInterimText] = useState('');
  const [transcriptLines, setTranscriptLines] = useState<Array<{ time: string; text: string }>>([]);
  const [audioFileUrl, setAudioFileUrl] = useState<string | null>(null);
  const [audioFileName, setAudioFileName] = useState<string>('');
  const [transcribeError, setTranscribeError] = useState<string | null>(null);
  const [savingRag, setSavingRag] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const mediaSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const streamingRef = useRef(false);
  const generation = useRef(0);
  const [audioElementKey, setAudioElementKey] = useState(0);
  const finishTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // =====================================
  // OMNI FLASH IMAGE-TO-VIDEO STATE
  // =====================================
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [videoPrompt, setVideoPrompt] = useState(
    'Bring this product photo to life with a smooth cinematic studio orbit, crisp lighting highlights, and subtle motion.',
  );
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16'>('16:9');
  const [duration, setDuration] = useState('5s');
  const [generatingVideo, setGeneratingVideo] = useState(false);
  const [videoResultUrl, setVideoResultUrl] = useState<string | null>(null);
  const [jobs, setJobs] = useState<MediaJob[]>([]);
  const [ready, setReady] = useState<MediaReadiness | null>(null);
  const [renderProvider, setRenderProvider] = useState('');
  const requestId = useRef<{
    file: File;
    prompt: string;
    aspectRatio: string;
    duration: string;
    id: string;
  } | null>(null);
  const finalSegments = useRef(new Set<string>());
  const fileCheckpoint = useRef(0);
  const completedFile = useRef(false);
  const endingFile = useRef(false);
  const audioAvailable = !ready || ready.gemini || ready.sherpa || ready.whisper;
  const videoAvailable = !ready || ready.gemini || ready.comfyui || ready.ffmpeg;
  const [jobError, setJobError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    apiFetch<MediaReadiness>('/media/readiness', { signal: controller.signal })
      .then(setReady)
      .catch(() => {});
    return () => controller.abort();
  }, []);
  const loadJobs = async () => {
    try {
      const result = await apiFetch<{ jobs: MediaJob[] }>('/media/jobs');
      setJobs(result.jobs);
      setJobError('');
    } catch {
      setJobError('Could not load previous video jobs.');
    }
  };
  useEffect(() => {
    if (tab !== 'video') return;
    void loadJobs();
    if (generatingVideo || jobs.some((job) => job.status === 'running')) {
      const timer = setInterval(loadJobs, 4000);
      return () => clearInterval(timer);
    }
  }, [tab, generatingVideo, jobs.some((job) => job.status === 'running')]);
  const [videoError, setVideoError] = useState<string | null>(null);

  const stopLiveTranscription = () => {
    ++generation.current;
    clearTimeout(finishTimer.current);
    finishTimer.current = undefined;
    streamingRef.current = false;
    setIsStreaming(false);
    setStatusText('Stopped');
    setInterimText('');

    try {
      if (processorRef.current) processorRef.current.onaudioprocess = null;
      processorRef.current?.disconnect();
    } catch {
      // ignore
    }
    processorRef.current = null;

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }

    if (audioElRef.current) {
      audioElRef.current.pause();
    }

    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      void audioCtxRef.current.close();
      audioCtxRef.current = null;
      mediaSourceRef.current = null;
      setAudioElementKey((key) => key + 1);
    }

    if (wsRef.current) {
      const socket = wsRef.current;
      wsRef.current = null;
      socket.close();
    }
  };

  useEffect(() => {
    return () => {
      stopLiveTranscription();
    };
  }, []);

  useEffect(
    () => () => {
      if (audioFileUrl) URL.revokeObjectURL(audioFileUrl);
    },
    [audioFileUrl],
  );
  useEffect(
    () => () => {
      if (imagePreview) URL.revokeObjectURL(imagePreview);
    },
    [imagePreview],
  );

  const finishAudio = () => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      stopLiveTranscription();
      return;
    }
    if (finishTimer.current) return;
    streamingRef.current = false;
    if (processorRef.current) processorRef.current.onaudioprocess = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    audioElRef.current?.pause();
    setStatusText('Finalizing the last audio segment…');
    wsRef.current.send(JSON.stringify({ end: true }));
    finishTimer.current = setTimeout(() => {
      setTranscribeError('Finalization timed out. Earlier final text is preserved.');
      stopLiveTranscription();
    }, 120000);
  };

  const openWebSocketBridge = (): Promise<WebSocket> => {
    return new Promise((resolve, reject) => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(
        `${proto}//${window.location.host}/api/live-transcribe?mode=${feedMode}`,
      );
      wsRef.current = ws;
      const timeout = setTimeout(() => {
        reject(new Error('The transcription provider took too long to connect.'));
        ws.close();
      }, 15000);

      ws.onopen = () => {
        if (wsRef.current === ws) setStatusText('Connecting to transcription…');
      };

      ws.onmessage = (event) => {
        try {
          if (wsRef.current !== ws) return;
          const msg = JSON.parse(event.data) as {
            status?: string;
            interimTranscript?: string;
            transcript?: string;
            error?: string;
            provider?: string;
            segmentId?: string;
            filePosition?: number;
            committed?: boolean;
          };
          if (msg.error) {
            reject(new Error(msg.error));
            setTranscribeError(msg.error);
            stopLiveTranscription();
            return;
          }
          if (msg.status === 'connected') {
            clearTimeout(timeout);
            resolve(ws);
          }
          if (msg.status === 'finished') {
            completedFile.current = endingFile.current;
            stopLiveTranscription();
            setStatusText('Finished');
            return;
          }
          if (msg.committed && feedMode === 'file' && Number.isFinite(msg.filePosition))
            fileCheckpoint.current = msg.filePosition!;
          if (msg.provider) setStatusText('Transcribing with ' + engineLabel(msg.provider));
          if (msg.interimTranscript !== undefined) {
            setInterimText(msg.interimTranscript);
          }
          if (msg.transcript && msg.transcript.trim()) {
            if (msg.segmentId && finalSegments.current.has(msg.segmentId)) return;
            if (msg.segmentId) finalSegments.current.add(msg.segmentId);
            setInterimText('');
            setTranscriptLines((prev) => [
              ...prev,
              {
                time: new Date().toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                }),
                text: msg.transcript!.trim(),
              },
            ]);
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onerror = () => {
        reject(new Error('WebSocket connection to live transcription service failed.'));
      };

      ws.onclose = () => {
        clearTimeout(timeout);
        reject(new Error('Live transcription disconnected. Start a new session to reconnect.'));
        if (wsRef.current === ws) {
          setTranscribeError(
            'Live transcription disconnected. Your finalized transcript is available below.',
          );
          stopLiveTranscription();
        }
      };
    });
  };

  const startMicFeed = async () => {
    setTranscribeError(null);
    setSavedNotice(null);
    const attempt = ++generation.current;
    setIsStreaming(true);
    setStatusText('Waiting for microphone permission…');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (attempt !== generation.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      setStatusText('Microphone active · connecting…');

      const ws = await openWebSocketBridge();
      if (attempt !== generation.current) return;
      const ctx = new AudioContext({ sampleRate: 16000 });
      audioCtxRef.current = ctx;

      await ctx.resume();
      if (attempt !== generation.current) return;
      setStatusText('Microphone active · transcribing');
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      streamingRef.current = true;
      setIsStreaming(true);

      processor.onaudioprocess = (ev) => {
        if (!streamingRef.current || ws.readyState !== WebSocket.OPEN) return;
        const pcmBase64 = float32ToInt16Base64(ev.inputBuffer.getChannelData(0));
        ws.send(JSON.stringify({ audio: pcmBase64 }));
      };

      source.connect(processor);
      processor.connect(ctx.destination);
    } catch (err) {
      if (attempt !== generation.current) return;
      setTranscribeError(
        err instanceof Error
          ? err.message
          : 'Could not access microphone or start live transcription.',
      );
      stopLiveTranscription();
    }
  };

  const startAudioFileFeed = async () => {
    if (!audioFileUrl || !audioElRef.current) {
      setTranscribeError('Select an audio file first.');
      return;
    }
    setTranscribeError(null);
    setSavedNotice(null);
    const attempt = ++generation.current;
    setIsStreaming(true);
    setStatusText('Connecting audio file…');
    if (completedFile.current) {
      fileCheckpoint.current = 0;
      completedFile.current = false;
      setTranscriptLines([]);
      finalSegments.current.clear();
    }
    endingFile.current = false;
    try {
      const ws = await openWebSocketBridge();
      if (attempt !== generation.current) return;
      const ctx = new AudioContext({ sampleRate: 16000 });
      audioCtxRef.current = ctx;

      await ctx.resume();
      if (attempt !== generation.current) return;
      setStatusText('Transcribing file');
      const audioEl = audioElRef.current;
      if (!audioEl) throw new Error('Select the audio file again.');
      if (!mediaSourceRef.current) {
        mediaSourceRef.current = ctx.createMediaElementSource(audioEl);
      }
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      streamingRef.current = true;
      setIsStreaming(true);

      processor.onaudioprocess = (ev) => {
        if (!streamingRef.current || ws.readyState !== WebSocket.OPEN) return;
        const pcmBase64 = float32ToInt16Base64(ev.inputBuffer.getChannelData(0));
        ws.send(JSON.stringify({ audio: pcmBase64, position: audioEl.currentTime }));
      };

      mediaSourceRef.current.connect(processor);
      processor.connect(ctx.destination);
      mediaSourceRef.current.connect(ctx.destination);

      audioEl.currentTime = fileCheckpoint.current;
      await audioEl.play();
    } catch (err) {
      if (attempt !== generation.current) return;
      setTranscribeError(err instanceof Error ? err.message : 'Could not stream audio file.');
      stopLiveTranscription();
    }
  };

  const fullTranscript = transcriptLines.map((l) => `[${l.time}] ${l.text}`).join('\n');

  const handleCopyTranscript = async () => {
    if (!fullTranscript) return;
    try {
      await navigator.clipboard.writeText(fullTranscript);
      setSavedNotice('Transcript copied to clipboard.');
    } catch {
      setTranscribeError('Clipboard access was denied. Use Export TXT to save the transcript.');
    }
  };

  const handleDownloadTranscript = () => {
    if (!fullTranscript) return;
    const blob = new Blob([fullTranscript], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `datamind_transcript_${Date.now()}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleSaveToRag = async () => {
    if (!fullTranscript || fullTranscript.length < 10) return;
    setSavingRag(true);
    setTranscribeError(null);
    try {
      const res = await apiFetch<{ document: { name: string } }>('/documents/from-text', {
        method: 'POST',
        body: JSON.stringify({
          name: `Audio Transcript (${new Date().toLocaleTimeString()})`,
          text: fullTranscript,
        }),
      });
      const msg = `Saved "${res.document.name}" into Document Intelligence (RAG).`;
      refresh();
      setSavedNotice(msg);
      toast.success('Transcript Saved', msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not save transcript';
      setTranscribeError(msg);
      toast.error('Save Transcript Failed', msg);
    } finally {
      setSavingRag(false);
    }
  };

  const handlePickImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (
      !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
      file.size > 20 * 1024 * 1024
    ) {
      setVideoError('Choose a PNG, JPEG, or WebP image up to 20 MB.');
      return;
    }
    setImageFile(file);
    setImagePreview(URL.createObjectURL(file));
    setVideoResultUrl(null);
    setVideoError(null);
  };

  const handleAnimateImage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!imageFile) {
      setVideoError('Upload a product photo or character image first.');
      return;
    }
    setGeneratingVideo(true);
    setVideoError(null);
    setVideoResultUrl(null);
    try {
      const last = requestId.current;
      if (
        !last ||
        last.file !== imageFile ||
        last.prompt !== videoPrompt ||
        last.aspectRatio !== aspectRatio ||
        last.duration !== duration
      )
        requestId.current = {
          file: imageFile,
          prompt: videoPrompt,
          aspectRatio,
          duration,
          id: crypto.randomUUID(),
        };
      const form = new FormData();
      form.append('image', imageFile);
      form.append('prompt', videoPrompt);
      form.append('returnReference', '1');
      form.append('aspectRatio', aspectRatio);
      form.append('duration', duration);

      const res = await apiFetch<{ videoUrl: string; provider: string }>('/media/animate', {
        headers: { 'Idempotency-Key': requestId.current!.id },
        method: 'POST',
        body: form,
      });
      setVideoResultUrl(res.videoUrl);
      setRenderProvider(engineLabel(res.provider));
      requestId.current = null;
      toast.success('Video rendered', engineLabel(res.provider));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Video animation failed';
      // Keep the same key after ambiguous transport or proxy failures.
      if (
        msg.startsWith('Video rendering failed.') ||
        msg.startsWith('The server restarted before the task finished.')
      )
        requestId.current = null;
      setVideoError(msg);
      toast.error('Video Generation Error', msg);
    } finally {
      setGeneratingVideo(false);
      refresh();
    }
  };

  return (
    <div className="intelligence-surface studio-workspace space-y-6">
      {/* Studio Mode Switcher */}
      <div className="comic-panel rounded-2xl p-4 bg-surface flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2 p-1 bg-inset border-2 border-rule rounded-xl">
          <button
            type="button"
            onClick={() => setTab('transcribe')}
            className={`px-4 py-2 rounded-lg text-xs font-display font-bold inline-flex items-center gap-2 cursor-pointer ${
              tab === 'transcribe'
                ? 'bg-action text-white'
                : 'text-muted hover:text-ink'
            }`}
          >
            <Mic className="w-4 h-4" />
            Live Audio Transcription
          </button>
          <button
            type="button"
            onClick={() => { if (isStreaming) stopLiveTranscription(); setTab('video'); }}
            className={`px-4 py-2 rounded-lg text-xs font-display font-bold inline-flex items-center gap-2 cursor-pointer ${
              tab === 'video'
                ? 'bg-ai-fill text-white'
                : 'text-muted hover:text-ink'
            }`}
          >
            <Film className="w-4 h-4" />
            Video Studio
          </button>
        </div>

        <p className="text-xs font-mono text-muted">
          {tab === 'transcribe'
            ? 'Streaming mono audio at 16 kHz'
            : 'Image-to-video generation and local camera motion'}
        </p>
      </div>

      {((tab==='transcribe'&&!audioAvailable)||(tab==='video'&&!videoAvailable)) && <p className="source-scope" role="status">{tab==='transcribe'?'Install the local Sherpa or Whisper speech model, or configure Gemini.':'Install FFmpeg with libx264, provision a local ComfyUI workflow, or configure Gemini.'}</p>}
      {tab === 'transcribe' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Feed Controls */}
          <div className="lg:col-span-5 comic-panel rounded-2xl p-6 bg-surface space-y-5">
            <div>
              <h2 className="font-display text-lg font-extrabold mb-1">
                Audio Feed Source
              </h2>
              <p className="text-xs text-muted">
                Transcribe a microphone or an audio file your browser can play. The bundled local speech models recognize English.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2 p-1 bg-inset border-2 border-rule rounded-xl">
              <button
                type="button"
                disabled={isStreaming}
                onClick={() => setFeedMode('mic')}
                className={`py-2 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                  feedMode === 'mic'
                    ? 'dm-gradient text-white'
                    : 'text-muted'
                }`}
              >
                <Mic className="w-3.5 h-3.5" />
                Live Microphone
              </button>
              <button
                type="button"
                disabled={isStreaming}
                onClick={() => setFeedMode('file')}
                className={`py-2 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                  feedMode === 'file'
                    ? 'dm-gradient text-white'
                    : 'text-muted'
                }`}
              >
                <FileAudio className="w-3.5 h-3.5" />
                Audio File Feed
              </button>
            </div>

            {feedMode === 'file' && (
              <div className="space-y-3">
                <label className="comic-btn bg-surface text-ink text-xs font-bold px-4 py-2.5 rounded-xl inline-flex items-center gap-2 cursor-pointer">
                  <Upload className="w-4 h-4" />
                  {audioFileName || 'Choose MP3 / WAV / OGG Audio'}
                  <input
                    type="file"
                    accept="audio/*"
                    disabled={isStreaming}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      if (audioFileUrl) URL.revokeObjectURL(audioFileUrl);
                      fileCheckpoint.current=0;completedFile.current=false;endingFile.current=false;
                      setAudioFileUrl(URL.createObjectURL(f));
                      setAudioFileName(f.name);
                    }}
                    className="sr-only"
                  />
                </label>
                {audioFileUrl && (
                  <audio
                    key={audioElementKey}
                    ref={audioElRef}
                    src={audioFileUrl}
                    controls
                    onEnded={()=>{if(streamingRef.current){endingFile.current=true;finishAudio();}}}
                    className="w-full"
                  />
                )}
              </div>
            )}

            <div className="flex items-center justify-between p-3.5 rounded-xl border-2 border-rule bg-surface text-xs font-mono">
              <span>Stream Status</span>
              <span
                className={`font-bold ${
                  isStreaming ? 'text-teal-ink' : 'text-muted'
                }`}
              >
                {statusText}
              </span>
            </div>

            {!isStreaming ? (
              <button
                type="button"
                disabled={!audioAvailable || (feedMode === 'file' && !audioFileUrl)}
                onClick={feedMode === 'mic' ? startMicFeed : startAudioFileFeed}
                className="w-full comic-btn bg-action text-white font-display font-bold text-sm py-3 rounded-xl flex items-center justify-center gap-2 cursor-pointer"
              >
                <Mic className="w-4 h-4" />
                {feedMode==='file' && completedFile.current?'Transcribe this file again':feedMode==='file' && fileCheckpoint.current>0?'Resume file transcription':'Start transcription'}
              </button>
            ) : (
              <button
                type="button"
                onClick={finishAudio}
                className="w-full comic-btn bg-ai-fill text-white font-display font-bold text-sm py-3 rounded-xl flex items-center justify-center gap-2 cursor-pointer"
              >
                <MicOff className="w-4 h-4" />
                Stop Transcription
              </button>
            )}

            {transcribeError && (
              <div className="p-3.5 rounded-xl border-2 border-danger bg-danger-tint text-xs font-medium text-danger">
                {transcribeError}
              </div>
            )}

            {savedNotice && (
              <div className="p-3.5 rounded-xl border-2 border-rule bg-selected text-xs font-medium flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-teal-ink shrink-0" />
                {savedNotice}
              </div>
            )}
          </div>

          {/* Live Transcript Output */}
          <div className="lg:col-span-7 comic-panel rounded-2xl p-6 bg-surface space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-rule">
              <h2 className="font-display text-lg font-extrabold">
                Live Transcript Feed
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!fullTranscript}
                  onClick={handleCopyTranscript}
                  className="comic-btn bg-surface text-xs font-bold px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copy
                </button>
                <button
                  type="button"
                  disabled={!fullTranscript}
                  onClick={handleDownloadTranscript}
                  className="comic-btn bg-surface text-xs font-bold px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export .TXT
                </button>
                <button
                  type="button"
                  disabled={!fullTranscript || savingRag}
                  onClick={handleSaveToRag}
                  className="comic-btn dm-gradient text-white text-xs font-bold px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingRag ? 'Saving...' : 'Send to RAG'}
                </button>
              </div>
            </div>

            <div className="min-h-[340px] max-h-[460px] overflow-y-auto p-4 rounded-xl border-2 border-rule bg-surface space-y-2.5 text-sm">
              {transcriptLines.length === 0 && !interimText ? (
                <p className="text-muted text-xs">
                  Start your microphone or audio file stream to see live speech-to-text
                  output appear here in real time.
                </p>
              ) : (
                <>
                  {transcriptLines.map((line, i) => (
                    <div key={i} className="leading-relaxed">
                      <span className="font-mono text-[11px] text-teal-ink mr-2 tabular-nums">
                        [{line.time}]
                      </span>
                      <span>{line.text}</span>
                    </div>
                  ))}
                  {interimText && (
                    <p className="text-muted italic">{interimText}</p>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'video' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleAnimateImage}
            className="lg:col-span-5 comic-panel rounded-2xl p-6 bg-surface space-y-4"
          >
            <div>
              <h2 className="font-display text-lg font-extrabold mb-1">
                Animate Product or Character Image
              </h2>
              <p className="text-xs text-muted">
                Gemini or a provisioned ComfyUI workflow generates motion from your prompt. When unavailable, FFmpeg creates a camera zoom from the source image.
              </p>
            </div>

            <div>
              <label className="comic-btn dm-gradient text-white font-display font-bold text-xs px-4 py-2.5 rounded-xl inline-flex items-center gap-2 cursor-pointer">
                <Upload className="w-4 h-4" />
                {imageFile ? imageFile.name : 'Upload PNG / JPEG / WebP'}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handlePickImage}
                  className="sr-only"
                />
              </label>
            </div>

            {imagePreview && (
              <div className="rounded-xl border-2 border-rule overflow-hidden bg-surface max-h-56">
                <img
                  src={imagePreview}
                  alt="Uploaded reference preview"
                  width={640}
                  height={224}
                  className="w-full h-56 object-contain"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-bold mb-1.5">
                Motion & Camera Prompt
              </label>
              <textarea
                rows={3}
                aria-label="Motion and camera prompt"
                value={videoPrompt}
                onChange={(e) => setVideoPrompt(e.target.value)}
                className="w-full p-3 rounded-xl border-2 border-rule bg-surface text-sm"
              />
              <div className="flex flex-wrap gap-1.5 mt-2">
                {[
                  'Smooth 360 product commercial spin with studio rim lighting',
                  'Animate character blinking, breathing, and waving cheerfully',
                ].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setVideoPrompt(preset)}
                    className="text-[11px] px-2.5 py-1 rounded-lg border border-rule bg-surface hover-dm-soft cursor-pointer text-left"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold mb-1">Aspect Ratio</label>
                <select
                  aria-label="Video aspect ratio"
                  value={aspectRatio}
                  onChange={(e) =>
                    setAspectRatio(e.target.value as '16:9' | '9:16')
                  }
                  className="w-full px-3 py-2 rounded-lg border-2 border-rule bg-surface text-xs font-semibold"
                >
                  <option value="16:9">16:9 Landscape Ad</option>
                  <option value="9:16">9:16 Vertical Reel</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">Duration</label>
                <select
                  aria-label="Video duration"
                  value={duration}
                  onChange={(e) => setDuration(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border-2 border-rule bg-surface text-xs font-semibold"
                >
                  <option value="5s">5 seconds</option>
                  <option value="8s">8 seconds</option>
                  <option value="10s">10 seconds</option>
                </select>
              </div>
            </div>

            <button
              type="submit"
              disabled={generatingVideo || !imageFile || !videoAvailable}
              className="w-full comic-btn bg-ai-fill text-white font-display font-bold text-sm py-3 rounded-xl flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="w-4 h-4" />
              {generatingVideo ? 'Waiting for video…' : 'Animate Image'}
            </button>

            {generatingVideo && (
              <TaskProgress
                label="Rendering video"
                detail="Waiting for the configured provider to return a result…"
                variant="red"
              />
            )}

            {videoError && (
              <div className="p-3.5 rounded-xl border-2 border-danger bg-danger-tint text-xs font-medium text-danger">
                {videoError}
              </div>
            )}
          </form>

          <div className="lg:col-span-7 comic-panel rounded-2xl p-6 bg-surface space-y-4">
            <h2 className="font-display text-lg font-extrabold">
              Generated Video Preview
            </h2>
            {videoResultUrl ? (
              <div className="space-y-4">
                {renderProvider && <p role="status">{renderProvider}</p>}
                <video
                  src={videoResultUrl}
                  controls
                  playsInline
                  width={1280}
                  height={720}
                  aria-label="Generated video preview"
                  className="w-full aspect-video object-contain rounded-xl border-2 border-rule bg-black"
                />
                <a
                  href={videoResultUrl}
                  download={`datamind_video_${Date.now()}.mp4`}
                  className="comic-btn bg-action text-white font-display font-bold text-xs px-5 py-2.5 rounded-xl inline-flex items-center gap-2"
                >
                  <Download className="w-4 h-4" />
                  Download MP4 Video
                </a>
              </div>
            ) : (
              <div className="h-80 rounded-xl border-2 border-dashed border-rule bg-surface flex flex-col items-center justify-center p-6 text-center">
                <Film className="w-10 h-10 text-muted mb-3" />
                <p className="font-display font-bold text-sm mb-1">
                  No Video Rendered Yet
                </p>
                <p className="text-xs text-muted max-w-sm">
                  Upload an image and choose a duration to render a clip.
                </p>
              </div>
            )}
            {jobError && <p role="status">{jobError} <button type="button" className="artifact-link" onClick={loadJobs}>Retry</button></p>}
            {jobs.length > 0 && <section aria-label="Recent videos" className="video-jobs"><h3>Recent renders</h3>{jobs.map(job =>
              <div key={job.id}><span><strong>{job.title.replace(/^Animate Image: /,'')}</strong><small>{new Date(job.createdAt).toLocaleString()} · {job.status}{job.provider ? ' · '+engineLabel(job.provider):''}</small>
              {job.status === 'failed' && <small>{job.error || 'The provider could not render this clip.'}</small>}</span>
              {job.videoUrl ? <button type="button" onClick={()=>{setVideoResultUrl(job.videoUrl);setRenderProvider(engineLabel(job.provider));}}>Preview</button> :
                job.status==='completed' ? <small>File unavailable</small> : null}</div>)}</section>}
          </div>
        </div>
      )}
    </div>
  );
}
