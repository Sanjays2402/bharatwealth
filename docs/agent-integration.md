# Connect an AI agent to BharatWealth

BharatWealth offers the same operations four ways: MCP, a local HTTP API, a command line, and a drop folder. All four pass through one permission check. No vendor is special.

The full list of operations is in [AGENTS.md](../AGENTS.md). The API is described in [openapi.json](openapi.json), and import files in [agent-import.schema.json](agent-import.schema.json).

## Set up
1. Open **AI agents** in the app and turn on access. It is off until you do.
2. Create a token for each agent. It is shown once.
3. Give the agent the token using one of the methods below. BharatWealth must be open for HTTP and the inbox. MCP and the CLI also work while it is closed, but approvals need the app.

`bharatwealth-agent` is installed next to the app. The **AI agents** screen shows its full path.

## MCP
Most agents read a JSON settings file with an `mcpServers` section:
```json
{
  "mcpServers": {
    "bharatwealth": {
      "command": "/full/path/to/bharatwealth-agent",
      "args": ["mcp"],
      "env": { "BHARATWEALTH_TOKEN": "bw_..." }
    }
  }
}
```
Desktop assistants usually have an "Edit MCP config" button; code editors keep it in project or user settings; agent frameworks take the same command, arguments and environment in code. Some name the section `servers` or use TOML, but the three values are the same. Agents without MCP can use HTTP and the OpenAPI file.

## HTTP
```bash
T="Authorization: Bearer $BHARATWEALTH_TOKEN"; B=http://127.0.0.1:41730
curl -H "$T" $B/v1/summary?currency=USD
curl -H "$T" "$B/v1/holdings?kind=fd&limit=20"
curl -H "$T" -H "Content-Type: application/json" -H "Idempotency-Key: lic-2027" -H "X-Agent-Name: my-script" \
  -d '{"title":"LIC premium","due_date":"2027-01-05","amount":12000}' $B/v1/reminders
curl -H "$T" -H "Content-Type: application/json" -d @data.json "$B/v1/import?dry_run=true"
curl -H "$T" -X DELETE "$B/v1/reminders/ID?dry_run=true"
```
Lists return `items`, `total` and `next_offset`. Errors look like `{"error":{"code":"forbidden","message":"..."}}`.

| Status | Meaning |
|---|---|
| 200 | Done |
| 202 | Waiting for approval; nothing changed yet |
| 401 | Token missing, wrong or revoked |
| 403 | Access is off, or the token may not do this |
| 404, 409 | No such record; conflict |
| 413, 422 | Too large; failed validation |
| 429 | Over 120 reads or 30 writes a minute |

## Command line
```bash
export BHARATWEALTH_TOKEN=bw_...
bharatwealth-agent summary --json
bharatwealth-agent holdings list --kind mf --json
bharatwealth-agent upcoming --days 90
bharatwealth-agent reminders create --title "LIC premium" --due-date 2027-01-05 --amount 12000
bharatwealth-agent import document --file cas.pdf --password "$PDF_PASSWORD" --dry-run
bharatwealth-agent holdings create --help
```

## Inbox
Drop a file in the folder shown in the app. JSON, CSV, XLSX, PDF, EML and TXT are read. A dropped file **always** waits for approval, even if approval is switched off. Files then move to `processed` or `failed` with a note beside them. The same file is never queued twice.

An agent that reads email or bank alerts can write a small JSON file:
```json
{ "format": "bharatwealth/1", "reminders": [{ "id": "mail-8812", "title": "FD at SBI matures", "due_date": "2027-04-04", "amount": 1381370 }] }
```

## Events
Poll `GET /v1/events?after=<last id>`, or set a webhook address in the app. Only addresses on this computer are allowed. Each POST carries `X-BharatWealth-Signature: sha256=<HMAC of the body>`, using the secret shown in the app. Events contain ids and never amounts. Delivery is in order and retried, so handle repeats using `id`.

| Type | When |
|---|---|
| `holding.created`, `.updated`, `.deleted`, and the same for transaction, plan, goal, remittance, reminder and profile | A record changed |
| `item.due` | A maturity, SIP or reminder is within 7 days |
| `threshold.crossed` | An investment moved 5% or more in a day |
| `prices.updated` | New prices arrived |
| `action.approved`, `action.rejected`, `action.failed` | You decided on a request |

## Safety
| Access | Can do |
|---|---|
| Read only | Read, search, export |
| Read and add | Also add records, import, set prices |
| Full | Also change and delete |

- **Approval** is on by default. You see exactly what would change. If the data moved on meanwhile, you are asked again.
- **Masked:** folio, account, PRAN and UAN numbers show their last four characters, including inside notes. PANs are never sent. So an agent export is not a full backup; use the encrypted export for that.
- **Never available to agents:** settings, tokens, approvals, trades, payments, or running programs.
- **Tokens** are stored as hashes. Revoking one also rejects what it had waiting.
- **Web pages** cannot reach the API: requests with an `Origin` or another host name are refused.
- **Everything is logged**, including refusals, under *Activity*.

What this does not protect against: an agent that can already run commands or read files as you could open the database file directly. And whatever an agent reads may be sent to the company that runs it.

## Things to say
1. "What is my net worth, in rupees and dollars?"
2. "What matures or is due in the next 90 days?"
3. "Which of my prices are out of date?"
4. "How much tax-free long-term gain can I still book this year?"
5. "Which of my funds are regular plans, and what are they costing me?"
6. "How are my goals doing, and what SIP would close the gap?"
7. "List my father's fixed deposits by maturity date."
8. "What did I earn in dividends since April?"
9. "Add a ₹1,00,000 SBI fixed deposit at 6.4%, from 1 December 2026 for two years."
10. "I bought 10 TCS shares today at ₹3,500, with ₹18 in charges."
11. "Record this month's ₹25,000 Parag Parikh SIP: 261.4 units."
12. "Remind me to submit Form 121 to the bank on 1 April."
13. "Add a goal: my daughter's college, ₹25 lakh in today's money, in 2036."
14. "I sent $5,000 to my US brokerage today. How much LRS limit is left?"
15. "Update my portfolio with this CAS. Show me what would change first."
16. "Import this Zerodha tradebook, and tell me about any lines you could not read."
17. "Set my flat's value to ₹98 lakh as of today."
18. "Delete the duplicate reminder about LIC."
19. "Every morning, check for new events and tell me if anything is due."
20. "Read my fund confirmation emails and add any instalments that are missing."
21. "If I sold half my Reliance shares today, what tax would I pay?"
22. "I have ₹2 lakh to invest. How would it split across my target mix?"
