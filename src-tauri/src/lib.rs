//! Thin layer that lets the interface call `relecta-core`.

#[cfg(desktop)]
mod assistant;
mod nearby;
#[cfg(desktop)]
mod updates;

use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use serde::Serialize;
use relecta_core::*;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager, State};

#[derive(Default)]
struct App {
    project: Option<Project>,
    /// Opened for a moment to exchange something with one's other device.
    aside: Option<Project>,
    /// What the interface sent last: a PDF being looked at, or a document to save.
    held: Option<Vec<u8>>,
    /// While an AI assistant from outside may read the project.
    #[cfg(desktop)]
    access: Option<assistant::Access>,
}

type Shared<'a> = State<'a, Mutex<App>>;

#[derive(Serialize)]
struct Failure {
    message: String,
}

impl From<Error> for Failure {
    fn from(e: Error) -> Self {
        Failure { message: e.to_string() }
    }
}

fn failure(message: &str) -> Failure {
    Failure { message: message.into() }
}

type Reply<T> = std::result::Result<T, Failure>;

fn lock<'a>(app: &'a Shared<'_>) -> MutexGuard<'a, App> {
    app.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

impl App {
    fn project(&mut self) -> Reply<&mut Project> {
        self.project.as_mut().ok_or_else(|| failure("No project is open."))
    }

    fn opened(&mut self, project: Project) -> Reply<Snapshot> {
        let snapshot = project.snapshot()?;
        self.close();
        self.project = Some(project);
        Ok(snapshot)
    }

    fn close(&mut self) {
        self.tidy();
        *self = App::default();
    }

    fn tidy(&mut self) {
        let Some(project) = self.aside.take() else { return };
        // The connection was lost before anything of it arrived.
        if !project.has_begun().unwrap_or(true) {
            let root = project.root().to_path_buf();
            drop(project);
            let _ = std::fs::remove_dir_all(root);
        }
    }

    /// Do something, and show what the project looks like afterwards.
    fn change<T>(&mut self, work: impl FnOnce(&mut Project) -> Result<T>) -> Reply<(T, Snapshot)> {
        let project = self.project()?;
        let result = work(project)?;
        Ok((result, project.snapshot()?))
    }
}

/// An iPad app can't use a folder that OneDrive or Nextcloud keep up to date. It gets work from
/// colleagues through one's computer (`nearby`).
/// Debug builds can try out on a computer what that is like.
fn can_share() -> bool {
    !(cfg!(mobile) || (cfg!(debug_assertions) && std::env::var_os("RELECTA_LIKE_IPAD").is_some()))
}

fn updates_possible() -> bool {
    #[cfg(desktop)]
    return updates::possible();
    #[cfg(mobile)]
    false
}

fn data_dir(handle: &AppHandle) -> Reply<PathBuf> {
    handle.path().app_data_dir().map_err(|_| failure("Could not find where to keep projects."))
}

/// Relecta keeps projects itself, so that none can end up in a synced folder.
fn projects_dir(handle: &AppHandle) -> Reply<PathBuf> {
    Ok(data_dir(handle)?.join("projects"))
}

fn new_project(handle: &AppHandle) -> Reply<PathBuf> {
    let dir = projects_dir(handle)?;
    std::fs::create_dir_all(&dir).map_err(Error::from)?;
    Ok(dir.join(random_name()))
}

/// Where backups go on iPad: the part of Relecta that the Files app shows.
fn backups_dir(handle: &AppHandle) -> Reply<PathBuf> {
    if cfg!(mobile) {
        handle.path().document_dir().map_err(|_| failure("Could not find where to keep backups."))
    } else {
        Ok(data_dir(handle)?.join("backups"))
    }
}

fn full_path(path: &str) -> Reply<PathBuf> {
    let path = PathBuf::from(path.trim());
    if path.is_absolute() {
        Ok(path)
    } else {
        Err(failure("Choose a place, or type its full path."))
    }
}

#[derive(Serialize)]
struct Kept {
    path: String,
    name: String,
    unshared: usize,
    /// Private interpretations and unfinished field notes.
    private: usize,
    has_folder: bool,
    /// If it is on one's other device too.
    nearby: Option<Synced>,
    /// Only an earlier Relecta can open it.
    old: bool,
}

#[derive(Serialize)]
struct Home {
    projects: Vec<Kept>,
    can_share: bool,
    /// Whether Relecta can look for new versions of itself.
    updates: bool,
    /// Names of backups that can be restored without choosing a file.
    backups: Vec<String>,
}

// `(async)` runs these off the main thread so the window never freezes.

#[tauri::command(async)]
fn home(handle: AppHandle) -> Reply<Home> {
    let mut projects = Vec::new();
    for entry in std::fs::read_dir(projects_dir(&handle)?).into_iter().flatten().flatten() {
        let path = entry.path();
        let shown = path.display().to_string();
        if let Ok(glance) = Project::glance(&path) {
            projects.push(Kept {
                path: shown,
                name: glance.name,
                unshared: glance.unshared,
                private: glance.private,
                has_folder: glance.has_folder,
                nearby: glance.nearby,
                old: false,
            });
        } else if let Some(name) = old_project(&path) {
            projects.push(Kept {
                path: shown,
                name,
                unshared: 0,
                private: 0,
                has_folder: false,
                nearby: None,
                old: true,
            });
        }
    }
    projects.sort_by_key(|k| (k.old, k.name.to_lowercase(), k.path.clone()));
    let mut backups = Vec::new();
    if !can_share() {
        for entry in std::fs::read_dir(backups_dir(&handle)?).into_iter().flatten().flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.ends_with(".relectabackup") {
                backups.push(name);
            }
        }
        backups.sort();
    }
    Ok(Home { projects, updates: updates_possible(), can_share: can_share(), backups })
}

