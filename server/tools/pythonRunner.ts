import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { z } from 'zod';
import { config } from '../config';
import type { ToolDefinition } from './types';

const pythonInputSchema = z.object({
  code: z.string().min(1).max(8000),
  timeoutSec: z.number().min(0.5).max(5).default(4),
});

const BLOCKED_PYTHON_IMPORTS = /\b(os|subprocess|socket|urllib|http|requests|shutil|pathlib|ctypes|multiprocessing|signal|pty|fcntl)\b/;

export interface PythonRuntimeStatus {
  enabled: boolean;
  available: boolean;
  executablePath: string | null;
  note: string;
}

function isExecutableFile(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolvePythonExecutable(): string | null {
  const candidates: string[] = [];

  if (process.env.PYTHON_BIN?.trim()) {
    candidates.push(process.env.PYTHON_BIN.trim());
  }

  candidates.push(
    '/usr/bin/python3',
    '/usr/bin/python3.12',
    '/usr/bin/python3.11',
    '/usr/bin/python3.10',
    '/usr/local/bin/python3',
    '/opt/venv/bin/python3',
    '/usr/bin/python'
  );

  const pathEnv = process.env.PATH || '';
  for (const dir of pathEnv.split(path.delimiter)) {
    const trimmed = dir.trim();
    if (!trimmed) continue;
    candidates.push(path.join(trimmed, 'python3'));
    candidates.push(path.join(trimmed, 'python'));
  }

  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    if (isExecutableFile(candidate)) return candidate;
  }
  return null;
}

export function getPythonRuntimeStatus(): PythonRuntimeStatus {
  if (!config.enablePythonTool) {
    return {
      enabled: false,
      available: false,
      executablePath: null,
      note: 'Python execution tool is disabled by server configuration. Use calculator or data_analysis instead.',
    };
  }
  const executablePath = resolvePythonExecutable();
  if (!executablePath) {
    return {
      enabled: true,
      available: false,
      executablePath: null,
      note: 'Python executable (python3) was not found in this runtime environment. Use calculator or data_analysis instead and never claim Python ran.',
    };
  }
  return {
    enabled: true,
    available: true,
    executablePath,
    note: `Python runtime detected at ${executablePath}.`,
  };
}

export async function runPythonSandboxed(code: string, timeoutSec = 4): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  executablePath: string;
  sandboxNotes: string;
}> {
  if (!config.enablePythonTool) {
    throw new Error('Python execution tool is disabled by server configuration. Use calculator or data_analysis instead.');
  }

  const pythonBin = resolvePythonExecutable();
  if (!pythonBin) {
    throw new Error(
      'PYTHON_UNAVAILABLE: No python3 executable was found in this runtime environment. Do not claim Python succeeded; use calculator or data_analysis instead.'
    );
  }

  // Static safety gate: prevent obvious host-access module imports before spawning isolated process
  if (BLOCKED_PYTHON_IMPORTS.test(code)) {
    throw new Error(
      'Disallowed module reference detected. Allowed modules focus on computation (math, itertools, fractions, decimal, statistics, collections, functools, json, re, random, datetime).'
    );
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-py-'));
  const scriptPath = path.join(tmpDir, 'run.py');

  // Wrap code with POSIX resource limits (CPU, memory, file size)
  const wrapper = `
import resource, sys
try:
    resource.setrlimit(resource.RLIMIT_CPU, (4, 4))
    resource.setrlimit(resource.RLIMIT_AS, (256 * 1024 * 1024, 256 * 1024 * 1024))
    resource.setrlimit(resource.RLIMIT_FSIZE, (1024 * 1024, 1024 * 1024))
except Exception:
    pass

# Disable file opening and network helpers inside user script
def _blocked(*args, **kwargs):
    raise PermissionError("I/O and network operations are disabled in the compute sandbox.")

import builtins
builtins.open = _blocked
builtins.input = _blocked

${code}
`;
  fs.writeFileSync(scriptPath, wrapper, { encoding: 'utf8', mode: 0o600 });

  const binDir = path.dirname(pythonBin);
  const safePath = Array.from(new Set([binDir, '/usr/local/bin', '/usr/bin', '/bin'])).join(':');

  const start = Date.now();
  try {
    return await new Promise((resolve, reject) => {
      execFile(
        pythonBin,
        ['-I', scriptPath],
        {
          cwd: tmpDir,
          timeout: Math.round(timeoutSec * 1000),
          maxBuffer: 128 * 1024,
          env: {
            PATH: safePath,
            PYTHONDONTWRITEBYTECODE: '1',
            LC_ALL: 'C.UTF-8',
          },
          killSignal: 'SIGKILL',
        },
        (error, stdout, stderr) => {
          const durationMs = Date.now() - start;
          const errCode = (error as { code?: string | number } | null)?.code;
          if (errCode === 'ENOENT') {
            reject(
              new Error(
                `PYTHON_UNAVAILABLE: Failed to spawn Python executable at "${pythonBin}" (ENOENT). Use calculator or data_analysis instead and do not claim Python succeeded.`
              )
            );
            return;
          }
          const timedOut = Boolean((error as { killed?: boolean } | null)?.killed);
          const exitCode = error ? (typeof errCode === 'number' ? errCode : 1) : 0;
          resolve({
            stdout: String(stdout || '').slice(0, 12_000),
            stderr: String(stderr || (error && !timedOut ? error.message : '')).slice(0, 4_000),
            exitCode: timedOut ? null : exitCode,
            timedOut,
            durationMs,
            executablePath: pythonBin,
            sandboxNotes: 'Executed with isolated python3 -I, minimal PATH, temp cwd, RLIMIT_CPU=4s, RLIMIT_AS=256MB, open()/input() disabled, and import restrictions.',
          });
        }
      );
    });
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup
    }
  }
}

export const pythonTool: ToolDefinition = {
  id: 'python_compute',
  name: 'python_compute',
  description:
    'Executes restricted Python 3 code for combinatorics, dynamic programming, algorithms, statistics, and numerical verification. OS, filesystem, and network access are blocked. If unavailable in the host runtime, use calculator or data_analysis instead.',
  permission: 'sandbox_exec',
  timeoutMs: 6000,
  inputSchema: pythonInputSchema,
  declaration: {
    name: 'python_compute',
    description:
      'Execute Python 3 code in a restricted compute sandbox to verify algorithms, combinatorics, dynamic programming, number theory, or numerical calculations. Always print final results. Filesystem, OS, subprocess, and network imports are blocked. If unavailable, report the error honestly and fall back to calculator or data_analysis.',
    parameters: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'Pure computational Python 3 script. Use print(...) to emit results.' },
        timeoutSec: { type: 'number', description: 'Timeout in seconds (0.5 to 5, default 4).' },
      },
      required: ['code'],
    },
  },
  async execute(args, ctx) {
    if (ctx.allowPython === false) {
      throw new Error(
        'PYTHON_UNAVAILABLE: Python execution is unavailable or disabled in this runtime environment. Use calculator or data_analysis instead and do not claim Python succeeded.'
      );
    }
    const parsed = pythonInputSchema.parse(args);
    return runPythonSandboxed(parsed.code, parsed.timeoutSec);
  },
};
