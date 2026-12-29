//! Linux: over a network that both devices are on. It is announced there in the same way as
//! on Apple's systems (multicast DNS), so that they find each other.

use std::collections::HashMap;
use std::io::{self, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use mdns_sd::{IfKind, ServiceDaemon, ServiceEvent, ServiceInfo};

use crate::{pause, Stream, MOST_AT_ONCE, PATIENCE, SERVICE};

const SOON: Duration = Duration::from_millis(200);

fn failed(what: impl std::fmt::Display) -> String {
    format!("Finding devices didn't work ({what}).")
}

/// Stops when it is let go of.
struct Finder(ServiceDaemon);

impl Finder {
    fn start() -> Result<Finder, String> {
        let finder = Finder(ServiceDaemon::new().map_err(failed)?);
        // To try it out with both on one computer.
        if cfg!(debug_assertions) {
            finder.0.enable_interface(IfKind::LoopbackV4).map_err(failed)?;
        }
        Ok(finder)
    }
}

impl Drop for Finder {
    fn drop(&mut self) {
        if let Ok(done) = self.0.shutdown() {
            let _ = done.recv_timeout(Duration::from_secs(1));
        }
    }
}

fn service() -> String {
    format!("{SERVICE}.local.")
}

pub fn listen(name: &str, stop: &AtomicBool, with: &(dyn Fn(Box<dyn Stream + '_>) + Sync)) -> Result<(), String> {
    // For both kinds of addresses where possible.
    let listener = TcpListener::bind("[::]:0").or_else(|_| TcpListener::bind("0.0.0.0:0")).map_err(failed)?;
    listener.set_nonblocking(true).map_err(failed)?;
    let port = listener.local_addr().map_err(failed)?.port();
    let finder = Finder::start()?;
    // Not the computer's own name, which is often someone's.
    let host = format!("relecta-{name}.local.");
    let info = ServiceInfo::new(&service(), name, &host, "", port, HashMap::new()).map_err(failed)?;
    finder.0.register(info.enable_addr_auto()).map_err(failed)?;
    let busy = AtomicUsize::new(0);
    std::thread::scope(|threads| {
        while !stop.load(Ordering::Relaxed) {
            let Ok((stream, _)) = listener.accept() else {
                pause(SOON, stop);
                continue;
            };
            if busy.load(Ordering::Relaxed) >= MOST_AT_ONCE {
                continue;
            }
            busy.fetch_add(1, Ordering::Relaxed);
            threads.spawn(|| {
                if let Ok(connection) = Connection::new(stream, stop) {
                    with(Box::new(connection));
                }
                busy.fetch_sub(1, Ordering::Relaxed);
            });
        }
    });
    Ok(())
}

pub fn find<T>(
    name: &str,
    stop: &AtomicBool,
    with: &mut dyn FnMut(Box<dyn Stream + '_>) -> T,
) -> Result<Option<T>, String> {
    let stream = {
        let finder = Finder::start()?;
        let events = finder.0.browse(&service()).map_err(failed)?;
        loop {
            if stop.load(Ordering::Relaxed) {
                return Ok(None);
            }
            let Ok(ServiceEvent::ServiceResolved(found)) = events.recv_timeout(SOON) else { continue };
            if !found.get_fullname().starts_with(name) {
                continue;
            }
            let port = found.get_port();
            let addresses = found.get_addresses_v4().into_iter();
            let mut tried = addresses.map(|ip| TcpStream::connect_timeout(&SocketAddr::from((ip, port)), Duration::from_secs(3)));
            if let Some(stream) = tried.find_map(io::Result::ok) {
                break stream;
            }
        }
    };
    let connection = Connection::new(stream, stop).map_err(failed)?;
    Ok(Some(with(Box::new(connection))))
}

struct Connection<'a> {
    stream: TcpStream,
    stop: &'a AtomicBool,
}

impl<'a> Connection<'a> {
    fn new(stream: TcpStream, stop: &'a AtomicBool) -> io::Result<Connection<'a>> {
        stream.set_nonblocking(false)?;
        stream.set_nodelay(true)?;
        stream.set_read_timeout(Some(SOON))?;
        stream.set_write_timeout(Some(SOON))?;
        Ok(Connection { stream, stop })
    }

    fn patiently(&mut self, mut work: impl FnMut(&mut TcpStream) -> io::Result<usize>) -> io::Result<usize> {
        let until = Instant::now() + PATIENCE;
        loop {
            match work(&mut self.stream) {
                Err(e) if matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut) => {}
                done => return done,
            }
            if self.stop.load(Ordering::Relaxed) || Instant::now() > until {
                return Err(io::ErrorKind::TimedOut.into());
            }
        }
    }
}

impl Read for Connection<'_> {
    fn read(&mut self, into: &mut [u8]) -> io::Result<usize> {
        self.patiently(|stream| stream.read(into))
    }
}

impl Write for Connection<'_> {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.patiently(|stream| stream.write(bytes))
    }
    fn flush(&mut self) -> io::Result<()> {
        self.stream.flush()
    }
}
