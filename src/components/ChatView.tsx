import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import {
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Copy,
  Check,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Menu,
  Paperclip,
  Pencil,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ChatAttachmentPayload,
  ChatMessage,
  Citation,
  GenerationSettings,
  ModelInfo,
  ToolExecution,
  ToolMeta,
} from '../types';
import { detectUnexpectedScriptInMath } from '../../server/inference/integrity';
import { formatBytes, formatLatency, formatNumber, isSafeHref } from '../utils/format';
import { filterSlashCommands, type SlashCommand } from '../utils/quickCommands';
import { summarizeTurnToolVerification } from '../utils/toolVerification';
import { MessageRenderer } from './MessageRenderer';
import { ToolCallCard } from './ToolCallCard';

interface StreamingState {
  requestId: string;
  content: string;
  thought: string;
  modelId: string;
  provider: string;
  routingMode: string;
  routingReason: string;
  nativeStreaming: boolean;
  tools: ToolExecution[];
  pendingToolName: string | null;
  pendingToolArgs: Record<string, unknown> | null;
  citations: Citation[];
  memoryCount: number;
  truncatedMessageCount: number;
  ragSources: Array<{ documentTitle: string; chunkIndex: number; score: number; method: string }>;
}

interface ChatViewProps {
  conversationId: string | null;
  conversationTitle: string;
  messages: ChatMessage[];
  models: ModelInfo[];
  tools: ToolMeta[];
  settings: GenerationSettings;
  onUpdateSettings: (patch: Partial<GenerationSettings>) => void;
  streaming: StreamingState | null;
  errorBanner: string | null;
  onDismissError: () => void;
  onSend: (prompt: string, attachments: ChatAttachmentPayload[]) => void;
  onStop: () => void;
  onRegenerate: (assistantMsgId: string) => void;
  onEditUserMessage: (msgId: string, newContent: string) => void;
  onDeleteMessage: (msgId: string) => void;
  onOpenMobileSidebar: () => void;
  onOpenSettings: () => void;
  onExport: (format: 'markdown' | 'json') => void;
}

const STARTER_PROMPTS = [
  {
    label: 'Live research lookup',
    prompt: 'Look up recent research papers on solid-state batteries using public_research and summarize key findings with source links.',
  },
  {
    label: 'Interactive code preview',
    prompt: 'Build a clean single-file HTML/CSS/JS Pomodoro timer card that I can preview live right here.',
  },
  {
    label: 'Verified math calculation',
    prompt: 'Use the calculator tool to compute 2^100 mod 1000000007 and convert 42.195 km to miles.',
  },
  {
    label: 'Python compute verification',
    prompt: 'Use python_compute to find all prime numbers between 100 and 150 and verify their sum.',
  },
];

