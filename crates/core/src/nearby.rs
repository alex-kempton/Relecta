//! Keeping one's own two devices the same, without the shared folder.
//!
//! Two copies compare which changes they have, and each gives what the other lacks. Neither
//! writes down what it sent before, so nothing goes wrong if one is put back to an earlier
//! state. How they reach each other is up to `relecta-nearby`.
//!
//! What was never shared with colleagues can still be taken back, here as well: a device
//! remembers the IDs of what it took back, and the other lets go of those too. Private and
//! unfinished texts aren't changes that may leave a device, so they never come along.

use std::collections::HashSet;
use std::path::Path;

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use crate::change::{time_text, Change, What};
use crate::error::{msg, Result};
use crate::folder::MAX_PDF;
use crate::id::{random_name, Id};
use crate::project::Project;
use crate::store::{setting, Store};

/// `taken` holds what was taken back since this project was first compared with another device.
pub(crate) const TABLES: &str = "CREATE TABLE IF NOT EXISTS taken (id TEXT PRIMARY KEY) STRICT;";

/// The time of the latest comparison in which both were the same, and a hash of what they
/// had. Empty before the first one is finished.
const SYNCED: &str = "nearby";
/// Whether files are still missing, for when the project isn't open.
const WANTS: &str = "nearby_wants";

/// Changes are compared in this many groups, by the start of their ID, so that only a few
/// IDs have to be sent when little is different.
const GROUPS: usize = 256;
/// About as much is given at once. The rest follows.
const FULL_PACK: usize = 32 << 20;

/// What a copy holds, in short.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Stamp {
    ids: Id,
    /// Which of them are in the shared folder.
    shared: Id,
    folder: bool,
    /// Whether texts or PDFs are missing.
    pub wants: bool,
}

impl Stamp {
    /// Nothing yet.
    pub fn empty() -> Stamp {
        Stamp { ids: Id::of(b""), shared: Id::of(b""), folder: false, wants: false }
    }

    /// Whether both have the same changes. A copy without a shared folder also has to
    /// know what the other has shared in the meantime.
    pub fn agrees(&self, other: &Stamp) -> bool {
        self.ids == other.ids && (self.folder == other.folder || self.shared == other.shared)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Listing {
    pub id: Id,
    pub name: String,
    /// Who its owner is in this project.
    pub me: Option<Id>,
    pub stamp: Stamp,
    /// Whether it is written down here that both are the same.
    #[serde(skip)]
    pub noted: bool,
    /// Whether this copy was ever compared with the other device's.
    #[serde(skip)]
    pub known: bool,
}

impl Listing {
    /// For a project that isn't here yet, but should be.
    pub fn wanted(id: Id) -> Listing {
        Listing { id, name: String::new(), me: None, stamp: Stamp::empty(), noted: false, known: false }
    }
}

/// For each group, a hash of what is in it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Outline {
    folder: bool,
    ids: Vec<Id>,
    shared: Vec<Id>,
}

impl Outline {
    /// The groups in which there is something to exchange.
    pub fn differing(&self, other: &Outline) -> Vec<u8> {
        let differs = |a: &[Id], b: &[Id], g: usize| a.get(g) != b.get(g);
        (0..GROUPS)
            .filter(|g| {
                differs(&self.ids, &other.ids, *g)
                    || (self.folder != other.folder && differs(&self.shared, &other.shared, *g))
            })
            .map(|g| g as u8)
            .collect()
    }
}

/// Everything in some of the groups.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Part {
    folder: bool,
    /// With whether it is in the shared folder.
    ids: Vec<(Id, bool)>,
    taken: Vec<Id>,
}

/// Changes, and the texts of sources among them.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Pack {
    folder: bool,
    lines: Vec<(String, bool)>,
    texts: Vec<String>,
}

impl Pack {
    pub fn is_empty(&self) -> bool {
        self.lines.is_empty()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Synced {
    pub at: String,
    /// Whether nothing changed here since.
    pub all: bool,
}

struct Row {
    id: Id,
    shared: bool,
    sent: bool,
}

fn rows(db: &Connection) -> Result<Vec<Row>> {
    let mut query = db.prepare_cached("SELECT id, in_folder, sent FROM changes ORDER BY id")?;
    let rows = query.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get(1)?, r.get(2)?)))?;
    rows.map(|row| {
        let (id, shared, sent) = row?;
        let Ok(id) = id.parse() else { return msg("This project's storage is damaged.") };
        Ok(Row { id, shared, sent })
    })
    .collect()
}

