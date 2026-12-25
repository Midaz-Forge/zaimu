//! Updates the site files inside the app without replacing the app (Android, iOS and desktop).
//!
//! `plugins.site-update` is injected by CI into signed builds; without it the plugin serves the embedded files and
//! reports `disabled`. A published site is used when it is newer, comes from the same channel and was built with the
//! same native code; otherwise the full updaters take over. See docs/development/cd.md.
use site_update_core::{decide, fetch, find, object, plan, Config, Release, Result, Site, Source, Status, Store};
use std::{
    borrow::Cow,
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, OnceLock,
    },
};
use tauri::{
    plugin::{Builder, TauriPlugin},
    utils::assets::{AssetKey, AssetsIter, CspHash},
    AppHandle, Assets, Context, Manager, Runtime,
};

struct Active {
    root: PathBuf,
    site: Site,
}

struct Updater<R: Runtime> {
    embedded: OnceLock<Box<dyn Assets<R>>>,
    /// The site of this launch, or none for the embedded one. Set before any window exists.
    active: OnceLock<Active>,
    config: OnceLock<Config>,
    store: OnceLock<Mutex<Store>>,
    downloading: AtomicBool,
}

struct SiteAssets<R: Runtime>(Arc<Updater<R>>);

impl<R: Runtime> Updater<R> {
    fn embedded(&self) -> &dyn Assets<R> {
        self.embedded.get().expect("the embedded assets are set by init").as_ref()
    }

    fn store(&self) -> std::sync::MutexGuard<'_, Store> {
        let store = self.store.get().expect("only configured builds use the store");
        store.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn download(&self, config: &Config, release: &Release, url: &str) -> Result<()> {
        let root = self.store().root().to_owned();
        let plan = plan(&root, release, |path| self.embedded().get(&path.into()).map(Cow::into_owned));
        let received = fetch(config, release, url, &root, &plan)?;
        println!("site-update: build {} staged, {} files, {received} bytes", release.build, plan.missing.len());
        self.store().stage(plan.site)
    }
}

impl<R: Runtime> Assets<R> for SiteAssets<R> {
    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        let Some(Active { root, site }) = self.0.active.get() else { return self.0.embedded().get(key) };
        match site.files.get(key.as_ref().trim_start_matches('/'))? {
            Source::Embedded => self.0.embedded().get(key),
            Source::Object(hash, _) => fs::read(object(root, hash)).ok().map(Cow::Owned),
        }
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        self.0.embedded().iter()
    }

    fn csp_hashes(&self, html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        self.0.embedded().csp_hashes(html_path)
    }
}

/// Answers as soon as the manifest is known; the files are downloaded in the background.
#[tauri::command]
async fn check<R: Runtime>(app: AppHandle<R>) -> Result<Status> {
    let updater = app.state::<Arc<Updater<R>>>().inner().clone();
    if updater.store.get().is_none() {
        return Ok(Status::Disabled);
    }
    tauri::async_runtime::spawn_blocking(move || {
        let config = updater.config.get().expect("configured with the store").clone();
        let Some((release, url)) = find(&config)? else { return Ok(Status::Unavailable) };
        let status = decide(&config, &updater.store(), &release);
        if status == Status::Site && !updater.downloading.swap(true, Ordering::AcqRel) {
            std::thread::spawn(move || {
                if let Err(error) = updater.download(&config, &release, &url) {
                    eprintln!("site-update: {error}");
                }
                updater.downloading.store(false, Ordering::Release);
            });
        }
        Ok(status)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// The interface started: the site of this launch is good.
#[tauri::command]
fn confirm<R: Runtime>(app: AppHandle<R>) -> Result<()> {
    let updater = app.state::<Arc<Updater<R>>>().inner().clone();
    if updater.store.get().is_none() {
        return Ok(());
    }
    let confirmed = updater.store().confirm();
    confirmed
}

/// Takes over the assets of `context`. Register it after `single-instance`: a second process that exits there must not
/// count as a launch.
pub fn init<R: Runtime>(context: &mut Context<R>) -> TauriPlugin<R, Option<Config>> {
    let updater = Arc::new(Updater {
        embedded: OnceLock::new(),
        active: OnceLock::new(),
        config: OnceLock::new(),
        store: OnceLock::new(),
        downloading: AtomicBool::new(false),
    });
    let _ = updater.embedded.set(context.set_assets(Box::new(SiteAssets(updater.clone()))));
    Builder::<R, Option<Config>>::new("site-update")
        .invoke_handler(tauri::generate_handler![check, confirm])
        // Plugins are set up before the windows are created, so the first request already finds the right site.
        .setup(move |app, api| {
            if let Some(config) = api.config().clone() {
                let root = app.path().app_local_data_dir()?.join("site-update");
                // Without its state on disk a bad site could not be rolled back: keep the embedded one.
                match Store::launch(root.clone(), config.build) {
                    Ok(store) => {
                        if let Some(site) = store.site() {
                            let _ = updater.active.set(Active { root, site: site.clone() });
                        }
                        let _ = updater.config.set(config);
                        let _ = updater.store.set(Mutex::new(store));
                    }
                    Err(error) => eprintln!("site-update: {error}"),
                }
            }
            app.manage(updater);
            Ok(())
        })
        .build()
}
