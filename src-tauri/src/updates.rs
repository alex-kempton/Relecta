//! New versions of Relecta. It only looks for one when the interface asks, and only installs
//! one when someone presses the button for that. Not on iPad, where Apple doesn't allow it.
//!
//! Where new versions are, and the key they are signed with, come from the workflow that makes
//! a release. An app that someone built themselves has neither, and never looks.

use std::sync::Mutex;
use std::time::Duration;

use tauri::ipc::Channel;
use tauri::{AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::{failure, lock, Reply, Shared};

/// The version that was found last.
#[derive(Default)]
pub struct Found(Mutex<Option<Update>>);

/// The page with all releases, and the key that new versions have to be signed with.
/// Debug builds can be told at run time, to try it out.
fn source() -> Option<(String, String)> {
    let given = |built_in: Option<&str>, name: &str| {
        let now = if cfg!(debug_assertions) { std::env::var(name).ok() } else { None };
        now.or(built_in.map(String::from)).filter(|value| !value.is_empty())
    };
    Some((
        given(option_env!("RELECTA_UPDATES_FROM"), "RELECTA_UPDATES_FROM")?,
        given(option_env!("RELECTA_UPDATE_KEY"), "RELECTA_UPDATE_KEY")?,
    ))
}

pub fn possible() -> bool {
    source().is_some()
}

/// The version that is newer than this one, if there is any.
#[tauri::command]
pub async fn find_update(handle: AppHandle, found: State<'_, Found>) -> Reply<Option<String>> {
    let Some((page, key)) = source() else { return Ok(None) };
    let looked = async {
        let list = format!("{page}/latest/download/latest.json").parse()?;
        let updater = handle.updater_builder().endpoints(vec![list])?.pubkey(key).timeout(Duration::from_secs(15)).build()?;
        updater.check().await
    };
    let update = looked.await.map_err(|_| failure("Couldn't look for a new version. Is there an internet connection?"))?;
    let version = update.as_ref().map(|u| u.version.clone());
    *found.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = update;
    Ok(version)
}

/// Install the version that was found, and start it. `progress` gets how many percent have arrived.
#[tauri::command]
pub async fn install_update(handle: AppHandle, app: Shared<'_>, found: State<'_, Found>, progress: Channel<u64>) -> Reply<()> {
    // It ends the app, so nothing may be going on in it.
    let free = || match lock(&app).project {
        Some(_) => Err(failure("Close the project first.")),
        None => Ok(()),
    };
    free()?;
    let update = found.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).clone();
    let (Some(mut update), Some((page, _))) = (update, source()) else {
        return Err(failure("There is no new version to install."));
    };
    // The time limit was for looking. A download may take long.
    update.timeout = None;
    let (mut arrived, mut told) = (0, 0);
    let bytes = update
        .download(
            |size, all| {
                arrived += size as u64;
                let percent = all.filter(|all| *all > 0).map_or(0, |all| (arrived * 100 / all).min(100));
                if percent > told {
                    told = percent;
                    let _ = progress.send(percent);
                }
            },
            || {},
        )
        .await;
    // This has checked the signature too.
    let bytes = bytes.map_err(|e| match e {
        tauri_plugin_updater::Error::Reqwest(_) | tauri_plugin_updater::Error::Network(_) => {
            failure("The new version couldn't be downloaded. Nothing has changed. Try again later.")
        }
        _ => failure("The new version isn't signed as it should be, so it wasn't installed. Nothing has changed."),
    })?;
    free()?;
    // Can ask for a password, and wait for it.
    let installed = tauri::async_runtime::spawn_blocking(move || update.install(bytes)).await;
    if !matches!(installed, Ok(Ok(()))) {
        return Err(failure(&format!(
            "The new version couldn't be installed. You can download it yourself, from {page}"
        )));
    }
    handle.restart()
}
