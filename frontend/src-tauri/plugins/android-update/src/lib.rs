//! In-app updates for APKs installed from GitHub releases (Android only; the desktop uses `tauri-plugin-updater`).
//!
//! `plugins.android-update.endpoints` lists the channel's update manifests. CI injects it: without it (local
//! builds) `check` reports no update. Neither does the Google Play bundle, which lacks REQUEST_INSTALL_PACKAGES.
#![cfg(target_os = "android")]

use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{
    plugin::{Builder, PluginHandle, TauriPlugin},
    AppHandle, Manager, Runtime,
};

#[derive(Deserialize)]
pub struct Config {
    endpoints: Vec<String>,
}

struct AndroidUpdate<R: Runtime> {
    endpoints: Vec<String>,
    handle: PluginHandle<R>,
}

async fn run<R: Runtime>(app: &AppHandle<R>, command: &str, payload: Value) -> Result<Value, String> {
    let handle = app.state::<AndroidUpdate<R>>().handle.clone();
    handle.run_mobile_plugin_async(command, payload).await.map_err(|error| error.to_string())
}

#[tauri::command]
async fn check<R: Runtime>(app: AppHandle<R>) -> Result<Value, String> {
    let endpoints = app.state::<AndroidUpdate<R>>().endpoints.clone();
    if endpoints.is_empty() {
        return Ok(json!({}));
    }
    run(&app, "check", json!({ "endpoints": endpoints })).await
}

#[tauri::command]
async fn install<R: Runtime>(app: AppHandle<R>, silent: bool) -> Result<Value, String> {
    run(&app, "install", json!({ "silent": silent })).await
}

pub fn init<R: Runtime>() -> TauriPlugin<R, Option<Config>> {
    Builder::<R, Option<Config>>::new("android-update")
        .invoke_handler(tauri::generate_handler![check, install])
        .setup(|app, api| {
            let endpoints = api.config().as_ref().map(|config| config.endpoints.clone()).unwrap_or_default();
            let handle = api.register_android_plugin("app.selfupdate", "AndroidUpdatePlugin")?;
            app.manage(AndroidUpdate { endpoints, handle });
            Ok(())
        })
        .build()
}