/// Delete Relecta's own copy of a project. Never one from an earlier version.
#[tauri::command(async)]
fn remove_project(handle: AppHandle, app: Shared, path: String) -> Reply<()> {
    let path = Path::new(&path);
    if path.parent() != Some(&projects_dir(&handle)?) || path.file_name().is_none() {
        return Err(failure("That project can't be removed here."));
    }
    Project::glance(path)?;
    // Nothing may arrive in it meanwhile.
    let mut app = lock(&app);
    app.tidy();
    // Refuses if another window has it open.
    drop(Project::open(path)?);
    std::fs::remove_dir_all(path).map_err(Error::from)?;
    // It is gone, also if its key can't be cleaned up. That opens nothing any more.
    #[cfg(desktop)]
    let _ = assistant::forget(&handle, path);
    Ok(())
}

#[tauri::command(async)]
fn create_project(handle: AppHandle, app: Shared, name: String, coder: String) -> Reply<Snapshot> {
    let project = Project::create(&new_project(&handle)?, &name, &coder)?;
    lock(&app).opened(project)
}

#[tauri::command(async)]
fn open_project(app: Shared, path: String) -> Reply<Snapshot> {
    let path = full_path(&path)?;
    let mut app = lock(&app);
    // It may be this very project that is still open.
    app.close();
    let project = Project::open(&path)?;
    app.opened(project)
}

#[tauri::command(async)]
fn join_project(handle: AppHandle, app: Shared, folder: String) -> Reply<Snapshot> {
    let folder = full_path(&folder)?;
    let project = Project::join(&folder.to_string_lossy(), &new_project(&handle)?)?;
    lock(&app).opened(project)
}

#[tauri::command(async)]
fn restore_backup(handle: AppHandle, app: Shared, path: String) -> Reply<Snapshot> {
    let file = if can_share() {
        full_path(&path)?
    } else {
        // Only a name from the list.
        let name = Path::new(&path).file_name().ok_or_else(|| failure("Choose a backup."))?;
        backups_dir(&handle)?.join(name)
    };
    let project = Project::restore(&file, &new_project(&handle)?)?;
    lock(&app).opened(project)
}

/// Returns where the backup went.
#[tauri::command(async)]
fn back_up(handle: AppHandle, app: Shared, path: Option<String>) -> Reply<String> {
    let mut app = lock(&app);
    let project = app.project()?;
    let target = match path {
        Some(path) if can_share() => full_path(&path)?,
        _ => free_place(&handle, project, "relectabackup")?,
    };
    project.back_up(&target)?;
    Ok(name_of(&target))
}

