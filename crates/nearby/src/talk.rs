//! What two devices say to each other. The one that found the other asks, and the other
//! answers. That goes on for as long as they are connected.

use std::collections::{HashMap, HashSet};
use std::io::{self, Read, Write};
use std::sync::atomic::AtomicBool;
use std::time::{Duration, Instant};

use relecta_core::{Id, Listing, Outline, Pack, Part, Project, Stamp};
use serde::{Deserialize, Serialize};

use crate::{pause, Key};

/// Both have to be the same: the way of talking, and the project format.
const VERSION: (u32, u32) = (1, relecta_core::FORMAT);
/// How often to ask whether there is something new.
const EVERY: Duration = Duration::from_secs(2);
/// After this long with PDFs, it is time for other news.
const LONG_ENOUGH: Duration = Duration::from_secs(4);
/// When nothing came of it, for instance because a PDF is on neither, before trying again.
const LATER: Duration = Duration::from_secs(30);
/// Room for a PDF, or for many changes with the longest text.
const MOST: usize = 400 << 20;

/// The app around it.
pub trait Host: Sync {
    /// `iPad`, for example. Not the name someone gave it.
    fn kind(&self) -> String;
    /// The projects here, and with an empty stamp those that should be copied here.
    fn projects(&self) -> Vec<Listing>;
    /// The other's projects.
    fn theirs(&self, projects: &[Listing]);
    /// Do something with one of the projects. It may not be the one that is open.
    fn with<T>(&self, project: Id, work: impl FnOnce(&mut Project) -> relecta_core::Result<T>) -> Result<T, String>;
    /// Something arrived in a project.
    fn changed(&self, project: Id);
    /// Nothing more to do with this project for now.
    fn finished(&self, project: Id);
    /// The other device ended the pairing.
    fn unpaired(&self);
    /// Whether this one is ending it.
    fn unpairing(&self) -> bool;
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "say", rename_all = "snake_case")]
enum Say {
    Hello { version: (u32, u32), kind: String },
    /// From now on, instead of the code.
    Key { key: String },
    Ok,
    Projects { projects: Vec<Listing> },
    Outline { project: Id, outline: Outline },
    Part { project: Id, groups: Vec<u8>, part: Part },
    /// With one's own part, unless the other has it already.
    Pack { project: Id, part: Option<Part>, pack: Pack },
    /// Files that are missing here, and in the answer also which of the other's are here.
    Files { project: Id, missing: Vec<Id>, here: Vec<Id> },
    /// Please send this file.
    Want { project: Id, id: Id },
    /// Its contents follow, as they are.
    File { project: Id, id: Id },
    /// It didn't work out for this project.
    Sorry { why: String },
    Goodbye,
}

fn send(to: &mut impl Write, bytes: &[u8]) -> io::Result<()> {
    to.write_all(&(bytes.len() as u64).to_be_bytes())?;
    to.write_all(bytes)?;
    to.flush()
}

fn receive(from: &mut impl Read) -> io::Result<Vec<u8>> {
    let mut length = [0; 8];
    from.read_exact(&mut length)?;
    let length = u64::from_be_bytes(length);
    if length > MOST as u64 {
        return unexpected();
    }
    // Room is only made for what really arrives.
    let mut bytes = Vec::new();
    from.take(length).read_to_end(&mut bytes)?;
    if bytes.len() as u64 != length {
        return Err(io::ErrorKind::UnexpectedEof.into());
    }
    Ok(bytes)
}

fn unexpected<T>() -> io::Result<T> {
    Err(io::Error::other("The other device said something unexpected."))
}

fn say(to: &mut impl Write, what: &Say) -> io::Result<()> {
    send(to, &serde_json::to_vec(what)?)
}

fn hear(from: &mut impl Read) -> io::Result<Say> {
    let bytes = receive(from)?;
    // A newer version may say things that aren't known here.
    serde_json::from_slice(&bytes).or_else(|_| unexpected())
}

fn ask(other: &mut (impl Read + Write), what: &Say) -> io::Result<Say> {
    say(other, what)?;
    hear(other)
}

// ---- meeting ------------------------------------------------------------------------------

/// Returns what kind of device the other is.
fn greet(other: &mut (impl Read + Write), kind: &str) -> io::Result<String> {
    match ask(other, &Say::Hello { version: VERSION, kind: kind.into() })? {
        Say::Hello { version, kind } if version == VERSION => Ok(kind.chars().take(30).collect()),
        Say::Hello { .. } => Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "Your two devices have different versions of Relecta. Update both to the same one.",
        )),
        _ => unexpected(),
    }
}

