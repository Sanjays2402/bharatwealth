import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import type { Gate, Outcome } from '../src/agent/gate';
import { OPS } from '../src/agent/ops';
import { inputSchema } from '../src/agent/spec';
import { AgentError, type Code, type Op } from '../src/agent/types';
import { coerce } from './http';

export const EXIT: Record<Code | 'ok' | 'usage' | 'waiting', number> = { ok: 0, internal: 1, usage: 2, invalid: 2, too_large: 2, disabled: 3, unauthorized: 3, forbidden: 3, not_found: 4, conflict: 4, waiting: 5, rate_limited: 6 };
const cmds = [...OPS].sort((a, b) => b.cli.length - a.cli.length);
export const helpText = (): string => `bharatwealth-agent: read and update BharatWealth from the command line

Usage
  bharatwealth-agent <command> [--field value ...] [options]

Commands
${[...OPS].sort((a, b) => a.cli.localeCompare(b.cli)).map((o) => `  ${o.cli.padEnd(24)} ${o.title}${o.level === 'read' ? '' : ` [${o.level}]`}`).join('\n')}

  serve                    Run the local API, inbox and webhooks (the app does this for you)
  mcp                      Run the MCP server on standard input and output
  openapi                  Print the OpenAPI description

Options
  --json                   Print JSON, for scripts and agents
  --input <file|->         Read the fields from a JSON file, or - for standard input
  --file <path>            The document for "import document"
  --dry-run                Show what would change without changing it
  --idempotency-key <key>  Reuse the same key when retrying
  --agent <name>           Name shown to the owner in the log
  --db <path>              Another data file
  --help                   Help, also for one command

The token comes from the BHARATWEALTH_TOKEN environment variable.
Exit codes: 0 done, 1 error, 2 bad input, 3 not allowed, 4 not found or conflict, 5 waiting for approval, 6 too many requests`;
const opHelp = (o: Op) => { const s = inputSchema(o), req = new Set((s.required ?? []) as string[]); return `bharatwealth-agent ${o.cli}: ${o.title}\n\n${o.description}\nNeeds ${o.level} access.\n\nFields\n${Object.entries((s.properties ?? {}) as Record<string, any>).map(([k, v]) => `  --${k.replaceAll('_', '-').padEnd(20)} ${v.enum ? v.enum.slice(0, 30).join(' | ') : v.type ?? 'JSON'}${req.has(k) ? ', needed' : ''}${v.description ? `. ${v.description}` : ''}`).join('\n') || '  none'}`; };

function human(v: unknown, pad = ''): string {
  if (Array.isArray(v)) { if (!v.length) return pad + '(none)'; if (v.every((x) => x && typeof x === 'object')) return v.map((x) => human(x, pad).replace(new RegExp(`^${pad}`), pad + '- ').replace(/\n/g, '\n  ')).join('\n'); return pad + v.join(', '); }
  if (v && typeof v === 'object') return Object.entries(v).filter(([, x]) => x != null && x !== '').map(([k, x]) => (typeof x === 'object' ? `${pad}${k}:\n${human(x, pad + '  ')}` : `${pad}${k}: ${x}`)).join('\n');
  return pad + String(v);
}
export interface Io { out(s: string): void; err(s: string): void; stdin(): string; env: Record<string, string | undefined> }
export function splitArgs(argv: string[]) {
  const words: string[] = [], flags = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) { const a = argv[i]; if (!a.startsWith('--')) { words.push(a); continue; } const eq = a.indexOf('='), k = (eq > 0 ? a.slice(2, eq) : a.slice(2)); if (eq > 0) flags.set(k, a.slice(eq + 1)); else if (!['json', 'dry-run', 'help'].includes(k) && i + 1 < argv.length && !argv[i + 1].startsWith('--')) flags.set(k, argv[++i]); else flags.set(k, true); }
  return { words, flags };
}
/** Runs one command through the same gate as every other channel. */
export async function runCommand(argv: string[], gate: () => Gate, io: Io): Promise<number> {
  const { words, flags } = splitArgs(argv), line = words.join(' '), json = flags.has('json'), op = cmds.find((o) => line === o.cli || line.startsWith(o.cli + ' '));
  const bad = (m: string) => { if (json) io.err(JSON.stringify({ error: { code: 'invalid', message: m } })); else io.err(`${m}\nTry --help.`); return EXIT.usage; };
  if (!op) { if (!line || flags.has('help')) { io.out(helpText()); return line && !flags.has('help') ? EXIT.usage : EXIT.ok; } return bad(`Unknown command: ${line}`); }
  if (flags.has('help')) { io.out(opHelp(op)); return EXIT.ok; }
  const props = (inputSchema(op).properties ?? {}) as Record<string, { type?: string; anyOf?: { type?: string }[] }>, input: Record<string, unknown> = {}, extra = line.slice(op.cli.length).trim();
  try {
    const src = flags.get('input'); if (src === true) return bad('--input needs a file');
    if (src) Object.assign(input, JSON.parse(src === '-' ? io.stdin() : readFileSync(src, 'utf8')));
    if (op.name === 'import_document') { const f = flags.get('file'); if (typeof f !== 'string') return bad('Use --file with the path of the statement'); input.filename = basename(f); input.content_base64 = readFileSync(f).toString('base64'); }
    if (extra) { const k = 'q' in props ? 'q' : 'id' in props ? 'id' : null; if (!k) return bad(`Unexpected: ${extra}`); input[k] = extra; }
    for (const [k0, v] of flags) { if (['json', 'input', 'file', 'dry-run', 'idempotency-key', 'agent', 'db'].includes(k0)) continue; const k = k0.replaceAll('-', '_'), p = props[k]; if (!p) return bad(`Unknown option --${k0}`); const type = p.type ?? p.anyOf?.find((x) => x.type !== 'null')?.type; input[k] = v === true ? true : type === 'object' || type === 'array' ? JSON.parse(v) : coerce(v, type); }
  } catch (e) { return bad(e instanceof SyntaxError ? 'That is not valid JSON' : e instanceof Error ? e.message : String(e)); }
  try {
    const key = flags.get('idempotency-key'), name = flags.get('agent'), r: Outcome = await gate().call(op.name, input, { token: io.env.BHARATWEALTH_TOKEN || null, agent: typeof name === 'string' ? name : undefined, channel: 'cli' }, { dryRun: flags.has('dry-run'), idempotencyKey: typeof key === 'string' ? key : undefined });
    const out = r.status === 'done' && op.read ? r.data : r;
    io.out(json ? JSON.stringify(out, null, 2) : r.status === 'waiting_for_approval' ? `${r.message}\n${human(r.changes.map((c) => `${c.action} ${c.entity}: ${c.label}`))}\naction: ${r.action_id}` : human(out));
    return r.status === 'waiting_for_approval' ? EXIT.waiting : EXIT.ok;
  } catch (e) { const x = e instanceof AgentError ? e : new AgentError('internal', e instanceof Error ? e.message : String(e)); io.err(json ? JSON.stringify({ error: { code: x.code, message: x.message, details: x.details } }) : x.message); return EXIT[x.code]; }
}
