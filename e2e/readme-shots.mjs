// Takes the README pictures. Needs the preview running: npm run dev, then node e2e/readme-shots.mjs
import { chromium } from '@playwright/test';
const b = await chromium.launch(process.platform === 'win32' ? { channel: 'msedge' } : {}), p = await (await b.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, colorScheme: 'light' })).newPage();
await p.goto('http://localhost:14370/'); await p.getByRole('button', { name: 'Try a sample family' }).click(); await p.getByText(/^Prices checked/).waitFor({ timeout: 40000 }); await p.waitForFunction(() => !document.querySelector('.top button:disabled'), null, { timeout: 40000 });
// The captions say the family is invented, so the reminder bar can stay out of the pictures.
await p.addStyleTag({ content: '.page > .notice.plain.small { display: none !important } [aria-label="Agent access"] .small { display: none } .page { padding-top: 28px !important } ::-webkit-scrollbar { display: none }' });
const nav = async (n) => { await p.locator('.nav button').nth(n).click(); await p.waitForTimeout(250); await p.mouse.move(640, 795); }, shot = (n) => p.screenshot({ path: `docs/images/${n}.png` }), theme = (t) => p.evaluate((x) => window.__app.getState().setSetting('theme', x), t);
await nav(0); await shot('overview-light'); await theme('dark'); await p.waitForTimeout(200); await shot('overview-dark'); await theme('light');
await nav(1); await shot('holdings'); await p.getByRole('button', { name: /^PPF, State/ }).click(); await p.waitForTimeout(250); await p.mouse.move(640, 795); await shot('ppf');
await nav(2); await shot('dates'); await nav(4); await shot('markets'); await nav(5); await shot('tax');
await p.evaluate(async () => { const s = window.__app.getState(); await s.setSetting('agent.enabled', true); await s.setSetting('agent.webhook_secret', 'x'); const g = await import('/src/agent/gate.ts'), t = await g.createToken(s.repo, 'My assistant', 'full'); await new g.Gate(s.repo).call('update_holding', { id: 'sample-h11', details: { current_value: 10250000 }, notes: 'New valuation from the broker' }, { token: t, agent: 'My assistant', channel: 'mcp' }); await s.reload(); });
await nav(10); await p.waitForTimeout(400); await shot('agents');
await p.getByRole('button', { name: 'हिन्दी' }).click(); await nav(0); await shot('hindi'); await b.close();
