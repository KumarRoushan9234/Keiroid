//! The little HTTP the bridge needs: requests to 127.0.0.1, answered with JSON or a stream of events (SSE).
use crate::discovery::Found;
use serde_json::Value;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::time::Duration;

const CONNECT_LIMIT: Duration = Duration::from_secs(3);
/// The largest answer is a full-page screenshot.
const MAX_MESSAGE: usize = 64 * 1024 * 1024;
const MAX_LINE: u64 = 64 * 1024;

pub struct Error {
    pub message: String,
    /// The browser certainly didn't run the request, so it can be sent again.
    pub never_ran: bool,
}

impl From<io::Error> for Error {
    fn from(error: io::Error) -> Self {
        Self { message: format!("The connection to Keiroid was lost: {error}"), never_ran: false }
    }
}

fn bad(what: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, what.to_string())
}

/// A response whose headers have been read.
pub struct Reply {
    pub session: String,
    events: bool,
    body: Body,
}

impl Reply {
    /// The message that answers request `id`.
    pub fn answer(self, id: &Value) -> Result<Value, Error> {
        let mut found = None;
        self.each(|message| {
            if message["id"] == *id && message["method"].is_null() {
                found = Some(message);
            }
            found.is_none()
        })?;
        found.ok_or_else(|| bad("no answer came").into())
    }

    /// Every message, until `keep_going` says stop or the response ends.
    fn each(self, mut keep_going: impl FnMut(Value) -> bool) -> io::Result<()> {
        let mut body = BufReader::new(self.body);
        if !self.events {
            let mut text = Vec::new();
            body.take(MAX_MESSAGE as u64).read_to_end(&mut text)?;
            keep_going(serde_json::from_slice(&text)?);
            return Ok(());
        }
        let mut data = Vec::new();
        let mut line = Vec::new();
        loop {
            line.clear();
            let read = body.by_ref().take(MAX_MESSAGE as u64).read_until(b'\n', &mut line)?;
            let text = line.trim_ascii_end();
            if let Some(part) = text.strip_prefix(b"data:") {
                if data.len() + part.len() > MAX_MESSAGE {
                    return Err(bad("the answer is too large"));
                }
                data.extend_from_slice(part.trim_ascii_start());
            } else if text.is_empty() && !data.is_empty() {
                let message = serde_json::from_slice(&data)?;
                data.clear();
                if !keep_going(message) {
                    return Ok(());
                }
            }
            if read == 0 {
                return Ok(());
            }
        }
    }
}

/// A body of a known length, in chunks, or up to the end of the connection.
enum Body {
    Rest(BufReader<TcpStream>),
    Sized(io::Take<BufReader<TcpStream>>),
    Chunked { from: BufReader<TcpStream>, left: u64, done: bool },
}

impl Read for Body {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        match self {
            Self::Rest(from) => from.read(buffer),
            Self::Sized(from) => from.read(buffer),
            Self::Chunked { from, left, done } => {
                if *done || buffer.is_empty() {
                    return Ok(0);
                }
                if *left == 0 {
                    let size = read_line(from)?;
                    *left = u64::from_str_radix(size.split(';').next().unwrap_or("").trim(), 16).map_err(|_| bad("a broken chunk"))?;
                    if *left == 0 {
                        *done = true;
                        return Ok(0);
                    }
                }
                let most = buffer.len().min(usize::try_from(*left).unwrap_or(usize::MAX));
                let read = from.read(&mut buffer[..most])?;
                if read == 0 {
                    return Err(io::ErrorKind::UnexpectedEof.into());
                }
                *left -= read as u64;
                if *left == 0 {
                    read_line(from)?;
                }
                Ok(read)
            }
        }
    }
}

fn read_line(from: &mut BufReader<TcpStream>) -> io::Result<String> {
    let mut line = String::new();
    if from.by_ref().take(MAX_LINE).read_line(&mut line)? == 0 {
        return Err(io::ErrorKind::UnexpectedEof.into());
    }
    Ok(line.trim_end().to_string())
}

fn request(found: &Found, method: &str, session: &str, body: &[u8], limit: Option<Duration>) -> Result<Reply, Error> {
    let address = if found.host == "[::1]" { SocketAddr::from((std::net::Ipv6Addr::LOCALHOST, found.port)) } else { SocketAddr::from((Ipv4Addr::LOCALHOST, found.port)) };
    let mut stream = TcpStream::connect_timeout(&address, CONNECT_LIMIT).map_err(|e| Error { never_ran: true, ..e.into() })?;
    stream.set_nodelay(true)?;
    stream.set_read_timeout(limit)?;
    let mut head = format!("{method} /mcp HTTP/1.1\r\nHost: {}:{}\r\nAuthorization: Bearer {}\r\nConnection: close\r\nContent-Length: {}\r\n", found.host, found.port, found.token, body.len());
    head += if method == "GET" { "Accept: text/event-stream\r\n" } else { "Accept: application/json, text/event-stream\r\nContent-Type: application/json\r\n" };
    if !session.is_empty() {
        head += &format!("Mcp-Session-Id: {session}\r\nMcp-Protocol-Version: {}\r\n", crate::PROTOCOLS[0]);
    }
    stream.write_all(format!("{head}\r\n").as_bytes())?;
    stream.write_all(body)?;

    let mut from = BufReader::new(stream);
    let status: u16 = read_line(&mut from)?.split(' ').nth(1).and_then(|s| s.parse().ok()).ok_or_else(|| bad("not an HTTP answer"))?;
    let (mut new_session, mut events, mut chunked, mut length) = (String::new(), false, false, None);
    loop {
        let line = read_line(&mut from)?;
        if line.is_empty() {
            break;
        }
        let Some((name, value)) = line.split_once(':') else { continue };
        let value = value.trim();
        match name.to_ascii_lowercase().as_str() {
            "mcp-session-id" => new_session = value.to_string(),
            "content-type" => events = value.starts_with("text/event-stream"),
            "transfer-encoding" => chunked = value.eq_ignore_ascii_case("chunked"),
            "content-length" => length = value.parse().ok(),
            _ => {}
        }
    }
    if !(200..300).contains(&status) {
        // Refused before any tool ran: a new token (403) or a session from before a restart (404).
        return Err(Error { message: format!("Keiroid answered {status}"), never_ran: status == 403 || status == 404 });
    }
    let body = if chunked { Body::Chunked { from, left: 0, done: false } } else if let Some(n) = length { Body::Sized(from.take(n)) } else { Body::Rest(from) };
    Ok(Reply { session: new_session, events, body })
}

pub fn post(found: &Found, session: &str, message: &Value, limit: Option<Duration>) -> Result<Reply, Error> {
    request(found, "POST", session, message.to_string().as_bytes(), limit)
}

/// The browser's own messages, for as long as the session lasts.
pub fn listen(found: &Found, session: &str, mut on: impl FnMut(Value)) -> Result<(), Error> {
    let reply = request(found, "GET", session, b"", None)?;
    reply.each(|message| {
        on(message);
        true
    })?;
    Ok(())
}

/// End the session.
pub fn end(found: &Found, session: &str, limit: Duration) -> Result<(), Error> {
    request(found, "DELETE", session, b"", Some(limit)).map(|_| ())
}
