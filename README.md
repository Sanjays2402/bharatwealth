<div align="center">

<img src="public/icon.svg" width="88" alt="">

# BharatWealth

**Every investment your family has in India, on one screen.**

[![Release](https://img.shields.io/github/v/release/Sanjays2402/bharatwealth?style=flat-square&color=e4f222&labelColor=1a1919)](https://github.com/Sanjays2402/bharatwealth/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/Sanjays2402/bharatwealth/ci.yml?style=flat-square&label=tests&labelColor=1a1919)](https://github.com/Sanjays2402/bharatwealth/actions/workflows/ci.yml)
![Windows and macOS](https://img.shields.io/badge/runs_on-Windows_%7C_macOS-625f5d?style=flat-square&labelColor=1a1919)

[**Download**](https://github.com/Sanjays2402/bharatwealth/releases/latest) · [Screenshots](#a-look-around) · [Use it with an AI agent](#works-with-your-ai-agent) · [Build it yourself](#build-it-yourself)

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/overview-dark.png">
  <img src="docs/images/overview-light.png" width="900" alt="The overview screen: a net worth of ₹1.95 crore, with a breakdown across equity, fixed income, retirement, gold, property and crypto">
</picture>

<sub>Pictures use an invented family. The prices are real.</sub>

</div>

<br>

The mutual funds are in one app and the shares in another. The FDs are on paper, your father's PPF passbook is in a drawer, and the gold is in a locker. BharatWealth is a desktop app that adds it all up.

There is no account to create. Your data is a file on your computer, and the app only goes online to fetch prices.

## What you can track

| | |
|---|---|
| **Market** | Mutual funds, shares, ETFs, REITs, InvITs, crypto |
| **Deposits** | FDs, RDs, bonds, savings, NRE and NRO accounts |
| **Post office** | PPF, Sukanya Samriddhi, SCSS, NSC, KVP, MIS, time deposits |
| **Retirement** | EPF, VPF, NPS |
| **Everything else** | Gold, silver, gold bonds, property, ULIPs, chit funds |

Each person in the family gets their own profile, so your parents' deposits don't get mixed up with yours.

## A look around

<table>
<tr>
<td width="50%"><img src="docs/images/holdings.png" alt="A list of holdings with price, day change, gain and yearly return"><br><b>Holdings.</b> Each price shows its date. If one is old, the app says so.</td>
<td width="50%"><img src="docs/images/ppf.png" alt="A PPF account with a bar chart of past and projected balances"><br><b>PPF.</b> Interest follows the 5th-of-the-month rule, and the grey bars show where the balance is heading.</td>
</tr>
<tr>
<td><img src="docs/images/dates.png" alt="A bar chart of deposits maturing each year"><br><b>Dates.</b> What matures each year, which SIP is next, and where the bank may deduct TDS.</td>
<td><img src="docs/images/tax.png" alt="The tax screen with realised gains and the exemption left"><br><b>Tax.</b> Gains so far this financial year, and how much of the ₹1.25 lakh exemption each person has left.</td>
</tr>
<tr>
<td><img src="docs/images/markets.png" alt="Index levels with 52-week ranges and a NIFTY 50 chart"><br><b>Markets.</b> Indices, gold, 39 currencies and the larger coins.</td>
<td><img src="docs/images/hindi.png" alt="The overview screen in Hindi"><br><b>हिन्दी.</b> Menus and headings switch with one click. Longer explanations are still in English.</td>
</tr>
</table>

## Details that matter in India

- **₹11,87,239, never ₹1,187,239.** Lakhs and crores throughout. NRIs also see the total in their own currency.
- **Regular plans are flagged**, along with what the commission could cost you over 10 and 20 years.
- **Old shares are taxed properly.** Anything bought before February 2018 uses its 31 January 2018 price, which ships with the app.
- **Missed SIPs fill themselves in.** The app spots instalments you haven't recorded and works out the units from that day's official NAV. You confirm before anything is saved.
- **You can check a sale before you make it.** See the gain, the tax and what's left, and whether waiting a few weeks would cost you less.
- **It watches the 31 March deadline**, showing which gains still fit in each person's tax-free limit.
- **ULIPs show their real return**, counting every premium you paid.
- **A chit fund you've already won counts as a loan** until the last instalment is paid.

## Install

| Your computer | File |
|---|---|
| Windows 10 or 11 | [BharatWealth-Windows.exe](https://github.com/Sanjays2402/bharatwealth/releases/latest/download/BharatWealth-Windows.exe) |
| Mac with an M-series chip | [BharatWealth-Mac-Apple-Silicon.dmg](https://github.com/Sanjays2402/bharatwealth/releases/latest/download/BharatWealth-Mac-Apple-Silicon.dmg) |
| Mac with an Intel chip | [BharatWealth-Mac-Intel.dmg](https://github.com/Sanjays2402/bharatwealth/releases/latest/download/BharatWealth-Mac-Intel.dmg) |

The app isn't signed with a paid certificate, so you'll get a warning the first time you open it.

- **Windows:** click **More info**, then **Run anyway**.
- **Mac:** open it once, then go to **System Settings > Privacy & Security** and click **Open Anyway**.

To update, install the new version over the old one. Your data stays put.

### Bringing in what you already have

Import a CAMS or KFintech statement for mutual funds, or a holdings file or tradebook from your broker. You see everything the app found before any of it is saved. If you only want to look around first, choose **Try a sample family** on the first screen.

## For your family

Most families have one person who knows where everything is. The **Family record** under Reports puts it on paper: each account, where it's held, its number, the nominee, and who to call. It also lists the accounts where no nominee is noted, which is worth fixing while it's easy.

## Works with your AI agent

<img src="docs/images/agents.png" align="right" width="440" alt="An agent's request to change a property's value, waiting for approval with the old and new amounts side by side">

You can let an AI assistant read your portfolio and update it. It connects over MCP, a local web API or the command line, so it isn't tied to any one company's product.

1. Open **AI agents** and turn on access.
2. Create a token. Start with *Read only*.
3. Paste the settings shown there into your agent.

Then ask it something like *"What matures in the next 90 days?"*

This is off until you turn it on. Unless you change the setting, nothing an agent does is saved until you approve it. Account numbers are masked, and PANs are never shared.

[Setup guide and things to ask](docs/agent-integration.md)

<br clear="right">

## Where the numbers come from

| | Source |
|---|---|
| Mutual funds | AMFI, daily |
| Shares, ETFs, REITs | Yahoo Finance during the day, then the official NSE and BSE closing files |
| Gold bonds | NSE closing prices |
| Gold and silver | World price in rupees plus import duty. You can match it to your local rate |
| Currencies | Yahoo Finance and ExchangeRate-API |
| Crypto | CoinGecko |
| NPS | npsnav.in |

These sites see which shares, coins or NPS schemes you're asking about. They never see how much you own, and fund prices arrive as one file covering every scheme, so nobody learns which funds are yours.

## Before you rely on it

- **Tax figures are estimates.** They cover surcharge, earlier losses and property indexation. They leave out marginal relief, the basic exemption limit and reinvestment exemptions. Check with a CA before you file.
- **Statement import hasn't been tried on a real CAS yet**, only on made-up ones in the same layout. Check the preview carefully. If something looks wrong, the Import screen can save a copy with the names and numbers blanked out, which is safe to attach to an issue.
- **Interest rates were last checked on 25 December 2026.** Government rates change every quarter. The app warns you when its figures have expired and lets you type in new ones.
- **Your data file isn't encrypted.** Turn on BitLocker or FileVault if other people use your computer.

BharatWealth keeps records. It can't place trades or move money, and nothing in it is investment advice.

## Build it yourself

You need Node 26. The desktop app also needs Rust and the [Tauri prerequisites](https://tauri.app/start/prerequisites/).

```bash
npm install
npm run dev      # opens in the browser at http://localhost:14370
npm test
npm run e2e      # clicks through the whole app
```

For installers, run `npm run agent:binary -- <rust target>`, then `npx tauri build`. If you have your own certificate, Tauri can [sign the build](https://tauri.app/distribute/sign/windows/) with it.

<details>
<summary><b>Finding your way around the code</b></summary>

<br>

| Folder | What's in it |
|---|---|
| `src/domain` | The money maths, with no UI code |
| `src/data/rates.json` | Interest and tax rates, each with its source and the date it was checked |
| `src/live` | Price sources, and the rules for when a price counts as old |
| `src/import` | Statement, spreadsheet and email readers |
| `src/agent`, `agent` | Everything agents can do, behind a single permission check |
| `src-tauri` | The desktop shell |

[DESIGN.md](DESIGN.md) covers the look of the app. [AGENTS.md](AGENTS.md) is written for AI agents. `npm run test:live` checks the real price sources, and `npm run agent:docs` rebuilds the API docs.

</details>
