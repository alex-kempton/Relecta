//! What colleagues did that wasn't looked at on this device yet.
//!
//! Which changes those are is only kept here. It isn't a change itself, so nobody else
//! learns what someone has looked at. It says what was worked on, but not which code was
//! used or what was written: everyone should be able to read a passage for themselves first.

use std::collections::{BTreeMap, HashMap, HashSet};

use rusqlite::params;
use serde::Serialize;
use serde_json::Value;

use crate::change::{Change, Field, What};
use crate::error::Result;
use crate::id::Id;
use crate::project::Project;
use crate::store::Store;

/// `told` are those of which the list of news said all there is, and that was read.
pub(crate) const TABLES: &str =
    "CREATE TABLE IF NOT EXISTS unseen (id TEXT PRIMARY KEY, told INTEGER NOT NULL) STRICT;";

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct News {
    /// The person with the latest news first.
    pub people: Vec<NewsFrom>,
    /// The codings and the evidence among it.
    pub passages: Vec<Id>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct NewsFrom {
    pub person: Id,
    pub name: String,
    /// When the latest of it was made.
    pub at: String,
    /// What they wrote when sharing, the oldest first.
    pub messages: Vec<String>,
    /// This person is new in the project.
    pub joined: bool,
    pub items: Vec<NewsItem>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ItemKind {
    Source,
    Interpretation,
    Code,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct NewsItem {
    pub kind: ItemKind,
    pub id: Id,
    pub name: String,
    /// Such as "3 passages coded".
    pub what: String,
    /// It was deleted, so there is nothing to open.
    pub gone: bool,
    /// Where the first newly coded passage in a source starts.
    pub start: Option<usize>,
}

/// What one person did to one thing.
#[derive(Default)]
struct Done {
    added: bool,
    deleted: bool,
    edited: Vec<Field>,
    coded: usize,
    uncoded: usize,
    linked: usize,
    unlinked: usize,
    rivals: bool,
    start: Option<usize>,
}

impl Done {
    fn words(&self) -> String {
        let passages = |n: usize, what: &str| match n {
            0 => None,
            1 => Some(format!("1 passage {what}")),
            n => Some(format!("{n} passages {what}")),
        };
        // Order and status are left out, because they are no longer shown.
        let fields: Vec<&str> = [
            (Field::Name, "name"),
            (Field::Title, "title"),
            (Field::Definition, "definition"),
            (Field::Text, "text"),
            (Field::Colour, "colour"),
            (Field::Parent, "place"),
        ]
        .into_iter()
        .filter(|(field, _)| !self.added && self.edited.contains(field))
        .map(|(_, word)| word)
        .collect();
        let edited = match fields.split_last() {
            None => None,
            Some((last, [])) => Some(format!("{last} changed")),
            Some((last, others)) => Some(format!("{} and {last} changed", others.join(", "))),
        };
        let parts = [
            self.added.then(|| "added".to_string()),
            edited,
            passages(self.coded, "coded"),
            passages(self.uncoded, "no longer coded"),
            passages(self.linked, "linked"),
            passages(self.unlinked, "no longer linked"),
            self.rivals.then(|| "rivals changed".to_string()),
        ];
        parts.into_iter().flatten().collect::<Vec<_>>().join(", ")
    }
}

/// Folders and the project itself are no news: there is nothing in them to read.
fn is_news(change: &Change) -> bool {
    !matches!(
        change.what,
        What::CreateProject { .. }
            | What::AddFolder { .. }
            | What::RenameFolder { .. }
            | What::DeleteFolder { .. }
            | What::PutInFolder { .. }
    )
}

impl Store {
    fn unseen(&self) -> Result<HashMap<Id, bool>> {
        let mut query = self.db.prepare_cached("SELECT id, told FROM unseen")?;
        let rows = query.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get(1)?)))?;
        let rows = rows.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows.into_iter().filter_map(|(id, told)| Some((id.parse().ok()?, told))).collect())
    }

    pub(crate) fn is_seen(&self, id: Id) -> Result<()> {
        self.db.prepare_cached("DELETE FROM unseen WHERE id = ?1")?.execute([id.to_string()])?;
        Ok(())
    }
}

