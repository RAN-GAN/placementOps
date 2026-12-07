import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUp,
  Bot,
  ChevronDown,
  FileJson,
  History,
  Loader2,
  MessageSquarePlus,
  Paperclip,
  Sparkles,
  Square,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { AgentConversation, AgentMessage, AgentStatus, UploadedFile } from '../types';
import {
  deleteAgentConversation,
  fetchAgentConversation,
  fetchAgentConversations,
  fetchAgentStatus,
  streamAgent,
  uploadFiles,
} from '../lib/api';
import { Markdown } from '../lib/markdown';
import { relativeTime } from '../lib/format';
import { AttachmentPills } from './AttachmentPills';

export interface AgentRequest {
  id: number;
  prompt: string;
  attachments: UploadedFile[];
}

interface AgentDrawerProps {
  open: boolean;
  request: AgentRequest | null;
  onClose: () => void;
  onPipelineRefresh: () => void;
}

interface ToolItem {
  id: string;
  name: string;
  input: string;
  output: string;
  state: string;
}

interface ChatItem {
  key: string;
  role: 'user' | 'assistant' | 'tool' | 'system';
  content: string;
  attachments?: UploadedFile[];
  tools?: ToolItem[];
  streaming?: boolean;
  activity?: string;
}

const STREAM_KEY = 'streaming';
const STORAGE_KEY = 'placement.agent.conversationId';

const PROMPTS = [
  { label: 'Evaluate a notice', text: 'Evaluate this placement notice against my profile and record it.' },
  { label: '7-day prep plan', text: 'Build a focused 7-day prep plan for the most relevant drive in my tracker.' },
  { label: 'Where should I apply?', text: 'Which drives in my tracker should I prioritize this week, and why?' },
  { label: 'Draft a follow-up', text: 'Draft a short, professional follow-up email for my latest application.' },
];

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function fromToolMessage(message: AgentMessage): ToolItem {
  return {
    id: `saved-${message.id}`,
    name: message.tool_name || message.content || 'tool',
    input: message.tool_input || '',
    output: message.tool_output || '',
    state: 'DONE',
  };
}

function conversationItems(messages: AgentMessage[]): ChatItem[] {
  const items: ChatItem[] = [];
  let bufferedTools: ToolItem[] = [];

  const flushStandaloneTools = () => {
    bufferedTools.forEach((tool) => {
      items.push({ key: `tool-${tool.id}`, role: 'tool', content: tool.name, tools: [tool] });
    });
    bufferedTools = [];
  };

  for (const message of messages) {
    if (message.role === 'tool') {
      bufferedTools.push(fromToolMessage(message));
      continue;
    }

    const role: ChatItem['role'] =
      message.role === 'assistant' || message.role === 'system' ? message.role : 'user';

    if (role === 'assistant') {
      items.push({
        key: `msg-${message.id}`,
        role,
        content: message.content,
        tools: bufferedTools.length > 0 ? bufferedTools : undefined,
      });
      bufferedTools = [];
      continue;
    }

    flushStandaloneTools();
    items.push({
      key: `msg-${message.id}`,
      role,
      content: message.content,
      attachments: message.attachments,
    });
  }

  flushStandaloneTools();
  return items;
}

