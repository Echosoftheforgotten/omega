import { z } from 'zod';
import { create, all, type MathJsStatic } from 'mathjs';
import type { ToolDefinition } from './types';

// Safe mathjs instance without dynamic eval side-effects or unsafe import/createUnit overrides
const math: MathJsStatic = create(all, {});
const limitedEvaluate = math.evaluate;

// Disable unsafe mutating functions in mathjs scope
const BLOCKED_MATH_IDENTIFIERS = /\b(import|createUnit|evaluate|parse|simplify|derivative)\s*\(/i;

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
  mode: 'expression' | 'exact_mod_pow' | 'unit_convert';
  expression?: string;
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
      input: `${input.value} ${input.fromUnit}`,
      toUnit: input.toUnit,
      result: converted,
      formatted: `${converted} ${input.toUnit}`,
    };
  }

  const expr = (input.expression || '').trim();
  if (!expr) throw new Error('Expression is required.');
  if (expr.length > 400) throw new Error('Expression exceeds 400 character limit.');
  if (BLOCKED_MATH_IDENTIFIERS.test(expr)) {
    throw new Error('Expression contains a disallowed function identifier.');
  }

  const result = limitedEvaluate(expr);
  if (typeof result === 'number') {
    if (Number.isNaN(result)) throw new Error('Result is undefined (NaN).');
    if (!Number.isFinite(result)) throw new Error('Division by zero or numeric overflow (Infinity).');
  }
  const formatted = math.format(result, { precision: 14 });
  return {
    mode: 'expression',
    expression: expr,
    result: formatted,
    exact: typeof result === 'bigint' || Number.isInteger(result),
  };
}

const calcInputSchema = z.object({
  mode: z.enum(['expression', 'exact_mod_pow', 'unit_convert']).default('expression'),
  expression: z.string().max(400).optional(),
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
    'Evaluates mathematical expressions, exact modular exponentiation (BigInt), and physical unit conversions accurately. Detects division by zero and overflow.',
  permission: 'safe_read',
  timeoutMs: 3000,
  inputSchema: calcInputSchema,
  declaration: {
    name: 'calculator',
    description:
      'Perform accurate arithmetic, scientific calculations, algebra evaluation, exact modular exponentiation, or unit conversions. Always use this tool for non-trivial numerical calculations instead of guessing.',
    parameters: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['expression', 'exact_mod_pow', 'unit_convert'],
          description: 'Calculation mode. Use "expression" for arithmetic/trigonometry/logs/factorials, "exact_mod_pow" for (base^exponent mod modulus), or "unit_convert" for units.',
        },
        expression: { type: 'string', description: 'Mathematical expression, e.g. "(17^5 + 23) / 7" or "sin(pi/6) + sqrt(2)".' },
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
