import { z } from 'zod';
import { create, all, type MathJsStatic } from 'mathjs';
import type { ToolDefinition } from './types';

// Safe mathjs instance without dynamic eval side-effects or unsafe import/createUnit overrides
const math: MathJsStatic = create(all, {});
const bigMath: MathJsStatic = create(all, { number: 'BigNumber', precision: 64 });
const limitedEvaluate = math.evaluate;

// Disable unsafe mutating functions in mathjs scope
const BLOCKED_MATH_IDENTIFIERS = /\b(import|createUnit|evaluate|parse|simplify|derivative)\s*\(/i;

const PURE_DECIMAL_ARITH_RE = /^[0-9+\-*/().\s^]+$/;

function evaluateExpressionClean(expr: string): { result: string; numericValue: string | null; exact: boolean; precisionMode: 'bignumber' | 'float' } {
  const trimmed = expr.trim();
  if (!trimmed) throw new Error('Expression is required.');
  if (trimmed.length > 400) throw new Error('Expression exceeds 400 character limit.');
  if (BLOCKED_MATH_IDENTIFIERS.test(trimmed)) {
    throw new Error('Expression contains a disallowed function identifier.');
  }

  // Prefer BigNumber precision for pure decimal arithmetic so sums like 0.0108 + ... + 0.0133 are exact (0.1073)
  if (PURE_DECIMAL_ARITH_RE.test(trimmed)) {
    try {
      const bnResult = bigMath.evaluate(trimmed);
      if (bnResult && typeof bnResult === 'object' && 'isFinite' in bnResult) {
        const isFin = typeof (bnResult as { isFinite: () => boolean }).isFinite === 'function'
          ? (bnResult as { isFinite: () => boolean }).isFinite()
          : true;
        const isNaNVal = typeof (bnResult as { isNaN: () => boolean }).isNaN === 'function'
          ? (bnResult as { isNaN: () => boolean }).isNaN()
          : false;
        if (isNaNVal) throw new Error('Result is undefined (NaN).');
        if (!isFin) throw new Error('Division by zero or numeric overflow (Infinity).');
        const formatted = bigMath.format(bnResult, { notation: 'auto', precision: 20 });
        const isInt = typeof (bnResult as { isInteger?: () => boolean }).isInteger === 'function'
          ? Boolean((bnResult as { isInteger: () => boolean }).isInteger())
          : false;
        return {
          result: formatted,
          numericValue: String(bnResult),
          exact: isInt || !/[eE]/.test(formatted),
          precisionMode: 'bignumber',
        };
      }
    } catch (err) {
      if (err instanceof Error && /zero|overflow|NaN/i.test(err.message)) {
        throw err;
      }
      // Fall back to standard evaluator for expressions BigNumber can't handle
    }
  }

  const result = limitedEvaluate(trimmed);
  if (typeof result === 'number') {
    if (Number.isNaN(result)) throw new Error('Result is undefined (NaN).');
    if (!Number.isFinite(result)) throw new Error('Division by zero or numeric overflow (Infinity).');
  }
  const formatted = math.format(result, { precision: 14 });
  return {
    result: formatted,
    numericValue: typeof result === 'number' && Number.isFinite(result) ? String(result) : null,
    exact: typeof result === 'bigint' || (typeof result === 'number' && Number.isInteger(result)),
    precisionMode: 'float',
  };
}

export function classifyCalculatorExpression(expr: string): 'combined_expression' | 'single_expression' {
  const cleaned = expr.replace(/\s+/g, '');
  // Count binary addition/subtraction/multiplication/division operators (excluding leading unary minus)
  const ops = cleaned.slice(1).match(/[+\-*/]/g) ?? [];
  return ops.length >= 2 ? 'combined_expression' : 'single_expression';
}

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  if (mod === 0n) throw new Error('Division by zero: modulus cannot be zero.');
  if (mod < 0n) throw new Error('Modulus must be positive.');
  if (exp < 0n) throw new Error('Negative exponent is not supported for integer modPow.');
  let result = 1n;
  let b = ((base % mod) + mod) % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % mod;
    e >>= 1n;
    b = (b * b) % mod;
  }
  return result;
}

