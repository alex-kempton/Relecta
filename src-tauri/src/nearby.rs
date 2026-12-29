//! Keeps projects the same on one's other device, while both have Relecta open and are near
//! each other. How they connect is up to `relecta-nearby`, and what goes across is decided
//! in `relecta-core`. Here is which device, and which projects.

use std::collections::{HashMap, HashSet};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, SystemTime};

use relecta_core::{random_name, Id, Listing, Project};
use qrcodegen::{QrCode, QrCodeEcc};
use relecta_nearby::{answer, drive, find, listen, new_code, pair_as_first, pair_as_second, pause, Host, Key, Secure};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{can_share, data_dir, failure, new_project, projects_dir, App, Reply};

/// Kept outside the projects and their backups. Only this user can read it.
#[derive(Serialize, Deserialize)]
struct Paired {
    key: String,
    /// `iPad`, for example.
    with: String,
}

#[derive(Default)]
struct Now {
    /// Stops what is going on.
    going: Option<Arc<AtomicBool>>,
    with: Option<String>,
    /// While pairing.
    code: Option<String>,
    connections: usize,
    trouble: Option<String>,
    theirs: Vec<Listing>,
    /// To be copied here.
    wanted: HashSet<Id>,
    unpairing: bool,
    /// Projects that aren't open, for as long as their file stays as it is.
    closed: HashMap<PathBuf, (SystemTime, u64, Listing)>,
}

#[derive(Default)]
pub struct Nearby(Mutex<Now>);

#[derive(Serialize)]
struct Theirs {
    id: Id,
    name: String,
    /// It is being copied.
    coming: bool,
}

/// A code to scan, as an outline for SVG in which each dot is 1 wide.
#[derive(Serialize)]
struct Picture {
    size: i32,
    dots: String,
}

fn picture(code: &str) -> Option<Picture> {
    let made = QrCode::encode_text(code, QrCodeEcc::Medium).ok()?;
    let size = made.size();
    let all = (0..size).flat_map(|y| (0..size).map(move |x| (x, y)));
    let dots = all.filter(|(x, y)| made.get_module(*x, *y)).map(|(x, y)| format!("M{x} {y}h1v1h-1z")).collect();
    Some(Picture { size, dots })
}

#[derive(Serialize)]
pub struct Status {
    /// Whether this device shows a code, or it is typed here.
    shows_code: bool,
    /// Whether it can be scanned here instead of typed.
    can_scan: bool,
    with: Option<String>,
    code: Option<String>,
    picture: Option<Picture>,
    pairing: bool,
    connected: bool,
    trouble: Option<String>,
    /// Projects that are only on the other device.
    theirs: Vec<Theirs>,
}

fn now(handle: &AppHandle) -> MutexGuard<'_, Now> {
    handle.state::<Nearby>().inner().0.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn app(handle: &AppHandle) -> MutexGuard<'_, App> {
    handle.state::<Mutex<App>>().inner().lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// The interface then asks how things are.
fn tell(handle: &AppHandle) {
    let _ = handle.emit("nearby", ());
}

// ---- which device -------------------------------------------------------------------------

fn file(handle: &AppHandle) -> Reply<PathBuf> {
    Ok(data_dir(handle)?.join("nearby.json"))
}

fn read(handle: &AppHandle) -> Option<(Key, String)> {
    let paired: Paired = serde_json::from_slice(&std::fs::read(file(handle).ok()?).ok()?).ok()?;
    Some((Key::from_hex(&paired.key)?, paired.with))
}

fn write(handle: &AppHandle, key: &Key, with: &str) -> io::Result<()> {
    let file = file(handle).map_err(|e| io::Error::other(e.message))?;
    let paired = serde_json::to_vec(&Paired { key: key.to_hex(), with: with.into() })?;
    write_secret(&file, &paired)
}

