export interface CapturedAudio {
  blob: Blob;
  filename: string;
  durationSec: number;
  previewUrl: string;
}

export interface AudioCaptureSession {
  stop: () => Promise<CapturedAudio>;
  cancel: () => void;
  setMuted: (muted: boolean) => void;
  isMuted: () => boolean;
}

export interface AudioCaptureOptions {
  onLevel?: (level: number) => void;
  initialMuted?: boolean;
}

function pickRecorderMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

function extensionForMime(mime: string): string {
  const low = mime.toLowerCase();
  if (low.includes('wav')) return '.wav';
  if (low.includes('ogg')) return '.ogg';
  if (low.includes('mp4') || low.includes('m4a')) return '.m4a';
  if (low.includes('mpeg') || low.includes('mp3')) return '.mp3';
  return '.webm';
}

function writeString(view: DataView, offset: number, str: string) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

function encodeMonoWav(samples: Float32Array, sampleRate: number): Blob {
  const dataLen = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataLen);
  const view = new DataView(buffer);

  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataLen, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeString(view, 36, 'data');
  view.setUint32(40, dataLen, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

async function convertBlobTo16kMonoWav(rawBlob: Blob): Promise<Blob | null> {
  const AudioCtx =
    window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  const ctx = new AudioCtx();
  try {
    const arr = await rawBlob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arr);
    const targetRate = 16000;
    const frameCount = Math.max(1, Math.ceil(decoded.duration * targetRate));

    if (typeof OfflineAudioContext !== 'undefined') {
      const offline = new OfflineAudioContext(1, frameCount, targetRate);
      const src = offline.createBufferSource();
      src.buffer = decoded;
      src.connect(offline.destination);
      src.start(0);
      const rendered = await offline.startRendering();
      return encodeMonoWav(rendered.getChannelData(0), targetRate);
    }

    // Fallback: mix channels directly at native sample rate
    const len = decoded.length;
    const mono = new Float32Array(len);
    const chCount = decoded.numberOfChannels || 1;
    for (let ch = 0; ch < chCount; ch++) {
      const data = decoded.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        mono[i] += data[i] / chCount;
      }
    }
    return encodeMonoWav(mono, decoded.sampleRate);
  } catch {
    return null;
  } finally {
    void ctx.close().catch(() => {});
  }
}

export async function startAudioCapture(
  onLevelOrOpts?: ((level: number) => void) | AudioCaptureOptions,
): Promise<AudioCaptureSession> {
  const opts: AudioCaptureOptions =
    typeof onLevelOrOpts === 'function' ? { onLevel: onLevelOrOpts } : (onLevelOrOpts ?? {});
  const onLevel = opts.onLevel;

  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    throw new Error('Browser microphone recording is unavailable in this environment.');
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  let muted = Boolean(opts.initialMuted);
  stream.getAudioTracks().forEach((t) => {
    t.enabled = !muted;
  });

  const mimeType = pickRecorderMimeType();
  const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
  const chunks: Blob[] = [];
  const startedAt = Date.now();

  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  let levelTimer: number | undefined;
  let meterCtx: AudioContext | null = null;
  if (onLevel) {
    try {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        meterCtx = new AudioCtx();
        const source = meterCtx.createMediaStreamSource(stream);
        const analyser = meterCtx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        const data = new Uint8Array(analyser.fftSize);
        levelTimer = window.setInterval(() => {
          if (muted) {
            onLevel(0);
            return;
          }
          analyser.getByteTimeDomainData(data);
          let sumSq = 0;
          for (let i = 0; i < data.length; i++) {
            const norm = (data[i] - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.sqrt(sumSq / data.length);
          onLevel(Math.min(1, rms * 3.2));
        }, 70);
      }
    } catch {
      // Meter is optional; continue recording without it.
    }
  }

  const cleanup = () => {
    if (levelTimer !== undefined) {
      window.clearInterval(levelTimer);
      levelTimer = undefined;
    }
    onLevel?.(0);
    stream.getTracks().forEach((t) => t.stop());
    if (meterCtx) {
      void meterCtx.close().catch(() => {});
      meterCtx = null;
    }
  };

  recorder.start(250);

  let finished = false;
  return {
    setMuted: (next: boolean) => {
      muted = next;
      stream.getAudioTracks().forEach((t) => {
        t.enabled = !next;
      });
      if (next) {
        onLevel?.(0);
      }
    },
    isMuted: () => muted,
    stop: () =>
      new Promise<CapturedAudio>((resolve, reject) => {
        if (finished) {
          reject(new Error('Recording already stopped.'));
          return;
        }
        finished = true;

        const finalize = async () => {
          cleanup();
          const durationSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
          const actualMime = recorder.mimeType || mimeType || 'audio/webm';
          const rawBlob = new Blob(chunks, { type: actualMime });
          if (rawBlob.size === 0) {
            reject(new Error('No audio data captured. Check your microphone and try again.'));
            return;
          }
          const wavBlob = await convertBlobTo16kMonoWav(rawBlob);
          const finalBlob = wavBlob ?? rawBlob;
          const filename = wavBlob ? 'recording.wav' : `recording${extensionForMime(actualMime)}`;
          const previewUrl = URL.createObjectURL(finalBlob);
          resolve({
            blob: finalBlob,
            filename,
            durationSec,
            previewUrl,
          });
        };

        if (recorder.state === 'inactive') {
          void finalize();
          return;
        }
        recorder.onstop = () => void finalize();
        recorder.onerror = () => {
          cleanup();
          reject(new Error('Audio recording failed.'));
        };
        recorder.stop();
      }),
    cancel: () => {
      if (finished) return;
      finished = true;
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          /* ignore */
        }
      }
      cleanup();
    },
  };
}

export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
}

export function stopSpeechAloud(): void {
  if (!isSpeechSynthesisSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    /* ignore */
  }
}

export function speakTextAloud(text: string): void {
  if (!isSpeechSynthesisSupported()) return;
  const cleaned = text.replace(/\[(Moderator|Ananya|Rohan)\]\s*/g, '$1 says: ').trim();
  if (!cleaned) return;
  try {
    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(cleaned);
    utt.rate = 1.02;
    window.speechSynthesis.speak(utt);
  } catch {
    /* ignore */
  }
}