/// A new file where backups go, never over an earlier one.
fn free_place(handle: &AppHandle, project: &Project, extension: &str) -> Reply<PathBuf> {
    let dir = backups_dir(handle)?;
    std::fs::create_dir_all(&dir).map_err(Error::from)?;
    let name = &project.state().name;
    let name: String = name.chars().map(|c| if c.is_alphanumeric() { c } else { ' ' }).take(60).collect();
    let place = |n: u32| dir.join(format!("{} {n}.{extension}", name.trim()));
    Ok((1..).map(place).find(|p| !p.exists()).expect("some number is free"))
}

fn name_of(path: &Path) -> String {
    path.file_name().unwrap_or_default().to_string_lossy().into_owned()
}

/// Save the Word document that the interface made and sent just before. Returns where it
/// went. `replace` is for a place from the save dialog, which has asked about that.
#[tauri::command(async)]
fn save_document(handle: AppHandle, app: Shared, path: Option<String>, replace: bool) -> Reply<String> {
    let mut app = lock(&app);
    let document = app.held.take().ok_or_else(|| failure("There is no document to save."))?;
    let project = app.project()?;
    let target = match path {
        Some(path) if can_share() => {
            let path = full_path(&path)?;
            let named = path.extension().is_some_and(|e| e.eq_ignore_ascii_case("docx"));
            let target = if named { path } else { PathBuf::from(format!("{}.docx", path.display())) };
            if target.exists() && !(named && replace) {
                return Err(failure("There is already a document with that name. Choose another."));
            }
            target
        }
        _ => free_place(&handle, project, "docx")?,
    };
    project.save_document(&target, &document)?;
    Ok(name_of(&target))
}

#[tauri::command(async)]
fn close_project(app: Shared) {
    lock(&app).close();
}

#[tauri::command(async)]
fn join_as_new(app: Shared, name: String) -> Reply<Snapshot> {
    Ok(lock(&app).change(|p| p.join_as_new(&name))?.1)
}

#[tauri::command(async)]
fn join_as_existing(app: Shared, id: Id) -> Reply<Snapshot> {
    Ok(lock(&app).change(|p| p.join_as_existing(id))?.1)
}

#[tauri::command(async)]
fn source_text(app: Shared, id: Id) -> Reply<String> {
    Ok(lock(&app).project()?.source_text(id)?)
}

/// Files go to and from the interface as raw bytes, which is far quicker than JSON.
#[tauri::command(async)]
fn source_pdf(app: Shared, id: Id) -> Reply<Response> {
    Ok(Response::new(lock(&app).project()?.source_pdf(id)?))
}

#[tauri::command(async)]
fn hold_file(app: Shared, request: Request) -> Reply<()> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(failure("Expected a file."));
    };
    lock(&app).held = Some(bytes.clone());
    Ok(())
}

#[tauri::command(async)]
fn add_source(app: Shared, source: NewSource) -> Reply<(Id, Snapshot)> {
    let mut app = lock(&app);
    let Some(pdf) = app.held.take() else {
        return Err(failure("Choose a PDF first."));
    };
    let added = app.change(|p| p.add_source(source, &pdf));
    if added.is_err() {
        app.held = Some(pdf);
    }
    added
}

#[tauri::command(async)]
fn remove_source(app: Shared, id: Id) -> Reply<Snapshot> {
    Ok(lock(&app).change(|p| p.remove_source(id))?.1)
}

#[tauri::command(async)]
fn add_code(app: Shared, name: String, colour: String, parent: Option<Id>) -> Reply<(Id, Snapshot)> {
    lock(&app).change(|p| p.add_code(&name, &colour, parent))
}

#[tauri::command(async)]
fn update_code(app: Shared, id: Id, edit: CodeEdit, before: CodeEdit, heads: Heads) -> Reply<Snapshot> {
    Ok(lock(&app).change(|p| p.update_code(id, edit, &before, &heads))?.1)
}

#[tauri::command(async)]
fn delete_code(app: Shared, id: Id) -> Reply<Snapshot> {
    Ok(lock(&app).change(|p| p.delete_code(id))?.1)
}

