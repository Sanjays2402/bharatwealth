/**
 * Append only. A shipped migration is never edited: add a new one.
 * Each entry is a list of single statements and runs in one transaction with its version bump.
 */
const NOW = `strftime('%Y-%m-%dT%H:%M:%fZ','now')`;
const STAMPS = `source TEXT NOT NULL DEFAULT 'manual', created_at TEXT, updated_at TEXT`;
/** Every table a person or agent can change. Triggers stamp the times and log the event, whoever does the writing. */
const ENTITIES = { profiles: 'profile', holdings: 'holding', transactions: 'transaction', plans: 'plan', goals: 'goal', remittances: 'remittance', reminders: 'reminder' };
const entityTriggers = Object.entries(ENTITIES).flatMap(([t, e]) => [
  `CREATE TRIGGER ${t}_added AFTER INSERT ON ${t} BEGIN
     UPDATE ${t} SET created_at = COALESCE(created_at, ${NOW}), updated_at = COALESCE(updated_at, ${NOW}) WHERE id = NEW.id AND (created_at IS NULL OR updated_at IS NULL);
     INSERT INTO events (at, type, entity, entity_id, source) VALUES (${NOW}, '${e}.created', '${e}', NEW.id, NEW.source); END`,
  `CREATE TRIGGER ${t}_changed AFTER UPDATE ON ${t} WHEN NEW.updated_at IS OLD.updated_at BEGIN
     UPDATE ${t} SET updated_at = ${NOW} WHERE id = NEW.id;
     INSERT INTO events (at, type, entity, entity_id, source) VALUES (${NOW}, '${e}.updated', '${e}', NEW.id, NEW.source); END`,
  `CREATE TRIGGER ${t}_removed AFTER DELETE ON ${t} BEGIN
     INSERT INTO events (at, type, entity, entity_id, source) VALUES (${NOW}, '${e}.deleted', '${e}', OLD.id, OLD.source); END`,
]);

