import type { ToolExecution } from '../types';

export interface CalculatorBatchItem {
  index: number;
  label: string;
  expression: string;
  result: string;
  exact?: boolean;
}

export interface ToolExecutionSummaryMeta {
  badgeLabel: string;
  badgeTone: 'ok' | 'warn' | 'error';
  verificationLabel: string | null;
  batchItems: CalculatorBatchItem[] | null;
  batchTotal: string | null;
  singleExpression: { expression: string; result: string; precisionMode?: string } | null;
}

export function describeToolExecution(execution: ToolExecution): ToolExecutionSummaryMeta {
  const out = (execution.output && typeof execution.output === 'object' ? execution.output : null) as Record<
    string,
    unknown
  > | null;

  if (execution.status !== 'ok') {
    const isUnavailable = Boolean(execution.errorMessage && /PYTHON_UNAVAILABLE|ENOENT/i.test(execution.errorMessage));
    return {
      badgeLabel: isUnavailable
        ? 'Unavailable'
        : execution.status === 'timeout'
          ? 'Timed out'
          : execution.status === 'denied'
            ? 'Blocked'
            : 'Failed',
      badgeTone: 'error',
      verificationLabel: isUnavailable ? 'Runtime unavailable (not executed)' : 'Execution failed',
      batchItems: null,
      batchTotal: null,
      singleExpression: null,
    };
  }

  if (execution.toolName === 'python_compute' && out) {
    const timedOut = Boolean(out.timedOut);
    const exitCode = typeof out.exitCode === 'number' ? out.exitCode : null;
    if (timedOut) {
      return {
        badgeLabel: 'Timed out',
        badgeTone: 'error',
        verificationLabel: 'Python timed out before completion',
        batchItems: null,
        batchTotal: null,
        singleExpression: null,
      };
    }
    if (exitCode !== null && exitCode !== 0) {
      return {
        badgeLabel: `Exit ${exitCode}`,
        badgeTone: 'error',
        verificationLabel: 'Python exited with an error',
        batchItems: null,
        batchTotal: null,
        singleExpression: null,
      };
    }
    return {
      badgeLabel: 'Exit 0',
      badgeTone: 'ok',
      verificationLabel: 'Executed in isolated Python sandbox',
      batchItems: null,
      batchTotal: null,
      singleExpression: null,
    };
  }

  if (execution.toolName === 'calculator' && out) {
    const kind = typeof out.verificationKind === 'string' ? out.verificationKind : typeof out.mode === 'string' ? out.mode : '';
    if (kind === 'batch_individual' && Array.isArray(out.items)) {
      const batchItems: CalculatorBatchItem[] = out.items
        .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object'))
        .map((it, idx) => ({
          index: typeof it.index === 'number' ? it.index : idx + 1,
          label: typeof it.label === 'string' ? it.label : `Term ${idx + 1}`,
          expression: String(it.expression ?? ''),
          result: String(it.result ?? ''),
          exact: typeof it.exact === 'boolean' ? it.exact : undefined,
        }));
      const batchTotal = typeof out.total === 'string' ? out.total : null;
      return {
        badgeLabel: `${batchItems.length} verified`,
        badgeTone: 'ok',
        verificationLabel: batchTotal
          ? `Batch verification (${batchItems.length} individual terms + exact sum)`
          : `Batch verification (${batchItems.length} individual terms)`,
        batchItems,
        batchTotal,
        singleExpression: null,
      };
    }
    if (kind === 'combined_expression') {
      return {
        badgeLabel: 'Combined expr',
        badgeTone: 'ok',
        verificationLabel: 'Combined-expression verification (does not verify unsubmitted intermediate steps individually)',
        batchItems: null,
        batchTotal: null,
        singleExpression: {
          expression: String(out.expression ?? execution.input?.expression ?? ''),
          result: String(out.result ?? ''),
          precisionMode: typeof out.precisionMode === 'string' ? out.precisionMode : undefined,
        },
      };
    }
    if (kind === 'single_expression' || kind === 'expression') {
      return {
        badgeLabel: 'Verified',
        badgeTone: 'ok',
        verificationLabel: 'Individual expression verified',
        batchItems: null,
        batchTotal: null,
        singleExpression: {
          expression: String(out.expression ?? execution.input?.expression ?? ''),
          result: String(out.result ?? ''),
          precisionMode: typeof out.precisionMode === 'string' ? out.precisionMode : undefined,
        },
      };
    }
    if (kind === 'exact_mod_pow') {
      return {
        badgeLabel: 'Exact BigInt',
        badgeTone: 'ok',
        verificationLabel: 'Exact modular exponentiation verified',
        batchItems: null,
        batchTotal: null,
        singleExpression: null,
      };
    }
    if (kind === 'unit_convert') {
      return {
        badgeLabel: 'Converted',
        badgeTone: 'ok',
        verificationLabel: 'Unit conversion verified',
        batchItems: null,
        batchTotal: null,
        singleExpression: null,
      };
    }
  }

  return {
    badgeLabel: 'Completed',
    badgeTone: 'ok',
    verificationLabel: null,
    batchItems: null,
    batchTotal: null,
    singleExpression: null,
  };
}

export function summarizeTurnToolVerification(executions: ToolExecution[]): {
  total: number;
  succeeded: number;
  failed: number;
  individualCalcs: number;
  combinedCalcs: number;
  summaryLine: string;
} {
  let succeeded = 0;
  let failed = 0;
  let individualCalcs = 0;
  let combinedCalcs = 0;

  for (const exec of executions) {
    const meta = describeToolExecution(exec);
    if (meta.badgeTone === 'error') {
      failed++;
      continue;
    }
    succeeded++;
    if (exec.toolName === 'calculator' && exec.output && typeof exec.output === 'object') {
      const out = exec.output as Record<string, unknown>;
      if (out.verificationKind === 'batch_individual' && Array.isArray(out.items)) {
        individualCalcs += out.items.length;
        if (out.sumResults) combinedCalcs += 1;
      } else if (out.verificationKind === 'combined_expression') {
        combinedCalcs += 1;
      } else if (
        out.verificationKind === 'single_expression' ||
        out.verificationKind === 'exact_mod_pow' ||
        out.verificationKind === 'unit_convert'
      ) {
        individualCalcs += 1;
      }
    }
  }

  const parts: string[] = [`Tool trace: ${succeeded}/${executions.length} succeeded`];
  if (failed > 0) parts.push(`${failed} failed/unavailable`);
  if (individualCalcs > 0 || combinedCalcs > 0) {
    const calcParts: string[] = [];
    if (individualCalcs > 0) calcParts.push(`${individualCalcs} individual`);
    if (combinedCalcs > 0) calcParts.push(`${combinedCalcs} combined`);
    parts.push(`calc: ${calcParts.join(' + ')} verified`);
  }

  return {
    total: executions.length,
    succeeded,
    failed,
    individualCalcs,
    combinedCalcs,
    summaryLine: parts.join(' · '),
  };
}
