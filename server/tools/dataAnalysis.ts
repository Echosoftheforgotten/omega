import { z } from 'zod';
import type { ToolDefinition } from './types';

export function parseCsvRows(csvText: string): { headers: string[]; rows: string[][] } {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    const next = csvText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || (ch === '\r' && next === '\n')) {
      if (ch === '\r') i++;
      row.push(cell.trim());
      if (row.some((v) => v.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\r') {
      row.push(cell.trim());
      if (row.some((v) => v.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((v) => v.length > 0)) rows.push(row);

  if (rows.length === 0) return { headers: [], rows: [] };
  const headers = rows[0];
  return { headers, rows: rows.slice(1) };
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  if (sorted[base + 1] !== undefined) {
    return sorted[base] + rest * (sorted[base + 1] - sorted[base]);
  }
  return sorted[base];
}

export function analyzeCsv(csvText: string): Record<string, unknown> {
  const { headers, rows } = parseCsvRows(csvText);
  if (headers.length === 0) {
    throw new Error('CSV appears empty or contains no headers.');
  }

  const columns = headers.map((header, idx) => {
    const rawValues = rows.map((r) => (idx < r.length ? r[idx] : ''));
    const nonEmpty = rawValues.filter((v) => v !== '');
    const numeric = nonEmpty
      .map((v) => Number(v.replace(/,/g, '')))
      .filter((n) => Number.isFinite(n));

    const isNumeric = nonEmpty.length > 0 && numeric.length / nonEmpty.length >= 0.8;
    if (isNumeric) {
      const sorted = [...numeric].sort((a, b) => a - b);
      const sum = numeric.reduce((a, b) => a + b, 0);
      const mean = sum / numeric.length;
      const variance = numeric.reduce((a, b) => a + (b - mean) ** 2, 0) / numeric.length;
      return {
        name: header,
        type: 'numeric',
        count: numeric.length,
        missing: rawValues.length - numeric.length,
        min: sorted[0],
        q1: Number(quantile(sorted, 0.25).toFixed(6)),
        median: Number(quantile(sorted, 0.5).toFixed(6)),
        q3: Number(quantile(sorted, 0.75).toFixed(6)),
        max: sorted[sorted.length - 1],
        mean: Number(mean.toFixed(6)),
        stddev: Number(Math.sqrt(variance).toFixed(6)),
        sum: Number(sum.toFixed(6)),
      };
    }

    const freq = new Map<string, number>();
    for (const v of nonEmpty) freq.set(v, (freq.get(v) || 0) + 1);
    const topValues = Array.from(freq.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([value, count]) => ({ value, count }));

    return {
      name: header,
      type: 'categorical',
      count: nonEmpty.length,
      missing: rawValues.length - nonEmpty.length,
      uniqueCount: freq.size,
      topValues,
    };
  });

  return {
    rowCount: rows.length,
    columnCount: headers.length,
    columns,
    previewRows: rows.slice(0, 5),
  };
}

const dataInputSchema = z.object({
  csv: z.string().min(1).max(200_000),
});

export const dataAnalysisTool: ToolDefinition = {
  id: 'data_analysis',
  name: 'data_analysis',
  description: 'Parses CSV data and computes descriptive statistics (mean, median, quartiles, min, max, stddev, missing counts, and categorical frequencies).',
  permission: 'safe_read',
  timeoutMs: 3000,
  inputSchema: dataInputSchema,
  declaration: {
    name: 'data_analysis',
    description: 'Analyze structured CSV text to compute exact column types, summary statistics (mean, median, stddev, quartiles, sum, min, max), missing value counts, and categorical value counts.',
    parameters: {
      type: 'object',
      properties: {
        csv: { type: 'string', description: 'Raw CSV text including header row.' },
      },
      required: ['csv'],
    },
  },
  async execute(args) {
    const parsed = dataInputSchema.parse(args);
    return analyzeCsv(parsed.csv);
  },
};
