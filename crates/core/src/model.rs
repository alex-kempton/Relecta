//! What the interface gets to see.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::change::{is_not, Bearing, Field, Heads, Holds, Observed};
use crate::id::Id;
use crate::suggest::{Proposed, RejectedCode, Suggestion};

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Coder {
    pub id: Id,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Source {
    pub id: Id,
    pub title: String,
    pub pdf: Id,
    pub sha256: Id,
    /// In Unicode code points.
    pub length: usize,
    /// Where each page of the PDF starts, in code points.
    pub pages: Vec<usize>,
    pub added_by: Id,
    pub added_at: String,
    /// For a field note that was written in Relecta.
    pub note: Option<Observed>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder: Option<Id>,
}

/// Why something that was deleted is still here.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Kept {
    pub deleted_by: Vec<Id>,
    /// Still in use, rather than changed by someone else.
    pub in_use: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Code {
    pub id: Id,
    pub name: String,
    pub definition: String,
    pub colour: String,
    pub parent: Option<Id>,
    /// Only shown for a code at the top level. The others are where their parent is.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder: Option<Id>,
    /// By an AI, and accepted by whoever added it.
    #[serde(skip_serializing_if = "is_not")]
    pub suggested: bool,
    /// The current versions of each field; pass them back when editing.
    pub heads: Heads,
    pub kept: Option<Kept>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Interpretation {
    pub id: Id,
    /// `first` or `second`. No longer used or shown, see `docs/FORMAT.md`.
    pub order: String,
    pub title: String,
    pub text: String,
    /// `question`, `considering`, `holding` or `rejected`, and on the lines below it why.
    /// Like the order, no longer used or shown.
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder: Option<Id>,
    pub created_by: Id,
    pub created_at: String,
    pub heads: Heads,
    pub kept: Option<Kept>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Coding {
    pub id: Id,
    pub source: Id,
    pub code: Id,
    pub coder: Id,
    /// Code points into the text, end exclusive.
    pub start: usize,
    pub end: usize,
    pub quote: String,
    pub created_at: String,
    /// See `Code`.
    #[serde(skip_serializing_if = "is_not")]
    pub suggested: bool,
    /// More than one if the same person did this on two computers.
    #[serde(skip)]
    pub all: Vec<Id>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Folder {
    pub id: Id,
    pub name: String,
    pub holds: Holds,
}

/// Two interpretations of the same thing.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Rival {
    pub id: Id,
    pub interpretations: [Id; 2],
    pub coder: Id,
}

/// A passage that bears on an interpretation.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Evidence {
    pub id: Id,
    pub interpretation: Id,
    pub source: Id,
    pub coder: Id,
    pub start: usize,
    pub end: usize,
    pub quote: String,
    pub bearing: Bearing,
    /// May be empty.
    pub why: String,
    pub created_at: String,
}

/// A field note that is still being written. Only on this computer.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Draft {
    pub id: String,
    #[serde(flatten)]
    pub note: NoteText,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct NoteText {
    pub title: String,
    pub date: String,
    pub place: String,
    pub text: String,
}

/// People changed the same thing without seeing each other's change.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Decision {
    pub item: Id,
    pub field: Field,
    /// The name of the code or interpretation.
    pub subject: String,
    pub versions: Vec<Version>,
    /// For the text of interpretations: all versions in one.
    pub all: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Version {
    pub ids: Vec<Id>,
    pub value: Value,
    pub by: Vec<Id>,
    pub at: String,
    /// This is itself a decision between earlier versions.
    pub decided: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Notice {
    pub item: Id,
    pub text: String,
}

/// The project, worked out from the usable changes.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct State {
    pub name: String,
    pub coders: Vec<Coder>,
    pub sources: Vec<Source>,
    pub codes: Vec<Code>,
    pub codings: Vec<Coding>,
    pub interpretations: Vec<Interpretation>,
    pub rivals: Vec<Rival>,
    /// Oldest first.
    pub evidence: Vec<Evidence>,
    /// Left out if there are none, so that a project without them looks as it did in version 5.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub folders: Vec<Folder>,
    pub decisions: Vec<Decision>,
    pub notices: Vec<Notice>,
}

/// Everything the interface needs except the texts themselves.
#[derive(Debug, Clone, Serialize)]
pub struct Snapshot {
    pub path: String,
    /// Higher for a newer snapshot.
    pub revision: u64,
    pub id: Id,
    pub me: Option<Id>,
    #[serde(flatten)]
    pub state: State,
    /// Field notes that aren't finished, the latest date first.
    pub drafts: Vec<Draft>,
    /// What an AI assistant suggested. Only on this computer, and not part of the project.
    pub suggestions: Vec<Suggestion>,
    pub proposed: Vec<Proposed>,
    pub rejected_codes: Vec<RejectedCode>,
    /// Interpretations that exist only on this computer.
    pub private: Vec<Id>,
    /// Sources and interpretations that were never shared, so they can still be taken back.
    pub unsent: Vec<Id>,
    /// Sources whose PDF isn't on this computer yet.
    pub without_pdf: Vec<Id>,
    pub folder: Option<String>,
    /// Changes that aren't in the shared folder yet.
    pub unshared: usize,
    /// About the shared folder: what is missing, damaged or unexpected.
    pub messages: Vec<String>,
    /// How recent colleagues' work is, to notice when syncing has stopped.
    pub latest: Vec<Latest>,
    /// Some of one's own files are gone from the shared folder, or damaged.
    pub can_share_again: bool,
    /// Equal for everyone who has exactly the same shared project.
    pub fingerprint: String,
    /// When this was last the same on one's other device, if it ever was.
    pub nearby: Option<crate::nearby::Synced>,
    /// What colleagues did that wasn't looked at on this device yet.
    pub news: crate::news::News,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Latest {
    pub name: String,
    pub at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct HistoryEntry {
    pub author: String,
    pub message: String,
    pub at: String,
    /// In the history of an interpretation: what its text became.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
}