export const MIGRATIONS: string[][] = [
  [
    `CREATE TABLE profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL, relation TEXT NOT NULL DEFAULT 'Self', pan TEXT, residency TEXT NOT NULL DEFAULT 'resident' CHECK (residency IN ('resident','nri')),
      is_senior INTEGER NOT NULL DEFAULT 0, home_currency TEXT NOT NULL DEFAULT 'INR', is_sample INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
    `CREATE TABLE holdings (id TEXT PRIMARY KEY, profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE, kind TEXT NOT NULL, name TEXT NOT NULL, symbol TEXT, institution TEXT, folio TEXT,
      details TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details)), notes TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
    `CREATE INDEX holdings_profile ON holdings(profile_id)`,
    `CREATE TABLE transactions (id TEXT PRIMARY KEY, holding_id TEXT NOT NULL REFERENCES holdings(id) ON DELETE CASCADE, type TEXT NOT NULL, date TEXT NOT NULL CHECK (date GLOB '????-??-??'),
      units REAL, price REAL, amount REAL NOT NULL DEFAULT 0, fees REAL NOT NULL DEFAULT 0, note TEXT)`,
    `CREATE INDEX transactions_holding ON transactions(holding_id, date)`,
    `CREATE TABLE plans (id TEXT PRIMARY KEY, holding_id TEXT NOT NULL REFERENCES holdings(id) ON DELETE CASCADE, type TEXT NOT NULL CHECK (type IN ('sip','swp','stp')), amount REAL NOT NULL, day INTEGER NOT NULL,
      start_date TEXT NOT NULL, end_date TEXT, target_holding_id TEXT REFERENCES holdings(id) ON DELETE SET NULL, active INTEGER NOT NULL DEFAULT 1)`,
    `CREATE TABLE quotes (key TEXT PRIMARY KEY, price REAL NOT NULL, currency TEXT NOT NULL, prev_close REAL, high52 REAL, low52 REAL, as_of INTEGER NOT NULL, fetched_at INTEGER NOT NULL, source TEXT NOT NULL, name TEXT, manual INTEGER NOT NULL DEFAULT 0)`,
    `CREATE TABLE mf_schemes (code TEXT PRIMARY KEY, isin TEXT, isin2 TEXT, name TEXT NOT NULL, amc TEXT, category TEXT, nav REAL NOT NULL, nav_date TEXT NOT NULL, prev_nav REAL, fetched_at INTEGER NOT NULL)`,
    `CREATE INDEX mf_isin ON mf_schemes(isin)`,
    `CREATE TABLE index_history (symbol TEXT NOT NULL, date TEXT NOT NULL, close REAL NOT NULL, PRIMARY KEY (symbol, date)) WITHOUT ROWID`,
    `CREATE TABLE snapshots (profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE, date TEXT NOT NULL, value REAL NOT NULL, invested REAL NOT NULL, PRIMARY KEY (profile_id, date)) WITHOUT ROWID`,
    `CREATE TABLE feed_status (feed TEXT PRIMARY KEY, last_attempt INTEGER NOT NULL, last_success INTEGER, failures INTEGER NOT NULL DEFAULT 0, retry_at INTEGER NOT NULL DEFAULT 0, error TEXT)`,
    `CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  ],
  [
    ...['profiles', 'holdings'].flatMap((t) => [`ALTER TABLE ${t} ADD COLUMN source TEXT NOT NULL DEFAULT 'manual'`, `ALTER TABLE ${t} ADD COLUMN updated_at TEXT`]),
    ...['transactions', 'plans'].flatMap((t) => [`ALTER TABLE ${t} ADD COLUMN source TEXT NOT NULL DEFAULT 'manual'`, `ALTER TABLE ${t} ADD COLUMN created_at TEXT`, `ALTER TABLE ${t} ADD COLUMN updated_at TEXT`]),
    `CREATE TABLE goals (id TEXT PRIMARY KEY, profile_id TEXT REFERENCES profiles(id) ON DELETE CASCADE, name TEXT NOT NULL, target_amount REAL NOT NULL, target_date TEXT NOT NULL, inflation REAL NOT NULL DEFAULT 0.06, expected_return REAL NOT NULL DEFAULT 0.1,
      holding_ids TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(holding_ids)), notes TEXT, ${STAMPS})`,
    `CREATE TABLE remittances (id TEXT PRIMARY KEY, profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE, date TEXT NOT NULL, direction TEXT NOT NULL DEFAULT 'lrs' CHECK (direction IN ('lrs','nro_repatriation')), purpose TEXT NOT NULL, currency TEXT NOT NULL,
      amount_foreign REAL NOT NULL, amount_usd REAL NOT NULL, amount_inr REAL NOT NULL, tcs_paid REAL, note TEXT, ${STAMPS})`,
    `CREATE TABLE reminders (id TEXT PRIMARY KEY, profile_id TEXT REFERENCES profiles(id) ON DELETE CASCADE, holding_id TEXT REFERENCES holdings(id) ON DELETE CASCADE, title TEXT NOT NULL, due_date TEXT NOT NULL, amount REAL, done INTEGER NOT NULL DEFAULT 0, note TEXT, ${STAMPS})`,
    `CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, type TEXT NOT NULL, entity TEXT, entity_id TEXT, source TEXT, data TEXT, dedupe TEXT UNIQUE)`,
    `CREATE TABLE agent_tokens (id TEXT PRIMARY KEY, name TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, last4 TEXT NOT NULL, level TEXT NOT NULL CHECK (level IN ('read','create','full')), created_at TEXT NOT NULL, last_used_at TEXT, revoked_at TEXT)`,
    `CREATE TABLE agent_actions (id TEXT PRIMARY KEY, op TEXT NOT NULL, input TEXT NOT NULL, preview TEXT NOT NULL, agent TEXT NOT NULL, channel TEXT NOT NULL, token_id TEXT REFERENCES agent_tokens(id) ON DELETE SET NULL, idempotency_key TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','failed')), result TEXT, created_at TEXT NOT NULL, decided_at TEXT)`,
    `CREATE INDEX agent_actions_status ON agent_actions(status, created_at)`,
    `CREATE TABLE agent_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, agent TEXT NOT NULL, channel TEXT NOT NULL, token_id TEXT, op TEXT NOT NULL, level TEXT NOT NULL, summary TEXT NOT NULL, outcome TEXT NOT NULL, error TEXT)`,
    `CREATE TABLE agent_idempotency (key TEXT NOT NULL, token_id TEXT NOT NULL, op TEXT NOT NULL, input_hash TEXT NOT NULL, response TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (token_id, key)) WITHOUT ROWID`,
    ...entityTriggers,
  ],
];
/** What an export contains. Downloaded prices are left out: they can be fetched again. */
export const USER_TABLES = {
  profiles: ['id', 'name', 'relation', 'pan', 'residency', 'is_senior', 'home_currency', 'is_sample', 'source', 'created_at', 'updated_at'],
  holdings: ['id', 'profile_id', 'kind', 'name', 'symbol', 'institution', 'folio', 'details', 'notes', 'source', 'created_at', 'updated_at'],
  transactions: ['id', 'holding_id', 'type', 'date', 'units', 'price', 'amount', 'fees', 'note', 'source', 'created_at', 'updated_at'],
  plans: ['id', 'holding_id', 'type', 'amount', 'day', 'start_date', 'end_date', 'target_holding_id', 'active', 'source', 'created_at', 'updated_at'],
  goals: ['id', 'profile_id', 'name', 'target_amount', 'target_date', 'inflation', 'expected_return', 'holding_ids', 'notes', 'source', 'created_at', 'updated_at'],
  remittances: ['id', 'profile_id', 'date', 'direction', 'purpose', 'currency', 'amount_foreign', 'amount_usd', 'amount_inr', 'tcs_paid', 'note', 'source', 'created_at', 'updated_at'],
  reminders: ['id', 'profile_id', 'holding_id', 'title', 'due_date', 'amount', 'done', 'note', 'source', 'created_at', 'updated_at'],
  snapshots: ['profile_id', 'date', 'value', 'invested'],
  settings: ['key', 'value'],
} as const;
