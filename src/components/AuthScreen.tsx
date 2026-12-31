import { useState, type FormEvent } from 'react';
import { ArrowRight, Loader2, ShieldCheck } from 'lucide-react';
import { api, setSessionToken } from '../api/client';
import type { UserProfile } from '../types';

interface AuthScreenProps {
  onAuthenticated: (user: UserProfile) => void;
}

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res =
        mode === 'login'
          ? await api.login(email.trim(), password)
          : await api.register(email.trim(), password, displayName.trim());
      setSessionToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleGuestStart = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await api.startGuest();
      setSessionToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start workspace session.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-full bg-[#F8F9FB] dark:bg-[#0B0E14] text-slate-900 dark:text-slate-100 flex flex-col justify-between">
      <header className="px-6 sm:px-10 py-5 flex items-center justify-between gap-8 border-b border-slate-200 dark:border-slate-800/80">
        <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0">
          Project Ω
        </span>
        <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
          Isolated Multi-User AI Workspace
        </span>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-[920px] grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center">
          <div className="lg:col-span-7 space-y-5">
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight leading-[1.12] text-balance text-slate-950 dark:text-white">
              Genuine language inference, verified tools, and private memory.
            </h1>
            <p className="text-[15px] leading-relaxed text-slate-600 dark:text-slate-400 max-w-xl">
              Every conversation, uploaded document, long-term memory, and tool execution is persisted in SQLite and scoped strictly to your account. Model requests stream natively from the configured server-side provider.
            </p>
            <div className="pt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-slate-500 dark:text-slate-400">
              <span>Streaming Gemini inference</span>
              <span aria-hidden="true">·</span>
              <span>Calculator & Python compute</span>
              <span aria-hidden="true">·</span>
              <span>Hybrid document RAG</span>
              <span aria-hidden="true">·</span>
              <span>Verified 20-digit benchmark</span>
            </div>
          </div>

          <div className="lg:col-span-5 bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-7">
            <div className="flex items-center gap-1 p-1 mb-6 bg-slate-100 dark:bg-slate-800/70 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  mode === 'login'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  mode === 'register'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Create account
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'register' && (
                <div>
                  <label htmlFor="auth-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Display name
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Alex Chen"
                    className="w-full px-3 py-2.5 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/30 focus:border-blue-700 dark:focus:border-blue-400"
                  />
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Email address
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full px-3 py-2.5 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/30 focus:border-blue-700 dark:focus:border-blue-400"
                />
              </div>

              <div>
                <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Password
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={mode === 'register' ? 8 : 1}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'At least 8 characters' : 'Your password'}
                  className="w-full px-3 py-2.5 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/30 focus:border-blue-700 dark:focus:border-blue-400"
                />
              </div>

              {error && (
                <div role="alert" className="text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/50 rounded-lg px-3 py-2">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 px-4 bg-[#1E40AF] hover:bg-[#1D3A9E] dark:bg-blue-600 dark:hover:bg-blue-500 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                <span>{mode === 'login' ? 'Sign in' : 'Create account'}</span>
              </button>
            </form>

            <div className="my-5 flex items-center gap-3 text-xs text-slate-400">
              <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
              <span>or</span>
              <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={handleGuestStart}
              className="w-full py-2.5 px-4 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/70 text-slate-800 dark:text-slate-200 text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
            >
              <span>Start isolated workspace</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <p className="mt-4 flex items-start gap-2 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              <ShieldCheck className="w-3.5 h-3.5 mt-0.5 shrink-0 text-slate-400" />
              <span>
                Each workspace receives a unique server-side account ID and HttpOnly session cookie. API keys stay exclusively on the server.
              </span>
            </p>
          </div>
        </div>
      </main>

      <footer className="px-6 sm:px-10 py-4 text-xs text-slate-500 dark:text-slate-400 border-t border-slate-200 dark:border-slate-800/80 flex items-center justify-between gap-4">
        <span>Project Ω</span>
        <span>Server-side inference · Persistent SQLite storage</span>
      </footer>
    </div>
  );
}
