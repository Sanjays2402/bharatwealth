use rusqlite::{backup::Backup, params_from_iter, types::Value as Sql, types::ValueRef, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Number, Value};
use std::{fs, path::PathBuf, sync::Mutex, time::Duration, time::UNIX_EPOCH};
use tauri::State;

const KEEP: usize = 14;

pub struct Db {
    conn: Mutex<Connection>,
    pub dir: PathBuf,
}

#[derive(Deserialize)]
pub struct Stmt {
    sql: String,
    rows: Vec<Vec<Value>>,
}

#[derive(Serialize)]
pub struct BackupFile {
    name: String,
    created: u64,
    size: u64,
}

fn text<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

fn to_sql(v: &Value) -> Sql {
    match v {
        Value::Null => Sql::Null,
        Value::Bool(b) => Sql::Integer(*b as i64),
        Value::Number(n) => n.as_i64().map(Sql::Integer).unwrap_or_else(|| Sql::Real(n.as_f64().unwrap_or(0.0))),
        Value::String(s) => Sql::Text(s.clone()),
        other => Sql::Text(other.to_string()),
    }
}

fn from_sql(v: ValueRef<'_>) -> Value {
    match v {
        ValueRef::Null | ValueRef::Blob(_) => Value::Null,
        ValueRef::Integer(i) => Value::from(i),
        ValueRef::Real(f) => Number::from_f64(f).map(Value::Number).unwrap_or(Value::Null),
        ValueRef::Text(t) => Value::from(String::from_utf8_lossy(t).into_owned()),
    }
}

impl Db {
    pub fn open(dir: PathBuf) -> Result<Self, Box<dyn std::error::Error>> {
        fs::create_dir_all(dir.join("backups"))?;
        let conn = Connection::open(dir.join("bharatwealth.db"))?;
        // The agent service may have the same file open, so wait for a lock instead of failing.
        conn.busy_timeout(Duration::from_secs(5))?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.pragma_update(None, "synchronous", "FULL")?;
        Ok(Self { conn: Mutex::new(conn), dir })
    }
    pub fn file(&self) -> PathBuf {
        self.dir.join("bharatwealth.db")
    }
    fn backup_path(&self, name: &str) -> Result<PathBuf, String> {
        let ok = name.ends_with(".db") && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.')) && !name.contains("..");
        if ok { Ok(self.dir.join("backups").join(name)) } else { Err("Unknown backup".into()) }
    }
}

#[tauri::command(async)]
pub fn db_select(db: State<'_, Db>, sql: String, params: Vec<Value>) -> Result<Vec<Map<String, Value>>, String> {
    let conn = db.conn.lock().map_err(text)?;
    let mut st = conn.prepare(&sql).map_err(text)?;
    if !st.readonly() {
        return Err("Reads only".into());
    }
    let names: Vec<String> = st.column_names().into_iter().map(String::from).collect();
    let mut rows = st.query(params_from_iter(params.iter().map(to_sql))).map_err(text)?;
    let mut out = Vec::new();
    while let Some(r) = rows.next().map_err(text)? {
        let mut m = Map::with_capacity(names.len());
        for (i, n) in names.iter().enumerate() {
            m.insert(n.clone(), from_sql(r.get_ref(i).map_err(text)?));
        }
        out.push(m);
    }
    Ok(out)
}

/// Runs every statement in one transaction; dropping it uncommitted rolls everything back.
#[tauri::command(async)]
pub fn db_batch(db: State<'_, Db>, stmts: Vec<Stmt>) -> Result<(), String> {
    let mut conn = db.conn.lock().map_err(text)?;
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(text)?;
    for s in &stmts {
        let mut st = tx.prepare(&s.sql).map_err(text)?;
        for row in &s.rows {
            // Some statements (PRAGMA) return rows, so step through instead of using execute().
            let mut r = st.query(params_from_iter(row.iter().map(to_sql))).map_err(text)?;
            while r.next().map_err(text)?.is_some() {}
        }
    }
    tx.commit().map_err(text)
}

fn list(db: &Db) -> Result<Vec<BackupFile>, String> {
    let mut v: Vec<BackupFile> = fs::read_dir(db.dir.join("backups"))
        .map_err(text)?
        .flatten()
        .filter_map(|e| {
            let m = e.metadata().ok()?;
            let name = e.file_name().into_string().ok()?;
            let created = m.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_millis() as u64;
            name.ends_with(".db").then_some(BackupFile { name, created, size: m.len() })
        })
        .collect();
    v.sort_by_key(|b| std::cmp::Reverse(b.created));
    Ok(v)
}

#[tauri::command(async)]
pub fn backup_create(db: State<'_, Db>, reason: String) -> Result<String, String> {
    let tag: String = reason.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').take(24).collect();
    let conn = db.conn.lock().map_err(text)?;
    let stamp: String = conn.query_row("SELECT strftime('%Y%m%d-%H%M%f','now')", [], |r| r.get(0)).map_err(text)?;
    let name = format!("{}-{}.db", stamp.replace('.', ""), tag);
    let path = db.backup_path(&name)?;
    conn.execute("VACUUM INTO ?1", [path.to_string_lossy()]).map_err(text)?;
    for old in list(&db)?.into_iter().skip(KEEP) {
        let _ = fs::remove_file(db.backup_path(&old.name)?);
    }
    Ok(name)
}

#[tauri::command(async)]
pub fn backup_list(db: State<'_, Db>) -> Result<Vec<BackupFile>, String> {
    list(&db)
}

#[tauri::command(async)]
pub fn backup_restore(db: State<'_, Db>, name: String) -> Result<(), String> {
    let src = Connection::open_with_flags(db.backup_path(&name)?, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(text)?;
    let check: String = src.query_row("PRAGMA integrity_check", [], |r| r.get(0)).map_err(text)?;
    if check != "ok" {
        return Err("That backup is damaged".into());
    }
    let mut conn = db.conn.lock().map_err(text)?;
    let b = Backup::new(&src, &mut conn).map_err(text)?;
    b.run_to_completion(200, Duration::from_millis(5), None).map_err(text)
}

#[tauri::command]
pub fn backup_dir(db: State<'_, Db>) -> String {
    db.dir.join("backups").to_string_lossy().into_owned()
}