/// When Relecta starts.
pub fn resume(handle: &AppHandle) {
    if let Some((key, with)) = read(handle) {
        now(handle).with = Some(with);
        start(handle, key, false);
    }
}

fn start(handle: &AppHandle, key: Key, pairing: bool) {
    let stop = Arc::new(AtomicBool::new(false));
    replace(&mut now(handle), Some(stop.clone()));
    let device = Device { handle: handle.clone(), stop, key, pairing };
    std::thread::spawn(move || device.run());
}

/// What was going on before stops by itself soon after.
fn replace(now: &mut Now, next: Option<Arc<AtomicBool>>) {
    if let Some(before) = std::mem::replace(&mut now.going, next) {
        before.store(true, Ordering::Relaxed);
    }
    now.trouble = None;
}

fn forget(handle: &AppHandle) {
    if let Ok(file) = file(handle) {
        let _ = std::fs::remove_file(file);
    }
    let mut now = now(handle);
    replace(&mut now, None);
    *now = Now { connections: now.connections, ..Now::default() };
    drop(now);
    tell(handle);
}

/// Where a project is.
enum Place {
    Open,
    Aside,
    Closed(PathBuf),
}

struct Device {
    handle: AppHandle,
    stop: Arc<AtomicBool>,
    key: Key,
    pairing: bool,
}

impl Device {
    fn run(&self) {
        let (key, stop) = (&self.key, &*self.stop);
        while !stop.load(Ordering::Relaxed) {
            let trouble = if can_share() {
                listen(&key.name(), stop, &|stream| self.meet(Secure::answer(stream, key), true)).err()
            } else {
                find(&key.name(), stop, &mut |stream| self.meet(Secure::begin(stream, key), false)).err()
            };
            let wait = if trouble.is_some() { Duration::from_secs(3) } else { Duration::from_millis(300) };
            if trouble.is_some() {
                self.say(trouble);
            }
            pause(wait, stop);
        }
    }

    fn say(&self, trouble: Option<String>) {
        let mut now = now(&self.handle);
        // Something else may be going on by now.
        if self.stop.load(Ordering::Relaxed) || now.trouble == trouble {
            return;
        }
        now.trouble = trouble;
        drop(now);
        tell(&self.handle);
    }

    fn meet(&self, secure: io::Result<Secure<'_>>, first: bool) {
        // Without the key, it isn't the other device.
        let Ok(mut other) = secure else { return };
        let done = if self.pairing {
            self.pair(&mut other, first)
        } else {
            now(&self.handle).connections += 1;
            tell(&self.handle);
            let done = if first { answer(self, &mut other) } else { drive(self, &mut other, &self.stop) };
            now(&self.handle).connections -= 1;
            app(&self.handle).tidy();
            tell(&self.handle);
            done
        };
        // Losing each other is nothing special, but these need the user.
        if let Err(e) = done.as_ref().map_err(|e| (e.kind(), e.to_string())) {
            if matches!(e.0, io::ErrorKind::Unsupported | io::ErrorKind::Other) {
                self.say(Some(e.1));
                pause(Duration::from_secs(5), &self.stop);
            }
        }
    }

    fn pair(&self, other: &mut Secure<'_>, first: bool) -> io::Result<()> {
        let mut paired = None;
        if first {
            let (key, with) = pair_as_first(other, &self.kind())?;
            write(&self.handle, &key, &with)?;
            paired = Some((key, with));
        } else {
            pair_as_second(other, &self.kind(), |key, with| {
                write(&self.handle, key, with)?;
                paired = Some((key.clone(), with.into()));
                Ok(())
            })?;
        }
        let Some((key, with)) = paired else { return Ok(()) };
        // It may have been given up in the meantime.
        if self.stop.load(Ordering::Relaxed) {
            forget(&self.handle);
            return Ok(());
        }
        let mut now = now(&self.handle);
        (now.with, now.code) = (Some(with), None);
        drop(now);
        start(&self.handle, key, false);
        tell(&self.handle);
        Ok(())
    }

