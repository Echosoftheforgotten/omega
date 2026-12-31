import { getDb, newId, recordAuditLog } from '../db';
import type { ToolDeclaration, ToolExecutionRecord } from '../types';
import { calculatorTool } from './calculator';
import { dataAnalysisTool } from './dataAnalysis';
import { dateTimeTool } from './datetime';
import { documentTool } from './documentTool';
import { publicResearchTool } from './publicResearch';
import { pythonTool } from './pythonRunner';
import type { ToolContext, ToolDefinition } from './types';
import { webFetchTool } from './webResearch';

const TOOLS: ToolDefinition[] = [
  calculatorTool,
  dateTimeTool,
  pythonTool,
  dataAnalysisTool,
  documentTool,
  publicResearchTool,
  webFetchTool,
];

const TOOL_MAP = new Map<string, ToolDefinition>(TOOLS.map((t) => [t.name, t]));

export function listToolsMetadata() {
  return TOOLS.map((t) => ({
    id: t.id,
    name: t.name,
    description: t.description,
    permission: t.permission,
    timeoutMs: t.timeoutMs,
  }));
}

export function getToolDeclarations(enabledIds?: string[]): ToolDeclaration[] {
  if (!enabledIds) return TOOLS.map((t) => t.declaration);
  const allowed = new Set(enabledIds);
  return TOOLS.filter((t) => allowed.has(t.id)).map((t) => t.declaration);
}

export async function executeRegisteredTool(
  toolName: string,
  rawArgs: unknown,
  ctx: ToolContext,
  enabledIds?: string[]
): Promise<ToolExecutionRecord> {
  const execId = newId('tex');
  const start = Date.now();
  const tool = TOOL_MAP.get(toolName);

  const persist = (rec: ToolExecutionRecord) => {
    try {
      getDb()
        .prepare(
          `INSERT INTO tool_executions
           (id, user_id, conversation_id, request_id, tool_name, input_json, output_json, status, duration_ms, error_message, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          rec.id,
          ctx.userId,
          ctx.conversationId ?? null,
          ctx.requestId ?? null,
          rec.toolName,
          JSON.stringify(rec.input).slice(0, 10_000),
          JSON.stringify(rec.output ?? null).slice(0, 20_000),
          rec.status,
          rec.durationMs,
          rec.errorMessage ?? null,
          new Date().toISOString()
        );
    } catch {
      // Do not fail tool return if logging fails
    }
    recordAuditLog({
      userId: ctx.userId,
      action: `tool:${toolName}`,
      resourceType: 'tool',
      resourceId: rec.id,
      outcome: rec.status === 'ok' ? 'ok' : rec.status === 'denied' ? 'denied' : 'error',
      details: { durationMs: rec.durationMs, status: rec.status },
    });
  };

  if (!tool) {
    const rec: ToolExecutionRecord = {
      id: execId,
      toolName,
      input: (rawArgs && typeof rawArgs === 'object' ? rawArgs : {}) as Record<string, unknown>,
      output: null,
      status: 'denied',
      durationMs: Date.now() - start,
      errorMessage: `Unknown tool "${toolName}". Only registered tools may be executed.`,
    };
    persist(rec);
    return rec;
  }

  if (enabledIds && !enabledIds.includes(tool.id)) {
    const rec: ToolExecutionRecord = {
      id: execId,
      toolName,
      input: (rawArgs && typeof rawArgs === 'object' ? rawArgs : {}) as Record<string, unknown>,
      output: null,
      status: 'denied',
      durationMs: Date.now() - start,
      errorMessage: `Tool "${toolName}" is not enabled for this request.`,
    };
    persist(rec);
    return rec;
  }

  const parsedInput = tool.inputSchema.safeParse(rawArgs ?? {});
  if (!parsedInput.success) {
    const rec: ToolExecutionRecord = {
      id: execId,
      toolName,
      input: (rawArgs && typeof rawArgs === 'object' ? rawArgs : {}) as Record<string, unknown>,
      output: null,
      status: 'error',
      durationMs: Date.now() - start,
      errorMessage: `Invalid arguments: ${parsedInput.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
    };
    persist(rec);
    return rec;
  }

  try {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const output = await Promise.race([
      tool.execute(parsedInput.data, ctx),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Tool execution timed out after ${tool.timeoutMs}ms`)), tool.timeoutMs);
      }),
    ]);
    if (timer) clearTimeout(timer);

    const rec: ToolExecutionRecord = {
      id: execId,
      toolName,
      input: parsedInput.data as Record<string, unknown>,
      output,
      status: 'ok',
      durationMs: Date.now() - start,
    };
    persist(rec);
    return rec;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const status = /timed out/i.test(message) ? 'timeout' : 'error';
    const rec: ToolExecutionRecord = {
      id: execId,
      toolName,
      input: parsedInput.data as Record<string, unknown>,
      output: null,
      status,
      durationMs: Date.now() - start,
      errorMessage: message.slice(0, 500),
    };
    persist(rec);
    return rec;
  }
}
