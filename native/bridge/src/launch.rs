//! Starts Keiroid when an agent needs it. Keiroid writes bridge.json beside this program: what to start, and what to tell agents.
use serde_json::Value;
use std::env;
use std::fs;
use std::process::{Command, Stdio};

pub struct Config {
    pub server: String,
    pub instructions: String,
    name: String,
    browser: String,
}

impl Config {
    pub fn load() -> Self {
        let file = env::current_exe().ok().and_then(|exe| fs::read_to_string(exe.with_file_name("bridge.json")).ok());
        let config: Value = file.and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default();
        let read = |key: &str, fallback: &str| config[key].as_str().unwrap_or(fallback).to_string();
        Self { server: read("server", "keiroid"), instructions: read("instructions", ""), name: read("name", "Keiroid"), browser: read("browser", "") }
    }

    pub fn not_running(&self) -> String {
        format!("{0} is not running, or its agent server is off. Open {0} and try again.", self.name)
    }

    /// Whether the browser was started. KEIRO_NO_LAUNCH=1 (or the old WAYLINE_NO_LAUNCH=1) turns this off.
    pub fn start(&self) -> bool {
        let off = |name: &str| env::var(name).is_ok_and(|v| v == "1");
        if self.browser.is_empty() || off("KEIRO_NO_LAUNCH") || off("WAYLINE_NO_LAUNCH") {
            return false;
        }
        let mut command = Command::new(&self.browser);
        command.arg("--agent-launch").env_remove("ELECTRON_RUN_AS_NODE").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        keep_pipes();
        detach(&mut command);
        command.spawn().is_ok()
    }
}

#[cfg(windows)]
fn detach(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    const DETACHED_PROCESS: u32 = 0x8;
    const CREATE_NEW_PROCESS_GROUP: u32 = 0x200;
    command.creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP);
}

#[cfg(unix)]
fn detach(command: &mut Command) {
    use std::os::unix::process::CommandExt;
    command.process_group(0);
}

/// The browser outlives us: it must not hold the app's pipes open, or the app would wait for them to close.
#[cfg(windows)]
fn keep_pipes() {
    use std::os::windows::io::AsRawHandle;
    extern "system" {
        fn SetHandleInformation(handle: *mut std::ffi::c_void, mask: u32, flags: u32) -> i32;
    }
    const HANDLE_FLAG_INHERIT: u32 = 1;
    for handle in [std::io::stdin().as_raw_handle(), std::io::stdout().as_raw_handle(), std::io::stderr().as_raw_handle()] {
        // SAFETY: these are this process's own standard handles; a missing one (null) only makes the call fail.
        unsafe { SetHandleInformation(handle.cast(), HANDLE_FLAG_INHERIT, 0) };
    }
}

#[cfg(unix)]
fn keep_pipes() {}
