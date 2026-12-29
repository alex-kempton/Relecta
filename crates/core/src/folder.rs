//! The shared folder: reading and writing the files in it.
//!
//! OneDrive or Nextcloud copy this folder between computers, so files can be
//! late, incomplete, duplicated or missing at any moment. And anyone with
//! access can put anything here, so nothing in it is trusted.

use std::collections::{HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant, SystemTime};

use serde::{Deserialize, Serialize};

use crate::change::{is_device, Change, What, FORMAT, MAX_SOURCE, OLDEST};
use crate::error::{msg, Result};
use crate::id::{is_hex, random_name, Id};
use crate::store::{is_old_project, UsedFile, OLD_PROJECT};

pub(crate) const PEOPLE: &str = "people";
const TEXTS: &str = "texts";
const PDFS: &str = "pdfs";
/// Room for a scanned book, but not for filling a colleague's disk in one go.
pub(crate) const MAX_PDF: usize = 200 << 20;
/// Larger shares are divided over several files well before this.
const MAX_SHARE: usize = 200 << 20;
/// What Nextcloud on Linux adds to the name of a file that is only online. Such a file
/// holds nothing, and opening it doesn't download the real one.
const STAND_IN: &str = ".nextcloud";
/// How many files are read, and perhaps downloaded, at the same time.
const AT_ONCE: usize = 8;
/// A file that was no use is read again after this, even if it looks the same.
const AGAIN: Duration = Duration::from_secs(600);
/// PDFs that arrive quickly are shown together.
const TOGETHER: Duration = Duration::from_secs(1);
pub(crate) const ONLY_ONLINE: &str = "In Nextcloud, make the shared folder always available locally.";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct Header {
    pub relecta: u32,
    pub project: Id,
    pub person: Id,
    pub device: String,
    pub number: u64,
    pub previous: Option<Id>,
}

#[derive(Serialize, Deserialize)]
struct Trailer {
    changes: usize,
    sha256: Id,
}

