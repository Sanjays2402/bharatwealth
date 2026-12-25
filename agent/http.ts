import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Gate, Outcome } from '../src/agent/gate';
import { OPS } from '../src/agent/ops';
import { inputSchema, openapi } from '../src/agent/spec';
import { AgentError, STATUS, type Op } from '../src/agent/types';

const MB = 1024 * 1024;
export const bodyLimit = (op: Op) => (op.name === 'import_document' ? 15 * MB : op.name === 'import_data' ? 10 * MB : MB);
const routes = OPS.map((op) => ({ op, re: new RegExp('^' + op.path.replace(/\{(\w+)\}/g, '(?<$1>[^/]+)') + '$'), props: (inputSchema(op).properties ?? {}) as Record<string, { type?: string }> }));
/** Query strings are text, so numbers and yes/no values are converted using the schema. Anything odd is left for validation to refuse. */
export const coerce = (v: string, type?: string): unknown => ((type === 'number' || type === 'integer') && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : type === 'boolean' && /^(true|false)$/.test(v) ? v === 'true' : v);

async function readBody(req: IncomingMessage, max: number): Promise<unknown> {
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new AgentError('invalid', 'Send JSON with Content-Type: application/json');
  if (Number(req.headers['content-length'] ?? 0) > max) throw new AgentError('too_large', `The limit here is ${max / MB} MB`);
  const parts: Buffer[] = []; let n = 0;
  for await (const c of req as AsyncIterable<Buffer>) { n += c.length; if (n > max) throw new AgentError('too_large', `The limit here is ${max / MB} MB`); parts.push(c); }
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { throw new AgentError('invalid', 'The body is not valid JSON'); }
}
export function createApi(gate: Gate, version: string, port: () => number): Server {
  const send = (res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra }); res.end(JSON.stringify(body)); };
  const fail = (res: ServerResponse, e: unknown) => { const x = e instanceof AgentError ? e : new AgentError('internal', 'Something went wrong inside BharatWealth'); send(res, STATUS[x.code], { error: { code: x.code, message: x.message, ...(x.details ? { details: x.details } : {}) } }, { ...(x.code === 'rate_limited' ? { 'retry-after': '60' } : {}), ...(x.code === 'too_large' ? { connection: 'close' } : {}) }); };
  const server = createServer((req, res) => void (async () => {
    // Web pages must never reach this API, even through a domain name that points at 127.0.0.1.
    const host = (req.headers.host ?? '').toLowerCase();
    if (![`127.0.0.1:${port()}`, `localhost:${port()}`].includes(host)) throw new AgentError('forbidden', 'Use http://127.0.0.1');
    if (req.headers.origin !== undefined || (req.headers['sec-fetch-site'] ?? 'none') !== 'none') throw new AgentError('forbidden', 'Requests from web pages are not allowed');
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/healthz') return send(res, 200, { ok: true, version });
    if (req.method === 'GET' && url.pathname === '/openapi.json') return send(res, 200, openapi(version));
    const hits = routes.map((r) => ({ r, m: r.re.exec(url.pathname) })).filter((x) => x.m), hit = hits.find((x) => x.r.op.method === req.method);
    if (!hit) { if (hits.length) return send(res, 405, { error: { code: 'invalid', message: `Use ${hits.map((x) => x.r.op.method).join(' or ')} here` } }, { allow: hits.map((x) => x.r.op.method).join(', ') }); throw new AgentError('not_found', 'No such address. See /openapi.json'); }
    const { op, props } = hit.r, input: Record<string, unknown> = {}; let dryRun = false;
    for (const [k, v] of url.searchParams) { if (k === 'dry_run' && op.plan) { if (!/^(true|false|1|0)$/.test(v)) throw new AgentError('invalid', 'dry_run must be true or false'); dryRun = v === 'true' || v === '1'; } else input[k] = coerce(v, props[k]?.type); }
    if (op.method === 'POST' || op.method === 'PATCH') { const b = await readBody(req, bodyLimit(op)); if (!b || typeof b !== 'object' || Array.isArray(b)) throw new AgentError('invalid', 'The body must be a JSON object'); Object.assign(input, b); }
    for (const [k, v] of Object.entries(hit.m!.groups ?? {})) { try { input[k] = decodeURIComponent(v); } catch { throw new AgentError('invalid', 'Bad address'); } }
    const h = (n: string) => { const x = req.headers[n]; return Array.isArray(x) ? x[0] : x; }, out: Outcome = await gate.call(op.name, input, { token: /^Bearer\s+(\S+)$/i.exec(h('authorization') ?? '')?.[1] ?? null, agent: h('x-agent-name'), channel: 'http' }, { dryRun, idempotencyKey: h('idempotency-key') });
    send(res, out.status === 'waiting_for_approval' ? 202 : 200, op.read && out.status === 'done' ? out.data : out);
  })().catch((e) => { if (!res.headersSent) fail(res, e); else res.destroy(); }));
  server.headersTimeout = 10_000; server.requestTimeout = 30_000; server.maxHeadersCount = 50; server.maxConnections = 50;
  return server;
}
