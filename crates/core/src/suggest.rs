//! What an AI assistant suggested, until someone accepts or rejects it.
//!
//! It is kept in tables of its own, on this computer only. Share files are made from the
//! table of changes, so a suggestion can't slip in. Only the functions that people's
//! buttons call turn one into a change, in the name of whoever pressed it.

use std::collections::{HashMap, HashSet};

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use time::OffsetDateTime;

use crate::change::{time_text, valid_colour, What};
use crate::error::{msg, Result};
use crate::freeze::plain;
use crate::id::{random_name, Id};
use crate::model::Code;
use crate::project::{required, Project};

/// `code` is a code's ID, or that of a proposed one. What was rejected stays, so that it
/// isn't suggested again, but not the reasons, which may quote a source. `instead` is the code to use in place of a rejected one.
pub(crate) const TABLES: &str = "
    CREATE TABLE IF NOT EXISTS suggested (
        id TEXT PRIMARY KEY, source TEXT NOT NULL, code TEXT NOT NULL,
        start INTEGER NOT NULL, end INTEGER NOT NULL, why TEXT NOT NULL, at TEXT NOT NULL,
        rejected INTEGER NOT NULL, UNIQUE (source, code, start, end)) STRICT;
    CREATE TABLE IF NOT EXISTS proposed (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, definition TEXT NOT NULL, why TEXT NOT NULL,
        rejected INTEGER NOT NULL, instead TEXT) STRICT;
";

/// More than this would be no help to anyone.
const MOST_WAITING: usize = 2_000;
const MOST_PROPOSED: usize = 100;
pub(crate) const MOST_AT_ONCE: usize = 50;
const LONGEST_QUOTE: usize = 5_000;
const LONGEST_NAME: usize = 100;
const LONGEST_DEFINITION: usize = 1_000;
const LONGEST_WHY: usize = 500;
/// So many places are told apart for a quote that occurs more often.
const MOST_PLACES: usize = 20;

/// A passage that an assistant would give a code.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Suggestion {
    pub id: String,
    pub source: Id,
    /// One of these two.
    pub code: Option<Id>,
    pub proposed: Option<String>,
    pub start: usize,
    pub end: usize,
    pub quote: String,
    /// May be empty.
    pub why: String,
    pub created_at: String,
}

/// A code that an assistant would add.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Proposed {
    pub id: String,
    pub name: String,
    pub definition: String,
    /// Why no code that is there already fits.
    pub why: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct RejectedCode {
    pub id: String,
    pub name: String,
    pub instead: Option<Id>,
}

/// One quote, as an assistant sends it.
#[derive(Debug, Deserialize)]
pub(crate) struct Offer {
    pub quote: String,
    /// Which of several places that have this quote, counted from 1.
    pub place: Option<usize>,
    /// The ID or name of a code, or of one that is proposed already.
    pub code: Option<String>,
    pub new_code: Option<NewCode>,
    #[serde(default)]
    pub why: String,
}

#[derive(Debug, Deserialize)]
pub(crate) struct NewCode {
    pub name: String,
    pub definition: String,
    pub why_no_existing_code_fits: String,
}

/// What became of one quote.
#[derive(Debug, PartialEq)]
pub(crate) enum Outcome {
    Suggested,
    /// It is there already, or was rejected before.
    Skipped(String),
    Refused(String),
    /// Where the quote is.
    Several(Vec<(usize, usize)>),
}

