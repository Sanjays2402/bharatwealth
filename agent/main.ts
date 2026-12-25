import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Gate } from '../src/agent/gate';
import { openapi } from '../src/agent/spec';
import { Repo } from '../src/db/repo';
import { defaultDb, openDb } from './db';
import { runCommand, splitArgs } from './cli';
import { createApi } from './http';
import { createMcp } from './mcp';
import { addEvents, Inbox, Webhook } from './watch';

declare const __VERSION__: string;
const version = typeof __VERSION__ === 'string' ? __VERSION__ : '0.0.0';

async function serve(file: string, parent: number | null) {
  const repo = new Repo(openDb(file)), gate = new Gate(repo), inbox = new Inbox(join(dirname(file), 'inbox'), gate), hook = new Webhook(repo), port = Number((await repo.settings())['agent.port'] ?? 41730);
  const server = createApi(gate, version, () => port);
  server.on('error', (e) => { console.error(`The local API could not start on port ${port}: ${e.message}`); process.exit(1); });
  server.listen(port, '127.0.0.1', () => console.error(`BharatWealth agent service on http://127.0.0.1:${port}`));
  let busy = false, tick = 0;
  setInterval(() => {
    // Stop with the app, even if it crashed.
    if (parent) try { process.kill(parent, 0); } catch { process.exit(0); }
    if (busy) return; busy = true;
    void (async () => { if ((await repo.settings())['agent.enabled'] !== true) return; if (tick++ % 20 === 0) await addEvents(repo); await inbox.scan(); await hook.flush(); })().catch((e) => console.error(e)).finally(() => { busy = false; });
  }, 3000);
}
const argv = process.argv.slice(2), { words, flags } = splitArgs(argv), db = flags.get('db'), file = typeof db === 'string' ? db : defaultDb();
const fatal = (e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; };
if (words[0] === 'serve') serve(file, Number(flags.get('parent')) || null).catch(fatal);
else if (words[0] === 'mcp') { console.log = console.error; /* standard output belongs to the protocol */ try { const s = createMcp(new Gate(new Repo(openDb(file))), process.env.BHARATWEALTH_TOKEN || null, version); s.connect(new StdioServerTransport()).catch(fatal); } catch (e) { fatal(e); } }
else if (words[0] === 'openapi') console.log(JSON.stringify(openapi(version), null, 2));
else runCommand(argv, () => new Gate(new Repo(openDb(file))), { out: (s) => console.log(s), err: (s) => console.error(s), stdin: () => readFileSync(0, 'utf8'), env: process.env }).then((c) => { process.exitCode = c; }, fatal);