/// One share file, whose checksum is right and whose every line is understood.
#[derive(Debug)]
pub(crate) struct ShareFile {
    pub header: Header,
    pub checksum: Id,
    pub changes: Vec<(Id, Change, String)>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum Unreadable {
    /// Not all here yet, or damaged.
    Incomplete,
    /// Made by a newer version of Relecta.
    Newer,
    /// Made by an earlier version of Relecta.
    Older,
    /// Not where it says it belongs.
    Misplaced,
}

/// A file that was read completely and was no use, and what it looked like then.
#[derive(Debug, Clone)]
pub(crate) struct Tried {
    size: u64,
    modified: SystemTime,
    at: Instant,
    why: Unreadable,
}

/// What was no use before, by name.
pub(crate) type TriedFiles = HashMap<String, Tried>;

pub(crate) fn write_share(header: &Header, lines: &[String]) -> Result<(Id, Vec<u8>)> {
    let mut body = serde_json::to_string(header)?;
    body.push('\n');
    for line in lines {
        body.push_str(line);
        body.push('\n');
    }
    let sha256 = Id::of(body.as_bytes());
    body.push_str(&serde_json::to_string(&Trailer { changes: lines.len(), sha256 })?);
    body.push('\n');
    Ok((sha256, body.into_bytes()))
}

pub(crate) fn read_share(bytes: &[u8]) -> std::result::Result<ShareFile, Unreadable> {
    use Unreadable::*;
    let text = std::str::from_utf8(bytes).map_err(|_| Incomplete)?;
    let body = text.strip_suffix('\n').ok_or(Incomplete)?;
    let end = body.rfind('\n').ok_or(Incomplete)? + 1;
    let trailer: Trailer = serde_json::from_str(&body[end..]).map_err(|_| Incomplete)?;
    if Id::of(&bytes[..end]) != trailer.sha256 {
        return Err(Incomplete);
    }
    // From here on the file is as it was written.
    let mut lines = body[..end - 1].split('\n');
    let first = lines.next().unwrap_or_default();
    let header: Header = serde_json::from_str(first).map_err(|_| Newer)?;
    if header.relecta < OLDEST {
        return Err(Older);
    }
    if header.relecta > FORMAT || serde_json::to_string(&header).ok().as_deref() != Some(first) {
        return Err(Newer);
    }
    let changes = lines
        .map(|line| {
            let change = Change::parse(line).ok_or(Newer)?;
            Ok((Id::of(line.as_bytes()), change, line.to_string()))
        })
        .collect::<std::result::Result<Vec<_>, _>>()?;
    if changes.len() != trailer.changes {
        return Err(Newer);
    }
    Ok(ShareFile { header, checksum: trailer.sha256, changes })
}

pub(crate) fn device_dir(person: Id, device: &str) -> String {
    format!("{PEOPLE}/{}/{device}", person.short())
}

pub(crate) fn share_name(person: Id, device: &str, number: u64, checksum: Id) -> String {
    format!("{}/{number:06}-{}.relecta", device_dir(person, device), checksum.short())
}

pub(crate) fn text_name(person: Id, device: &str, sha256: Id) -> String {
    format!("{}/{TEXTS}/{sha256}.txt", device_dir(person, device))
}

pub(crate) fn pdf_name(person: Id, device: &str, sha256: Id) -> String {
    format!("{}/{PDFS}/{sha256}.pdf", device_dir(person, device))
}

/// Write a new file so that it appears under its name only when complete.
/// Something that is already there is never touched.
pub(crate) fn place(root: &Path, name: &str, bytes: &[u8]) -> Result<()> {
    let target = root.join(name);
    if target.symlink_metadata().is_ok() {
        return Ok(());
    }
    let dir = target.parent().expect("names have folders");
    fs::create_dir_all(dir)?;
    // OneDrive leaves out names that end like this, and Relecta itself does too.
    let tmp = dir.join(format!("~relecta-{}.tmp", random_name()));
    let written = (|| {
        let mut file = OpenOptions::new().write(true).create_new(true).open(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&tmp, &target)
    })();
    if written.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    Ok(written?)
}

/// What to look for. Looking can take long, because opening a file may first
/// download it, so it needs nothing of the project itself.
pub struct Search {
    pub(crate) project: Id,
    pub(crate) folder: PathBuf,
    pub(crate) used: HashMap<String, UsedFile>,
    pub(crate) texts: HashSet<Id>,
    pub(crate) wanted: HashSet<Id>,
    pub(crate) wanted_pdfs: HashSet<Id>,
    pub(crate) tried: TriedFiles,
    /// Share files that were read just before this.
    pub(crate) at_hand: HashMap<String, ShareFile>,
}

#[derive(Default)]
pub struct Found {
    pub(crate) folder: PathBuf,
    pub(crate) unreachable: bool,
    pub(crate) files: Vec<(String, u64, ShareFile)>,
    pub(crate) texts: Vec<(Id, String)>,
    pub(crate) tried: TriedFiles,
    /// Names of share files.
    pub(crate) incomplete: Vec<String>,
    pub(crate) newer: Vec<String>,
    pub(crate) gone: Vec<String>,
    /// Names of files that are needed, but that only the sync program can download.
    pub(crate) online: Vec<String>,
    /// Folders that can't be read.
    pub(crate) unread: Vec<String>,
    /// Names that have no place here.
    pub(crate) unexpected: Vec<String>,
}

/// PDFs to look for. They can be big, so nothing else waits for them.
pub struct PdfSearch {
    pub(crate) folder: PathBuf,
    pub(crate) wanted: HashSet<Id>,
    pub(crate) tried: TriedFiles,
    /// Where to put them.
    pub(crate) pdf_dir: PathBuf,
}

#[derive(Default)]
pub struct FoundPdfs {
    pub(crate) folder: PathBuf,
    /// How many were put in place.
    pub(crate) count: usize,
    pub(crate) tried: TriedFiles,
}

enum Place {
    Share { person: String, device: String, number: u64, checksum: String },
    Text(Id),
    Pdf(Id),
}

/// Only names that Relecta itself would give.
fn place_of(name: &str) -> Option<Place> {
    let short = |s: &str| (s.len() == 16 && is_hex(s)).then(|| s.to_string());
    match name.split('/').collect::<Vec<_>>().as_slice() {
        [PEOPLE, person, device, file] => {
            let (number, checksum) = file.strip_suffix(".relecta")?.split_once('-')?;
            let place = Place::Share {
                person: short(person)?,
                device: Some(*device).filter(|d| is_device(d))?.to_string(),
                number: number.parse().ok()?,
                checksum: short(checksum)?,
            };
            let Place::Share { number: n, .. } = &place else { return None };
            (format!("{n:06}") == number).then_some(place)
        }
        [PEOPLE, person, device, TEXTS, file] => {
            short(person)?;
            let id = file.strip_suffix(".txt")?.parse().ok()?;
            is_device(device).then_some(Place::Text(id))
        }
        [PEOPLE, person, device, PDFS, file] => {
            short(person)?;
            let id = file.strip_suffix(".pdf")?.parse().ok()?;
            is_device(device).then_some(Place::Pdf(id))
        }
        _ => None,
    }
}

/// Left behind by systems and sync programs; not worth mentioning.
fn is_clutter(name: &str) -> bool {
    let lower = name.to_lowercase();
    name.starts_with('.')
        || (lower.starts_with('~') && lower.ends_with(".tmp"))
        || ["desktop.ini", "thumbs.db", "icon\r"].contains(&lower.as_str())
}

#[derive(Clone)]
struct Entry {
    name: String,
    size: u64,
    modified: Option<SystemTime>,
}

impl Entry {
    /// What was wrong with it, if there is no reason to read it again.
    fn known(&self, tried: &TriedFiles) -> Option<Unreadable> {
        let before = tried.get(&self.name)?;
        let same = before.size == self.size && Some(before.modified) == self.modified;
        (same && before.at.elapsed() < AGAIN).then_some(before.why)
    }