/// Names that differ only in capitals and spaces are the same.
pub(crate) fn same_name(name: &str) -> String {
    plain(name).split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

/// `text` with each stretch of white space as one space, and where each character was.
fn squeeze(text: &[char]) -> (Vec<char>, Vec<usize>) {
    let mut out = Vec::with_capacity(text.len());
    let mut from = Vec::with_capacity(text.len());
    for (i, c) in text.iter().enumerate() {
        let c = if c.is_whitespace() { ' ' } else { *c };
        if c != ' ' || out.last() != Some(&' ') {
            out.push(c);
            from.push(i);
        }
    }
    (out, from)
}

/// Every place that says exactly this, apart from spaces and line breaks. Whole words
/// count before parts of words, so that "he was" isn't found in "she was".
pub(crate) fn places(text: &[char], quote: &str) -> Vec<(usize, usize)> {
    let quote: Vec<char> = plain(quote).trim().chars().collect();
    let (quote, _) = squeeze(&quote);
    let (text, from) = squeeze(text);
    let Some(first) = quote.first() else { return Vec::new() };
    let mut whole = Vec::new();
    let mut parts = Vec::new();
    for at in 0..(text.len() + 1).saturating_sub(quote.len()) {
        if text[at] != *first || !text[at..].starts_with(&quote) {
            continue;
        }
        let end = at + quote.len();
        let inside = |i: usize| text[i - 1].is_alphanumeric() && text[i].is_alphanumeric();
        let cut = (at > 0 && inside(at)) || (end < text.len() && inside(end));
        let found = if cut { &mut parts } else { &mut whole };
        found.push((from[at], from[end - 1] + 1));
    }
    if whole.is_empty() { parts } else { whole }
}

fn short(text: &str, most: usize, what: &str) -> std::result::Result<String, Outcome> {
    let text = plain(text).trim().to_string();
    if text.chars().count() > most {
        return Err(Outcome::Refused(format!("The {what} is too long. At most {most} characters.")));
    }
    Ok(text)
}

/// What an offer would be stored as: a code's ID or a proposed one's.
enum Meant {
    There(Id),
    Proposed(String),
}

impl Project {
    // ---- reading ------------------------------------------------------------------------

    /// Those that still mean something: a colleague may have deleted the code.
    pub(crate) fn suggestions(&self) -> Result<Vec<Suggestion>> {
        let proposed: HashSet<String> = self.proposed()?.into_iter().map(|p| p.id).collect();
        let codes: HashSet<Id> = self.state.codes.iter().map(|c| c.id).collect();
        let texts: HashMap<Id, &[char]> =
            self.state.sources.iter().filter_map(|s| Some((s.id, self.known.text(s.sha256)?))).collect();
        let done: HashSet<(Id, Id, usize, usize)> = (self.state.codings.iter())
            .filter(|c| Some(c.coder) == self.me)
            .map(|c| (c.source, c.code, c.start, c.end))
            .collect();
        let sql = "SELECT id, source, code, start, end, why, at FROM suggested WHERE rejected = 0 ORDER BY at, rowid";
        let mut query = self.store.db.prepare_cached(sql)?;
        let mut rows = query.query([])?;
        let mut all = Vec::new();
        while let Some(r) = rows.next()? {
            let (source, code): (String, String) = (r.get(1)?, r.get(2)?);
            let (start, end) = (r.get::<_, i64>(3)? as usize, r.get::<_, i64>(4)? as usize);
            let Ok(source) = source.parse::<Id>() else { continue };
            let quote = texts.get(&source).and_then(|t| t.get(start..end)).filter(|q| !q.is_empty());
            let Some(quote) = quote else { continue };
            let there = code.parse::<Id>().ok().filter(|id| codes.contains(id));
            let new = Some(code).filter(|id| proposed.contains(id));
            if there.is_none() && new.is_none() || there.is_some_and(|c| done.contains(&(source, c, start, end))) {
                continue;
            }
            all.push(Suggestion {
                id: r.get(0)?,
                source,
                code: there,
                proposed: new,
                start,
                end,
                quote: quote.iter().collect(),
                why: r.get(5)?,
                created_at: r.get(6)?,
            });
        }
        Ok(all)
    }

    pub(crate) fn proposed(&self) -> Result<Vec<Proposed>> {
        let sql = "SELECT id, name, definition, why FROM proposed WHERE rejected = 0 ORDER BY rowid";
        let mut query = self.store.db.prepare_cached(sql)?;
        let rows = query.query_map([], |r| {
            Ok(Proposed { id: r.get(0)?, name: r.get(1)?, definition: r.get(2)?, why: r.get(3)? })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub(crate) fn rejected_codes(&self) -> Result<Vec<RejectedCode>> {
        let sql = "SELECT id, name, instead FROM proposed WHERE rejected = 1 ORDER BY rowid";
        let mut query = self.store.db.prepare_cached(sql)?;
        let codes: HashSet<Id> = self.state.codes.iter().map(|c| c.id).collect();
        let rows = query.query_map([], |r| {
            let instead = r.get::<_, Option<String>>(2)?.and_then(|id| id.parse().ok());
            Ok(RejectedCode { id: r.get(0)?, name: r.get(1)?, instead: instead.filter(|id| codes.contains(id)) })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    fn code_called(&self, name: &str) -> Option<&Code> {
        let name = same_name(name);
        self.state.codes.iter().find(|c| same_name(&c.name) == name)
    }

    /// A source is taken out completely. So is a code that was only proposed for passages in
    /// it, because what is said about it may quote them.
    pub(crate) fn forget_source(&self, source: Id) -> Result<()> {
        self.store.db.execute("DELETE FROM suggested WHERE source = ?1", [source.to_string()])?;
        let sql = "DELETE FROM proposed WHERE rejected = 0 AND id NOT IN (SELECT code FROM suggested)";
        self.store.db.execute(sql, [])?;
        Ok(())
    }

    // ---- for the assistant ---------------------------------------------------------------

    /// Take in what an assistant suggests for one source. Each quote stands on its own.
    pub(crate) fn offer(&mut self, source: Id, offers: Vec<Offer>) -> Result<Vec<Outcome>> {
        let text = self.state.sources.iter().find(|s| s.id == source).and_then(|s| self.known.text(s.sha256));
        let Some(text) = text else { return msg("There is no such source.") };
        self.store.at_once(|| {
            let mut waiting = self.suggestions()?.len();
            let mut outcomes = Vec::new();
            for offer in offers {
                let outcome = if waiting >= MOST_WAITING {
                    Outcome::Refused("Too many suggestions are waiting for the user. Stop until they have looked at them.".into())
                } else {
                    match self.take_offer(source, text, offer)? {
                        Ok(outcome) | Err(outcome) => outcome,
                    }
                };
                waiting += usize::from(outcome == Outcome::Suggested);
                outcomes.push(outcome);
            }
            Ok(outcomes)
        })
    }

    fn take_offer(&self, source: Id, text: &[char], offer: Offer) -> Result<std::result::Result<Outcome, Outcome>> {
        let checked = short(&offer.quote, LONGEST_QUOTE, "quote").and_then(|q| Ok((q, short(&offer.why, LONGEST_WHY, "reason")?)));
        let (quote, why) = match checked {
            Ok(checked) => checked,
            Err(outcome) => return Ok(Err(outcome)),
        };
        let found = places(text, &quote);
        let (start, end) = match (found.len(), offer.place) {
            (0, _) => {
                return Ok(Err(Outcome::Refused(
                    "Not found in this source. Quote its exact words, with the same punctuation.".into(),
                )))
            }
            (1, None) => found[0],
            (n, Some(place)) if (1..=n).contains(&place) => found[place - 1],
            (_, Some(_)) => return Ok(Err(Outcome::Refused("There is no place with that number.".into()))),
            _ => return Ok(Err(Outcome::Several(found.into_iter().take(MOST_PLACES).collect()))),
        };
        // Only now, or a quote that isn't found would leave a proposed code behind.
        let code = match self.meant(offer.code, offer.new_code)? {
            Ok(Meant::There(id)) => {
                let same = |c: &&crate::model::Coding| (c.source, c.code, c.start, c.end) == (source, id, start, end);
                if self.state.codings.iter().any(|c| same(&c)) {
                    return Ok(Err(Outcome::Skipped("This passage has that code already.".into())));
                }
                id.to_string()
            }
            Ok(Meant::Proposed(id)) => id,
            Err(outcome) => return Ok(Err(outcome)),
        };
        let key = params![source.to_string(), code, start as i64, end as i64];
        let sql = "SELECT rejected FROM suggested WHERE source = ?1 AND code = ?2 AND start = ?3 AND end = ?4";
        let before: Vec<bool> =
            self.store.db.prepare_cached(sql)?.query_map(key, |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        if let Some(rejected) = before.first() {
            let why = if *rejected { "The user rejected this before." } else { "This is already suggested." };
            return Ok(Err(Outcome::Skipped(why.into())));
        }
        let now = time_text(OffsetDateTime::now_utc());
        self.store.db.prepare_cached("INSERT INTO suggested VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0)")?.execute(
            params![random_name(), source.to_string(), code, start as i64, end as i64, why, now],
        )?;
        Ok(Ok(Outcome::Suggested))
    }

    /// Which code is meant. Proposes a new one if that is asked for, and none is in the way.
    fn meant(&self, code: Option<String>, new: Option<NewCode>) -> Result<std::result::Result<Meant, Outcome>> {
        let refuse = |why: String| Ok(Err(Outcome::Refused(why)));
        let proposed = self.proposed()?;
        let new = match (code, new) {
            (Some(code), None) => {
                let ids: Vec<Id> = self.state.codes.iter().map(|c| c.id).filter(|id| id.brief() == code.trim()).collect();
                let named: Vec<Id> = (self.state.codes.iter())
                    .filter(|c| same_name(&c.name) == same_name(&code))
                    .map(|c| c.id)
                    .collect();
                return match (ids.as_slice(), named.as_slice()) {
                    ([id], _) | ([], [id]) => Ok(Ok(Meant::There(*id))),
                    ([], []) => match proposed.into_iter().find(|p| p.id == code.trim() || same_name(&p.name) == same_name(&code)) {
                        Some(p) => Ok(Ok(Meant::Proposed(p.id))),
                        None => refuse("There is no such code. Use one from the codebook, or propose one in new_code.".into()),
                    },
                    _ => refuse("Several codes are called that. Use the code's id.".into()),
                };
            }
            (None, Some(new)) => new,
            _ => return refuse("Give either code or new_code.".into()),
        };
        let checked = short(&new.name, LONGEST_NAME, "name").and_then(|name| {
            let definition = short(&new.definition, LONGEST_DEFINITION, "definition")?;
            Ok((name, definition, short(&new.why_no_existing_code_fits, LONGEST_WHY, "reason")?))
        });
        let (name, definition, why) = match checked {
            Ok(checked) => checked,
            Err(outcome) => return Ok(Err(outcome)),
        };
        let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
        if name.is_empty() || definition.is_empty() || why.is_empty() {
            return refuse("A new code needs a name, a short definition, and why no existing code fits.".into());
        }
        if let Some(there) = self.code_called(&name) {
            return refuse(format!("There is already a code \u{201c}{}\u{201d} (id {}). Use that.", there.name, there.id.brief()));
        }
        if let Some(p) = proposed.iter().find(|p| same_name(&p.name) == same_name(&name)) {
            return Ok(Ok(Meant::Proposed(p.id.clone())));
        }
        if let Some(r) = self.rejected_codes()?.into_iter().find(|r| same_name(&r.name) == same_name(&name)) {
            let instead = r.instead.and_then(|id| self.state.codes.iter().find(|c| c.id == id));
            return refuse(match instead {
                Some(c) => format!("The user chose to use \u{201c}{}\u{201d} (id {}) instead of this.", c.name, c.id.brief()),
                None => "The user rejected this code before. Don't propose it again.".into(),
            });
        }
        if proposed.len() >= MOST_PROPOSED {
            return refuse("Too many new codes are waiting for the user. Use one that is there.".into());
        }
        let id = random_name();
        let sql = "INSERT INTO proposed VALUES (?1, ?2, ?3, ?4, 0, NULL)";
        self.store.db.execute(sql, params![id, name, definition, why])?;
        Ok(Ok(Meant::Proposed(id)))
    }

    // ---- for people ------------------------------------------------------------------------

    /// Make suggestions into codings of one's own. Leaves out those whose code is itself
    /// only proposed, and returns how many those were.
    pub fn accept_suggestions(&mut self, ids: &[String]) -> Result<usize> {
        let me = self.require_me()?;
        let ids: HashSet<&String> = ids.iter().collect();
        let chosen: Vec<Suggestion> = self.suggestions()?.into_iter().filter(|s| ids.contains(&s.id)).collect();
        let mut made = Vec::new();
        for s in &chosen {
            let Some(code) = s.code else { continue };
            let what = What::AddCoding { source: s.source, code, start: s.start, end: s.end, suggested: true };
            made.push(self.make(what, Some(me), false)?);
        }
        let left_out = chosen.len() - made.len();
        // If this is where it stops, they aren't shown again, because the passages are coded.
        self.save(made, None)?;
        self.store.at_once(|| {
            for s in chosen.iter().filter(|s| s.code.is_some()) {
                self.store.db.execute("DELETE FROM suggested WHERE id = ?1", [&s.id])?;
            }
            Ok(left_out)
        })
    }

    pub fn reject_suggestions(&mut self, ids: &[String]) -> Result<()> {
        self.store.at_once(|| {
            for id in ids {
                self.store.db.execute("UPDATE suggested SET rejected = 1, why = '' WHERE id = ?1", [id])?;
            }
            Ok(())
        })
    }

    /// Add a proposed code, perhaps with a better name or definition. Its passages stay suggestions.
    pub fn accept_code(&mut self, id: &str, name: &str, definition: &str, colour: &str) -> Result<Id> {
        let me = self.require_me()?;
        let before = self.is_proposed(id)?;
        let name = required(name, "a name for the code")?;
        if let Some(there) = self.code_called(&name) {
            return msg(format!("There is already a code \u{201c}{}\u{201d}. Use that one instead, or choose another name.", there.name));
        }
        if !valid_colour(colour) {
            return msg("That is not a valid colour.");
        }
        let definition = crate::change::hide_titles(plain(definition).trim());
        let what = What::AddCode { name: name.clone(), definition, colour: colour.into(), parent: None, suggested: true };
        let code = self.record(what, Some(me), false)?;
        self.settle_code(id, Some(code), same_name(&before.name) != same_name(&name))?;
        Ok(code)
    }

    /// Give the passages of a proposed code to one that is there already.
    pub fn use_code_instead(&mut self, id: &str, code: Id) -> Result<()> {
        self.is_proposed(id)?;
        if !self.state.codes.iter().any(|c| c.id == code) {
            return msg("That code no longer exists.");
        }
        self.settle_code(id, Some(code), true)
    }

    /// Its passages go with it.
    pub fn reject_code(&mut self, id: &str) -> Result<()> {
        self.is_proposed(id)?;
        self.settle_code(id, None, true)
    }

    /// Let the assistant propose a code again that was rejected.
    pub fn forget_rejected(&mut self, id: &str) -> Result<()> {
        self.store.db.execute("DELETE FROM proposed WHERE id = ?1 AND rejected = 1", [id])?;
        Ok(())
    }

    fn is_proposed(&self, id: &str) -> Result<Proposed> {
        match self.proposed()?.into_iter().find(|p| p.id == id) {
            Some(p) => Ok(p),
            None => msg("That code is no longer proposed."),
        }
    }

    /// With `remember`, the assistant is told not to propose it again.
    fn settle_code(&self, id: &str, code: Option<Id>, remember: bool) -> Result<()> {
        let db = &self.store.db;
        self.store.at_once(|| {
            if let Some(code) = code {
                // Unless the same passage was suggested for both.
                db.execute("UPDATE OR IGNORE suggested SET code = ?2 WHERE code = ?1", params![id, code.to_string()])?;
            }
            db.execute("DELETE FROM suggested WHERE code = ?1", [id])?;
            if remember {
                let sql = "UPDATE proposed SET rejected = 1, instead = ?2, definition = '', why = '' WHERE id = ?1";
                db.execute(sql, params![id, code.map(|c| c.to_string())])?;
            } else {
                db.execute("DELETE FROM proposed WHERE id = ?1", [id])?;
            }
            Ok(())
        })
    }
}

/// From a backup. Row by row, so that nothing else in the file comes along. One made
/// before there were suggestions doesn't have these tables.
pub(crate) fn restore(from: &Connection, to: &Connection) -> Result<()> {
    let sql = "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name IN ('suggested', 'proposed')";
    if from.query_row(sql, [], |r| r.get::<_, i64>(0))? < 2 {
        return Ok(());
    }
    let mut rows = from.prepare("SELECT id, source, code, start, end, why, at, rejected FROM suggested ORDER BY rowid")?;
    let mut rows = rows.query([])?;
    while let Some(r) = rows.next()? {
        let text = |i: usize| r.get::<_, String>(i);
        let number = |i: usize| r.get::<_, i64>(i);
        to.prepare_cached("INSERT INTO suggested VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)")?.execute(params![
            text(0)?, text(1)?, text(2)?, number(3)?, number(4)?, text(5)?, text(6)?, number(7)?
        ])?;
    }
    let mut rows = from.prepare("SELECT id, name, definition, why, rejected, instead FROM proposed ORDER BY rowid")?;
    let mut rows = rows.query([])?;
    while let Some(r) = rows.next()? {
        let text = |i: usize| r.get::<_, String>(i);
        to.execute(
            "INSERT INTO proposed VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![text(0)?, text(1)?, text(2)?, text(3)?, r.get::<_, i64>(4)?, r.get::<_, Option<String>>(5)?],
        )?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::places;

    fn found(text: &str, quote: &str) -> Vec<String> {
        let text: Vec<char> = text.chars().collect();
        places(&text, quote).into_iter().map(|(a, z)| text[a..z].iter().collect()).collect()
    }

    #[test]
    fn quotes_are_found_across_line_breaks_and_nothing_else_is_forgiven() {
        assert_eq!(found("I never\n felt  safe.", "never felt safe"), ["never\n felt  safe"]);
        assert_eq!(found("I never felt safe.", "  never\nfelt\u{a0}safe "), ["never felt safe"]);
        assert_eq!(found("Blåbær 😀 på øya, sa hun", "😀 på øya"), ["😀 på øya"]);
        // As another program may send the same letters.
        assert_eq!(found("Blåbær på øya", "Bla\u{30a}bær"), ["Blåbær"]);
        for other in ["Never felt safe", "never felt safe,", "neverfelt safe", "never felt", "blabaer", "", " \n"] {
            assert_eq!(found("I never felt unsafe. blåbær", other).len(), usize::from(other == "never felt"), "{other:?}");
        }
        assert_eq!(found("I don’t know", "don't"), Vec::<String>::new());
    }

    #[test]
    fn whole_words_count_before_parts_of_words() {
        assert_eq!(places(&"She was sad. he was sad".chars().collect::<Vec<_>>(), "he was sad"), [(13, 23)]);
        assert_eq!(found("untrustworthy", "trust"), ["trust"]);
        assert_eq!(found("no, no and no", "no").len(), 3);
        // Writing without spaces.
        assert_eq!(found("私は信頼しています", "信頼"), ["信頼"]);
    }
}
