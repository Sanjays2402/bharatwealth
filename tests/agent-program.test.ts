import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { execFileSync } from 'node:child_process';
import { STOCK, world } from './agent-helpers';

/** The bundled program itself, as an agent would start it. */
const PORT = 41931, bin = 'dist-agent/agent.mjs';
let w: Awaited<ReturnType<typeof world>>;
beforeAll(async () => { execFileSync(process.execPath, ['scripts/agent-build.mjs']); w = await world(); await w.repo.setSetting('agent.port', PORT); });
afterAll(() => w.done());
describe('the program', () => {
  it('speaks MCP over standard input and output', async () => {
    const t = new StdioClientTransport({ command: process.execPath, args: [bin, 'mcp', '--db', w.file], env: { ...(process.env as Record<string, string>), BHARATWEALTH_TOKEN: w.tokens.full } }), c = new Client({ name: 'stdio agent', version: '1' }); await c.connect(t);
    const r: any = await c.callTool({ name: 'create_holding', arguments: STOCK }); expect(JSON.parse(r.content[0].text).status).toBe('done');
    const doc: any = await c.callTool({ name: 'import_document', arguments: { filename: 'cas.pdf', content_base64: readFileSync('tests/fixtures/cas-sample.pdf').toString('base64'), dry_run: true } }); expect(JSON.parse(doc.content[0].text).data.created).toBe(1); await c.close(); expect((await w.repo.holdings())[0].symbol).toBe('TCS.NS');
  });
  it('serves HTTP on 127.0.0.1 and stops when killed', async () => {
    const p = spawn(process.execPath, [bin, 'serve', '--db', w.file], { stdio: ['ignore', 'ignore', 'pipe'] }); await new Promise<void>((ok, no) => { p.stderr.on('data', (d) => String(d).includes('127.0.0.1') && ok()); p.on('exit', () => no(new Error('stopped early'))); });
    const get = (path: string) => fetch(`http://127.0.0.1:${PORT}${path}`, { headers: { authorization: `Bearer ${w.tokens.read}`, connection: 'close' } }); expect((await get('/healthz')).status).toBe(200);
    // Node's fetch marks its requests "cors", as pages do, but sends no Sec-Fetch-Site or Origin.
    const r = await get('/v1/summary'); expect(r.status).toBe(200); expect(existsSync(w.dir + '/inbox/processed')).toBe(true); p.removeAllListeners('exit'); p.kill();
  });
  it('command line reads a PDF statement, and exits with the right code', () => {
    const run = (args: string[], token = w.tokens.create) => { try { return { code: 0, out: execFileSync(process.execPath, [bin, ...args, '--db', w.file], { env: { ...process.env, BHARATWEALTH_TOKEN: token }, stdio: 'pipe' }).toString() }; } catch (e: any) { return { code: e.status as number, out: String(e.stderr) }; } };
    expect(JSON.parse(run(['summary', '--json']).out).currency).toBe('INR'); expect(run(['summary'], 'nope').code).toBe(3); expect(run(['holdings', 'delete', 'x']).code).toBe(3);
    const pdf = run(['import', 'document', '--file', 'tests/fixtures/cas-sample.pdf', '--dry-run', '--json']); expect(pdf.code, pdf.out).toBe(0); expect(JSON.parse(pdf.out).data).toMatchObject({ created: 1, read_as: 'Consolidated account statement' });
  });
});
