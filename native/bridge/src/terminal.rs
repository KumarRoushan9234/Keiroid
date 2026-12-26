//! `keiroid-mcp <tool> [value] [name=value …]`: one tool call from a terminal, printed as text.
//! The session stays open between commands (its id is kept in the data folder), so a tab opened by one is there for the next.
//! Keiroid ends it after some minutes without a command.
use crate::{discovery, http, Bridge, Session};
use serde_json::{json, Map, Value};
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;

const NAME: &str = "Terminal";
const USAGE: &str = "keiroid-mcp <tool> [value] [name=value …]\nkeiroid-mcp tools           what there is\n\nExample: keiroid-mcp open https://example.com\n         keiroid-mcp click tab=3 ref=e5";
const BASE64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn session_file() -> PathBuf {
    discovery::data_dir().join("terminal-session")
}

/// `name=value`, when the part before the first = is a plain name (an address with a query is not).
fn named(word: &str) -> Option<(&str, &str)> {
    word.split_once('=').filter(|(name, _)| !name.is_empty() && name.bytes().all(|b| b.is_ascii_lowercase() || b == b'_'))
}

/// The words after the tool's name as its arguments: text where the tool wants text, else a number, true, or JSON.
pub fn arguments(tool: &Value, words: &[String]) -> Result<Value, String> {
    let schema = &tool["inputSchema"];
    let mut given = Map::new();
    let mut unnamed = schema["required"].as_array().into_iter().flatten().filter_map(Value::as_str);
    for word in words {
        let (name, value) = match named(word) {
            Some(pair) => pair,
            None => (unnamed.next().ok_or_else(|| format!("What is \"{word}\"? Write it as name=value."))?, word.as_str()),
        };
        let wants = &schema["properties"][name];
        if wants.is_null() {
            return Err(format!("{} has no \"{name}\".", tool["name"].as_str().unwrap_or("This tool")));
        }
        let value = if wants["type"] == "string" { json!(value) } else { serde_json::from_str(value).unwrap_or_else(|_| json!(value)) };
        given.insert(name.into(), value);
    }
    Ok(Value::Object(given))
}

pub fn decode(text: &str) -> Vec<u8> {
    let (mut out, mut bits, mut count) = (Vec::with_capacity(text.len() / 4 * 3), 0u32, 0);
    for digit in text.bytes().filter_map(|b| BASE64.iter().position(|c| *c == b)) {
        bits = bits << 6 | digit as u32;
        count += 6;
        if count >= 8 {
            count -= 8;
            out.push((bits >> count) as u8);
        }
    }
    out
}

/// Text as it is; a picture as the path of a file.
fn show(part: &Value) {
    if let Some(text) = part["text"].as_str() {
        println!("{text}");
    } else if let Some(data) = part["data"].as_str() {
        let kind = part["mimeType"].as_str().unwrap_or("").rsplit('/').next().filter(|k| k.bytes().all(|b| b.is_ascii_alphanumeric())).unwrap_or("bin");
        let file = std::env::temp_dir().join(format!("keiroid-{}.{kind}", std::process::id()));
        match fs::write(&file, decode(data)) {
            Ok(()) => println!("{}", file.display()),
            Err(error) => eprintln!("Could not save the picture: {error}"),
        }
    }
}

fn ask(bridge: &Arc<Bridge>, method: &str, params: Value) -> Result<Value, String> {
    let answer = bridge.forward(&json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params }))?;
    match answer["error"]["message"].as_str() {
        Some(message) => Err(message.into()),
        None => Ok(answer["result"].clone()),
    }
}

fn call(bridge: &Arc<Bridge>, words: &[String]) -> Result<bool, String> {
    let tools = ask(bridge, "tools/list", json!({}))?;
    let tools = tools["tools"].as_array().cloned().unwrap_or_default();
    if words[0] == "tools" {
        for tool in &tools {
            let first = tool["description"].as_str().unwrap_or("").split(". ").next().unwrap_or("").trim_end_matches('.');
            println!("{:12} {first}", tool["name"].as_str().unwrap_or(""));
        }
        return Ok(true);
    }
    let tool = tools.iter().find(|t| t["name"] == words[0].as_str()).ok_or_else(|| format!("No tool \"{0}\". See: keiroid-mcp tools (some are switched on with: keiroid-mcp more tools='[\"{0}\"]')", words[0]))?;
    let result = ask(bridge, "tools/call", json!({ "name": words[0], "arguments": arguments(tool, &words[1..])? }))?;
    result["content"].as_array().into_iter().flatten().for_each(show);
    Ok(result["isError"] != true)
}

/// Returns the exit code.
pub fn run(bridge: &Arc<Bridge>, words: &[String]) -> i32 {
    if matches!(words[0].as_str(), "help" | "--help" | "-h") {
        println!("{USAGE}");
        return 0;
    }
    *bridge.caller.lock().unwrap() = json!({ "name": NAME, "version": env!("CARGO_PKG_VERSION") });
    let kept = fs::read_to_string(session_file()).ok().filter(|id| !id.is_empty() && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-'));
    if let (Some(found), Some(id)) = (discovery::find(), kept) {
        let ping = json!({ "jsonrpc": "2.0", "id": 0, "method": "ping" });
        if http::post(&found, &id, &ping, Some(crate::HANDSHAKE_LIMIT)).is_ok() {
            *bridge.session.lock().unwrap() = Some(Session { found, id });
        }
    }
    let done = call(bridge, words);
    if let Some(session) = &*bridge.session.lock().unwrap() {
        let _ = fs::write(session_file(), &session.id); // without it the next command only starts a new session
    }
    match done {
        Ok(true) => 0,
        Ok(false) => 1,
        Err(message) => {
            eprintln!("{message}");
            1
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(list: &[&str]) -> Vec<String> {
        list.iter().map(ToString::to_string).collect()
    }

    #[test]
    fn reads_arguments_as_the_tool_wants_them() {
        let tool = json!({ "name": "open", "inputSchema": { "properties": { "url": { "type": "string" }, "tab": { "anyOf": [] }, "hard": { "type": "boolean" }, "text": { "type": "string" } }, "required": ["url"] } });
        let got = arguments(&tool, &words(&["https://a.example/?q=1", "tab=3", "hard=true", "text=42"])).unwrap();
        assert_eq!(got, json!({ "url": "https://a.example/?q=1", "tab": 3, "hard": true, "text": "42" }));
        assert_eq!(arguments(&tool, &words(&["url=x", "tab=shop"])).unwrap()["tab"], "shop");
        assert!(arguments(&tool, &words(&["a", "b"])).is_err());
        assert!(arguments(&tool, &words(&["a", "nope=1"])).is_err());
    }

    #[test]
    fn reads_pictures() {
        assert_eq!(decode("aGVsbG8="), b"hello");
        assert_eq!(decode("iVBORw0K"), [0x89, b'P', b'N', b'G', 0x0d, 0x0a]);
    }
}
