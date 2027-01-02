import { useEffect, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { BarChart3, Check, Code2, Copy, Download, Play, X } from 'lucide-react';
import type { DockedPreviewArtifact } from '../types';
import { downloadCodeSnippet, getPreviewModeLabel, parseJsonPreview } from '../utils/codePreview';
import { isSafeHref } from '../utils/format';
import { CodePreviewFrame } from './CodePreviewPanel';
import { DataChart } from './DataChart';

interface DockedPreviewPaneProps {
  artifact: DockedPreviewArtifact | null;
  onClose: () => void;
}

const REMARK_PLUGINS = [remarkGfm, remarkMath];
const REHYPE_PLUGINS = [rehypeKatex];
const MD_COMPONENTS = {
  a: ({ href, children }: { href?: string; children?: React.ReactNode }) => {
    const safe = href && isSafeHref(href) ? href : undefined;
    if (!safe) return <span>{children}</span>;
    return (
      <a href={safe} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    );
  },
};

export function DockedPreviewPane({ artifact, onClose }: DockedPreviewPaneProps) {
  const [code, setCode] = useState(artifact?.code ?? '');
  const [tab, setTab] = useState<'preview' | 'code'>('preview');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (artifact) {
      setCode(artifact.code);
      setTab('preview');
    }
  }, [artifact?.id, artifact?.code]);

  const jsonResult = useMemo(
    () => (artifact?.kind === 'json' ? parseJsonPreview(code) : null),
    [artifact?.kind, code]
  );

  if (!artifact) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore clipboard failures
    }
  };

  const titleLabel =
    artifact.title ||
    (artifact.kind === 'sandbox' && artifact.sandboxMode
      ? getPreviewModeLabel(artifact.sandboxMode)
      : `${artifact.language.toUpperCase()} preview`);

  const paneContent = (
    <div className="h-full flex flex-col bg-white dark:bg-[#0E1219] border-l border-slate-200 dark:border-slate-800">
      <header className="shrink-0 h-14 px-3.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111620] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {artifact.kind === 'csv' ? (
            <BarChart3 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
          ) : (
            <Play className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
          )}
          <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
            {titleLabel}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-900 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setTab('preview')}
              className={`px-2 py-1 rounded-md transition-colors ${
                tab === 'preview'
                  ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white font-semibold'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Preview
            </button>
            <button
              type="button"
              onClick={() => setTab('code')}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md transition-colors ${
                tab === 'code'
                  ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white font-semibold'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Code2 className="w-3 h-3" />
              <span>Edit</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleCopy()}
            aria-label="Copy artifact code"
            title="Copy"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => downloadCodeSnippet(code, artifact.language, artifact.sandboxMode ?? null)}
            aria-label="Download artifact"
            title="Download"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Download className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close side preview"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {tab === 'code' ? (
          <textarea
            value={code}
            onChange={(e) => setCode(e.target.value)}
            spellCheck={false}
            aria-label="Edit docked preview code"
            className="flex-1 w-full p-4 bg-[#0B1120] text-slate-100 font-mono text-xs leading-relaxed resize-none focus:outline-none"
          />
        ) : artifact.kind === 'sandbox' && artifact.sandboxMode ? (
          <CodePreviewFrame
            code={code}
            mode={artifact.sandboxMode}
            language={artifact.language}
            fillHeight
          />
        ) : artifact.kind === 'csv' ? (
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            <DataChart csv={code} />
            <pre className="p-3 rounded-lg bg-slate-950 text-slate-200 font-mono text-[11px] overflow-x-auto max-h-60">
              {code}
            </pre>
          </div>
        ) : artifact.kind === 'json' && jsonResult ? (
          <div className="flex-1 overflow-y-auto p-4 space-y-2">
            {jsonResult.ok ? (
              <>
                <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                  Valid JSON · {jsonResult.summary}
                </div>
                <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 font-mono text-xs overflow-x-auto">
                  {jsonResult.formatted}
                </pre>
              </>
            ) : (
              <div className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
                Invalid JSON: {jsonResult.error}
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-5 omega-prose text-slate-800 dark:text-slate-100">
            <ReactMarkdown
              skipHtml={true}
              remarkPlugins={REMARK_PLUGINS}
              rehypePlugins={REHYPE_PLUGINS}
              components={MD_COMPONENTS}
            >
              {code}
            </ReactMarkdown>
          </div>
        )}
      </div>

      <footer className="shrink-0 px-3.5 py-1.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#111620] text-[10.5px] text-slate-500 dark:text-slate-400 flex items-center justify-between gap-2">
        <span>Side-by-side live workspace · Switch to Edit to tweak and re-run</span>
      </footer>
    </div>
  );

  return (
    <>
      {/* Desktop docked side-by-side panel */}
      <aside aria-label="Live preview workspace" className="hidden lg:block w-[46%] min-w-[380px] max-w-[660px] h-full shrink-0">
        {paneContent}
      </aside>

      {/* Mobile full-screen overlay */}
      <div className="lg:hidden fixed inset-0 z-50 bg-slate-950/55 flex flex-col">
        <div className="flex-1 mt-8 rounded-t-2xl overflow-hidden shadow-2xl">{paneContent}</div>
      </div>
    </>
  );
}
