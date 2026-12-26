//! Finds the running browser through agent.json in its data folder, so no token goes into any app's config.
use serde_json::Value;
use std::env;
use std::fs;
use std::path::PathBuf;

/// The product's folder, then its old names (a browser moves its folder on the first start under a new name).
const FOLDERS: [&str; 4] = ["Keiroid", "Keiro", "Wayline", "Keiro Browser"];
const TOKEN_CHARS: usize = 64;

/// Where the agent server listens, always on this computer.
#[derive(Clone, PartialEq)]
pub struct Found {
    /// As written in the Host header.
    pub host: String,
    pub port: u16,
    pub token: String,
}

fn home() -> PathBuf {
    PathBuf::from(env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).unwrap_or_default())
}

pub fn data_dir() -> PathBuf {
    if let Some(dir) = env::var_os("KEIRO_DATA_DIR").filter(|d| !d.is_empty()) {
        return dir.into();
    }
    let root = if cfg!(windows) {
        env::var_os("APPDATA").map_or_else(|| home().join("AppData").join("Roaming"), PathBuf::from)
    } else if cfg!(target_os = "macos") {
        home().join("Library").join("Application Support")
    } else {
        env::var_os("XDG_CONFIG_HOME").map_or_else(|| home().join(".config"), PathBuf::from)
    };
    FOLDERS.iter().map(|name| root.join(name)).find(|p| p.exists()).unwrap_or_else(|| root.join(FOLDERS[0]))
}

/// Only Keiroid's own address on this computer, so a tampered file can't send the token anywhere else.
pub fn parse(text: &str) -> Option<Found> {
    let file: Value = serde_json::from_str(text).ok()?;
    let token = file["token"].as_str()?;
    if token.len() != TOKEN_CHARS || !token.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let (host, port) = file["url"].as_str()?.strip_prefix("http://")?.strip_suffix("/mcp")?.rsplit_once(':')?;
    if !["127.0.0.1", "localhost", "[::1]"].contains(&host) {
        return None;
    }
    Some(Found { host: host.into(), port: port.parse().ok()?, token: token.into() })
}

pub fn find() -> Option<Found> {
    parse(&fs::read_to_string(data_dir().join("agent.json")).ok()?)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(url: &str, token: &str) -> String {
        serde_json::json!({ "url": url, "token": token }).to_string()
    }

    #[test]
    fn takes_only_this_computer() {
        let token = "ab".repeat(32);
        let found = parse(&file("http://127.0.0.1:7777/mcp", &token)).unwrap();
        assert_eq!((found.host.as_str(), found.port), ("127.0.0.1", 7777));
        for url in ["http://evil.com:80/mcp", "http://127.0.0.1@evil.com:80/mcp", "https://127.0.0.1:1/mcp", "http://127.0.0.1:1/other", "http://127.0.0.1/mcp", "http://127.0.0.1:99999/mcp"] {
            assert!(parse(&file(url, &token)).is_none(), "{url}");
        }
    }

    #[test]
    fn refuses_a_token_that_could_add_headers() {
        assert!(parse(&file("http://127.0.0.1:1/mcp", "x\r\nHost: evil")).is_none());
    }
}
