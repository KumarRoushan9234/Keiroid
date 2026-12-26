//! stdio bridge to Keiroid's agent server, for coding apps that start a command (Claude Code, Cursor, Codex and others).
//! One runs per connected app for as long as that app is open, so it is native: about 1 MB instead of a whole Node.
//! It does what bin/keiroid-mcp.js does, which stays for systems without this program. No unsafe input reaches a shell:
//! the only program it starts is the one named in bridge.json, which Keiroid writes beside it.
mod discovery;
mod http;
mod launch;
mod terminal;

use discovery::Found;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::io::{self, BufRead, Write};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

const PROTOCOLS: [&str; 5] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05", "2024-10-07"];
const LAUNCH_WAIT: Duration = Duration::from_secs(30);
const LAUNCH_POLL: Duration = Duration::from_millis(500);
/// Requests to open a session answer at once; a tool call may wait minutes for the person, so it has no limit.
const HANDSHAKE_LIMIT: Duration = Duration::from_secs(10);
const GOODBYE_LIMIT: Duration = Duration::from_millis(1500);
/// A thread only waits on one socket and parses one answer.
const STACK_BYTES: usize = 256 * 1024;
const PARSE_ERROR: i64 = -32700;
const UNKNOWN_METHOD: i64 = -32601;
const INTERNAL_ERROR: i64 = -32603;

/// An open session with the browser.
#[derive(Clone, PartialEq)]
struct Session {
    found: Found,
    id: String,
}

struct Bridge {
    config: launch::Config,
    caller: Mutex<Value>,
    /// The app can show the person a question in its chat.
    can_ask: Mutex<bool>,
    session: Mutex<Option<Session>>,
    launched: Mutex<bool>,
    /// Requests the app took back: their answers are dropped.
    cancelled: Mutex<HashSet<String>>,
    out: Mutex<io::Stdout>,
}

impl Bridge {
    fn send(&self, message: &Value) {
        let mut out = self.out.lock().unwrap();
        // The app has gone: stdin ends too, and that is where we leave.
        let _ = writeln!(out, "{message}");
        let _ = out.flush();
    }

    /// Open a session with the running browser.
    fn handshake(&self, found: &Found) -> Result<Session, http::Error> {
        let caller = self.caller.lock().unwrap().clone();
        let can = if *self.can_ask.lock().unwrap() { json!({ "elicitation": {} }) } else { json!({}) };
        let hello = json!({ "jsonrpc": "2.0", "id": 0, "method": "initialize", "params": { "protocolVersion": PROTOCOLS[0], "capabilities": can, "clientInfo": caller } });
        let reply = http::post(found, "", &hello, Some(HANDSHAKE_LIMIT))?;
        let id = reply.session.clone();
        reply.answer(&json!(0))?;
        let ready = json!({ "jsonrpc": "2.0", "method": "notifications/initialized" });
        http::post(found, &id, &ready, Some(HANDSHAKE_LIMIT))?;
        Ok(Session { found: found.clone(), id })
    }

    /// The open session, or a new one. Starts Keiroid when it isn't running.
    fn connect(self: &Arc<Self>) -> Result<Session, String> {
        let mut current = self.session.lock().unwrap();
        if let Some(session) = &*current {
            return Ok(session.clone());
        }
        let mut opened = discovery::find().and_then(|found| self.handshake(&found).ok());
        if opened.is_none() && self.launch() {
            let until = Instant::now() + LAUNCH_WAIT;
            while opened.is_none() && Instant::now() < until {
                thread::sleep(LAUNCH_POLL);
                opened = discovery::find().and_then(|found| self.handshake(&found).ok());
            }
        }
        let session = opened.ok_or_else(|| self.config.not_running())?;
        *current = Some(session.clone());
        let (bridge, listening) = (Arc::clone(self), session.clone());
        spawn(move || bridge.listen(&listening));
        Ok(session)
    }

    /// Once per run: a browser that won't start isn't started again and again.
    fn launch(&self) -> bool {
        let mut launched = self.launched.lock().unwrap();
        if *launched {
            return false;
        }
        *launched = self.config.start();
        *launched
    }

    /// Pass on the browser's own messages: tools switched on or off, and questions for the person (or taking one back).
    fn listen(&self, session: &Session) {
        let _ = http::listen(&session.found, &session.id, |message| {
            if message["method"] == "notifications/tools/list_changed" {
                self.send(&json!({ "jsonrpc": "2.0", "method": "notifications/tools/list_changed" }));
            } else if message["method"] == "elicitation/create" || message["method"] == "notifications/cancelled" {
                self.send(&message);
            }
        });
    }

    /// Drop a dead session, unless another request has opened a new one already.
    fn forget(&self, dead: &Session) {
        let mut current = self.session.lock().unwrap();
        if current.as_ref() == Some(dead) {
            *current = None;
        }
    }