const ToolCard: React.FC<{ tool: ToolItem }> = ({ tool }) => {
  const [expanded, setExpanded] = useState(false);
  const hasDetail = Boolean(tool.input || tool.output);

  return (
    <div className="overflow-hidden rounded-md border border-hair bg-[#08080a]">
      <button
        type="button"
        onClick={() => hasDetail && setExpanded((value) => !value)}
        className="flex w-full items-center gap-2 px-2 py-1.5 text-left"
      >
        <Wrench className="h-3 w-3 shrink-0 text-ink-3" />
        <span className="min-w-0 truncate font-mono text-[11px] text-ink-2">{tool.name || 'tool'}</span>
        <span className="ml-auto shrink-0 font-mono text-[11px] uppercase tracking-[0.06em] text-ink-4">
          {tool.state || 'done'}
        </span>
        {hasDetail && (
          <ChevronDown
            className={`h-3 w-3 shrink-0 text-ink-4 transition-transform ${expanded ? 'rotate-180' : ''}`}
          />
        )}
      </button>
      {expanded && hasDetail && (
        <div className="space-y-2 border-t border-hair px-2 py-2">
          {tool.input && (
            <div>
              <div className="mb-1 text-[11px] uppercase tracking-[0.08em] text-ink-4">Input</div>
              <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-all rounded bg-[#0b0b0d] p-1.5 font-mono text-[11px] text-ink-3">
                {tool.input}
              </pre>
            </div>
          )}
          {tool.output && (
            <div>
              <div className="mb-1 text-[11px] uppercase tracking-[0.08em] text-ink-4">Output</div>
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded bg-[#0b0b0d] p-1.5 font-mono text-[11px] text-ink-3">
                {tool.output}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// toolActivityLabel turns a raw agy tool name into a short, human status that
// can replace a growing list of tool cards while the agent works.
function toolActivityLabel(name: string): string {
  const tool = name.toLowerCase();
  if (!tool) return 'Working…';
  if (tool.includes('ask_question') || tool.includes('permission')) return 'Waiting for your input…';
  if (tool.includes('subagent') || tool.includes('manage_task') || tool.includes('run_workflow')) return 'Running a subtask…';
  if (tool.includes('generate_image')) return 'Generating an image…';
  if (tool.includes('browser')) return 'Browsing…';
  if (tool.includes('run_command') || tool.includes('send_command_input') || tool.includes('command_status') || tool === 'wait') {
    return 'Running a command…';
  }
  if (tool.includes('search_web') || tool.includes('marketplace')) return 'Searching the web…';
  if (tool.includes('view_file') || tool.includes('read_') || tool.includes('list_dir') || tool.includes('list_resources')) {
    return 'Reading files…';
  }
  if (tool.includes('find_by_name') || tool.includes('grep')) return 'Searching the workspace…';
  if (tool.includes('write_to_file') || tool.includes('replace_file_content') || tool.includes('sed_file') || tool.includes('notebook_edit')) {
    return 'Editing files…';
  }
  if (tool.includes('finish')) return 'Finishing up…';
  return 'Working…';
}

// ActivityLine shows one status that changes while the agent runs, then folds
// all completed tool calls into a single expandable summary.
const ActivityLine: React.FC<{ activity?: string; streaming?: boolean; tools?: ToolItem[] }> = ({
  activity,
  streaming,
  tools,
}) => {
  const [expanded, setExpanded] = useState(false);
  const toolCount = tools?.length ?? 0;

  if (streaming) {
    return (
      <div className="mb-1.5 flex items-center gap-1.5 rounded-md border border-hair bg-[#08080a] px-2 py-1.5">
        <Loader2 className="h-3 w-3 shrink-0 animate-spin text-ink-3" />
        <span className="truncate text-[11px] text-ink-2">{activity || 'Thinking…'}</span>
      </div>
    );
  }

  if (toolCount === 0) return null;

  return (
    <div className="mb-1.5 overflow-hidden rounded-md border border-hair bg-[#08080a]">
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left"
      >
        <Wrench className="h-3 w-3 shrink-0 text-ink-3" />
        <span className="truncate text-[11px] text-ink-2">
          {toolCount} {toolCount === 1 ? 'tool' : 'tools'} used
        </span>
        <ChevronDown
          className={`ml-auto h-3 w-3 shrink-0 text-ink-4 transition-transform ${expanded ? 'rotate-180' : ''}`}
        />
      </button>
      {expanded && (
        <div className="space-y-1.5 border-t border-hair px-2 py-2">
          {tools?.map((tool) => (
            <ToolCard key={tool.id} tool={tool} />
          ))}
        </div>
      )}
    </div>
  );
};

export const AgentDrawer: React.FC<AgentDrawerProps> = ({ open, request, onClose, onPipelineRefresh }) => {
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [input, setInput] = useState('');
  const [pending, setPending] = useState<UploadedFile[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [error, setError] = useState('');
  const [payloadDraft, setPayloadDraft] = useState('');
  const [payloadStatus, setPayloadStatus] = useState('');
  const [draftId, setDraftId] = useState<number | null>(null);
  const [payloadOpen, setPayloadOpen] = useState(false);
  const [drafts, setDrafts] = useState<any[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [conversations, setConversations] = useState<AgentConversation[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stepTextsRef = useRef<Record<number, string>>({});
  const activeConversationIdRef = useRef<string | null>(null);
  const lastRequestRef = useRef(0);
  const loadedRef = useRef(false);
  const stickToBottomRef = useRef(true);

  const resetDraftState = useCallback(() => {
    setDraftId(null);
    setPayloadDraft('');
    setPayloadStatus('');
    setPayloadOpen(false);
    setDrafts([]);
  }, []);

  const loadConversation = useCallback(async (id: string) => {
    setLoadingHistory(true);
    resetDraftState();
    try {
      const data = await fetchAgentConversation(id);
      setConversationId(id);
      activeConversationIdRef.current = id;
      setItems(conversationItems(data.messages));
      setHistoryOpen(false);
      stickToBottomRef.current = true;
      localStorage.setItem(STORAGE_KEY, id);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoadingHistory(false);
    }
  }, [resetDraftState]);


  const loadDrafts = useCallback(async (convId?: string | null) => {
    const id = convId ?? activeConversationIdRef.current ?? conversationId;
    if (!id) {
      setDrafts([]);
      return;
    }
    try {
      const r = await fetch(`/api/agent/drafts?conversation_id=${encodeURIComponent(id)}`);
      if (!r.ok) return;
      const d = await r.json();
      setDrafts(Array.isArray(d) ? d : []);
    } catch {}
  }, [conversationId]);
  const refreshConversations = useCallback(async () => {
    setHistoryLoading(true);
    try {
      setConversations(await fetchAgentConversations(50));
    } catch {
      // History is a convenience; a failure should not interrupt the chat.
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  const openConversation = useCallback(
    (id: string) => {
      if (id === conversationId && !isStreaming) {
        setHistoryOpen(false);
        return;
      }
      abortRef.current?.abort();
      setError('');
      stepTextsRef.current = {};
      void loadConversation(id);
    },
    [conversationId, isStreaming, loadConversation],
  );

  const removeConversation = useCallback(
    async (id: string) => {
      setDeletingId(id);
      setError('');
      try {
        await deleteAgentConversation(id);
        setConversations((previous) => previous.filter((entry) => entry.id !== id));
        if (id === conversationId) {
          abortRef.current?.abort();
          localStorage.removeItem(STORAGE_KEY);
          setConversationId(null);
          activeConversationIdRef.current = null;
          setItems([]);
          setInput('');
          setPending([]);
          stepTextsRef.current = {};
          resetDraftState();
        }
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setDeletingId(null);
      }
    },
    [conversationId, resetDraftState],
  );

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    fetchAgentStatus()
      .then((result) => {
        if (!cancelled) setStatus(result);
      })
      .catch((err) => {
        if (!cancelled) setStatus({ available: false, error: errorMessage(err) });
      });
    void refreshConversations();

    if (!loadedRef.current) {
      loadedRef.current = true;
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        void loadConversation(stored);
      } else {
        fetchAgentConversations(1)
          .then((conversations) => {
            if (!cancelled && conversations.length > 0) {
              void loadConversation(conversations[0].id);
            }
          })
          .catch(() => {
            // A first-run chat simply starts empty.
          });
      }
    }

    return () => {
      cancelled = true;
    };
  }, [open, loadConversation, refreshConversations]);

  useEffect(() => {
    const container = scrollRef.current;
    if (container && stickToBottomRef.current) container.scrollTop = container.scrollHeight;
  }, [items, isStreaming]);

  useEffect(() => {
    if (!open) {
      setPayloadOpen(false);
      return;
    }
    void loadDrafts(conversationId);
  }, [open, conversationId, loadDrafts]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (payloadOpen) {
        setPayloadOpen(false);
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose, payloadOpen]);

  const updateStreaming = useCallback((patch: Partial<ChatItem>) => {
    setItems((previous) =>
      previous.map((item) => (item.key === STREAM_KEY ? { ...item, ...patch } : item)),
    );
  }, []);

  // Detach the live item from the STREAM_KEY slot so the next turn starts fresh.
  const finalizeStreaming = useCallback((update: (item: ChatItem) => ChatItem) => {
    setItems((previous) =>
      previous.map((item) =>
        item.key === STREAM_KEY
          ? { ...update(item), key: `done-${Date.now()}-${Math.random().toString(36).slice(2, 7)}` }
          : item,
      ),
    );
  }, []);

  const send = useCallback(
    async (prompt: string, attachments: UploadedFile[]) => {
      const text = prompt.trim();
      if ((!text && attachments.length === 0) || isStreaming) return;

      setError('');
      setIsStreaming(true);
      stepTextsRef.current = {};
      stickToBottomRef.current = true;
      setItems((previous) => [
        ...previous,
        {
          key: `user-${Date.now()}`,
          role: 'user',
          content: text || 'Review the attached document.',
          attachments,
        },
        { key: STREAM_KEY, role: 'assistant', content: '', streaming: true, activity: 'Thinking…' },
      ]);
      setInput('');
      setPending([]);

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        await streamAgent(
          {
            prompt: text,
            conversation_id: conversationId || undefined,
            attachments,
          },
          {
            signal: controller.signal,
            onEvent: (event, data) => {
              switch (event) {
                case 'conversation': {
                  const id = typeof data?.id === 'string' ? data.id : '';
                  if (id) {
                    setConversationId(id);
                    activeConversationIdRef.current = id;
                    localStorage.setItem(STORAGE_KEY, id);
                  }
                  break;
                }
                case 'text': {
                  const index = Number(data?.step_index ?? 0);
                  stepTextsRef.current[index] = String(data?.text ?? '');
                  const combined = Object.keys(stepTextsRef.current)
                    .map(Number)
                    .sort((a, b) => a - b)
                    .map((key) => stepTextsRef.current[key])
                    .filter(Boolean)
                    .join('\n\n');
                  updateStreaming(combined ? { content: combined, activity: '' } : { content: combined });
                  break;
                }
                case 'tool': {
                  const tool: ToolItem = {
                    id: String(data?.id ?? `${Date.now()}`),
                    name: String(data?.name ?? 'tool'),
                    input: String(data?.input ?? ''),
                    output: String(data?.output ?? ''),
                    state: String(data?.state ?? ''),
                  };
                  setItems((previous) =>
                    previous.map((item) => {
                      if (item.key !== STREAM_KEY) return item;
                      const tools = item.tools ? [...item.tools] : [];
                      const existing = tools.findIndex((entry) => entry.id === tool.id);
                      if (existing >= 0) tools[existing] = tool;
                      else tools.push(tool);
                      const done = tool.state.toUpperCase() === 'DONE';
                      return { ...item, tools, activity: done ? 'Thinking…' : toolActivityLabel(tool.name) };
                    }),
                  );
                  break;
                }
                case 'pipeline_updated': {
                  onPipelineRefresh();
                  break;
                }
                case 'record_draft': {
                  if (data?.draft_id) setDraftId(Number(data.draft_id));
                  if (data?.payload) {
                    try { setPayloadDraft(JSON.stringify(data.payload, null, 2)); setPayloadStatus('Draft payload detected. Review/edit, then click Record.'); }
                    catch { setPayloadDraft(String(data.payload)); }
                  }
                  setPayloadOpen(true);
                  void loadDrafts(activeConversationIdRef.current);
                  break;
                }
                case 'error': {
                  setError(String(data?.message ?? 'The agent reported an error.'));
                  break;
                }
                case 'done': {
                  const response = typeof data?.response === 'string' ? data.response.trim() : '';
                  finalizeStreaming((item) => {
                    const useResponse = response.length > item.content.trim().length;
                    return { ...item, content: useResponse ? response : item.content, streaming: false };
                  });
                  if (data?.status === 'error' && data?.error) setError(String(data.error));
                  setIsStreaming(false);
                  onPipelineRefresh();
                  break;
                }
                default:
                  break;
              }
            },
          },
        );
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') {
          finalizeStreaming((item) => ({
            ...item,
            content: item.content || '_Stopped._',
            streaming: false,
          }));
        } else {
          setError(errorMessage(err));
          finalizeStreaming((item) => ({ ...item, streaming: false }));
        }
      } finally {
        abortRef.current = null;
        setIsStreaming(false);
        void refreshConversations();
      }
    },
    [conversationId, finalizeStreaming, isStreaming, onPipelineRefresh, refreshConversations, updateStreaming],
  );

  useEffect(() => {
    if (!open || !request) return;
    if (lastRequestRef.current === request.id) return;
    lastRequestRef.current = request.id;
    void send(request.prompt, request.attachments);
  }, [open, request, send]);

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setIsUploading(true);
    setError('');
    try {
      const uploaded = await uploadFiles(files);
      setPending((previous) => [...previous, ...uploaded]);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const extractPayload = () => {
    for (let i = items.length - 1; i >= 0; i--) {
      const m = items[i] as any;
      if (m.role !== 'assistant') continue;
      const text = m.content || '';
      const fence = text.match(/```json\s*([\s\S]*?)```/i) || text.match(/```\s*([\s\S]*?)```/i);
      const raw = fence ? fence[1] : (text.match(/\{[\s\S]*"company_name"[\s\S]*\}/) || [])[0];
      if (!raw) continue;
      try {
        const obj = JSON.parse(raw);
        if (obj && obj.company_name && obj.role) return JSON.stringify(obj, null, 2);
      } catch {}
    }
    return '';
  };

  const recordPayload = async () => {
    setPayloadStatus('');
    try {
      const obj = JSON.parse(payloadDraft);
      const url = draftId ? `/api/agent/drafts/${draftId}/approve` : '/api/placements';
      const body = draftId ? JSON.stringify({ payload: obj }) : JSON.stringify(obj);
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
      const text = await res.text();
      let data: any = {};
      try { data = JSON.parse(text); } catch { data = { error: text }; }
      if (!res.ok) throw new Error(data?.error || text || `HTTP ${res.status}`);
      const saved = data.placement || data;
      setPayloadStatus(`Recorded #${saved.report_number ?? saved.id}: ${saved.company_name || obj.company_name}`);
      if (draftId) setDraftId(null);
      void loadDrafts(conversationId);
      onPipelineRefresh();
    } catch (e: any) {
      setPayloadStatus(`Error: ${e.message || String(e)}`);
    }
  };

  const submit = () => {
    if (isStreaming) return;
    if (!input.trim() && pending.length === 0) return;
    void send(input, pending);
  };

  const newChat = () => {
    abortRef.current?.abort();
    localStorage.removeItem(STORAGE_KEY);
    setConversationId(null);
    activeConversationIdRef.current = null;
    setItems([]);
    setInput('');
    setPending([]);
    setError('');
    setHistoryOpen(false);
    stepTextsRef.current = {};
    resetDraftState();
  };

  if (!open) return null;

  const unavailable = status !== null && !status.available;
  const canSend = !isStreaming && !unavailable && (input.trim().length > 0 || pending.length > 0);

  return (
    <div className="fixed inset-0 z-[60] flex justify-end">
      <button
        type="button"
        aria-label="Close assistant"
        onClick={onClose}
        className="absolute inset-0 bg-black/60 backdrop-blur-[1px]"
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-label="agy assistant"
        className="relative flex h-full w-full max-w-[520px] flex-col border-l border-hair-strong bg-panel shadow-[-24px_0_60px_rgba(0,0,0,0.55)] anim-drawer"
      >
        <header className="flex h-[52px] flex-none items-center gap-2.5 border-b border-hair px-3">
          <div className="grid h-7 w-7 place-items-center rounded-md border border-hair bg-[#0c0c0e]">
            <Bot className="h-3.5 w-3.5 text-[#dcdcdc]" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[12.5px] font-semibold tracking-[-0.015em] text-ink">agy assistant</span>
              <span
                className={`h-1.5 w-1.5 rounded-full ${unavailable ? 'bg-bad' : 'bg-ok'}`}
                title={unavailable ? 'agy unavailable' : 'agy ready'}
              />
            </div>
            <div className="truncate font-mono text-[11px] text-ink-4">
              {conversationId ? conversationId.slice(0, 12) : 'new conversation'}
            </div>
          </div>

          <div className="ml-auto flex items-center gap-1">
            {(drafts.length > 0 || items.some((m) => m.role === 'assistant')) && (
              <button
                type="button"
                onClick={() => setPayloadOpen(true)}
                title="Review drafts"
                aria-label={drafts.length > 0 ? `Review drafts (${drafts.length})` : 'Review & record payload'}
                className="relative grid h-7 w-7 place-items-center rounded-md text-ink-2 transition-colors hover:bg-[#1a1a1d] hover:text-white"
              >
                <FileJson className="h-3.5 w-3.5" />
                {drafts.length > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 grid h-3 min-w-3 place-items-center rounded-full bg-white px-0.5 text-[9px] font-semibold leading-none text-black">
                    {drafts.length}
                  </span>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const next = !historyOpen;
                setHistoryOpen(next);
                if (next) void refreshConversations();
              }}
              title="Conversation history"
              aria-label="Conversation history"
              aria-expanded={historyOpen}
              className={`grid h-7 w-7 place-items-center rounded-md transition-colors hover:bg-[#1a1a1d] hover:text-white ${
                historyOpen ? 'bg-[#1a1a1d] text-white' : 'text-ink-2'
              }`}
            >
              <History className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={newChat}
              title="New conversation"
              aria-label="New conversation"
              className="grid h-7 w-7 place-items-center rounded-md text-ink-2 transition-colors hover:bg-[#1a1a1d] hover:text-white"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="grid h-7 w-7 place-items-center rounded-md text-ink-2 transition-colors hover:bg-[#1a1a1d] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {historyOpen && (
          <div className="max-h-[45vh] flex-none overflow-y-auto border-b border-hair bg-[#08080a]">
            <div className="flex items-center justify-between px-3 py-1.5 text-[11px] uppercase tracking-[0.08em] text-ink-4">
              <span>History</span>
              {historyLoading && <Loader2 className="h-3 w-3 animate-spin" />}
            </div>
            {!historyLoading && conversations.length === 0 && (
              <div className="px-3 pb-2.5 text-[11px] text-ink-4">
                No saved conversations yet. Your next turn starts one.
              </div>
            )}
            {conversations.map((conversation) => {
              const active = conversation.id === conversationId;
              return (
                <div
                  key={conversation.id}
                  className={`group flex items-center gap-1 border-t border-hair px-2 ${
                    active ? 'bg-[#121214]' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => openConversation(conversation.id)}
                    className="min-w-0 flex-1 py-2 pl-1 pr-2 text-left"
                  >
                    <div className={`truncate text-[11px] ${active ? 'text-ink' : 'text-ink-2'}`}>
                      {conversation.title || 'Untitled conversation'}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[11px] text-ink-4">
                      <span>{relativeTime(conversation.updated_at)}</span>
                      {conversation.message_count > 0 && (
                        <>
                          <span>·</span>
                          <span>{conversation.message_count} msg</span>
                        </>
                      )}
                      {active && (
                        <>
                          <span>·</span>
                          <span className="text-ink-3">current</span>
                        </>
                      )}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void removeConversation(conversation.id)}
                    disabled={deletingId === conversation.id}
                    title="Delete conversation"
                    aria-label={`Delete ${conversation.title || 'conversation'}`}
                    className="grid h-6 w-6 shrink-0 place-items-center rounded text-ink-4 opacity-60 transition-all hover:bg-[#1a1a1d] hover:text-[#f87171] hover:opacity-100 disabled:opacity-40"
                  >
                    {deletingId === conversation.id ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Trash2 className="h-3 w-3" />
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {unavailable && (
          <div className="flex flex-none items-start gap-2 border-b border-[#3b1d1d] bg-[#170d0d] px-3 py-2 text-[11px] text-[#f87171]">
            <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" />
            <span>{status?.error || 'agy CLI was not found on this machine.'}</span>
          </div>
        )}

        <div
          ref={scrollRef}
          onScroll={() => {
            const container = scrollRef.current;
            if (!container) return;
            stickToBottomRef.current =
              container.scrollHeight - container.scrollTop - container.clientHeight < 64;
          }}
          className="flex-1 min-h-0 overflow-y-auto px-3 py-3.5"
        >
          {loadingHistory && items.length === 0 && (
            <div className="flex items-center justify-center gap-2 py-10 text-[11px] text-ink-4">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Loading conversation…
            </div>
          )}

          {!loadingHistory && items.length === 0 && (
            <div className="flex h-full flex-col items-center justify-center px-4 text-center">
              <div className="mb-3 grid h-10 w-10 place-items-center rounded-lg border border-hair bg-[#0c0c0e]">
                <Sparkles className="h-4 w-4 text-[#dcdcdc]" />
              </div>
              <h3 className="text-[13px] font-semibold text-ink">Placement copilot</h3>
              <p className="mt-1 max-w-[300px] text-[11px] leading-relaxed text-ink-3">
                Paste a notice, drop a document, or ask about your pipeline. agy reads your profile,
                evaluates eligibility, and records drives through the CLI.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-1.5">
                {PROMPTS.map((prompt) => (
                  <button
                    key={prompt.label}
                    type="button"
                    onClick={() => setInput(prompt.text)}
                    className="rounded-full border border-hair bg-[#0b0b0d] px-2.5 py-1 text-[11px] text-ink-2 transition-colors hover:border-hair-strong hover:text-white"
                  >
                    {prompt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {items.length > 0 && (
            <div className="space-y-3">
              {items.map((item) => {
                if (item.role === 'user') {
                  return (
                    <div key={item.key} className="flex justify-end">
                      <div className="max-w-[88%] rounded-card border border-hair bg-card px-3 py-2">
                        <p className="whitespace-pre-wrap break-words text-[11.5px] leading-relaxed text-ink">
                          {item.content}
                        </p>
                        {item.attachments && item.attachments.length > 0 && (
                          <div className="mt-1.5">
                            <AttachmentPills files={item.attachments} compact />
                          </div>
                        )}
                      </div>
                    </div>
                  );
                }

                if (item.role === 'system') {
                  return (
                    <div
                      key={item.key}
                      className="flex items-start gap-2 rounded-card border border-[#3b1d1d] bg-[#170d0d] px-2.5 py-2 text-[11px] text-[#f87171]"
                    >
                      <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" />
                      <span className="whitespace-pre-wrap break-words">{item.content}</span>
                    </div>
                  );
                }

                if (item.role === 'tool') {
                  return <ActivityLine key={item.key} tools={item.tools} />;
                }

                return (
                  <div key={item.key} className="max-w-full">
                    <div className="mb-1 flex items-center gap-1.5">
                      <Bot className="h-3 w-3 text-ink-3" />
                      <span className="text-[11px] uppercase tracking-[0.08em] text-ink-4">agy</span>
                      {item.streaming && <Loader2 className="h-2.5 w-2.5 animate-spin text-ink-4" />}
                    </div>
                    {((item.streaming && item.activity) || (!item.streaming && item.tools && item.tools.length > 0)) && (
                      <ActivityLine activity={item.activity} streaming={item.streaming} tools={item.tools} />
                    )}
                    {item.content && (
                      <div className="rounded-card border border-hair bg-[#09090b] px-3 py-2.5">
                        <Markdown content={item.content} />
                        {item.streaming && (
                          <span className="ml-0.5 inline-block h-3 w-1.5 animate-pulse bg-ink-2 align-middle" />
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {error && (
          <div className="mx-3 mb-2 flex items-start gap-2 rounded-control border border-[#3b1d1d] bg-[#170d0d] px-2.5 py-2 text-[11px] text-[#f87171]">
            <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" />
            <span className="whitespace-pre-wrap break-words">{error}</span>
            <button
              type="button"
              onClick={() => setError('')}
              className="ml-auto shrink-0 text-[#a55] hover:text-white"
              aria-label="Dismiss error"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}

        <div className="flex-none border-t border-hair bg-panel p-3">
          <AttachmentPills
            files={pending}
            uploading={isUploading}
            onRemove={(path) => setPending((previous) => previous.filter((file) => file.path !== path))}
          />

          <div className="rounded-card border border-hair bg-[#08080a] focus-within:border-hair-strong">
            <textarea
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  submit();
                }
              }}
              rows={2}
              placeholder="Ask agy about a drive, paste a notice, or attach a document…"
              className="max-h-36 min-h-[52px] w-full resize-none bg-transparent px-2.5 py-2 text-[11.5px] leading-relaxed text-ink outline-none placeholder:text-ink-4"
            />
            <div className="flex items-center gap-1 border-t border-hair px-1.5 py-1.5">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf,.doc,.docx,.txt,.md,.csv,.xlsx,.png,.jpg,.jpeg,.webp"
                onChange={(event) => void handleFiles(event.target.files)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isUploading}
                title="Attach documents"
                aria-label="Attach documents"
                className="grid h-7 w-7 place-items-center rounded-md text-ink-2 transition-colors hover:bg-[#1a1a1d] hover:text-white disabled:opacity-40"
              >
                {isUploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Paperclip className="h-3.5 w-3.5" />}
              </button>
              <span className="hidden text-[11px] text-ink-4 sm:inline">Enter to send · Shift+Enter for a new line</span>

              {isStreaming ? (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  title="Stop generating"
                  aria-label="Stop generating"
                  className="ml-auto grid h-7 w-7 place-items-center rounded-md border border-hair text-ink-2 transition-colors hover:border-hair-strong hover:text-white"
                >
                  <Square className="h-3 w-3 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={submit}
                  disabled={!canSend}
                  title="Send"
                  aria-label="Send message"
                  className="ml-auto grid h-7 w-7 place-items-center rounded-md border border-white/25 bg-[#ededed] text-black transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-30"
                >
                  <ArrowUp className="h-3.5 w-3.5 stroke-[2.4]" />
                </button>
              )}
            </div>
          </div>
        </div>
      </aside>

      {payloadOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Close record payload"
            onClick={() => setPayloadOpen(false)}
            className="absolute inset-0 bg-black/70 backdrop-blur-[2px]"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Review and record payload"
            className="relative flex max-h-[85vh] w-full max-w-[560px] flex-col overflow-hidden rounded-card border border-hair-strong bg-panel shadow-[0_24px_80px_rgba(0,0,0,0.6)]"
          >
            <div className="flex items-center justify-between gap-2 border-b border-hair px-3 py-2">
              <span className="text-[11px] uppercase tracking-[0.06em] text-ink-4">
                Review &amp; record payload
                {draftId ? <span className="text-ink-3"> (draft #{draftId})</span> : null}
              </span>
              <button
                type="button"
                onClick={() => setPayloadOpen(false)}
                aria-label="Close"
                className="grid h-6 w-6 place-items-center rounded text-ink-3 transition-colors hover:bg-[#1a1a1d] hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex min-h-0 flex-col gap-2 overflow-y-auto p-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    const p = extractPayload();
                    if (p) {
                      setPayloadDraft(p);
                      setDraftId(null);
                      setPayloadStatus('Payload loaded from chat. Review/edit then record.');
                    } else {
                      setPayloadStatus('No JSON placement payload found in assistant messages.');
                    }
                  }}
                  className="text-[11px] text-ink-2 hover:text-white"
                >
                  Load from chat
                </button>
                <span className="text-[11px] text-ink-4">
                  {drafts.length} draft{drafts.length === 1 ? '' : 's'}
                </span>
              </div>

              {drafts.length > 0 && (
                <div className="max-h-28 overflow-auto rounded-md border border-hair bg-[#08080a]">
                  {drafts.map((d: any) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => {
                        setDraftId(Number(d.id));
                        try {
                          setPayloadDraft(JSON.stringify(JSON.parse(d.payload_json || '{}'), null, 2));
                        } catch {
                          setPayloadDraft(d.payload_json || '');
                        }
                        setPayloadStatus(`Loaded draft #${d.id} (${d.status}).`);
                      }}
                      className={`flex w-full items-center justify-between gap-2 px-2 py-1 text-left text-[11px] hover:bg-[#141416] ${
                        Number(d.id) === draftId ? 'bg-[#141416]' : ''
                      }`}
                    >
                      <span className="truncate text-ink-2">
                        #{d.id} {d.status}
                        {d.placement_id ? ` → placement #${d.placement_id}` : ''}
                      </span>
                      <span className="shrink-0 text-ink-4">
                        {String(d.created_at || '').slice(0, 16).replace('T', ' ')}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              <textarea
                value={payloadDraft}
                onChange={(e) => setPayloadDraft(e.target.value)}
                placeholder="Paste or load JSON payload (company_name, role, ...)"
                className="h-56 w-full resize-none rounded-md border border-hair bg-[#08080a] p-2 font-mono text-[11px] text-ink outline-none"
              />

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={recordPayload}
                  disabled={!payloadDraft.trim()}
                  className="rounded-md border border-white/25 bg-[#ededed] px-2.5 py-1 text-[11px] font-semibold text-black disabled:opacity-40"
                >
                  Record payload
                </button>
                {draftId && (
                  <button
                    type="button"
                    onClick={() => {
                      setDraftId(null);
                      setPayloadStatus('Draft detached. Recording will create a new entry.');
                    }}
                    className="text-[11px] text-ink-3 hover:text-white"
                  >
                    Detach draft
                  </button>
                )}
                {payloadStatus && <span className="break-words text-[11px] text-ink-2">{payloadStatus}</span>}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
