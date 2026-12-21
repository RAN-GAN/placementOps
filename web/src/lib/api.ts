import {
  AgentConversation,
  AgentMessage,
  AgentStatus,
  AppVersionStatus,
  AppVersionUpdateResult,
  CandidateMemory,
  InterviewSessionResponse,
  InterviewSetupRequest,
  InterviewStatus,
  InterviewTurn,
  MemoryCategory,
  MemoryDetails,
  MemoryStats,
  MockInterviewRecord,
  OnboardingStatus,
  Placement,
  PracticeBrief,
  PracticeModuleID,
  PracticeModulesResponse,
  PracticeSession,
  PracticeTurn,
  ResumeBundle,
  ResumeMeta,
  ResumeRecord,
  SessionMemorySnapshot,
  TelemetryStatus,
  UploadedFile,
} from '../types';

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function errorFromResponse(res: Response): Promise<ApiError> {
  let message = res.statusText || 'Request failed';
  try {
    const text = (await res.text()).trim();
    if (text) message = text;
  } catch {
    // Keep the status text.
  }
  return new ApiError(message, res.status);
}

export async function uploadFiles(files: File[] | FileList): Promise<UploadedFile[]> {
  const form = new FormData();
  Array.from(files).forEach((file) => form.append('files', file));

  const res = await fetch('/api/upload', { method: 'POST', body: form });
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as UploadedFile[];
}

export async function quitServer(pause = true): Promise<void> {
  const res = await fetch('/api/quit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pause }),
  });
  if (!res.ok) throw await errorFromResponse(res);
}

export async function fetchAgentStatus(): Promise<AgentStatus> {
  const res = await fetch('/api/agent/status');
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as AgentStatus;
}

export async function fetchAgentConversations(limit = 10): Promise<AgentConversation[]> {
  const res = await fetch(`/api/agent/conversations?limit=${limit}`);
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as AgentConversation[];
}

export async function fetchAgentConversation(id: string): Promise<{
  conversation: AgentConversation;
  messages: AgentMessage[];
}> {
  const res = await fetch(`/api/agent/conversations/${encodeURIComponent(id)}`);
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as { conversation: AgentConversation; messages: AgentMessage[] };
}