export function runCalculator(input: {
  mode: 'expression' | 'batch' | 'exact_mod_pow' | 'unit_convert';
  expression?: string;
  expressions?: Array<{ label?: string; expression: string }>;
  sumResults?: boolean;
  base?: string;
  exponent?: string;
  modulus?: string;
  value?: number;
  fromUnit?: string;
  toUnit?: string;
}): Record<string, unknown> {
  if (input.mode === 'exact_mod_pow') {
    if (!input.base || !input.exponent || !input.modulus) {
      throw new Error('base, exponent, and modulus integer strings are required for exact_mod_pow.');
    }
    const b = BigInt(input.base);
    const e = BigInt(input.exponent);
    const m = BigInt(input.modulus);
    if (e > 10_000_000n) {
      throw new Error('Exponent exceeds safe limit.');
    }
    const result = modPow(b, e, m);
    return {
      mode: 'exact_mod_pow',
      verificationKind: 'exact_mod_pow',
      input: { base: b.toString(), exponent: e.toString(), modulus: m.toString() },
      result: result.toString(),
      exact: true,
    };
  }

  if (input.mode === 'unit_convert') {
    if (typeof input.value !== 'number' || !input.fromUnit || !input.toUnit) {
      throw new Error('value, fromUnit, and toUnit are required for unit_convert.');
    }
    const converted = math.unit(input.value, input.fromUnit).toNumber(input.toUnit);
    if (!Number.isFinite(converted)) {
      throw new Error('Unit conversion yielded a non-finite value.');
    }
    return {
      mode: 'unit_convert',
      verificationKind: 'unit_convert',
      input: `${input.value} ${input.fromUnit}`,
      toUnit: input.toUnit,
      result: converted,
      formatted: `${converted} ${input.toUnit}`,
    };
  }

  if (input.mode === 'batch') {
    const items = input.expressions ?? [];
    if (items.length === 0) {
      throw new Error('expressions array with at least 1 item is required for batch mode.');
    }
    const results = items.map((entry, idx) => {
      const evaluated = evaluateExpressionClean(entry.expression);
      return {
        index: idx + 1,
        label: entry.label?.trim() || `Term ${idx + 1}`,
        expression: entry.expression.trim(),
        result: evaluated.result,
        exact: evaluated.exact,
        precisionMode: evaluated.precisionMode,
      };
    });

    const out: Record<string, unknown> = {
      mode: 'batch',
      verificationKind: 'batch_individual',
      verifiedCount: results.length,
      items: results,
    };

    if (input.sumResults) {
      const sumExpr = results.map((r) => `(${r.result})`).join(' + ');
      const totalEval = evaluateExpressionClean(sumExpr);
      out.sumResults = true;
      out.total = totalEval.result;
      out.totalPrecisionMode = totalEval.precisionMode;
    }

    return out;
  }

  const expr = (input.expression || '').trim();
  const evaluated = evaluateExpressionClean(expr);
  return {
    mode: 'expression',
    verificationKind: classifyCalculatorExpression(expr),
    expression: expr,
    result: evaluated.result,
    exact: evaluated.exact,
    precisionMode: evaluated.precisionMode,
  };
}

const calcInputSchema = z.object({
  mode: z.enum(['expression', 'batch', 'exact_mod_pow', 'unit_convert']).default('expression'),
  expression: z.string().max(400).optional(),
  expressions: z
    .array(
      z.object({
        label: z.string().max(80).optional(),
        expression: z.string().min(1).max(400),
      })
    )
    .min(1)
    .max(20)
    .optional(),
  sumResults: z.boolean().optional(),
  base: z.string().regex(/^-?\d+$/).optional(),
  exponent: z.string().regex(/^\d+$/).optional(),
  modulus: z.string().regex(/^[1-9]\d*$/).optional(),
  value: z.number().finite().optional(),
  fromUnit: z.string().max(40).optional(),
  toUnit: z.string().max(40).optional(),
});

export const calculatorTool: ToolDefinition = {
  id: 'calculator',
  name: 'calculator',
  description:
    'Evaluates mathematical expressions with high-precision decimal arithmetic (BigNumber), batch-verifies individual terms with optional exact sum, exact modular exponentiation (BigInt), and physical unit conversions.',
  permission: 'safe_read',
  timeoutMs: 3000,
  inputSchema: calcInputSchema,
  declaration: {
    name: 'calculator',
    description:
      'Perform exact arithmetic, high-precision decimal sums, batch verification of multiple intermediate terms, scientific calculations, exact modular exponentiation, or unit conversions. ALWAYS use mode="batch" (with sumResults=true when adding terms) whenever you display multiple intermediate calculations and their total—never sum decimals mentally.',
    parameters: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['expression', 'batch', 'exact_mod_pow', 'unit_convert'],
          description:
            'Use "batch" to verify every individual term (and optional sumResults=true total) in one call, "expression" for a single/combined formula, "exact_mod_pow" for (base^exponent mod modulus), or "unit_convert" for units.',
        },
        expression: { type: 'string', description: 'Mathematical expression, e.g. "(17^5 + 23) / 7" or "0.0108 + 0.0228 + 0.0028".' },
        expressions: {
          type: 'array',
          description: 'List of 1-20 labeled expressions to verify individually in mode="batch".',
          items: {
            type: 'object',
            properties: {
              label: { type: 'string', description: 'Optional label, e.g. "Case A".' },
              expression: { type: 'string', description: 'Expression to evaluate.' },
            },
            required: ['expression'],
          },
        },
        sumResults: {
          type: 'boolean',
          description: 'When true in mode="batch", also returns the exact high-precision sum of all verified item results.',
        },
        base: { type: 'string', description: 'Integer string base for exact_mod_pow.' },
        exponent: { type: 'string', description: 'Non-negative integer string exponent for exact_mod_pow.' },
        modulus: { type: 'string', description: 'Positive integer string modulus for exact_mod_pow.' },
        value: { type: 'number', description: 'Numeric value for unit_convert.' },
        fromUnit: { type: 'string', description: 'Source unit, e.g. "km", "lb", "degC".' },
        toUnit: { type: 'string', description: 'Target unit, e.g. "mile", "kg", "degF".' },
      },
      required: ['mode'],
    },
  },
  async execute(args) {
    const parsed = calcInputSchema.parse(args);
    return runCalculator(parsed);
  },
};