/// With the code as key, agree on the lasting one. This is the device that showed the code.
pub fn pair_as_first(other: &mut (impl Read + Write), kind: &str) -> io::Result<(Key, String)> {
    let kind = greet(other, kind)?;
    let key = Key::random();
    match ask(other, &Say::Key { key: key.to_hex() })? {
        Say::Ok => Ok((key, kind)),
        _ => unexpected(),
    }
}

/// The same for the device where the code was typed. `keep` has to write the key down.
pub fn pair_as_second(
    other: &mut (impl Read + Write),
    kind: &str,
    keep: impl FnOnce(&Key, &str) -> io::Result<()>,
) -> io::Result<()> {
    let kind = greet(other, kind)?;
    let Say::Key { key } = hear(other)? else { return unexpected() };
    let Some(key) = Key::from_hex(&key) else { return unexpected() };
    keep(&key, &kind)?;
    say(other, &Say::Ok)
}

// ---- asking -------------------------------------------------------------------------------

/// Keep both the same until the connection is lost or `stop` is set.
pub fn drive<H: Host>(host: &H, other: &mut (impl Read + Write), stop: &AtomicBool) -> io::Result<()> {
    greet(other, &host.kind())?;
    let mut in_vain: HashMap<Id, (Stamp, Stamp, Instant)> = HashMap::new();
    loop {
        if host.unpairing() {
            return say(other, &Say::Goodbye);
        }
        let mine = host.projects();
        let theirs = match ask(other, &Say::Projects { projects: mine.clone() })? {
            Say::Projects { projects } => projects,
            Say::Goodbye => {
                host.unpaired();
                return Ok(());
            }
            _ => return unexpected(),
        };
        host.theirs(&theirs);
        note_agreement(host, &mine, &theirs);
        let mut more = false;
        for (m, t) in in_both(&mine, &theirs) {
            let differs = !m.stamp.agrees(&t.stamp);
            if !differs && !m.stamp.wants && !t.stamp.wants {
                continue;
            }
            if in_vain.get(&m.id).is_some_and(|(a, b, at)| *a == m.stamp && *b == t.stamp && at.elapsed() < LATER) {
                continue;
            }
            let moved = if differs { exchange(host, other, m.id)? } else { fetch(host, other, m.id)? };
            if moved {
                in_vain.remove(&m.id);
            } else {
                in_vain.insert(m.id, (m.stamp.clone(), t.stamp.clone(), Instant::now()));
            }
            more |= moved;
            host.finished(m.id);
        }
        if !more && !pause(EVERY, stop) {
            return Ok(());
        }
    }
}

fn in_both<'a>(mine: &'a [Listing], theirs: &'a [Listing]) -> impl Iterator<Item = (&'a Listing, &'a Listing)> {
    // One device may have two copies of a project, such as a restored backup.
    let mut seen = HashSet::new();
    let once = mine.iter().filter(move |m| seen.insert(m.id));
    once.filter_map(|m| theirs.iter().find(|t| t.id == m.id).map(|t| (m, t)))
}

/// Both have just told the same, so that can be written down.
fn note_agreement<H: Host>(host: &H, mine: &[Listing], theirs: &[Listing]) {
    for (m, t) in in_both(mine, theirs) {
        if !m.noted && m.stamp != Stamp::empty() && m.stamp.agrees(&t.stamp) && host.with(m.id, |p| p.note_synced(&t.stamp)).is_ok() {
            host.changed(m.id);
        }
    }
}

/// Returns whether it is worth going on right away.
fn exchange<H: Host>(host: &H, other: &mut (impl Read + Write), id: Id) -> io::Result<bool> {
    let Ok(outline) = host.with(id, |p| p.outline()) else { return Ok(false) };
    let groups = match ask(other, &Say::Outline { project: id, outline: outline.clone() })? {
        Say::Outline { outline: theirs, .. } => outline.differing(&theirs),
        Say::Sorry { .. } => return Ok(false),
        _ => return unexpected(),
    };
    let Ok(part) = host.with(id, |p| p.part(&groups)) else { return Ok(false) };
    let (part, theirs) = match ask(other, &Say::Part { project: id, groups: groups.clone(), part })? {
        Say::Pack { part: Some(part), pack, .. } => (part, pack),
        Say::Sorry { .. } => return Ok(false),
        _ => return unexpected(),
    };
    let taken = host.with(id, |p| {
        let (pack, changed) = p.answer_part(&groups, &part)?;
        Ok((pack, p.take_pack(theirs)? || changed))
    });
    let (pack, changed) = match taken {
        Ok(taken) => taken,
        Err(why) => return Err(io::Error::other(why)),
    };
    if changed {
        host.changed(id);
    }
    let gave = !pack.is_empty();
    match ask(other, &Say::Pack { project: id, part: None, pack })? {
        Say::Ok => Ok(changed || gave),
        Say::Sorry { .. } => Ok(false),
        _ => unexpected(),
    }
}

