// Checks the installed app from an agent's side: MCP, HTTP and command line, with one approval by you.
// Usage: node scripts/check-agent.mjs   (it asks for a "Read and add" token; nothing is stored)
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
const exe = process.env.BHARATWEALTH_AGENT ?? join(process.env.LOCALAPPDATA ?? '', 'BharatWealth', 'bharatwealth-agent.exe'), base = process.env.BHARATWEALTH_URL ?? 'http://127.0.0.1:41730';
const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true }), write = rl._writeToOutput.bind(rl); let hide = false;
rl._writeToOutput = (s) => { if (!hide || s.includes('\n')) write(hide ? '\n' : s); };
const ask = (q, secret = false) => new Promise((ok) => { rl.question(q, (a) => { hide = false; ok(a.trim()); }); hide = secret; });
let bad = 0; const check = (name, ok, extra = '') => { if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` ${extra}`}`); };
const token = await ask('Paste the token (it will not be shown): ', true), H = { authorization: `Bearer ${token}` };
const http = async (path, init = {}) => { const r = await fetch(base + path, { ...init, headers: { ...H, ...init.headers } }); return { status: r.status, body: await r.json() }; };
const cli = (...a) => spawnSync(exe, a, { env: { ...process.env, BHARATWEALTH_TOKEN: token }, encoding: 'utf8' });
const s = await http('/v1/summary'); check('HTTP: read summary', s.status === 200, JSON.stringify(s.body)); if (s.status !== 200) process.exit(1);
check('HTTP: a web page is refused', (await http('/v1/summary', { headers: { origin: 'https://example.com' } })).status === 403);
check('HTTP: a wrong token is refused', (await http('/v1/summary', { headers: { authorization: 'Bearer bw_wrong' } })).status === 401);
const c1 = cli('summary', '--json'); check('Command line: same net worth as HTTP', c1.status === 0 && JSON.parse(c1.stdout).net_worth === s.body.net_worth, c1.stderr);
check('Command line: deleting is refused for this token', cli('holdings', 'delete', 'x').status === 3, '(was this a Full token?)');
const mcp = new Client({ name: 'Agent check', version: '1' }); await mcp.connect(new StdioClientTransport({ command: exe, args: ['mcp'], env: { ...process.env, BHARATWEALTH_TOKEN: token } }));
const call = async (name, args = {}) => { const r = await mcp.callTool({ name, arguments: args }); return JSON.parse(r.content[0].text); };
const { tools } = await mcp.listTools(); check(`MCP: ${tools.length} tools offered`, tools.length > 40);
const list = JSON.stringify(await call('list_holdings', { limit: 200 })); check('MCP: folio numbers are masked', !/"folio":"(?!••••)[^"]/.test(list));
const [who] = (await call('list_profiles')).items; const input = { profile_id: who.id, title: 'Agent check: please approve', due_date: '2027-01-12', idempotency_key: `check-${Date.now()}` };
check('MCP: dry run changes nothing', (await call('create_reminder', { ...input, dry_run: true })).status === 'dry_run');
const w = await call('create_reminder', input); check('MCP: a change waits for approval', w.status === 'waiting_for_approval', JSON.stringify(w));
check('MCP: a retry does not ask twice', (await call('create_reminder', input)).action_id === w.action_id);
if (w.action_id) { console.log('\nNow press Approve in BharatWealth, under AI agents. Waiting up to 3 minutes...'); let a; for (let i = 0; i < 60; i++) { a = await call('get_action', { id: w.action_id }); if (a.status !== 'pending') break; await new Promise((r) => setTimeout(r, 3000)); } check('MCP: the agent sees your approval', a.status === 'approved', a.status); }
await ask('\nNow press Revoke next to this token, then press Enter here: '); check('A revoked token stops working', (await http('/v1/summary')).status === 401); check('A revoked token stops working over MCP', (await call('get_summary')).error?.code === 'unauthorized');
await mcp.close(); rl.close(); console.log(bad ? `\n${bad} checks failed` : '\nEverything passed'); process.exitCode = bad ? 1 : 0;