    /// Remember that it was read completely in vain, so that it is only read again if it changed.
    fn no_use(&self, why: Unreadable, tried: &mut TriedFiles) {
        let Some(modified) = self.modified else { return };
        // It may still be being written, within what the clock can tell apart.
        if modified.elapsed().is_ok_and(|ago| ago > Duration::from_secs(2)) {
            let now = Tried { size: self.size, modified, at: Instant::now(), why };
            tried.insert(self.name.clone(), now);
        }
    }

    fn read(&self, root: &Path, limit: usize) -> io::Result<Vec<u8>> {
        if self.size > limit as u64 {
            return Err(io::Error::other("too large"));
        }
        let mut bytes = Vec::new();
        File::open(root.join(&self.name))?.take(limit as u64 + 1).read_to_end(&mut bytes)?;
        if bytes.len() > limit {
            return Err(io::Error::other("too large"));
        }
        Ok(bytes)
    }
}

/// All files by name, and the folders of people that can't be read. Links are never followed.
fn list(root: &Path) -> io::Result<(Vec<Entry>, Vec<String>)> {
    let mut files = Vec::new();
    let mut unread = Vec::new();
    let mut todo = vec![(String::new(), 0)];
    while let Some((dir, depth)) = todo.pop() {
        let entries = fs::read_dir(root.join(&dir)).and_then(|all| all.collect::<io::Result<Vec<_>>>());
        let entries = match entries {
            Ok(entries) => entries,
            Err(e) if dir.is_empty() || dir == PEOPLE => return Err(e),
            Err(_) if dir.starts_with("people/") => {
                unread.push(dir);
                continue;
            }
            Err(_) => {
                files.push(Entry { name: format!("{dir}/"), size: 0, modified: None });
                continue;
            }
        };
        for entry in entries {
            let file = entry.file_name().to_string_lossy().into_owned();
            if is_clutter(&file) {
                continue;
            }
            let name = if dir.is_empty() { file } else { format!("{dir}/{file}") };
            // It may have been taken away since.
            let Ok(info) = entry.metadata() else { continue };
            if info.is_dir() && depth < 4 {
                todo.push((name, depth + 1));
            } else if info.is_file() {
                files.push(Entry { name, size: info.len(), modified: info.modified().ok() });
            } else {
                files.push(Entry { name: format!("{name}/"), size: 0, modified: None });
            }
        }
    }
    files.sort_by(|a, b| a.name.cmp(&b.name));
    unread.sort();
    Ok((files, unread))
}

/// Read share files, several at a time because each may have to be downloaded first.
/// `None` is for one that couldn't be read at all.
fn read_shares(root: &Path, files: &[&Entry]) -> Vec<Option<std::result::Result<ShareFile, Unreadable>>> {
    let next = AtomicUsize::new(0);
    let work = || {
        let mut done = Vec::new();
        while let Some((i, file)) = Some(next.fetch_add(1, Ordering::Relaxed)).and_then(|i| Some((i, files.get(i)?))) {
            done.push((i, file.read(root, MAX_SHARE).ok().map(|bytes| read_share(&bytes))));
        }
        done
    };
    let mut all: Vec<_> = std::thread::scope(|scope| {
        let others: Vec<_> = (1..files.len().min(AT_ONCE)).map(|_| scope.spawn(work)).collect();
        let mut all = work();
        for other in others {
            all.extend(other.join().expect("reading doesn't panic"));
        }
        all
    });
    all.sort_by_key(|(i, _)| *i);
    all.into_iter().map(|(_, share)| share).collect()
}

/// Whether a share file is in the place that it says.
fn fits(share: &ShareFile, project: Id, place: &Place) -> bool {
    let Place::Share { person, device, number, checksum } = place else { return false };
    let h = &share.header;
    h.project == project
        && h.person.short() == *person
        && h.device == *device
        && h.number == *number
        && share.checksum.short() == *checksum
}

impl Search {
    pub fn run(mut self) -> Found {
        let mut found = Found { folder: self.folder.clone(), ..Found::default() };
        let Ok((files, unread)) = list(&self.folder) else {
            found.unreachable = true;
            return found;
        };
        let mut texts: HashMap<Id, Vec<&Entry>> = HashMap::new();
        let mut pdfs: HashSet<Id> = HashSet::new();
        // Texts and PDFs of which only the name is here.
        let mut stand_ins: Vec<(Place, &Entry)> = Vec::new();
        let mut present = HashSet::new();
        let mut new = Vec::new();
        for file in &files {
            let real = file.name.strip_suffix(STAND_IN).unwrap_or(&file.name);
            let here = real == file.name;
            match place_of(real) {
                None => found.unexpected.push(file.name.clone()),
                Some(Place::Text(id)) if here => texts.entry(id).or_default().push(file),
                Some(Place::Pdf(id)) if here => drop(pdfs.insert(id)),
                Some(place @ (Place::Text(_) | Place::Pdf(_))) => stand_ins.push((place, file)),
                Some(place) => {
                    present.insert(real);
                    match self.used.get(real) {
                        Some(used) if here && used.size != file.size => found.incomplete.push(file.name.clone()),
                        Some(_) => {}
                        None if here => new.push((file, place)),
                        None => found.online.push(file.name.clone()),
                    }
                }
            }
        }
        let away = |name: &str| unread.iter().any(|dir| name.strip_prefix(dir.as_str()).is_some_and(|n| n.starts_with('/')));
        found.gone = self.used.keys().filter(|n| !present.contains(n.as_str()) && !away(n)).cloned().collect();
        found.gone.sort();

        let mut shares = Vec::new();
        let mut unopened = Vec::new();
        for (file, place) in new {
            if let Some(share) = self.at_hand.remove(&file.name) {
                shares.push((file, place, Some(Ok(share))));
            } else if let Some(why) = file.known(&self.tried) {
                found.set_aside(file, why);
            } else {
                unopened.push((file, place));
            }
        }
        let read = read_shares(&self.folder, &unopened.iter().map(|(file, _)| *file).collect::<Vec<_>>());
        shares.extend(unopened.into_iter().zip(read).map(|((file, place), share)| (file, place, share)));
        shares.sort_by(|(a, ..), (b, ..)| a.name.cmp(&b.name));
        for (file, place, share) in shares {
            let why = match share {
                Some(Ok(share)) if fits(&share, self.project, &place) => {
                    found.files.push((file.name.clone(), file.size, share));
                    continue;
                }
                Some(Ok(_)) => Unreadable::Misplaced,
                Some(Err(why)) => why,
                None => {
                    found.set_aside(file, Unreadable::Incomplete);
                    continue;
                }
            };
            file.no_use(why, &mut found.tried);
            found.set_aside(file, why);
        }
        found.incomplete.sort();

        let mut wanted = self.wanted;
        for (_, change, _) in found.files.iter().flat_map(|(_, _, s)| &s.changes) {
            if let What::AddSource { sha256, .. } = change.what {
                wanted.insert(sha256);
            }
        }
        for id in wanted.difference(&self.texts) {
            // Several devices may have one; any that is complete will do.
            for file in texts.get(id).into_iter().flatten() {
                if file.known(&self.tried).is_some() {
                    continue;
                }
                let Ok(bytes) = file.read(&self.folder, 4 * MAX_SOURCE) else { continue };
                match String::from_utf8(bytes) {
                    Ok(text) if Id::of(text.as_bytes()) == *id => {
                        found.texts.push((*id, text));
                        break;
                    }
                    _ => file.no_use(Unreadable::Incomplete, &mut found.tried),
                }
            }
        }
        for (place, file) in stand_ins {
            let needed = match place {
                Place::Text(id) => wanted.contains(&id) && !self.texts.contains(&id) && !texts.contains_key(&id),
                Place::Pdf(id) => self.wanted_pdfs.contains(&id) && !pdfs.contains(&id),
                Place::Share { .. } => false,
            };
            if needed {
                found.online.push(file.name.clone());
            }
        }
        found.unread = unread;
        found
    }
}

impl Found {
    fn set_aside(&mut self, file: &Entry, why: Unreadable) {
        let names = match why {
            Unreadable::Incomplete => &mut self.incomplete,
            Unreadable::Newer => &mut self.newer,
            Unreadable::Older | Unreadable::Misplaced => &mut self.unexpected,
        };
        names.push(file.name.clone());
    }
}

impl PdfSearch {
    /// Fetches at least one if it can, and as many as arrive quickly, so that each can be
    /// used without waiting for the rest.
    pub fn run(self) -> FoundPdfs {
        let mut found = FoundPdfs { folder: self.folder.clone(), ..FoundPdfs::default() };
        if self.wanted.is_empty() {
            return found;
        }
        let Ok((files, _)) = list(&self.folder) else { return found };
        let mut pdfs: HashMap<Id, Vec<Entry>> = HashMap::new();
        for file in files {
            if let Some(Place::Pdf(id)) = place_of(&file.name) {
                pdfs.entry(id).or_default().push(file);
            }
        }
        let start = Instant::now();
        for id in &self.wanted {
            // Several devices may have one; any that is complete will do.
            for file in pdfs.get(id).into_iter().flatten() {
                if file.known(&self.tried).is_some() {
                    continue;
                }
                let Ok(bytes) = file.read(&self.folder, MAX_PDF) else { continue };
                // Its name says what it must contain.
                if Id::of(&bytes) != *id {
                    file.no_use(Unreadable::Incomplete, &mut found.tried);
                    continue;
                }
                // The project may have been removed in the meantime.
                let there = self.pdf_dir.parent().is_some_and(Path::exists);
                found.count += usize::from(there && place(&self.pdf_dir, &format!("{id}.pdf"), &bytes).is_ok());
                break;
            }
            if found.count > 0 && start.elapsed() > TOGETHER {
                break;
            }
        }
        found
    }
}

/// The project in a folder, and its share files that could be read.
pub(crate) type Inspected = (Id, HashMap<String, ShareFile>);

/// Whether a folder can hold this project, or any one project if `None`.
/// Returns the project that is in it.
pub(crate) fn inspect(folder: &Path) -> Result<Option<Inspected>> {
    if !folder.is_absolute() || !folder.is_dir() {
        return msg("That folder doesn't exist.");
    }
    if is_old_project(folder) {
        return msg(OLD_PROJECT);
    }
    let (files, unread) = list(folder)?;
    let is_share = |name: &str| matches!(place_of(name), Some(Place::Share { .. }));
    let online = files.iter().any(|f| f.name.strip_suffix(STAND_IN).is_some_and(is_share));
    let shares: Vec<&Entry> = files.iter().filter(|f| is_share(&f.name)).collect();
    let mut projects = HashSet::new();
    let mut at_hand = HashMap::new();
    let mut unreadable = !unread.is_empty();
    for (file, share) in shares.iter().zip(read_shares(folder, &shares)) {
        match share {
            Some(Ok(share)) => {
                projects.insert(share.header.project);
                at_hand.insert(file.name.clone(), share);
            }
            Some(Err(Unreadable::Newer)) => {
                return msg("This project was shared with a newer version of Relecta. Please update.")
            }
            Some(Err(Unreadable::Older)) => return msg(OLD_PROJECT),
            _ => unreadable = true,
        }
    }
    let mut projects = projects.into_iter();
    match (projects.next(), projects.next()) {
        (Some(_), Some(_)) => msg("There are two different Relecta projects in that folder. Each needs a folder of its own."),
        (Some(one), None) => Ok(Some((one, at_hand))),
        (None, _) if online => {
            msg(format!("There is a Relecta project in that folder, but its files are only online. {ONLY_ONLINE}"))
        }
        (None, _) if unreadable || folder.join(PEOPLE).exists() => {
            msg("There is a Relecta project in that folder, but it hasn't finished arriving on this computer. Try again in a while.")
        }
        (None, _) if !files.is_empty() => {
            msg("That folder already has other files in it. Choose an empty folder.")
        }
        (None, _) => Ok(None),
    }
}
