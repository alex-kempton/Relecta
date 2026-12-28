//! Lets an AI assistant from outside work on the project that is open, over the Model
//! Context Protocol (MCP). What it can read and do is decided in `relecta-core`; here is
//! only who may ask.
//!
//! There are two standard ways in. Programs that connect to an address use the server
//! below, which listens on this computer only and wants a key. Programs that start a
//! server themselves run `relecta --mcp`: that never opens a project, but passes the
//! questions on to the same server.

use std::borrow::Cow;
use std::collections::BTreeMap;
use std::convert::Infallible;
use std::io::{Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use http_body_util::{combinators::BoxBody, BodyExt, Full};
use hyper::body::{Bytes, Incoming};
use hyper::header::{HeaderMap, HeaderValue, AUTHORIZATION, CONTENT_TYPE, HOST, ORIGIN, WWW_AUTHENTICATE};
use hyper::{Request, Response, StatusCode};
use hyper_util::rt::{TokioIo, TokioTimer};
use relecta_core::{random_name, tools, Error, ABOUT};
use rmcp::model::{
    CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, Implementation, ListToolsResult,
    PaginatedRequestParams, ServerCapabilities, ServerConfig, Tool, ToolAnnotations,
};
use rmcp::service::RequestContext;
use rmcp::transport::streamable_http_server::session::never::NeverSessionManager;
use rmcp::transport::streamable_http_server::{StreamableHttpServerConfig, StreamableHttpService};
use rmcp::{ErrorData, RoleServer, ServerHandler, ServiceExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};
use tokio_util::sync::{CancellationToken, DropGuard};

use crate::{can_share, data_dir, failure, lock, App, Reply, Shared};

const PATH: &str = "/mcp";
/// More than the largest request that makes sense: fifty long quotes.
const LARGEST_REQUEST: usize = 2 << 20;
const MOST_CONNECTIONS: usize = 32;
/// Ports in this range aren't handed out to other programs by themselves.
const PORTS: std::ops::Range<u16> = 20_000..30_000;
const KEY: &str = "RELECTA_KEY";
const PORT: &str = "RELECTA_PORT";
const OFF: &str = "Relecta isn't available. Ask the user to open the project in Relecta and to turn on access for the assistant there.";

/// Where an assistant finds a project, and what it has to know. The same each time, so
/// that it has to be set up only once. Kept outside the project and its backups.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
struct Door {
    port: u16,
    key: String,
}

impl Door {
    fn new() -> (Door, TcpListener) {
        loop {
            let number = u64::from_str_radix(&random_name(), 16).unwrap_or_default();
            let port = PORTS.start + (number % u64::from(PORTS.end - PORTS.start)) as u16;
            if let Ok(listener) = TcpListener::bind((Ipv4Addr::LOCALHOST, port)) {
                return (Door { port, key: (0..4).map(|_| random_name()).collect() }, listener);
            }
        }
    }
}

/// While this exists, an assistant can read the project that is open.
pub struct Access {
    door: Door,
    /// Which time it was turned on, so that a late question isn't answered about another project.
    time: String,
    _stop: DropGuard,
}

/// What someone needs to set up their assistant.
#[derive(Serialize)]
pub struct Settings {
    address: String,
    key: String,
    /// For programs that connect to an address, and for those that start a server.
    by_address: String,
    by_program: String,
}

impl Access {
    fn settings(&self) -> Settings {
        let Door { port, key } = &self.door;
        let address = format!("http://127.0.0.1:{port}{PATH}");
        // An AppImage runs from a temporary place, but says where it really is.
        let program = std::env::var_os("APPIMAGE").map(Into::into).or_else(|| std::env::current_exe().ok());
        let program = program.unwrap_or_default().display().to_string();
        let pretty = |server: Value| {
            serde_json::to_string_pretty(&json!({"mcpServers": {"relecta": server}})).unwrap_or_default()
        };
        Settings {
            by_address: pretty(json!({"type": "http", "url": address, "headers": {"Authorization": format!("Bearer {key}")}})),
            by_program: pretty(json!({"command": program, "args": ["--mcp"], "env": {KEY: key, PORT: port.to_string()}})),
            address,
            key: key.clone(),
        }
    }
}

// ---- who has which key ---------------------------------------------------------------------

type Doors = BTreeMap<String, Door>;

fn read_doors(file: &Path) -> Doors {
    std::fs::read(file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

/// Only this user can read it.
fn write_doors(file: &Path, doors: &Doors) -> relecta_core::Result<()> {
    let tmp = file.with_extension(format!("{}.tmp", random_name()));
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let written = options.open(&tmp).and_then(|mut f| f.write_all(&serde_json::to_vec(doors)?)).and_then(|()| std::fs::rename(&tmp, file));
    if written.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    Ok(written?)
}

/// Its projects are known by the name of their folder, which is random.
fn name_of(project: &str) -> String {
    Path::new(project).file_name().unwrap_or_default().to_string_lossy().into_owned()
}

/// The keys of projects that are no longer there are of no use.
pub fn forget(handle: &AppHandle, project: &Path) -> Reply<()> {
    let file = data_dir(handle)?.join("assistant.json");
    let mut doors = read_doors(&file);
    if doors.remove(&name_of(&project.to_string_lossy())).is_some() {
        write_doors(&file, &doors)?;
    }
    Ok(())
}

// ---- turning it on and off -------------------------------------------------------------------

/// Only until the project is closed. With `renew`, whoever had the key before has to get the new one.
#[tauri::command(async)]
pub fn allow_assistant(handle: AppHandle, app: Shared, renew: bool) -> Reply<Settings> {
    if !can_share() {
        return Err(failure("An assistant can't be used on iPad."));
    }
    let file = data_dir(&handle)?.join("assistant.json");
    let mut app = lock(&app);
    let project = name_of(&app.project()?.snapshot()?.path);
    // Stops the one before.
    app.access = None;
    let mut doors = read_doors(&file);
    // If something else is at that address now, it may have been told the key.
    let before = doors.get(&project).filter(|_| !renew).cloned();
    let before = before.and_then(|door| Some((TcpListener::bind((Ipv4Addr::LOCALHOST, door.port)).ok()?, door)));
    let (door, listener) = before.map_or_else(Door::new, |(listener, door)| (door, listener));
    if doors.get(&project) != Some(&door) {
        doors.insert(project, door.clone());
        write_doors(&file, &doors)?;
    }
    listener.set_nonblocking(true).map_err(Error::from)?;
    let stop = CancellationToken::new();
    let time = random_name();
    let relecta = Relecta::Here { handle, time: time.clone() };
    tauri::async_runtime::spawn(serve(listener, door.clone(), relecta, stop.clone()));
    let access = Access { door, time, _stop: stop.drop_guard() };
    let settings = access.settings();
    app.access = Some(access);
    Ok(settings)
}

#[tauri::command(async)]
pub fn stop_assistant(app: Shared) {
    lock(&app).access = None;
}

// ---- the server ----------------------------------------------------------------------------------

type Answer = Response<BoxBody<Bytes, Infallible>>;

async fn serve(listener: TcpListener, door: Door, relecta: Relecta, stop: CancellationToken) {
    let Ok(listener) = tokio::net::TcpListener::from_std(listener) else { return };
    let config = StreamableHttpServerConfig::default()
        .with_legacy_session_mode(false)
        .with_json_response(true)
        .enforce_origin_validation()
        .with_max_request_body_bytes(LARGEST_REQUEST)
        .with_cancellation_token(stop.clone());
    let service = StreamableHttpService::new(move || Ok(relecta.clone()), Arc::new(NeverSessionManager::default()), config);
    let room = Arc::new(Semaphore::new(MOST_CONNECTIONS));
    loop {
        let next = async {
            let permit = room.clone().acquire_owned().await.ok()?;
            Some((listener.accept().await, permit))
        };
        let (connection, permit): (_, OwnedSemaphorePermit) = tokio::select! {
            _ = stop.cancelled() => return,
            next = next => match next { Some(next) => next, None => return },
        };
        let Ok((connection, _)) = connection else {
            tokio::time::sleep(Duration::from_millis(100)).await;
            continue;
        };
        let (service, door, stop) = (service.clone(), door.clone(), stop.clone());
        tokio::spawn(async move {
            let _permit = permit;
            let answer = hyper::service::service_fn(move |request: Request<Incoming>| {
                let (service, door) = (service.clone(), door.clone());
                async move {
                    Ok::<Answer, Infallible>(match check(request.uri().path(), request.headers(), &door) {
                        Ok(()) => service.handle(request).await,
                        Err(refusal) => refuse(refusal),
                    })
                }
            });
            let connection = hyper::server::conn::http1::Builder::new()
                .timer(TokioTimer::new())
                .header_read_timeout(Duration::from_secs(30))
                .serve_connection(TokioIo::new(connection), answer);
            tokio::select! {
                _ = stop.cancelled() => {}
                _ = connection => {}
            }
        });
    }
}

fn refuse(status: StatusCode) -> Answer {
    let mut answer = Response::new(Full::new(Bytes::new()).boxed());
    *answer.status_mut() = status;
    if status == StatusCode::UNAUTHORIZED {
        answer.headers_mut().insert(WWW_AUTHENTICATE, HeaderValue::from_static("Bearer"));
    }
    answer
}

/// Web pages always say where they come from, and can't have the key. A page that made
/// its own name lead to this computer would say that name as the host.
fn check(path: &str, headers: &HeaderMap, door: &Door) -> Result<(), StatusCode> {
    let only = |name| {
        let mut all = headers.get_all(name).iter();
        all.next().filter(|_| all.next().is_none()).and_then(|v| v.to_str().ok())
    };
    let host = only(HOST).unwrap_or_default();
    let known = ["127.0.0.1", "localhost"].iter().any(|name| host.eq_ignore_ascii_case(&format!("{name}:{}", door.port)));
    if !known || headers.contains_key(ORIGIN) {
        return Err(StatusCode::FORBIDDEN);
    }
    let given = only(AUTHORIZATION).and_then(|v| v.split_once(' ')).filter(|(kind, _)| kind.eq_ignore_ascii_case("bearer"));
    if !given.is_some_and(|(_, key)| same(key.trim().as_bytes(), door.key.as_bytes())) {
        return Err(StatusCode::UNAUTHORIZED);
    }
    if path != PATH {
        return Err(StatusCode::NOT_FOUND);
    }
    Ok(())
}

/// Takes as long wherever they differ, so that a key can't be guessed bit by bit.
fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0, |all, (a, b)| all | (a ^ b)) == 0
}

// ---- what it answers -------------------------------------------------------------------------------

/// The same for both ways in.
#[derive(Clone)]
enum Relecta {
    /// In the app itself.
    Here { handle: AppHandle, time: String },
    /// Passed on to it.
    Elsewhere(Option<Door>),
}

impl Relecta {
    /// The text for the assistant, or why there is none.
    fn answer(&self, tool: &str, takes: Value) -> Result<String, String> {
        match self {
            Relecta::Here { handle, time } => {
                let state = handle.state::<Mutex<App>>();
                let mut app = lock(&state);
                if app.access.as_ref().map(|a| &a.time) != Some(time) {
                    return Err(OFF.into());
                }
                let project = app.project.as_mut().ok_or(OFF)?;
                let said = project.answer(tool, takes).map_err(|e| e.to_string())?;
                drop(app);
                if tools().iter().any(|t| t.name == tool && !t.reads) {
                    // The page then asks for what is new.
                    let _ = handle.emit("suggested", ());
                }
                Ok(said.to_string())
            }
            Relecta::Elsewhere(door) => {
                let door = door.as_ref().ok_or("The settings for Relecta are incomplete. Ask the user to copy them from Relecta again.")?;
                pass_on(door, tool, takes)
            }
        }
    }
}

impl ServerHandler for Relecta {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new("relecta", env!("CARGO_PKG_VERSION")))
            .with_instructions(ABOUT)
    }

    async fn list_tools(&self, _: Option<PaginatedRequestParams>, _: RequestContext<RoleServer>) -> Result<ListToolsResult, ErrorData> {
        let tool = |t: relecta_core::Tool| {
            let takes = t.takes.as_object().cloned().unwrap_or_default();
            let hints = ToolAnnotations::new().read_only(t.reads).destructive(false).idempotent(true).open_world(false);
            Tool::new(t.name, t.description, Arc::new(takes)).with_annotations(hints)
        };
        Ok(ListToolsResult::with_all_items(tools().into_iter().map(tool).collect()))
    }

    async fn call_tool(&self, request: CallToolRequestParams, _: RequestContext<RoleServer>) -> Result<CallToolResponse, ErrorData> {
        let relecta = self.clone();
        let name: Cow<'static, str> = request.name;
        let takes = request.arguments.map_or(Value::Null, Value::Object);
        // It waits for the project, which someone may be saving something to.
        let said = tokio::task::spawn_blocking(move || relecta.answer(&name, takes)).await;
        let said = said.unwrap_or_else(|_| Err("Something went wrong in Relecta.".into()));
        Ok(match said {
            Ok(text) => CallToolResult::success(vec![ContentBlock::text(text)]),
            Err(why) => CallToolResult::error(vec![ContentBlock::text(why)]),
        }
        .into())
    }
}