    /// Each project once. Of two copies, such as a restored backup, it is always the one that
    /// was exchanged before, and otherwise the one that is open.
    fn here(&self, app: &App) -> Vec<(Place, Listing)> {
        let mut here = self.all_here(app);
        here.sort_by_key(|(_, l)| !l.known);
        let mut seen = HashSet::new();
        here.retain(|(_, l)| seen.insert(l.id));
        here
    }

    fn all_here(&self, app: &App) -> Vec<(Place, Listing)> {
        let mut here = Vec::new();
        let mut open = Vec::new();
        for (place, project) in [(Place::Open, &app.project), (Place::Aside, &app.aside)] {
            let Some(project) = project else { continue };
            open.push(project.root().to_path_buf());
            if let (Ok(listing), Ok(true)) = (project.listing(), project.has_begun()) {
                here.push((place, listing));
            }
        }
        let Ok(dir) = projects_dir(&self.handle) else { return here };
        let mut paths: Vec<PathBuf> = std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).collect();
        paths.retain(|p| !open.contains(p));
        paths.sort();
        let mut now = now(&self.handle);
        now.closed.retain(|path, _| paths.contains(path));
        for path in paths {
            let Ok(file) = std::fs::metadata(path.join("project.db")) else { continue };
            let (Ok(at), size) = (file.modified(), file.len()) else { continue };
            let listing = match now.closed.get(&path) {
                Some((then, before, listing)) if (*then, *before) == (at, size) => listing.clone(),
                _ => {
                    // One from an earlier version, for instance.
                    let Ok(listing) = Project::listing_of(&path) else { continue };
                    now.closed.insert(path.clone(), (at, size, listing.clone()));
                    listing
                }
            };
            here.push((Place::Closed(path), listing));
        }
        here
    }

    /// Open it for a moment, unless it is open already.
    fn find<'a>(&self, app: &'a mut App, id: Id) -> Result<&'a mut Project, String> {
        let none = || "That project isn't here.".to_string();
        let place = self.here(app).into_iter().find(|(_, l)| l.id == id).map(|(place, _)| place);
        // One that is only just beginning isn't listed yet.
        let beginning = app.aside.as_ref().is_some_and(|p| p.id().is_ok_and(|other| other == id));
        let project = match place {
            Some(Place::Open) => return app.project.as_mut().ok_or_else(none),
            Some(Place::Aside) => return app.aside.as_mut().ok_or_else(none),
            None if beginning => return app.aside.as_mut().ok_or_else(none),
            Some(Place::Closed(path)) => Project::open(&path),
            None => {
                let now = now(&self.handle);
                let theirs = now.theirs.iter().find(|l| l.id == id).filter(|_| now.wanted.contains(&id));
                let me = theirs.map(|l| l.me).ok_or_else(none)?;
                Project::begin(&new_project(&self.handle).map_err(|e| e.message)?, id, me)
            }
        };
        app.tidy();
        Ok(app.aside.insert(project.map_err(|e| e.to_string())?))
    }
}

impl Host for Device {
    fn kind(&self) -> String {
        let computer = if cfg!(target_os = "macos") { "Mac" } else { "Linux computer" };
        if can_share() { computer } else { "iPad" }.into()
    }

    fn projects(&self) -> Vec<Listing> {
        let mut projects: Vec<Listing> = self.here(&app(&self.handle)).into_iter().map(|(_, l)| l).collect();
        let mut now = now(&self.handle);
        now.wanted.retain(|id| !projects.iter().any(|p| p.id == *id));
        projects.extend(now.wanted.iter().map(|id| Listing::wanted(*id)));
        projects
    }