/// Keep a code or interpretation that a colleague deleted.
#[tauri::command(async)]
fn keep(app: Shared, id: Id) -> Reply<Snapshot> {
    Ok(lock(&app).change(|p| p.keep(id))?.1)
}

#[tauri::command(async)]
fn decide(app: Shared, item: Id, field: Field, seen: Vec<Id>, value: serde_json::Value) -> Reply<Snapshot> {
    Ok(lock(&app).change(|p| p.decide(item, field, &seen, value))?.1)
}

#[tauri::command(async)]
fn add_coding(app: Shared, source: Id, code: Id, start: usize, end: usize, quote: String) -> Reply<Snapshot> {
    Ok(lock(&app).change(|p| p.add_coding(source, code, start, end, &quote))?.1)
}

#[tauri::command(async)]
fn remove_coding(app: Shared, id: Id) -> Reply<Snapshot> {
    Ok(lock(&app).change(|p| p.remove_coding(id))?.1)
}

#[tauri::command(async)]
fn add_interpretation(
    app: Shared,
    order: String,
    title: String,
    text: String,
    private: bool,
) -> Reply<(Id, Snapshot)> {
    lock(&app).change(|p| p.add_interpretation(&order, &title, &text, private, None))
}

#[tauri::command(async)]
fn update_interpretation(
    app: Shared,
    id: Id,
    edit: InterpretationEdit,
    before: InterpretationEdit,
    heads: Heads,
) -> Reply<(Heads, Snapshot)> {
    lock(&app).change(|p| p.update_interpretation(id, edit, &before, &heads))
}

#[tauri::command(async)]
fn set_private(app: Shared, id: Id, private: bool) -> Reply<Snapshot> {
    Ok(lock(&app).change(|p| p.set_private(id, private))?.1)
}

#[tauri::command(async)]
fn delete_interpretation(app: Shared, id: Id) -> Reply<Snapshot> {
    Ok(lock(&app).change(|p| p.delete_interpretation(id))?.1)
}

#[tauri::command(async)]
fn add_folder(app: Shared, name: String, holds: Holds) -> Reply<(Id, Snapshot)> {
    lock(&app).change(|p| p.add_folder(&name, holds))
}

#[tauri::command(async)]
fn rename_folder(app: Shared, id: Id, name: String) -> Reply<Snapshot> {
    Ok(lock(&app).change(|p| p.rename_folder(id, &name))?.1)
}

#[tauri::command(async)]
fn delete_folder(app: Shared, id: Id) -> Reply<Snapshot> {
    Ok(lock(&app).change(|p| p.delete_folder(id))?.1)
}

#[tauri::command(async)]
fn put_in_folder(app: Shared, item: Id, folder: Option<Id>) -> Reply<Snapshot> {
    Ok(lock(&app).change(|p| p.put_in_folder(item, folder))?.1)
}

#[tauri::command(async)]
fn see(app: Shared, item: Id) -> Reply<Snapshot> {
    Ok(lock(&app).change(|p| p.see(item))?.1)
}

#[tauri::command(async)]
fn read_news(app: Shared) -> Reply<Snapshot> {
    Ok(lock(&app).change(|p| p.read_news())?.1)
}

#[tauri::command(async)]
fn see_all(app: Shared) -> Reply<Snapshot> {
    Ok(lock(&app).change(|p| p.see_all())?.1)
}

#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
fn add_evidence(
    app: Shared,
    interpretation: Id,
    source: Id,
    start: usize,
    end: usize,
    quote: String,
    bearing: Bearing,
    why: String,
) -> Reply<Snapshot> {
    Ok(lock(&app).change(|p| p.add_evidence(interpretation, source, start, end, &quote, bearing, &why))?.1)
}

#[tauri::command(async)]
fn remove_evidence(app: Shared, id: Id) -> Reply<Snapshot> {
    Ok(lock(&app).change(|p| p.remove_evidence(id))?.1)
}

#[tauri::command(async)]
fn add_note(app: Shared, note: NoteText) -> Reply<(String, Snapshot)> {
    lock(&app).change(|p| p.add_note(&note))
}

#[tauri::command(async)]
fn update_note(app: Shared, id: String, note: NoteText) -> Reply<Snapshot> {
    Ok(lock(&app).change(|p| p.update_note(&id, &note))?.1)
}