/// PDFs, one by one in both directions, for as long as that doesn't hold up other news.
fn fetch<H: Host>(host: &H, other: &mut (impl Read + Write), id: Id) -> io::Result<bool> {
    let start = Instant::now();
    let Ok(missing) = host.with(id, |p| p.missing_files()) else { return Ok(false) };
    let (wanted, there) = match ask(other, &Say::Files { project: id, missing: missing.clone(), here: Vec::new() })? {
        Say::Files { missing, here, .. } => (missing, here),
        Say::Sorry { .. } => return Ok(false),
        _ => return unexpected(),
    };
    let mut moved = false;
    for file in there.into_iter().filter(|f| missing.contains(f)) {
        if start.elapsed() > LONG_ENOUGH {
            return Ok(true);
        }
        match ask(other, &Say::Want { project: id, id: file })? {
            Say::File { .. } => {
                let bytes = receive(other)?;
                if host.with(id, |p| p.take_file(bytes)).unwrap_or(false) {
                    host.changed(id);
                    moved = true;
                }
            }
            Say::Sorry { .. } => {}
            _ => return unexpected(),
        }
    }
    for file in host.with(id, |p| p.files_among(&wanted)).unwrap_or_default() {
        if start.elapsed() > LONG_ENOUGH {
            return Ok(true);
        }
        let Ok(Some(bytes)) = host.with(id, |p| p.file(file)) else { continue };
        say(other, &Say::File { project: id, id: file })?;
        send(other, &bytes)?;
        match hear(other)? {
            Say::Ok => moved = true,
            Say::Sorry { .. } => {}
            _ => return unexpected(),
        }
    }
    Ok(moved)
}

// ---- answering ----------------------------------------------------------------------------

/// The other side of `drive`.
pub fn answer<H: Host>(host: &H, other: &mut (impl Read + Write)) -> io::Result<()> {
    greet(other, &host.kind())?;
    loop {
        let reply = match hear(other)? {
            Say::Goodbye => {
                host.unpaired();
                return Ok(());
            }
            Say::Projects { .. } if host.unpairing() => return say(other, &Say::Goodbye),
            Say::Projects { projects: theirs } => {
                let mine = host.projects();
                host.theirs(&theirs);
                note_agreement(host, &mine, &theirs);
                // Whatever was going on with them is over.
                mine.iter().for_each(|m| host.finished(m.id));
                Say::Projects { projects: mine }
            }
            Say::Outline { project, .. } => {
                let outline = host.with(project, |p| p.outline());
                or_sorry(outline.map(|outline| Say::Outline { project, outline }))
            }
            Say::Part { project, groups, part: theirs } => {
                let mut changed = false;
                let answer = host.with(project, |p| {
                    let part = p.part(&groups)?;
                    let (pack, gone) = p.answer_part(&groups, &theirs)?;
                    changed = gone;
                    Ok(Say::Pack { project, part: Some(part), pack })
                });
                if changed {
                    host.changed(project);
                }
                or_sorry(answer)
            }
            Say::Pack { project, pack, .. } => match host.with(project, |p| p.take_pack(pack)) {
                Ok(changed) => {
                    if changed {
                        host.changed(project);
                    }
                    Say::Ok
                }
                Err(why) => Say::Sorry { why },
            },
            Say::Files { project, missing: theirs, .. } => or_sorry(host.with(project, |p| {
                Ok(Say::Files { project, missing: p.missing_files()?, here: p.files_among(&theirs)? })
            })),
            Say::Want { project, id } => match host.with(project, |p| p.file(id)) {
                Ok(Some(bytes)) => {
                    say(other, &Say::File { project, id })?;
                    send(other, &bytes)?;
                    continue;
                }
                _ => Say::Sorry { why: "That file isn't here.".into() },
            },
            Say::File { project, .. } => {
                let bytes = receive(other)?;
                match host.with(project, |p| p.take_file(bytes)) {
                    Ok(took) => {
                        if took {
                            host.changed(project);
                        }
                        Say::Ok
                    }
                    Err(why) => Say::Sorry { why },
                }
            }
            _ => return unexpected(),
        };
        say(other, &reply)?;
    }
}

fn or_sorry(answer: Result<Say, String>) -> Say {
    answer.unwrap_or_else(|why| Say::Sorry { why })
}