export async function deleteAgentConversation(id: string): Promise<void> {
  const res = await fetch(`/api/agent/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!res.ok) throw await errorFromResponse(res);
}

export interface AgentStreamPayload {
  prompt: string;
  conversation_id?: string;
  attachments?: UploadedFile[];
}

export interface AgentStreamHandlers {
  onEvent: (event: string, data: any) => void;
  signal?: AbortSignal;
}

export async function fetchOnboardingStatus(): Promise<OnboardingStatus> {
  const res = await fetch('/api/onboarding/status');
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as OnboardingStatus;
}

export async function fetchTelemetryStatus(): Promise<TelemetryStatus> {
  const res = await fetch('/api/telemetry');
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as TelemetryStatus;
}

export async function updateTelemetryPreferences(payload: {
  enabled?: boolean;
  notice_seen?: boolean;
}): Promise<TelemetryStatus> {
  const res = await fetch('/api/telemetry', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as TelemetryStatus;
}

export function sendTelemetryPing(view: string, activeSeconds: number): void {
  if (activeSeconds <= 0) return;
  try {
    void fetch('/api/telemetry/ping', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ view, active_seconds: Math.round(activeSeconds) }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Ignore local ping failures.
  }
}

export async function uploadResume(file: File): Promise<ResumeMeta> {
  const form = new FormData();
  form.append('file', file);

  const res = await fetch('/api/profile/resume', { method: 'POST', body: form });
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as ResumeMeta;
}

export async function deleteResume(): Promise<void> {
  const res = await fetch('/api/profile/resume', { method: 'DELETE' });
  if (!res.ok) throw await errorFromResponse(res);
}

export async function streamResumeParse(
  attachment: UploadedFile,
  handlers: AgentStreamHandlers,
): Promise<void> {
  const res = await fetch('/api/onboarding/parse-resume', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ attachment }),
    signal: handlers.signal,
  });

  await consumeSSEStream(res, handlers);
}

/**
 * POSTs a turn to the agent and consumes the server-sent event response with a
 * streaming fetch so the caller can send a JSON body and cancel the run.
 */
export async function streamAgent(payload: AgentStreamPayload, handlers: AgentStreamHandlers): Promise<void> {
  const res = await fetch('/api/agent/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: handlers.signal,
  });

  await consumeSSEStream(res, handlers);
}

export async function fetchResumes(placementId?: number): Promise<ResumeRecord[]> {
  const qs = placementId ? `?placement_id=${placementId}` : '';
  const res = await fetch(`/api/resumes${qs}`);
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as ResumeRecord[];
}

export async function fetchLatestResume(): Promise<ResumeBundle | null> {
  const res = await fetch('/api/resumes/latest');
  if (res.status === 404) return null;
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as ResumeBundle;
}

export async function fetchResume(id: number): Promise<ResumeBundle> {
  const res = await fetch(`/api/resumes/${id}`);
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as ResumeBundle;
}

export async function createResume(payload: {
  mode: 'profile' | 'template' | 'clone' | 'raw';
  name?: string;
  placement_id?: number | null;
  is_master?: boolean;
  clone_from_id?: number;
  source_content?: string;
  tailor_notes?: string;
}): Promise<ResumeBundle> {
  const res = await fetch('/api/resumes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as ResumeBundle;
}

export async function updateResume(
  id: number,
  payload: {
    name?: string;
    source_content?: string;
    tailor_notes?: string;
    is_master?: boolean;
    compile_status?: string;
    compile_log?: string;
    page_count?: number;
  },
): Promise<ResumeBundle> {
  const res = await fetch(`/api/resumes/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as ResumeBundle;
}

export async function uploadResumePDF(id: number, pdfBytes: Uint8Array, pageCount: number): Promise<ResumeRecord> {
  const body = new Blob([pdfBytes.slice()], { type: 'application/pdf' });
  const res = await fetch(`/api/resumes/${id}/pdf?page_count=${encodeURIComponent(String(pageCount))}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/pdf' },
    body,
  });
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as ResumeRecord;
}

export async function deleteResumeRecord(id: number): Promise<void> {
  const res = await fetch(`/api/resumes/${id}`, { method: 'DELETE' });
  if (!res.ok) throw await errorFromResponse(res);
}

export async function markResumeAssistantApplied(resumeId: number, msgId: number): Promise<void> {
  const res = await fetch(`/api/resumes/${resumeId}/assistant/${msgId}/apply`, { method: 'POST' });
  if (!res.ok) throw await errorFromResponse(res);
}

export async function streamResumeAssistant(
  resumeId: number,
  payload: { prompt: string; source_content: string },
  handlers: AgentStreamHandlers,
): Promise<void> {
  const res = await fetch(`/api/resumes/${resumeId}/assistant`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: handlers.signal,
  });
  await consumeSSEStream(res, handlers);
}

export async function streamImportResumeFromProfile(
  payload: { attachment?: UploadedFile; raw_source?: string; name?: string; set_as_master?: boolean },
  handlers: AgentStreamHandlers,
): Promise<void> {
  const res = await fetch('/api/resumes/import-from-profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: handlers.signal,
  });
  await consumeSSEStream(res, handlers);
}

export async function streamTailorPlacementResume(
  placementId: number,
  payload: { custom_instructions?: string },
  handlers: AgentStreamHandlers,
): Promise<void> {
  const res = await fetch(`/api/placements/${placementId}/tailor-resume`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: handlers.signal,
  });
  await consumeSSEStream(res, handlers);
}

async function consumeSSEStream(res: Response, handlers: AgentStreamHandlers): Promise<void> {
  if (!res.ok) throw await errorFromResponse(res);
  if (!res.body) throw new ApiError('Streaming is not supported by this browser', 0);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const dispatch = (block: string) => {
    if (!block.trim()) return;
    let event = 'message';
    const dataLines: string[] = [];

    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) {
        event = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).replace(/^ /, ''));
      }
    }

    if (dataLines.length === 0) return;
    const raw = dataLines.join('\n');
    let data: any = raw;
    try {
      data = JSON.parse(raw);
    } catch {
      // Keep the raw string for non-JSON payloads.
    }
    handlers.onEvent(event, data);
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

    let index = buffer.indexOf('\n\n');
    while (index >= 0) {
      dispatch(buffer.slice(0, index));
      buffer = buffer.slice(index + 2);
      index = buffer.indexOf('\n\n');
    }
  }

  buffer += decoder.decode();
  if (buffer.trim()) dispatch(buffer);
}

export async function fetchInterviewStatus(refresh = false): Promise<InterviewStatus> {
  const res = await fetch(`/api/interview/status${refresh ? '?refresh=1' : ''}`);
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as InterviewStatus;
}

export async function fetchInterviewHistory(placementId?: number): Promise<MockInterviewRecord[]> {
  const qs = placementId ? `?placement_id=${placementId}` : '';
  const res = await fetch(`/api/interview/history${qs}`);
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as MockInterviewRecord[];
}

export async function fetchInterviewRecord(id: string): Promise<MockInterviewRecord> {
  const res = await fetch(`/api/interview/history/${encodeURIComponent(id)}`);
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as MockInterviewRecord;
}

export async function regenerateInterviewFeedback(id: string): Promise<void> {
  const res = await fetch(`/api/interview/history/${encodeURIComponent(id)}/feedback`, {
    method: 'POST',
  });
  if (!res.ok) throw await errorFromResponse(res);
}

export async function deleteInterviewRecord(id: string): Promise<void> {
  const res = await fetch(`/api/interview/history/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw await errorFromResponse(res);
}

export async function createInterviewSession(payload: InterviewSetupRequest): Promise<InterviewSessionResponse> {
  const res = await fetch('/api/interview/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as InterviewSessionResponse;
}

export async function sendInterviewNote(sessionId: string, text: string): Promise<void> {
  const res = await fetch(`/api/interview/sessions/${encodeURIComponent(sessionId)}/note`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) throw await errorFromResponse(res);
}

export async function sendInterviewWorkspace(
  sessionId: string,
  payload: { language: string; content: string },
): Promise<void> {
  const res = await fetch(`/api/interview/sessions/${encodeURIComponent(sessionId)}/workspace`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await errorFromResponse(res);
}

export async function streamInterviewTurn(
  sessionId: string,
  payload: { message?: string; start?: boolean; workspace_text?: string; language?: string },
  handlers: AgentStreamHandlers,
): Promise<void> {
  const res = await fetch(`/api/interview/sessions/${encodeURIComponent(sessionId)}/turn`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: handlers.signal,
  });
  await consumeSSEStream(res, handlers);
}

export interface InterviewAudioTurnResponse {
  candidate_turn: InterviewTurn;
  interviewer_turn?: InterviewTurn;
  ended: boolean;
}

export async function submitInterviewAudioTurn(
  sessionId: string,
  audioBlob: Blob,
  filename: string,
  durationSeconds: number,
  workspaceText?: string,
  language?: string,
): Promise<InterviewAudioTurnResponse> {
  const form = new FormData();
  form.append('audio', audioBlob, filename);
  form.append('duration_seconds', String(Math.max(0, Math.round(durationSeconds))));
  if (workspaceText && workspaceText.trim()) {
    form.append('workspace_text', workspaceText);
  }
  if (language && language.trim()) {
    form.append('language', language);
  }
  const res = await fetch(`/api/interview/sessions/${encodeURIComponent(sessionId)}/audio-turn`, {
    method: 'POST',
    body: form,
  });
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as InterviewAudioTurnResponse;
}

export async function stopInterviewSession(sessionId: string): Promise<void> {
  const res = await fetch(`/api/interview/sessions/${encodeURIComponent(sessionId)}/stop`, {
    method: 'POST',
  });
  if (!res.ok) throw await errorFromResponse(res);
}

export async function setInterviewMuted(sessionId: string, muted?: boolean): Promise<{ muted: boolean }> {
  const res = await fetch(`/api/interview/sessions/${encodeURIComponent(sessionId)}/mute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(muted === undefined ? {} : { muted }),
  });
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as { muted: boolean };
}

export function getInterviewWSURL(sessionId: string): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/api/interview/sessions/${encodeURIComponent(sessionId)}/ws`;
}

export async function setPlacementArchived(id: number, archived: boolean): Promise<Placement> {
  const res = await fetch(`/api/placements/${id}/archive`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ archived }),
  });
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as Placement;
}

export async function fetchVersionStatus(refresh = false): Promise<AppVersionStatus> {
  const res = await fetch(`/api/version${refresh ? '?refresh=1' : ''}`);
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as AppVersionStatus;
}

export async function applyVersionUpdate(): Promise<AppVersionUpdateResult> {
  const res = await fetch('/api/version/update', { method: 'POST' });
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as AppVersionUpdateResult;
}

export async function fetchPracticeModules(): Promise<PracticeModulesResponse> {
  const res = await fetch('/api/practice/modules');
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as PracticeModulesResponse;
}

export async function generatePracticePrompts(
  payload: {
    module_id: PracticeModuleID;
    activity_type?: string;
    difficulty?: string;
    placement_id?: number;
    prompt_context?: string;
    count?: number;
    exclude_topics?: string[];
  },
  signal?: AbortSignal,
): Promise<string[]> {
  const res = await fetch('/api/practice/prompt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
  if (!res.ok) throw await errorFromResponse(res);
  const data = (await res.json()) as { topics?: string[] };
  return data.topics || [];
}

export async function generatePracticeBriefs(
  payload: {
    module_id: PracticeModuleID;
    activity_type?: string;
    difficulty?: string;
    placement_id?: number;
    prompt_context?: string;
    count?: number;
    exclude_topics?: string[];
  },
  signal?: AbortSignal,
): Promise<PracticeBrief[]> {
  const res = await fetch('/api/practice/prompt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
  if (!res.ok) throw await errorFromResponse(res);
  const data = (await res.json()) as { briefs?: PracticeBrief[]; topics?: string[] };
  if (data.briefs && data.briefs.length > 0) return data.briefs;
  return (data.topics || []).map((t) => ({ title: t, setting: t }));
}

export async function fetchPracticeSessions(
  moduleId?: PracticeModuleID | string,
  placementId?: number,
  limit = 50,
): Promise<PracticeSession[]> {
  const params = new URLSearchParams();
  if (moduleId) params.set('module_id', moduleId);
  if (placementId) params.set('placement_id', String(placementId));
  if (limit > 0) params.set('limit', String(limit));
  const qs = params.toString();
  const res = await fetch(`/api/practice/sessions${qs ? `?${qs}` : ''}`);
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as PracticeSession[];
}

export async function fetchPracticeSession(id: string): Promise<PracticeSession> {
  const res = await fetch(`/api/practice/sessions/${encodeURIComponent(id)}`);
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as PracticeSession;
}

export async function createPracticeSession(payload: {
  module_id: PracticeModuleID;
  activity_type?: string;
  mode?: 'voice' | 'text' | 'writing';
  placement_id?: number;
  topic?: string;
  brief?: PracticeBrief;
  prompt_context?: string;
  difficulty?: string;
  tone?: string;
  prefer_recorded?: boolean;
  include_memory?: boolean;
}): Promise<{ session: PracticeSession; voice_session_id?: string }> {
  const res = await fetch('/api/practice/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as { session: PracticeSession; voice_session_id?: string };
}

export async function streamPracticeTurn(
  sessionId: string,
  payload: { message?: string; start?: boolean; retry?: boolean },
  handlers: AgentStreamHandlers,
): Promise<void> {
  const res = await fetch(`/api/practice/sessions/${encodeURIComponent(sessionId)}/turn`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: handlers.signal,
  });
  await consumeSSEStream(res, handlers);
}

export async function evaluatePracticeSession(
  sessionId: string,
  payload?: { submission_text?: string; tone?: string; duration_seconds?: number; checklist_notes?: string },
): Promise<PracticeSession> {
  const res = await fetch(`/api/practice/sessions/${encodeURIComponent(sessionId)}/evaluate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {}),
  });
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as PracticeSession;
}

export async function stopPracticeSession(sessionId: string): Promise<PracticeSession> {
  const res = await fetch(`/api/practice/sessions/${encodeURIComponent(sessionId)}/stop`, {
    method: 'POST',
  });
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as PracticeSession;
}

export async function deletePracticeSession(id: string): Promise<void> {
  const res = await fetch(`/api/practice/sessions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw await errorFromResponse(res);
}

export interface PracticeAudioTurnResponse {
  session: PracticeSession;
  candidate_turn: PracticeTurn;
  reply_turns: PracticeTurn[];
  delivery_notes?: string;
  ask_questions?: boolean;
  questions?: string[];
  completed?: boolean;
}

export async function submitPracticeAudioTurn(
  sessionId: string,
  audioBlob: Blob,
  filename: string,
  durationSeconds: number,
  prepNotes?: string,
): Promise<PracticeAudioTurnResponse> {
  const form = new FormData();
  form.append('audio', audioBlob, filename);
  form.append('duration_seconds', String(Math.max(0, Math.round(durationSeconds))));
  if (prepNotes && prepNotes.trim()) {
    form.append('prep_notes', prepNotes.trim());
  }
  const res = await fetch(`/api/practice/sessions/${encodeURIComponent(sessionId)}/audio-turn`, {
    method: 'POST',
    body: form,
  });
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as PracticeAudioTurnResponse;
}

export async function startPracticeQAVoice(
  sessionId: string,
  questions: string[],
): Promise<{ session: PracticeSession; voice_session_id: string }> {
  const res = await fetch(`/api/practice/sessions/${encodeURIComponent(sessionId)}/qa-voice`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ questions }),
  });
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as { session: PracticeSession; voice_session_id: string };
}

export async function fetchMemories(params?: {
  category?: string;
  q?: string;
  pinned?: boolean;
  include_archived?: boolean;
  limit?: number;
}): Promise<{ memories: CandidateMemory[]; stats: MemoryStats }> {
  const qs = new URLSearchParams();
  if (params?.category && params.category !== 'all') qs.set('category', params.category);
  if (params?.q) qs.set('q', params.q);
  if (params?.pinned) qs.set('pinned', '1');
  if (params?.include_archived) qs.set('include_archived', '1');
  if (params?.limit) qs.set('limit', String(params.limit));
  const qStr = qs.toString();
  const res = await fetch(`/api/memory${qStr ? `?${qStr}` : ''}`);
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as { memories: CandidateMemory[]; stats: MemoryStats };
}

export interface MemoryUpsertPayload {
  id?: string;
  category: MemoryCategory;
  subject: string;
  summary: string;
  details?: MemoryDetails;
  follow_ups?: string[];
  weak_spots?: string[];
  source_type?: string;
  source_id?: string;
  pinned?: boolean;
  archived?: boolean;
}

export async function createMemory(
  payload: MemoryUpsertPayload,
): Promise<{ memory: CandidateMemory; merged: boolean; stats: MemoryStats }> {
  const res = await fetch('/api/memory', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as { memory: CandidateMemory; merged: boolean; stats: MemoryStats };
}

export async function updateMemory(
  id: string,
  payload: MemoryUpsertPayload,
): Promise<{ memory: CandidateMemory; stats: MemoryStats }> {
  const res = await fetch(`/api/memory/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as { memory: CandidateMemory; stats: MemoryStats };
}

export async function deleteMemory(id: string): Promise<{ stats: MemoryStats }> {
  const res = await fetch(`/api/memory/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as { stats: MemoryStats };
}

export async function extractMemoriesFromSession(
  sourceType: 'mock_interview' | 'practice',
  sourceId: string,
): Promise<{ extracted: CandidateMemory[]; count: number; stats: MemoryStats }> {
  const res = await fetch('/api/memory/extract', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source_type: sourceType, source_id: sourceId }),
  });
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as { extracted: CandidateMemory[]; count: number; stats: MemoryStats };
}

