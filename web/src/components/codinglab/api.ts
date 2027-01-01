export interface DockerFixStep {
  label: string;
  command?: string;
  requires_reboot?: boolean;
}

export interface DockerAvailability {
  available: boolean;
  binary?: string;
  compose_cmd?: string[];
  version?: string;
  reason?: string;
  headline?: string;
  hint?: string;
  can_auto_fix?: boolean;
  auto_fix_label?: string;
  download_url?: string;
  steps?: DockerFixStep[];
  error?: string;
}

export interface DockerSetupResult {
  docker: DockerAvailability;
  started: boolean;
  needs_relogin?: boolean;
  message?: string;
  action_error?: string;
}

export interface CodingLabStatus {
  docker: DockerAvailability;
  active_sessions: number;
}

export interface ChallengeService {
  container_port: number;
  health_url?: string;
  expose_preview: boolean;
}

export interface ChallengeManifest {
  id: string;
  title: string;
  version: string;
  language: string;
  difficulty: string;
  duration_minutes: number;
  description?: string;
  brief?: string;
  services: Record<string, ChallengeService>;
  hide_in_explorer?: string[];
}

export interface CodingSession {
  id: string;
  short_id: string;
  challenge_id: string;
  challenge_title: string;
  challenge_version: string;
  language: string;
  difficulty: string;
  brief?: string;
  state: 'CREATED' | 'PREFLIGHT' | 'READY' | 'RUNNING' | 'SUBMITTED' | 'EXPIRED' | 'COMPLETED';
  duration_minutes: number;
  started_at?: string;
  expires_at?: string;
  submitted_at?: string;
  endpoints?: Record<string, { host: string; port: number; container_port: number; health_url?: string; expose_preview: boolean }>;
  preview_urls?: Record<string, string>;
  passed_tests: number;
  failed_tests: number;
  total_tests: number;
  test_attempts: number;
  report_path?: string;
  patch_path?: string;
  eval_status?: string;
  eval_score?: number;
  eval_verdict?: string;
  last_error?: string;
  created_at: string;
  updated_at: string;
}

export interface CodingEvalSubscore {
  criterion: string;
  score: number;
  note: string;
}

export interface CodingEvaluation {
  status: 'pending' | 'generating' | 'ready' | 'error';
  score: number;
  verdict: string;
  subscores: CodingEvalSubscore[];
  markdown: string;
  error?: string;
  updated_at: string;
}

export interface CodingSessionDetails {
  session: CodingSession;
  report: string;
  patch: string;
  attempts: TestAttempt[];
  assistant_messages: AssistantMessage[];
  evaluation?: CodingEvaluation;
}

export interface FileNode {
  name: string;
  path: string;
  is_dir: boolean;
  size?: number;
  children?: FileNode[];
}

export interface TestCase {
  full_name: string;
  status: 'passed' | 'failed' | 'skipped';
  duration_ms: number;
  failure_messages?: string[];
}

export interface TestSuite {
  name: string;
  status: string;
  duration_ms: number;
  tests: TestCase[];
}

export interface TestResult {
  passed: number;
  failed: number;
  skipped: number;
  total: number;
  failed_suites?: number;
  duration_ms: number;
  success: boolean;
  suites: TestSuite[];
}

export interface TestAttempt {
  attempt: number;
  passed: number;
  failed: number;
  skipped: number;
  total: number;
  duration_ms: number;
  success: boolean;
  regressions: string[];
  result?: TestResult;
  raw_output?: string;
  error?: string;
  created_at: string;
}

const TOKEN_HEADER = 'X-CodingLab-Token';

