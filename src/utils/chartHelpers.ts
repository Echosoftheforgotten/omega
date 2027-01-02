export interface ParsedCsvTable {
  headers: string[];
  rows: string[][];
}

export interface ChartSeries {
  labelColumn: string;
  valueColumn: string;
  points: Array<{ label: string; value: number }>;
  min: number;
  max: number;
  sum: number;
  mean: number;
}

export function parseCsvTableClient(csvText: string): ParsedCsvTable {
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

  if (rows.length < 2) return { headers: [], rows: [] };
  return { headers: rows[0], rows: rows.slice(1) };
}

function toFiniteNumber(raw: string): number | null {
  const cleaned = raw.replace(/[$,%\s,]/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export function extractChartableColumns(table: ParsedCsvTable): {
  labelColumns: string[];
  numericColumns: string[];
} {
  if (table.headers.length === 0 || table.rows.length === 0) {
    return { labelColumns: [], numericColumns: [] };
  }
  const labelColumns: string[] = [];
  const numericColumns: string[] = [];

  table.headers.forEach((header, colIdx) => {
    const nonEmpty = table.rows
      .map((r) => (colIdx < r.length ? r[colIdx].trim() : ''))
      .filter((v) => v.length > 0);
    if (nonEmpty.length === 0) return;
    const numericCount = nonEmpty.filter((v) => toFiniteNumber(v) !== null).length;
    if (numericCount / nonEmpty.length >= 0.8) {
      numericColumns.push(header);
    } else {
      labelColumns.push(header);
    }
  });

  if (labelColumns.length === 0 && table.headers.length > 0) {
    labelColumns.push(table.headers[0]);
  }
  return { labelColumns, numericColumns };
}

export function buildChartSeries(
  table: ParsedCsvTable,
  labelColumn: string,
  valueColumn: string,
  maxPoints = 24
): ChartSeries | null {
  const labelIdx = table.headers.indexOf(labelColumn);
  const valueIdx = table.headers.indexOf(valueColumn);
  if (labelIdx === -1 || valueIdx === -1) return null;

  const points: Array<{ label: string; value: number }> = [];
  for (let i = 0; i < table.rows.length; i++) {
    const r = table.rows[i];
    const num = toFiniteNumber(r[valueIdx] ?? '');
    if (num === null) continue;
    const rawLabel = (r[labelIdx] ?? '').trim();
    points.push({
      label: rawLabel || `Row ${i + 1}`,
      value: num,
    });
    if (points.length >= maxPoints) break;
  }

  if (points.length === 0) return null;
  const values = points.map((p) => p.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const sum = values.reduce((a, b) => a + b, 0);
  const mean = sum / values.length;

  return { labelColumn, valueColumn, points, min, max, sum, mean };
}

export function formatCompactNumber(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2).replace(/\.?0+$/, '')}B`;
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}M`;
  if (abs >= 10_000) return `${(n / 1_000).toFixed(1).replace(/\.?0+$/, '')}K`;
  if (Number.isInteger(n)) return String(n);
  return Number(n.toFixed(2)).toString();
}