fn hash<'a>(ids: impl Iterator<Item = &'a Row>) -> Id {
    Id::of(&ids.flat_map(|r| r.id.0).collect::<Vec<u8>>())
}

fn stamp(db: &Connection) -> Result<Stamp> {
    let rows = rows(db)?;
    Ok(Stamp {
        ids: hash(rows.iter()),
        shared: hash(rows.iter().filter(|r| r.shared)),
        folder: setting(db, "folder")?.is_some(),
        wants: setting(db, WANTS)?.is_some(),
    })
}

/// The time, and the hash of what both had then.
fn noted(db: &Connection) -> Result<Option<(String, String)>> {
    let noted = setting(db, SYNCED)?;
    Ok(noted.as_deref().and_then(|n| n.split_once(' ')).map(|(at, ids)| (at.into(), ids.into())))
}

/// Whether anything is, and whether it is this.
fn is_noted(db: &Connection, stamp: &Stamp) -> Result<(bool, bool)> {
    let noted = noted(db)?;
    Ok((noted.is_some(), noted.is_some_and(|(_, ids)| ids == stamp.ids.to_string())))
}

pub(crate) fn synced(db: &Connection) -> Result<Option<Synced>> {
    let Some((at, ids)) = noted(db)? else { return Ok(None) };
    Ok(Some(Synced { at, all: hash(rows(db)?.iter()).to_string() == ids }))
}

impl Store {
    /// Remember that a change was taken back, if another device may have it.
    pub(crate) fn note_taken(&self, id: Id) -> Result<()> {
        let sql = "INSERT OR IGNORE INTO taken SELECT id FROM changes
            WHERE id = ?1 AND EXISTS (SELECT 1 FROM settings WHERE name = ?2)";
        self.db.prepare_cached(sql)?.execute(params![id.to_string(), SYNCED])?;
        Ok(())
    }

    pub(crate) fn is_back(&self, id: Id) -> Result<()> {
        self.db.prepare_cached("DELETE FROM taken WHERE id = ?1")?.execute([id.to_string()])?;
        Ok(())
    }

    fn taken(&self) -> Result<Vec<Id>> {
        let mut query = self.db.prepare("SELECT id FROM taken ORDER BY id")?;
        let rows = query.query_map([], |r| r.get::<_, String>(0))?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?.iter().filter_map(|id| id.parse().ok()).collect())
    }
}

impl Project {
    /// An empty copy of a project that is on one's other device, to be filled from there.
    pub fn begin(root: &Path, id: Id, me: Option<Id>) -> Result<Self> {
        if root.exists() {
            return msg("There is already something in that place.");
        }
        let store = Store::create(root)?;
        store.at_once(|| {
            store.set("project", &id.to_string())?;
            store.set("device", &random_name())?;
            store.set("next", "1")?;
            me.map_or(Ok(()), |me| store.set("me", &me.to_string()))
        })?;
        Self::load(store)
    }

    /// Whether at least the project itself has arrived.
    pub fn has_begun(&self) -> Result<bool> {
        Ok(self.known.get(self.id()?).is_some())
    }

    /// What to tell one's other device about this project.
    pub fn listing(&self) -> Result<Listing> {
        let mut stamp = self.stamp()?;
        stamp.wants = !self.missing_files()?.is_empty();
        let (known, noted) = is_noted(&self.store.db, &stamp)?;
        Ok(Listing { id: self.id()?, name: self.state().name.clone(), me: self.me, stamp, noted, known })
    }

    /// This is asked often, and in a large project it takes a while.
    fn stamp(&self) -> Result<Stamp> {
        let changes = self.store.db.total_changes();
        if let Some((at, stamp)) = &*self.stamped.borrow() {
            if *at == changes {
                return Ok(stamp.clone());
            }
        }
        let stamp = stamp(&self.store.db)?;
        *self.stamped.borrow_mut() = Some((changes, stamp.clone()));
        Ok(stamp)
    }

