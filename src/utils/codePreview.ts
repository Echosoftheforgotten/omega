export type PreviewMode = 'html' | 'svg' | 'css' | 'javascript';

export interface PreviewConsoleEntry {
  id: string;
  level: 'log' | 'info' | 'warn' | 'error';
  text: string;
  timestamp: number;
}

const PREVIEW_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none';";

function sanitizeToken(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'omega_preview';
}

function escapeScriptClose(code: string): string {
  return code.replace(/<\/script/gi, '<\\/script');
}

function buildConsoleBridgeScript(token: string): string {
  const safeToken = sanitizeToken(token);
  return `<script>(function(){
  var TOKEN = ${JSON.stringify(safeToken)};
  function formatArg(val){
    if(typeof val === 'string') return val;
    if(val instanceof Error) return val.stack || val.message || String(val);
    try { return JSON.stringify(val, null, 2); } catch(e) { return String(val); }
  }
  function send(level, args){
    try {
      var text = Array.prototype.slice.call(args).map(formatArg).join(' ');
      parent.postMessage({ source: 'omega-preview', token: TOKEN, type: 'console', level: level, text: text.slice(0, 4000) }, '*');
    } catch(e) {}
  }
  ['log','info','warn','error'].forEach(function(level){
    var orig = console[level];
    console[level] = function(){
      send(level, arguments);
      if(orig && orig.apply) orig.apply(console, arguments);
    };
  });
  var origClear = console.clear;
  console.clear = function(){
    try { parent.postMessage({ source: 'omega-preview', token: TOKEN, type: 'clear' }, '*'); } catch(e) {}
    if(origClear && origClear.apply) origClear.apply(console, arguments);
  };
  function makeMemoryStorage(){
    var data = Object.create(null);
    return {
      getItem: function(k){ var key = String(k); return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null; },
      setItem: function(k, v){ data[String(k)] = String(v); },
      removeItem: function(k){ delete data[String(k)]; },
      clear: function(){ data = Object.create(null); },
      key: function(i){ var ks = Object.keys(data); return i >= 0 && i < ks.length ? ks[i] : null; },
      get length(){ return Object.keys(data).length; }
    };
  }
  ['localStorage','sessionStorage'].forEach(function(name){
    try {
      var s = window[name];
      void s.length;
    } catch(e) {
      try {
        Object.defineProperty(window, name, { value: makeMemoryStorage(), configurable: true });
      } catch(e2) {}
    }
  });
  window.addEventListener('error', function(e){
    var msg = e && e.message ? e.message : 'Runtime error';
    if(e && e.lineno) msg += ' (line ' + e.lineno + ')';
    send('error', [msg]);
  });
  window.addEventListener('unhandledrejection', function(e){
    var reason = e && e.reason ? e.reason : 'Unhandled promise rejection';
    send('error', ['Unhandled promise rejection:', reason]);
  });
})();</script>`;
}

function buildHeadInjections(token: string): string {
  return `<meta charset="UTF-8" />\n<meta name="viewport" content="width=device-width, initial-scale=1.0" />\n<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}" />\n${buildConsoleBridgeScript(token)}`;
}

export function detectPreviewMode(language: string, code: string): PreviewMode | null {
  const lang = (language || '').trim().toLowerCase();
  if (lang === 'html' || lang === 'htm' || lang === 'xhtml') return 'html';
  if (lang === 'svg') return 'svg';
  if (lang === 'css') return 'css';
  if (lang === 'javascript' || lang === 'js' || lang === 'mjs') return 'javascript';

  const trimmed = (code || '').trimStart();
  if (lang === 'xml' || lang === 'text' || lang === '') {
    if (/^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) return 'html';
    if (/^<svg[\s>]/i.test(trimmed)) return 'svg';
  }
  return null;
}

export type StructuredPreviewMode = 'json' | 'markdown';

export function detectStructuredPreviewMode(language: string): StructuredPreviewMode | null {
  const lang = (language || '').trim().toLowerCase();
  if (lang === 'json' || lang === 'jsonc') return 'json';
  if (lang === 'markdown' || lang === 'md') return 'markdown';
  return null;
}