async function checkResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text.trim() || `Request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

function tokenHeaders(token: string, extra?: Record<string, string>): HeadersInit {
  return {
    [TOKEN_HEADER]: token,
    ...extra,
  };
}

export async function fetchStatus(): Promise<CodingLabStatus> {
  const res = await fetch('/api/codinglab/status');
  return checkResponse(res);
}

export async function setupDocker(): Promise<DockerSetupResult> {
  const res = await fetch('/api/codinglab/docker/setup', {
    method: 'POST',
  });
  return checkResponse(res);
}

export async function fetchChallenges(): Promise<ChallengeManifest[]> {
  const res = await fetch('/api/codinglab/challenges');
  return checkResponse(res);
}

export interface SyncChallengesResponse {
  ok: boolean;
  updated: boolean;
  up_to_date: boolean;
  count: number;
  sha256: string;
  challenges: ChallengeManifest[];
}

export async function syncChallenges(force = false): Promise<SyncChallengesResponse> {
  const url = force ? '/api/codinglab/challenges/sync?force=1' : '/api/codinglab/challenges/sync';
  const res = await fetch(url, { method: 'POST' });
  return checkResponse(res);
}

export async function fetchSessions(): Promise<CodingSession[]> {
  const res = await fetch('/api/codinglab/sessions');
  return checkResponse(res);
}

export async function createSession(
  challengeId: string,
  version: string,
): Promise<{ session: CodingSession; token: string }> {
  const res = await fetch('/api/codinglab/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challenge_id: challengeId, version }),
  });
  return checkResponse(res);
}

export async function fetchSession(sessionId: string, token: string): Promise<CodingSession> {
  const res = await fetch(`/api/codinglab/sessions/${encodeURIComponent(sessionId)}`, {
    headers: tokenHeaders(token),
  });
  return checkResponse(res);
}

export async function startSession(sessionId: string, token: string): Promise<CodingSession> {
  const res = await fetch(`/api/codinglab/sessions/${encodeURIComponent(sessionId)}/start`, {
    method: 'POST',
    headers: tokenHeaders(token),
  });
  return checkResponse(res);
}

export async function stopSession(sessionId: string, token: string): Promise<CodingSession> {
  const res = await fetch(`/api/codinglab/sessions/${encodeURIComponent(sessionId)}/stop`, {
    method: 'POST',
    headers: tokenHeaders(token),
  });
  return checkResponse(res);
}

export async function fetchTree(sessionId: string, token: string): Promise<FileNode[]> {
  const res = await fetch(`/api/codinglab/sessions/${encodeURIComponent(sessionId)}/tree`, {
    headers: tokenHeaders(token),
  });
  const data = await checkResponse<{ files: FileNode[] }>(res);
  return data.files || [];
}

export async function readFile(sessionId: string, token: string, filePath: string): Promise<string> {
  const res = await fetch(
    `/api/codinglab/sessions/${encodeURIComponent(sessionId)}/file?path=${encodeURIComponent(filePath)}`,
    { headers: tokenHeaders(token) },
  );
  const data = await checkResponse<{ path: string; content: string }>(res);
  return data.content;
}

export async function writeFile(sessionId: string, token: string, filePath: string, content: string): Promise<void> {
  const res = await fetch(`/api/codinglab/sessions/${encodeURIComponent(sessionId)}/file`, {
    method: 'PUT',
    headers: tokenHeaders(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ path: filePath, content }),
  });
  await checkResponse(res);
}

export async function renameFile(
  sessionId: string,
  token: string,
  oldPath: string,
  newPath: string,
): Promise<void> {
  const res = await fetch(`/api/codinglab/sessions/${encodeURIComponent(sessionId)}/file/rename`, {
    method: 'POST',
    headers: tokenHeaders(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ old_path: oldPath, new_path: newPath }),
  });
  await checkResponse(res);
}

export async function resetFile(
  sessionId: string,
  token: string,
  filePath: string,
): Promise<string> {
  const res = await fetch(`/api/codinglab/sessions/${encodeURIComponent(sessionId)}/file/reset`, {
    method: 'POST',
    headers: tokenHeaders(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ path: filePath }),
  });
  const data = await checkResponse<{ ok: boolean; path: string; content: string }>(res);
  return data.content;
}

export async function createDir(sessionId: string, token: string, dirPath: string): Promise<void> {
  const res = await fetch(`/api/codinglab/sessions/${encodeURIComponent(sessionId)}/mkdir`, {
    method: 'POST',
    headers: tokenHeaders(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ path: dirPath }),
  });
  await checkResponse(res);
}

export async function deleteFile(sessionId: string, token: string, filePath: string): Promise<void> {
  const res = await fetch(
    `/api/codinglab/sessions/${encodeURIComponent(sessionId)}/file?path=${encodeURIComponent(filePath)}`,
    {
      method: 'DELETE',
      headers: tokenHeaders(token),
    },
  );
  await checkResponse(res);
}

export async function runTests(sessionId: string, token: string): Promise<TestAttempt> {
  const res = await fetch(`/api/codinglab/sessions/${encodeURIComponent(sessionId)}/tests/run`, {
    method: 'POST',
    headers: tokenHeaders(token),
  });
  return checkResponse(res);
}

export async function fetchTests(sessionId: string, token: string): Promise<TestAttempt[]> {
  const res = await fetch(`/api/codinglab/sessions/${encodeURIComponent(sessionId)}/tests`, {
    headers: tokenHeaders(token),
  });
  const data = await checkResponse<{ attempts: TestAttempt[] }>(res);
  return data.attempts || [];
}

export async function submitSession(
  sessionId: string,
  token: string,
): Promise<{ session: CodingSession; report: string; patch: string }> {
  const res = await fetch(`/api/codinglab/sessions/${encodeURIComponent(sessionId)}/submit`, {
    method: 'POST',
    headers: tokenHeaders(token),
  });
  return checkResponse(res);
}

export async function fetchReport(sessionId: string, token: string): Promise<string> {
  const res = await fetch(`/api/codinglab/sessions/${encodeURIComponent(sessionId)}/report`, {
    headers: tokenHeaders(token),
  });
  const data = await checkResponse<{ report: string }>(res);
  return data.report;
}

export async function restartService(
  sessionId: string,
  token: string,
  service?: string,
): Promise<{ ok: boolean; service?: string; session?: CodingSession }> {
  const res = await fetch(`/api/codinglab/sessions/${encodeURIComponent(sessionId)}/restart`, {
    method: 'POST',
    headers: tokenHeaders(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ service: service || '' }),
  });
  return checkResponse(res);
}

export async function extendSession(
  sessionId: string,
  token: string,
  minutes: number,
): Promise<CodingSession> {
  const res = await fetch(`/api/codinglab/sessions/${encodeURIComponent(sessionId)}/extend`, {
    method: 'POST',
    headers: tokenHeaders(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ minutes }),
  });
  return checkResponse(res);
}

export async function fetchHistory(): Promise<CodingSession[]> {
  const res = await fetch('/api/codinglab/history');
  return checkResponse(res);
}

export async function fetchHistoryDetail(sessionId: string): Promise<CodingSessionDetails> {
  const res = await fetch(`/api/codinglab/history/${encodeURIComponent(sessionId)}`);
  return checkResponse(res);
}

export async function evaluateHistorySession(
  sessionId: string,
): Promise<{ started: boolean; evaluation?: CodingEvaluation }> {
  const res = await fetch(`/api/codinglab/history/${encodeURIComponent(sessionId)}/evaluate`, {
    method: 'POST',
  });
  return checkResponse(res);
}

export interface AssistantMessage {
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
}

export async function fetchAssistantHistory(sessionId: string, token: string): Promise<AssistantMessage[]> {
  const res = await fetch(`/api/codinglab/sessions/${encodeURIComponent(sessionId)}/assistant`, {
    headers: tokenHeaders(token),
  });
  const data = await checkResponse<{ messages: AssistantMessage[] }>(res);
  return data.messages || [];
}

export async function sendAssistantMessage(
  sessionId: string,
  token: string,
  message: string,
  activeFile?: string | null,
): Promise<{ user_message: AssistantMessage; reply: AssistantMessage }> {
  const res = await fetch(`/api/codinglab/sessions/${encodeURIComponent(sessionId)}/assistant`, {
    method: 'POST',
    headers: tokenHeaders(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ message, active_file: activeFile || '' }),
  });
  return checkResponse(res);
}

export function buildWSURL(
  sessionId: string,
  token: string,
  channel: 'terminal' | 'events' | 'logs',
  service?: string,
): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const base = `${proto}//${window.location.host}/api/codinglab/sessions/${encodeURIComponent(sessionId)}/ws/${channel}?token=${encodeURIComponent(token)}`;
  return service ? `${base}&service=${encodeURIComponent(service)}` : base;
}