    /// The same for one that isn't open.
    pub fn listing_of(root: &Path) -> Result<Listing> {
        let db = Store::peek(root)?;
        let id = |name: &str| -> Result<Option<Id>> { Ok(setting(&db, name)?.and_then(|id| id.parse().ok())) };
        let Some(project) = id("project")? else { return msg("That isn't a Relecta project.") };
        let sql = "SELECT line FROM changes WHERE id = ?1";
        let line: String = db.query_row(sql, [project.to_string()], |r| r.get(0))?;
        let Some(What::CreateProject { name }) = Change::parse(&line).map(|c| c.what) else {
            return msg("That isn't a Relecta project.");
        };
        let stamp = stamp(&db)?;
        let (known, noted) = is_noted(&db, &stamp)?;
        Ok(Listing { id: project, name, me: id("me")?, stamp, noted, known })
    }

    pub(crate) fn synced(&self) -> Result<Option<Synced>> {
        let Some((at, ids)) = noted(&self.store.db)? else { return Ok(None) };
        Ok(Some(Synced { at, all: self.stamp()?.ids.to_string() == ids }))
    }

    /// Write down that both are the same now, if they are what `stamp` says.
    pub fn note_synced(&self, with: &Stamp) -> Result<()> {
        let now = self.stamp()?;
        if now.ids == with.ids {
            self.store.set(SYNCED, &format!("{} {}", time_text(time::OffsetDateTime::now_utc()), now.ids))?;
        }
        Ok(())
    }

    // ---- comparing ------------------------------------------------------------------------

    /// From the first of these on, what is taken back is remembered.
    pub fn outline(&self) -> Result<Outline> {
        if self.store.get(SYNCED)?.is_none() {
            self.store.set(SYNCED, "")?;
        }
        let mut groups: Vec<Vec<Row>> = (0..GROUPS).map(|_| Vec::new()).collect();
        for row in rows(&self.store.db)? {
            groups[usize::from(row.id.0[0])].push(row);
        }
        Ok(Outline {
            folder: self.store.get("folder")?.is_some(),
            ids: groups.iter().map(|g| hash(g.iter())).collect(),
            shared: groups.iter().map(|g| hash(g.iter().filter(|r| r.shared))).collect(),
        })
    }

    pub fn part(&self, groups: &[u8]) -> Result<Part> {
        let rows = rows(&self.store.db)?.into_iter();
        Ok(Part {
            folder: self.store.get("folder")?.is_some(),
            ids: rows.filter(|r| groups.contains(&r.id.0[0])).map(|r| (r.id, r.shared)).collect(),
            taken: self.store.taken()?.into_iter().filter(|id| groups.contains(&id.0[0])).collect(),
        })
    }

    /// Let go of what the other took back, and return what it lacks, and whether anything
    /// changed here. `groups` are those that `theirs` is about.
    pub fn answer_part(&mut self, groups: &[u8], theirs: &Part) -> Result<(Pack, bool)> {
        let mut changed = self.let_go(&theirs.taken.iter().copied().collect())?;
        let folder = self.store.get("folder")?.is_some();
        if theirs.folder && !folder {
            changed |= self.mark_shared(theirs)?;
        }
        let have: HashSet<Id> = theirs.ids.iter().map(|(id, _)| *id).collect();
        let shared: HashSet<Id> = rows(&self.store.db)?.into_iter().filter(|r| r.shared).map(|r| r.id).collect();
        let mut pack = Pack { folder, ..Pack::default() };
        let mut size = 0;
        // In the order in which they came, so each after what it builds on.
        for change in self.store.changes()? {
            if size > FULL_PACK {
                break;
            }
            if have.contains(&change.id) || !groups.contains(&change.id.0[0]) {
                continue;
            }
            if let Some(What::AddSource { sha256, .. }) = Change::parse(&change.line).map(|c| c.what) {
                if let Some(text) = self.store.text(sha256)? {
                    size += text.len();
                    pack.texts.push(text);
                }
            }
            size += change.line.len();
            pack.lines.push((change.line, shared.contains(&change.id)));
        }
        Ok((pack, changed))
    }

