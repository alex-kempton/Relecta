//! A trial: can a Mac and an iPad that are near each other find each other, and swap
//! something encrypted? It sends only made-up data, and never touches a project.
//!
//! One shows a code, and the other gets that typed in. Both work out the same key from
//! it. Apple's Network framework does the finding (Bonjour) and the encryption (TLS with
//! that key), over a shared network or directly from device to device.

#[cfg(target_vendor = "apple")]
mod apple;

use std::io::{self, Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use serde::Serialize;
use sha2::{Digest, Sha256};

/// Letters and digits that can't be mistaken for each other. There are 32, so each is 5 bits.
const LETTERS: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const LENGTH: usize = 16;
/// About as much as a PDF.
const LOAD: usize = 5_000_000;
const ROUNDS: u32 = 10;

/// Something to show while it goes on.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "step", rename_all = "snake_case")]
pub enum Step {
    /// Can be found by the other, or is looking for it.
    Started,
    Found { seconds: f64 },
    /// `route` is the name of the connection that is used, such as `en0` or `awdl0`.
    Connected { seconds: f64, route: String },
    Message { text: String },
    Speed { round_trip_ms: f64, megabytes_per_second: f64 },
    Done,
    /// It goes on trying after this, unless `last`.
    Trouble { what: String, last: bool },
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Role {
    ShowsCode,
    GetsCode,
}

pub fn available() -> bool {
    cfg!(target_vendor = "apple")
}

/// 80 random bits, in groups that can be read out loud.
pub fn new_code() -> String {
    let mut bytes = [0; LENGTH];
    getrandom::fill(&mut bytes).expect("the system provides randomness");
    let letters: Vec<u8> = bytes.iter().map(|b| LETTERS[usize::from(b % 32)]).collect();
    letters.chunks(4).map(|c| String::from_utf8_lossy(c)).collect::<Vec<_>>().join("-")
}

/// What both work out from a code.
#[cfg_attr(not(target_vendor = "apple"), allow(dead_code))]
struct Pair {
    key: [u8; 32],
    /// Announced to everyone near. It tells nothing, except to who has the code. But the
    /// system adds the name of the device, which often has the name of its owner in it.
    name: String,
}

impl Pair {
    fn from(code: &str) -> Option<Pair> {
        let code: Vec<u8> = code.to_uppercase().bytes().filter(|b| !matches!(b, b'-' | b' ')).collect();
        if code.len() != LENGTH || !code.iter().all(|b| LETTERS.contains(b)) {
            return None;
        }
        let hash = |what: &str| -> [u8; 32] { Sha256::new().chain_update(what).chain_update(&code).finalize().into() };
        let name = hash("relecta nearby trial, name:")[..8].iter().map(|b| format!("{b:02x}")).collect();
        Some(Pair { key: hash("relecta nearby trial, key:"), name })
    }
}

/// Try it out, until it worked or `stop` is set. Blocks, so run it on a thread of its own.
pub fn attempt(role: Role, code: &str, stop: &AtomicBool, report: &dyn Fn(Step)) {
    let last = |what: &str| report(Step::Trouble { what: what.into(), last: true });
    let Some(pair) = Pair::from(code) else { return last("That code isn't complete. It has 16 letters and digits.") };
    #[cfg(target_vendor = "apple")]
    if let Err(what) = apple::attempt(role, &pair, stop, report) {
        if !stop.load(Ordering::Relaxed) {
            last(&what);
        }
    }
    #[cfg(not(target_vendor = "apple"))]
    {
        let _ = (role, pair, stop.load(Ordering::Relaxed));
        last("This only works on a Mac and an iPad.");
    }
}

// ---- what is said once they are connected ------------------------------------------------------

fn send(to: &mut impl Write, bytes: &[u8]) -> io::Result<()> {
    to.write_all(&(bytes.len() as u32).to_be_bytes())?;
    to.write_all(bytes)
}

fn receive(from: &mut impl Read, most: usize) -> io::Result<Vec<u8>> {
    let mut length = [0; 4];
    from.read_exact(&mut length)?;
    let length = u32::from_be_bytes(length) as usize;
    if length > most {
        return Err(io::Error::other("the other device sent something unexpected"));
    }
    let mut bytes = vec![0; length];
    from.read_exact(&mut bytes)?;
    Ok(bytes)
}

/// Greet each other, and measure how quick it is.
#[cfg_attr(not(target_vendor = "apple"), allow(dead_code))]
fn talk(role: Role, other: &mut (impl Read + Write), report: &dyn Fn(Step)) -> io::Result<()> {
    let mine = match role {
        Role::ShowsCode => "Hello from the device that showed the code.",
        Role::GetsCode => "Hello from the device where the code was typed.",
    };
    send(other, mine.as_bytes())?;
    let text = String::from_utf8_lossy(&receive(other, 200)?).into_owned();
    report(Step::Message { text });
    if role == Role::ShowsCode {
        // Sends everything back.
        for _ in 0..=ROUNDS {
            let same = receive(other, LOAD)?;
            send(other, &same)?;
        }
        // Until the other has it all, this connection has to stay.
        receive(other, 0)?;
    } else {
        let start = Instant::now();
        for i in 0..ROUNDS {
            send(other, &i.to_be_bytes())?;
            receive(other, 4)?;
        }
        let round_trip_ms = start.elapsed().as_secs_f64() * 1000.0 / f64::from(ROUNDS);
        let mut load = vec![0; LOAD];
        getrandom::fill(&mut load).map_err(|_| io::Error::other("no randomness"))?;
        let start = Instant::now();
        send(other, &load)?;
        if receive(other, LOAD)? != load {
            return Err(io::Error::other("what came back was different"));
        }
        let megabytes_per_second = 2.0 * LOAD as f64 / 1e6 / start.elapsed().as_secs_f64();
        send(other, &[])?;
        report(Step::Speed { round_trip_ms, megabytes_per_second });
    }
    report(Step::Done);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{TcpListener, TcpStream};
    use std::sync::Mutex;

    #[test]
    fn a_code_leads_both_to_the_same_key() {
        let code = new_code();
        assert_eq!((code.len(), code.split('-').count()), (19, 4));
        assert_ne!(code, new_code());
        let (a, b) = (Pair::from(&code).unwrap(), Pair::from(&code.to_lowercase().replace('-', " ")).unwrap());
        assert_eq!((a.key, &a.name), (b.key, &b.name));
        let c = Pair::from(&new_code()).unwrap();
        assert!(a.key != c.key && a.name != c.name);
        for wrong in ["", "ABCD", "ABCD-EFGH-JKLM-NPQ0", "ABCD-EFGH-JKLM-NPQRS", "ÆBCD-EFGH-JKLM-NPQ"] {
            assert!(Pair::from(wrong).is_none(), "{wrong}");
        }
    }

    #[test]
    fn they_greet_each_other_and_measure() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let steps = |role, mut stream: TcpStream| {
            let steps = Mutex::new(Vec::new());
            talk(role, &mut stream, &|s| steps.lock().unwrap().push(s)).unwrap();
            steps.into_inner().unwrap()
        };
        let other = std::thread::spawn(move || steps(Role::GetsCode, TcpStream::connect(address).unwrap()));
        let shown = steps(Role::ShowsCode, listener.accept().unwrap().0);
        let typed = other.join().unwrap();
        assert!(matches!(&shown[..], [Step::Message { text }, Step::Done] if text.contains("typed")));
        assert!(matches!(&typed[..], [Step::Message { text }, Step::Speed { .. }, Step::Done] if text.contains("showed")));
    }

    #[test]
    fn too_much_is_refused() {
        let mut sent = &[0xff, 0xff, 0xff, 0xff, 1, 2][..];
        assert!(receive(&mut sent, LOAD).is_err());
    }

    /// The real thing, with both on this Mac.
    #[cfg(target_vendor = "apple")]
    #[test]
    fn two_find_each_other() {
        use std::sync::{mpsc, Arc};
        use std::time::Duration;
        let code = new_code();
        let stop = Arc::new(AtomicBool::new(false));
        let (tell, told) = mpsc::channel();
        for (role, code) in [
            (Role::ShowsCode, code.clone()),
            (Role::GetsCode, code),
            // Someone else, who mustn't get in or be in the way.
            (Role::GetsCode, new_code()),
        ] {
            let (stop, tell) = (stop.clone(), tell.clone());
            let stranger = tell_name(role, &code);
            std::thread::spawn(move || attempt(role, &code, &stop, &|s| drop(tell.send((stranger.clone(), s)))));
        }
        let mut done = Vec::new();
        while done.len() < 2 {
            let (who, step) = told.recv_timeout(Duration::from_secs(60)).expect("they find each other");
            println!("{who}: {step:?}");
            if step == Step::Done {
                done.push(who);
            }
        }
        stop.store(true, Ordering::Relaxed);
        assert_ne!(done[0], done[1]);
    }

    #[cfg(target_vendor = "apple")]
    fn tell_name(role: Role, code: &str) -> String {
        format!("{role:?} {}", &code[..4])
    }
}
