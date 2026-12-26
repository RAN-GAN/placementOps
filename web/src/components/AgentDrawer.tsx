import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Bot,
  Check,
  ChevronDown,
  Copy,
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
import { Banner, Button, Drawer, rowMotionClass, useAnimatedRows } from '../ui';

export interface AgentRequest {
  id: number;
  prompt: string;
  attachments: UploadedFile[];
  freshConversation?: boolean;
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
  { label: 'Evaluate a notice', text: 'Evaluate this placement notice against my profile and save it to my tracker.' },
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
    <div className="overflow-hidden rounded-control border border-hair bg-canvas">
      <button
        type="button"
        onClick={() => hasDetail && setExpanded((value) => !value)}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left hover:bg-card-hover transition-colors"
      >
        <Wrench className="h-3 w-3 shrink-0 text-ink-3" />
        <span className="min-w-0 truncate font-mono text-[11px] text-ink-2">{tool.name || 'tool'}</span>
        <span className="ml-auto shrink-0 font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-4">
          {tool.state || 'done'}
        </span>
        {hasDetail && (
          <ChevronDown
            className={`h-3 w-3 shrink-0 text-ink-4 transition-transform ${expanded ? 'rotate-180' : ''}`}
          />
        )}
      </button>
      {expanded && hasDetail && (
        <div className="space-y-2 border-t border-hair px-2.5 py-2">
          {tool.input && (
            <div>
              <div className="mb-1 text-[10.5px] uppercase tracking-[0.07em] text-ink-4">Input</div>
              <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-control bg-card p-2 font-mono text-[11px] text-ink-2">
                {tool.input}
              </pre>
            </div>
          )}
          {tool.output && (
            <div>
              <div className="mb-1 text-[10.5px] uppercase tracking-[0.07em] text-ink-4">Output</div>
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-control bg-card p-2 font-mono text-[11px] text-ink-2">
                {tool.output}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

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

const ActivityLine: React.FC<{ activity?: string; streaming?: boolean; tools?: ToolItem[] }> = ({
  activity,
  streaming,
  tools,
}) => {
  const [expanded, setExpanded] = useState(false);
  const toolCount = tools?.length ?? 0;

  if (streaming) {
    return (
      <div className="mb-2 flex items-center gap-2 rounded-control border border-hair bg-card px-2.5 py-1.5">
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-ink-3" />
        <span className="truncate text-[11.5px] text-ink-2">{activity || 'Thinking…'}</span>
      </div>
    );
  }

  if (toolCount === 0) return null;

  return (
    <div className="mb-2 overflow-hidden rounded-control border border-hair bg-card">
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left hover:bg-card-hover transition-colors"
      >
        <Wrench className="h-3 w-3 shrink-0 text-ink-3" />
        <span className="truncate text-[11.5px] text-ink-2">
          {toolCount} {toolCount === 1 ? 'tool' : 'tools'} used
        </span>
        <ChevronDown
          className={`ml-auto h-3 w-3 shrink-0 text-ink-4 transition-transform ${expanded ? 'rotate-180' : ''}`}
        />
      </button>
      {expanded && (
        <div className="space-y-1.5 border-t border-hair px-2.5 py-2">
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
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [conversations, setConversations] = useState<AgentConversation[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stepTextsRef = useRef<Record<number, string>>({});
  const activeConversationIdRef = useRef<string | null>(null);
  const lastRequestRef = useRef(0);
  const loadedRef = useRef(false);
  const stickToBottomRef = useRef(true);

  const loadConversation = useCallback(async (id: string) => {
    setLoadingHistory(true);
    try {
      const data = await fetchAgentConversation(id);
      setConversationId(id);
      activeConversationIdRef.current = id;
      setItems(conversationItems(data.messages));
      setHistoryOpen(false);
      stickToBottomRef.current = true;
      setShowScrollBottom(false);
      localStorage.setItem(STORAGE_KEY, id);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoadingHistory(false);
    }
  }, []);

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
      if (deletingId === id) return;
      const snapshot = conversations;
      setDeletingId(id);
      setError('');
      setConversations((previous) => previous.filter((entry) => entry.id !== id));
      try {
        await deleteAgentConversation(id);
        if (id === conversationId) {
          abortRef.current?.abort();
          localStorage.removeItem(STORAGE_KEY);
          setConversationId(null);
          activeConversationIdRef.current = null;
          setItems([]);
          setInput('');
          setPending([]);
          stepTextsRef.current = {};
        }
      } catch (err) {
        setConversations(snapshot);
        setError(errorMessage(err));
      } finally {
        setDeletingId(null);
      }
    },
    [conversationId, conversations, deletingId],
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
      const startingFresh = Boolean(request && lastRequestRef.current !== request.id && request.freshConversation);
      if (!startingFresh) {
        const stored = localStorage.getItem(STORAGE_KEY);
        if (stored) {
          void loadConversation(stored);
        } else {
          fetchAgentConversations(1)
            .then((convs) => {
              if (!cancelled && convs.length > 0) {
                void loadConversation(convs[0].id);
              }
            })
            .catch(() => {
              // First-run chat starts empty.
            });
        }
      }
    }

    return () => {
      cancelled = true;
    };
  }, [open, request, loadConversation, refreshConversations]);

  useEffect(() => {
    const container = scrollRef.current;
    if (container && stickToBottomRef.current) {
      container.scrollTop = container.scrollHeight;
    }
  }, [items, isStreaming]);

  const updateStreaming = useCallback((patch: Partial<ChatItem>) => {
    setItems((previous) =>
      previous.map((item) => (item.key === STREAM_KEY ? { ...item, ...patch } : item)),
    );
  }, []);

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
    async (prompt: string, attachments: UploadedFile[], options?: { fresh?: boolean }) => {
      const text = prompt.trim();
      const fresh = Boolean(options?.fresh);
      if (!text && attachments.length === 0) return;
      if (isStreaming && !fresh) return;

      if (fresh) {
        abortRef.current?.abort();
        localStorage.removeItem(STORAGE_KEY);
        setConversationId(null);
        activeConversationIdRef.current = null;
        setHistoryOpen(false);
      }

      const targetConversationId = fresh ? undefined : conversationId || undefined;

      setError('');
      setIsStreaming(true);
      stepTextsRef.current = {};
      stickToBottomRef.current = true;
      setShowScrollBottom(false);

      const newTurnItems: ChatItem[] = [
        {
          key: `user-${Date.now()}`,
          role: 'user',
          content: text || 'Review the attached document.',
          attachments,
        },
        { key: STREAM_KEY, role: 'assistant', content: '', streaming: true, activity: 'Thinking…' },
      ];
      setItems((previous) => (fresh ? newTurnItems : [...previous, ...newTurnItems]));
      setInput('');
      setPending([]);

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        await streamAgent(
          {
            prompt: text,
            conversation_id: targetConversationId,
            attachments,
          },
          {
            signal: controller.signal,
            onEvent: (event, data) => {
              if (abortRef.current !== controller) return;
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
        if (abortRef.current === controller) {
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
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          setIsStreaming(false);
          void refreshConversations();
        }
      }
    },
    [conversationId, finalizeStreaming, isStreaming, onPipelineRefresh, refreshConversations, updateStreaming],
  );

  useEffect(() => {
    if (!open || !request) return;
    if (lastRequestRef.current === request.id) return;
    lastRequestRef.current = request.id;
    void send(request.prompt, request.attachments, { fresh: request.freshConversation });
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
  };

  const scrollToLatest = () => {
    const container = scrollRef.current;
    if (!container) return;
    stickToBottomRef.current = true;
    setShowScrollBottom(false);
    container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
  };

  const copyMessage = (key: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1500);
  };

  const animatedConversations = useAnimatedRows(conversations, (c) => c.id, {
    isLoading: historyLoading,
  });

  const unavailable = status !== null && !status.available;
  const canSend = !isStreaming && !unavailable && (input.trim().length > 0 || pending.length > 0);

  return (
    <Drawer
      open={open}
      onClose={onClose}
      ariaLabel="Pops assistant"
      zClass="z-toast"
      initialFocusRef={textareaRef}
      panelClassName="flex h-full w-full max-w-[520px] flex-col border-l border-hair-strong bg-panel shadow-2xl"
    >
      <aside className="flex h-full w-full flex-col">
        <header className="flex h-[52px] flex-none items-center gap-2.5 border-b border-hair px-3.5">
          <div className="grid h-7 w-7 place-items-center rounded-control border border-hair-strong bg-card">
            <Bot className="h-3.5 w-3.5 text-ink" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[13px] font-semibold tracking-[-0.015em] text-ink">Pops</span>
              <span
                className={`h-1.5 w-1.5 rounded-full ${unavailable ? 'bg-bad' : 'bg-ok'}`}
                title={unavailable ? 'Pops unavailable' : 'Pops ready'}
              />
            </div>
            <div className="truncate font-mono text-[10.5px] text-ink-3">
              {conversationId ? conversationId.slice(0, 12) : 'new conversation'}
            </div>
          </div>

          <div className="ml-auto flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={() => {
                const next = !historyOpen;
                setHistoryOpen(next);
                if (next) void refreshConversations();
              }}
              title="Conversation history"
              aria-label="Conversation history"
              aria-expanded={historyOpen}
              className={historyOpen ? 'bg-elevated text-ink' : ''}
            >
              <History className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={newChat}
              title="New conversation"
              aria-label="New conversation"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
            </Button>
            <Button variant="ghost" size="sm" iconOnly onClick={onClose} aria-label="Close">
              <X className="h-4 w-4" />
            </Button>
          </div>
        </header>

        {historyOpen && (
          <div className="max-h-[45vh] flex-none overflow-y-auto border-b border-hair bg-canvas">
            <div className="flex items-center justify-between px-3.5 py-2 text-[10.5px] font-medium uppercase tracking-[0.07em] text-ink-3">
              <span>Conversation history</span>
              {historyLoading && <Loader2 className="h-3 w-3 animate-spin" />}
            </div>
            {!historyLoading && conversations.length === 0 && (
              <div className="px-3.5 pb-3 text-[12px] text-ink-3">
                No saved conversations yet. Your next turn starts one.
              </div>
            )}
            {animatedConversations.map(({ item: conversation, motion }) => {
              const active = conversation.id === conversationId;
              return (
                <div
                  key={conversation.id}
                  className={`group flex items-center gap-1 border-t border-hair px-2.5 ${rowMotionClass(motion)} ${
                    active ? 'bg-card' : 'hover:bg-panel'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => openConversation(conversation.id)}
                    className="min-w-0 flex-1 py-2 pl-1 pr-2 text-left"
                  >
                    <div className={`truncate text-[12px] ${active ? 'text-ink font-medium' : 'text-ink-2'}`}>
                      {conversation.title || 'Untitled conversation'}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[10.5px] text-ink-3">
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
                          <span className="text-ink-2">current</span>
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
                    className="btn-interactive grid h-7 w-7 shrink-0 place-items-center rounded-control text-ink-4 opacity-60 hover:bg-bad-bg hover:text-bad hover:opacity-100 disabled:opacity-40"
                  >
                    {deletingId === conversation.id ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {unavailable && (
          <div className="flex-none border-b border-bad-line bg-bad-bg px-3.5 py-2.5">
            <Banner tone="error" icon={<AlertCircle className="h-3.5 w-3.5" />} className="border-0 bg-transparent p-0">
              <div>
                <div>{status?.error || 'Pops (agy CLI) was not found on this machine.'}</div>
                <div className="mt-1 font-mono text-[11px] text-ink-2">
                  Verify in terminal: <code>which agy &amp;&amp; agy --version</code>
                </div>
              </div>
            </Banner>
          </div>
        )}

        <div className="relative flex-1 min-h-0 flex flex-col">
          <div
            ref={scrollRef}
            onScroll={() => {
              const container = scrollRef.current;
              if (!container) return;
              const atBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 64;
              stickToBottomRef.current = atBottom;
              setShowScrollBottom(!atBottom);
            }}
            className="flex-1 min-h-0 overflow-y-auto px-4 py-4"
          >
            {loadingHistory && items.length === 0 && (
              <div className="flex items-center justify-center gap-2 py-12 text-[12px] text-ink-3">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Loading conversation…
              </div>
            )}

            {!loadingHistory && items.length === 0 && (
              <div className="flex h-full flex-col items-center justify-center px-4 text-center">
                <div className="mb-3.5 grid h-10 w-10 place-items-center rounded-card border border-hair-strong bg-card">
                  <Sparkles className="h-4 w-4 text-ink" />
                </div>
                <h3 className="text-[14px] font-semibold tracking-[-0.015em] text-ink">Placement copilot</h3>
                <p className="mt-1.5 max-w-[320px] text-[12px] leading-relaxed text-ink-3">
                  Paste a notice, drop a document, or ask about your pipeline. Pops reads your profile,
                  evaluates eligibility, and updates your tracker automatically.
                </p>
                <div className="mt-5 flex flex-wrap justify-center gap-1.5">
                  {PROMPTS.map((prompt) => (
                    <button
                      key={prompt.label}
                      type="button"
                      onClick={() => setInput(prompt.text)}
                      className="rounded-control border border-hair bg-card px-2.5 py-1.5 text-[11.5px] text-ink-2 transition-colors hover:border-hair-strong hover:bg-card-hover hover:text-ink"
                    >
                      {prompt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {items.length > 0 && (
              <div className="space-y-4">
                {items.map((item) => {
                  if (item.role === 'user') {
                    return (
                      <div key={item.key} className="flex justify-end">
                        <div className="max-w-[88%] rounded-card border border-hair-strong bg-elevated px-3.5 py-2.5">
                          <p className="whitespace-pre-wrap break-words text-[12.5px] leading-[1.55] text-ink">
                            {item.content}
                          </p>
                          {item.attachments && item.attachments.length > 0 && (
                            <div className="mt-2">
                              <AttachmentPills files={item.attachments} compact />
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  }

                  if (item.role === 'system') {
                    return (
                      <Banner key={item.key} tone="error" icon={<AlertCircle className="h-3.5 w-3.5" />}>
                        <span className="whitespace-pre-wrap break-words">{item.content}</span>
                      </Banner>
                    );
                  }

                  if (item.role === 'tool') {
                    return <ActivityLine key={item.key} tools={item.tools} />;
                  }

                  return (
                    <div key={item.key} className="group max-w-full">
                      <div className="mb-1.5 flex items-center gap-1.5">
                        <Bot className="h-3.5 w-3.5 text-ink-3" />
                        <span className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink-3">
                          Pops
                        </span>
                        {item.streaming && <Loader2 className="h-3 w-3 animate-spin text-ink-3" />}
                        {!item.streaming && item.content && (
                          <button
                            type="button"
                            onClick={() => copyMessage(item.key, item.content)}
                            title="Copy response"
                            aria-label="Copy response"
                            className="btn-interactive ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] text-ink-4 opacity-0 group-hover:opacity-100 hover:bg-card-hover hover:text-ink"
                          >
                            {copiedKey === item.key ? (
                              <><Check className="h-3 w-3 text-ok" /> Copied</>
                            ) : (
                              <><Copy className="h-3 w-3" /> Copy</>
                            )}
                          </button>
                        )}
                      </div>
                      {((item.streaming && item.activity) || (!item.streaming && item.tools && item.tools.length > 0)) && (
                        <ActivityLine activity={item.activity} streaming={item.streaming} tools={item.tools} />
                      )}
                      {item.content && (
                        <div className="rounded-card border border-hair bg-panel px-4 py-3.5">
                          <Markdown content={item.content} className="max-w-[70ch]" />
                          {item.streaming && (
                            <span className="ml-1 inline-block h-3.5 w-1.5 animate-pulse bg-ink-2 align-middle" />
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {showScrollBottom && (
            <button
              type="button"
              onClick={scrollToLatest}
              className="absolute bottom-3 left-1/2 -translate-x-1/2 inline-flex items-center gap-1.5 h-7 px-3 rounded-full border border-hair-strong bg-overlay text-[11px] font-medium text-ink shadow-lg hover:bg-elevated transition-colors"
            >
              <ArrowDown className="h-3 w-3" />
              Jump to latest
            </button>
          )}
        </div>

        {error && (
          <div className="mx-3.5 mb-2">
            <Banner
              tone="error"
              icon={<AlertCircle className="h-3.5 w-3.5" />}
              action={
                <Button variant="ghost" size="xs" onClick={() => setError('')} aria-label="Dismiss error">
                  <X className="h-3 w-3" />
                </Button>
              }
            >
              <span className="whitespace-pre-wrap break-words">{error}</span>
            </Banner>
          </div>
        )}

        <div className="flex-none border-t border-hair bg-panel p-3.5">
          <AttachmentPills
            files={pending}
            uploading={isUploading}
            onRemove={(path) => setPending((previous) => previous.filter((file) => file.path !== path))}
          />

          <div className="rounded-card border border-hair bg-canvas focus-within:border-hair-strong transition-colors">
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  submit();
                }
              }}
              rows={2}
              placeholder="Ask Pops about a drive, paste a notice, or attach a document…"
              className="max-h-36 min-h-[54px] w-full resize-none bg-transparent px-3 py-2.5 text-[12.5px] leading-relaxed text-ink outline-none placeholder:text-ink-4"
            />
            <div className="flex items-center gap-1.5 border-t border-hair px-2 py-1.5">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf,.doc,.docx,.txt,.md,.csv,.xlsx,.png,.jpg,.jpeg,.webp"
                onChange={(event) => void handleFiles(event.target.files)}
                className="hidden"
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                iconOnly
                onClick={() => fileInputRef.current?.click()}
                disabled={isUploading}
                title="Attach documents"
                aria-label="Attach documents"
              >
                {isUploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Paperclip className="h-3.5 w-3.5" />}
              </Button>
              <span className="hidden text-[11px] text-ink-4 sm:inline">
                Enter to send · Shift+Enter for new line
              </span>

              {isStreaming ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  iconOnly
                  onClick={() => abortRef.current?.abort()}
                  title="Stop generating"
                  aria-label="Stop generating"
                  className="ml-auto"
                >
                  <Square className="h-3 w-3 fill-current" />
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  iconOnly
                  onClick={submit}
                  disabled={!canSend}
                  title="Send"
                  aria-label="Send message"
                  className="ml-auto"
                >
                  <ArrowUp className="h-3.5 w-3.5 stroke-[2.4]" />
                </Button>
              )}
            </div>
          </div>
        </div>
      </aside>
    </Drawer>
  );
};
