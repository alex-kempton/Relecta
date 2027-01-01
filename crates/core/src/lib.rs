//! Relecta's project format and collaboration logic, independent of any UI.
//!
//! A project is a set of changes (`change`), kept in a database on this computer
//! (`store`) and exchanged through a synced folder (`folder`), or directly with one's own other device (`nearby`). `known` judges which
//! changes can be used and `state` works out the project from them. `assistant` answers an
//! AI from outside, and `suggest` keeps what it suggests. `news` is
//! what colleagues did that wasn't looked at yet. See `docs/FORMAT.md`.

mod assistant;
mod change;
mod error;
mod folder;
mod freeze;
mod history;
mod id;
mod known;
mod model;
mod nearby;
mod news;
mod pdf;
mod project;
mod state;
mod store;
mod suggest;
mod text;

pub use assistant::{tools, Tool, ABOUT};
pub use change::{Bearing, Field, Heads, Holds, Observed, FORMAT};
pub use error::{Error, Result};
pub use folder::{Found, FoundPdfs, PdfSearch, Search};
pub use freeze::normalise;
pub use id::{random_name, Id};
pub use model::*;
pub use news::{ItemKind, News, NewsFrom, NewsItem};
pub use nearby::{Listing, Outline, Pack, Part, Stamp, Synced};
pub use store::old_project;
pub use suggest::{Proposed, RejectedCode, Suggestion};
pub use project::{CodeEdit, Glance, InterpretationEdit, NewSource, Project};
