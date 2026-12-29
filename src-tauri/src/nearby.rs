//! The trial of a direct connection between a Mac and an iPad. See `crates/nearby`.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use relecta_nearby::{attempt, new_code, Role};
use tauri::{AppHandle, Emitter, State};

/// Stops the attempt that is going on.
#[derive(Default)]
pub struct Trial(Mutex<Option<Arc<AtomicBool>>>);

impl Trial {
    fn replace(&self, next: Option<Arc<AtomicBool>>) {
        let mut now = self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(before) = std::mem::replace(&mut *now, next) {
            before.store(true, Ordering::Relaxed);
        }
    }
}

/// Without a code, this device makes one and waits for the other. Returns the code. What
/// happens is told with `nearby` events.
#[tauri::command(async)]
pub fn try_nearby(handle: AppHandle, trial: State<Trial>, code: Option<String>) -> String {
    let role = if code.is_some() { Role::GetsCode } else { Role::ShowsCode };
    let code = code.unwrap_or_else(new_code);
    let stop = Arc::new(AtomicBool::new(false));
    trial.replace(Some(stop.clone()));
    let used = code.clone();
    std::thread::spawn(move || {
        attempt(role, &used, &stop, &|step| {
            if !stop.load(Ordering::Relaxed) {
                let _ = handle.emit("nearby", step);
            }
        })
    });
    code
}

#[tauri::command(async)]
pub fn stop_nearby(trial: State<Trial>) {
    trial.replace(None);
}