export async function fetchInterviewSessionMemory(sessionId: string): Promise<SessionMemorySnapshot> {
  const res = await fetch(`/api/interview/sessions/${encodeURIComponent(sessionId)}/memory`);
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as SessionMemorySnapshot;
}

export async function pinInterviewSessionMemory(
  sessionId: string,
  payload: {
    category?: MemoryCategory;
    subject?: string;
    text: string;
    details?: MemoryDetails;
    pinned?: boolean;
    remind_agent?: boolean;
  },
): Promise<{ memory: CandidateMemory; pinned_facts: string[] }> {
  const res = await fetch(`/api/interview/sessions/${encodeURIComponent(sessionId)}/memory`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as { memory: CandidateMemory; pinned_facts: string[] };
}

export async function fetchPracticeSessionMemory(sessionId: string): Promise<SessionMemorySnapshot> {
  const res = await fetch(`/api/practice/sessions/${encodeURIComponent(sessionId)}/memory`);
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as SessionMemorySnapshot;
}

export async function pinPracticeSessionMemory(
  sessionId: string,
  payload: {
    category?: MemoryCategory;
    subject?: string;
    text: string;
    details?: MemoryDetails;
    pinned?: boolean;
    remind_agent?: boolean;
  },
): Promise<{ memory: CandidateMemory; pinned_facts: string[] }> {
  const res = await fetch(`/api/practice/sessions/${encodeURIComponent(sessionId)}/memory`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await errorFromResponse(res);
  return (await res.json()) as { memory: CandidateMemory; pinned_facts: string[] };
}
