//! Two devices that keep a project the same, and strangers who try to join in.

use std::collections::HashSet;
use std::io::{self, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use relecta_core::*;
use relecta_nearby::*;
use tempfile::TempDir;

struct Device {
    kind: &'static str,
    dir: TempDir,
    projects: Mutex<Vec<Project>>,
    wanted: Mutex<HashSet<Id>>,
    theirs: Mutex<Vec<Listing>>,
    unpairing: AtomicBool,
    unpaired: AtomicBool,
}

impl Device {
    fn new(kind: &'static str) -> Device {
        Device {
            kind,
            dir: TempDir::new().unwrap(),
            projects: Mutex::default(),
            wanted: Mutex::default(),
            theirs: Mutex::default(),
            unpairing: AtomicBool::new(false),
            unpaired: AtomicBool::new(false),
        }
    }
    fn place(&self) -> PathBuf {
        self.dir.path().join(random_name())
    }
    fn add(&self, project: Project) -> Id {
        let id = project.listing().unwrap().id;
        self.projects.lock().unwrap().push(project);
        id
    }
    fn fingerprint(&self, id: Id) -> String {
        self.with(id, |p| Ok(p.snapshot()?.fingerprint)).unwrap_or_default()
    }
}

impl Host for Device {
    fn kind(&self) -> String {
        self.kind.into()
    }
    fn projects(&self) -> Vec<Listing> {
        let mut all: Vec<Listing> = self.projects.lock().unwrap().iter().map(|p| p.listing().unwrap()).collect();
        for id in self.wanted.lock().unwrap().iter() {
            if !all.iter().any(|l| l.id == *id) {
                all.push(Listing::wanted(*id));
            }
        }
        all
    }
    fn theirs(&self, projects: &[Listing]) {
        *self.theirs.lock().unwrap() = projects.to_vec();
    }
    fn with<T>(&self, id: Id, work: impl FnOnce(&mut Project) -> Result<T>) -> std::result::Result<T, String> {
        let mut projects = self.projects.lock().unwrap();
        if !projects.iter().any(|p| p.listing().unwrap().id == id) {
            if !self.wanted.lock().unwrap().contains(&id) {
                return Err("not here".into());
            }
            let me = self.theirs.lock().unwrap().iter().find(|l| l.id == id).and_then(|l| l.me);
            projects.push(Project::begin(&self.place(), id, me).unwrap());
        }
        let project = projects.iter_mut().find(|p| p.listing().unwrap().id == id).unwrap();
        work(project).map_err(|e| e.to_string())
    }
    fn changed(&self, _: Id) {}
    fn finished(&self, _: Id) {}
    fn unpaired(&self) {
        self.unpaired.store(true, Ordering::Relaxed);
    }
    fn unpairing(&self) -> bool {
        self.unpairing.load(Ordering::Relaxed)
    }
}

fn wires() -> (TcpStream, TcpStream) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let one = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
    let other = listener.accept().unwrap().0;
    for s in [&one, &other] {
        s.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
    }
    (one, other)
}