    /// Send a request on. It is sent a second time only when the browser never took it (it restarted, or the session is
    /// gone): a click or a submit that ran but lost its answer must not run twice.
    fn forward(self: &Arc<Self>, request: &Value) -> Result<Value, String> {
        let mut retried = false;
        loop {
            let session = self.connect()?;
            match http::post(&session.found, &session.id, request, None).and_then(|reply| reply.answer(&request["id"])) {
                Ok(answer) => return Ok(answer),
                Err(error) => {
                    self.forget(&session);
                    if retried || !(error.never_ran || request["method"] == "tools/list") {
                        return Err(error.message);
                    }
                    retried = true;
                }
            }
        }
    }

    /// The app's answer to a question goes to the browser that asked. If it is gone, so is the question.
    fn pass_answer(&self, answer: &Value) {
        let session = self.session.lock().unwrap().clone();
        if let Some(session) = session {
            let _ = http::post(&session.found, &session.id, answer, Some(HANDSHAKE_LIMIT));
        }
    }

    fn initialize(&self, request: &Value) -> Value {
        let params = &request["params"];
        *self.can_ask.lock().unwrap() = params["capabilities"]["elicitation"].is_object();
        if params["clientInfo"].is_object() {
            *self.caller.lock().unwrap() = params["clientInfo"].clone();
        }
        let asked = params["protocolVersion"].as_str().unwrap_or("");
        let version = if PROTOCOLS.contains(&asked) { asked } else { PROTOCOLS[0] };
        json!({ "protocolVersion": version, "capabilities": { "tools": { "listChanged": true } }, "serverInfo": { "name": self.config.server, "version": env!("CARGO_PKG_VERSION") }, "instructions": self.config.instructions })
    }

    fn handle(self: &Arc<Self>, request: Value) {
        let id = request["id"].clone();
        let answer = match request["method"].as_str().unwrap_or("") {
            "initialize" => json!({ "jsonrpc": "2.0", "id": id, "result": self.initialize(&request) }),
            "ping" => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
            method @ ("tools/list" | "tools/call") => self.forward(&request).unwrap_or_else(|message| {
                if method == "tools/call" {
                    json!({ "jsonrpc": "2.0", "id": id, "result": { "content": [{ "type": "text", "text": message }], "isError": true } })
                } else {
                    failure(&id, INTERNAL_ERROR, &message)
                }
            }),
            _ => failure(&id, UNKNOWN_METHOD, "Method not found"),
        };
        if !self.cancelled.lock().unwrap().remove(&id.to_string()) {
            self.send(&answer);
        }
    }

    /// The app closed us: end the session, or it stays listed in Keiroid as connected.
    fn leave(&self) {
        // A connection being opened right now holds the lock: don't wait for it.
        if let Ok(current) = self.session.try_lock() {
            if let Some(session) = &*current {
                let _ = http::end(&session.found, &session.id, GOODBYE_LIMIT);
            }
        }
    }
}

fn failure(id: &Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

fn spawn(work: impl FnOnce() + Send + 'static) {
    if let Err(error) = thread::Builder::new().stack_size(STACK_BYTES).spawn(work) {
        eprintln!("Could not start a thread: {error}");
    }
}

fn main() {
    let bridge = Arc::new(Bridge {
        config: launch::Config::load(),
        caller: Mutex::new(json!({ "name": "keiroid-mcp", "version": env!("CARGO_PKG_VERSION") })),
        session: Mutex::new(None),
        can_ask: Mutex::new(false),
        launched: Mutex::new(false),
        cancelled: Mutex::new(HashSet::new()),
        out: Mutex::new(io::stdout()),
    });
    let words: Vec<String> = std::env::args().skip(1).collect();
    if !words.is_empty() {
        std::process::exit(terminal::run(&bridge, &words));
    }
    for line in io::stdin().lock().split(b'\n') {
        let Ok(line) = line else { break };
        if line.iter().all(u8::is_ascii_whitespace) {
            continue;
        }
        let Ok(message) = serde_json::from_slice::<Value>(&line) else {
            bridge.send(&failure(&Value::Null, PARSE_ERROR, "Parse error"));
            continue;
        };
        if message["method"] == "notifications/cancelled" {
            bridge.cancelled.lock().unwrap().insert(message["params"]["requestId"].to_string());
        } else if message["method"] == "initialize" {
            // Answered here, in order: what follows depends on who is calling.
            bridge.handle(message);
        } else if message["id"].is_null() {
            continue; // other notifications
        } else if message["method"].is_null() {
            let bridge = Arc::clone(&bridge);
            spawn(move || bridge.pass_answer(&message));
        } else {
            let bridge = Arc::clone(&bridge);
            spawn(move || bridge.handle(message));
        }
    }
    bridge.leave();
}
