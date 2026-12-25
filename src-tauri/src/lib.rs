//! Desktop shell. All finance logic lives in TypeScript; this file owns the database file,
//! its backups, and the optional agent service process.
mod agent;
mod db;

use tauri::{Manager, RunEvent};

/// Opens a web page in the person's own browser. Only https, so it can never launch a file or program.
#[tauri::command]
fn open_link(app: tauri::AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    if !url.starts_with("https://") {
        return Err("Only https links can be opened".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

/// Writes a file to the place chosen in the save dialog.
#[tauri::command]
fn write_export(path: String, contents: String) -> Result<(), String> {
    let p = std::path::Path::new(&path);
    match p.extension().and_then(|e| e.to_str()) {
        Some("bharatwealth" | "csv" | "json" | "ics") => std::fs::write(p, contents).map_err(|e| e.to_string()),
        _ => Err("Unexpected file type".into()),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            app.manage(db::Db::open(dir)?);
            app.manage(agent::Agent::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            open_link,
            write_export,
            db::db_select,
            db::db_batch,
            db::backup_create,
            db::backup_list,
            db::backup_restore,
            db::backup_dir,
            agent::agent_info,
            agent::agent_start,
            agent::agent_stop
        ])
        .build(tauri::generate_context!())
        .expect("BharatWealth could not start")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                app.state::<agent::Agent>().stop();
            }
        });
}