fn until(what: &str, true_now: impl Fn() -> bool) {
    let start = Instant::now();
    while !true_now() {
        assert!(start.elapsed() < Duration::from_secs(40), "still waiting until {what}");
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn source(title: &str, text: &str) -> NewSource {
    NewSource { title: title.into(), pages: vec![text.into()], extractor: "test".into() }
}

#[test]
fn a_project_is_copied_and_stays_the_same() {
    let (mac, ipad) = (Device::new("Mac"), Device::new("iPad"));
    let mut project = Project::create(&mac.place(), "Study", "Ana").unwrap();
    let mut pdf = b"%PDF-1.4 ".to_vec();
    pdf.resize(3_000_000, 7);
    let interview = project.add_source(source("Interview", "I never felt safe there."), &pdf).unwrap();
    let id = mac.add(project);
    let alone = ipad.add(Project::create(&ipad.place(), "On my own", "Ana").unwrap());
    let key = Key::from_code(&new_code()).unwrap();
    let stop = AtomicBool::new(false);
    let (one, other) = wires();
    std::thread::scope(|threads| {
        let answering = threads.spawn(|| answer(&mac, &mut Secure::answer(Box::new(one), &key).unwrap()));
        let asking = threads.spawn(|| drive(&ipad, &mut Secure::begin(Box::new(other), &key).unwrap(), &stop));
        until("both know the other's projects", || {
            ipad.theirs.lock().unwrap().iter().any(|l| l.name == "Study")
                && mac.theirs.lock().unwrap().iter().any(|l| l.name == "On my own")
        });
        // Nothing is copied without being asked for.
        assert_eq!((mac.projects().len(), ipad.projects().len()), (1, 1));
        ipad.wanted.lock().unwrap().insert(id);
        until("the PDF is on the iPad", || ipad.with(id, |p| p.source_pdf(interview)).is_ok());
        assert_eq!(ipad.with(id, |p| p.source_pdf(interview)).unwrap(), pdf);
        ipad.with(id, |p| p.add_code("Trust", "#aa3333", None)).unwrap();
        mac.with(id, |p| p.add_source(source("Second", "It was late."), b"%PDF-1.4 two")).unwrap();
        until("both are the same", || {
            mac.fingerprint(id) == ipad.fingerprint(id) && ipad.with(id, |p| Ok(p.missing_files()?.is_empty())).unwrap()
        });
        assert_eq!(mac.with(id, |p| Ok(p.state().codes.len())).unwrap(), 1);
        until("both have written that down", || [&mac, &ipad].iter().all(|d| {
            d.with(id, |p| Ok(p.snapshot()?.nearby.is_some_and(|n| n.all))).unwrap()
        }));
        // The computer can fetch one from the iPad too.
        mac.wanted.lock().unwrap().insert(alone);
        until("it is on the computer", || mac.fingerprint(alone) == ipad.fingerprint(alone));
        // The iPad never has more than what was asked for.
        assert_eq!(ipad.projects().len(), 2);
        mac.unpairing.store(true, Ordering::Relaxed);
        answering.join().unwrap().unwrap();
        asking.join().unwrap().unwrap();
    });
    assert!(ipad.unpaired.load(Ordering::Relaxed));
}

#[test]
fn a_code_gives_both_one_lasting_key() {
    let code = new_code();
    assert_eq!((code.len(), code.split('-').count()), (19, 4));
    let key = Key::from_code(&code).unwrap();
    assert_eq!(Key::from_code(&code.to_lowercase().replace('-', " ")), Some(key.clone()));
    assert_ne!(Key::from_code(&new_code()), Some(key.clone()));
    for wrong in ["", "ABCD", "ABCD-EFGH-JKLM-NPQ0", "ABCD-EFGH-JKLM-NPQRS", "ÆBCD-EFGH-JKLM-NPQ"] {
        assert!(Key::from_code(wrong).is_none(), "{wrong}");
    }
    assert_eq!(Key::from_hex(&key.to_hex()), Some(key.clone()));
    assert!(Key::from_hex("ab").is_none() && Key::from_hex(&"é".repeat(32)).is_none());
    assert!(!key.to_hex().contains(&key.name()) && !format!("{key:?}").contains(&key.to_hex()[..4]));

    let (one, other) = wires();
    let kept = Mutex::new(None);
    std::thread::scope(|threads| {
        let first = threads.spawn(|| pair_as_first(&mut Secure::answer(Box::new(one), &key).unwrap(), "Mac").unwrap());
        let mut second = Secure::begin(Box::new(other), &key).unwrap();
        pair_as_second(&mut second, "iPad", |key, kind| {
            *kept.lock().unwrap() = Some((key.clone(), kind.to_string()));
            Ok(())
        })
        .unwrap();
        let (lasting, kind) = first.join().unwrap();
        assert_eq!(kept.lock().unwrap().take(), Some((lasting.clone(), "Mac".into())));
        assert_eq!(kind, "iPad");
        assert_ne!(lasting, key);
    });
}

/// Writes down what goes over the wire.
struct Tapped(TcpStream, Arc<Mutex<Vec<u8>>>);
impl Read for Tapped {
    fn read(&mut self, into: &mut [u8]) -> io::Result<usize> {
        let count = self.0.read(into)?;
        self.1.lock().unwrap().extend(&into[..count]);
        Ok(count)
    }
}
impl Write for Tapped {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        let count = self.0.write(bytes)?;
        self.1.lock().unwrap().extend(&bytes[..count]);
        Ok(count)
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[test]
fn nobody_else_gets_in_or_can_read_along() {
    // Someone with another key, and someone who just sends something.
    let (one, other) = wires();
    std::thread::scope(|threads| {
        let answering = threads.spawn(|| Secure::answer(Box::new(one), &Key::random()).map(drop));
        assert!(Secure::begin(Box::new(other), &Key::random()).is_err());
        assert_eq!(answering.join().unwrap().unwrap_err().kind(), io::ErrorKind::PermissionDenied);
    });
    let (one, mut other) = wires();
    other.write_all(b"\x00\x30").and_then(|_| other.write_all(&[b'G'; 48])).unwrap();
    assert!(Secure::answer(Box::new(one), &Key::random()).is_err());

    let key = Key::random();
    let heard = Arc::new(Mutex::new(Vec::new()));
    let talk = |words: &[u8]| -> Vec<u8> {
        heard.lock().unwrap().clear();
        let (one, other) = wires();
        std::thread::scope(|threads| {
            let tapped = Tapped(one, heard.clone());
            let answering = threads.spawn(|| {
                let mut secure = Secure::answer(Box::new(tapped), &key).unwrap();
                let mut got = vec![0; words.len()];
                secure.read_exact(&mut got).unwrap();
                assert_eq!(got, words);
            });
            Secure::begin(Box::new(other), &key).unwrap().write_all(words).unwrap();
            answering.join().unwrap();
        });
        heard.lock().unwrap().clone()
    };
    let words = b"I never felt safe there. ".repeat(4_000);
    let first = talk(&words);
    assert!(first.len() > words.len() && !first.windows(10).any(|w| w == b"never felt"));
    // The same again looks completely different.
    assert_ne!(first[..200], talk(&words)[..200]);

    // Something recorded or changed on the way is refused.
    let (one, mut other) = wires();
    std::thread::scope(|threads| {
        let answering = threads.spawn(|| Secure::answer(Box::new(one), &key).unwrap().read(&mut [0; 10]).map(drop));
        other.write_all(&first).unwrap();
        assert!(answering.join().unwrap().is_err());
    });
}

/// The real thing, with both on this computer.
#[test]
fn they_find_each_other() {
    let key = Key::random();
    let stop = AtomicBool::new(false);
    let (tell, told) = mpsc::channel();
    std::thread::scope(|threads| {
        threads.spawn(|| {
            let greeted = |stream: Box<dyn Stream + '_>| {
                if let Ok(mut secure) = Secure::answer(stream, &key) {
                    let mut got = [0; 5];
                    if secure.read_exact(&mut got).is_ok() {
                        let _ = secure.write_all(&got);
                    }
                }
            };
            listen(&key.name(), &stop, &greeted).unwrap();
        });
        // Someone else, who mustn't be in the way.
        let stranger = Key::random();
        threads.spawn({
            let stop = &stop;
            move || assert_eq!(find(&stranger.name(), stop, &mut |_| ()).unwrap(), None)
        });
        threads.spawn(|| {
            for _ in 0..3 {
                let start = Instant::now();
                let done = loop {
                    let mut hello = |stream: Box<dyn Stream + '_>| -> io::Result<bool> {
                        let mut secure = Secure::begin(stream, &key)?;
                        secure.write_all(b"hello")?;
                        let mut got = [0; 5];
                        secure.read_exact(&mut got)?;
                        Ok(&got == b"hello")
                    };
                    match find(&key.name(), &stop, &mut hello).unwrap() {
                        Some(Ok(done)) => break done,
                        _ if stop.load(Ordering::Relaxed) => return,
                        _ => {}
                    }
                };
                println!("found and greeted after {:?}", start.elapsed());
                tell.send(done).unwrap();
            }
        });
        // Also a second and a third time, as after losing each other.
        let results: Vec<_> = (0..3).map(|_| told.recv_timeout(Duration::from_secs(40))).collect();
        stop.store(true, Ordering::Relaxed);
        assert_eq!(results, [Ok(true), Ok(true), Ok(true)]);
    });
}
