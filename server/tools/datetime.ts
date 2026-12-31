import { z } from 'zod';
import type { ToolDefinition } from './types';

const datetimeInputSchema = z.object({
  mode: z.enum(['now', 'diff', 'add_days']).default('now'),
  timezone: z.string().max(64).default('UTC'),
  startDate: z.string().max(64).optional(),
  endDate: z.string().max(64).optional(),
  days: z.number().int().min(-36500).max(36500).optional(),
});

export function runDateTime(args: z.infer<typeof datetimeInputSchema>): Record<string, unknown> {
  if (args.mode === 'diff') {
    if (!args.startDate || !args.endDate) {
      throw new Error('startDate and endDate ISO strings are required for diff mode.');
    }
    const a = new Date(args.startDate);
    const b = new Date(args.endDate);
    if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) {
      throw new Error('Invalid date format. Use ISO 8601 strings such as 2026-12-30.');
    }
    const diffMs = b.getTime() - a.getTime();
    return {
      mode: 'diff',
      startDate: a.toISOString(),
      endDate: b.toISOString(),
      diffMilliseconds: diffMs,
      diffSeconds: diffMs / 1000,
      diffHours: diffMs / 3_600_000,
      diffDays: diffMs / 86_400_000,
    };
  }

  if (args.mode === 'add_days') {
    const base = args.startDate ? new Date(args.startDate) : new Date();
    if (Number.isNaN(base.getTime())) throw new Error('Invalid startDate.');
    const delta = args.days ?? 0;
    const result = new Date(base.getTime() + delta * 86_400_000);
    return {
      mode: 'add_days',
      startDate: base.toISOString(),
      daysAdded: delta,
      resultIso: result.toISOString(),
      dayOfWeekUtc: result.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' }),
    };
  }

  const now = new Date();
  let formatted = now.toISOString();
  let resolvedTz = 'UTC';
  try {
    formatted = new Intl.DateTimeFormat('en-US', {
      timeZone: args.timezone || 'UTC',
      dateStyle: 'full',
      timeStyle: 'long',
    }).format(now);
    resolvedTz = args.timezone || 'UTC';
  } catch {
    throw new Error(`Invalid IANA timezone: "${args.timezone}".`);
  }

  const year = now.getUTCFullYear();
  const isLeapYear = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return {
    mode: 'now',
    isoUtc: now.toISOString(),
    unixSeconds: Math.floor(now.getTime() / 1000),
    timezone: resolvedTz,
    formatted,
    isLeapYear,
  };
}

export const dateTimeTool: ToolDefinition = {
  id: 'datetime',
  name: 'datetime',
  description: 'Returns current date/time in any IANA timezone, computes date differences, or performs calendar day offsets.',
  permission: 'safe_read',
  timeoutMs: 2000,
  inputSchema: datetimeInputSchema,
  declaration: {
    name: 'datetime',
    description: 'Get the current date and time in a specified timezone, compute exact differences between two dates, or add/subtract calendar days.',
    parameters: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['now', 'diff', 'add_days'] },
        timezone: { type: 'string', description: 'IANA timezone identifier, e.g. "UTC", "America/Los_Angeles", "Europe/London".' },
        startDate: { type: 'string', description: 'ISO 8601 date string for diff or add_days.' },
        endDate: { type: 'string', description: 'ISO 8601 date string for diff.' },
        days: { type: 'integer', description: 'Integer number of days to add (negative to subtract) for add_days.' },
      },
      required: ['mode'],
    },
  },
  async execute(args) {
    return runDateTime(datetimeInputSchema.parse(args));
  },
};
