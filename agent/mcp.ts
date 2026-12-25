import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, GetPromptRequestSchema, ListPromptsRequestSchema, ListResourcesRequestSchema, ListToolsRequestSchema, ReadResourceRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { Gate } from '../src/agent/gate';
import { OPS, RESOURCES } from '../src/agent/ops';
import { inputSchema, RULES } from '../src/agent/spec';
import { AgentError } from '../src/agent/types';

export const PROMPTS = [
  { name: 'monthly_review', description: 'Go through the portfolio: what changed, what is coming, what needs attention', arguments: [], text: () => 'Review my BharatWealth portfolio. Read get_summary, get_upcoming for 45 days, and get_insights. Tell me net worth, what is due, and what needs attention. Say which prices are old. Do not recommend buying or selling anything.' },
  { name: 'import_statement', description: 'Import a CAS, broker file or fund email safely', arguments: [{ name: 'file', description: 'Path or name of the statement', required: true }], text: (a: Record<string, string>) => `Import the statement "${a.file}" into BharatWealth. Run import_document with dry_run first and show me what would be added, every warning, and any lines that could not be read. Only import after I agree, then remind me to approve it in the app.` },
  { name: 'tax_check', description: 'Capital gains so far this year, and exemption left', arguments: [{ name: 'fy', description: 'Starting year, such as 2026', required: false }], text: (a: Record<string, string>) => `Use get_tax_estimate${a.fy ? ` with fy ${a.fy}` : ''} and explain my realised gains, likely tax and unused exemption in plain words. Mention that this is an estimate.` },
];
export function createMcp(gate: Gate, token: string | null, version: string): Server {
  const server = new Server({ name: 'bharatwealth', version }, { capabilities: { tools: {}, resources: {}, prompts: {} }, instructions: `BharatWealth tracks a family's Indian investments on this computer.\n${RULES}` });
  const caller = () => ({ token, agent: server.getClientVersion()?.name, channel: 'mcp' as const });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: OPS.map((o) => { const s = inputSchema(o); return { name: o.name, title: o.title, description: o.description, inputSchema: { ...s, type: 'object' as const, properties: { ...s.properties, ...(o.plan ? { dry_run: { type: 'boolean', default: false, description: 'Show what would change without changing it' }, idempotency_key: { type: 'string', maxLength: 120, description: 'Reuse the same key when retrying' } } : {}) } }, annotations: { title: o.title, readOnlyHint: !o.plan, destructiveHint: o.level === 'full', idempotentHint: !o.plan, openWorldHint: false } }; }) }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const { dry_run, idempotency_key, ...input } = (params.arguments ?? {}) as Record<string, unknown>;
    try {
      if (dry_run !== undefined && typeof dry_run !== 'boolean') throw new AgentError('invalid', 'dry_run must be true or false');
      if (idempotency_key !== undefined && typeof idempotency_key !== 'string') throw new AgentError('invalid', 'idempotency_key must be text');
      const r = await gate.call(params.name, input, caller(), { dryRun: dry_run === true, idempotencyKey: idempotency_key }), out = r.status === 'done' && !r.changes ? r.data : r;
      return { content: [{ type: 'text' as const, text: JSON.stringify(out) }], structuredContent: out && typeof out === 'object' && !Array.isArray(out) ? (out as Record<string, unknown>) : { result: out } };
    } catch (e) { const x = e instanceof AgentError ? e : new AgentError('internal', 'Something went wrong inside BharatWealth'); return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify({ error: { code: x.code, message: x.message, details: x.details } }) }] }; }
  });
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({ resources: RESOURCES.map((r) => ({ uri: r.uri, name: r.name, mimeType: 'application/json' })) }));
  server.setRequestHandler(ReadResourceRequestSchema, async ({ params }) => { const r = RESOURCES.find((x) => x.uri === params.uri); if (!r) throw new Error('No such resource'); const o = await gate.call(r.op, {}, caller()); return { contents: [{ uri: r.uri, mimeType: 'application/json', text: JSON.stringify(o.status === 'done' ? o.data : o) }] }; });
  server.setRequestHandler(ListPromptsRequestSchema, async () => ({ prompts: PROMPTS.map(({ text: _t, ...p }) => p) }));
  server.setRequestHandler(GetPromptRequestSchema, async ({ params }) => { const p = PROMPTS.find((x) => x.name === params.name); if (!p) throw new Error('No such prompt'); for (const a of p.arguments) if (a.required && !params.arguments?.[a.name]) throw new Error(`Missing argument: ${a.name}`); return { description: p.description, messages: [{ role: 'user' as const, content: { type: 'text' as const, text: p.text(params.arguments ?? {}) } }] }; });
  return server;
}
