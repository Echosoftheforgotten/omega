import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { config } from '../config';
import type { ToolDefinition } from './types';

const pythonInputSchema = z.object({
  code: z.string().min(1).max(8000),
  timeoutSec: z.number().min(0.5).max(5).default(4),
});

const BLOCKED_PYTHON_IMPORTS = /\b(os|subprocess|socket|urllib|http|requests|shutil|pathlib|ctypes|multiprocessing|signal|pty|fcntl)\b/;

export async function runPythonSandboxed(code: string, timeoutSec = 4): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  sandboxNotes: string;
}> {
  if (!config.enablePythonTool) {
    throw new Error('Python execution tool is disabled by server configuration.');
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

  const start = Date.now();
  try {
    return await new Promise((resolve) => {
      execFile(
        'python3',
        ['-I', scriptPath],
        {
          cwd: tmpDir,
          timeout: Math.round(timeoutSec * 1000),
          maxBuffer: 128 * 1024,
          env: { PYTHONDONTWRITEBYTECODE: '1', LC_ALL: 'C.UTF-8' },
          killSignal: 'SIGKILL',
        },
        (error, stdout, stderr) => {
          const durationMs = Date.now() - start;
          const timedOut = Boolean((error as { killed?: boolean } | null)?.killed);
          const exitCode = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
          resolve({
            stdout: String(stdout || '').slice(0, 12_000),
            stderr: String(stderr || (error && !timedOut ? error.message : '')).slice(0, 4_000),
            exitCode: timedOut ? null : exitCode,
            timedOut,
            durationMs,
            sandboxNotes: 'Executed with python3 -I, stripped env, temp cwd, RLIMIT_CPU=4s, RLIMIT_AS=256MB, open()/input() disabled, and import restrictions.',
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
    'Executes restricted Python 3.11 code for combinatorics, dynamic programming, algorithms, statistics, and numerical verification. OS, filesystem, and network access are blocked.',
  permission: 'sandbox_exec',
  timeoutMs: 6000,
  inputSchema: pythonInputSchema,
  declaration: {
    name: 'python_compute',
    description:
      'Execute Python 3.11 code in a restricted compute sandbox to verify algorithms, combinatorics, dynamic programming, number theory, or numerical calculations. Always print final results. Filesystem, OS, subprocess, and network imports are blocked.',
    parameters: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'Pure computational Python 3.11 script. Use print(...) to emit results.' },
        timeoutSec: { type: 'number', description: 'Timeout in seconds (0.5 to 5, default 4).' },
      },
      required: ['code'],
    },
  },
  async execute(args, ctx) {
    if (ctx.allowPython === false) {
      throw new Error('Python execution tool is disabled for this request.');
    }
    const parsed = pythonInputSchema.parse(args);
    return runPythonSandboxed(parsed.code, parsed.timeoutSec);
  },
};