export function parseJsonPreview(raw: string):
  | { ok: true; formatted: string; summary: string }
  | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(raw) as unknown;
    let summary: string = typeof parsed;
    if (Array.isArray(parsed)) {
      summary = `Array · ${parsed.length} item${parsed.length === 1 ? '' : 's'}`;
    } else if (parsed && typeof parsed === 'object') {
      const count = Object.keys(parsed as Record<string, unknown>).length;
      summary = `Object · ${count} key${count === 1 ? '' : 's'}`;
    } else if (parsed === null) {
      summary = 'null';
    }
    return { ok: true, formatted: JSON.stringify(parsed, null, 2), summary };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid JSON syntax.' };
  }
}

export function getFileExtension(language: string, mode: PreviewMode | null): string {
  const lang = (language || '').trim().toLowerCase();
  const map: Record<string, string> = {
    html: 'html',
    htm: 'html',
    xhtml: 'html',
    svg: 'svg',
    css: 'css',
    javascript: 'js',
    js: 'js',
    mjs: 'mjs',
    typescript: 'ts',
    ts: 'ts',
    tsx: 'tsx',
    jsx: 'jsx',
    python: 'py',
    py: 'py',
    json: 'json',
    sql: 'sql',
    bash: 'sh',
    sh: 'sh',
    shell: 'sh',
    yaml: 'yml',
    yml: 'yml',
    markdown: 'md',
    md: 'md',
    xml: 'xml',
    java: 'java',
    c: 'c',
    cpp: 'cpp',
    'c++': 'cpp',
    rust: 'rs',
    rs: 'rs',
    go: 'go',
  };
  if (map[lang]) return map[lang];
  if (mode === 'html') return 'html';
  if (mode === 'svg') return 'svg';
  if (mode === 'css') return 'css';
  if (mode === 'javascript') return 'js';
  return 'txt';
}

export function getPreviewModeLabel(mode: PreviewMode): string {
  if (mode === 'html') return 'HTML preview';
  if (mode === 'svg') return 'SVG preview';
  if (mode === 'css') return 'CSS preview';
  return 'JS sandbox';
}

export function buildSandboxSrcDoc(params: { mode: PreviewMode; code: string; token: string }): string {
  const injections = buildHeadInjections(params.token);
  const { mode, code } = params;

  if (mode === 'svg') {
    return `<!doctype html>
<html lang="en">
<head>
${injections}
<style>
  html, body {
    margin: 0;
    padding: 20px;
    min-height: 100vh;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: center;
    background-color: #f8fafc;
    background-image:
      linear-gradient(45deg, #e2e8f0 25%, transparent 25%),
      linear-gradient(-45deg, #e2e8f0 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, #e2e8f0 75%),
      linear-gradient(-45deg, transparent 75%, #e2e8f0 75%);
    background-size: 20px 20px;
    background-position: 0 0, 0 10px, 10px -10px, -10px 0;
  }
  svg {
    max-width: 100%;
    max-height: calc(100vh - 40px);
    height: auto;
    filter: drop-shadow(0 4px 12px rgba(15, 23, 42, 0.08));
  }
</style>
</head>
<body>
${code}
</body>
</html>`;
  }

  if (mode === 'css') {
    const safeCss = code.replace(/<\/style/gi, '<\\/style');
    return `<!doctype html>
<html lang="en">
<head>
${injections}
<style>
  body { margin: 0; padding: 24px; font-family: system-ui, -apple-system, sans-serif; color: #0f172a; background: #ffffff; }
  .preview-sample { max-width: 640px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
  .preview-note { font-size: 11px; color: #64748b; border-bottom: 1px solid #e2e8f0; padding-bottom: 8px; }
</style>
<style>
${safeCss}
</style>
</head>
<body>
  <div class="preview-sample">
    <div class="preview-note">Sample HTML elements styled with your CSS</div>
    <div class="card box container">
      <h1>Heading Preview</h1>
      <p>This sample paragraph shows how your typography, colors, spacing, and layout rules look.</p>
      <div class="row actions">
        <button class="btn primary" type="button">Primary Button</button>
        <button class="btn secondary" type="button">Secondary</button>
      </div>
    </div>
    <div class="grid">
      <div class="item">Item 1</div>
      <div class="item">Item 2</div>
      <div class="item">Item 3</div>
    </div>
  </div>
</body>
</html>`;
  }

  if (mode === 'javascript') {
    const safeJs = escapeScriptClose(code);
    const useAsync = /\bawait\s+/.test(code);
    const wrapped = useAsync
      ? `(async () => {\n${safeJs}\n})().catch((err) => console.error(err));`
      : `try {\n${safeJs}\n} catch (err) { console.error(err); }`;
    return `<!doctype html>
<html lang="en">
<head>
${injections}
<style>
  html, body {
    margin: 0;
    padding: 16px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    background: #0f172a;
    color: #94a3b8;
    font-size: 12px;
  }
  .label { color: #cbd5e1; font-weight: 600; margin-bottom: 6px; }
  #app { margin-top: 10px; color: #e2e8f0; }
</style>
</head>
<body>
  <div class="label">JavaScript sandbox running</div>
  <div>Console output is shown below. Any DOM changes render inside this area.</div>
  <div id="app"></div>
  <script>${wrapped}</script>
</body>
</html>`;
  }

  // HTML mode: preserve full documents and wrap partial fragments cleanly
  const hasFullDoc = /<!doctype\s+html/i.test(code) || /<html[\s>]/i.test(code);
  if (hasFullDoc) {
    if (/<head[\s>]/i.test(code)) {
      return code.replace(/<head[^>]*>/i, (match) => `${match}\n${injections}\n`);
    }
    return code.replace(/<html[^>]*>/i, (match) => `${match}\n<head>\n${injections}\n</head>\n`);
  }

  return `<!doctype html>
<html lang="en">
<head>
${injections}
<style>
  body { margin: 0; padding: 16px; font-family: system-ui, -apple-system, sans-serif; color: #0f172a; background: #ffffff; }
</style>
</head>
<body>
${code}
</body>
</html>`;
}