export function ChatView({
  conversationId,
  conversationTitle,
  messages,
  models,
  tools,
  settings,
  onUpdateSettings,
  streaming,
  errorBanner,
  onDismissError,
  onSend,
  onStop,
  onRegenerate,
  onEditUserMessage,
  onDeleteMessage,
  onOpenMobileSidebar,
  onOpenSettings,
  onExport,
}: ChatViewProps) {
  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachmentPayload[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [expandedThoughts, setExpandedThoughts] = useState<Record<string, boolean>>({});
  const [showControls, setShowControls] = useState(false);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [slashActiveIdx, setSlashActiveIdx] = useState(0);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  const slashMatches = slashDismissed ? [] : filterSlashCommands(draft);
  const boundedSlashIdx = slashMatches.length > 0 ? Math.min(slashActiveIdx, slashMatches.length - 1) : 0;

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: streaming ? 'auto' : 'smooth' });
  }, [messages.length, streaming?.content, streaming?.tools.length]);

  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(220, Math.max(56, el.scrollHeight))}px`;
  }, [draft]);

  const tokenStats = (() => {
    if (messages.length === 0) return null;
    let totalIn = 0;
    let totalOut = 0;
    let totalAll = 0;
    let anyEst = false;
    let lastContext = 0;
    for (const m of messages) {
      if (m.role === 'assistant' && m.usage) {
        if (m.usage.inputTokens) {
          totalIn += m.usage.inputTokens;
          lastContext = m.usage.inputTokens;
        }
        if (m.usage.outputTokens) totalOut += m.usage.outputTokens;
        if (m.usage.totalTokens) totalAll += m.usage.totalTokens;
        if (m.usage.estimated) anyEst = true;
      }
    }
    if (totalAll === 0) {
      const approxChars = messages.reduce((acc, m) => acc + m.content.length, 0);
      if (approxChars === 0) return null;
      return {
        label: `~${formatNumber(Math.ceil(approxChars / 4))} tok`,
        tooltip: `${messages.length} messages · Estimated from message text (~4 chars/token)`,
      };
    }
    return {
      label: `${anyEst ? '~' : ''}${formatNumber(totalAll)} tok`,
      tooltip: `${messages.length} messages · Last prompt context: ${formatNumber(lastContext)} tok · Cumulative input: ${formatNumber(totalIn)} · output: ${formatNumber(totalOut)}${anyEst ? ' (includes estimates)' : ''}`,
    };
  })();

  const selectedModel = models.find((m) => m.id === settings.modelId);
  const availableModels = models.filter((m) => m.available);

  const applySlashCommand = (item: SlashCommand) => {
    setDraft(item.template);
    setSlashDismissed(true);
    setSlashActiveIdx(0);
    requestAnimationFrame(() => {
      const el = composerRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(item.template.length, item.template.length);
    });
  };

  const handleSubmit = () => {
    const trimmed = draft.trim();
    if ((!trimmed && attachments.length === 0) || streaming) return;
    onSend(trimmed || 'Please analyze the attached file(s).', attachments);
    setDraft('');
    setAttachments([]);
    setSlashDismissed(false);
    setSlashActiveIdx(0);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (slashMatches.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSlashActiveIdx((prev) => (prev + 1) % slashMatches.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSlashActiveIdx((prev) => (prev - 1 + slashMatches.length) % slashMatches.length);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setSlashDismissed(true);
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault();
        applySlashCommand(slashMatches[boundedSlashIdx]);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const handleFilePick = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).slice(0, 4);
    const added: ChatAttachmentPayload[] = [];
    for (const f of files) {
      if (f.size > 3_000_000) continue;
      if (f.type.startsWith('image/')) {
        const b64 = await readFileBase64(f);
        added.push({ name: f.name, mimeType: f.type, data: b64, kind: 'image', sizeBytes: f.size });
      } else if (f.type === 'application/pdf') {
        const b64 = await readFileBase64(f);
        added.push({ name: f.name, mimeType: f.type, data: b64, kind: 'document', sizeBytes: f.size });
      } else {
        const txt = await f.text();
        added.push({
          name: f.name,
          mimeType: f.type || 'text/plain',
          data: txt.slice(0, 80_000),
          kind: 'text',
          sizeBytes: f.size,
        });
      }
    }
    setAttachments((prev) => [...prev, ...added].slice(0, 4));
    e.target.value = '';
  };

  const copyMessage = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  const toggleTool = (toolId: string) => {
    const has = settings.enabledTools.includes(toolId);
    const next = has ? settings.enabledTools.filter((t) => t !== toolId) : [...settings.enabledTools, toolId];
    onUpdateSettings({ enabledTools: next });
  };

  return (
    <div className="h-full flex flex-col bg-[#F8F9FB] dark:bg-[#0B0E14]">
      {/* Top workspace header */}
      <header className="shrink-0 h-14 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800/90 bg-white/90 dark:bg-[#111620]/90 backdrop-blur-xs flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onOpenMobileSidebar}
            aria-label="Open navigation menu"
            className="lg:hidden p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <Menu className="w-5 h-5" />
          </button>
          <h1 className="font-display text-sm font-semibold text-slate-900 dark:text-white truncate">
            {conversationTitle}
          </h1>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {tokenStats && (
            <span
              title={tokenStats.tooltip}
              className="hidden md:inline-flex items-center px-2 py-1 rounded-md bg-slate-100/90 dark:bg-slate-800/70 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap"
            >
              {tokenStats.label}
            </span>
          )}
          <label htmlFor="model-selector" className="sr-only">
            Select language model
          </label>
          <select
            id="model-selector"
            value={settings.modelId}
            onChange={(e) => onUpdateSettings({ modelId: e.target.value })}
            className="max-w-[180px] sm:max-w-[220px] px-2.5 py-1.5 text-xs font-medium bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700/20"
          >
            <option value="auto">
              Auto routing ({availableModels.length > 0 ? 'best free model' : 'none available'})
            </option>
            {models.map((m) => (
              <option key={m.id} value={m.id} disabled={!m.available}>
                {m.displayName} {!m.available ? '(unavailable)' : ''}
              </option>
            ))}
          </select>

          {conversationId && messages.length > 0 && (
            <button
              type="button"
              onClick={() => onExport('markdown')}
              aria-label="Export conversation as Markdown"
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Open generation settings"
            className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Error banner */}
      {errorBanner && (
        <div
          role="alert"
          className="mx-4 sm:mx-6 mt-3 px-4 py-2.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-xs text-red-800 dark:text-red-300 flex items-center justify-between gap-3"
        >
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={onDismissError}
            aria-label="Dismiss error"
            className="text-red-600 dark:text-red-400 hover:opacity-75 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Messages area */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6">
        <div className="max-w-[780px] mx-auto space-y-6">
          {messages.length === 0 && !streaming ? (
            <div className="py-12 sm:py-20 space-y-8">
              <div className="space-y-2.5">
                <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-balance text-slate-950 dark:text-white">
                  What are we solving today?
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400 max-w-lg">
                  Look up live facts, papers, weather, currency rates, and packages, preview HTML/CSS/JS code live, run verified math and Python, or search your uploaded documents.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {STARTER_PROMPTS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => onSend(item.prompt, [])}
                    className="p-4 text-left rounded-xl bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 transition-colors space-y-1.5"
                  >
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">{item.label}</div>
                    <div className="text-xs leading-relaxed text-slate-500 dark:text-slate-400 line-clamp-2">
                      {item.prompt}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg, msgIdx) => {
              if (msg.role === 'user') {
                const isEditing = editingMsgId === msg.id;
                return (
                  <div key={msg.id} className="group flex flex-col items-end gap-1.5">
                    {isEditing ? (
                      <div className="w-full max-w-[640px] bg-white dark:bg-[#111620] border border-blue-600 rounded-xl p-3 space-y-2">
                        <textarea
                          value={editDraft}
                          onChange={(e) => setEditDraft(e.target.value)}
                          rows={3}
                          aria-label="Edit message content"
                          className="w-full text-sm bg-transparent focus:outline-none resize-none text-slate-900 dark:text-slate-100"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingMsgId(null)}
                            className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (editDraft.trim()) onEditUserMessage(msg.id, editDraft.trim());
                              setEditingMsgId(null);
                            }}
                            className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#1E40AF] text-white hover:bg-[#1D3A9E]"
                          >
                            Save & re-run
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="max-w-[85%] rounded-2xl px-4 py-3 bg-[#1E40AF] text-white dark:bg-blue-700 text-[15px] leading-relaxed whitespace-pre-wrap break-words">
                        {msg.content}
                        {msg.attachments && msg.attachments.length > 0 && (
                          <div className="mt-2 pt-2 border-t border-white/20 flex flex-wrap gap-2 text-xs text-blue-100">
                            {msg.attachments.map((att, idx) => (
                              <span key={`${att.name}-${idx}`} className="inline-flex items-center gap-1">
                                <FileText className="w-3 h-3" />
                                <span>{att.name}</span>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingMsgId(msg.id);
                          setEditDraft(msg.content);
                        }}
                        aria-label="Edit message"
                        className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteMessage(msg.id)}
                        aria-label="Delete message"
                        className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              }

              // Assistant message (default reasoning summary to expanded so full thinking is visible)
              const thoughtOpen = expandedThoughts[msg.id] !== false;
              const prevUserPrompt = (() => {
                for (let i = msgIdx - 1; i >= 0; i--) {
                  if (messages[i].role === 'user') return messages[i].content;
                }
                return '';
              })();
              const scriptWarnings =
                msg.content && prevUserPrompt ? detectUnexpectedScriptInMath(msg.content, prevUserPrompt) : [];
              const toolSummary =
                msg.toolExecutions && msg.toolExecutions.length > 0
                  ? summarizeTurnToolVerification(msg.toolExecutions)
                  : null;
              return (
                <article key={msg.id} className="group space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">Project Ω</span>
                    {msg.modelId && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-[11px]">{msg.modelId}</span>
                      </>
                    )}
                    {msg.latencyMs !== null && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-[11px]">{formatLatency(msg.latencyMs)}</span>
                      </>
                    )}
                    {msg.usage?.totalTokens && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-[11px]">
                          {formatNumber(msg.usage.totalTokens)} tok{msg.usage.estimated ? ' (est.)' : ''}
                        </span>
                      </>
                    )}
                    {msg.status === 'cancelled' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-amber-700 dark:text-amber-400 font-medium">Cancelled</span>
                      </>
                    )}
                    {msg.status === 'error' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-red-700 dark:text-red-400 font-medium">Error</span>
                      </>
                    )}
                  </div>

                  {msg.thoughtSummary && (
                    <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-slate-50/70 dark:bg-slate-900/40 overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setExpandedThoughts((p) => ({ ...p, [msg.id]: !thoughtOpen }))}
                        aria-expanded={thoughtOpen}
                        className="w-full px-3.5 py-2 flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-800/40"
                      >
                        <span>Thinking summary</span>
                        {thoughtOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                      </button>
                      {thoughtOpen && (
                        <div className="px-3.5 py-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 space-y-2">
                          <MessageRenderer content={msg.thoughtSummary} />
                          <p className="text-[11px] text-slate-400 dark:text-slate-500 pt-1 border-t border-slate-200/70 dark:border-slate-800/70">
                            Provider-returned prose reasoning summary (raw hidden thinking tokens are not exposed). Actual verified tool executions are listed separately below.
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  {msg.toolExecutions && msg.toolExecutions.length > 0 && (
                    <div className="space-y-1.5">
                      {toolSummary && (
                        <div
                          className={`text-[11px] font-medium px-1 ${
                            toolSummary.failed > 0
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {toolSummary.summaryLine}
                        </div>
                      )}
                      {msg.toolExecutions.map((exec) => (
                        <ToolCallCard key={exec.id} execution={exec} />
                      ))}
                    </div>
                  )}

                  <div className="bg-white dark:bg-[#111620] border border-slate-200/80 dark:border-slate-800/90 rounded-xl px-5 py-4">
                    {msg.content ? (
                      <MessageRenderer content={msg.content} />
                    ) : msg.errorMessage ? (
                      <p className="text-sm text-red-700 dark:text-red-400">{msg.errorMessage}</p>
                    ) : (
                      <p className="text-sm text-slate-400">No text output returned.</p>
                    )}

                    {scriptWarnings.length > 0 && (
                      <div className="mt-3 pt-2.5 border-t border-amber-200 dark:border-amber-900/50 text-xs text-amber-800 dark:text-amber-300">
                        Notation integrity check: unexpected {scriptWarnings[0].script} token detected inside a math expression ({scriptWarnings.map((w) => `“${w.token}”`).join(', ')}). Please double-check the formula above.
                      </div>
                    )}

                    {msg.status === 'error' && msg.content && msg.errorMessage && (
                      <div className="mt-3 pt-2.5 border-t border-red-200 dark:border-red-900/50 text-xs text-red-700 dark:text-red-400">
                        Stream ended with error: {msg.errorMessage}
                      </div>
                    )}
                  </div>

                  {msg.citations && msg.citations.length > 0 && (
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400 pt-0.5">
                      <span className="font-medium text-slate-600 dark:text-slate-300">Sources:</span>
                      {msg.citations.map((c, idx) =>
                        c.sourceType === 'web' && isSafeHref(c.url) ? (
                          <a
                            key={`${c.url}-${idx}`}
                            href={c.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:underline truncate max-w-[260px]"
                          >
                            <Globe className="w-3 h-3 shrink-0" />
                            <span className="truncate">{c.title || c.url}</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                        ) : (
                          <span key={`${c.url}-${idx}`} className="inline-flex items-center gap-1 truncate max-w-[260px]">
                            <FileText className="w-3 h-3 shrink-0" />
                            <span className="truncate">{c.title || c.url}</span>
                          </span>
                        )
                      )}
                    </div>
                  )}

                  <div className="flex items-center gap-3 pt-0.5 opacity-80 group-hover:opacity-100 transition-opacity">
                    <button
                      type="button"
                      onClick={() => copyMessage(msg.id, msg.content)}
                      aria-label="Copy response"
                      className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                    >
                      {copiedId === msg.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onRegenerate(msg.id)}
                      disabled={Boolean(streaming)}
                      aria-label="Regenerate response"
                      className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 disabled:opacity-40"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Regenerate</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteMessage(msg.id)}
                      aria-label="Delete response"
                      className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-red-600 dark:hover:text-red-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  </div>
                </article>
              );
            })
          )}

          {/* Live streaming response */}
          {streaming && (
            <article className="space-y-2.5" aria-live="polite">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-semibold text-slate-800 dark:text-slate-200">Project Ω</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-[11px]">{streaming.modelId || 'routing…'}</span>
                <span aria-hidden="true">·</span>
                <span>{streaming.nativeStreaming ? 'Streaming live' : 'Generating'}</span>
              </div>

              {/* Live thinking & execution trace (always visible while answering) */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-slate-50/70 dark:bg-slate-900/40 px-3.5 py-3 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    Live thinking &amp; execution trace
                  </span>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {streaming.routingMode}
                    {streaming.provider ? ` · ${streaming.provider}` : ''}
                  </span>
                </div>

                {streaming.routingReason && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {streaming.routingReason}
                    {streaming.memoryCount > 0 ? ` · ${streaming.memoryCount} memor${streaming.memoryCount === 1 ? 'y' : 'ies'} loaded` : ''}
                    {streaming.truncatedMessageCount > 0 ? ` · ${streaming.truncatedMessageCount} older message(s) trimmed` : ''}
                  </p>
                )}

                {streaming.ragSources.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      Retrieved knowledge chunks ({streaming.ragSources.length})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {streaming.ragSources.map((src, idx) => (
                        <span
                          key={`${src.documentTitle}-${src.chunkIndex}-${idx}`}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300"
                        >
                          <FileText className="w-3 h-3 text-slate-400 shrink-0" />
                          <span className="truncate max-w-[200px]">{src.documentTitle}</span>
                          <span className="font-mono text-[10px] text-slate-400">
                            #{src.chunkIndex + 1} · {src.score.toFixed(2)}
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {streaming.thought ? (
                  <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800/80 text-slate-700 dark:text-slate-300">
                    <MessageRenderer content={streaming.thought} />
                  </div>
                ) : (
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 italic">
                    {streaming.content
                      ? 'The model did not emit a separate thought summary for this turn.'
                      : 'Waiting for model reasoning summary or first token…'}
                  </div>
                )}
              </div>

              {streaming.tools.length > 0 && (
                <div className="space-y-1.5">
                  {streaming.tools.map((t) => (
                    <ToolCallCard key={t.id} execution={t} defaultOpen />
                  ))}
                </div>
              )}

              {streaming.pendingToolName && (
                <div className="text-xs text-slate-600 dark:text-slate-400 px-3.5 py-2.5 border border-slate-200 dark:border-slate-800 rounded-lg bg-slate-50 dark:bg-slate-900/50 space-y-1.5">
                  <div>
                    Executing tool <span className="font-mono font-medium text-slate-800 dark:text-slate-200">{streaming.pendingToolName}</span>…
                  </div>
                  {streaming.pendingToolArgs && Object.keys(streaming.pendingToolArgs).length > 0 && (
                    <pre className="font-mono text-[11px] bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md p-2 overflow-x-auto text-slate-700 dark:text-slate-300">
                      {JSON.stringify(streaming.pendingToolArgs, null, 2)}
                    </pre>
                  )}
                </div>
              )}

              <div className="bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl px-5 py-4">
                {streaming.content ? (
                  <MessageRenderer content={streaming.content} />
                ) : (
                  <span className="text-sm text-slate-500 dark:text-slate-400">Waiting for answer text…</span>
                )}
              </div>
            </article>
          )}

          <div ref={scrollEndRef} />
        </div>
      </div>

      {/* Composer */}
      <div className="shrink-0 px-4 sm:px-6 pb-4 pt-2 border-t border-slate-200/80 dark:border-slate-800/80 bg-[#F8F9FB] dark:bg-[#0B0E14]">
        <div className="max-w-[780px] mx-auto space-y-2">
          {showControls && (
            <div className="p-3 rounded-xl bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
              <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={settings.enableMemory}
                  onChange={(e) => onUpdateSettings({ enableMemory: e.target.checked })}
                  className="rounded border-slate-300"
                />
                <span>Memory</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={settings.enableRag}
                  onChange={(e) => onUpdateSettings({ enableRag: e.target.checked })}
                  className="rounded border-slate-300"
                />
                <span>Document RAG</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={settings.enableSearchGrounding}
                  onChange={(e) => onUpdateSettings({ enableSearchGrounding: e.target.checked })}
                  className="rounded border-slate-300"
                />
                <span>Web grounding</span>
              </label>

              <div className="w-full h-px bg-slate-100 dark:bg-slate-800" />
              <span className="text-slate-500 dark:text-slate-400">Tools:</span>
              {tools.map((t) => (
                <label key={t.id} className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={settings.enabledTools.includes(t.id)}
                    onChange={() => toggleTool(t.id)}
                    className="rounded border-slate-300"
                  />
                  <span className="font-mono text-[11px]">{t.name}</span>
                </label>
              ))}
            </div>
          )}

          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {attachments.map((att, idx) => (
                <div
                  key={`${att.name}-${idx}`}
                  className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-200"
                >
                  <FileText className="w-3.5 h-3.5 text-slate-400" />
                  <span className="max-w-[160px] truncate">{att.name}</span>
                  <span className="text-slate-400 tabular-nums">{formatBytes(att.sizeBytes)}</span>
                  <button
                    type="button"
                    onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label={`Remove attachment ${att.name}`}
                    className="text-slate-400 hover:text-red-600"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="relative bg-white dark:bg-[#111620] border border-slate-300/90 dark:border-slate-700 rounded-xl focus-within:ring-2 focus-within:ring-blue-700/20 focus-within:border-blue-700 dark:focus-within:border-blue-400 transition-shadow">
            {slashMatches.length > 0 && (
              <div
                role="listbox"
                aria-label="Quick commands"
                className="absolute left-0 right-0 bottom-full mb-2 max-h-[340px] overflow-y-auto rounded-xl bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-700 shadow-lg py-1.5 z-20"
              >
                {slashMatches.map((item, idx) => {
                  const active = idx === boundedSlashIdx;
                  return (
                    <button
                      key={item.command}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        applySlashCommand(item);
                      }}
                      onMouseEnter={() => setSlashActiveIdx(idx)}
                      className={`w-full px-3.5 py-2 flex items-center justify-between gap-3 text-left text-xs transition-colors ${
                        active
                          ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-900 dark:text-blue-200'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="font-mono font-semibold text-blue-700 dark:text-blue-400 shrink-0">
                          {item.command}
                        </span>
                        <span className="font-medium text-slate-900 dark:text-white shrink-0">{item.label}</span>
                      </div>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {item.description}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            <label htmlFor="chat-composer" className="sr-only">
              Message Project Ω
            </label>
            <textarea
              ref={composerRef}
              id="chat-composer"
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                setSlashDismissed(false);
                setSlashActiveIdx(0);
              }}
              onKeyDown={handleKeyDown}
              rows={2}
              placeholder="Ask anything, type / for quick commands, or paste code or data…"
              className="w-full px-4 pt-3 pb-2 text-[15px] bg-transparent resize-none overflow-y-auto focus:outline-none text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
            />
            <div className="px-3 pb-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".txt,.md,.csv,.json,.html,.js,.ts,.py,.sql,image/*,application/pdf"
                  onChange={handleFilePick}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  aria-label="Attach file"
                  className="inline-flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Attach</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowControls((v) => !v)}
                  aria-expanded={showControls}
                  className={`inline-flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    showControls
                      ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span>Tools & context</span>
                </button>
                {selectedModel?.capabilities.supportedThinkingLevels.length ? (
                  <select
                    aria-label="Reasoning level"
                    value={settings.thinkingLevel}
                    onChange={(e) => onUpdateSettings({ thinkingLevel: e.target.value as GenerationSettings['thinkingLevel'] })}
                    className="px-2 py-1 text-xs rounded-lg bg-transparent text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 focus:outline-none"
                  >
                    {selectedModel.capabilities.supportedThinkingLevels.map((lvl) => (
                      <option key={lvl} value={lvl}>
                        Reasoning: {lvl}
                      </option>
                    ))}
                  </select>
                ) : null}
              </div>

              {streaming ? (
                <button
                  type="button"
                  onClick={onStop}
                  aria-label="Stop generation"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 transition-opacity"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSubmit}
                  disabled={!draft.trim() && attachments.length === 0}
                  aria-label="Send message"
                  className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[#1E40AF] hover:bg-[#1D3A9E] dark:bg-blue-600 dark:hover:bg-blue-500 text-white disabled:opacity-35 transition-colors"
                >
                  <ArrowUp className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
          <p className="text-[11px] text-center text-slate-500 dark:text-slate-400">
            Verify important calculations and code via the built-in tools. Enter sends, Shift+Enter inserts a newline.
          </p>
        </div>
      </div>
    </div>
  );
}

function readFileBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const str = String(reader.result || '');
      const comma = str.indexOf(',');
      resolve(comma >= 0 ? str.slice(comma + 1) : str);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
