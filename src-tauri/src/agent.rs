//! Starts and stops the optional agent service. It is off until the person turns it on in Settings.
use crate::db::Db;
use serde::Serialize;
use std::{path::PathBuf, process::Child, process::Command, process::Stdio, sync::Mutex};
use tauri::State;

#[derive(Default)]
pub struct Agent(Mutex<Option<Child>>);

#[derive(Serialize)]
pub struct Info {
    program: String,
    database: String,
    inbox: String,
    installed: bool,
    running: bool,
}

impl Agent {
    pub fn stop(&self) {
        if let Ok(mut c) = self.0.lock() {
            if let Some(mut child) = c.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
    fn running(&self) -> bool {
        self.0.lock().map(|mut c| c.as_mut().is_some_and(|x| matches!(x.try_wait(), Ok(None)))).unwrap_or(false)
    }
}

fn program() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let name = if cfg!(windows) { "bharatwealth-agent.exe" } else { "bharatwealth-agent" };
    Ok(exe.with_file_name(name))
}

#[tauri::command]
pub fn agent_info(db: State<'_, Db>, agent: State<'_, Agent>) -> Result<Info, String> {
    let p = program()?;
    Ok(Info {
        installed: p.exists(),
        program: p.to_string_lossy().into_owned(),
        database: db.file().to_string_lossy().into_owned(),
        inbox: db.dir.join("inbox").to_string_lossy().into_owned(),
        running: agent.running(),
    })
}

/// The program and its arguments are fixed here; nothing from the page can change what runs.
#[tauri::command]
pub fn agent_start(db: State<'_, Db>, agent: State<'_, Agent>) -> Result<(), String> {
    if agent.running() {
        return Ok(());
    }
    let mut cmd = Command::new(program()?);
    cmd.arg("serve").arg("--db").arg(db.file()).arg("--parent").arg(std::process::id().to_string());
    cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let child = cmd.spawn().map_err(|e| format!("The agent service could not start: {e}"))?;
    *agent.0.lock().map_err(|e| e.to_string())? = Some(child);
    Ok(())
}

#[tauri::command]
pub fn agent_stop(agent: State<'_, Agent>) {
    agent.stop();
}