impl Project {
    /// Remember which of these, that are about to be added, someone else made. Until it is
    /// known who one is here, everything belongs to the project as one found it.
    pub(crate) fn note_news<'a>(&self, arriving: impl Iterator<Item = (Id, &'a Change)>) -> Result<()> {
        let Some(me) = self.me else { return Ok(()) };
        let sql = "INSERT OR IGNORE INTO unseen VALUES (?1, 0)";
        for (id, change) in arriving {
            if change.by.unwrap_or(id) != me && is_news(change) && self.known.all_get(id).is_none() {
                self.store.db.prepare_cached(sql)?.execute(params![id.to_string()])?;
            }
        }
        Ok(())
    }

    /// The things a change is about, which one can open.
    fn news_about(&self, id: Id, change: &Change) -> Vec<(ItemKind, Id)> {
        use ItemKind::*;
        match &change.what {
            What::AddSource { .. } => vec![(Source, id)],
            What::AddCode { .. } => vec![(Code, id)],
            What::AddInterpretation {} => vec![(Interpretation, id)],
            What::EditCode { code, .. } | What::DeleteCode { code, .. } => vec![(Code, *code)],
            What::EditInterpretation { interpretation, .. } | What::DeleteInterpretation { interpretation, .. } => {
                vec![(Interpretation, *interpretation)]
            }
            What::AddCoding { source, .. } => vec![(Source, *source)],
            What::AddEvidence { interpretation, .. } => vec![(Interpretation, *interpretation)],
            What::AddRival { interpretations } => interpretations.map(|i| (Interpretation, i)).to_vec(),
            What::RemoveCoding { removes } | What::RemoveEvidence { removes } | What::RemoveRival { removes } => {
                let first = removes.first().and_then(|id| Some((*id, self.known.get(*id)?)));
                first.map(|(id, change)| self.news_about(id, change)).unwrap_or_default()
            }
            _ => Vec::new(),
        }
    }

    /// The last names that these had. All at once, because there can be many.
    fn last_names(&self, items: &HashSet<Id>) -> HashMap<Id, String> {
        let mut names = HashMap::new();
        if items.is_empty() {
            return names;
        }
        for (id, change) in self.known.usable() {
            let of = change.edits().map_or(id, |(of, _)| of);
            if !items.contains(&of) {
                continue;
            }
            if let Some(Value::String(name)) = change.value(Field::Name).or_else(|| change.value(Field::Title)) {
                names.insert(of, name);
            }
        }
        names.retain(|_, name| !name.is_empty());
        names
    }

    pub(crate) fn news(&self) -> Result<News> {
        let unseen = self.store.unseen()?;
        if unseen.is_empty() {
            return Ok(News { people: Vec::new(), passages: Vec::new() });
        }
        let mut codings: HashMap<Id, usize> = HashMap::new();
        codings.extend(self.state.codings.iter().map(|c| (c.id, c.start)));
        let evidence: HashSet<Id> = self.state.evidence.iter().map(|e| e.id).collect();
        let rivals: HashSet<Id> = self.state.rivals.iter().map(|r| r.id).collect();
        // With where each is in its list.
        let mut here: HashMap<Id, (usize, &str)> = HashMap::new();
        here.extend(self.state.sources.iter().enumerate().map(|(n, s)| (s.id, (n, s.title.as_str()))));
        here.extend(self.state.codes.iter().enumerate().map(|(n, c)| (c.id, (n, c.name.as_str()))));
        here.extend(self.state.interpretations.iter().enumerate().map(|(n, i)| (i.id, (n, i.title.as_str()))));

        #[derive(Default)]
        struct From<'a> {
            at: &'a str,
            messages: Vec<String>,
            joined: bool,
            items: BTreeMap<(ItemKind, Id), Done>,
        }
        let mut people: HashMap<Id, From> = HashMap::new();
        let mut passages = Vec::new();
        for (id, change) in self.known.usable().filter(|(id, _)| unseen.contains_key(id)) {
            let person = change.by.unwrap_or(id);
            if Some(person) == self.me {
                continue;
            }
            let from = people.entry(person).or_default();
            // What was added and taken away again before anyone looked, is nothing.
            let knew = change.removes().iter().all(|id| !unseen.contains_key(id));
            let mut worth = true;
            match &change.what {
                What::Note { text } => from.messages.push(text.clone()),
                What::AddPerson { .. } => from.joined = true,
                What::AddCoding { .. } => worth = codings.contains_key(&id),
                What::AddEvidence { .. } => worth = evidence.contains(&id),
                What::AddRival { .. } => worth = rivals.contains(&id),
                _ => worth = knew,
            }
            if !worth {
                continue;
            }
            if matches!(change.what, What::AddCoding { .. } | What::AddEvidence { .. }) {
                passages.push(id);
            }
            from.at = from.at.max(&change.at);
            for item in self.news_about(id, change) {
                let done = from.items.entry(item).or_default();
                match &change.what {
                    What::AddSource { .. } | What::AddCode { .. } | What::AddInterpretation {} => done.added = true,
                    What::EditCode { set, .. } | What::EditInterpretation { set, .. } => done.edited.extend(set.keys()),
                    What::DeleteCode { .. } | What::DeleteInterpretation { .. } => done.deleted = true,
                    What::AddCoding { start, .. } => {
                        done.coded += 1;
                        done.start = Some(done.start.map_or(*start, |first| first.min(*start)));
                    }
                    What::RemoveCoding { .. } => done.uncoded += 1,
                    What::AddEvidence { .. } => done.linked += 1,
                    What::RemoveEvidence { .. } => done.unlinked += 1,
                    What::AddRival { .. } | What::RemoveRival { .. } => done.rivals = true,
                    _ => {}
                }
            }
        }

        // Something deleted is mentioned by who deleted it, if it was ever seen.
        let is_gone = |id: &Id, done: &Done| done.deleted && !here.contains_key(id) && !unseen.contains_key(id);
        let all = people.values().flat_map(|from| &from.items);
        let gone: HashSet<Id> = all.filter(|((_, id), done)| is_gone(id, done)).map(|((_, id), _)| *id).collect();
        let last_names = self.last_names(&gone);
        let mut told: Vec<NewsFrom> = Vec::new();
        for (person, from) in people {
            let mut items: Vec<(ItemKind, usize, NewsItem)> = Vec::new();
            for ((kind, id), done) in from.items {
                let place = here.get(&id);
                let (place, name, what) = match place {
                    Some((place, name)) => (*place, name.to_string(), done.words()),
                    None if is_gone(&id, &done) => {
                        let name = last_names.get(&id).cloned().unwrap_or_else(|| "Untitled".into());
                        (usize::MAX, name, "deleted".to_string())
                    }
                    None => continue,
                };
                if !what.is_empty() {
                    let gone = place == usize::MAX;
                    // A new source is read from its beginning.
                    let start = done.start.filter(|_| !done.added);
                    items.push((kind, place, NewsItem { kind, id, name, what, gone, start }));
                }
            }
            if items.is_empty() && from.messages.is_empty() && !from.joined {
                continue;
            }
            items.sort_by_key(|(kind, place, item)| (*kind, *place, item.id));
            let Some(coder) = self.state.coders.iter().find(|c| c.id == person) else { continue };
            told.push(NewsFrom {
                person,
                name: coder.name.clone(),
                at: from.at.to_string(),
                messages: from.messages,
                joined: from.joined,
                items: items.into_iter().map(|(.., item)| item).collect(),
            });
        }
        told.sort_by(|a, b| b.at.cmp(&a.at).then(a.person.cmp(&b.person)));
        Ok(News { people: told, passages })
    }

    /// Someone opened this, so what is new about it was seen.
    pub fn see(&mut self, item: Id) -> Result<()> {
        let unseen = self.store.unseen()?;
        self.store.at_once(|| {
            for id in unseen.keys() {
                let about = |change| self.news_about(*id, change).iter().any(|(_, of)| *of == item);
                if self.known.get(*id).is_some_and(about) {
                    self.store.is_seen(*id)?;
                }
            }
            self.forget_told()
        })
    }

    /// The list of news was read. It says all there is about what was deleted, who joined and
    /// what people wrote when sharing.
    pub fn read_news(&mut self) -> Result<()> {
        let unseen = self.store.unseen()?;
        let news = self.news()?;
        let deleted: HashSet<Id> =
            news.people.iter().flat_map(|p| &p.items).filter(|i| i.gone).map(|i| i.id).collect();
        self.store.at_once(|| {
            for id in unseen.keys() {
                let Some(change) = self.known.get(*id) else { continue };
                let all_said = match &change.what {
                    What::Note { .. } | What::AddPerson { .. } => true,
                    _ => self.news_about(*id, change).iter().any(|(_, of)| deleted.contains(of)),
                };
                if all_said {
                    self.store.db.execute("UPDATE unseen SET told = 1 WHERE id = ?1", [id.to_string()])?;
                }
            }
            self.forget_told()
        })
    }

    /// What was told stays in the list for as long as there is something else from that person.
    fn forget_told(&self) -> Result<()> {
        let news = self.news()?;
        let open: HashSet<Id> =
            news.people.iter().filter(|p| p.items.iter().any(|i| !i.gone)).map(|p| p.person).collect();
        for (id, told) in self.store.unseen()? {
            let by = self.known.get(id).map(|c| c.by.unwrap_or(id));
            if told && by.is_some_and(|by| !open.contains(&by)) {
                self.store.is_seen(id)?;
            }
        }
        Ok(())
    }

    pub fn see_all(&mut self) -> Result<()> {
        self.store.db.execute("DELETE FROM unseen", [])?;
        Ok(())
    }
}
