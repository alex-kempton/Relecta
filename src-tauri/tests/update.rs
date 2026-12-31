//! Puts a real update in place of a real app. `scripts/try-update.sh` prepares both.

use tauri::test::{mock_builder, mock_context, noop_assets};
use tauri_plugin_updater::UpdaterExt;

#[test]
#[ignore = "needs an app and an update for it"]
fn an_update_replaces_the_app() {
    let given = |name: &str| std::env::var(name).unwrap_or_else(|_| panic!("{name} isn't set"));
    let mut context = mock_context(noop_assets());
    let config = serde_json::json!({ "pubkey": "", "requireSignedVersion": true });
    context.config_mut().plugins.0.insert("updater".into(), config);
    // Older than whatever is offered.
    context.package_info_mut().version = "0.0.0".parse().unwrap();
    let app = mock_builder().plugin(tauri_plugin_updater::Builder::new().build()).build(context).unwrap();
    let updater = app
        .updater_builder()
        .endpoints(vec![format!("{}/latest.json", given("RELECTA_UPDATES_FROM")).parse().unwrap()])
        .unwrap()
        .pubkey(given("RELECTA_UPDATE_KEY"))
        .executable_path(given("RELECTA_PROGRAM"))
        .build()
        .unwrap();
    tauri::async_runtime::block_on(async {
        let update = updater.check().await.unwrap().expect("a new version");
        update.download_and_install(|_, _| {}, || {}).await.unwrap();
    });
}
