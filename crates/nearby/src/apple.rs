//! Apple's Network framework, through its C interface. Only what the trial needs.
//! See <https://developer.apple.com/documentation/network>.

use std::ffi::{c_char, c_int, c_void, CStr, CString};
use std::io::{self, Read, Write};
use std::ptr::{null, null_mut};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::time::{Duration, Instant};

use block2::{Block, RcBlock};
use objc2::runtime::Bool;

use crate::{talk, Pair, Role, Step};

/// Also in `Info.plist` and `Info.ios.plist`. Without that, finding is refused.
const SERVICE: &CStr = c"_relecta-trial._tcp";
/// For a lost connection. Sending five megabytes takes less, also over a bad one.
const PATIENCE: Duration = Duration::from_secs(30);

type Raw = *mut c_void;
type Configure = Block<dyn Fn(Raw)>;
type StateHandler = Block<dyn Fn(c_int, Raw)>;

#[link(name = "Network", kind = "framework")]
extern "C" {
    static _nw_parameters_configure_protocol_default_configuration: *const Configure;
    static _nw_content_context_default_message: Raw;

    fn nw_release(object: Raw);
    fn nw_retain(object: Raw) -> Raw;
    fn nw_error_get_error_domain(error: Raw) -> c_int;
    fn nw_error_get_error_code(error: Raw) -> c_int;

    fn nw_parameters_create() -> Raw;
    fn nw_parameters_create_secure_tcp(tls: *const Configure, tcp: *const Configure) -> Raw;
    fn nw_parameters_set_include_peer_to_peer(parameters: Raw, include: bool);
    fn nw_tls_copy_sec_protocol_options(options: Raw) -> Raw;

    fn nw_advertise_descriptor_create_bonjour_service(name: *const c_char, kind: *const c_char, domain: *const c_char) -> Raw;
    fn nw_listener_create(parameters: Raw) -> Raw;
    fn nw_listener_set_queue(listener: Raw, queue: Raw);
    fn nw_listener_set_advertise_descriptor(listener: Raw, descriptor: Raw);
    fn nw_listener_set_state_changed_handler(listener: Raw, handler: *const StateHandler);
    fn nw_listener_set_new_connection_handler(listener: Raw, handler: *const Block<dyn Fn(Raw)>);
    fn nw_listener_start(listener: Raw);
    fn nw_listener_cancel(listener: Raw);

    fn nw_browse_descriptor_create_bonjour_service(kind: *const c_char, domain: *const c_char) -> Raw;
    fn nw_browser_create(descriptor: Raw, parameters: Raw) -> Raw;
    fn nw_browser_set_queue(browser: Raw, queue: Raw);
    fn nw_browser_set_state_changed_handler(browser: Raw, handler: *const StateHandler);
    fn nw_browser_set_browse_results_changed_handler(browser: Raw, handler: *const Block<dyn Fn(Raw, Raw, Bool)>);
    fn nw_browser_start(browser: Raw);
    fn nw_browser_cancel(browser: Raw);
    fn nw_browse_result_copy_endpoint(result: Raw) -> Raw;

    fn nw_endpoint_get_bonjour_service_name(endpoint: Raw) -> *const c_char;
    fn nw_endpoint_copy_address_string(endpoint: Raw) -> *mut c_char;
    fn nw_connection_create(endpoint: Raw, parameters: Raw) -> Raw;
    fn nw_connection_set_queue(connection: Raw, queue: Raw);
    fn nw_connection_set_state_changed_handler(connection: Raw, handler: *const StateHandler);
    fn nw_connection_start(connection: Raw);
    fn nw_connection_cancel(connection: Raw);
    fn nw_connection_send(connection: Raw, content: Raw, context: Raw, complete: bool, done: *const Block<dyn Fn(Raw)>);
    fn nw_connection_receive(connection: Raw, least: u32, most: u32, done: *const Block<dyn Fn(Raw, Raw, Bool, Raw)>);
    fn nw_connection_copy_current_path(connection: Raw) -> Raw;
    fn nw_path_copy_effective_local_endpoint(path: Raw) -> Raw;
}

