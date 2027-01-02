import { X } from 'lucide-react';
import { EFFORT_LEVEL_OPTIONS } from '../utils/quickCommands';
import type { GenerationSettings, ModelInfo, ThinkingLevel } from '../types';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  settings: GenerationSettings;
  onUpdateSettings: (patch: Partial<GenerationSettings>) => void;
  selectedModel: ModelInfo | undefined;
  darkMode: boolean;
  onToggleTheme: () => void;
  onExportJson: () => void;
  onExportMarkdown: () => void;
  canExport: boolean;
}

export function SettingsModal({
  open,
  onClose,
  settings,
  onUpdateSettings,
  selectedModel,
  darkMode,
  onToggleTheme,
  onExportJson,
  onExportMarkdown,
  canExport,
}: SettingsModalProps) {
  if (!open) return null;

  const caps = selectedModel?.capabilities;
  const showTemp = Boolean(caps?.supportsTemperature);
  const showTopP = Boolean(caps?.supportsTopP);
  const showSeed = !selectedModel || Boolean(caps?.supportsSeed);
  const thinkingLevels: ThinkingLevel[] =
    caps?.supportedThinkingLevels ?? ['minimal', 'low', 'medium', 'high'];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <div className="fixed inset-0 bg-slate-950/45" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 w-full max-w-lg max-h-[88vh] overflow-y-auto bg-white dark:bg-[#111620] border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 id="settings-title" className="font-display text-base font-semibold text-slate-950 dark:text-white">
            Generation & workspace settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5 text-sm">
          <div className="space-y-1.5">
            <label htmlFor="sys-prompt" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Custom system instructions
            </label>
            <textarea
              id="sys-prompt"
              rows={3}
              maxLength={2000}
              value={settings.systemPrompt}
              onChange={(e) => onUpdateSettings({ systemPrompt: e.target.value.slice(0, 2000) })}
              placeholder="Optional formatting or domain guidance (never overrides safety boundaries)."
              className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {thinkingLevels.length > 0 && (
              <div className="space-y-1.5">
                <label htmlFor="set-thinking" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Reasoning effort
                </label>
                <select
                  id="set-thinking"
                  value={settings.thinkingLevel}
                  onChange={(e) => onUpdateSettings({ thinkingLevel: e.target.value as ThinkingLevel })}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  {thinkingLevels.map((lvl) => {
                    const meta = EFFORT_LEVEL_OPTIONS.find((o) => o.value === lvl);
                    return (
                      <option key={lvl} value={lvl}>
                        {meta ? meta.label : lvl}
                      </option>
                    );
                  })}
                </select>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {EFFORT_LEVEL_OPTIONS.find((o) => o.value === settings.thinkingLevel)?.description ??
                    'Controls how deeply the model thinks before answering.'}
                </p>
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="set-max-tok" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Max output tokens
              </label>
              <input
                id="set-max-tok"
                type="number"
                min={256}
                max={selectedModel?.maxOutputTokens ?? 32768}
                step={256}
                value={settings.maxOutputTokens}
                onChange={(e) => {
                  const maxAllowed = selectedModel?.maxOutputTokens ?? 32768;
                  const parsed = Math.round(Number(e.target.value));
                  const next = Number.isFinite(parsed) && parsed > 0 ? Math.min(maxAllowed, Math.max(256, parsed)) : 16384;
                  onUpdateSettings({ maxOutputTokens: next });
                }}
                className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>

            {showTemp && (
              <div className="space-y-1.5">
                <label htmlFor="set-temp" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Temperature ({settings.temperature.toFixed(1)})
                </label>
                <input
                  id="set-temp"
                  type="range"
                  min={0}
                  max={2}
                  step={0.1}
                  value={settings.temperature}
                  onChange={(e) => onUpdateSettings({ temperature: Number(e.target.value) })}
                  className="w-full"
                />
              </div>
            )}

            {showTopP && (
              <div className="space-y-1.5">
                <label htmlFor="set-topp" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Top-p ({settings.topP.toFixed(2)})
                </label>
                <input
                  id="set-topp"
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={settings.topP}
                  onChange={(e) => onUpdateSettings({ topP: Number(e.target.value) })}
                  className="w-full"
                />
              </div>
            )}

            {showSeed && (
              <div className="space-y-1.5">
                <label htmlFor="set-seed" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Seed (optional integer)
                </label>
                <input
                  id="set-seed"
                  type="text"
                  inputMode="numeric"
                  value={settings.seed}
                  onChange={(e) => onUpdateSettings({ seed: e.target.value.replace(/[^\d-]/g, '') })}
                  placeholder="Random"
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            )}
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Only parameters natively supported by the selected model are shown. For Gemini Helium, temperature and top-p are intentionally omitted because the model uses reasoning depth controls instead. Thinking tokens count toward Max output tokens.
          </p>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">Appearance</span>
            <button
              type="button"
              onClick={onToggleTheme}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {darkMode ? 'Switch to Light' : 'Switch to Dark'}
            </button>
          </div>

          {canExport && (
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">Export conversation</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onExportMarkdown}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Markdown
                </button>
                <button
                  type="button"
                  onClick={onExportJson}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  JSON
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