    /// A copy without a shared folder learns from the other what colleagues can have.
    fn mark_shared(&self, theirs: &Part) -> Result<bool> {
        let sql = "UPDATE changes SET in_folder = ?2, sent = max(sent, ?2) WHERE id = ?1 AND in_folder <> ?2";
        self.store.at_once(|| {
            let mut changed = 0;
            for (id, shared) in &theirs.ids {
                changed += self.store.db.prepare_cached(sql)?.execute(params![id.to_string(), shared])?;
            }
            self.store.drop_sent_notes()?;
            Ok(changed > 0)
        })
    }

    /// Changes that were taken back on the other device go here too, as if they were never
    /// made. But what colleagues can have stays, and so does what something here builds on
    /// that the other device doesn't know. It then gets both back.
    fn let_go(&mut self, taken: &HashSet<Id>) -> Result<bool> {
        let free: HashSet<Id> = rows(&self.store.db)?.into_iter().filter(|r| !r.sent).map(|r| r.id).collect();
        let mut going: HashSet<Id> = taken.intersection(&free).copied().collect();
        if going.is_empty() {
            return Ok(false);
        }
        // A source goes with everything marked in it, whoever knew of that. It may have been
        // removed because someone's name was in it.
        let is_source = |id: &Id| matches!(self.known.all_get(*id).map(|c| &c.what), Some(What::AddSource { .. }));
        let sources: Vec<Id> = going.iter().filter(|id| is_source(id)).copied().collect();
        let mut with: HashSet<Id> = sources.iter().copied().collect();
        loop {
            let more: Vec<Id> = self
                .known
                .all()
                .filter(|(id, c)| !with.contains(id) && c.mentions().iter().any(|m| with.contains(m)))
                .map(|(id, _)| id)
                .collect();
            if with.is_empty() || more.is_empty() {
                break;
            }
            with.extend(more);
        }
        going.extend(with);
        loop {
            let needed: Vec<Id> = self
                .known
                .all()
                .filter(|(id, _)| !going.contains(id))
                .flat_map(|(_, c)| c.mentions())
                .filter(|m| going.contains(m))
                .collect();
            if needed.is_empty() {
                break;
            }
            going.retain(|id| !needed.contains(id));
        }
        if going.is_empty() {
            return Ok(false);
        }

        let mut deleted = false;
        for id in &going {
            let Some(change) = self.known.all_get(*id) else { continue };
            deleted |= matches!(change.what, What::AddSource { .. } | What::AddInterpretation {});
            if let Some((_, replaces)) = change.edits() {
                self.taken_edits.insert(*id, replaces.clone());
            }
        }
        self.store.at_once(|| {
            going.iter().try_for_each(|id| self.store.remove(*id))?;
            for source in &sources {
                self.store.db.execute("DELETE FROM notes WHERE source = ?1", [source.to_string()])?;
                self.forget_source(*source)?;
            }
            Ok(())
        })?;
        if sources.is_empty() {
            going.into_iter().for_each(|id| self.known.forget(id));
            self.refresh()?;
        } else {
            let (mut texts, mut pdfs) = (HashSet::new(), HashSet::new());
            for source in &sources {
                if let Some(What::AddSource { sha256, pdf, .. }) = self.known.all_get(*source).map(|c| &c.what) {
                    texts.insert(*sha256);
                    pdfs.insert(*pdf);
                }
            }
            going.into_iter().for_each(|id| self.known.forget(id));
            for (_, change) in self.known.all() {
                if let What::AddSource { sha256, pdf, .. } = &change.what {
                    texts.remove(sha256);
                    pdfs.remove(pdf);
                }
            }
            for text in texts {
                self.store.db.execute("DELETE FROM texts WHERE sha256 = ?1", [text.to_string()])?;
            }
            pdfs.into_iter().try_for_each(|pdf| self.store.remove_pdf(pdf))?;
            self.reload()?;
        }
        if deleted {
            self.store.renew_copies()?;
        }
        Ok(true)
    }