#[link(name = "Security", kind = "framework")]
extern "C" {
    fn sec_release(object: Raw);
    fn sec_protocol_options_add_pre_shared_key(options: Raw, key: Raw, identity: Raw);
    fn sec_protocol_options_append_tls_ciphersuite(options: Raw, suite: u16);
    fn sec_protocol_options_set_min_tls_protocol_version(options: Raw, version: u16);
    fn sec_protocol_options_set_max_tls_protocol_version(options: Raw, version: u16);
}

// Part of every program on Apple's systems.
extern "C" {
    fn dispatch_queue_create(label: *const c_char, attributes: Raw) -> Raw;
    fn dispatch_release(object: Raw);
    fn dispatch_data_create(bytes: *const c_void, size: usize, queue: Raw, destructor: Raw) -> Raw;
    fn dispatch_data_create_map(data: Raw, bytes: *mut *const c_void, size: *mut usize) -> Raw;
    fn free(memory: *mut c_void);
}

/// The way to use a key both know with which every version of the framework agrees. Without
/// "forward secrecy": good enough for made-up data, but not the last word.
const TLS_PSK_WITH_AES_128_GCM_SHA256: u16 = 0x00a8;
const TLS_1_2: u16 = 0x0303;

/// Something of the framework that is let go of when it is no longer used.
struct Object(Raw);
// SAFETY: the framework's objects count their uses atomically and may be used on any thread.
unsafe impl Send for Object {}

impl Object {
    /// `raw` has to be ours already.
    fn own(raw: Raw) -> Result<Object, String> {
        if raw.is_null() { Err("The system refused to start this.".into()) } else { Ok(Object(raw)) }
    }
}

impl Drop for Object {
    fn drop(&mut self) {
        // SAFETY: made from something we own, and not used after this.
        unsafe { nw_release(self.0) }
    }
}

/// Everything about one connection happens in order.
struct Queue(Raw);
impl Queue {
    fn new() -> Queue {
        // SAFETY: a fixed label, and the usual attributes. The result is ours.
        Queue(unsafe { dispatch_queue_create(c"org.relecta.nearby".as_ptr(), null_mut()) })
    }
}
impl Drop for Queue {
    fn drop(&mut self) {
        // SAFETY: ours. What still runs on it keeps it.
        unsafe { dispatch_release(self.0) }
    }
}

/// Bytes for the system, which copies them.
struct Data(Raw);
impl Data {
    fn new(bytes: &[u8]) -> Data {
        // SAFETY: without a destructor, the bytes are copied before this returns.
        Data(unsafe { dispatch_data_create(bytes.as_ptr().cast(), bytes.len(), null_mut(), null_mut()) })
    }
}
impl Drop for Data {
    fn drop(&mut self) {
        // SAFETY: ours.
        unsafe { dispatch_release(self.0) }
    }
}

/// `None` if nothing is wrong.
fn problem(error: Raw) -> Option<String> {
    if error.is_null() {
        return None;
    }
    // SAFETY: an error that is valid during the call that gave it.
    let (domain, code) = unsafe { (nw_error_get_error_domain(error), nw_error_get_error_code(error)) };
    let what = match (domain, code) {
        (2, -65570) => "Relecta may not look for devices. Allow it in Settings, Privacy & Security, Local Network",
        (2, _) => "Finding devices didn't work",
        (3, _) => "The other device has another code",
        _ => "The connection didn't work",
    };
    let kind = ["other", "network", "finding", "encryption"].get(domain as usize).unwrap_or(&"other");
    Some(format!("{what} ({kind} {code})."))
}

enum Event {
    Ready,
    Trouble(String),
    Failed(String),
    /// Someone connected, or an address that may be the other device.
    Other(Object),
}