// ---- for programs that start a server themselves ------------------------------------------------------

/// Speak MCP over standard input and output, until the program that started this is done.
pub fn relay() -> std::process::ExitCode {
    let port = std::env::var(PORT).ok().and_then(|p| p.trim().parse().ok());
    let key = std::env::var(KEY).ok().filter(|k| !k.is_empty() && k.bytes().all(|b| b.is_ascii_hexdigit()));
    let relecta = Relecta::Elsewhere(port.zip(key).map(|(port, key)| Door { port, key }));
    let Ok(runtime) = tokio::runtime::Builder::new_current_thread().enable_all().build() else {
        return std::process::ExitCode::FAILURE;
    };
    let done = runtime.block_on(async {
        match relecta.serve(rmcp::transport::stdio()).await {
            Ok(running) => running.waiting().await.is_ok(),
            Err(_) => false,
        }
    });
    // Reading standard input can't be interrupted.
    runtime.shutdown_background();
    if done { std::process::ExitCode::SUCCESS } else { std::process::ExitCode::FAILURE }
}

/// Ask the app that is running.
fn pass_on(door: &Door, tool: &str, takes: Value) -> Result<String, String> {
    let takes = if takes.is_null() { json!({}) } else { takes };
    let body = json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": tool, "arguments": takes}}).to_string();
    let ask = || -> std::io::Result<String> {
        let address = (Ipv4Addr::LOCALHOST, door.port).into();
        let mut connection = TcpStream::connect_timeout(&address, Duration::from_secs(5))?;
        connection.set_read_timeout(Some(Duration::from_secs(55)))?;
        connection.set_write_timeout(Some(Duration::from_secs(10)))?;
        write!(
            connection,
            "POST {PATH} HTTP/1.0\r\n{HOST}: 127.0.0.1:{}\r\n{AUTHORIZATION}: Bearer {}\r\n{CONTENT_TYPE}: application/json\r\n\
             accept: application/json, text/event-stream\r\ncontent-length: {}\r\n\r\n{body}",
            door.port,
            door.key,
            body.len(),
        )?;
        let mut answer = String::new();
        connection.take(32 << 20).read_to_string(&mut answer)?;
        Ok(answer)
    };
    let answer = ask().map_err(|_| OFF)?;
    let (head, body) = answer.split_once("\r\n\r\n").ok_or(OFF)?;
    if head.split(' ').nth(1) == Some("401") {
        return Err("Relecta has another project open, or a new key. Ask the user to open the right project in Relecta, or to copy the settings again.".into());
    }
    let said: Value = serde_json::from_str(body).map_err(|_| OFF)?;
    let text = said["result"]["content"][0]["text"].as_str().ok_or(OFF)?.to_string();
    if said["result"]["isError"] == true { Err(text) } else { Ok(text) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn asked(headers: &[(&'static str, &str)]) -> Result<(), StatusCode> {
        let door = Door { port: 20_001, key: "abc123".into() };
        let mut map = HeaderMap::new();
        for (name, value) in headers {
            map.append(*name, value.parse().unwrap());
        }
        check(PATH, &map, &door)
    }

    #[test]
    fn only_programs_with_the_key_get_in() {
        let (host, key) = (("host", "127.0.0.1:20001"), ("authorization", "Bearer abc123"));
        assert_eq!(asked(&[host, key]), Ok(()));
        assert_eq!(asked(&[("host", "localhost:20001"), ("authorization", "bearer abc123")]), Ok(()));
        for wrong in ["", "Bearer", "Bearer ", "Bearer abc12", "Bearer abc1234", "Bearer ABC123", "Basic abc123", "abc123"] {
            assert_eq!(asked(&[host, ("authorization", wrong)]), Err(StatusCode::UNAUTHORIZED), "{wrong}");
        }
        assert_eq!(asked(&[host]), Err(StatusCode::UNAUTHORIZED));
        assert_eq!(asked(&[host, key, key]), Err(StatusCode::UNAUTHORIZED));
        for wrong in ["example.org", "example.org:20001", "127.0.0.1", "127.0.0.1:20002", "127.0.0.1.example.org:20001", "0.0.0.0:20001"] {
            assert_eq!(asked(&[("host", wrong), key]), Err(StatusCode::FORBIDDEN), "{wrong}");
        }
        assert_eq!(asked(&[key]), Err(StatusCode::FORBIDDEN));
        assert_eq!(asked(&[host, host, key]), Err(StatusCode::FORBIDDEN));
        for origin in ["null", "http://localhost:20001", "http://127.0.0.1:20001", "tauri://localhost", "https://example.org"] {
            assert_eq!(asked(&[host, key, ("origin", origin)]), Err(StatusCode::FORBIDDEN), "{origin}");
        }
    }

    #[test]
    fn keys_are_long_and_kept_for_this_user_only() {
        let ((a, _one), (b, _two)) = (Door::new(), Door::new());
        assert!(a.key.len() == 64 && a.key != b.key && PORTS.contains(&a.port));
        let file = std::env::temp_dir().join(format!("relecta-test-{}.json", random_name()));
        let doors = Doors::from([("x".to_string(), a)]);
        write_doors(&file, &doors).unwrap();
        assert!(read_doors(&file) == doors);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        }
        std::fs::remove_file(&file).unwrap();
        assert!(read_doors(&file).is_empty());
    }
}
