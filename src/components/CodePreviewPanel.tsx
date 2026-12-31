import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  Monitor,
  Play,
  RotateCw,
  Smartphone,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import {
  buildSandboxSrcDoc,
  downloadCodeSnippet,
  getPreviewModeLabel,
  isValidPreviewMessage,
  makePreviewToken,
  type PreviewConsoleEntry,
  type PreviewMode,
} from '../utils/codePreview';

interface CodePreviewFrameProps {
  code: string;
  mode: PreviewMode;
  language: string;
  heightClass?: string;
  fillHeight?: boolean;
  showToolbar?: boolean;
}

export function CodePreviewFrame({
  code,
  mode,
  heightClass = 'h-[380px]',
  fillHeight = false,
  showToolbar = true,
}: CodePreviewFrameProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [runKey, setRunKey] = useState(0);
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [consoleOpen, setConsoleOpen] = useState(mode === 'javascript');
  const [logs, setLogs] = useState<PreviewConsoleEntry[]>([]);

  const token = useMemo(() => makePreviewToken(), [runKey, mode]);
  const srcDoc = useMemo(
    () => buildSandboxSrcDoc({ mode, code, token }),
    [mode, code, token]
  );

  useEffect(() => {
    setLogs([]);
  }, [srcDoc, runKey]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      const parsed = isValidPreviewMessage(event.data, token);
      if (!parsed) return;
      if (parsed.type === 'clear') {
        setLogs([]);
        return;
      }
      setLogs((prev) => [
        ...prev.slice(-99),
        {
          id: `${Date.now()}_${prev.length}`,
          level: parsed.level,
          text: parsed.text,
          timestamp: Date.now(),
        },
      ]);
      if (parsed.level === 'error') {
        setConsoleOpen(true);
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [token]);

  const errorCount = logs.filter((l) => l.level === 'error').length;

  return (
    <div className={`flex flex-col w-full bg-slate-100 dark:bg-slate-950 ${fillHeight ? 'flex-1 min-h-0 h-full' : ''}`}>
      {showToolbar && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-slate-900 border-b border-slate-800 text-[11px] text-slate-300">
          <div className="flex items-center gap-2">
            <span className="font-medium text-slate-200">{getPreviewModeLabel(mode)}</span>
            <span className="text-slate-500">·</span>
            <span className="text-slate-400">Isolated sandbox</span>
          </div>
          <div className="flex items-center gap-1.5">
            {mode === 'html' && (
              <div className="inline-flex items-center rounded border border-slate-700 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setViewport('desktop')}
                  aria-label="Desktop preview width"
                  title="Desktop width"
                  className={`p-1 transition-colors ${
                    viewport === 'desktop' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Monitor className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewport('mobile')}
                  aria-label="Mobile preview width"
                  title="Mobile width (390px)"
                  className={`p-1 transition-colors ${
                    viewport === 'mobile' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => setConsoleOpen((o) => !o)}
              aria-expanded={consoleOpen}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded border transition-colors ${
                consoleOpen
                  ? 'border-slate-600 bg-slate-800 text-white'
                  : 'border-transparent text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>Console</span>
              {logs.length > 0 && (
                <span className={errorCount > 0 ? 'text-red-400 font-semibold' : 'text-sky-400'}>
                  ({logs.length})
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setRunKey((k) => k + 1)}
              aria-label="Reload preview"
              title="Reload preview"
              className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-slate-800 text-slate-300 hover:text-white transition-colors"
            >
              <RotateCw className="w-3.5 h-3.5" />
              <span>Run</span>
            </button>
          </div>
        </div>
      )}

      <div
        className={`w-full flex justify-center overflow-auto ${fillHeight ? 'flex-1 min-h-0' : ''} ${
          viewport === 'mobile' && mode === 'html' ? 'p-3 bg-slate-200/80 dark:bg-slate-900/90' : ''
        }`}
      >
        <iframe
          key={`${runKey}_${token}`}
          ref={iframeRef}
          title={getPreviewModeLabel(mode)}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          srcDoc={srcDoc}
          className={`bg-white border-0 transition-all ${fillHeight ? 'h-full min-h-[300px]' : heightClass} ${
            viewport === 'mobile' && mode === 'html'
              ? 'w-[390px] max-w-full rounded-lg shadow-md border border-slate-300 dark:border-slate-700'
              : 'w-full'
          }`}
        />
      </div>

      {consoleOpen && (
        <div className="border-t border-slate-800 bg-[#0B1120] text-slate-200">
          <div className="flex items-center justify-between px-3 py-1 border-b border-slate-800/80 text-[11px] text-slate-400">
            <span>Console output ({logs.length})</span>
            {logs.length > 0 && (
              <button
                type="button"
                onClick={() => setLogs([])}
                className="inline-flex items-center gap-1 hover:text-white"
              >
                <Trash2 className="w-3 h-3" />
                <span>Clear</span>
              </button>
            )}
          </div>
          <div className="max-h-40 overflow-y-auto px-3 py-2 font-mono text-[11px] space-y-1">
            {logs.length === 0 ? (
              <div className="text-slate-500 italic">No console output yet.</div>
            ) : (
              logs.map((entry) => (
                <div
                  key={entry.id}
                  className={`whitespace-pre-wrap break-words ${
                    entry.level === 'error'
                      ? 'text-red-400'
                      : entry.level === 'warn'
                        ? 'text-amber-300'
                        : entry.level === 'info'
                          ? 'text-sky-300'
                          : 'text-slate-200'
                  }`}
                >
                  <span className="text-slate-500 select-none mr-1.5">&gt;</span>
                  {entry.text}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface CodePreviewModalProps {
  open: boolean;
  onClose: () => void;
  initialCode: string;
  language: string;
  mode: PreviewMode;
  title?: string;
}

export function CodePreviewModal({
  open,
  onClose,
  initialCode,
  language,
  mode,
  title,
}: CodePreviewModalProps) {
  const [editableCode, setEditableCode] = useState(initialCode);
  const [layout, setLayout] = useState<'split' | 'preview' | 'code'>('split');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open) {
      setEditableCode(initialCode);
    }
  }, [open, initialCode]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(editableCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title || getPreviewModeLabel(mode)}
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-5 bg-slate-950/75 backdrop-blur-xs"
    >
      <div className="w-full h-full max-w-[1400px] max-h-[92vh] rounded-xl overflow-hidden border border-slate-700 bg-[#0F172A] shadow-2xl flex flex-col">
        <header className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-slate-900 border-b border-slate-800 text-xs text-slate-200">
          <div className="flex items-center gap-2 min-w-0">
            <Play className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span className="font-semibold truncate">{title || getPreviewModeLabel(mode)}</span>
            <span className="font-mono text-[11px] text-slate-400 hidden sm:inline">({language})</span>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex items-center rounded-lg border border-slate-700 bg-slate-950/70 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setLayout('code')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md transition-colors ${
                  layout === 'code' ? 'bg-slate-700 text-white font-medium' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Code2 className="w-3 h-3" />
                <span>Code</span>
              </button>
              <button
                type="button"
                onClick={() => setLayout('split')}
                className={`hidden md:inline-flex items-center gap-1 px-2.5 py-1 rounded-md transition-colors ${
                  layout === 'split' ? 'bg-slate-700 text-white font-medium' : 'text-slate-400 hover:text-white'
                }`}
              >
                <span>Split</span>
              </button>
              <button
                type="button"
                onClick={() => setLayout('preview')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md transition-colors ${
                  layout === 'preview' ? 'bg-slate-700 text-white font-medium' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Play className="w-3 h-3" />
                <span>Preview</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{copied ? 'Copied' : 'Copy'}</span>
            </button>

            <button
              type="button"
              onClick={() => downloadCodeSnippet(editableCode, language, mode)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Download</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close code preview"
              className="p-1.5 rounded-md text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        <div
          className={`flex-1 min-h-0 grid ${
            layout === 'split' ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'
          }`}
        >
          {(layout === 'code' || layout === 'split') && (
            <div className="min-h-0 flex flex-col border-b md:border-b-0 md:border-r border-slate-800">
              <div className="px-3 py-1.5 bg-slate-900/70 border-b border-slate-800 text-[11px] text-slate-400 flex items-center justify-between">
                <span>Editable source</span>
                <span>Changes update live</span>
              </div>
              <textarea
                value={editableCode}
                onChange={(e) => setEditableCode(e.target.value)}
                spellCheck={false}
                aria-label="Editable code preview source"
                className="flex-1 w-full p-4 bg-[#0B1120] text-slate-100 font-mono text-xs leading-relaxed resize-none focus:outline-none"
              />
            </div>
          )}

          {(layout === 'preview' || layout === 'split') && (
            <div className="min-h-0 flex flex-col overflow-hidden">
              <CodePreviewFrame
                code={editableCode}
                mode={mode}
                language={language}
                fillHeight
              />
            </div>
          )}
        </div>

        <footer className="shrink-0 px-4 py-1.5 bg-slate-900 border-t border-slate-800 text-[11px] text-slate-400 flex items-center justify-between gap-2">
          <span>Runs in an isolated sandbox — network calls, cookies, and your browser storage are blocked (localStorage is temporary in-memory).</span>
          <span className="hidden sm:inline">Esc to close</span>
        </footer>
      </div>
    </div>
  );
}