/// The three kinds of states have other numbers for the same.
fn on_state(events: Sender<Event>, ready: c_int, failed: c_int) -> RcBlock<dyn Fn(c_int, Raw)> {
    RcBlock::new(move |state: c_int, error: Raw| {
        let event = match problem(error) {
            _ if state == ready => Event::Ready,
            why if state == failed => Event::Failed(why.unwrap_or_else(|| "It stopped working.".into())),
            Some(why) => Event::Trouble(why),
            None => return,
        };
        let _ = events.send(event);
    })
}

fn encrypted(pair: &Pair) -> Result<Object, String> {
    let (key, name) = (pair.key, pair.name.clone());
    let tls = RcBlock::new(move |options: Raw| {
        let (key, identity) = (Data::new(&key), Data::new(name.as_bytes()));
        // SAFETY: `options` is valid during this call, and what is added to it is kept by it.
        unsafe {
            let tls = nw_tls_copy_sec_protocol_options(options);
            sec_protocol_options_set_min_tls_protocol_version(tls, TLS_1_2);
            sec_protocol_options_set_max_tls_protocol_version(tls, TLS_1_2);
            sec_protocol_options_add_pre_shared_key(tls, key.0, identity.0);
            sec_protocol_options_append_tls_ciphersuite(tls, TLS_PSK_WITH_AES_128_GCM_SHA256);
            sec_release(tls);
        }
    });
    // SAFETY: the block is called before this returns, and the other one is the system's own.
    unsafe {
        let parameters =
            Object::own(nw_parameters_create_secure_tcp(&*tls, _nw_parameters_configure_protocol_default_configuration))?;
        nw_parameters_set_include_peer_to_peer(parameters.0, true);
        Ok(parameters)
    }
}

