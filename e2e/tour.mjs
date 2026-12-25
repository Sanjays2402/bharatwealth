// Screenshots of every screen. Usage: node e2e/tour.mjs <out-dir> [light|dark] [en|hi] [width] [currency]
import { chromium } from '@playwright/test';
const [out, theme = 'light', lang = 'en', width = '1280', cur = 'INR', only] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'msedge' }), p = await b.newPage({ viewport: { width: +width, height: 900 }, colorScheme: theme });
const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
await p.goto('http://localhost:14370/'); await p.getByRole('button', { name: 'Try a sample family' }).click();
await p.getByText(/^Prices checked/).waitFor({ timeout: 60000 }); await p.waitForFunction(() => !document.querySelector('.top button:disabled'), null, { timeout: 90000 });
if (cur !== 'INR') await p.getByLabel('Show values in').selectOption(cur);
if (lang === 'hi') await p.getByRole('button', { name: 'हिन्दी' }).click();
const full = async (n) => { const h = await p.evaluate(() => document.querySelector('.main').scrollHeight + (document.querySelector('.app').offsetHeight - document.querySelector('.main').offsetHeight)); await p.setViewportSize({ width: +width, height: Math.min(6000, Math.max(900, h)) }); await p.waitForTimeout(150); await p.screenshot({ path: `${out}/${theme}-${lang}-${width}-${cur}-${n}.png` }); await p.setViewportSize({ width: +width, height: 900 }); const over = await p.evaluate(() => document.querySelector('.main').scrollWidth - document.querySelector('.main').clientWidth); if (over > 1) errs.push(`${n}: page is ${over}px too wide`); };
const nav = p.locator('.nav button'), n = await nav.count();
for (let i = 0; i < n; i++) { if (only && !only.split(',').includes(String(i))) continue; await nav.nth(i).click(); await p.waitForTimeout(250); await full(`s${i}`); }
if (!only) { await nav.nth(1).click(); const names = await p.locator('tr.click .link').allTextContents(); for (const [i, x] of names.entries()) { await nav.nth(1).click(); await p.locator('tr.click .link').nth(i).click(); await p.waitForTimeout(150); await full(`h${String(i).padStart(2, '0')}-${x.replace(/\W+/g, '').slice(0, 14)}`); } }
console.log(errs.length ? errs.join('\n') : 'no errors'); await b.close();
