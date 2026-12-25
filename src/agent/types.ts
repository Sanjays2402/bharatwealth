import type { z } from 'zod';
import type { Repo } from '../db/repo';
import type { Stmt } from '../db/database';
import type { Holding, Tx } from '../domain/types';

export type Level = 'read' | 'create' | 'full';
export const RANK: Record<Level, number> = { read: 0, create: 1, full: 2 };
export type Channel = 'mcp' | 'http' | 'cli' | 'inbox';
export const SOURCE: Record<Channel, string> = { mcp: 'agent', http: 'api', cli: 'cli', inbox: 'import' };
export type Code = 'disabled' | 'unauthorized' | 'forbidden' | 'invalid' | 'not_found' | 'conflict' | 'rate_limited' | 'too_large' | 'internal';
export const STATUS: Record<Code, number> = { disabled: 403, unauthorized: 401, forbidden: 403, invalid: 422, not_found: 404, conflict: 409, rate_limited: 429, too_large: 413, internal: 500 };
export class AgentError extends Error { constructor(readonly code: Code, message: string, readonly details?: unknown) { super(message); } }

/** One line of the before-and-after shown to the person approving, and returned by dry runs. */
export interface Change { action: 'create' | 'update' | 'delete'; entity: string; id: string; label: string; fields: { field: string; before: unknown; after: unknown }[] }
export interface PlanResult { changes: Change[]; stmts: Stmt[]; result: unknown;
  /** What to queue for approval instead of the original input, so files and passwords are never stored. */
  queue?: { op: string; input: unknown } }
export interface OpCtx {
  repo: Repo; now: number; source: string;
  /** Same sequence every time for one action, so what was previewed is exactly what gets saved. */
  id(): string;
  /** Records planned earlier in the same request, so later items can refer to them. */
  staged: { holdings: Map<string, Holding>; txs: Tx[]; removed: Set<string>; profiles: Set<string> };
}
export interface Op {
  name: string; title: string; description: string; level: Level;
  input: z.ZodObject;
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE'; path: string; cli: string;
  /** Reads. */
  read?(c: OpCtx, i: any): Promise<unknown>;
  /** Writes describe themselves first; saving is a separate step nothing here can skip. */
  plan?(c: OpCtx, i: any): Promise<PlanResult>;
  /** Highest level needed for this particular input (bulk requests mix levels). */
  levelFor?(i: any): Level;
}