struct Listener(Object, #[allow(dead_code)] Queue);
impl Listener {
    fn start(pair: &Pair, events: &Sender<Event>) -> Result<Listener, String> {
        let name = CString::new(pair.name.as_str()).expect("only digits");
        let incoming = events.clone();
        let came = RcBlock::new(move |connection: Raw| {
            // SAFETY: valid during this call. Kept from here on.
            let _ = incoming.send(Event::Other(Object(unsafe { nw_retain(connection) })));
        });
        let changed = on_state(events.clone(), 2, 3);
        let queue = Queue::new();
        // SAFETY: everything handed over is valid, and kept by the listener if it needs it.
        unsafe {
            let listener = Object::own(nw_listener_create(encrypted(pair)?.0))?;
            let service = Object::own(nw_advertise_descriptor_create_bonjour_service(name.as_ptr(), SERVICE.as_ptr(), null()))?;
            nw_listener_set_queue(listener.0, queue.0);
            nw_listener_set_advertise_descriptor(listener.0, service.0);
            nw_listener_set_state_changed_handler(listener.0, &*changed);
            nw_listener_set_new_connection_handler(listener.0, &*came);
            nw_listener_start(listener.0);
            Ok(Listener(listener, queue))
        }
    }
}
impl Drop for Listener {
    fn drop(&mut self) {
        // SAFETY: a listener, still ours.
        unsafe { nw_listener_cancel(self.0 .0) }
    }
}

struct Browser(Object, #[allow(dead_code)] Queue);
impl Browser {
    fn start(pair: &Pair, events: &Sender<Event>) -> Result<Browser, String> {
        let (wanted, seen) = (pair.name.clone(), events.clone());
        let results = RcBlock::new(move |_old: Raw, new: Raw, _complete: Bool| {
            if new.is_null() {
                return;
            }
            // SAFETY: `new` is valid during this call, and the name for as long as the endpoint.
            unsafe {
                let Ok(endpoint) = Object::own(nw_browse_result_copy_endpoint(new)) else { return };
                let name = nw_endpoint_get_bonjour_service_name(endpoint.0);
                // The system adds a number to a name that was used just before.
                if !name.is_null() && CStr::from_ptr(name).to_string_lossy().starts_with(&wanted) {
                    let _ = seen.send(Event::Other(endpoint));
                }
            }
        });
        let changed = on_state(events.clone(), 1, 2);
        let queue = Queue::new();
        // SAFETY: as for the listener.
        unsafe {
            let parameters = Object::own(nw_parameters_create())?;
            nw_parameters_set_include_peer_to_peer(parameters.0, true);
            let descriptor = Object::own(nw_browse_descriptor_create_bonjour_service(SERVICE.as_ptr(), null()))?;
            let browser = Object::own(nw_browser_create(descriptor.0, parameters.0))?;
            nw_browser_set_queue(browser.0, queue.0);
            nw_browser_set_state_changed_handler(browser.0, &*changed);
            nw_browser_set_browse_results_changed_handler(browser.0, &*results);
            nw_browser_start(browser.0);
            Ok(Browser(browser, queue))
        }
    }
}
impl Drop for Browser {
    fn drop(&mut self) {
        // SAFETY: a browser, still ours.
        unsafe { nw_browser_cancel(self.0 .0) }
    }
}

struct Connection<'a> {
    connection: Object,
    _queue: Queue,
    stop: &'a AtomicBool,
    /// Received, and not read yet.
    rest: Vec<u8>,
}

impl<'a> Connection<'a> {
    /// Returns once both have shown that they have the key.
    fn open(connection: Object, stop: &'a AtomicBool) -> Result<Connection<'a>, String> {
        let (events, happened) = channel();
        let changed = on_state(events, 3, 4);
        let queue = Queue::new();
        // SAFETY: a connection that hasn't started yet. It keeps the queue and the block.
        unsafe {
            nw_connection_set_queue(connection.0, queue.0);
            nw_connection_set_state_changed_handler(connection.0, &*changed);
            nw_connection_start(connection.0);
        }
        let opened = Connection { connection, _queue: queue, stop, rest: Vec::new() };
        let mut why = "The other device didn't answer.".to_string();
        let until = Instant::now() + Duration::from_secs(15);
        loop {
            match next(&happened, stop, until) {
                Ok(Event::Ready) => return Ok(opened),
                Ok(Event::Failed(why)) => return Err(why),
                // It may still work, for instance over another way.
                Ok(Event::Trouble(what)) => why = what,
                Ok(Event::Other(_)) => {}
                Err(()) => return Err(why),
            }
        }
    }

    /// The name of what it goes over: `awdl0` is directly from device to device.
    fn route(&self) -> String {
        // SAFETY: each result is checked, and the text is ours to free.
        let address = unsafe {
            let find = || {
                let path = Object::own(nw_connection_copy_current_path(self.connection.0)).ok()?;
                let here = Object::own(nw_path_copy_effective_local_endpoint(path.0)).ok()?;
                let text = nw_endpoint_copy_address_string(here.0);
                if text.is_null() {
                    return None;
                }
                let address = CStr::from_ptr(text).to_string_lossy().into_owned();
                free(text.cast());
                Some(address)
            };
            find().unwrap_or_default()
        };
        // Not the address itself, which someone may copy into a message.
        match address.split_once('%') {
            Some((_, name)) => name.to_string(),
            None if address.starts_with("127.") || address == "::1" => "lo0".into(),
            None if address.is_empty() => "unknown".into(),
            None => "network".into(),
        }
    }

    fn wait<T>(&self, done: &Receiver<Result<T, String>>) -> io::Result<T> {
        match next(done, self.stop, Instant::now() + PATIENCE) {
            Ok(result) => result.map_err(io::Error::other),
            Err(()) => Err(io::Error::other("The other device didn't answer.")),
        }
    }
}

impl Drop for Connection<'_> {
    fn drop(&mut self) {
        // SAFETY: a connection, still ours.
        unsafe { nw_connection_cancel(self.connection.0) }
    }
}

impl Write for Connection<'_> {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        let part = &bytes[..bytes.len().min(256 << 10)];
        let (tell, done) = channel();
        let sent = RcBlock::new(move |error: Raw| drop(tell.send(problem(error).map_or(Ok(()), Err))));
        let data = Data::new(part);
        // SAFETY: the connection keeps the data and the block until it is done.
        unsafe { nw_connection_send(self.connection.0, data.0, _nw_content_context_default_message, false, &*sent) }
        self.wait(&done)?;
        Ok(part.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl Read for Connection<'_> {
    fn read(&mut self, into: &mut [u8]) -> io::Result<usize> {
        if self.rest.is_empty() && !into.is_empty() {
            let (tell, done) = channel();
            let came = RcBlock::new(move |data: Raw, _context: Raw, _complete: Bool, error: Raw| {
                let mut bytes = Vec::new();
                if !data.is_null() {
                    let (mut start, mut size) = (null(), 0);
                    // SAFETY: `data` is valid during this call, and the bytes for as long as `map`.
                    unsafe {
                        let map = Data(dispatch_data_create_map(data, &mut start, &mut size));
                        if size > 0 {
                            bytes.extend_from_slice(std::slice::from_raw_parts(start.cast::<u8>(), size));
                        }
                        drop(map);
                    }
                }
                // At the end there is neither.
                let _ = tell.send(match problem(error) {
                    Some(why) if bytes.is_empty() => Err(why),
                    _ => Ok(bytes),
                });
            });
            // SAFETY: the connection keeps the block until it is called.
            unsafe { nw_connection_receive(self.connection.0, 1, 256 << 10, &*came) }
            self.rest = self.wait(&done)?;
        }
        let count = self.rest.len().min(into.len());
        into[..count].copy_from_slice(&self.rest[..count]);
        self.rest.drain(..count);
        Ok(count)
    }
}

/// Wait for something, but notice when it has to stop.
fn next<T>(from: &Receiver<T>, stop: &AtomicBool, until: Instant) -> Result<T, ()> {
    while !stop.load(Ordering::Relaxed) && Instant::now() < until {
        match from.recv_timeout(Duration::from_millis(200)) {
            Ok(got) => return Ok(got),
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return Err(()),
        }
    }
    Err(())
}

pub(crate) fn attempt(role: Role, pair: &Pair, stop: &AtomicBool, report: &dyn Fn(Step)) -> Result<(), String> {
    let trouble = |what: String| report(Step::Trouble { what, last: false });
    let start = Instant::now();
    let (events, happened) = channel();
    // One of them stays for as long as this goes on.
    let (_listener, _browser) = match role {
        Role::ShowsCode => (Some(Listener::start(pair, &events)?), None),
        Role::GetsCode => (None, Some(Browser::start(pair, &events)?)),
    };
    // Once started, only the other can end it.
    let forever = start + Duration::from_secs(24 * 60 * 60);
    let mut found: Option<Object> = None;
    loop {
        // An address that didn't work the first time is tried again.
        let until = if found.is_some() { Instant::now() + Duration::from_secs(2) } else { forever };
        let connection = match next(&happened, stop, until) {
            Ok(Event::Ready) => {
                report(Step::Started);
                continue;
            }
            Ok(Event::Trouble(what)) => {
                trouble(what);
                continue;
            }
            Ok(Event::Failed(what)) => return Err(what),
            Ok(Event::Other(connection)) if role == Role::ShowsCode => connection,
            Ok(Event::Other(address)) => {
                if found.is_none() {
                    report(Step::Found { seconds: start.elapsed().as_secs_f64() });
                }
                // SAFETY: an address that was found, and parameters that the connection keeps.
                let connection = Object::own(unsafe { nw_connection_create(address.0, encrypted(pair)?.0) })?;
                found = Some(address);
                connection
            }
            Err(()) if stop.load(Ordering::Relaxed) => return Ok(()),
            Err(()) => match &found {
                // SAFETY: as above.
                Some(address) => Object::own(unsafe { nw_connection_create(address.0, encrypted(pair)?.0) })?,
                None => return Err("Nothing was found.".into()),
            },
        };
        let result = Connection::open(connection, stop).and_then(|mut connection| {
            report(Step::Connected { seconds: start.elapsed().as_secs_f64(), route: connection.route() });
            talk(role, &mut connection, report).map_err(|e| e.to_string())
        });
        match result {
            Ok(()) => return Ok(()),
            Err(_) if stop.load(Ordering::Relaxed) => return Ok(()),
            Err(what) => trouble(what),
        }
    }
}
