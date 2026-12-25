#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut context = tauri::generate_context!();
    // Newer site files without a new app; inert without the configuration that CI injects into signed builds.
    let site_update = tauri_plugin_site_update::init(&mut context);
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_push::init());
    // Updates for APKs installed from GitHub releases; inert without the endpoints that CI injects into them.
    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_android_update::init());

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    builder
        // Desktop updater; Android has its own plugin above and iOS updates through the store.
        .plugin(tauri_plugin_process::init())
        // The updater aborts startup without its config, which CI injects only when signing is set up.
        .setup(|app| {
            if app.config().plugins.0.contains_key("updater") {
                app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            Ok(())
        })
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(site_update)
        .run(context)
        .expect("error while running tauri application");

    #[cfg(any(target_os = "android", target_os = "ios"))]
    builder.plugin(site_update).run(context).expect("error while running Tauri application");
}