#[tauri::command(async)]
fn delete_note(app: Shared, id: String) -> Reply<Snapshot> {
    Ok(lock(&app).change(|p| p.delete_note(&id))?.1)
}

/// Make a field note into a PDF.
#[tauri::command(async)]
fn finish_note(app: Shared, id: String) -> Reply<(Id, Snapshot)> {
    lock(&app).change(|p| p.finish_note(&id))
}

#[tauri::command(async)]
fn reopen_note(app: Shared, source: Id) -> Reply<(String, Snapshot)> {
    lock(&app).change(|p| p.reopen_note(source))
}

#[tauri::command(async)]
fn history(app: Shared, item: Option<Id>) -> Reply<Vec<HistoryEntry>> {
    Ok(lock(&app).project()?.history(item, 300)?)
}

/// What was typed but not added yet, when the project was last open.
#[tauri::command(async)]
fn typed(app: Shared) -> Reply<Option<String>> {
    Ok(lock(&app).project()?.typed()?)
}

#[tauri::command(async)]
fn keep_typed(app: Shared, typed: Option<String>) -> Reply<()> {
    Ok(lock(&app).project()?.keep_typed(typed.as_deref())?)
}

#[tauri::command(async)]
fn connect(app: Shared, folder: String) -> Reply<Snapshot> {
    if !can_share() {
        return Err(failure("Sharing isn't possible on iPad yet."));
    }
    Ok(lock(&app).change(|p| p.connect(&folder))?.1)
}

#[tauri::command(async)]
fn share(app: Shared, note: String) -> Reply<(usize, Snapshot)> {
    lock(&app).change(|p| p.share(&note))
}

#[tauri::command(async)]
fn share_again(app: Shared) -> Reply<(usize, Snapshot)> {
    lock(&app).change(|p| p.share_again())
}

/// Returns how many were left out because their code is only proposed.
#[tauri::command(async)]
fn accept_suggestions(app: Shared, ids: Vec<String>) -> Reply<(usize, Snapshot)> {
    lock(&app).change(|p| p.accept_suggestions(&ids))
}

#[tauri::command(async)]
fn reject_suggestions(app: Shared, ids: Vec<String>) -> Reply<Snapshot> {
    Ok(lock(&app).change(|p| p.reject_suggestions(&ids))?.1)
}

#[tauri::command(async)]
fn accept_code(app: Shared, id: String, name: String, definition: String, colour: String) -> Reply<(Id, Snapshot)> {
    lock(&app).change(|p| p.accept_code(&id, &name, &definition, &colour))
}

#[tauri::command(async)]
fn use_code_instead(app: Shared, id: String, code: Id) -> Reply<Snapshot> {
    Ok(lock(&app).change(|p| p.use_code_instead(&id, code))?.1)
}

#[tauri::command(async)]
fn reject_code(app: Shared, id: String) -> Reply<Snapshot> {
    Ok(lock(&app).change(|p| p.reject_code(&id))?.1)
}

/// Let the assistant propose a code again.
#[tauri::command(async)]
fn forget_rejected(app: Shared, id: String) -> Reply<Snapshot> {
    Ok(lock(&app).change(|p| p.forget_rejected(&id))?.1)
}

/// Asked when an assistant has suggested something.
#[tauri::command(async)]
fn snapshot(app: Shared) -> Reply<Snapshot> {
    Ok(lock(&app).project()?.snapshot()?)
}

/// Look for colleagues' work. `None` if nothing changed.
#[tauri::command(async)]
fn receive(app: Shared) -> Reply<Option<Snapshot>> {
    let search = match lock(&app).project.as_ref() {
        Some(project) => project.search()?,
        None => None,
    };
    let Some(search) = search else { return Ok(None) };
    // Files may first have to be downloaded, so others can go on meanwhile.
    let found = search.run();
    let mut app = lock(&app);
    let Some(project) = app.project.as_mut() else { return Ok(None) };
    Ok(if project.take_in(found)? { Some(project.snapshot()?) } else { None })
}

