import { memo, useMemo, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import { Check, Code2, Copy, Download, Maximize2, Play } from 'lucide-react';
import {
  buildCombinedHtmlDoc,
  detectPreviewMode,
  detectStructuredPreviewMode,
  downloadCodeSnippet,
  parseJsonPreview,
} from '../utils/codePreview';
import { isSafeHref } from '../utils/format';
import { CodePreviewFrame, CodePreviewModal } from './CodePreviewPanel';

interface MessageRendererProps {
  content: string;
}

function extractNodeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractNodeText).join('');
  if (node && typeof node === 'object' && 'props' in node) {
    const props = (node as { props?: { children?: ReactNode } }).props;
    return extractNodeText(props?.children);
  }
  return '';
}

function SafeMarkdownBlock({ content }: { content: string }) {
  return (
    <div className="p-4 bg-white dark:bg-[#111620] text-slate-800 dark:text-slate-100 omega-prose max-h-[420px] overflow-y-auto">
      <ReactMarkdown
        skipHtml={true}
        remarkPlugins={MARKDOWN_REMARK_PLUGINS}
        rehypePlugins={SAFE_MD_REHYPE_PLUGINS}
        components={SAFE_MD_COMPONENTS}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

function JsonPreviewBlock({ raw }: { raw: string }) {
  const result = useMemo(() => parseJsonPreview(raw), [raw]);
  if (!result.ok) {
    return (
      <div className="p-4 bg-red-950/40 text-red-200 font-mono text-xs space-y-1.5">
        <div className="font-semibold text-red-300">Invalid JSON</div>
        <div className="text-[11px]">{result.error}</div>
      </div>
    );
  }
  return (
    <div className="flex flex-col">
      <div className="px-3.5 py-1.5 bg-slate-900 border-b border-slate-800 text-[11px] flex items-center justify-between text-emerald-300">
        <span>Valid JSON</span>
        <span className="font-mono text-slate-400">{result.summary}</span>
      </div>
      <pre className="max-h-[400px] overflow-auto">{result.formatted}</pre>
    </div>
  );
}

function CodeBlockWrapper({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const [viewMode, setViewMode] = useState<'code' | 'preview'>('code');
  const [modalOpen, setModalOpen] = useState(false);

  const codeChild = Array.isArray(children) ? children[0] : children;
  const className =
    codeChild && typeof codeChild === 'object' && 'props' in codeChild
      ? String((codeChild as { props?: { className?: string } }).props?.className || '')
      : '';
  const langMatch = className.match(/language-([\w+-]+)/);
  const language = langMatch ? langMatch[1] : 'text';
  const rawText = extractNodeText(children).replace(/\n$/, '');
  const previewMode = useMemo(() => detectPreviewMode(language, rawText), [language, rawText]);
  const structuredMode = useMemo(() => detectStructuredPreviewMode(language), [language]);
  const canPreview = Boolean(previewMode || structuredMode);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(rawText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  return (
    <div className="my-3 rounded-lg overflow-hidden border border-slate-800/80 bg-[#0F172A]">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 bg-slate-900/90 border-b border-slate-800 text-[11px] text-slate-300">
        <div className="flex items-center gap-2.5">
          <span className="font-mono">{language}</span>
          {canPreview && (
            <div className="inline-flex items-center rounded border border-slate-700 bg-slate-950/60 p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('code')}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded transition-colors ${
                  viewMode === 'code' ? 'bg-slate-700 text-white font-medium' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Code2 className="w-3 h-3" />
                <span>Code</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('preview')}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded transition-colors ${
                  viewMode === 'preview' ? 'bg-blue-700 text-white font-medium' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Play className="w-3 h-3" />
                <span>Preview</span>
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          {previewMode && (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              aria-label={`Expand ${language} preview`}
              title="Open interactive preview & editor"
              className="flex items-center gap-1 text-slate-300 hover:text-white transition-colors"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Expand</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => downloadCodeSnippet(rawText, language, previewMode)}
            aria-label={`Download ${language} snippet`}
            title="Download file"
            className="flex items-center gap-1 text-slate-300 hover:text-white transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Save</span>
          </button>
          <button
            type="button"
            onClick={handleCopy}
            aria-label={`Copy ${language} code`}
            className="flex items-center gap-1 text-slate-300 hover:text-white transition-colors"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
      </div>

      {viewMode === 'preview' && previewMode ? (
        <CodePreviewFrame code={rawText} mode={previewMode} language={language} />
      ) : viewMode === 'preview' && structuredMode === 'json' ? (
        <JsonPreviewBlock raw={rawText} />
      ) : viewMode === 'preview' && structuredMode === 'markdown' ? (
        <SafeMarkdownBlock content={rawText} />
      ) : (
        <pre>{children}</pre>
      )}

      {previewMode && (
        <CodePreviewModal
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          initialCode={rawText}
          language={language}
          mode={previewMode}
        />
      )}
    </div>
  );
}

const MARKDOWN_REMARK_PLUGINS = [remarkGfm, remarkMath];
const MARKDOWN_REHYPE_PLUGINS = [
  rehypeKatex,
  [rehypeHighlight, { detect: false, ignoreMissing: true }] as [typeof rehypeHighlight, { detect: boolean; ignoreMissing: boolean }],
];
const SAFE_MD_REHYPE_PLUGINS = [rehypeKatex];

const MARKDOWN_COMPONENTS = {
  pre: CodeBlockWrapper,
  a: ({ href, children }: { href?: string; children?: ReactNode }) => {
    const safe = href && isSafeHref(href) ? href : undefined;
    if (!safe) return <span>{children}</span>;
    return (
      <a href={safe} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    );
  },
  table: ({ children }: { children?: ReactNode }) => (
    <div className="overflow-x-auto my-2">
      <table>{children}</table>
    </div>
  ),
};

const SAFE_MD_COMPONENTS = {
  a: MARKDOWN_COMPONENTS.a,
  table: MARKDOWN_COMPONENTS.table,
};

export const MessageRenderer = memo(function MessageRenderer({ content }: MessageRendererProps) {
  const [combinedOpen, setCombinedOpen] = useState(false);
  const combinedDoc = useMemo(() => buildCombinedHtmlDoc(content), [content]);

  return (
    <div className="omega-prose text-slate-800 dark:text-slate-100">
      <ReactMarkdown
        skipHtml={true}
        remarkPlugins={MARKDOWN_REMARK_PLUGINS}
        rehypePlugins={MARKDOWN_REHYPE_PLUGINS}
        components={MARKDOWN_COMPONENTS}
      >
        {content}
      </ReactMarkdown>

      {combinedDoc && (
        <div className="mt-3 pt-2.5 border-t border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between gap-2 text-xs">
          <span className="text-slate-500 dark:text-slate-400">
            Multiple web blocks detected (HTML + CSS/JS).
          </span>
          <button
            type="button"
            onClick={() => setCombinedOpen(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1E40AF] hover:bg-[#1D3A9E] text-white font-medium transition-colors"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Preview combined app</span>
          </button>
          <CodePreviewModal
            open={combinedOpen}
            onClose={() => setCombinedOpen(false)}
            initialCode={combinedDoc}
            language="html"
            mode="html"
            title="Combined HTML + CSS + JS preview"
          />
        </div>
      )}
    </div>
  );
});