    /// Take in what the other gave. It goes through the same checks as a colleague's.
    pub fn take_pack(&mut self, pack: Pack) -> Result<bool> {
        let knows = pack.folder && self.store.get("folder")?.is_none();
        let mut arrived = Vec::new();
        for (line, shared) in pack.lines {
            let Some(change) = Change::parse(&line) else {
                return msg("Your other device has a newer version of Relecta. Please update.");
            };
            let id = Id::of(line.as_bytes());
            if self.known.verdict(id).is_none() || self.known.is_private(id) {
                arrived.push((id, change, line, shared && knows));
            }
        }
        if arrived.is_empty() {
            return Ok(false);
        }
        let mut wanted = self.known.wanted_texts();
        wanted.extend(arrived.iter().filter_map(|(_, c, ..)| match &c.what {
            What::AddSource { sha256, .. } => Some(*sha256),
            _ => None,
        }));
        let texts: Vec<(Id, String)> =
            pack.texts.into_iter().map(|t| (Id::of(t.as_bytes()), t)).filter(|(id, _)| wanted.contains(id)).collect();
        // While a copy is being filled for the first time, nothing in it is news.
        let filled = noted(&self.store.db)?.is_some();
        self.store.at_once(|| {
            if filled {
                self.note_news(arrived.iter().map(|(id, change, ..)| (*id, change)))?;
            }
            texts.iter().try_for_each(|(id, text)| self.store.add_text(*id, text))?;
            for (id, _, line, shared) in &arrived {
                let sql = "INSERT OR IGNORE INTO changes VALUES (?1, ?2, ?3, ?3, NULL)";
                self.store.db.prepare_cached(sql)?.execute(params![id.to_string(), line, shared])?;
                self.store.is_back(*id)?;
            }
            Ok(())
        })?;
        if arrived.iter().any(|(id, ..)| self.known.is_private(*id)) {
            let arrived: Vec<_> = arrived.into_iter().map(|(id, change, line, _)| (id, change, line)).collect();
            self.accept_as_shared(&arrived)?;
        } else {
            texts.iter().for_each(|(id, text)| self.known.add_text(*id, text));
            arrived.into_iter().for_each(|(id, change, ..)| self.known.add(id, change, false));
            self.refresh()?;
        }
        self.note_missing()?;
        Ok(true)
    }

    // ---- files -------------------------------------------------------------------------------

    /// PDFs, and rarely texts, that aren't here yet.
    pub fn missing_files(&self) -> Result<Vec<Id>> {
        let kept = self.store.pdf_ids()?;
        let mut missing: Vec<Id> = self.known.wanted_texts().into_iter().collect();
        missing.extend(self.known.pdfs().difference(&kept));
        missing.sort();
        Ok(missing)
    }

    fn note_missing(&self) -> Result<()> {
        if self.missing_files()?.is_empty() { self.store.unset(WANTS) } else { self.store.set(WANTS, "1") }
    }

    /// Which of these are here. Never what only private things or removed sources have.
    pub fn files_among(&self, wanted: &[Id]) -> Result<Vec<Id>> {
        let kept = self.store.pdf_ids()?;
        let mut here: HashSet<Id> = self.known.pdfs().intersection(&kept).copied().collect();
        here.extend(self.known.usable().filter_map(|(_, c)| match &c.what {
            What::AddSource { sha256, .. } => Some(*sha256),
            _ => None,
        }));
        Ok(wanted.iter().copied().filter(|id| here.contains(id)).collect())
    }

    pub fn file(&self, id: Id) -> Result<Option<Vec<u8>>> {
        if self.files_among(&[id])?.is_empty() {
            return Ok(None);
        }
        match self.store.pdf(id)? {
            Some(pdf) => Ok(Some(pdf)),
            None => Ok(self.store.text(id)?.map(String::into_bytes)),
        }
    }

    /// Returns whether it was one that was missing.
    pub fn take_file(&mut self, bytes: Vec<u8>) -> Result<bool> {
        let id = Id::of(&bytes);
        if bytes.len() > MAX_PDF || !self.missing_files()?.contains(&id) {
            return Ok(false);
        }
        if self.known.pdfs().contains(&id) {
            self.store.add_pdf(id, &bytes)?;
        } else if let Ok(text) = String::from_utf8(bytes) {
            self.store.add_text(id, &text)?;
            self.known.add_text(id, &text);
            self.refresh()?;
        }
        self.note_missing()?;
        Ok(true)
    }
}
