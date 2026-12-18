import React, { useEffect, useRef, useState } from 'react';
import { Camera, CameraOff, CheckSquare, Mic, MicOff, Square } from 'lucide-react';
import { Button } from '../../ui';

interface AudioRecorderProps {
  onRecordingReady: (url: string | null) => void;
  disabled?: boolean;
  autoActive?: boolean;
}

export const AudioSelfRecorder: React.FC<AudioRecorderProps> = ({ onRecordingReady, disabled, autoActive }) => {
  const [recording, setRecording] = useState(false);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState('');
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    return () => {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  useEffect(() => {
    if (autoActive === undefined) return;
    if (autoActive && !recording && !disabled) {
      void start();
    } else if (!autoActive && recording) {
      stop();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoActive]);

  const start = async () => {
    setError('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Browser audio recording is unavailable in this environment.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const rec = new MediaRecorder(stream);
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        if (chunksRef.current.length > 0) {
          const blob = new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' });
          const nextUrl = URL.createObjectURL(blob);
          setAudioUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return nextUrl;
          });
          onRecordingReady(nextUrl);
        }
      };
      recorderRef.current = rec;
      rec.start();
      setMuted(false);
      setRecording(true);
    } catch {
      setError('Microphone permission denied or unavailable.');
    }
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    streamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
  };

  const stop = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    setMuted(false);
    setRecording(false);
  };

  return (
    <div className="rounded-card border border-hair bg-panel p-3.5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[12.5px] font-semibold text-ink">Local Audio Playback</div>
          <div className="text-[11px] text-ink-3">
            Opt-in browser recording for self-auditing pronunciation &amp; pacing (never uploaded).
          </div>
        </div>
        {recording ? (
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant={muted ? 'danger' : 'secondary'}
              size="sm"
              aria-pressed={muted}
              onClick={toggleMute}
            >
              {muted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5 text-ok" />}
              {muted ? 'Muted' : 'Mute'}
            </Button>
            <Button type="button" variant="danger" size="sm" onClick={stop}>
              <Square className="h-3 w-3 fill-current" />
              Stop Recording
            </Button>
          </div>
        ) : (
          <Button type="button" variant="secondary" size="sm" disabled={disabled} onClick={() => void start()}>
            <Mic className="h-3.5 w-3.5" />
            Record Audio
          </Button>
        )}
      </div>

      {error && <div className="text-[11.5px] text-bad">{error}</div>}
      {audioUrl && !recording && <audio controls src={audioUrl} className="w-full h-9" />}
    </div>
  );
};

export const WebcamMirrorPanel: React.FC = () => {
  const [active, setActive] = useState(false);
  const [error, setError] = useState('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setActive(false);
  };

  useEffect(() => stopCamera, []);

  const toggle = async () => {
    if (active) {
      stopCamera();
      return;
    }
    setError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Camera preview is unavailable in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      streamRef.current = stream;
      setActive(true);
      window.setTimeout(() => {
        if (videoRef.current) videoRef.current.srcObject = stream;
      }, 20);
    } catch {
      setError('Camera permission denied or no camera found.');
    }
  };

  return (
    <div className="rounded-card border border-hair bg-panel p-3.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-[12.5px] font-semibold text-ink">Posture &amp; Framing Mirror</div>
          <div className="text-[11px] text-ink-3">Local-only webcam check for eye contact &amp; posture.</div>
        </div>
        <Button type="button" variant="secondary" size="sm" onClick={() => void toggle()}>
          {active ? <CameraOff className="h-3.5 w-3.5" /> : <Camera className="h-3.5 w-3.5" />}
          {active ? 'Hide Mirror' : 'Open Mirror'}
        </Button>
      </div>
      {error && <div className="text-[11.5px] text-bad">{error}</div>}
      {active && (
        <div className="overflow-hidden rounded-control border border-hair-strong bg-canvas aspect-video max-h-[220px] w-full">
          <video ref={videoRef} autoPlay playsInline muted className="h-full w-full object-cover scale-x-[-1]" />
        </div>
      )}
    </div>
  );
};

const ETIQUETTE_ITEMS = [
  'Camera at eye level with clean lighting and neutral framing',
  'Warm opening greeting before diving into answers',
  'Steady, upright posture with relaxed shoulders',
  'Measured speaking cadence — pause 1s before answering tough prompts',
  'Constructive, non-defensive framing for weaknesses or failures',
];

export const EtiquetteChecklist: React.FC<{ onSummaryChange?: (summary: string) => void }> = ({
  onSummaryChange,
}) => {
  const [checked, setChecked] = useState<Record<number, boolean>>({});

  useEffect(() => {
    if (!onSummaryChange) return;
    const doneCount = ETIQUETTE_ITEMS.filter((_, idx) => Boolean(checked[idx])).length;
    if (doneCount === 0) {
      onSummaryChange('');
      return;
    }
    const items = ETIQUETTE_ITEMS.map((item, idx) => `${checked[idx] ? '[x]' : '[ ]'} ${item}`);
    onSummaryChange(`Completed ${doneCount}/${ETIQUETTE_ITEMS.length} conduct checks:\n${items.join('\n')}`);
  }, [checked, onSummaryChange]);

  return (
    <div className="rounded-card border border-hair bg-panel p-3.5 space-y-2.5">
      <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink">
        <CheckSquare className="h-3.5 w-3.5 text-ink-2" />
        Body Language &amp; Conduct Checklist
      </div>
      <div className="space-y-1.5">
        {ETIQUETTE_ITEMS.map((item, idx) => (
          <label key={idx} className="flex items-start gap-2 text-[12px] text-ink-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(checked[idx])}
              onChange={(e) => setChecked((prev) => ({ ...prev, [idx]: e.target.checked }))}
              className="mt-0.5 rounded border-hair-strong bg-card accent-ink"
            />
            <span className={checked[idx] ? 'line-through text-ink-4' : ''}>{item}</span>
          </label>
        ))}
      </div>
    </div>
  );
};