    fn theirs(&self, projects: &[Listing]) {
        let mut now = now(&self.handle);
        let names = |all: &[Listing]| all.iter().map(|l| (l.id, l.name.clone())).collect::<Vec<_>>();
        let same = names(&now.theirs) == names(projects) && now.trouble.is_none();
        now.theirs = projects.to_vec();
        now.trouble = None;
        drop(now);
        if !same {
            tell(&self.handle);
        }
    }

    fn with<T>(&self, id: Id, work: impl FnOnce(&mut Project) -> relecta_core::Result<T>) -> Result<T, String> {
        // Not any more after unpairing.
        if self.stop.load(Ordering::Relaxed) {
            return Err("Stopped.".into());
        }
        let mut app = app(&self.handle);
        work(self.find(&mut app, id)?).map_err(|e| e.to_string())
    }

    fn changed(&self, id: Id) {
        let app = app(&self.handle);
        let open = self.here(&app).iter().any(|(place, l)| l.id == id && matches!(place, Place::Open));
        drop(app);
        let _ = self.handle.emit(if open { "arrived" } else { "nearby" }, ());
    }

    fn finished(&self, _: Id) {
        app(&self.handle).tidy();
    }

    fn unpaired(&self) {
        forget(&self.handle);
    }

    fn unpairing(&self) -> bool {
        now(&self.handle).unpairing
    }
}

// ---- for the interface --------------------------------------------------------------------

#[tauri::command(async)]
pub fn nearby(handle: AppHandle) -> Status {
    let device = Device { handle: handle.clone(), stop: Arc::default(), key: Key::random(), pairing: false };
    let here: HashSet<Id> = device.here(&app(&handle)).into_iter().map(|(_, l)| l.id).collect();
    let now = now(&handle);
    let connected = now.connections > 0;
    let theirs = now.theirs.iter().filter(|l| connected && !l.name.is_empty() && !here.contains(&l.id));
    let code = now.code.clone().filter(|_| can_share());
    Status {
        shows_code: can_share(),
        can_scan: cfg!(target_os = "ios"),
        with: now.with.clone(),
        picture: code.as_deref().and_then(picture),
        code,
        pairing: now.code.is_some(),
        connected,
        trouble: now.trouble.clone(),
        theirs: theirs.map(|l| Theirs { id: l.id, name: l.name.clone(), coming: now.wanted.contains(&l.id) }).collect(),
    }
}

/// Without a code, this device makes one to show.
#[tauri::command(async)]
pub fn pair(handle: AppHandle, code: Option<String>) -> Reply<()> {
    if read(&handle).is_some() {
        return Err(failure("This device is already connected to another one. Disconnect that first."));
    }
    let code = if can_share() { new_code() } else { code.unwrap_or_default() };
    let Some(key) = Key::from_code(&code) else {
        return Err(failure("That code isn't complete. It has 16 letters and digits."));
    };
    start(&handle, key, true);
    now(&handle).code = Some(code);
    tell(&handle);
    Ok(())
}

#[tauri::command(async)]
pub fn stop_pairing(state: State<Nearby>) {
    let mut now = state.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    // It may have worked just before.
    if now.code.take().is_some() {
        replace(&mut now, None);
    }
}

/// On both devices, if the other is near. The projects stay.
#[tauri::command(async)]
pub fn unpair(handle: AppHandle) {
    now(&handle).unpairing = true;
    for _ in 0..40 {
        if now(&handle).connections == 0 {
            break;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    forget(&handle);
}

/// Copy a project that is on the other device here, and keep it the same from then on.
#[tauri::command(async)]
pub fn copy_here(handle: AppHandle, id: Id) {
    now(&handle).wanted.insert(id);
    tell(&handle);
}

/// Write something down that only this user may read, whole or not at all.
pub fn write_secret(file: &Path, bytes: &[u8]) -> io::Result<()> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = file.with_extension(format!("{}.tmp", random_name()));
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let written = options.open(&tmp).and_then(|mut f| f.write_all(bytes)).and_then(|()| std::fs::rename(&tmp, file));
    if written.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    written
}
