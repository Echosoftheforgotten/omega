import type { z } from 'zod';
import type { ToolDeclaration } from '../types';

export interface ToolContext {
  userId: string;
  conversationId?: string;
  requestId?: string;
  allowPython?: boolean;
  allowNetwork?: boolean;
}

export interface ToolDefinition {
  id: string;
  name: string;
  description: string;
  permission: 'safe_read' | 'sandbox_exec' | 'network_read';
  timeoutMs: number;
  declaration: ToolDeclaration;
  inputSchema: z.ZodTypeAny;
  execute: (args: unknown, ctx: ToolContext) => Promise<unknown>;
}