export function extractFencedCodeBlocks(markdown: string): Array<{ language: string; code: string }> {
  const blocks: Array<{ language: string; code: string }> = [];
  const regex = /```([\w+-]*)\r?\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(markdown)) !== null) {
    blocks.push({
      language: (match[1] || '').trim().toLowerCase(),
      code: match[2].replace(/\n$/, ''),
    });
  }
  return blocks;
}

export function buildCombinedHtmlDoc(markdown: string): string | null {
  const blocks = extractFencedCodeBlocks(markdown);
  const htmlBlocks: string[] = [];
  const cssBlocks: string[] = [];
  const jsBlocks: string[] = [];

  for (const b of blocks) {
    const mode = detectPreviewMode(b.language, b.code);
    if (mode === 'html') htmlBlocks.push(b.code);
    else if (mode === 'css') cssBlocks.push(b.code);
    else if (mode === 'javascript') jsBlocks.push(b.code);
  }

  if (htmlBlocks.length === 0 || (cssBlocks.length === 0 && jsBlocks.length === 0)) {
    return null;
  }

  const baseHtml = htmlBlocks[0];
  const styleTag = cssBlocks.length > 0 ? `<style>\n${cssBlocks.join('\n\n')}\n</style>` : '';
  const scriptTag =
    jsBlocks.length > 0 ? `<script>\n${escapeScriptClose(jsBlocks.join('\n\n'))}\n</script>` : '';

  let combined = baseHtml;
  if (styleTag) {
    if (/<\/head>/i.test(combined)) {
      combined = combined.replace(/<\/head>/i, () => `${styleTag}\n</head>`);
    } else {
      combined = `${styleTag}\n${combined}`;
    }
  }
  if (scriptTag) {
    if (/<\/body>/i.test(combined)) {
      combined = combined.replace(/<\/body>/i, () => `${scriptTag}\n</body>`);
    } else {
      combined = `${combined}\n${scriptTag}`;
    }
  }
  return combined;
}

export function isValidPreviewMessage(
  data: unknown,
  expectedToken: string
): { type: 'clear' } | { type: 'console'; level: PreviewConsoleEntry['level']; text: string } | null {
  if (!data || typeof data !== 'object') return null;
  const msg = data as Record<string, unknown>;
  if (msg.source !== 'omega-preview' || msg.token !== expectedToken) return null;
  if (msg.type === 'clear') return { type: 'clear' };
  if (msg.type === 'console' && typeof msg.text === 'string') {
    const level = msg.level;
    if (level === 'log' || level === 'info' || level === 'warn' || level === 'error') {
      return { type: 'console', level, text: msg.text.slice(0, 4000) };
    }
  }
  return null;
}

export function makePreviewToken(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID().replace(/-/g, '');
    }
  } catch {
    // Fallback below
  }
  return `prev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function downloadCodeSnippet(code: string, language: string, mode: PreviewMode | null): void {
  const ext = getFileExtension(language, mode);
  const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `snippet.${ext}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
