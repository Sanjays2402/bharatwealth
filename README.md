# BharatWealth

A desktop app for macOS and Windows that tracks everything a family owns in India, in one place: mutual funds, stocks, ETFs, REITs, FDs, RDs, PPF, EPF, NPS, SSY, SCSS, NSC, KVP, MIS, bonds, gold, silver, SGBs, crypto, property, ULIPs and chit funds. Rupees use lakh and crore, with an optional second currency for NRIs. English and Hindi.

There is no account and no server. Your data is one SQLite file on your computer.

## Install
Download the file for your computer from [Releases](https://github.com/Sanjays2402/bharatwealth/releases). The app is not signed with a paid certificate, so you will see a warning the first time.
- **Windows:** choose **More info**, then **Run anyway**.
- **Mac:** open it once, then go to **System Settings > Privacy & Security** and choose **Open Anyway**.

## What works
- **Money:** XIRR, FIFO lots, long and short term gains per person, ELSS lock-in, LTCG exemption, TDS, PPF interest by the 5th-of-month rule, EPF, NPS exit split, ULIP return after charges, regular-plan cost, NIFTY 50 comparison, goals, eight calculators, LRS and NRO limits.
- **Prices:** AMFI NAVs, NSE and BSE (delayed), 39 currencies, gold and silver, 50 coins, five indices, NPS NAVs. Every price says how old it is, and "Live" is used only for feeds minutes old.
- **Import:** CAMS/KFintech statements (PDF), broker CSV and XLSX, fund confirmation emails. You check everything before it is saved.
- **Safety:** encrypted export and restore, daily local backups.

## Works with your AI agent
Any agent that supports MCP, HTTP or a command line can use it. Nothing is tied to one vendor.
1. In the app, open **AI agents** and turn on access.
2. Create a token. Start with *Read only*.
3. Paste the block shown there into your agent's MCP settings and ask: *"What matures in the next 90 days?"*

Changes wait for your approval by default. See [docs/agent-integration.md](docs/agent-integration.md).

## Develop
Needs Node 26. The desktop shell also needs Rust and the [Tauri prerequisites](https://tauri.app/start/prerequisites/).
```
npm install
npm run dev          # browser preview on http://localhost:14370
npm run typecheck
npm test
npm run e2e          # uses Edge on Windows, Chromium elsewhere
npm run test:live    # asks the real price feeds
npm run agent:docs   # regenerates AGENTS.md, SKILL.md, OpenAPI and the import schema
```
To build installers, run `npm run agent:binary -- <rust target>` and then `npx tauri build`. To publish a release, push a tag such as `v0.2.0`.

**Signing is optional.** Releases are not signed. To sign your own build, set `APPLE_CERTIFICATE` and `APPLE_SIGNING_IDENTITY` for Mac, or `certificateThumbprint` under `bundle.windows` in `src-tauri/tauri.conf.json` for Windows. See the [Tauri signing guide](https://tauri.app/distribute/sign/windows/).

## Where things are
| Folder | What |
|---|---|
| `src/domain` | All finance logic. Plain functions, no UI |
| `src/data/rates.json` | Interest and tax rates, each with a source and last-checked date |
| `src/live` | Price providers, refresh timing, freshness |
| `src/agent`, `agent` | One list of operations and one permission check, behind MCP, HTTP, CLI and inbox |
| `src/extensions` | Hooks for future cloud sync and broker import. Nothing is implemented |
| `src-tauri` | Desktop shell |

## Know the limits
- Daytime stock prices come from an unofficial Yahoo Finance feed. If it stops, official NSE and BSE closing prices take over each evening. You can also use only those.
- Gold is spot price plus duty, not MCX, which has no free feed. Match it to your local rate once and it keeps the difference. Gold bonds with an NSE code use their real closing price.
- Tax figures are estimates. They include surcharge, earlier losses, 2018 grandfathering and property indexation, but not marginal relief, the basic exemption limit or reinvestment exemptions.
- The repo rate and the Sukanya rate were checked on RBI's and NSI's own sites on 25 December 2026. Other rates came from news reports. The app says when a set of rates has expired, and government rates can be typed in.
- The database is a plain file on your computer, by design. Use FileVault or BitLocker if others can get to your disk.
- The statement reader was tested on invented statements in the CAMS layout, not on a real one. If yours is not read correctly, the Import screen can save its layout with every name and number blanked out.

This is record keeping, not financial advice. Design notes: [DESIGN.md](DESIGN.md).