/// Fetch PDFs that are still missing. Apart from the rest, because one can take long.
#[tauri::command(async)]
fn receive_pdfs(app: Shared) -> Reply<Option<Snapshot>> {
    let search = match lock(&app).project.as_ref() {
        Some(project) => project.pdf_search()?,
        None => None,
    };
    let Some(search) = search else { return Ok(None) };
    let found = search.run();
    let mut app = lock(&app);
    let Some(project) = app.project.as_mut() else { return Ok(None) };
    Ok(if project.take_in_pdfs(found)? { Some(project.snapshot()?) } else { None })
}

/// On a Mac, Quit ends the app without asking windows whether they can close.
/// This makes it close the window instead, which reminds of unshared changes.
#[cfg(desktop)]
fn menu(handle: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{Menu, MenuItem, MenuItemKind, PredefinedMenuItem};
    let menu = Menu::default(handle)?;
    if let Some(MenuItemKind::Submenu(first)) = menu.items()?.into_iter().next() {
        let count = first.items()?.len();
        if count > 0 {
            first.remove_at(count - 1)?;
            first.append(&MenuItem::with_id(handle, "quit", "Quit Relecta", true, Some("CmdOrCtrl+Q"))?)?;
        }
    }
    // Linux has no such menu: there it is in the window.
    for item in menu.items()? {
        let MenuItemKind::Submenu(file) = item else { continue };
        if updates::possible() && file.text()? == "File" {
            let check = MenuItem::with_id(handle, "check-updates", "Check for Updates…", true, None::<&str>)?;
            file.insert_items(&[&check, &PredefinedMenuItem::separator(handle)?], 0)?;
        }
    }
    Ok(menu)
}

/// The window only ever shows Relecta, whatever is dropped on it or pressed in it.
fn stay<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("stay")
        .on_navigation(|_, url| {
            url.scheme() == "tauri"
                || url.host_str() == Some("tauri.localhost")
                // While developing, it comes from Vite, for an iPad by the computer's address.
                || (tauri::is_dev() && url.port() == Some(5173))
        })
        .build()
}

#[cfg(desktop)]
pub use assistant::relay;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = if cfg!(target_os = "macos") {
        builder.menu(menu).on_menu_event(|handle, event| {
            match event.id().as_ref() {
                "quit" => match handle.get_webview_window("main") {
                    Some(window) => drop(window.close()),
                    None => handle.exit(0),
                },
                "check-updates" => drop(tauri::Emitter::emit(handle, "check-updates", ())),
                _ => {}
            }
        })
    } else {
        builder
    };
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build()).manage(updates::Found::default());
    #[cfg(target_os = "ios")]
    let builder = builder.plugin(tauri_plugin_barcode_scanner::init());
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(stay())
        .manage(Mutex::new(App::default()))
        .manage(nearby::Nearby::default())
        .setup(|app| {
            nearby::resume(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            home,
            remove_project,
            create_project,
            open_project,
            join_project,
            restore_backup,
            back_up,
            save_document,
            close_project,
            join_as_new,
            join_as_existing,
            source_text,
            source_pdf,
            hold_file,
            add_source,
            remove_source,
            add_code,
            update_code,
            delete_code,
            keep,
            decide,
            add_coding,
            remove_coding,
            add_interpretation,
            update_interpretation,
            set_private,
            delete_interpretation,
            add_folder,
            rename_folder,
            delete_folder,
            put_in_folder,
            see,
            read_news,
            see_all,
            add_evidence,
            remove_evidence,
            add_note,
            update_note,
            delete_note,
            finish_note,
            reopen_note,
            history,
            typed,
            keep_typed,
            connect,
            share,
            share_again,
            receive,
            receive_pdfs,
            accept_suggestions,
            reject_suggestions,
            accept_code,
            use_code_instead,
            reject_code,
            forget_rejected,
            snapshot,
            nearby::nearby,
            nearby::pair,
            nearby::stop_pairing,
            nearby::unpair,
            nearby::copy_here,
            #[cfg(desktop)]
            assistant::allow_assistant,
            #[cfg(desktop)]
            assistant::stop_assistant,
            #[cfg(desktop)]
            updates::find_update,
            #[cfg(desktop)]
            updates::install_update
        ])
        .run(tauri::generate_context!())
        .expect("could not start Relecta");
}
